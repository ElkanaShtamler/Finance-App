import { categoryLabel, formatDay } from '../utils/format';
import CategoryIcon from './CategoryIcon';
import Money from './Money';

/** Transactions newest first; a tap opens the editor. */
export function TransactionList({ rows, onEdit, showIcon = false }) {
  const sorted = [...rows].sort((a, b) => b.date - a.date);
  return (
    <ul className="divide-y divide-line">
      {sorted.map((row) => (
        <li key={row.bankTransactionId || row._index}>
          <button
            type="button"
            onClick={() => onEdit(row)}
            className="flex w-full items-center gap-3 rounded-xl px-2 py-3 text-start hover:bg-page"
          >
            {showIcon && <CategoryIcon category={row.category} />}
            <span className="min-w-0 flex-1">
              <span className="block truncate">
                <bdi>{row.description}</bdi>
              </span>
              <span className="block truncate text-sm text-muted">
                {formatDay(row.date)} · {showIcon ? categoryLabel(row.category) : row.userName}
              </span>
            </span>
            <Money
              value={row.amount > 0 ? row.amount : -row.amount}
              sign={row.amount > 0}
              cents
              className={row.amount > 0 ? 'font-semibold text-good' : 'font-semibold'}
            />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Items that usually come every month and have not arrived yet. */
export function ExpectedList({ items }) {
  if (!items.length) return null;
  return (
    <div className="mb-2 rounded-2xl border border-dashed border-line px-3 py-2">
      <p className="py-1 text-sm font-semibold text-muted">צפוי עד סוף החודש, לפי חודשים קודמים</p>
      <ul>
        {items.map((item) => (
          <li key={`${item.name}-${item.date.getTime()}`} className="flex items-center gap-3 py-1.5">
            <span className="min-w-0 flex-1 truncate">
              <bdi>{item.name}</bdi>
            </span>
            <span className="text-sm whitespace-nowrap text-muted">בערך ב-{formatDay(item.date)}</span>
            <Money value={Math.abs(item.amount)} className="text-muted" />
          </li>
        ))}
      </ul>
    </div>
  );
}
