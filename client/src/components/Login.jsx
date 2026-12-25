import { useState } from 'react';
import { Lock } from 'lucide-react';
import { signIn } from '../services/session';

const ERRORS = {
  wrong_password: 'הסיסמה לא נכונה.',
  too_many_attempts: 'היו יותר מדי ניסיונות. נסו שוב בעוד רבע שעה.',
};

export default function Login({ onSignedIn }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setSending(true);
    setError('');
    try {
      await signIn(password.trim());
      onSignedIn();
    } catch (err) {
      setError(ERRORS[err.message] || 'לא הצלחנו להתחבר לשרת. נסו שוב.');
      setSending(false);
    }
  };

  return (
    <main className="mx-auto grid min-h-dvh max-w-sm place-items-center px-4">
      <form onSubmit={submit} className="card w-full space-y-4 p-7">
        <span className="grid size-12 place-items-center rounded-full bg-brand-soft text-brand">
          <Lock className="size-6" aria-hidden />
        </span>
        <h1 className="text-2xl font-bold">התזרים שלנו</h1>
        {/* Lets password managers save the password under a name */}
        <input type="text" name="username" autoComplete="username" value="family" readOnly hidden />
        <label className="block space-y-1.5">
          <span className="font-semibold">סיסמה</span>
          <input
            type="password"
            name="password"
            autoComplete="current-password"
            required
            autoFocus
            dir="ltr"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-describedby={error ? 'login-error' : undefined}
            className="field"
          />
        </label>
        {error && (
          <p id="login-error" role="alert" className="rounded-xl bg-bad-soft px-4 py-3 text-bad">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={sending}
          className="w-full rounded-xl bg-brand py-3 font-semibold text-white disabled:opacity-40"
        >
          {sending ? 'מתחבר…' : 'כניסה'}
        </button>
      </form>
    </main>
  );
}
