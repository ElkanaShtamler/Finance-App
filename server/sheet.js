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
const TIMEOUT_MS = 8000;
const ATTEMPTS = 2; // Google sometimes hangs on a single request

let client;
function getClient() {
  const { GOOGLE_SERVICE_ACCOUNT_EMAIL: email, GOOGLE_PRIVATE_KEY: key } = process.env;
  if (!email || !key) throw new Error('Google credentials are not configured');
  client ??= new JWT({
    email,
    // Pasted from a .env file, the key may still have its quotes
    key: key.trim().replace(/^"|"$/g, '').replace(/\\n/g, '\n'),
    scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'],
  });
  return client;
}

function withTimeout(promise) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Google Sheets timed out')), TIMEOUT_MS);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** All transactions as arrays in COLUMNS order, whatever the column order in the sheet. */
async function readTransactions() {
  const id = process.env.GOOGLE_SHEETS_SPREADSHEET_ID;
  if (!id) throw new Error('GOOGLE_SHEETS_SPREADSHEET_ID is not configured');
  const url =
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(id)}/values/Transactions` +
    '?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING';

  let lastError;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    try {
      const { data } = await withTimeout(getClient().request({ url }));
      const [headers = [], ...rows] = data.values || [];
      const indexes = COLUMNS.map((name) => headers.indexOf(name));
      if (indexes.includes(-1)) throw new Error('The Transactions tab is missing columns');
      return {
        columns: COLUMNS,
        rows: rows
          .map((row) => indexes.map((index) => row[index] ?? ''))
          .filter((row) => row.some((value) => value !== '')),
      };
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}

module.exports = { readTransactions };
