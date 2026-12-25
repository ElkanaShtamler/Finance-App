import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { categoryLabel, formatDay } from '../utils/format';
import CategoryIcon from './CategoryIcon';
import Money from './Money';
import { ExpectedList, TransactionList } from './TransactionList';

function Hero({ flow }) {
  const { left, isCurrent, daysLeft, perDay, month, totals } = flow;
  const isGood = left >= 0;
  let title = isGood ? 'החודש הסתיים בפלוס' : 'החודש הסתיים במינוס';
  if (isCurrent) {
    title = isGood ? 'נשאר לכם להוציא החודש' : 'צפויה חריגה החודש';
  }

  return (
    <section
      className={`rounded-3xl px-6 py-8 text-center text-white ${isGood ? 'bg-good' : 'bg-bad'}`}
    >
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="mt-1 text-6xl font-bold tracking-tight">
        <Money value={Math.abs(left)} />
      </p>
      {isCurrent && (
        <p className="mt-3 text-base">
          {perDay > 0 && (
            <>
              <Money value={perDay} className="font-semibold" /> ליום ·{' '}
            </>
          )}
          {daysLeft === 1 ? 'היום האחרון של החודש' : `עוד ${daysLeft} ימים, עד ${formatDay(month.endDate)}`}
        </p>
      )}
      {isCurrent && totals.expectedIncome > 0 && (
        <p className="mt-1 text-sm">
          כולל הכנסות צפויות של <Money value={totals.expectedIncome} />
        </p>
      )}
    </section>
  );
}

function Section({ title, total, detail, tone = '', defaultOpen = false, children }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="card overflow-hidden">
      <h2>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex w-full items-center gap-3 px-5 py-4 text-start"
        >
          <span className="min-w-0 flex-1">
            <span className="block text-lg font-semibold">{title}</span>
            {detail && <span className="block text-sm text-muted">{detail}</span>}
          </span>
          <Money value={total} className={`text-xl font-bold ${tone}`} />
          <ChevronDown
            className={`size-5 text-muted transition-transform ${open ? 'rotate-180' : ''}`}
            aria-hidden
          />
        </button>
      </h2>
      {open && <div className="px-3 pb-4">{children}</div>}
    </section>
  );
}

function Weeks({ weeks, selected, onSelect }) {
  return (
    <div className="mb-3 grid grid-cols-4 gap-2 px-2">
      {weeks.map((week) => {
        const isSelected = selected === week.index;
        return (
          <button
            key={week.index}
            type="button"
            aria-pressed={isSelected}
            disabled={week.isFuture}
            onClick={() => onSelect(isSelected ? null : week.index)}
            className={`rounded-2xl border px-1 py-2.5 text-center ${
              isSelected ? 'border-brand bg-brand-soft' : 'border-line'
            } ${week.isFuture ? 'border-dashed text-muted' : 'hover:border-brand'}`}
          >
            <span className="block text-sm text-muted">
              {week.isCurrent ? 'השבוע' : `שבוע ${week.index + 1}`}
            </span>
            <span className="block text-base font-bold">
              {week.isFuture ? '—' : <Money value={week.total} />}
            </span>
            <span className="block text-xs text-muted">
              <bdi dir="ltr">
                {formatDay(week.start)}–{formatDay(week.end)}
              </bdi>
            </span>
          </button>
        );
      })}
    </div>
  );
}

function CategoryRow({ category, showAverage, onEdit }) {
  const [open, setOpen] = useState(false);
  const { name, total, average, rows } = category;
  const hasAverage = showAverage && average >= 1;
  const isOver = hasAverage && total > average;

  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-3 rounded-2xl px-2 py-3 text-start hover:bg-page"
      >
        <CategoryIcon category={name} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className="truncate font-semibold">{categoryLabel(name)}</span>
            <Money value={total} className="font-bold" />
          </span>
          {hasAverage && (
            <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-line" aria-hidden>
              <span
                className={`block h-full rounded-full ${isOver ? 'bg-spend' : 'bg-brand'}`}
                style={{ width: `${Math.min(100, (total / average) * 100)}%` }}
              />
            </span>
          )}
          <span className="mt-1 block text-sm text-muted">
            {rows.length === 1 ? 'עסקה אחת' : `${rows.length} עסקאות`}
            {hasAverage && (
              <>
                {' · '}
                {isOver ? 'מעל הממוצע של ' : 'ממוצע '}
                <Money value={average} />
              </>
            )}
          </span>
        </span>
      </button>
      {open && (
        <div className="ms-6 border-s-2 border-line ps-2">
          <TransactionList rows={rows} onEdit={onEdit} />
        </div>
      )}
    </li>
  );
}

function VariableExpenses({ flow, onEdit }) {
  const [week, setWeek] = useState(null);
  const categories =
    week == null
      ? flow.categories
      : flow.categories
          .map((category) => {
            const rows = category.rows.filter((row) => flow.weeks[week].rows.includes(row));
            return { ...category, rows, total: rows.reduce((sum, row) => sum - row.amount, 0) };
          })
          .filter((category) => category.rows.length)
          .sort((a, b) => b.total - a.total);

  return (
    <>
      <Weeks weeks={flow.weeks} selected={week} onSelect={setWeek} />
      {categories.length ? (
        <ul>
          {categories.map((category) => (
            <CategoryRow
              key={category.name}
              category={category}
              showAverage={week == null}
              onEdit={onEdit}
            />
          ))}
        </ul>
      ) : (
        <p className="px-2 py-4 text-center text-muted">אין הוצאות משתנות בתקופה הזו.</p>
      )}
    </>
  );
}

function detailText(done, expected, doneLabel, expectedLabel) {
  if (!expected) return null;
  return (
    <>
      {doneLabel} <Money value={done} /> · {expectedLabel} <Money value={expected} />
    </>
  );
}

export default function CashflowView({ flow, onEdit }) {
  const { totals } = flow;
  return (
    <div className="space-y-4">
      <Hero flow={flow} />

      <Section
        title="הכנסות"
        total={totals.income + totals.expectedIncome}
        tone="text-good"
        detail={detailText(totals.income, totals.expectedIncome, 'נכנסו', 'צפויות')}
      >
        <ExpectedList items={flow.expectedIncome} />
        <TransactionList rows={flow.income} onEdit={onEdit} />
      </Section>

      <Section
        title="הוצאות קבועות"
        total={totals.fixed + totals.expectedFixed}
        detail={detailText(totals.fixed, totals.expectedFixed, 'ירדו', 'צפויות')}
      >
        <ExpectedList items={flow.expectedFixed} />
        <TransactionList rows={flow.fixed} onEdit={onEdit} />
      </Section>

      <Section title="הוצאות משתנות" total={totals.variable} defaultOpen>
        <VariableExpenses flow={flow} onEdit={onEdit} />
      </Section>

      {flow.nonCashflow.length > 0 && (
        <Section
          title="לא תזרימי"
          total={flow.nonCashflow.reduce((sum, row) => sum + Math.abs(row.amount), 0)}
          tone="text-muted"
          detail="העברות וסכומים שלא נכללים בחישוב"
        >
          <TransactionList rows={flow.nonCashflow} onEdit={onEdit} />
        </Section>
      )}
    </div>
  );
}
