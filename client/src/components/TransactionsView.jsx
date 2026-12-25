import { useState } from 'react';
import { Search } from 'lucide-react';
import { TransactionList } from './TransactionList';

export default function TransactionsView({ flow, onEdit }) {
  const [query, setQuery] = useState('');
  const text = query.trim().toLowerCase();
  const rows = [...flow.income, ...flow.fixed, ...flow.variable, ...flow.nonCashflow].filter(
    (row) =>
      !text ||
      [row.description, row.category, row.userName, String(Math.abs(row.amount))].some((value) =>
        value.toLowerCase().includes(text),
      ),
  );

  return (
    <div className="space-y-4">
      <label className="relative block">
        <span className="sr-only">חיפוש עסקה</span>
        <Search className="absolute start-4 top-3.5 size-5 text-muted" aria-hidden />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="חיפוש לפי בית עסק, קטגוריה או סכום"
          className="card w-full py-3 ps-12 pe-4 text-base"
        />
      </label>
      <section className="card px-3 py-2">
        <h2 className="px-2 py-2 text-sm text-muted">
          {rows.length === 1 ? 'עסקה אחת' : `${rows.length} עסקאות`} בחודש הזה
        </h2>
        <TransactionList rows={rows} onEdit={onEdit} showIcon />
      </section>
    </div>
  );
}
