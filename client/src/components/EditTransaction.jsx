import { useEffect, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { CATEGORY_OPTIONS, NON_CASHFLOW_CATEGORY } from '../services/aggregation';
import { changeCategory, splitTransaction } from '../services/transactionActions';
import { categoryLabel, formatFullDay } from '../utils/format';
import Money from './Money';

const ERRORS = {
  signed_out: 'השינוי לא נשמר כי החיבור פג. רעננו את העמוד והתחברו שוב.',
  split_transaction_protected: 'זה חלק מעסקה מפוצלת, ואי אפשר לשנות אותו מכאן.',
  transaction_not_found: 'העסקה לא נמצאה בגיליון. רעננו את העמוד ונסו שוב.',
};
const SERVER_ERROR =
  'השינוי לא נשמר. עריכה מהאפליקציה עדיין לא מחוברת לשרת, ובינתיים אפשר לשנות קטגוריה ישירות בגיליון.';

const toCents = (value) => Math.round((Number(value) || 0) * 100);

function CategorySelect({ value, options, onChange, label }) {
  return (
    <select
      aria-label={label}
      className="field"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      {options.map((name) => (
        <option key={name} value={name}>
          {categoryLabel(name)}
        </option>
      ))}
    </select>
  );
}

export default function EditTransaction({ row, onClose, onCategoryChanged, onSplit }) {
  const dialogRef = useRef(null);
  const isIncome = row.amount > 0;
  const options = isIncome
    ? ['הכנסות', NON_CASHFLOW_CATEGORY]
    : CATEGORY_OPTIONS.filter((name) => name !== 'הכנסות');
  const current = options.includes(row.category) ? row.category : options[0];

  const [category, setCategory] = useState(current);
  const [parts, setParts] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    dialogRef.current?.showModal();
  }, []);

  const missing = parts
    ? toCents(Math.abs(row.amount)) - parts.reduce((sum, part) => sum + toCents(part.amount), 0)
    : 0;
  const canSplit = parts && missing === 0 && parts.every((part) => toCents(part.amount) > 0);

  const save = async (action) => {
    setSaving(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(ERRORS[e.message] || SERVER_ERROR);
      setSaving(false);
    }
  };

  const saveCategory = () =>
    save(async () => {
      const { affected } = await changeCategory(row, category);
      onCategoryChanged(row, category, affected);
    });

  const saveSplit = () =>
    save(async () => {
      const splits = parts.map((part) => ({ ...part, amount: toCents(part.amount) / 100 }));
      await splitTransaction(row, splits);
      onSplit(row, splits);
    });

  const updatePart = (index, change) =>
    setParts(parts.map((part, i) => (i === index ? { ...part, ...change } : part)));

  const onlyThisOne = category === NON_CASHFLOW_CATEGORY || row.category === NON_CASHFLOW_CATEGORY;

  return (
    <dialog
      ref={dialogRef}
      onClose={onClose}
      onClick={(e) => e.target === dialogRef.current && dialogRef.current.close()}
      aria-labelledby="edit-title"
      className="mx-auto mt-auto mb-0 max-h-[90dvh] w-full max-w-lg rounded-t-3xl bg-card text-ink backdrop:bg-ink/50 sm:mb-auto sm:rounded-3xl"
    >
      <div className="space-y-5 p-6">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h2 id="edit-title" className="text-xl font-bold break-words">
              <bdi>{row.description}</bdi>
            </h2>
            <p className="text-sm text-muted">
              {formatFullDay(row.date)} · {row.userName}
            </p>
          </div>
          <button
            type="button"
            aria-label="סגירה"
            onClick={() => dialogRef.current.close()}
            className="rounded-full p-2 text-muted hover:bg-page"
          >
            <X className="size-5" />
          </button>
        </div>
        <p className="text-4xl font-bold">
          <Money value={row.amount} cents />
        </p>

        {!parts && (
          <div className="space-y-3">
            <h3 className="font-semibold">קטגוריה</h3>
            <CategorySelect
              label="קטגוריה"
              value={category}
              options={options}
              onChange={setCategory}
            />
            <p className="text-sm text-muted">
              {onlyThisOne
                ? 'השינוי יחול רק על העסקה הזו.'
                : 'השינוי יחול על כל העסקאות של בית העסק, גם בעתיד.'}
            </p>
            <button
              type="button"
              disabled={saving || category === row.category}
              onClick={saveCategory}
              className="w-full rounded-xl bg-brand py-3 font-semibold text-white disabled:opacity-40"
            >
              {saving ? 'שומר…' : 'שמירת הקטגוריה'}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() =>
                setParts([
                  { amount: '', category: current, note: '' },
                  { amount: '', category: current, note: '' },
                ])
              }
              className="w-full rounded-xl border border-line py-3 font-semibold text-brand"
            >
              פיצול לכמה קטגוריות
            </button>
          </div>
        )}

        {parts && (
          <div className="space-y-3">
            <h3 className="font-semibold">פיצול העסקה</h3>
            {parts.map((part, index) => (
              <div key={index} className="flex items-center gap-2">
                <input
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  dir="ltr"
                  aria-label={`סכום חלק ${index + 1}`}
                  placeholder="סכום"
                  value={part.amount}
                  onChange={(e) => updatePart(index, { amount: e.target.value })}
                  className="field max-w-28"
                />
                <CategorySelect
                  label={`קטגוריה חלק ${index + 1}`}
                  value={part.category}
                  options={options}
                  onChange={(value) => updatePart(index, { category: value })}
                />
                {parts.length > 2 && (
                  <button
                    type="button"
                    aria-label={`הסרת חלק ${index + 1}`}
                    onClick={() => setParts(parts.filter((_, i) => i !== index))}
                    className="rounded-full p-2 text-muted hover:bg-page"
                  >
                    <X className="size-4" />
                  </button>
                )}
              </div>
            ))}
            <button
              type="button"
              onClick={() => setParts([...parts, { amount: '', category: current, note: '' }])}
              className="flex items-center gap-1 py-1 font-semibold text-brand"
            >
              <Plus className="size-4" aria-hidden /> הוספת חלק
            </button>
            {missing !== 0 && (
              <p className="text-sm text-muted">
                {missing > 0 ? 'נשאר לחלק ' : 'הסכום גבוה מדי ב-'}
                <Money value={Math.abs(missing) / 100} cents />
              </p>
            )}
            <button
              type="button"
              disabled={saving || !canSplit}
              onClick={saveSplit}
              className="w-full rounded-xl bg-brand py-3 font-semibold text-white disabled:opacity-40"
            >
              {saving ? 'שומר…' : 'שמירת הפיצול'}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => setParts(null)}
              className="w-full rounded-xl border border-line py-3 font-semibold text-brand"
            >
              חזרה
            </button>
          </div>
        )}

        {error && (
          <p role="alert" className="rounded-xl bg-bad-soft px-4 py-3 text-bad">
            {error}
          </p>
        )}
      </div>
    </dialog>
  );
}
