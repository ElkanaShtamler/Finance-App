const auth = require('../server/auth');

module.exports = auth.endpoint({ method: 'POST', isPublic: true }, async (req, res) => {
  const ip = auth.getIp(req);
  if (auth.isBlocked(ip)) return res.status(429).json({ error: 'too_many_attempts' });

  if (!(await auth.verifyPassword(req.body?.password))) {
    auth.recordFailure(ip);
    return res.status(401).json({ error: 'wrong_password' });
  }
  auth.clearFailures(ip);
  res.setHeader('Set-Cookie', auth.sessionCookie(auth.createToken()));
  return res.status(200).json({ ok: true });
});
