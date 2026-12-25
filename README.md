## Family Finance Dashboard (RiseUp-style)

Personal finance dashboard for Israeli bank accounts and credit cards, built as a RiseUp-style alternative.  
The backend syncs transactions from Leumi (credit cards + current account) and Max into a Google Sheet, and the React frontend shows monthly and category-based insights.

---

## Project Structure

- **Backend (Node)** – root folder
  - `sync.js` – main sync engine (scrapes banks, normalizes transactions, writes to Google Sheets).
  - `updateCategories.js` – retroactive categorization for all existing sheet rows using your rules.
  - `cleanupDuplicates.js` – helper script for removing old duplicates if needed.
  - `api/`, `server/` – login, reading and editing transactions (Vercel functions). `rulesServer.js` runs the same API on this computer for development.
- **Frontend (React + Vite)** – `client/`
  - `src/pages/Dashboard.jsx` – main screen (month picker and the three tabs: cash flow, transactions, trends).
  - `src/services/cashflow.js` – what is left to spend this month, with expected recurring income and bills.
  - Other standard Vite/React/Tailwind files.

---

## Requirements

- **Node.js** `>= 22.12.0` (matches the `engines` field in `package.json`)
- A **Google Cloud service account** with access to the target Google Sheet.
- A **Google Sheet** with at least:
  - `Transactions` tab – main data store for all transactions.
  - `User_Rules` tab – vendor → category mapping learned from your manual edits.
