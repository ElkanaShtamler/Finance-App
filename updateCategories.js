require('dotenv').config();

const fs = require('fs');
const path = require('path');
const { JWT } = require('google-auth-library');

const {
  getGoogleDoc,
  getOrCreateTransactionsSheet,
  loadUserRules,
  matchUserRule,
  pickCategory,
  normalizeAmountValue,
  isSplitRow,
  CATEGORY_LABELS,
} = require('./sync');

const USER_RULES_SHEET_TITLE = 'User_Rules';
const { GOOGLE_SHEETS_SPREADSHEET_ID } = process.env;

async function createSheetsAuth() {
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
  await auth.authorize();
  return auth;
}

async function updateExistingCategories() {
  console.log('Starting category backfill for existing rows (batched)...');

  const doc = await getGoogleDoc();
  const sheet = await getOrCreateTransactionsSheet(doc);
  const userRules = await loadUserRules(doc);
  console.log(
    `Loaded ${userRules.length} user rules from "${USER_RULES_SHEET_TITLE}"`,
  );
  const rows = await sheet.getRows();

  console.log(`Loaded ${rows.length} rows from sheet.`);

  const changes = [];
  let splitRowsSkipped = 0;

  for (const row of rows) {
    // Split categories were chosen by hand – never re-categorize them
    if (isSplitRow(row)) {
      splitRowsSkipped += 1;
      continue;
    }
    const description = row.get('Description') || '';
    const amount = normalizeAmountValue(row.get('Amount'));
    const current = String(row.get('Category') || '').trim();
    // Set by hand for this transaction only
    if (current === CATEGORY_LABELS.NON_CASHFLOW) continue;
    // Without a rule, only fill rows that have no specific category yet
    const hasRule = amount <= 0 && matchUserRule(description, userRules);
    if (!hasRule && current && current !== CATEGORY_LABELS.VARIABLE) continue;
    const newCategory = pickCategory(description, amount, userRules);

    if (row.get('Category') !== newCategory) {
      changes.push({
        rowNumber: row.rowNumber,
        Category: newCategory,
      });
    }
  }

  console.log(`Skipped ${splitRowsSkipped} split rows.`);

  if (!changes.length) {
    console.log('No category changes needed.');
    return;
  }

  console.log(`Preparing batch update for ${changes.length} rows...`);

  const auth = await createSheetsAuth();
  const batchSize = 100;
  const categoryIndex = sheet.headerValues.indexOf('Category');
  if (categoryIndex === -1) {
    throw new Error('Category column not found in Transactions sheet');
  }
  const categoryColumn = String.fromCharCode(65 + categoryIndex);

  for (let i = 0; i < changes.length; i += batchSize) {
    const chunk = changes.slice(i, i + batchSize);
    const data = chunk.map((ch) => ({
      // Write only the Category cell, so no other column can be overwritten
      range: `'Transactions'!${categoryColumn}${ch.rowNumber}`,
      majorDimension: 'ROWS',
      values: [[ch.Category]],
    }));

    // eslint-disable-next-line no-await-in-loop
    await auth.request({
      url: `https://sheets.googleapis.com/v4/spreadsheets/${GOOGLE_SHEETS_SPREADSHEET_ID}/values:batchUpdate`,
      method: 'POST',
      data: {
        valueInputOption: 'USER_ENTERED',
        data,
      },
    });

    console.log(
      `Batch ${i / batchSize + 1} – updated ${chunk.length} rows (total so far: ${
        i + chunk.length
      }/${changes.length})`,
    );
  }

  console.log('Category backfill completed with batch updates.');
}

updateExistingCategories().catch((err) => {
  console.error('Error while updating categories:', err);
  process.exit(1);
});

