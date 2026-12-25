require('dotenv').config();

const {
  getGoogleDoc,
  getOrCreateTransactionsSheet,
} = require('./sync');

const {
  normalizeAmountValue,
  buildUniqueTransactionKey,
  isSplitRow,
} = require('./sync');

async function cleanupDuplicates() {
  console.log('Starting duplicate cleanup...');

  const doc = await getGoogleDoc();
  const sheet = await getOrCreateTransactionsSheet(doc);
  const rows = await sheet.getRows();

  console.log(`Loaded ${rows.length} rows from sheet.`);

  const seen = new Set();
  let deleted = 0;
  let splitRowsKept = 0;

  // Iterate from oldest to newest so we keep the first occurrence
  for (const row of rows) {
    // Equal parts of one split look identical but are not duplicates
    // Rows numbered |x2, |x3... by the sync are real repeated purchases
    const isRepeat = /\|x\d+$/.test(String(row.get('Bank_Transaction_ID') || ''));
    if (isSplitRow(row) || isRepeat) {
      splitRowsKept += 1;
      continue;
    }
    const key = buildUniqueTransactionKey(
      row.get('Date'),
      row.get('Description'),
      normalizeAmountValue(row.get('Amount')),
    );

    if (seen.has(key)) {
      // exact duplicate (including bank vs credit with same date/amount/description)
      // eslint-disable-next-line no-await-in-loop
      await row.delete();
      deleted += 1;
    } else {
      seen.add(key);
    }
  }

  console.log(`Duplicate cleanup complete. Deleted ${deleted} rows, kept ${splitRowsKept} split or repeated rows.`);
}

cleanupDuplicates().catch((err) => {
  console.error('Error during duplicate cleanup:', err);
  process.exit(1);
});

