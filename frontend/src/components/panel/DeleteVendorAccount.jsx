import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Trash2, AlertTriangle, ShieldAlert, CheckCircle2, Check, Eye, EyeOff, Loader2, X } from 'lucide-react';
import { Button } from '../ui';
import { Popup } from '../ui/Popup';
import { api } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { cx } from '../../lib/format';

const GONE = ['Business profile, bank details and KYC documents', 'All your properties, rooms, rates, inventory and deals', 'Notifications, and sign-in on every device'];
const KEPT = 'Past bookings and paid payouts stay on record for guests and tax purposes, without your profile.';

/**
 * "Danger zone" card + the animated confirmation popup for permanently deleting a vendor account.
 * Popup steps: check (server says what still blocks it) → confirm (type the word + password) → done (signed out → sign-in).
 * The server re-checks everything (services/vendorAccount.service.js); this screen only explains.
 */
export function DeleteVendorAccount({ className }) {
  const { logout } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState('check'); // check | blocked | confirm | done
  const [info, setInfo] = useState({ word: 'DELETE', blockers: [] });
  const [typed, setTyped] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [shake, setShake] = useState(0);

  const begin = async () => {
    setOpen(true); setStep('check'); setTyped(''); setPassword(''); setError(''); setShow(false);
    try {
      const { data } = await api.get('/vendor/account/deletion');
      setInfo(data);
      setStep(data.suspended || data.blockers?.length ? 'blocked' : 'confirm');
    } catch (e) { setOpen(false); if (!e.silent) toast.error(e); }
  };

  const matches = typed.trim() === info.word;
  const remove = async () => {
    if (!matches || !password || busy) return;
    setBusy(true); setError('');
    try {
      await api.del('/vendor/account', { data: { password, confirm: typed.trim() } });
      setStep('done');
      setTimeout(async () => {
        setOpen(false);
        await logout('vendor'); // the server already ended every session; this clears this device
        navigate('/vendor/login', { replace: true });
        toast.success('Your partner account has been deleted');
      }, 1800);
    } catch (e) {
      if (e.details?.blockers?.length) { setInfo((i) => ({ ...i, blockers: e.details.blockers })); setStep('blocked'); }
      else { setError(e.message); setShake((n) => n + 1); }
    } finally { setBusy(false); }
  };

  return (
    <>
      <div className={cx('rounded-brand-lg border border-danger/30 bg-danger/5 p-4', className)}>
        <p className="flex items-center gap-2 text-sm font-extrabold text-danger"><AlertTriangle size={16} />Danger zone</p>
        <p className="mt-1 text-xs text-muted">Permanently deletes your partner account, your properties and your documents. This can’t be undone.</p>
        <button type="button" onClick={begin} className="mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-full bg-danger text-[15px] font-bold text-white shadow-md transition hover:brightness-110 active:scale-[.98]"><Trash2 size={18} />Delete account</button>
      </div>

      <Popup open={open} onClose={() => setOpen(false)} dismissible={!busy && step !== 'done'} label="Delete account">
        {step === 'check' && (
          <div className="grid place-items-center py-10 text-muted" role="status"><Loader2 size={30} className="spin" /><p className="mt-3 text-sm">Checking your account…</p></div>
        )}

        {step === 'blocked' && (
          <div className="pt-2 text-center">
            <span className="pop-in mx-auto grid h-20 w-20 place-items-center rounded-full bg-warning/15 text-warning"><ShieldAlert size={38} /></span>
            <h2 className="stagger mt-4 text-2xl font-extrabold" style={{ '--i': 0 }}>You can’t delete it yet</h2>
            <ul className="stagger mt-4 space-y-2 text-left" style={{ '--i': 1 }}>
              {info.suspended && <li className="flex gap-2.5 rounded-brand bg-surface p-3 text-sm"><X size={16} className="mt-0.5 flex-none text-danger" />This account is suspended. Contact support to close it.</li>}
              {info.blockers?.map((b) => <li key={b} className="flex gap-2.5 rounded-brand bg-surface p-3 text-sm"><X size={16} className="mt-0.5 flex-none text-danger" />{b}</li>)}
            </ul>
            <div className={cx('stagger mt-5 grid gap-3', info.blockers?.length ? 'grid-cols-2' : 'grid-cols-1')} style={{ '--i': 2 }}>
              <Button variant="outline" block onClick={() => setOpen(false)}>Close</Button>
              {Boolean(info.blockers?.length) && <Link to={info.blockers?.some((b) => b.includes('booking')) ? '/vendor/bookings' : '/vendor/earnings'} onClick={() => setOpen(false)} className="btn btn-primary btn-block">Take me there</Link>}
            </div>
          </div>
        )}

        {step === 'confirm' && (
          <form onSubmit={(e) => { e.preventDefault(); remove(); }} className="pt-2">
            <div className="text-center">
              <span className="pop-in relative mx-auto grid h-20 w-20 place-items-center rounded-full bg-danger/10 text-danger">
                <span className="absolute inset-0 animate-ping rounded-full bg-danger/10 [animation-iteration-count:2]" aria-hidden="true" />
                <Trash2 size={36} className="relative" />
              </span>
              <h2 className="stagger mt-4 text-2xl font-extrabold" style={{ '--i': 0 }}>Delete your partner account?</h2>
              <p className="stagger mt-1 text-[15px] text-muted" style={{ '--i': 1 }}>This is permanent. These are deleted for good:</p>
            </div>
            <ul className="stagger mt-3 space-y-1.5 rounded-brand bg-danger/5 p-3.5 text-sm" style={{ '--i': 2 }}>
              {GONE.map((g) => <li key={g} className="flex gap-2"><X size={16} className="mt-0.5 flex-none text-danger" />{g}</li>)}
            </ul>
            <p className="stagger mt-2 text-xs text-muted" style={{ '--i': 2 }}>{KEPT}</p>

            <div key={shake} className={cx('stagger mt-4 space-y-3', shake > 0 && 'animate-shake')} style={{ '--i': 3 }}>
              <label className="block">
                <span className="field-label">Type <b className="select-all font-mono tracking-widest text-danger">{info.word}</b> to confirm</span>
                <span className={cx('flex h-12 items-center rounded-brand border bg-card transition', matches ? 'border-success' : 'border-line focus-within:border-ink')}>
                  <input value={typed} onChange={(e) => { setTyped(e.target.value.toUpperCase()); setError(''); }} autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder={info.word}
                    className="h-full min-w-0 flex-1 bg-transparent px-3.5 font-mono text-base tracking-widest outline-none placeholder:text-muted/40" aria-label={`Type ${info.word} to confirm`} />
                  {matches && <Check size={19} className="pop-in mr-3 flex-none text-success" />}
                </span>
              </label>
              <label className="block">
                <span className="field-label">Your password</span>
                <span className={cx('flex h-12 items-center rounded-brand border bg-card transition', error ? 'border-danger' : 'border-line focus-within:border-ink')}>
                  <input type={show ? 'text' : 'password'} value={password} onChange={(e) => { setPassword(e.target.value); setError(''); }} autoComplete="current-password"
                    className="h-full min-w-0 flex-1 bg-transparent px-3.5 text-base outline-none" aria-label="Your password" />
                  <button type="button" onClick={() => setShow((v) => !v)} className="mr-1 grid h-10 w-10 place-items-center text-muted hover:text-ink" aria-label={show ? 'Hide password' : 'Show password'}>{show ? <EyeOff size={18} /> : <Eye size={18} />}</button>
                </span>
              </label>
              {error && <p className="animate-fade-up text-sm font-semibold text-danger" role="alert">{error}</p>}
            </div>

            <div className="stagger mt-5 grid grid-cols-2 gap-3" style={{ '--i': 4 }}>
              <Button variant="outline" block disabled={busy} onClick={() => setOpen(false)}>Keep account</Button>
              <Button type="submit" block icon={Trash2} loading={busy} disabled={!matches || !password} className="!bg-danger disabled:!opacity-50">Delete forever</Button>
            </div>
          </form>
        )}

        {step === 'done' && (
          <div className="py-4 text-center" role="status">
            <span className="pop-in mx-auto grid h-20 w-20 place-items-center rounded-full bg-success/15 text-success"><CheckCircle2 size={44} /></span>
            <h2 className="stagger mt-4 text-2xl font-extrabold" style={{ '--i': 0 }}>Account deleted</h2>
            <p className="stagger mt-1 text-[15px] text-muted" style={{ '--i': 1 }}>Your partner account has been removed. Signing you out…</p>
          </div>
        )}
      </Popup>
    </>
  );
}
