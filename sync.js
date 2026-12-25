require('dotenv').config();

const path = require('path');
const fs = require('fs');
const { GoogleSpreadsheet } = require('google-spreadsheet');
const { JWT } = require('google-auth-library');
const { CompanyTypes, createScraper } = require('israeli-bank-scrapers');
const puppeteer = require('puppeteer');
const { addMonths, format, parseISO, isValid } = require('date-fns');

const {
  GOOGLE_SHEETS_SPREADSHEET_ID,
  LEUMI_USERNAME,
  LEUMI_PASSWORD,
  MAX_USERNAME,
  MAX_PASSWORD,
  // Wife's credentials (separate login = separate cards/accounts)
  LEUMI_WIFE_USERNAME,
  LEUMI_WIFE_PASSWORD,
  MAX_WIFE_USERNAME,
  MAX_WIFE_PASSWORD,
} = process.env;

const TRANSACTIONS_SHEET_TITLE = 'Transactions';
const USER_RULES_SHEET_TITLE = 'User_Rules';

const TRANSACTIONS_HEADERS = [
  'Date',
  'Amount',
  'Description',
  'Category',
  'Provider',
  'Bank_Transaction_ID',
  'Owner',
  'Account_Name',
  'User_Name',
];

// Card ownership mapping by last 4 digits
const CARD_USER_NAME_BY_LAST4 = {
  '5585': 'אלקנה (Leumi)',
  '5544': 'מאיה (Leumi)',
  '5926': 'אלקנה (Max)',
  '7729': 'מאיה (Max)',
  '6213': 'אלקנה (Police Funds)',
};

// Canonical category names (Hebrew)
const CATEGORY_LABELS = {
  INCOME: 'הכנסות',
  FIXED: 'הוצאות קבועות',
  SUPERMARKET: 'סופר',
  EATING_OUT: 'אוכל בחוץ',
  CAR: 'רכב',
  PUBLIC_TRANSPORT: 'תחבורה ציבורית',
  LEISURE: 'פנאי',
  CLOTHING: 'ביגוד והנעלה',
  VARIABLE: 'הוצאות משתנות',
  // Transfers and other money that is neither income nor spending; not in any total
  NON_CASHFLOW: 'לא תזרימי',
};

/**
 * Manual rule-based categorization.
 *
 * Keys: canonical category name (Hebrew, what will be written to the sheet)
 * Values: array of substrings to look for in the transaction description.
 *
 * Extend this map freely – no AI, just deterministic rules.
 */
const CATEGORY_MAP = {
  // הכנסות
  [CATEGORY_LABELS.INCOME]: [
    'משכורת',
    'שכר עבודה',
    'salary',
    'bit ממ',
    'ביט ממ',
    'העברה מביט',
    'החזר מס',
    'עוקב קרן',
  ],

  // הוצאות קבועות – recurring bills
  [CATEGORY_LABELS.FIXED]: [
    'ביטוח',
    'חברת חשמל',
    'חשמל',
    'מים',
    'ארנונה',
    'עירייה',
    'אינטרנט',
    'טלויזיה',
    'טלוויזיה',
    'יס ',
    'yes ',
    'HOT',
    'פרטנר',
    'Partner',
    'סלקום tv',
    'Cellcom tv',
    'Netflix',
    'נטפליקס',
    'Spotify',
    'ספוטיפיי',
    'Disney+',
    'דיסני+',
  ],

  // סופר – big chains + small groceries
  [CATEGORY_LABELS.SUPERMARKET]: [
    'שופרסל',
    'רמי לוי',
    'יוחננוף',
    'טיב טעם',
    'ויקטורי',
    'אושר עד',
    'חצי חינם',
    'סופרמרקט',
    'סופר מרקט',
    'מכולת',
    'מינימרקט',
    'mini market',
  ],

  // אוכל בחוץ – restaurants, fast food
  [CATEGORY_LABELS.EATING_OUT]: [
    'מסעדה',
    'restaurant',
    'cafe',
    'קפה',
    'בר ',
    'פיצה',
    'burgers',
    'burger',
    'מקדונלדס',
    'מק דונלדס',
    'מקדונלד\'ס',
    'בורגר',
    'שווארמה',
    'פלאפל',
    'sushi',
    'סושי',
    'Wolt',
    'וולט',
    'תן ביס',
    '10bis',
  ],

  // רכב – fuel, repairs, tests, parking
  [CATEGORY_LABELS.CAR]: [
    'פז',
    'סונול',
    'דלק',
    'דור אלון',
    'Ten דלק',
    'ten',
    'מוסך',
    'טסט לרכב',
    'מבחן רישוי',
    'טסט רכב',
    'ביטוח רכב',
    'צמיגים',
    'פנגו',
    'Pango',
    'סלו פנגו',
  ],

  // תחבורה ציבורית – Moovit etc.
  [CATEGORY_LABELS.PUBLIC_TRANSPORT]: [
    'Moovit',
    'מוביט',
    'רכבת ישראל',
    'אגד',
    'דן',
    'מטרופולין',
    'סופרבוס',
  ],

  // פנאי – fun / attractions
  [CATEGORY_LABELS.LEISURE]: [
    'קולנוע',
    'סינמה סיטי',
    'yes planet',
    'יס פלאנט',
    'אטרקציה',
    'פארק מים',
    'קארטינג',
    'escape room',
    'חדר בריחה',
    'לייזר טאג',
    'מוזיאון',
  ],

  // ביגוד והנעלה
  [CATEGORY_LABELS.CLOTHING]: [
    'זארה',
    'H&M',
    'קסטרו',
    'פוקס',
    'אקיוק',
    'adidas',
    'nike',
    'shoes',
    'נעליים',
    'ביגוד',
    'לבוש',
    'next',
    'asos',
    'shein',
    'שיין',
  ],
};

const DEFAULT_CATEGORY = CATEGORY_LABELS.VARIABLE;

// Process exit codes (documented in README, returned by daily_sync.bat)
const EXIT_CODES = {
  OK: 0,
  FATAL: 1, // unexpected error, e.g. Google Sheets unavailable
  PARTIAL: 2, // some sources failed, the rest were synced
  ALL_FAILED: 3, // every source failed, or none is configured
};

function getSyncExitCode({ attempted, failures }) {
  if (attempted === 0 || failures.length >= attempted) return EXIT_CODES.ALL_FAILED;
  return failures.length ? EXIT_CODES.PARTIAL : EXIT_CODES.OK;
}

function categorizeDescription(description) {
  // Trailing space: some keywords (e.g. "בר ") end with one to match whole words only
  const text = description ? `${String(description).toLowerCase()} ` : '';

  for (const [category, keywords] of Object.entries(CATEGORY_MAP)) {
    for (const keyword of keywords) {
      if (!keyword) continue;
      if (text.includes(String(keyword).toLowerCase())) {
        return category;
      }
    }
  }

  return DEFAULT_CATEGORY;
}

async function getGoogleDoc() {
  if (!GOOGLE_SHEETS_SPREADSHEET_ID) {
    throw new Error('GOOGLE_SHEETS_SPREADSHEET_ID is not set in .env');
  }

  const keyPath = path.resolve(__dirname, 'service-account.json');
  if (!fs.existsSync(keyPath)) {
    throw new Error(`Service account JSON not found at: ${keyPath}`);
  }

  const creds = JSON.parse(fs.readFileSync(keyPath, 'utf8'));

  const auth = new JWT({
    email: creds.client_email,
    key: creds.private_key,
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  });

  const doc = new GoogleSpreadsheet(GOOGLE_SHEETS_SPREADSHEET_ID, auth);
  await doc.loadInfo();
  return doc;
}

