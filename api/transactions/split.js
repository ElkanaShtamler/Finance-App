const { endpoint } = require('../../server/auth');
const { respondWith, splitTransaction } = require('../../server/edits');

module.exports = endpoint({ method: 'POST' }, respondWith(splitTransaction));