- Credentials for:
  - Leumi (username/password for online banking).
  - Max (your and your wife's logins, if you want both cards).

---

## Environment Configuration (`.env`)

> **Important:** `.env` is intentionally gitignored. Do **not** commit it.

At the project root, create a `.env` file (based on your existing one) with at least:

```bash
GOOGLE_SHEETS_SPREADSHEET_ID=...        # ID of the Spreadsheet that contains the Transactions tab
GOOGLE_SERVICE_ACCOUNT_EMAIL=...        # Service account email
GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY="..." # Private key (escaped as a single line)

LEUMI_USERNAME=...
LEUMI_PASSWORD=...

MAX_USERNAME=...          # Your Max login (optional)
MAX_PASSWORD=...
MAX_WIFE_USERNAME=...     # Wife's Max login (optional)
MAX_WIFE_PASSWORD=...
```

If you ever need to share this project, create a **sanitized** `.env.example` (without real secrets) and keep your real `.env` local only.

---

## Installing Dependencies

From the project root:

```bash
# Backend deps (root)
npm install

# Frontend deps
cd client
npm install
```

---

## Running the Sync Engine

From the project root:

```bash
# Using the npm script
npm run sync

# Or directly
node sync.js
```

What it does (high level):

- Logs into **Leumi** and scrapes:
  - Credit cards `5585` and `5544` via Puppeteer (UI scraping).
  - The **current account (עובר ושב)** via `israeli-bank-scrapers`, while:
    - Skipping `חיוב כרטיס` / `חיוב אשראי` rows.
    - Skipping `לאומי ויזה` debits (the monthly bill and immediate charges), which the card rows already list in detail. `מקס איט` debits are skipped the same way when Max is configured. Debits that do not match the card rows are reported as warnings.
- Logs into **Max** (yours + wife’s) via `israeli-bank-scrapers`.
- Normalizes and categorizes each transaction, assigns:
  - `Owner`, `Account_Name`, `User_Name` (based on card last 4 / source).
  - `Category`: money in is `הכנסות`; money out uses `User_Rules` first, then keyword/category rules.
- Deduplicates using `Date + Description + Amount + User_Name` hash.
- Writes everything into the `Transactions` sheet and prints a summary:
  - `Added X new transactions, Skipped Y duplicates`.

You can add the `--clear` flag to completely clear the `Transactions` tab first if you want a full clean resync (be careful with this in production).

---

### Daily run, logs and exit codes

`daily_sync.bat` syncs the last 7 days and writes a separate log for each run to `logs/sync_<date>_<time>.log`.
It returns the exit code of `sync.js`, so Task Scheduler shows it under "Last Run Result":

| Code | Meaning |
|---|---|
| `0` | All sources synced |
| `1` | Fatal error (for example, Google Sheets unavailable) |
| `2` | Some sources failed, the rest were synced |
| `3` | Every source failed, or none is configured |

---

## Retroactive Categorization

To re-categorize **all existing rows** in the sheet based on the latest rules:

```bash
node updateCategories.js
```

This script:

- Loads the current `User_Rules` from the sheet.
- Applies your rules to all rows. An exact merchant wins, then the longest rule that matches whole words.
- Without a matching rule, keeps any specific category a row already has.
- Never changes split rows or rows in `לא תזרימי` (left out of all totals).
- Applies default category logic (including automatic `הכנסות` for positive amounts).
- Uses **batch updates** (`values:batchUpdate`) to avoid Google Sheets quota issues.

---

## Rules & Transactions API (for the Dashboard)

The frontend talks to a small API layer implemented in `rulesServer.js`.

Start it from the root (for example with `node rulesServer.js` or your own script/PM2 profile – adjust as needed based on your local setup):

```bash
node rulesServer.js
```

Endpoints (high level):

- `POST /api/rules/change-category`
  - Body: `{ bankTransactionId, newCategory, wholeMerchant }`
  - Changes that transaction only. With `wholeMerchant: true`, changes all expenses of the same merchant and saves a rule in `User_Rules` for future syncs.
  - Money in can only be `הכנסות` or `לא תזרימי`. Split rows and rows in `לא תזרימי` are not changed with their merchant.
- `POST /api/transactions/split`
  - Body: `{ bankTransactionId, splits: [{ amount, category }, ...] }`; the parts must add up to the transaction.
  - Sets the original amount to 0, marks it as `(SPLIT_SOURCE)`, and adds a row for each part.

The logic is in `server/edits.js`. Each edit reaches Google as one request, so it is saved completely or not at all.

The server listens on this computer only (port 4001) and requires a signed-in session. If you change the port, update `client/vite.config.js`.

---

## Frontend (React Dashboard)

From the `client` folder:

```bash
cd client
npm run dev
```

Then open the printed `http://localhost:5173` URL in your browser.

The local API must run too, from the project root: `node rulesServer.js`.

Key behaviour:

- **Financial months** are defined from the **10th to the 9th**.
- **Cash flow** tab: what is left to spend, including expected recurring income and bills, then income, fixed and variable expenses by week and category.
- **Transactions** tab: search in the selected month. A tap on a transaction opens the category and split editor.
- **Trends** tab: income against expenses over six months.

---

## Login and Secure Data Access

The site has no public data link. `api/` runs on Vercel and reads the private sheet only for a signed-in visitor.

- `node scripts/setup-login.js` creates the password (`credentials/app-password.txt`), the local settings in `.env`, and `credentials/vercel.env` with the variables to import in Vercel. `--reset` replaces the password and signs everyone out.
- The Vercel project's **Root Directory** must be the repository root, so that `api/` is deployed.
- A session lasts 30 days. Ten wrong passwords block an address for 15 minutes (per server instance).

---

## What Should Stay Local (Not in Git)

Already covered by `.gitignore`, but important to remember:

- `.env` and any real credentials or keys.
- Any `credentials/` folder or `*service-account*.json`, `*credentials*.json`, `*.secret.json`, `*.key`, etc.
- Logs, screenshots, and Puppeteer debug images (`*.log`, `*.png`, `*.jpg`, etc.).

When in doubt, **do not commit** anything that looks like:

- Passwords / tokens / API keys.
- Raw bank statements or exports.
- Private screenshots of your banking UI.

---

## First-Time Git Init (Optional)

When you are ready to put this on GitHub:

```bash
git init
git add .
git commit -m "Initial commit: family finance dashboard"
git remote add origin <your-repo-url>
git push -u origin main
```

Make sure you have **pushed only safe files** (no `.env`, no credentials) before making the repo public.

