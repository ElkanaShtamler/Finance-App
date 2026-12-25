// Money that is neither income nor spending; shown, but not in any total
export const NON_CASHFLOW_CATEGORY = 'לא תזרימי';

// Desired display order of expense categories (without 'הכנסות')
const CATEGORY_ORDER = [
  'הוצאות משתנות',
  'סופר',
  'אוכל בחוץ',
  'רכב',
  'תחבורה ציבורית',
  'פנאי',
  'ביגוד והנעלה',
  'בריאות',
  'פארמה',
  'ספורט',
  'חינוך',
  'הוצאות קבועות',
  'ביטוח',
  'תקשורת',
  'דיגיטל',
  'RiseUp',
  'חשמל',
  'גז',
  'ועד בית',
  'תשלומים',
  'העברות',
  'חסכון חד פעמי',
  'כללי',
  'אחר',
  NON_CASHFLOW_CATEGORY, // always last
];

// Options available when editing a transaction category (includes income)
export const CATEGORY_OPTIONS = [...CATEGORY_ORDER, 'הכנסות'];

/** The month runs from the 10th to the 9th and is named after the month it starts in. */
export function getFinancialMonthMeta(date) {
  let year = date.getFullYear();
  let monthIndex = date.getMonth(); // 0-11
  const day = date.getDate();
  if (day < 10) {
    monthIndex -= 1;
    if (monthIndex < 0) {
      monthIndex = 11;
      year -= 1;
    }
  }
  const key = `${year}-${String(monthIndex + 1).padStart(2, '0')}`;
  const startDate = new Date(year, monthIndex, 10, 0, 0, 0, 0);
  const endDate = new Date(year, monthIndex + 1, 9, 23, 59, 59, 999);
  const label = startDate.toLocaleString('he-IL', {
    month: 'long',
    year: 'numeric',
  }); // e.g. "אפריל 2025"
  return { key, year, monthIndex, startDate, endDate, label };
}

export function buildMonthlyAggregation(rows) {
  const monthByKey = new Map();
  const allCategories = new Set();
  const now = new Date();
  const endOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    23,
    59,
    59,
    999,
  );

  for (const row of rows) {
    const d = row.date instanceof Date ? row.date : null;
    if (!d || Number.isNaN(d.getTime())) continue;
    // A split transaction is counted through its parts
    if (row.category?.includes('(SPLIT_SOURCE)')) continue;
    // Ignore future transactions – only current and past months
    if (d > endOfToday) continue;

    const { key, year, monthIndex, startDate, endDate, label } =
      getFinancialMonthMeta(d);

    let month = monthByKey.get(key);
    if (!month) {
      month = {
        key,
        year,
        monthIndex,
        label,
        startDate,
        endDate,
        income: 0,
        expenses: 0, // negative sum
        categories: new Map(), // name -> { name, total, transactions }
      };
      monthByKey.set(key, month);
    }

    const amount = row.amount ?? 0;
    const categoryName = row.category || 'הוצאות משתנות';
    const isNonCashflow = categoryName === NON_CASHFLOW_CATEGORY;
    if (isNonCashflow) {
      // Shown in its own box, but never part of income or expenses
    } else if (amount > 0) {
      month.income += amount;
    } else if (amount < 0) {
      month.expenses += amount;
    }

    if (categoryName !== 'הכנסות') {
      allCategories.add(categoryName);
    }

    // Per-category aggregation:
    // - תמיד שומרים את העסקה במערך transactions של הקטגוריה
    // - totals:
    //   * עבור הוצאות – סכום החיובים (amount < 0, בערך מוחלט)
    //   * עבור "הכנסות" – סכום ההכנסות (amount > 0)
    let cat = month.categories.get(categoryName);
    if (!cat) {
      cat = { name: categoryName, total: 0, transactions: [] };
      month.categories.set(categoryName, cat);
    }
    if (isNonCashflow) {
      cat.total += Math.abs(amount);
    } else if (amount < 0 && categoryName !== 'הכנסות') {
      cat.total += Math.abs(amount);
    } else if (amount > 0 && categoryName === 'הכנסות') {
      cat.total += amount;
    }
    cat.transactions.push(row);
  }

  const months = Array.from(monthByKey.values()).sort((a, b) => {
    if (a.year !== b.year) return b.year - a.year;
    return b.monthIndex - a.monthIndex;
  });

  const categories = Array.from(allCategories).sort((a, b) => {
    const ia = CATEGORY_ORDER.indexOf(a);
    const ib = CATEGORY_ORDER.indexOf(b);
    const sa = ia === -1 ? Number.MAX_SAFE_INTEGER : ia;
    const sb = ib === -1 ? Number.MAX_SAFE_INTEGER : ib;
    if (a === NON_CASHFLOW_CATEGORY) return 1;
    if (b === NON_CASHFLOW_CATEGORY) return -1;
    if (sa !== sb) return sa - sb;
    return a.localeCompare(b, undefined, { sensitivity: 'base' });
  });

  return { months, monthByKey, categories };
}
