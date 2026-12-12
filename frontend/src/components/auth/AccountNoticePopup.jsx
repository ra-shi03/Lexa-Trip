import { LogIn, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui';
import { Popup } from '@/components/ui/Popup';

const COPY = {
  signup: { // tried to log in, no account yet
    Icon: UserPlus, tone: 'bg-primary-soft text-primary',
    title: 'Welcome! You’re new here',
    text: (phone) => `We couldn’t find an account for +91 ${phone}. Creating one takes less than a minute.`,
    action: 'Create my account',
  },
  login: { // tried to sign up, already has an account
    Icon: LogIn, tone: 'bg-success/10 text-success',
    title: 'You already have an account',
    text: (phone) => `+91 ${phone} is already registered. We’ll send you a code to log in.`,
    action: 'Send me a login code',
  },
};

/** Friendly replacement for the red error when a number is on the wrong side of Log in / Sign up. `kind` = where to go. */
export default function AccountNoticePopup({ kind, phone, busy, onGo, onClose }) {
  const c = COPY[kind || 'signup'];
  return (
    <Popup open={Boolean(kind)} onClose={onClose} label={c.title} dismissible={!busy}>
      <div className="pt-2 text-center">
        <span className={`pop-in mx-auto grid h-20 w-20 place-items-center rounded-full ${c.tone}`}><c.Icon size={38} /></span>
        <h2 className="stagger mt-4 text-2xl font-extrabold" style={{ '--i': 0 }}>{c.title}</h2>
        <p className="stagger mt-1 text-[15px] text-muted" style={{ '--i': 1 }}>{c.text(phone)}</p>
        <div className="stagger mt-5 space-y-2.5" style={{ '--i': 2 }}>
          <Button block className="h-12 rounded-full text-base" loading={busy} onClick={onGo}>{c.action}</Button>
          <button type="button" onClick={onClose} disabled={busy} className="h-10 w-full text-sm font-bold text-primary">Use a different number</button>
        </div>
      </div>
    </Popup>
  );
}
