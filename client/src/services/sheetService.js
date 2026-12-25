const TIMEOUT_MS = 25000;

export class SignedOutError extends Error {}

function parseAmount(raw) {
  const value = Number(String(raw).replace(/,/g, ''));
  // NaN → 0 to avoid breaking aggregates
  return Number.isFinite(value) ? value : 0;
}

function parseDate(raw) {
  if (!raw) return null;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date;
}

export async function fetchSheetRows() {
  const response = await fetch('/api/transactions', { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (response.status === 401) throw new SignedOutError();
  if (!response.ok) throw new Error(`Failed to load transactions: ${response.status}`);

  const { columns, rows } = await response.json();
  return {
    rows: rows.map((values, index) => {
      const row = Object.fromEntries(columns.map((name, i) => [name, values[i]]));
      return {
        _index: index,
        rawDate: String(row.Date),
        date: parseDate(row.Date),
        description: String(row.Description),
        amount: parseAmount(row.Amount),
        category: String(row.Category),
        provider: String(row.Provider),
        bankTransactionId: String(row.Bank_Transaction_ID),
        owner: String(row.Owner),
        accountName: String(row.Account_Name),
        userName: String(row.User_Name),
      };
    }),
  };
}