async function getOrCreateTransactionsSheet(doc) {
  let sheet = doc.sheetsByTitle[TRANSACTIONS_SHEET_TITLE];

  if (!sheet) {
    sheet = await doc.addSheet({
      title: TRANSACTIONS_SHEET_TITLE,
      headerValues: TRANSACTIONS_HEADERS,
    });
    return sheet;
  }

  await sheet.loadHeaderRow();

  const currentHeaders = sheet.headerValues || [];
  const hasAnyData = sheet.rowCount > 1;
  const hasOwner = currentHeaders.includes('Owner');
  const hasAccountName = currentHeaders.includes('Account_Name');
  const hasUserName = currentHeaders.includes('User_Name');

  if (!hasAnyData && currentHeaders.length === 0) {
    await sheet.setHeaderRow(TRANSACTIONS_HEADERS);
  } else if (!hasAnyData) {
    const sameHeaders =
      currentHeaders.length === TRANSACTIONS_HEADERS.length &&
      currentHeaders.every((h, i) => h === TRANSACTIONS_HEADERS[i]);

    if (!sameHeaders) {
      await sheet.setHeaderRow(TRANSACTIONS_HEADERS);
    }
  } else if (!hasOwner || !hasAccountName || !hasUserName) {
    // Existing sheet missing columns – update header
    await sheet.setHeaderRow(TRANSACTIONS_HEADERS);
  }

  return sheet;
}

async function loadUserRules(doc) {
  const sheet = doc.sheetsByTitle[USER_RULES_SHEET_TITLE];
  if (!sheet) {
    return [];
  }
  await sheet.loadHeaderRow();
  const rows = await sheet.getRows();
  const rules = [];
  for (const row of rows) {
    const pattern = (row.get('Vendor_Pattern') || row.get('Pattern') || '').trim();
    const category = (row.get('Category') || '').trim();
    const disabled =
      String(row.get('Disabled') || '').trim().toLowerCase() === 'true' ||
      String(row.get('Enabled') || '').trim().toLowerCase() === 'false';
    if (!pattern || !category || disabled) continue;
    rules.push({ pattern, category });
  }
  return rules;
}

async function getOrCreateUserRulesSheet(doc) {
  let sheet = doc.sheetsByTitle[USER_RULES_SHEET_TITLE];
  if (!sheet) {
    sheet = await doc.addSheet({
      title: USER_RULES_SHEET_TITLE,
      headerValues: ['Vendor_Pattern', 'Category', 'Disabled', 'Created_At'],
    });
    return sheet;
  }
  await sheet.loadHeaderRow();
  if (!sheet.headerValues || !sheet.headerValues.length) {
    await sheet.setHeaderRow(['Vendor_Pattern', 'Category', 'Disabled', 'Created_At']);
  }
  return sheet;
}

/**
 * True for both sides of a split made by rulesServer.js: the zeroed source row
 * (category marked "(SPLIT_SOURCE)") and its parts (ID suffix "#1", "#2", ...).
 */
function isSplitRow(row) {
  const category = String(row.get('Category') || '');
  const id = String(row.get('Bank_Transaction_ID') || '').trim();
  return category.includes('(SPLIT_SOURCE)') || /#\d+$/.test(id);
}

/**
 * Transaction Hash = Date + Description + Amount + User_Name (normalized).
 * Used to deduplicate: same hash => same transaction => do not add again.
 */
function getTransactionHash(dateValue, description, amountValue, userName) {
  const base = buildUniqueTransactionKey(dateValue, description, amountValue);
  const user = userName ? String(userName).trim() : '';
  return [base, user].join('|');
}

/**
 * Reads the entire sheet and returns a Set of existing Transaction Hashes
 * (Date|Description|Amount|User_Name). Used to skip duplicates before adding rows.
 */
async function getExistingTransactionHashes(sheet) {
  const rows = await sheet.getRows();
  const hashes = new Set();

  for (const row of rows) {
    const hash =
      row.get('Bank_Transaction_ID') ||
      getTransactionHash(
        row.get('Date'),
        row.get('Description'),
        row.get('Amount'),
        row.get('User_Name'),
      );
    if (hash) hashes.add(hash);
  }

  return hashes;
}

/**
 * Base de-dup key (ignores user) used to avoid double-inserting the same
 * transaction when it appears both as "bank movement" and "card transaction".
 * Key = Date + Description + Amount (normalized)
 */
async function getExistingBaseTransactionKeys(sheet) {
  const rows = await sheet.getRows();
  const keys = new Set();
  for (const row of rows) {
    const key = buildUniqueTransactionKey(
      row.get('Date'),
      row.get('Description'),
      row.get('Amount'),
    );
    if (key) keys.add(key);
  }
  return keys;
}

function formatTransactionDate(dateStr) {
  if (!dateStr) return '';
  let d;

  try {
    d = parseISO(dateStr);
  } catch {
    d = new Date(dateStr);
  }

  if (!isValid(d)) {
    return dateStr;
  }

  return format(d, 'yyyy-MM-dd');
}

function normalizeAmountFromTxn(txn, isInstallment) {
  const raw =
    isInstallment && txn.chargedAmount != null
      ? txn.chargedAmount
      : txn.chargedAmount ?? txn.originalAmount ?? 0;

  if (typeof raw === 'number') return raw;
  return normalizeAmountValue(raw);
}

