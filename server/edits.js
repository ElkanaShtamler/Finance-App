const { normalizeRuleText } = require('./merchant');
const { COLUMNS, RULE_COLUMNS, UnconfirmedError, openForEditing } = require('./sheet');

const INCOME = 'הכנסות';
const NON_CASHFLOW = 'לא תזרימי';
const MAX_PARTS = 20;

/** A problem to report to the user, as opposed to a failure. */
class EditError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
  }
}

const TRANSACTIONS = { title: 'Transactions', columns: COLUMNS };
const RULES = { title: 'User_Rules', columns: RULE_COLUMNS };

const isSplit = (row) =>
  String(row.Category).includes('(SPLIT_SOURCE)') || /#\d+$/.test(row.Bank_Transaction_ID);
const toCents = (amount) => Math.round(Number(amount) * 100);

/** Money in is income, money out is an expense; both can be left out of the cash flow. */
function checkCategory(category, amount) {
  const isText = typeof category === 'string' && category.trim() === category;
  const isValid = isText && /^[\p{L}\p{N} "'&/-]{2,40}$/u.test(category);
  if (!isValid || (category !== NON_CASHFLOW && (category === INCOME) !== amount > 0)) {
    throw new EditError(400, 'invalid_category');
  }
}

function findEditable(rows, id) {
  const row = typeof id === 'string' && id && rows.find((r) => r.Bank_Transaction_ID === id);
  if (!row) throw new EditError(404, 'transaction_not_found');
  if (isSplit(row)) throw new EditError(409, 'split_transaction_protected');
  if (!toCents(row.Amount)) throw new EditError(409, 'transaction_has_no_amount');
  return row;
}

/**
 * Changes one transaction, or with wholeMerchant every expense of the same merchant, and
 * then also saves a rule for the next syncs. Split and non-cash-flow rows keep their category.
 */
async function changeCategory({ bankTransactionId, newCategory, wholeMerchant }) {
  const sheet = await openForEditing(wholeMerchant === true ? [TRANSACTIONS, RULES] : [TRANSACTIONS]);
  const [transactions, rules] = sheet.editors;
  const target = findEditable(transactions.rows, bankTransactionId);
  checkCategory(newCategory, target.Amount);

  let changed = [target];
  if (wholeMerchant === true) {
    const merchant = normalizeRuleText(target.Description);
    if (!merchant || target.Amount > 0 || newCategory === NON_CASHFLOW) {
      throw new EditError(400, 'only_one_transaction');
    }
    const others = transactions.rows.filter(
      (row) =>
        row !== target &&
        row.Amount < 0 &&
        !isSplit(row) &&
        row.Category !== NON_CASHFLOW &&
        normalizeRuleText(row.Description) === merchant,
    );
    changed = [target, ...others];

    const existing = rules.rows.filter((rule) => normalizeRuleText(rule.Vendor_Pattern) === merchant);
    for (const rule of existing) rules.update(rule, { Category: newCategory, Disabled: '' });
    if (!existing.length) {
      rules.append([
        {
          Vendor_Pattern: target.Description.replace(/\s*\(\d+\/\d+\)\s*$/, ''),
          Category: newCategory,
          Created_At: new Date().toISOString(),
        },
      ]);
    }
  }

  changed = changed.filter((row) => row.Category !== newCategory);
  for (const row of changed) transactions.update(row, { Category: newCategory });
  await sheet.save();
  return { affected: changed.length };
}

/** Replaces a transaction with parts that add up to it. The original stays with amount 0. */
async function splitTransaction({ bankTransactionId, splits }) {
  const sheet = await openForEditing([TRANSACTIONS]);
  const [transactions] = sheet.editors;
  const source = findEditable(transactions.rows, bankTransactionId);

  if (!Array.isArray(splits) || splits.length < 2 || splits.length > MAX_PARTS) {
    throw new EditError(400, 'invalid_splits');
  }
  const parts = splits.map((part) => ({ cents: toCents(part?.amount), category: part?.category }));
  if (parts.some((part) => !(part.cents > 0))) throw new EditError(400, 'invalid_splits');
  const total = parts.reduce((sum, part) => sum + part.cents, 0);
  if (total !== Math.abs(toCents(source.Amount))) throw new EditError(400, 'splits_do_not_add_up');
  for (const part of parts) checkCategory(part.category, source.Amount);

  const { rowIndex, ...values } = source;
  transactions.append(
    parts.map((part, i) => ({
      ...values,
      Amount: (Math.sign(source.Amount) * part.cents) / 100,
      Category: part.category,
      Bank_Transaction_ID: `${source.Bank_Transaction_ID}#${i + 1}`,
    })),
  );
  transactions.update(source, { Amount: 0, Category: `${source.Category} (SPLIT_SOURCE)` });
  await sheet.save();
  return { created: parts.length };
}

/** Turns an edit into an API handler body. */
const respondWith = (edit) => async (req, res) => {
  try {
    return res.status(200).json({ ok: true, ...(await edit(req.body || {})) });
  } catch (err) {
    if (err instanceof EditError) return res.status(err.status).json({ error: err.message });
    if (err instanceof UnconfirmedError) return res.status(504).json({ error: 'save_unconfirmed' });
    throw err;
  }
};

module.exports = { changeCategory, respondWith, splitTransaction };
