import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { ArrowLeft, ArrowRight, Check, CheckCircle2, Smartphone, Languages } from 'lucide-react';
import { LanguagePicker } from '@/components/LanguagePicker';
import { OtpInput } from '@/components/auth/OtpInput';
import { Button } from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/context/AuthContext';
import { useSettings } from '@/context/SettingsContext';
import { useToast } from '@/context/ToastContext';
import { cx } from '@/lib/format';

const RESEND_SECONDS = 30;
const DEFAULTS = {
  showLogo: true, showTagline: true, heading: 'Log in', text: 'Enter your mobile number to continue',
  buttonLabel: 'Get OTP', note: 'New here? Your account is created automatically.', googleLabel: 'Continue with Google', showLinks: true,
};

/** Google's own mark (their branding rules ask for it; lucide has no brand icons) */
const GoogleMark = () => (
  <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true">
    <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z" />
    <path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.5 5.8c4.4-4.1 7.1-10.1 7.1-17.5z" />
    <path fill="#FBBC05" d="M10.5 28.7A14.5 14.5 0 0 1 9.5 24c0-1.6.3-3.2.8-4.7l-7.9-6.1A24 24 0 0 0 0 24c0 3.9.9 7.5 2.6 10.8l7.9-6.1z" />
    <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.5-5.8c-2.1 1.4-4.9 2.3-8.4 2.3-6.3 0-11.6-4.1-13.5-9.9l-7.9 6.1C6.5 42.6 14.6 48 24 48z" />
  </svg>
);

let gsi; // the Google script is loaded once, only when the button is used
const loadGoogle = () => (gsi ||= new Promise((resolve, reject) => {
  if (window.google?.accounts?.oauth2) return resolve();
  const el = document.createElement('script');
  el.src = 'https://accounts.google.com/gsi/client'; el.async = true;
  el.onload = () => resolve(); el.onerror = () => { gsi = null; reject(new Error('Could not reach Google. Check your connection.')); };
  document.head.appendChild(el);
}));

/**
 * One screen for everyone: mobile number → OTP. There is no separate sign-up: a new number gets its account
 * created when the code is verified (the server does this when no `mode` is sent), so nothing here asks for a name.
 * Colours come from the theme (secondary = page, primary = button); only the logo is shown, no photo.
 */
