import {
  NON_CASHFLOW_CATEGORY,
  buildMonthlyAggregation,
  getFinancialMonthMeta,
} from './aggregation';

const DAY_MS = 24 * 60 * 60 * 1000;
const HISTORY_MONTHS = 6;
const MIN_MONTHS_SEEN = 4;
// Typical distance from the usual amount, as a share of it
const MAX_SPREAD = 0.35;

// Always bills, even when the amount changes from month to month
const FIXED_CATEGORIES = new Set([
  'הוצאות קבועות',
  'ביטוח',
  'תקשורת',
  'חשמל',
  'גז',
  'ועד בית',
  'תשלומים',
]);
// Shopping habits, never bills, even at the same place every month
const VARIABLE_CATEGORIES = new Set([
  'סופר',
  'אוכל בחוץ',
  'ביגוד והנעלה',
  'פארמה',
  'פנאי',
  'תחבורה ציבורית',
]);

const INSTALLMENT = /\s*\((\d+)\/(\d+)\)\s*$/;

const sum = (items, pick = (x) => x.amount) => items.reduce((total, x) => total + pick(x), 0);
const spent = (items) => Math.abs(sum(items)); // for lists of expenses only

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Same merchant and direction, regardless of punctuation and installment number. */
function merchantKey(row) {
  const name = row.description
    .replace(INSTALLMENT, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  return `${row.amount > 0 ? '+' : '-'}${name}`;
}

const startOfDay = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
const dayOfMonth = (date, month) =>
  Math.round((startOfDay(date) - startOfDay(month.startDate)) / DAY_MS);

export function shiftMonth(month, offset) {
  return getFinancialMonthMeta(new Date(month.year, month.monthIndex + offset, 10));
}

function cashflowRows(month) {
  if (!month) return [];
  return Array.from(month.categories.values())
    .filter((category) => category.name !== NON_CASHFLOW_CATEGORY)
    .flatMap((category) => category.transactions)
    .filter((row) => row.amount);
}

/**
 * Merchants that charge (or pay) about once a month for a similar amount, learned from
 * the months before the given one. Returns key -> { name, category, amount, day }.
 */
export function findRecurring(monthByKey, month) {
  const seen = new Map();
  for (let i = 1; i <= HISTORY_MONTHS; i += 1) {
    const past = monthByKey.get(shiftMonth(month, -i).key);
    for (const row of cashflowRows(past)) {
      if (INSTALLMENT.test(row.description)) continue; // these end, and are handled on their own
      const key = merchantKey(row);
      if (!seen.has(key)) seen.set(key, new Map());
      const byMonth = seen.get(key);
      if (!byMonth.has(i)) byMonth.set(i, []);
      byMonth.get(i).push({ row, day: dayOfMonth(row.date, past) });
    }
  }

  const recurring = new Map();
  for (const [key, byMonth] of seen) {
    if (byMonth.size < MIN_MONTHS_SEEN) continue;
    if (!byMonth.has(1) && !byMonth.has(2)) continue; // stopped
    const items = Array.from(byMonth.values()).flat();
    if (items.length > byMonth.size * 1.5) continue;
    const latest = byMonth.get(Math.min(...byMonth.keys()))[0].row;
    if (latest.amount < 0 && VARIABLE_CATEGORIES.has(latest.category)) continue;

    const totals = Array.from(byMonth.values(), (list) => sum(list, (x) => x.row.amount));
    const usual = median(totals);
    const spread = median(totals.map((total) => Math.abs(total - usual))) / Math.abs(usual);
    if (spread > MAX_SPREAD) continue;
    recurring.set(key, {
      name: latest.description,
      category: latest.category,
      amount: usual,
      day: Math.round(median(items.map((x) => x.day))),
    });
  }
  return recurring;
}

/** Installments of this month that the bank has not listed yet. */
function findExpectedInstallments(previousRows, currentRows) {
  const arrived = new Set(
    currentRows.filter((row) => INSTALLMENT.test(row.description)).map((row) => row.description),
  );
  const expected = [];
  for (const row of previousRows) {
    const match = row.description.match(INSTALLMENT);
    if (!match || Number(match[1]) >= Number(match[2])) continue;
    const name = row.description.replace(INSTALLMENT, ` (${Number(match[1]) + 1}/${match[2]})`);
    if (arrived.has(name)) continue;
    expected.push({ name, category: row.category, amount: row.amount, row });
  }
  return expected;
}

function getWeeks(month, rows, today) {
  return [0, 1, 2, 3].map((index) => {
    const first = index * 7;
    const start = new Date(month.year, month.monthIndex, 10 + first);
    // The last week also takes the 2-3 days left at the end of the month
    const end = index === 3 ? month.endDate : new Date(month.year, month.monthIndex, 16 + first);
    const items = rows.filter((row) => {
      const day = dayOfMonth(row.date, month);
      return day >= first && (index === 3 || day < first + 7);
    });
    const now = startOfDay(today);
    return {
      index,
      start,
      end,
      rows: items,
      total: spent(items),
      isCurrent: now >= start && now <= end,
      isFuture: start > now,
    };
  });
}

function groupByCategory(rows, averages) {
  const groups = new Map();
  for (const row of rows) {
    const name = row.category || 'הוצאות משתנות';
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(row);
  }
  return Array.from(groups, ([name, items]) => ({
    name,
    rows: items,
    total: spent(items),
    average: averages.get(name) || 0,
  })).sort((a, b) => b.total - a.total);
}

/** Splits a month's transactions into income, fixed and variable expenses. */
function classify(month, monthByKey) {
  const recurring = findRecurring(monthByKey, month);
  const rows = cashflowRows(monthByKey.get(month.key));
  const isFixed = (row) =>
    recurring.has(merchantKey(row)) ||
    INSTALLMENT.test(row.description) ||
    FIXED_CATEGORIES.has(row.category);
  return {
    recurring,
    rows,
    income: rows.filter((row) => row.amount > 0),
    fixed: rows.filter((row) => row.amount < 0 && isFixed(row)),
    variable: rows.filter((row) => row.amount < 0 && !isFixed(row)),
  };
}

/** Average variable spending per category in the last three months that have data. */
function getVariableAverages(month, monthByKey) {
  const totals = new Map();
  let count = 0;
  for (let i = 1; i <= 3; i += 1) {
    const past = shiftMonth(month, -i);
    if (!monthByKey.has(past.key)) continue;
    count += 1;
    for (const row of classify(past, monthByKey).variable) {
      totals.set(row.category, (totals.get(row.category) || 0) - row.amount);
    }
  }
  for (const [name, total] of totals) totals.set(name, total / count);
  return totals;
}

/**
 * Everything the cash flow screen shows for one month.
 * left = income (received + expected) - fixed (paid + expected) - variable spent.
 */
export function buildCashflow(rows, monthByKey, month, today = new Date()) {
  const { recurring, rows: current, income, fixed, variable } = classify(month, monthByKey);
  const now = startOfDay(today);
  const isCurrent = now >= month.startDate && now <= month.endDate;

  let expected = [];
  if (isCurrent) {
    const arrived = new Set(current.map(merchantKey));
    const items = Array.from(recurring)
      .filter(([key]) => !arrived.has(key))
      .map(([, item]) => ({
        ...item,
        date: new Date(month.year, month.monthIndex, 10 + item.day),
      }));
    // Charges the bank already lists with a date later this month
    const listed = rows.filter(
      (row) =>
        row.date > today &&
        row.date <= month.endDate &&
        row.amount &&
        row.category !== NON_CASHFLOW_CATEGORY,
    );
    const previous = shiftMonth(month, -1);
    const installments = findExpectedInstallments(
      cashflowRows(monthByKey.get(previous.key)),
      [...current, ...listed],
    ).map((item) => ({
      ...item,
      date: new Date(month.year, month.monthIndex, 10 + dayOfMonth(item.row.date, previous)),
    }));
    const listedKeys = new Set(listed.map(merchantKey));
    expected = [
      ...items.filter((item) => !listedKeys.has(merchantKey({ ...item, description: item.name }))),
      ...installments,
      ...listed.map((row) => ({
        name: row.description,
        category: row.category,
        amount: row.amount,
        date: row.date,
      })),
    ].sort((a, b) => a.date - b.date);
  }

  const expectedIncome = expected.filter((item) => item.amount > 0);
  const expectedFixed = expected.filter((item) => item.amount < 0);
  const totals = {
    income: sum(income),
    expectedIncome: sum(expectedIncome),
    fixed: spent(fixed),
    expectedFixed: spent(expectedFixed),
    variable: spent(variable),
  };
  const left =
    totals.income + totals.expectedIncome - totals.fixed - totals.expectedFixed - totals.variable;
  const daysLeft = isCurrent ? Math.round((startOfDay(month.endDate) - now) / DAY_MS) + 1 : 0;

  return {
    month,
    isCurrent,
    daysLeft,
    left,
    perDay: daysLeft && left > 0 ? left / daysLeft : 0,
    totals,
    income,
    expectedIncome,
    fixed,
    expectedFixed,
    variable,
    weeks: getWeeks(month, variable, today),
    categories: groupByCategory(variable, getVariableAverages(month, monthByKey)),
    nonCashflow: monthByKey.get(month.key)?.categories.get(NON_CASHFLOW_CATEGORY)?.transactions || [],
  };
}

/** Months newest first. The current month is always there, even before its first transaction. */
export function buildMonths(rows, today = new Date()) {
  const { months, monthByKey } = buildMonthlyAggregation(rows);
  const current = getFinancialMonthMeta(today);
  const list = months.some((month) => month.key === current.key) ? months : [current, ...months];
  return { months: list, monthByKey, currentKey: current.key };
}
