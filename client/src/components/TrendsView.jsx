import { useState } from 'react';
import Money from './Money';

const SHOWN_MONTHS = 6;

function Bar({ value, max, className }) {
  return (
    <span
      className={`block w-1/3 max-w-6 rounded-t ${className}`}
      style={{ height: `${max ? (value / max) * 100 : 0}%` }}
    />
  );
}

/** Income against expenses, month by month, up to the selected month. */
export default function TrendsView({ months, selectedKey, onOpenMonth }) {
  const [active, setActive] = useState(null);
  const from = Math.max(0, months.findIndex((month) => month.key === selectedKey));
  const shown = months
    .slice(from, from + SHOWN_MONTHS)
    .map((month) => ({
      key: month.key,
      label: month.label,
      short: month.startDate.toLocaleDateString('he-IL', { month: 'short' }),
      income: month.income || 0,
      expenses: Math.abs(month.expenses || 0),
    }))
    .reverse();
  const max = Math.max(...shown.map((month) => Math.max(month.income, month.expenses)), 1);
  const current = shown.find((month) => month.key === active) || shown[shown.length - 1];

  return (
    <div className="space-y-4">
      <section className="card p-5">
        <h2 className="text-lg font-semibold">הכנסות מול הוצאות</h2>
        <div className="mt-1 flex gap-4 text-sm text-muted">
          <span className="flex items-center gap-1.5">
            <span className="size-3 rounded-sm bg-brand" /> הכנסות
          </span>
          <span className="flex items-center gap-1.5">
            <span className="size-3 rounded-sm bg-spend" /> הוצאות
          </span>
        </div>
        <p className="mt-4 rounded-xl bg-page px-3 py-2 text-center" aria-live="polite">
          <span className="font-semibold">{current.label}</span>: נכנסו <Money value={current.income} />
          , יצאו <Money value={current.expenses} />
        </p>
        <div className="mt-4 flex h-48 border-b border-line">
          {shown.map((month) => (
            <button
              key={month.key}
              type="button"
              aria-label={`${month.label}, הצגת הסכומים`}
              onMouseEnter={() => setActive(month.key)}
              onFocus={() => setActive(month.key)}
              onClick={() => setActive(month.key)}
              className={`flex h-full flex-1 items-end justify-center gap-0.5 rounded-t-xl ${
                current.key === month.key ? 'bg-page' : ''
              }`}
            >
              <Bar value={month.income} max={max} className="bg-brand" />
              <Bar value={month.expenses} max={max} className="bg-spend" />
            </button>
          ))}
        </div>
        <div className="mt-2 flex text-center text-sm text-muted" aria-hidden>
          {shown.map((month) => (
            <span key={month.key} className="flex-1">
              {month.short}
            </span>
          ))}
        </div>
      </section>

      <section className="card overflow-x-auto p-5">
        <h2 className="mb-2 text-lg font-semibold">סיכום לפי חודש</h2>
        <table className="w-full text-start">
          <thead className="text-sm text-muted">
            <tr>
              {['חודש', 'הכנסות', 'הוצאות', 'נשאר'].map((name) => (
                <th key={name} scope="col" className="py-2 text-start font-normal">
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {[...shown].reverse().map((month) => {
              const net = month.income - month.expenses;
              return (
                <tr key={month.key}>
                  <th scope="row" className="py-3 text-start font-normal">
                    <button
                      type="button"
                      className="text-brand underline underline-offset-4"
                      onClick={() => onOpenMonth(month.key)}
                    >
                      {month.label}
                    </button>
                  </th>
                  <td>
                    <Money value={month.income} />
                  </td>
                  <td>
                    <Money value={month.expenses} />
                  </td>
                  <td>
                    <Money
                      value={net}
                      sign
                      className={`font-semibold ${net < 0 ? 'text-bad' : 'text-good'}`}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </div>
  );
}
