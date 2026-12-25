const auth = require('../server/auth');

module.exports = auth.endpoint({ method: 'POST', isPublic: true }, async (req, res) => {
  res.setHeader('Set-Cookie', auth.sessionCookie(''));
  return res.status(200).json({ ok: true });
});
