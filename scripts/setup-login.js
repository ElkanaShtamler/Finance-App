/**
 * Creates the app password. Nothing secret is printed.
 * - .env gets APP_PASSWORD_HASH and SESSION_SECRET (for the local server)
 * - credentials/app-password.txt holds the password itself
 * - credentials/vercel.env holds the variables to import in Vercel
 * Run with --reset to replace an existing password; this signs everyone out.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');
const { hashPassword } = require('../server/auth');

const root = path.join(__dirname, '..');
const envPath = path.join(root, '.env');
const folder = path.join(root, 'credentials');
// No characters that look alike
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

function createPassword() {
  const group = () =>
    Array.from({ length: 5 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');
  return [group(), group(), group(), group()].join('-');
}

async function main() {
  const text = fs.readFileSync(envPath, 'utf8');
  const env = dotenv.parse(text);
  if (env.APP_PASSWORD_HASH && !process.argv.includes('--reset')) {
    throw new Error('A password already exists. Use --reset to replace it.');
  }
  for (const name of ['GOOGLE_SHEETS_SPREADSHEET_ID', 'GOOGLE_SERVICE_ACCOUNT_EMAIL', 'GOOGLE_PRIVATE_KEY']) {
    if (!env[name]) throw new Error(`${name} is missing in .env`);
  }

  const password = createPassword();
  const login = {
    APP_PASSWORD_HASH: await hashPassword(password),
    SESSION_SECRET: crypto.randomBytes(32).toString('hex'),
  };
  const kept = text
    .split(/\r?\n/)
    .filter((line) => !/^(APP_PASSWORD_HASH|SESSION_SECRET)=/.test(line))
    .join('\n')
    .trimEnd();
  const lines = (values) => Object.entries(values).map(([name, value]) => `${name}=${value}`);

  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'app-password.txt'), `${password}\n`);
  fs.writeFileSync(
    path.join(folder, 'vercel.env'),
    `${lines({
      ...login,
      GOOGLE_SHEETS_SPREADSHEET_ID: env.GOOGLE_SHEETS_SPREADSHEET_ID,
      GOOGLE_SERVICE_ACCOUNT_EMAIL: env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
      GOOGLE_PRIVATE_KEY: `"${env.GOOGLE_PRIVATE_KEY.replace(/\r?\n/g, '\\n')}"`,
    }).join('\n')}\n`,
  );
  fs.writeFileSync(envPath, `${kept}\n\n# App login (scripts/setup-login.js)\n${lines(login).join('\n')}\n`);
  console.log('Done. The password is in credentials/app-password.txt');
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
