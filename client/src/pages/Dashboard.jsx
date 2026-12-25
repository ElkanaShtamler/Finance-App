import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, List, TrendingUp, Wallet } from 'lucide-react';
import CashflowView from '../components/CashflowView';
import EditTransaction from '../components/EditTransaction';
import Login from '../components/Login';
import TransactionsView from '../components/TransactionsView';
import TrendsView from '../components/TrendsView';
import { buildCashflow, buildMonths } from '../services/cashflow';
import { signOut } from '../services/session';
import { SignedOutError, fetchSheetRows } from '../services/sheetService';
import { formatDay } from '../utils/format';

const TABS = [
  { id: 'cashflow', label: 'התזרים', Icon: Wallet },
  { id: 'transactions', label: 'עסקאות', Icon: List },
  { id: 'trends', label: 'מגמות', Icon: TrendingUp },
];

const isSameRow = (a, b) => a._index === b._index;

function MonthPicker({ months, index, onSelect }) {
  const month = months[index];
  const arrow = 'rounded-full p-2 text-brand hover:bg-brand-soft disabled:opacity-30';
  return (
    <div className="flex items-center justify-between">
      <button
        type="button"
        aria-label="החודש הקודם"
        disabled={index >= months.length - 1}
        onClick={() => onSelect(months[index + 1].key)}
        className={arrow}
      >
        <ChevronRight className="size-6" />
      </button>
      <div className="text-center">
        <select
          aria-label="בחירת חודש"
          value={month.key}
          onChange={(e) => onSelect(e.target.value)}
          className="cursor-pointer appearance-none bg-transparent text-center text-xl font-bold"
        >
          {months.map(({ key, label }) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
        <p className="text-sm text-muted">
          <bdi dir="ltr">
            {formatDay(month.startDate)}–{formatDay(month.endDate)}
          </bdi>
        </p>
      </div>
      <button
        type="button"
        aria-label="החודש הבא"
        disabled={index === 0}
        onClick={() => onSelect(months[index - 1].key)}
        className={arrow}
      >
        <ChevronLeft className="size-6" />
      </button>
    </div>
  );
}

function Loading() {
  return (
    <div role="status" className="animate-pulse space-y-4">
      <span className="sr-only">טוען נתונים…</span>
      <div className="h-48 rounded-3xl bg-line" />
      <div className="h-20 rounded-3xl bg-line" />
      <div className="h-20 rounded-3xl bg-line" />
      <div className="h-64 rounded-3xl bg-line" />
    </div>
  );
}

export default function Dashboard() {
  const [rows, setRows] = useState([]);
  const [status, setStatus] = useState('loading');
  const [attempt, setAttempt] = useState(0);
  const [monthKey, setMonthKey] = useState(null);
  const [tab, setTab] = useState('cashflow');
  const [editing, setEditing] = useState(null);
  const [message, setMessage] = useState('');

  useEffect(() => {
    let cancelled = false;
    fetchSheetRows()
      .then(({ rows: sheetRows }) => {
        if (cancelled) return;
        setRows(sheetRows);
        setStatus(sheetRows.length ? 'ready' : 'empty');
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof SignedOutError) {
          setStatus('signedOut');
          return;
        }
        console.error(err);
        setStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  useEffect(() => {
    if (!message) return undefined;
    const timer = setTimeout(() => setMessage(''), 6000);
    return () => clearTimeout(timer);
  }, [message]);

  const { months, monthByKey, currentKey } = useMemo(() => buildMonths(rows), [rows]);
  const index = Math.max(0, months.findIndex((month) => month.key === (monthKey || currentKey)));
  const month = months[index];
  const flow = useMemo(() => buildCashflow(rows, monthByKey, month), [rows, monthByKey, month]);
  const lastDate = useMemo(() => {
    const today = new Date();
    return rows.reduce(
      (last, row) => (row.date && row.date <= today && (!last || row.date > last) ? row.date : last),
      null,
    );
  }, [rows]);

  const handleCategoryChanged = (row, category, affected) => {
    setRows((prev) => prev.map((r) => (isSameRow(r, row) ? { ...r, category } : r)));
    setEditing(null);
    setMessage(
      affected > 1
        ? `הקטגוריה נשמרה ב-${affected} עסקאות. השאר יתעדכנו כאן בטעינה הבאה.`
        : 'הקטגוריה נשמרה.',
    );
  };

  const handleSplit = (row, splits) => {
    setRows((prev) =>
      prev.flatMap((r) =>
        isSameRow(r, row)
          ? splits.map((part, i) => ({
              ...r,
              _index: `${r._index}#${i + 1}`,
              bankTransactionId: `${r.bankTransactionId}#${i + 1}`,
              amount: Math.sign(r.amount) * part.amount,
              category: part.category,
            }))
          : [r],
      ),
    );
    setEditing(null);
    setMessage('הפיצול נשמר.');
  };

  const reload = () => {
    setStatus('loading');
    setAttempt(attempt + 1);
  };

  const handleSignOut = async () => {
    try {
      await signOut();
      setRows([]);
      setStatus('signedOut');
    } catch (err) {
      console.error(err);
      setMessage('היציאה לא הצליחה. נסו שוב.');
    }
  };

  const openMonth = (key) => {
    setMonthKey(key);
    setTab('cashflow');
    window.scrollTo(0, 0);
  };

  if (status === 'signedOut') return <Login onSignedIn={reload} />;

  return (
    <div className="mx-auto max-w-xl px-4 pt-5 pb-28">
      <header className="mb-4">
        <h1 className="sr-only">התזרים שלנו</h1>
        <MonthPicker months={months} index={index} onSelect={setMonthKey} />
      </header>

      <main>
        {status === 'loading' && <Loading />}
        {status === 'error' && (
          <div role="alert" className="card space-y-4 p-6 text-center">
            <p>לא הצלחנו לטעון את הנתונים מהגיליון.</p>
            <button
              type="button"
              onClick={reload}
              className="rounded-xl bg-brand px-6 py-3 font-semibold text-white"
            >
              לנסות שוב
            </button>
          </div>
        )}
        {status === 'empty' && (
          <p className="card p-6 text-center">עדיין אין עסקאות. הן יופיעו כאן אחרי הסנכרון הראשון.</p>
        )}
        {status === 'ready' && (
          <>
            {tab === 'cashflow' && <CashflowView key={month.key} flow={flow} onEdit={setEditing} />}
            {tab === 'transactions' && <TransactionsView flow={flow} onEdit={setEditing} />}
            {tab === 'trends' && (
              <TrendsView months={months} selectedKey={month.key} onOpenMonth={openMonth} />
            )}
            {lastDate && (
              <p className="mt-6 text-center text-sm text-muted">
                העסקה האחרונה שנקלטה: {formatDay(lastDate)}
              </p>
            )}
            <button
              type="button"
              onClick={handleSignOut}
              className="mx-auto mt-2 block p-2 text-sm text-muted underline underline-offset-4"
            >
              יציאה
            </button>
          </>
        )}
      </main>

      <nav
        aria-label="ניווט ראשי"
        className="fixed inset-x-0 bottom-0 border-t border-line bg-card pb-[env(safe-area-inset-bottom)]"
      >
        <div className="mx-auto flex max-w-xl">
          {TABS.map((item) => {
            const { id, label, Icon } = item;
            return (
              <button
                key={id}
                type="button"
                aria-current={tab === id ? 'page' : undefined}
                onClick={() => {
                  setTab(id);
                  window.scrollTo(0, 0);
                }}
                className={`flex flex-1 flex-col items-center gap-0.5 py-2.5 text-sm ${
                  tab === id ? 'font-bold text-brand' : 'text-muted'
                }`}
              >
                <Icon className="size-6" aria-hidden />
                {label}
              </button>
            );
          })}
        </div>
      </nav>

      <div aria-live="polite">
        {message && (
          <p className="fixed inset-x-4 bottom-24 mx-auto max-w-md rounded-2xl bg-ink px-5 py-3 text-center text-white">
            {message}
          </p>
        )}
      </div>

      {editing && (
        <EditTransaction
          key={editing._index}
          row={editing}
          onClose={() => setEditing(null)}
          onCategoryChanged={handleCategoryChanged}
          onSplit={handleSplit}
        />
      )}
    </div>
  );
}
