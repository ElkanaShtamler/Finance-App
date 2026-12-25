/** Runs the site's API on this computer, for `npm run dev` in client/. */
require('dotenv').config();
const express = require('express');

const app = express();
const PORT = process.env.RULES_PORT || 4001;

app.use(express.json());

// The same handlers that run on Vercel
for (const path of [
  'login',
  'logout',
  'transactions',
  'transactions/split',
  'rules/change-category',
]) {
  app.all(`/api/${path}`, require(`./api/${path}`));
}

// This computer only, not the whole network
app.listen(PORT, '127.0.0.1', () => {
  console.log(`Rules server listening on http://localhost:${PORT}`);
});
