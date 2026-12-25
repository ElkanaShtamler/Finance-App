const { JWT } = require('google-auth-library');

const COLUMNS = [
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
const RULE_COLUMNS = ['Vendor_Pattern', 'Category', 'Disabled', 'Created_At'];

const READ_TIMEOUT_MS = 8000;
const READ_ATTEMPTS = 2; // Google sometimes hangs on a single request
const WRITE_TIMEOUT_MS = 20000;

const clients = new Map();
function getClient(scope) {
  const { GOOGLE_SERVICE_ACCOUNT_EMAIL: email, GOOGLE_PRIVATE_KEY: key } = process.env;
  if (!email || !key) throw new Error('Google credentials are not configured');
  if (!clients.has(scope)) {
    clients.set(
      scope,
      new JWT({
        email,
        // Pasted from a .env file, the key may still have its quotes
        key: key.trim().replace(/^"|"$/g, '').replace(/\\n/g, '\n'),
        scopes: [`https://www.googleapis.com/auth/${scope}`],
      }),
    );
  }
  return clients.get(scope);
}

function getBaseUrl() {
  const id = process.env.GOOGLE_SHEETS_SPREADSHEET_ID;
  if (!id) throw new Error('GOOGLE_SHEETS_SPREADSHEET_ID is not configured');
  return `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(id)}`;
}

/** Google never answered, so the change may or may not be in the sheet. */
class UnconfirmedError extends Error {}

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Google Sheets timed out')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function read(path, scope = 'spreadsheets.readonly') {
  let lastError;
  for (let attempt = 1; attempt <= READ_ATTEMPTS; attempt += 1) {
    try {
      const request = getClient(scope).request({ url: getBaseUrl() + path });
      return (await withTimeout(request, READ_TIMEOUT_MS)).data;
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}

async function readTab(title, columns, scope) {
  const data = await read(
    `/values/${title}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING`,
    scope,
  );
  const [headers = [], ...rows] = data.values || [];
  const indexes = columns.map((name) => headers.indexOf(name));
  if (indexes.includes(-1)) throw new Error(`The ${title} tab is missing columns`);
  return { headers, rows, indexes };
}

/** All transactions as arrays in COLUMNS order, whatever the column order in the sheet. */
async function readTransactions() {
  const { rows, indexes } = await readTab('Transactions', COLUMNS);
  return {
    columns: COLUMNS,
    rows: rows
      .map((row) => indexes.map((index) => row[index] ?? ''))
      .filter((row) => row.some((value) => value !== '')),
  };
}

const toCell = (value) => {
  if (value === '' || value == null) return {};
  return {
    userEnteredValue: typeof value === 'number' ? { numberValue: value } : { stringValue: value },
  };
};

/**
 * Loads tabs for editing. Changes are collected and sent by save() as one request,
 * which Google applies completely or not at all.
 */
async function openForEditing(tabs) {
  const scope = 'spreadsheets';
  const [meta, ...contents] = await Promise.all([
    read('?fields=sheets.properties(sheetId,title)', scope),
    ...tabs.map(({ title, columns }) => readTab(title, columns, scope)),
  ]);
  const requests = [];

  const editors = tabs.map(({ title, columns }, tab) => {
    const { headers, rows, indexes } = contents[tab];
    const { sheetId } = meta.sheets.find((sheet) => sheet.properties.title === title).properties;
    return {
      rows: rows.map((values, i) => ({
        ...Object.fromEntries(columns.map((name, c) => [name, values[indexes[c]] ?? ''])),
        rowIndex: i + 1, // zero based, after the header
      })),
      update(row, changes) {
        for (const [name, value] of Object.entries(changes)) {
          requests.push({
            updateCells: {
              start: { sheetId, rowIndex: row.rowIndex, columnIndex: headers.indexOf(name) },
              rows: [{ values: [toCell(value)] }],
              fields: 'userEnteredValue',
            },
          });
        }
      },
      append(newRows) {
        requests.push({
          appendCells: {
            sheetId,
            rows: newRows.map((row) => ({ values: headers.map((name) => toCell(row[name])) })),
            fields: 'userEnteredValue',
          },
        });
      },
    };
  });

  return {
    editors,
    // Never retried: after a timeout the change may already be in the sheet
    async save() {
      if (!requests.length) return;
      const request = getClient(scope).request({
        url: `${getBaseUrl()}:batchUpdate`,
        method: 'POST',
        data: { requests },
        retry: false,
      });
      try {
        await withTimeout(request, WRITE_TIMEOUT_MS);
      } catch (err) {
        throw err.response ? err : new UnconfirmedError(err.message);
      }
    },
  };
}

module.exports = { COLUMNS, RULE_COLUMNS, UnconfirmedError, openForEditing, readTransactions };
