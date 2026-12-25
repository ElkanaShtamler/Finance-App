const auth = require('../server/auth');
const { readTransactions } = require('../server/sheet');

module.exports = auth.endpoint({ method: 'GET' }, async (req, res) =>
  res.status(200).json(await readTransactions()),
);
