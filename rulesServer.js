const express = require('express');
const {
  getGoogleDoc,
  getOrCreateTransactionsSheet,
  getOrCreateUserRulesSheet,
  normalizeAmountValue,
  normalizeDescriptionForRules,
  isSplitRow,
  CATEGORY_LABELS,
} = require('./sync');
const { hasSession } = require('./server/auth');

const app = express();
const PORT = process.env.RULES_PORT || 4001;

app.use(express.json());

// The same handlers that run on Vercel
app.all('/api/login', require('./api/login'));
app.all('/api/logout', require('./api/logout'));
app.all('/api/transactions', require('./api/transactions'));

// Everything below changes the sheet
app.use('/api', (req, res, next) =>
  hasSession(req) ? next() : res.status(401).json({ error: 'signed_out' }),
);

app.post('/api/rules/change-category', async (req, res) => {
  try {
    const { bankTransactionId, newCategory, vendorPattern } = req.body || {};
    if (!bankTransactionId || !newCategory) {
      return res.status(400).json({ error: 'bankTransactionId and newCategory are required' });
    }

    const doc = await getGoogleDoc();
    const txSheet = await getOrCreateTransactionsSheet(doc);
    const rulesSheet = await getOrCreateUserRulesSheet(doc);

    const [txRows, ruleRows] = await Promise.all([
      txSheet.getRows(),
      rulesSheet.getRows(),
    ]);

    const target = txRows.find(
      (r) => String(r.get('Bank_Transaction_ID') || '').trim() === String(bankTransactionId).trim(),
    );
    // Split categories were chosen by hand – refuse before touching rows or rules
    if (target && isSplitRow(target)) {
      return res.status(409).json({ error: 'split_transaction_protected' });
    }
    const baseDescription = target ? target.get('Description') || '' : '';
    const rawPattern = (vendorPattern || baseDescription) || '';
    const pattern = normalizeDescriptionForRules(rawPattern);

    let affected = 0;

    // Leaving a transaction out of the cash flow concerns that transaction only:
    // no similar rows and no rule. The same goes for bringing it back.
    const { NON_CASHFLOW } = CATEGORY_LABELS;
    if (newCategory === NON_CASHFLOW || (target && target.get('Category') === NON_CASHFLOW)) {
      if (!target) return res.status(404).json({ error: 'transaction_not_found' });
      target.set('Category', newCategory);
      await target.save();
      return res.json({ ok: true, affected: 1 });
    }
    const isIncome = (row) => normalizeAmountValue(row.get('Amount')) > 0;

    if (pattern) {
      // Bulk-update all rows with the same description
      // eslint-disable-next-line no-restricted-syntax
      for (const row of txRows) {
        if (isSplitRow(row) || row.get('Category') === NON_CASHFLOW) continue;
        // A refund or transfer from the same merchant is not the same kind of row
        if (target && isIncome(row) !== isIncome(target)) continue;
        const desc = normalizeDescriptionForRules(row.get('Description') || '');
        if (!desc) continue;
        if (desc.toLowerCase() !== pattern.toLowerCase()) continue;
        if (row.get('Category') === newCategory) continue;
        row.set('Category', newCategory);
        // eslint-disable-next-line no-await-in-loop
        await row.save();
        affected += 1;
      }
    } else if (target) {
      target.set('Category', newCategory);
      // eslint-disable-next-line no-await-in-loop
      await target.save();
      affected = 1;
    }

    if (pattern) {
      const existing = ruleRows.find(
        (r) =>
          normalizeDescriptionForRules(r.get('Vendor_Pattern') || '')
            .toLowerCase()
            === pattern.toLowerCase(),
      );
      if (existing) {
        existing.set('Category', newCategory);
        // eslint-disable-next-line no-await-in-loop
        await existing.save();
      } else {
        await rulesSheet.addRow({
          Vendor_Pattern: pattern,
          Category: newCategory,
          Disabled: '',
          Created_At: new Date().toISOString(),
        });
      }
    }

    return res.json({ ok: true, affected });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('change-category failed', err);
    return res.status(500).json({ error: 'internal_error' });
  }
});

app.post('/api/transactions/split', async (req, res) => {
  try {
    const { bankTransactionId, splits } = req.body || {};
    if (!bankTransactionId || !Array.isArray(splits) || !splits.length) {
      return res.status(400).json({ error: 'bankTransactionId and splits[] are required' });
    }

    const doc = await getGoogleDoc();
    const txSheet = await getOrCreateTransactionsSheet(doc);
    const rows = await txSheet.getRows();

    const source = rows.find(
      (r) => String(r.get('Bank_Transaction_ID') || '').trim() === String(bankTransactionId).trim(),
    );
    if (!source) {
      return res.status(404).json({ error: 'transaction_not_found' });
    }

    const originalAmount = normalizeAmountValue(source.get('Amount'));
    if (!originalAmount) {
      return res.status(400).json({ error: 'source_amount_zero' });
    }

    const sign = originalAmount < 0 ? -1 : 1;

    const rowsToAdd = [];
    splits.forEach((s, idx) => {
      const part = Number(s.amount) || 0;
      if (!part) return;
      const cat = s.category || source.get('Category') || '';
      const note = s.note || '';

      rowsToAdd.push({
        Date: source.get('Date'),
        Amount: sign * Math.abs(part),
        Description: note ? `${source.get('Description')} (${note})` : source.get('Description'),
        Category: cat,
        Provider: source.get('Provider'),
        Bank_Transaction_ID: `${source.get('Bank_Transaction_ID') || bankTransactionId}#${idx + 1}`,
        Owner: source.get('Owner'),
        Account_Name: source.get('Account_Name'),
        User_Name: source.get('User_Name'),
      });
    });

    if (!rowsToAdd.length) {
      return res.status(400).json({ error: 'no_valid_splits' });
    }

    await txSheet.addRows(rowsToAdd);

    source.set('Amount', 0);
    source.set('Category', `${source.get('Category') || ''} (SPLIT_SOURCE)`);
    await source.save();

    return res.json({ ok: true, created: rowsToAdd.length });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('split failed', err);
    return res.status(500).json({ error: 'internal_error' });
  }
});

// This computer only, not the whole network
app.listen(PORT, '127.0.0.1', () => {
  // eslint-disable-next-line no-console
  console.log(`Rules server listening on http://localhost:${PORT}`);
});

