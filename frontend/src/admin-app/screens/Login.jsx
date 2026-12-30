import { useState } from 'react';
import { Languages, ArrowRight, Eye, EyeOff, Mail, Lock } from 'lucide-react';
import { Button } from '@/components/ui';
import { LanguagePicker } from '@/components/LanguagePicker';
import { api } from '@/lib/api';
import { useAuth } from '@/context/AuthContext';
import { useSettings } from '@/context/SettingsContext';
import { switchAdminMode } from '@/lib/mode';
import { cx } from '@/lib/format';

const REMEMBER = 'lt_admin_email'; // the same remembered email as the desktop sign-in (components/panel/PanelLogin.jsx)

/** One rounded field with a leading icon, like the guest and partner apps' sign-in */
function Field({ icon: Icon, label, error, trailing, ...input }) {
  return (
    <label className="block">
      <span className="sr-only">{label}</span>
      <span className={cx('flex h-14 items-center rounded-2xl border bg-card shadow-card transition focus-within:border-primary focus-within:shadow-[0_0_0_4px_color-mix(in_srgb,var(--lt-primary)_18%,transparent)]', error ? 'border-danger' : 'border-line')}>
        <Icon size={19} className="ml-4 flex-none text-muted" />
        <input placeholder={label} className="h-full min-w-0 flex-1 bg-transparent px-3 text-base text-ink outline-none placeholder:text-muted/70" {...input} />
        {trailing}
      </span>
    </label>
  );
}

/** Admin sign-in (same API as the desktop panel). A successful sign-in lands on the dashboard via <GuestOnly>. */
export default function Login() {
  const { brand } = useSettings();
  const { login } = useAuth();
  const [email, setEmail] = useState(() => { try { return localStorage.getItem(REMEMBER) || ''; } catch { return ''; } });
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [shake, setShake] = useState(0);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const { data } = await api.post('/auth/admin/login', { email: email.trim(), password });
      try { localStorage.setItem(REMEMBER, email.trim()); } catch { /* private mode */ }
      login('admin', data.token, data.admin);
    } catch (er) { setError(er.message); setShake((k) => k + 1); } finally { setBusy(false); }
  };

  return (
    <div className="auth-screen flex flex-col items-center bg-bg text-ink" style={{ backgroundImage: 'radial-gradient(110% 60% at 50% -5%, var(--lt-primary-soft), transparent 70%)' }}>
      <div className="flex w-full max-w-[420px] flex-1 flex-col px-6 pb-8 pt-[max(2.5rem,env(safe-area-inset-top))]">
        <LanguagePicker>{(open, language) => <button type="button" onClick={open} className="flex h-9 items-center gap-1.5 self-end rounded-full border border-line bg-card px-3 text-sm font-semibold"><Languages size={16} />{language}</button>}</LanguagePicker>
        <header className="mt-8 flex flex-col items-center text-center">
          <span className="pop-in grid h-24 w-24 place-items-center rounded-full bg-card shadow-pop ring-4 ring-primary-soft">
            <img src={brand.markUrl || '/lexatrip-mark.jpg'} alt={brand.appName} onError={(e) => { if (!e.currentTarget.src.endsWith('/lexatrip-mark.jpg')) e.currentTarget.src = '/lexatrip-mark.jpg'; }} className="h-[86%] w-[86%] rounded-full object-cover" />
          </span>
          <p className="mt-4 font-display text-lg font-extrabold uppercase tracking-[.18em] text-secondary">{brand.appName}</p>
          <span className="mt-1 rounded-full bg-secondary px-3 py-0.5 text-xs font-bold uppercase tracking-wider text-white">Admin</span>
        </header>

        <main className="mx-auto mt-8 w-full flex-1">
          <form key={shake} onSubmit={submit} className={cx('space-y-3.5', shake ? 'animate-shake' : 'rise')}>
            <div className="mb-5 text-center">
              <h1 className="text-2xl font-extrabold leading-tight">Admin sign in</h1>
              <p className="mt-1 text-[15px] text-muted">Bookings, partners and alerts, wherever you are.</p>
            </div>
            <Field icon={Mail} label="Email" type="email" required autoComplete="username" value={email} onChange={(e) => { setEmail(e.target.value); setError(''); }} error={Boolean(error)} />
            <Field
              icon={Lock} label="Password" type={show ? 'text' : 'password'} required autoComplete="current-password" value={password}
              onChange={(e) => { setPassword(e.target.value); setError(''); }} error={Boolean(error)}
              trailing={<button type="button" onClick={() => setShow((v) => !v)} className="mr-2 grid h-10 w-10 flex-none place-items-center rounded-full text-muted hover:text-ink" aria-label={show ? 'Hide password' : 'Show password'}>{show ? <EyeOff size={19} /> : <Eye size={19} />}</button>}
            />
            {error && <p className="animate-fade-up text-sm font-semibold text-danger" role="alert">{error}</p>}
            <Button type="submit" block className="!mt-5 h-14 rounded-2xl text-base active:scale-[.98]" loading={busy} iconRight={ArrowRight}>Sign in</Button>
          </form>
        </main>

        {/* the desktop panel stays one tap away (an admin build has no desktop panel) */}
        {import.meta.env.VITE_APP_MODE !== 'admin' && (
          <footer className="mt-8 text-center text-xs text-muted">
            <button type="button" onClick={() => switchAdminMode('web')} className="font-semibold hover:text-ink">Open the desktop panel</button>
          </footer>
        )}
      </div>
    </div>
  );
}