function normalizeAmountValue(raw) {
  if (raw == null || raw === '') return 0;
  if (typeof raw === 'number') return raw;
  let normalized = String(raw)
    // Strip RTL/LTR marks that Sheets adds to formatted currency values
    .replace(/[\u200e\u200f\u202a-\u202e]/g, '')
    .replace(/₪/g, '')
    .replace(/,/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  // Normalize unicode minus to hyphen-minus
  normalized = normalized.replace(/[−‒–—]/g, '-');

  // Handle trailing minus: "123.45-" => "-123.45"
  if (/-$/.test(normalized) && !/^-\d/.test(normalized)) {
    normalized = `-${normalized.replace(/-$/, '').trim()}`;
  }

  // Remove any remaining spaces
  normalized = normalized.replace(/\s+/g, '');

  const value = Number(normalized);
  return Number.isFinite(value) ? value : 0;
}

function buildUniqueTransactionKey(dateValue, description, amountValue) {
  const dateStr = dateValue ? String(dateValue).trim() : '';
  const normalizedDescription = (description || '')
    .toString()
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  const amount = normalizeAmountValue(amountValue);
  const amountStr = amount.toFixed(2);

  return [dateStr, normalizedDescription, amountStr].join('|');
}

function normalizeDescriptionForRules(description) {
  if (!description) return '';
  let text = String(description)
    .replace(/₪/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  // Remove tokens that look like pure amounts (numbers with optional comma/decimal and optional minus)
  text = text
    .split(' ')
    .filter((token) => !/^[-−]?\d[\d,\.]*$/.test(token))
    .join(' ');
  return text.trim();
}

/**
 * Build a short label for the account/card (e.g. "Leumi ****12", "Cal ****1234").
 * Scraper account objects typically have accountNumber (or last4Digits).
 */
function getAccountName(providerLabel, account) {
  const num = account.accountNumber || account.last4Digits || '';
  const suffix = num ? ` ****${String(num).slice(-4)}` : '';
  return `${providerLabel}${suffix}`.trim();
}

function getLast4FromAccount(account) {
  const raw = account?.accountNumber || account?.last4Digits || '';
  const s = String(raw);
  return s.slice(-4);
}

function getUserNameForAccount(account) {
  const last4 = getLast4FromAccount(account);
  return CARD_USER_NAME_BY_LAST4[last4] || 'חשבון משותף';
}

function mapTransactionToRow(providerLabel, providerKey, account, txn, ownerLabel = 'Mine') {
  const isInstallment =
    txn.installments && Number(txn.installments.total) > 1;

  let amount = normalizeAmountFromTxn(txn, isInstallment);

  let description = txn.description || '';
  if (isInstallment) {
    const number = txn.installments.number;
    const total = txn.installments.total;
    description = `${description} (${number}/${total})`;
  }

  const autoCategory = pickCategory(description, amount, CURRENT_USER_RULES);
  const formattedDate = formatTransactionDate(txn.processedDate || txn.date);

  const userName = getUserNameForAccount(account);

  // Transaction Hash = Date + Description + Amount + User_Name (unique string for dedup)
  const transactionHash = getTransactionHash(
    formattedDate,
    description,
    amount,
    userName,
  );
  const accountName = getAccountName(providerLabel, account);

  return {
    Date: formattedDate,
    Amount: amount,
    Description: description,
    Category: autoCategory,
    Provider: providerLabel,
    Bank_Transaction_ID: transactionHash,
    Owner: ownerLabel,
    Account_Name: accountName,
    User_Name: userName,
  };
}

const SCRAPER_NAVIGATION_TIMEOUT_MS = 90000;
const SCRAPER_SELECTOR_TIMEOUT_MS = 90000;
const SMS_MANUAL_WAIT_MS = 5000;

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function scrapeBank({
  label,
  providerKey,
  companyId,
  credentials,
  needsSmsPrompt = false,
  ownerLabel = 'Mine',
  filterTxn = null,
  startDateOverride = null,
  onFailure = () => {},
  extraScraperOptions = {},
}) {
  const rows = [];

  try {
    const startDate = startDateOverride
      ? new Date(startDateOverride)
      : (() => {
          const d = new Date();
          d.setMonth(d.getMonth() - 12);
          return d;
        })();

    const scraperOptions = {
      companyId,
      startDate,
      combineInstallments: false,
      showBrowser: true,
      ...extraScraperOptions,
    };

    if (needsSmsPrompt) {
      scraperOptions.timeout = SCRAPER_NAVIGATION_TIMEOUT_MS;
      scraperOptions.defaultTimeout = SCRAPER_SELECTOR_TIMEOUT_MS;
    }

    const scraper = createScraper(scraperOptions);

    if (needsSmsPrompt) {
      console.log('Waiting for manual SMS entry... Check the browser window when it opens.');
      await delay(SMS_MANUAL_WAIT_MS);
    }

    const result = await scraper.scrape(credentials);

    if (!result.success) {
      console.error(
        `Scraping failed for ${label}: ${result.errorType} - ${result.errorMessage}`
      );
      onFailure(`${result.errorType} - ${result.errorMessage}`);
      return rows;
    }

    for (const account of result.accounts || []) {
      for (const txn of account.txns || []) {
        // Not final yet (Max even reports 0); it is synced once it is completed
        if (txn.status === 'pending') continue;
        if (typeof filterTxn === 'function') {
          const keep = filterTxn({ account, txn });
          if (!keep) continue;
        }
        const row = mapTransactionToRow(label, providerKey, account, txn, ownerLabel);
        rows.push(row);
      }
    }

    const accountCount = (result.accounts || []).length;
    console.log(
      `Scraped ${rows.length} transactions from ${label} (${accountCount} account(s), Owner: ${ownerLabel})`
    );
  } catch (err) {
    console.error(`Error scraping ${label}:`, err.message || err);
    onFailure(err.message || String(err));
  }

  return rows;
}

// -------------------------
// Leumi credit cards (UI)
// -------------------------
async function clickByText(page, text, timeoutMs = 45000) {
  const xpath = `//*[self::a or self::button or self::span or self::div][contains(normalize-space(.), "${text}")]`;
  await page.waitForSelector(`xpath/${xpath}`, { timeout: timeoutMs });
  const handles = await page.$$( `xpath/${xpath}` );
  if (!handles.length) throw new Error(`Could not find element with text: ${text}`);
  await handles[0].click();
}

const LEUMI_ACCOUNT_PAGE_SELECTOR = 'div.main-content, a[title="דלג לחשבון"]';
const LEUMI_ACCOUNT_URL_RE = /ebanking\/SO\/SPA\.aspx/i;
const LEUMI_STUCK_MS = 20000;

/**
 * After a successful login Leumi sometimes stays on its loading animation forever.
 * The session is already valid at that point, so reload the page once instead of
 * logging in again.
 */
async function waitForLeumiAccountPage(page, { stuckMs = LEUMI_STUCK_MS, timeoutMs = 60000 } = {}) {
  try {
    await page.waitForSelector(LEUMI_ACCOUNT_PAGE_SELECTOR, { timeout: stuckMs });
    return;
  } catch (err) {
    if (err?.name !== 'TimeoutError') throw err;
  }
  console.warn('Leumi account page is stuck after login – reloading once...');
  await page.reload({ waitUntil: 'domcontentloaded', timeout: timeoutMs });
  await page.waitForSelector(LEUMI_ACCOUNT_PAGE_SELECTOR, { timeout: timeoutMs });
}

/** Same single reload for the login that israeli-bank-scrapers performs by itself. */
async function prepareLeumiScraperPage(page) {
  let handled = false;
  page.on('framenavigated', (frame) => {
    if (handled || frame !== page.mainFrame() || !LEUMI_ACCOUNT_URL_RE.test(frame.url())) return;
    handled = true;
    // The library has its own timeouts and reports the failure if this does not help
    waitForLeumiAccountPage(page).catch(() => {});
  });
}

async function loginToLeumi(page, { username, password }) {
  // Login (based on israeli-bank-scrapers Leumi flow)
  await page.goto('https://www.leumi.co.il/he', { waitUntil: 'networkidle2' });
  await page.waitForSelector('.enter_account', { timeout: 60000 });
  const loginUrl = await page.$eval('.enter_account', (el) => el.href);
  await page.goto(loginUrl, { waitUntil: 'networkidle2' });

  // The login flow changes often. Only if the form is not shown, click "כניסה" to reveal
  // it. Never do this while typing: the same text is on the submit button.
  const usernameSelector = 'input[placeholder="שם משתמש"]';
  try {
    await page.waitForSelector(usernameSelector, { timeout: 15000 });
  } catch {
    await clickByText(page, 'כניסה', 15000);
    await page.waitForSelector(usernameSelector, { timeout: 60000 });
  }
  await page.click('input[placeholder="שם משתמש"]', { clickCount: 3 });
  await page.type('input[placeholder="שם משתמש"]', username, { delay: 10 });
  await page.click('input[placeholder="סיסמה"]', { clickCount: 3 });
  await page.type('input[placeholder="סיסמה"]', password, { delay: 10 });

  // Submit: prefer explicit "כניסה" button, fallback to type=submit
  const submitted = await page.evaluate(() => {
    const buttons = Array.from(document.querySelectorAll('button, [role="button"], a'));
    const loginBtn = buttons.find((b) => (b.textContent || '').trim() === 'כניסה');
    if (loginBtn) {
      (loginBtn).click();
      return true;
    }
    const submit = document.querySelector("button[type='submit']");
    if (submit) {
      submit.click();
      return true;
    }
    return false;
  });

  if (!submitted) {
    // last resort attempt
    await clickByText(page, 'כניסה', 20000);
  }

  // Reaching the account URL means the credentials were accepted. Poll the URL from
  // outside the page, because the login redirects destroy in-page waits.
  const deadline = Date.now() + 60000;
  while (!LEUMI_ACCOUNT_URL_RE.test(page.url())) {
    if (Date.now() > deadline) throw new Error('Leumi login did not reach the account page');
    // eslint-disable-next-line no-await-in-loop
    await delay(250);
  }
  await waitForLeumiAccountPage(page);
}

const LEUMI_CARDS_HASH = '#/ts/CardsWorld';
const LEUMI_CARD_TILE_SELECTOR = 'article.credit-card-item';

/** True when both the highlighted tile and the title above the tables show this card. */
function isLeumiCardSelected(page, last4) {
  return page.evaluate(
    (digits, tileSelector) => {
      const hasDigits = (el) =>
        new RegExp(`(^|\\D)${digits}(\\D|$)`).test(el?.innerText || '');
      const activeTiles = Array.from(document.querySelectorAll(`${tileSelector}.active`));
      const titles = Array.from(document.querySelectorAll('section.main_container h4'));
      return activeTiles.length === 1 && hasDigits(activeTiles[0]) && titles.some(hasDigits);
    },
    last4,
    LEUMI_CARD_TILE_SELECTOR,
  );
}

/** Never read (or keep) rows unless the page is still showing the requested card. */
async function assertLeumiCardSelected(page, last4) {
  if (!(await isLeumiCardSelected(page, last4))) {
    throw new Error(`Leumi page is not showing card ${last4}; its rows were not used`);
  }
}

/** Tables are removed and re-rendered on every change: wait until the rows stop changing. */
async function waitForLeumiRowsToSettle(page, { quietMs = 2000, timeoutMs = 20000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let previous = null;
  let stableSince = Date.now();
  while (Date.now() < deadline) {
    // eslint-disable-next-line no-await-in-loop
    const current = await page.evaluate(() =>
      Array.from(document.querySelectorAll('[role="row"], table tr'))
        // Hidden rows include the live countdown of the idle-logout warning
        .filter((row) => row.getBoundingClientRect().height > 0)
        .map((row) => row.textContent)
        .join('\n'),
    );
    if (current !== previous) {
      previous = current;
      stableSince = Date.now();
    } else if (Date.now() - stableSince >= quietMs) {
      return;
    }
    // eslint-disable-next-line no-await-in-loop
    await delay(250);
  }
  throw new Error('Leumi card transactions did not finish loading');
}

/** Open the cards page and select a card. Returns false if the account has no such card. */
async function selectLeumiCard(page, last4) {
  if (!page.url().includes(LEUMI_CARDS_HASH)) {
    await page.evaluate((hash) => {
      window.location.hash = hash;
    }, LEUMI_CARDS_HASH);
  }
  await page.waitForSelector(LEUMI_CARD_TILE_SELECTOR, { timeout: 45000 });

  const clickTile = () =>
    page.evaluate(
      (digits, tileSelector) => {
        const tile = Array.from(document.querySelectorAll(tileSelector)).find((el) =>
          new RegExp(`(^|\\D)${digits}(\\D|$)`).test(el.innerText || ''),
        );
        if (!tile) return false;
        if (!tile.classList.contains('active')) tile.click();
        return true;
      },
      last4,
      LEUMI_CARD_TILE_SELECTOR,
    );

  // Tiles may render one after another
  let clicked = await clickTile();
  for (let i = 0; !clicked && i < 20; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    await delay(500);
    // eslint-disable-next-line no-await-in-loop
    clicked = await clickTile();
  }
  if (!clicked) return false;

  for (let i = 0; i < 60; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    if (await isLeumiCardSelected(page, last4)) break;
    // eslint-disable-next-line no-await-in-loop
    await delay(250);
  }
  await assertLeumiCardSelected(page, last4);
  await waitForLeumiRowsToSettle(page);
  return true;
}

/** Read the transaction tables as text, keyed by column title rather than position. */
function readLeumiCardTables(page) {
  return page.evaluate(() => {
    const text = (el) => (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
    const monthRe = /^[א-ת]+ 20\d{2}$/;
    const selectedMonth =
      Array.from(document.querySelectorAll('.ts-dropdown'))
        .map(text)
        .find((t) => monthRe.test(t)) || null;

    const tables = Array.from(document.querySelectorAll('[role="table"]'))
      .filter((table) => table.getBoundingClientRect().height > 0)
      .map((table) => {
        const headers = Array.from(table.querySelectorAll('th, [role="columnheader"]')).map(text);
        const rows = Array.from(table.querySelectorAll('[role="row"]'))
          .map((row) =>
            Array.from(row.querySelectorAll('td, [role="cell"], [role="gridcell"]')).map(text),
          )
          .filter((cells) => cells.length);
        return { label: table.getAttribute('aria-label') || '', headers, rows };
      });
    return { selectedMonth, tables };
  });
}

const LEUMI_COLUMNS = {
  DATE: 'תאריך העסקה',
  MERCHANT: 'שם בית העסק',
  DETAILS: 'פרטים',
  CHARGE: 'סכום חיוב', // always ILS; "סכום העסקה" may be foreign or the full installments price
};

function parseLeumiDate(raw) {
  const m = String(raw || '').match(/^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})$/);
  if (!m) return null;
  const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  const date = new Date(year, Number(m[2]) - 1, Number(m[1]));
  return date.getDate() === Number(m[1]) ? date : null;
}

/** A charge in ILS as a number, or null if it is missing or in another currency. */
function parseLeumiCharge(raw) {
  const value = String(raw || '').replace(/[\u200e\u200f\u202a-\u202e₪,\s]/g, '').replace(/−/g, '-');
  if (!/^(-?\d+(\.\d+)?|\d+(\.\d+)?-)$/.test(value)) return null;
  return value.endsWith('-') ? -Number(value.slice(0, -1)) : Number(value);
}

/**
 * Turn the card tables into transactions in the shape of israeli-bank-scrapers.
 * - Pending tables have no charge column yet; they are skipped until charged.
 * - "לידיעה בלבד" rows were already debited from the bank account (immediateCharge).
 */
function parseLeumiCardTables({ tables }) {
  const txns = [];
  let pending = 0;
  let skipped = 0;

  for (const { label, headers, rows } of tables) {
    const col = (name) => headers.indexOf(name);
    if (col(LEUMI_COLUMNS.DATE) === -1 || col(LEUMI_COLUMNS.MERCHANT) === -1) {
      if (rows.length) throw new Error(`Unknown Leumi card table: ${label || headers.join(', ')}`);
      continue;
    }
    if (col(LEUMI_COLUMNS.CHARGE) === -1) {
      pending += rows.length;
      continue;
    }

    for (const cells of rows) {
      const purchaseDate = parseLeumiDate(cells[col(LEUMI_COLUMNS.DATE)]);
      const charge = parseLeumiCharge(cells[col(LEUMI_COLUMNS.CHARGE)]);
      const description = cells[col(LEUMI_COLUMNS.MERCHANT)];
      if (cells.length !== headers.length || !purchaseDate || charge == null || !description) {
        skipped += 1;
        continue;
      }
      if (charge === 0) continue; // cancelled or waived, no money moved

      const m = (cells[col(LEUMI_COLUMNS.DETAILS)] || '').match(
        /תשלום\s*-?\s*(\d+)\s*מ\s*-?\s*(\d+)/,
      );
      const installments = m ? { number: Number(m[1]), total: Number(m[2]) } : undefined;
      // Every payment is listed with the purchase date; place it in its own month
      const date = format(
        installments ? addMonths(purchaseDate, installments.number - 1) : purchaseDate,
        'yyyy-MM-dd',
      );
      txns.push({
        date,
        processedDate: date,
        purchaseDate: format(purchaseDate, 'yyyy-MM-dd'),
        description,
        // Same sign convention as israeli-bank-scrapers: expense < 0, refund > 0
        chargedAmount: -charge,
        originalAmount: -charge,
        installments,
        immediateCharge: label.includes('לידיעה בלבד'),
      });
    }
  }
  return { txns, pending, skipped };
}

/**
 * Two identical purchases on one day are two real transactions. Give the second one
 * (and so on) its own ID, so that de-duplication does not drop it.
 */
function numberRepeatedRows(rows) {
  const counts = new Map();
  return rows.map((row) => {
    const id = row.Bank_Transaction_ID;
    const count = (counts.get(id) || 0) + 1;
    counts.set(id, count);
    return count === 1 ? row : { ...row, Bank_Transaction_ID: `${id}|x${count}` };
  });
}

/** The account shows card charges as "לאומי ויזה"; the card pages list the same money in detail. */
function isLeumiCardDebit(txn) {
  return /^לאומי\s*ויזה/.test(String(txn.description || '').trim());
}

/**
 * Card debits of the account that no card data explains. A debit is explained by the
 * immediate charges of one card and day, or by the monthly bill of one card.
 */
function findUnexplainedLeumiDebits(debits, cardTxns) {
  const totals = new Map();
  for (const t of cardTxns) {
    const key = [t.last4, t.immediateCharge ? t.purchaseDate : t.billingMonth].join('|');
    totals.set(key, (totals.get(key) || 0) + t.chargedAmount);
  }
  const available = Array.from(totals.values());
  return debits.filter((debit) => {
    const i = available.findIndex((total) => Math.abs(total - debit.chargedAmount) < 0.01);
    if (i === -1) return true;
    available.splice(i, 1);
    return false;
  });
}

/** The account shows the Max bill as "מקס איט פיננסים"; Max itself lists the same money in detail. */
function isMaxCardDebit(txn) {
  return /^מקס\s*איט/.test(String(txn.description || '').trim());
}

/** Max debits of the account that differ from the total of the Max rows charged that day. */
function findUnexplainedMaxDebits(debits, maxRows) {
  return debits.filter((debit) => {
    const date = formatTransactionDate(debit.date);
    const total = maxRows
      .filter((row) => row.Date === date)
      .reduce((sum, row) => sum + row.Amount, 0);
    return Math.abs(total - debit.chargedAmount) >= 0.01;
  });
}

/** Scrape one card. Expects `page` to be logged in to Leumi already. */
async function scrapeLeumiCardOnPage(page, { last4, monthsBack = 12 }) {
  if (!(await selectLeumiCard(page, last4))) {
    return { found: false, txns: [] };
  }

  const parsed = [];

  async function openMonthDropdown() {
    // In the screenshots this is a dropdown that shows a month label like "אפריל 2026".
    // We prefer clicking the visible month trigger (regex match), then fallback to combobox/select.
    const clicked = await page.evaluate(() => {
      const monthRe =
        /(ינואר|פברואר|מרץ|אפריל|מאי|יוני|יולי|אוגוסט|ספטמבר|אוקטובר|נובמבר|דצמבר)\s+20\d{2}/;
      const candidates = Array.from(
        document.querySelectorAll(
          '[role="combobox"], [aria-haspopup="listbox"], select, button, a, [role="button"]',
        ),
      );

      for (const el of candidates) {
        const raw = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
        if (!raw) continue;
        if (!monthRe.test(raw)) continue;
        el.click();
        return true;
      }

      // Fallback: click the first combobox/select we can find
      const any =
        document.querySelector('[role="combobox"]') ||
        document.querySelector('[aria-haspopup="listbox"]') ||
        document.querySelector('select');
      if (!any) return false;
      (any).click();
      return true;
    });

    if (!clicked) {
      try {
        const debug = await page.evaluate(() => {
          const els = Array.from(
            document.querySelectorAll(
              '[role], [aria-haspopup], select, button, a, [class*="select"], [class*="dropdown"]',
            ),
          ).slice(0, 120);
          return els.map((el) => {
            const role = el.getAttribute('role') || '';
            const hasPopup = el.getAttribute('aria-haspopup') || '';
            const cls = (el.getAttribute('class') || '').split(/\s+/).slice(0, 6).join(' ');
            const txt = ((el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim()).slice(0, 60);
            return { role, hasPopup, cls, txt };
          });
        });
        console.log(`[Leumi ${last4}] Month dropdown debug candidates:`, debug.slice(0, 30));
      } catch {
        // ignore
      }
      await page.screenshot({
        path: path.resolve(__dirname, `leumi-${last4}-month-trigger-missing.png`),
        fullPage: true,
      });
      throw new Error('Could not locate month dropdown trigger.');
    }
  }

  async function selectMonthByLabel(monthLabel) {
    console.log(`[Leumi ${last4}] Selecting month: ${monthLabel}`);
    // open dropdown and select the option
    await openMonthDropdown();
    let optionClicked = false;
    try {
      // Prefer clicking inside the opened month menu (not the trigger)
      optionClicked = await page.evaluate((lbl) => {
        const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
        const monthRe =
          /(ינואר|פברואר|מרץ|אפריל|מאי|יוני|יולי|אוגוסט|ספטמבר|אוקטובר|נובמבר|דצמבר)\s+20\d{2}/;

        const nodes = Array.from(document.querySelectorAll('body *'))
          .map((el) => ({ el, t: norm(el.innerText || el.textContent) }))
          .filter((x) => x.t && monthRe.test(x.t) && x.t.length <= 30);

        // Find a parent container that contains many month options (opened dropdown list)
        const parentCount = new Map();
        for (const n of nodes) {
          const p = n.el.parentElement;
          if (!p) continue;
          parentCount.set(p, (parentCount.get(p) || 0) + 1);
        }
        const bestParent = Array.from(parentCount.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || null;

        const scope = bestParent ? Array.from(bestParent.querySelectorAll('*')) : Array.from(document.querySelectorAll('body *'));
        const candidates = scope
          .map((el) => ({ el, t: norm(el.innerText || el.textContent) }))
          .filter((x) => x.t && x.t === lbl);
        const opt = candidates[0]?.el || null;
        if (!opt) return false;
        opt.click();
        return true;
      }, monthLabel);
    } catch {
      // ignore
    }

    if (!optionClicked) {
      // fallback: generic text click (works for some layouts)
      await clickByText(page, monthLabel, 20000);
    }
    // best-effort: ensure UI reflects the chosen month
    try {
      await page.waitForFunction(
        (lbl) => (document.body?.innerText || '').replace(/\s+/g, ' ').includes(lbl),
        { timeout: 15000 },
        monthLabel,
      );
    } catch {
      // ignore (some UIs don't echo the selected label in body text)
    }
  }

  async function autoScrollForMoreRows() {
    // Many Leumi tables lazy-load rows on scroll. We scroll the main window and any
    // overflow containers to encourage loading.
    for (let i = 0; i < 12; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await page.evaluate(() => {
        const byScrollHeight = (el) => {
          try {
            const before = el.scrollTop;
            el.scrollTop = el.scrollHeight;
            return el.scrollTop !== before;
          } catch {
            return false;
          }
        };

        window.scrollBy(0, window.innerHeight * 0.9);

        const candidates = Array.from(document.querySelectorAll('div, section'))
          .filter((el) => {
            const st = getComputedStyle(el);
            const canScroll =
              (st.overflowY === 'auto' || st.overflowY === 'scroll') &&
              el.scrollHeight > el.clientHeight + 50;
            if (!canScroll) return false;
            const t = (el.innerText || '').replace(/\s+/g, ' ');
            return t.includes('תאריך') && t.includes('סכום');
          })
          .slice(0, 6);
        for (const el of candidates) byScrollHeight(el);
      });
      // eslint-disable-next-line no-await-in-loop
      await delay(600);
    }
  }

  async function getRecentMonthLabels() {
    // Try native <select> first (fast), otherwise open dropdown and read role="option" labels.
    const fromSelect = await page.evaluate(() => {
      const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
      const selects = Array.from(document.querySelectorAll('select'));
      let best = null;
      for (const sel of selects) {
        const opts = Array.from(sel.querySelectorAll('option'))
          .map((o) => norm(o.textContent))
          .filter(Boolean);
        // Heuristic: month list includes a year and Hebrew text, and has enough options
        if (opts.length >= 6 && opts.some((t) => /20\d{2}/.test(t))) {
          best = opts;
          break;
        }
      }
      return best;
    });

    if (Array.isArray(fromSelect) && fromSelect.length) return fromSelect;

    // Custom dropdown: open and read options by text pattern
    await openMonthDropdown();
    await delay(400);
    const fromOptions = await page.evaluate(() => {
      const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
      const monthRe =
        /(ינואר|פברואר|מרץ|אפריל|מאי|יוני|יולי|אוגוסט|ספטמבר|אוקטובר|נובמבר|דצמבר)\s+20\d{2}/;
      const nodes = Array.from(document.querySelectorAll('body *'))
        .map((el) => ({ el, t: norm(el.innerText || el.textContent) }))
        .filter((x) => x.t && monthRe.test(x.t) && x.t.length <= 30);

      if (!nodes.length) return null;

      const parentCount = new Map();
      for (const n of nodes) {
        const p = n.el.parentElement;
        if (!p) continue;
        parentCount.set(p, (parentCount.get(p) || 0) + 1);
      }
      const bestParent = Array.from(parentCount.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
      const scope = bestParent ? Array.from(bestParent.querySelectorAll('*')) : Array.from(document.querySelectorAll('body *'));
      const texts = scope
        .map((el) => norm(el.innerText || el.textContent))
        .filter((t) => t && monthRe.test(t) && t.length <= 30);
      const unique = [];
      const seen = new Set();
      for (const t of texts) {
        if (seen.has(t)) continue;
        seen.add(t);
        unique.push(t);
      }
      return unique.length ? unique : null;
    });
    return fromOptions || [];
  }

  async function fetchMonthByLabel(label) {
    await selectMonthByLabel(label);

    // wait for table to update
    await delay(2000);

    await autoScrollForMoreRows();
    await waitForLeumiRowsToSettle(page);

    await assertLeumiCardSelected(page, last4);
    const tables = await readLeumiCardTables(page);
    await assertLeumiCardSelected(page, last4);
    if (tables.selectedMonth !== label) {
      throw new Error(`Leumi card page did not switch to ${label}`);
    }

    const { txns, pending, skipped } = parseLeumiCardTables(tables);
    const immediate = txns.filter((t) => t.immediateCharge).length;
    console.log(
      `[Leumi ${last4}] ${label}: ${txns.length} charged (${immediate} immediate), ${pending} pending skipped`,
    );
    if (skipped) {
      console.warn(`[Leumi ${last4}] WARNING: ${skipped} rows in ${label} could not be read`);
    }
    parsed.push(...txns.map((t) => ({ ...t, billingMonth: label })));
  }

  const monthLabels = (await getRecentMonthLabels()).slice(0, monthsBack);
  if (!monthLabels.length) {
    await page.screenshot({
      path: path.resolve(__dirname, `leumi-${last4}-month-options-missing.png`),
      fullPage: true,
    });
    throw new Error('Could not read month options from dropdown.');
  }

  console.log(`[Leumi ${last4}] Month options (first ${monthsBack}):`, monthLabels);

  for (const label of monthLabels) {
    // eslint-disable-next-line no-await-in-loop
    await fetchMonthByLabel(label);
  }

  if (!parsed.length) {
    await page.screenshot({
      path: path.resolve(__dirname, `leumi-${last4}-debug.png`),
      fullPage: true,
    });
  }

  return { found: true, txns: parsed };
}

/**
 * Scrape several Leumi cards with a single login.
 * Returns one result per card: { last4, found, txns, error }. A failure in one card
 * does not stop the others; a failed login is reported for all of them.
 */
async function scrapeLeumiCardsUI({ username, password, cards, monthsBack = 12, headless = false }) {
  const browser = await puppeteer.launch({
    headless: !!headless,
    defaultViewport: null,
  });

  try {
    const page = await browser.newPage();
    try {
      await loginToLeumi(page, { username, password });
    } catch (error) {
      return cards.map((last4) => ({ last4, found: false, txns: [], error }));
    }

    const results = [];
    for (const last4 of cards) {
      try {
        // eslint-disable-next-line no-await-in-loop
        const result = await scrapeLeumiCardOnPage(page, { last4, monthsBack });
        results.push({ last4, ...result });
      } catch (error) {
        results.push({ last4, found: false, txns: [], error });
      }
    }
    return results;
  } finally {
    await browser.close();
  }
}

let CURRENT_USER_RULES = [];

/** Merchant text for comparing with rules: no quotes, punctuation, amounts or "(2/3)". */
function normalizeRuleText(text) {
  return normalizeDescriptionForRules(String(text || '').replace(/\(\d+\/\d+\)\s*$/, ''))
    .toLowerCase()
    .replace(/["'״׳]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Category of the best rule: an exact merchant, else the longest whole-word match. */
function matchUserRule(description, rules) {
  const text = normalizeRuleText(description);
  if (!text) return null;
  let best = null;
  let bestLength = 0;
  for (const rule of rules) {
    const pattern = normalizeRuleText(rule.pattern);
    if (!pattern) continue;
    if (pattern === text) return rule.category || null;
    if (pattern.length > bestLength && ` ${text} `.includes(` ${pattern} `)) {
      best = rule.category || null;
      bestLength = pattern.length;
    }
  }
  return best;
}

/** Money in is income. Money out follows the user's rules, then the built-in keywords. */
function pickCategory(description, amount, rules) {
  if (amount > 0) return CATEGORY_LABELS.INCOME;
  const expenseRules = rules.filter((rule) => rule.category !== CATEGORY_LABELS.INCOME);
  return matchUserRule(description, expenseRules) || categorizeDescription(description);
}

function parseDaysArg() {
  const idx = process.argv.findIndex((a) => a === '--days');
  if (idx === -1 || !process.argv[idx + 1]) return null;
  const n = parseInt(process.argv[idx + 1], 10);
  return Number.isFinite(n) ? n : null;
}

async function runSync(options = {}) {
  const { clearFirst = false, daysBack = null, headless = false } = options;

  // Two months even in a short sync: pending rows are skipped, and a purchase made just
  // before the billing date may be charged only after the next month has opened.
  const syncMonthsBack = daysBack != null && daysBack <= 31 ? 2 : 12;
  const bankStartDate =
    daysBack != null && daysBack <= 31
      ? (() => {
          const d = new Date();
          d.setDate(d.getDate() - Math.min(daysBack, 31));
          return d;
        })()
      : null;

  console.log('Starting sync...');
  if (daysBack != null) {
    console.log(`Short sync: last ${daysBack} days (Leumi cards: ${syncMonthsBack} month(s), bank: ${bankStartDate ? daysBack + ' days' : '12 months'})`);
  }
  if (headless) console.log('Running in headless mode (no browser window).');

  const doc = await getGoogleDoc();
  const sheet = await getOrCreateTransactionsSheet(doc);
  CURRENT_USER_RULES = await loadUserRules(doc);
  console.log(
    `Loaded ${CURRENT_USER_RULES.length} user rules from sheet "${USER_RULES_SHEET_TITLE}"`,
  );

  // Tell user exactly where we're writing
  console.log('');
  console.log('--- Sheet location ---');
  console.log('Spreadsheet ID:', GOOGLE_SHEETS_SPREADSHEET_ID);
  console.log('Tab name:', TRANSACTIONS_SHEET_TITLE);
  console.log('------------------------');
  console.log('');

  if (clearFirst) {
    console.log('Clearing sheet (--clear): clearing values in all data rows...');
    // Clear cell values in bulk (avoids per-row delete quota)
    await sheet.clearRows();
    await sheet.setHeaderRow(TRANSACTIONS_HEADERS);
    console.log('Sheet cleared. Header row set.');
  }

  const existingHashes = await getExistingTransactionHashes(sheet);
  const existingBaseKeys = await getExistingBaseTransactionKeys(sheet);

  console.log(
    `Loaded ${existingHashes.size} existing transaction hashes from sheet`
  );

  const allNewRows = [];
  let cardRowsCount = 0;
  let bankRowsCount = 0;
  // Max filters by purchase date but charges up to about a month later
  const maxStartDate = bankStartDate ? new Date(Date.now() - 60 * 24 * 60 * 60 * 1000) : null;
  const leumiCardTxns = [];
  const leumiCardDebits = [];
  const maxCardDebits = [];
  const allMaxRows = [];
  const maxConfigured = Boolean(
    (MAX_USERNAME && MAX_PASSWORD) || (MAX_WIFE_USERNAME && MAX_WIFE_PASSWORD),
  );

  // Track every source so a failed login is reported instead of looking like "0 new"
  let attempted = 0;
  const failures = [];
  const startSource = (source) => {
    attempted += 1;
    return (reason) => failures.push({ source, reason });
  };

  // Leumi cards (via Leumi website UI)
  if (LEUMI_USERNAME && LEUMI_PASSWORD) {
    const cards = ['5585', '5544'];
    const onCardFailure = new Map(
      cards.map((last4) => [last4, startSource(`Leumi card ${last4}`)]),
    );
    console.log(
      `Scraping Leumi cards ${cards.join(', ')} (UI, one login) for last ${syncMonthsBack} month(s)...`,
    );
    let cardResults;
    try {
      cardResults = await scrapeLeumiCardsUI({
        username: LEUMI_USERNAME,
        password: LEUMI_PASSWORD,
        cards,
        monthsBack: syncMonthsBack,
        headless,
      });
    } catch (error) {
      // e.g. the browser could not be launched
      cardResults = cards.map((last4) => ({ last4, found: false, txns: [], error }));
    }

    for (const { last4, found, txns, error } of cardResults) {
      if (error) {
        console.warn(`Leumi card ${last4} (UI) scrape failed:`, error?.message || error);
        onCardFailure.get(last4)(error?.message || String(error));
      } else if (found && txns.length) {
        leumiCardTxns.push(...txns.map((txn) => ({ ...txn, last4 })));
        const account = { accountNumber: last4 };
        const cardRows = txns.map((txn) =>
          mapTransactionToRow('Leumi', 'leumi', account, txn, 'Mine'),
        );
        allNewRows.push(...cardRows);
        cardRowsCount += cardRows.length;
        console.log(`Leumi card ${last4} (UI) scraped: ${cardRows.length} txns`);
      } else {
        console.warn(`Leumi card ${last4} (UI): card not found or no transactions extracted.`);
        // An empty month is legitimate; a missing card is not
        if (!found) onCardFailure.get(last4)('card not found');
      }
    }
  } else {
    console.warn('Skipping Leumi cards – credentials not set in .env');
  }

  // Leumi current account (עובר ושב) – general bank movements
  if (LEUMI_USERNAME && LEUMI_PASSWORD) {
    console.log(
      bankStartDate
        ? `Scraping Leumi current account (bank movements) for last ${daysBack} days...`
        : 'Scraping Leumi current account (bank movements) for last 12 months...',
    );
    const leumiBankRows = await scrapeBank({
      label: 'Leumi',
      providerKey: 'leumi',
      companyId: CompanyTypes.leumi,
      credentials: { username: LEUMI_USERNAME, password: LEUMI_PASSWORD },
      needsSmsPrompt: false,
      ownerLabel: 'Joint Bank',
      onFailure: startSource('Leumi current account'),
      startDateOverride: bankStartDate || undefined,
      // Leave the library enough time for the single reload of a stuck page
      extraScraperOptions: { defaultTimeout: 60000, preparePage: prepareLeumiScraperPage },
      filterTxn: ({ account, txn }) => {
        // The sheet is in ILS only; the library also returns foreign currency accounts
        if (account.currency && account.currency !== 'ILS') return false;

        const desc = `${txn.description || ''} ${txn.memo || ''}`;
        const normalized = desc.replace(/\s+/g, ' ').trim();
        const lower = normalized.toLowerCase();

        // Skip generic credit-card bill lines
        if (lower.includes('חיוב כרטיס') || lower.includes('חיוב אשראי')) {
          return false;
        }

        // Card charges (the monthly bill and immediate ones) are already in the card rows
        if (isLeumiCardDebit(txn)) {
          leumiCardDebits.push(txn);
          return false;
        }
        if (maxConfigured && isMaxCardDebit(txn)) {
          maxCardDebits.push(txn);
          return false;
        }

        return true;
      },
    });
    allNewRows.push(...leumiBankRows);
    bankRowsCount += leumiBankRows.length;
    console.log(`Leumi current account scraped: ${leumiBankRows.length} txns (after filtering card bills)`);

    const unexplained = findUnexplainedLeumiDebits(leumiCardDebits, leumiCardTxns);
    console.log(
      `Leumi card debits in the account: ${leumiCardDebits.length} left out, ${leumiCardDebits.length - unexplained.length} matched to card transactions`,
    );
    for (const txn of unexplained) {
      console.warn(
        `WARNING: card debit of ${formatTransactionDate(txn.date)} (${txn.chargedAmount}) does not match the card transactions`,
      );
    }
  }

  // Max – Mine
  if (MAX_USERNAME && MAX_PASSWORD) {
    const maxRows = await scrapeBank({
      label: 'Max',
      providerKey: 'max',
      companyId: CompanyTypes.max,
      credentials: { username: MAX_USERNAME, password: MAX_PASSWORD },
      needsSmsPrompt: true,
      ownerLabel: 'Mine',
      onFailure: startSource('Max (Mine)'),
      startDateOverride: maxStartDate || undefined,
    });
    allNewRows.push(...maxRows);
    allMaxRows.push(...maxRows);
    cardRowsCount += maxRows.length;
  } else {
    console.warn('Skipping Max (Mine) – credentials not set in .env');
  }

  // Max – Hers
  if (MAX_WIFE_USERNAME && MAX_WIFE_PASSWORD) {
    const maxWifeRows = await scrapeBank({
      label: 'Max',
      providerKey: 'max',
      companyId: CompanyTypes.max,
      credentials: { username: MAX_WIFE_USERNAME, password: MAX_WIFE_PASSWORD },
      needsSmsPrompt: true,
      ownerLabel: 'Hers',
      onFailure: startSource('Max (Hers)'),
      startDateOverride: maxStartDate || undefined,
    });
    allNewRows.push(...maxWifeRows);
    allMaxRows.push(...maxWifeRows);
    cardRowsCount += maxWifeRows.length;
  }

  for (const txn of findUnexplainedMaxDebits(maxCardDebits, allMaxRows)) {
    console.warn(
      `WARNING: Max debit of ${formatTransactionDate(txn.date)} (${txn.chargedAmount}) does not match the Max transactions`,
    );
  }

  console.log(
    `Total scraped rows (before de-dup): ${allNewRows.length}`
  );
  console.log(
    `Breakdown before de-dup – Cards: ${cardRowsCount}, General bank: ${bankRowsCount}`
  );

  // Totals per user (useful even before dedup)
  const totalsByUser = new Map();
  for (const row of allNewRows) {
    const user = row.User_Name || 'חשבון משותף';
    const amount = typeof row.Amount === 'number' ? row.Amount : Number(row.Amount) || 0;
    const current = totalsByUser.get(user) || { count: 0, spent: 0, income: 0, net: 0 };
    current.count += 1;
    if (amount < 0) current.spent += Math.abs(amount);
    if (amount > 0) current.income += amount;
    current.net += amount;
    totalsByUser.set(user, current);
  }

  let added = 0;
  let skipped = 0;
  const rowsToInsert = [];

  for (const row of numberRepeatedRows(allNewRows)) {
    const hash = row.Bank_Transaction_ID; // Transaction Hash = Date|Description|Amount
    if (!hash) continue;

    if (existingHashes.has(hash)) {
      skipped += 1;
      continue;
    }
    const baseKey = buildUniqueTransactionKey(row.Date, row.Description, row.Amount);
    existingHashes.add(hash);
    existingBaseKeys.add(baseKey);
    rowsToInsert.push(row);
    added += 1;
  }

  if (rowsToInsert.length > 0) {
    await sheet.addRows(rowsToInsert);
  }

  console.log('');
  console.log('--- Totals per user (scraped) ---');
  for (const [user, t] of Array.from(totalsByUser.entries()).sort((a, b) =>
    a[0].localeCompare(b[0], 'he'),
  )) {
    console.log(
      `${user}: ${t.count} tx | spent ₪${t.spent.toFixed(2)} | income ₪${t.income.toFixed(2)} | net ₪${t.net.toFixed(2)}`,
    );
  }
  console.log('--------------------------------');
  console.log('');
  console.log('--- Sync summary ---');
  console.log(`Added ${added} new transactions, Skipped ${skipped} duplicates.`);
  console.log(`Sources: ${attempted - failures.length} succeeded, ${failures.length} failed.`);
  console.log('--------------------');

  const exitCode = getSyncExitCode({ attempted, failures });
  if (exitCode === EXIT_CODES.OK) {
    console.log('Sync completed.');
  } else {
    for (const { source, reason } of failures) {
      console.error(`FAILED: ${source} - ${reason}`);
    }
    if (!attempted) console.error('FAILED: no sources are configured in .env');
    console.error(
      exitCode === EXIT_CODES.PARTIAL
        ? 'Sync completed with errors.'
        : 'Sync failed: no source was scraped.',
    );
  }

  return { added, skipped, attempted, failures, exitCode };
}

/**
 * One-off cleanup helper: re-apply CATEGORY_MAP to all existing rows in the sheet.
 * This is safe to run multiple times – it only updates the Category column.
 */
async function forceRecategorizeSheet() {
  console.log('Starting forceRecategorizeSheet – recategorizing all rows...');

  const doc = await getGoogleDoc();
  const sheet = await getOrCreateTransactionsSheet(doc);
  const rows = await sheet.getRows();

  console.log(`Loaded ${rows.length} rows from sheet for recategorization.`);

  let updated = 0;

  for (const row of rows) {
    const description = row.get('Description') || '';
    const newCategory = categorizeDescription(description);

    if (row.get('Category') !== newCategory) {
      row.set('Category', newCategory);
      // eslint-disable-next-line no-await-in-loop
      await row.save();
      updated += 1;
    }
  }

  console.log(`forceRecategorizeSheet complete. Updated ${updated} rows.`);
}

if (require.main === module) {
  const clearFirst = process.argv.includes('--clear');
  const leumiCardArgIndex = process.argv.findIndex((a) => a === '--leumi-card');
  const leumiCardLast4 =
    leumiCardArgIndex !== -1 ? process.argv[leumiCardArgIndex + 1] : null;

  if (leumiCardLast4 === '5544' || leumiCardLast4 === '5585') {
    (async () => {
      console.log(`Running Leumi card sync for ${leumiCardLast4} (6 months)...`);
      if (!LEUMI_USERNAME || !LEUMI_PASSWORD) {
        throw new Error('Missing LEUMI_USERNAME/LEUMI_PASSWORD in .env');
      }
      const doc = await getGoogleDoc();
      const sheet = await getOrCreateTransactionsSheet(doc);
      const existingHashes = await getExistingTransactionHashes(sheet);

      const [result] = await scrapeLeumiCardsUI({
        username: LEUMI_USERNAME,
        password: LEUMI_PASSWORD,
        cards: [leumiCardLast4],
        monthsBack: 6,
      });
      if (result.error) throw result.error;

      if (!result.found) {
        console.error(`Card ${leumiCardLast4} not found under "הכרטיסים בחשבון שלי".`);
        process.exitCode = EXIT_CODES.ALL_FAILED;
        return;
      }

      console.log(`Found ${result.txns.length} raw transactions for card ${leumiCardLast4} (UI).`);

      const account = { accountNumber: leumiCardLast4 };
      const rows = numberRepeatedRows(
        result.txns.map((txn) => mapTransactionToRow('Leumi', 'leumi', account, txn, 'Mine')),
      );

      let added = 0;
      let skipped = 0;
      const toInsert = [];
      for (const row of rows) {
        if (existingHashes.has(row.Bank_Transaction_ID)) {
          skipped += 1;
          continue;
        }
        existingHashes.add(row.Bank_Transaction_ID);
        toInsert.push(row);
        added += 1;
      }

      if (toInsert.length) await sheet.addRows(toInsert);
      console.log(`Leumi ${leumiCardLast4} summary: Added ${added}, Skipped ${skipped}.`);
    })().catch((err) => {
      console.error('Fatal error during Leumi card sync:', err);
      process.exit(EXIT_CODES.FATAL);
    });
  } else {
    const daysBack = parseDaysArg();
    const headless = process.argv.includes('--headless');
    runSync({ clearFirst, daysBack: daysBack ?? undefined, headless })
    .then(({ exitCode }) => {
      process.exitCode = exitCode;
      if (clearFirst) {
        console.log('Re-sync after clear finished. Each transaction should appear exactly once.');
      }
    })
    .catch((err) => {
      console.error('Fatal error during sync:', err);
      process.exit(EXIT_CODES.FATAL);
    });
  }
}

module.exports = {
  runSync,
  getGoogleDoc,
  getOrCreateTransactionsSheet,
  getOrCreateUserRulesSheet,
  loadUserRules,
  CATEGORY_LABELS,
  USER_RULES_SHEET_TITLE,
  getExistingTransactionHashes,
  getTransactionHash,
  categorizeDescription,
  forceRecategorizeSheet,
  normalizeAmountValue,
  buildUniqueTransactionKey,
  normalizeDescriptionForRules,
  isSplitRow,
  matchUserRule,
  pickCategory,
  scrapeBank,
  scrapeLeumiCardsUI,
  scrapeLeumiCardOnPage,
  selectLeumiCard,
  readLeumiCardTables,
  parseLeumiCardTables,
  numberRepeatedRows,
  isLeumiCardDebit,
  findUnexplainedLeumiDebits,
  isMaxCardDebit,
  findUnexplainedMaxDebits,
  mapTransactionToRow,
  loginToLeumi,
  waitForLeumiAccountPage,
  prepareLeumiScraperPage,
};