export default function Login() {
  const [sp] = useSearchParams();
  const { brand, auth } = useSettings();
  const cfg = { ...DEFAULTS, ...auth };
  const googleOn = Boolean(cfg.googleClientId);
  const next = sp.get('next') || '/home';
  const { user, login } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();

  const [view, setView] = useState('form'); // form → otp
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [devOtp, setDevOtp] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [wait, setWait] = useState(0);
  const [google, setGoogle] = useState(null); // { signup, name, email }: Google account that still needs a mobile number

  useEffect(() => { if (wait <= 0) return undefined; const t = setTimeout(() => setWait((w) => w - 1), 1000); return () => clearTimeout(t); }, [wait]);

  if (user && !done) return <Navigate to={next} replace />;

  const phoneOk = /^[6-9]\d{9}$/.test(phone);

  const send = async (e) => {
    e?.preventDefault();
    if (!phoneOk) { setError('Enter a valid 10-digit mobile number'); return; }
    setError(''); setBusy(true);
    try {
      const { data } = await api.post('/auth/user/send-otp', { phone });
      setDevOtp(data.devOtp || ''); setOtp(''); setView('otp'); setWait(RESEND_SECONDS);
    } catch (er) { setError(er.message); } finally { setBusy(false); }
  };

  const verify = async (code = otp) => {
    if (code.length !== 6 || busy) return;
    setBusy(true); setError('');
    try {
      const { data } = await api.post('/auth/user/verify-otp', { phone, otp: code, ...(google && { googleSignup: google.signup }) });
      finish(data);
    } catch (er) { setError(er.message); setOtp(''); } finally { setBusy(false); }
  };

  const finish = (data) => { setDone(true); login('user', data.token, data.user); setTimeout(() => navigate(next, { replace: true }), 900); };

  const withGoogle = async () => {
    if (busy) return;
    setError(''); setBusy(true);
    try {
      await loadGoogle();
      const accessToken = await new Promise((resolve, reject) => {
        window.google.accounts.oauth2.initTokenClient({
          client_id: cfg.googleClientId, scope: 'openid email profile',
          callback: (r) => (r.access_token ? resolve(r.access_token) : reject(new Error(r.error === 'access_denied' ? '' : 'Google sign-in failed. Please try again.'))),
          error_callback: (e) => reject(new Error(e?.type === 'popup_closed' ? '' : 'Google sign-in failed. Please try again.')),
        }).requestAccessToken();
      });
      const { data } = await api.post('/auth/user/google', { accessToken });
      if (data.needsPhone) setGoogle({ signup: data.signup, name: data.profile?.name, email: data.profile?.email });
      else finish(data);
    } catch (er) { if (er.message) setError(er.message); } finally { setBusy(false); }
  };

  const resend = async () => {
    if (wait > 0) return;
    try { const { data } = await api.post('/auth/user/send-otp', { phone }); setDevOtp(data.devOtp || ''); setWait(RESEND_SECONDS); toast.success('A new OTP has been sent'); } catch (er) { setError(er.message); }
  };

  return (
    <div className="auth-screen flex flex-col items-center bg-bg text-ink" style={{ backgroundImage: 'radial-gradient(110% 60% at 50% -5%, var(--lt-primary-soft), transparent 70%)' }}>
      <div className="flex w-full max-w-[420px] flex-1 flex-col px-6 pb-8 pt-[max(2.5rem,env(safe-area-inset-top))]">
        {view === 'otp' && !done && (
          <button type="button" onClick={() => { setView('form'); setError(''); }} className="-ml-2 grid h-10 w-10 place-items-center rounded-full text-muted transition hover:bg-surface hover:text-ink" aria-label="Back"><ArrowLeft size={20} /></button>
        )}

        <LanguagePicker>{(open, language) => <button type="button" onClick={open} className="flex h-9 items-center gap-1.5 self-end rounded-full border border-line bg-card px-3 text-sm font-semibold"><Languages size={16} />{language}</button>}</LanguagePicker>

        {/* brand: logo only */}
        <header className={cx('flex flex-col items-center text-center', view === 'otp' ? 'mt-2' : 'mt-8')}>
          {cfg.showLogo !== false && <span className="pop-in grid h-24 w-24 place-items-center rounded-full bg-card shadow-pop ring-4 ring-primary-soft transition-transform duration-300 hover:scale-105">
            <img src={brand.markUrl || '/lexatrip-mark.jpg'} alt={brand.appName} onError={(e) => { if (!e.currentTarget.src.endsWith('/lexatrip-mark.jpg')) e.currentTarget.src = '/lexatrip-mark.jpg'; }} className="h-[86%] w-[86%] rounded-full object-cover" />
          </span>}
          <p className="mt-4 font-display text-lg font-extrabold uppercase tracking-[.18em] text-secondary">{brand.appName}</p>
          {cfg.showTagline !== false && brand.tagline && <p className="mt-0.5 text-sm text-muted">{brand.tagline}</p>}
        </header>

        <main className="mx-auto mt-10 w-full flex-1">
          {done ? (
            <div className="flex flex-col items-center py-10 text-center">
              <span className="pop-in grid h-20 w-20 place-items-center rounded-full bg-success/15 text-success"><CheckCircle2 size={48} /></span>
              <h1 className="mt-5 text-2xl font-extrabold ">You’re in!</h1>
              <p className="mt-1 text-muted">Taking you to {brand.appName}…</p>
            </div>
          ) : view === 'form' ? (
            <form onSubmit={send} noValidate className="rise">
              <h1 className="text-center text-2xl font-extrabold leading-tight">{google ? `Hi${google.name ? ` ${google.name.split(' ')[0]}` : ''}, one last step` : cfg.heading}</h1>
              <p className="mb-6 mt-1 text-center text-[15px] text-muted">{google ? 'Add your mobile number. Booking updates and tickets reach you on it.' : cfg.text}</p>

              <label htmlFor="phone" className="sr-only">Mobile number</label>
              <div className={cx('flex h-14 items-center rounded-2xl border bg-card shadow-card transition duration-200 hover:border-primary/50 focus-within:border-primary focus-within:shadow-[0_0_0_4px_color-mix(in_srgb,var(--lt-primary)_18%,transparent)]', error ? 'border-danger' : 'border-line')}>
                <span className="flex h-full w-[84px] flex-none items-center justify-center border-r border-line text-lg font-bold text-secondary">+91</span>
                <input
                  id="phone" className="h-full min-w-0 flex-1 bg-transparent px-4 text-lg text-ink outline-none placeholder:text-muted/70"
                  inputMode="numeric" autoComplete="tel-national" placeholder="Mobile number" value={phone} autoFocus aria-invalid={Boolean(error)}
                  onChange={(e) => { setPhone(e.target.value.replace(/\D/g, '').slice(0, 10)); setError(''); }}
                />
                {phoneOk && <Check size={20} className="pop-in mr-4 flex-none text-success" />}
              </div>
              {error && <p className="animate-fade-up mt-2 text-sm font-semibold text-danger" role="alert">{error}</p>}

              <Button type="submit" block className="mt-5 h-14 rounded-2xl text-base transition active:scale-[.98] [&_svg]:transition-transform hover:[&_svg]:translate-x-1" loading={busy} iconRight={ArrowRight}>{cfg.buttonLabel}</Button>
              {googleOn && !google && (
                <>
                  <div className="my-5 flex items-center gap-4 text-sm text-muted"><span className="h-px flex-1 bg-line" />or<span className="h-px flex-1 bg-line" /></div>
                  <button type="button" onClick={withGoogle} disabled={busy} className="flex h-14 w-full items-center justify-center gap-3 rounded-2xl border border-line bg-card text-base font-bold text-ink shadow-card transition duration-200 hover:-translate-y-0.5 hover:border-primary/50 hover:shadow-pop active:translate-y-0 active:scale-[.98] disabled:opacity-60">
                    <span className="grid h-8 w-8 place-items-center"><GoogleMark /></span>{cfg.googleLabel}
                  </button>
                </>
              )}
              {google && <button type="button" onClick={() => setGoogle(null)} className="mt-4 block w-full text-center text-sm font-semibold text-muted hover:text-ink">Use a different account</button>}
              {cfg.note && !google && <p className="mt-6 text-center text-sm text-muted">{cfg.note}</p>}
            </form>
          ) : (
            <div className="rise">
              <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-primary-soft text-primary"><Smartphone size={26} /></span>
              <h1 className="mt-4 text-center text-2xl font-extrabold leading-tight">Verify your number</h1>
              <p className="mt-1 text-center text-[15px] text-muted">Code sent to <b className="text-ink">+91 {phone}</b> <button type="button" onClick={() => setView('form')} className="font-bold text-primary">Edit</button></p>
              {devOtp && <p className="mt-3 rounded-brand bg-primary-soft px-3.5 py-2.5 text-center text-sm">Development mode: SMS is not configured. Use OTP <b className="tracking-widest">{devOtp}</b></p>}
              <div className="mt-6"><OtpInput value={otp} onChange={(v) => { setOtp(v); setError(''); }} onComplete={verify} error={Boolean(error)} disabled={busy} /></div>
              {error && <p className="animate-fade-up mt-3 text-center text-sm font-semibold text-danger" role="alert">{error}</p>}
              <Button block className="mt-6 h-14 rounded-2xl text-base" loading={busy} disabled={otp.length !== 6} onClick={() => verify()}>Verify & continue</Button>
              <p className="mt-5 text-center text-sm text-muted">
                {wait > 0 ? <>Resend code in <b className="tabular-nums text-ink">0:{String(wait).padStart(2, '0')}</b></> : <>Didn’t get it? <button type="button" onClick={resend} className="font-bold text-primary">Resend OTP</button></>}
              </p>
            </div>
          )}
        </main>

        {cfg.showLinks !== false && <footer className="mt-8 text-center text-xs text-muted">
          <Link to="/legal/terms-and-conditions" className="hover:text-ink">Terms</Link>
          <span className="mx-2">•</span>
          <Link to="/legal/privacy-policy" className="hover:text-ink">Privacy</Link>
        </footer>}
      </div>
    </div>
  );
}
