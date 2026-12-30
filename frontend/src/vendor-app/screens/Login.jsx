import { useState } from 'react';
import { Link } from 'react-router';
import { Languages, ArrowRight, Eye, EyeOff, Building2, Mail, Lock, User, Phone } from 'lucide-react';
import { Button } from '@/components/ui';
import { LanguagePicker } from '@/components/LanguagePicker';
import { PartnerTermsLink } from '@/components/panel/PartnerTermsLink';
import { api } from '@/lib/api';
import { useAuth } from '@/context/AuthContext';
import { useSettings } from '@/context/SettingsContext';
import { useToast } from '@/context/ToastContext';
import { switchVendorMode } from '@/lib/mode';
import { cx } from '@/lib/format';

/** One rounded field with a leading icon, like the guest app's sign-in */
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

/** Partner sign-in and registration (same API as the desktop panel). A successful sign-in lands on home via <GuestOnly>. */
export default function Login({ mode = 'login' }) {
  const { brand, feature } = useSettings();
  const { login } = useAuth();
  const toast = useToast();
  const register = mode === 'register';
  const closed = register && !feature('vendorRegistration');
  const [form, setForm] = useState({ name: '', businessName: '', email: '', phone: '', password: '' });
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k) => (e) => { setForm({ ...form, [k]: k === 'phone' ? e.target.value.replace(/\D/g, '').slice(0, 10) : e.target.value }); setError(''); };

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const { data, message } = register ? await api.post('/auth/vendor/register', form) : await api.post('/auth/vendor/login', { email: form.email, password: form.password });
      login('vendor', data.token, data.vendor);
      if (message) toast.success(message);
    } catch (er) { setError(er.message); } finally { setBusy(false); }
  };

  return (
    <div className="auth-screen flex flex-col items-center bg-bg text-ink" style={{ backgroundImage: 'radial-gradient(110% 60% at 50% -5%, var(--lt-primary-soft), transparent 70%)' }}>
      <div className="flex w-full max-w-[420px] flex-1 flex-col px-6 pb-8 pt-[max(2.5rem,env(safe-area-inset-top))]">
        <LanguagePicker>{(open, language) => <button type="button" onClick={open} className="flex h-9 items-center gap-1.5 self-end rounded-full border border-line bg-card px-3 text-sm font-semibold"><Languages size={16} />{language}</button>}</LanguagePicker>
        <header className={cx('flex flex-col items-center text-center', register ? 'mt-2' : 'mt-8')}>
          <span className="pop-in grid h-24 w-24 place-items-center rounded-full bg-card shadow-pop ring-4 ring-primary-soft">
            <img src={brand.markUrl || '/lexatrip-mark.jpg'} alt={brand.appName} onError={(e) => { if (!e.currentTarget.src.endsWith('/lexatrip-mark.jpg')) e.currentTarget.src = '/lexatrip-mark.jpg'; }} className="h-[86%] w-[86%] rounded-full object-cover" />
          </span>
          <p className="mt-4 font-display text-lg font-extrabold uppercase tracking-[.18em] text-secondary">{brand.appName}</p>
          <span className="mt-1 rounded-full bg-secondary px-3 py-0.5 text-xs font-bold uppercase tracking-wider text-white">Partner</span>
        </header>

        <main className="mx-auto mt-8 w-full flex-1">
          {closed ? (
            <div className="rise text-center">
              <h1 className="text-2xl font-extrabold">Registration is closed</h1>
              <p className="mt-1 text-[15px] text-muted">We aren’t accepting new property partners right now. Please check back later.</p>
              <Button to="/vendor/login" block className="mt-6 h-14 rounded-2xl text-base">Sign in</Button>
            </div>
          ) : (
            <form onSubmit={submit} className="rise space-y-3.5">
              <div className="mb-5 text-center">
                <h1 className="text-2xl font-extrabold leading-tight">{register ? 'List your property' : 'Partner sign in'}</h1>
                <p className="mt-1 text-[15px] text-muted">{register ? 'Create your partner account to start taking bookings.' : 'Manage bookings, rates and inventory on the go.'}</p>
              </div>
              {register && (
                <>
                  <Field icon={User} label="Your name" required autoComplete="name" value={form.name} onChange={set('name')} />
                  <Field icon={Building2} label="Business / brand name" required autoComplete="organization" value={form.businessName} onChange={set('businessName')} />
                  <Field icon={Phone} label="Mobile number" required inputMode="numeric" autoComplete="tel-national" value={form.phone} onChange={set('phone')} />
                </>
              )}
              <Field icon={Mail} label="Email" type="email" required autoComplete="email" value={form.email} onChange={set('email')} error={Boolean(error)} />
              <Field
                icon={Lock} label={register ? 'Password (at least 8 characters)' : 'Password'} type={show ? 'text' : 'password'} required minLength={register ? 8 : 1}
                autoComplete={register ? 'new-password' : 'current-password'} value={form.password} onChange={set('password')} error={Boolean(error)}
                trailing={<button type="button" onClick={() => setShow((v) => !v)} className="mr-2 grid h-10 w-10 flex-none place-items-center rounded-full text-muted hover:text-ink" aria-label={show ? 'Hide password' : 'Show password'}>{show ? <EyeOff size={19} /> : <Eye size={19} />}</button>}
              />
              {error && <p className="animate-fade-up text-sm font-semibold text-danger" role="alert">{error}</p>}
              <Button type="submit" block className="!mt-5 h-14 rounded-2xl text-base active:scale-[.98]" loading={busy} iconRight={ArrowRight}>{register ? 'Create partner account' : 'Sign in'}</Button>
              {register && <PartnerTermsLink className="w-full justify-center" />}
              <p className="pt-3 text-center text-sm text-muted">
                {register
                  ? <>Already registered? <Link to="/vendor/login" className="font-bold text-primary">Sign in</Link></>
                  : feature('vendorRegistration') && <>New partner? <Link to="/vendor/register" className="font-bold text-primary">Register your property</Link></>}
              </p>
            </form>
          )}
        </main>

        <footer className="mt-8 text-center text-xs text-muted">
          <Link to="/vendor/legal/terms-and-conditions" className="hover:text-ink">Terms</Link>
          <span className="mx-2">•</span>
          <Link to="/vendor/legal/privacy-policy" className="hover:text-ink">Privacy</Link>
        </footer>

        {/* the desktop panel stays one tap away (a partner build has no desktop panel) */}
        {import.meta.env.VITE_APP_MODE !== 'vendor' && (
          <footer className="mt-3 text-center text-xs text-muted">
            <button type="button" onClick={() => switchVendorMode('web')} className="font-semibold hover:text-ink">Open the desktop panel</button>
          </footer>
        )}
      </div>
    </div>
  );
}
