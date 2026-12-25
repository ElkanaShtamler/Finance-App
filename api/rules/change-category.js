const { endpoint } = require('../../server/auth');
const { changeCategory, respondWith } = require('../../server/edits');

module.exports = endpoint({ method: 'POST' }, respondWith(changeCategory));
