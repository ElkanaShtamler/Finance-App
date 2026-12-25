const crypto = require('crypto');

const SESSION_DAYS = 30;
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const HASH_BYTES = 32;

const MAX_FAILURES = 10;
const FAILURE_WINDOW_MS = 15 * 60 * 1000;
const failures = new Map(); // ip -> { count, since }; per server instance

function scrypt(password, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, HASH_BYTES, SCRYPT, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt);
  return `${salt.toString('hex')}:${hash.toString('hex')}`;
}

function getConfig() {
  const { APP_PASSWORD_HASH: passwordHash, SESSION_SECRET: secret } = process.env;
  // Refuse to run half configured: a missing secret must never mean open access
  if (!/^[0-9a-f]{32}:[0-9a-f]{64}$/.test(passwordHash || '') || (secret || '').length < 32) {
    throw new Error('APP_PASSWORD_HASH or SESSION_SECRET is missing or invalid');
  }
  return { passwordHash, secret };
}

async function verifyPassword(password) {
  const [salt, expected] = getConfig().passwordHash.split(':').map((x) => Buffer.from(x, 'hex'));
  if (typeof password !== 'string' || !password || password.length > 200) return false;
  return crypto.timingSafeEqual(await scrypt(password, salt), expected);
}

/** The password hash is part of the key, so changing the password signs everyone out. */
function sign(payload) {
  const { passwordHash, secret } = getConfig();
  return crypto.createHmac('sha256', `${secret}|${passwordHash}`).update(payload).digest('base64url');
}

function createToken(now = Date.now()) {
  const expires = String(now + SESSION_DAYS * 24 * 60 * 60 * 1000);
  return `${expires}.${sign(expires)}`;
}

function isValidToken(token, now = Date.now()) {
  const [expires, signature, ...rest] = String(token || '').split('.');
  if (!/^\d{13}$/.test(expires) || !signature || rest.length) return false;
  const expected = Buffer.from(sign(expires));
  const actual = Buffer.from(signature);
  return (
    actual.length === expected.length &&
    crypto.timingSafeEqual(actual, expected) &&
    Number(expires) > now
  );
}

// "__Host-" cookies are HTTPS only; the local server runs over HTTP
const cookieName = () => (process.env.VERCEL ? '__Host-session' : 'session');

function sessionCookie(token) {
  const maxAge = token ? SESSION_DAYS * 24 * 60 * 60 : 0;
  const secure = process.env.VERCEL ? '; Secure' : '';
  return `${cookieName()}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
}

function hasSession(req) {
  const prefix = `${cookieName()}=`;
  const cookie = String(req.headers.cookie || '')
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix));
  return Boolean(cookie) && isValidToken(cookie.slice(prefix.length));
}

function getIp(req) {
  // Vercel sets this header itself; elsewhere a client could fake it
  const forwarded = process.env.VERCEL && req.headers['x-forwarded-for'];
  return String(forwarded || req.socket?.remoteAddress || '').split(',')[0].trim();
}

function isBlocked(ip, now = Date.now()) {
  const entry = failures.get(ip);
  if (entry && now - entry.since > FAILURE_WINDOW_MS) failures.delete(ip);
  return (failures.get(ip)?.count || 0) >= MAX_FAILURES;
}

function recordFailure(ip, now = Date.now()) {
  if (failures.size > 1000) failures.clear();
  const entry = failures.get(ip) || { count: 0, since: now };
  entry.count += 1;
  failures.set(ip, entry);
}

/** Wraps an API handler: right method, a valid session, no caching, no leaked errors. */
function endpoint({ method, isPublic = false }, handler) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    if (req.method !== method) {
      res.setHeader('Allow', method);
      return res.status(405).json({ error: 'method_not_allowed' });
    }
    try {
      if (!isPublic && !hasSession(req)) return res.status(401).json({ error: 'signed_out' });
      return await handler(req, res);
    } catch (err) {
      console.error(`${method} ${req.url} failed:`, err.message);
      return res.status(500).json({ error: 'internal_error' });
    }
  };
}

module.exports = {
  createToken,
  endpoint,
  getIp,
  hasSession,
  hashPassword,
  isBlocked,
  isValidToken,
  recordFailure,
  clearFailures: (ip) => failures.delete(ip),
  sessionCookie,
  verifyPassword,
};
