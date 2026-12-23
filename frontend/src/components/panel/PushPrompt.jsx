import { useState } from 'react';
import { BellRing, X } from 'lucide-react';
import { Button } from '../ui';
import { pushSupported, pushEnabled, enablePush } from '../../lib/push';
import { useToast } from '../../context/ToastContext';
import { useSettings } from '../../context/SettingsContext';

const COPY = {
  user: ['Get booking updates on this device', 'Confirmations, refunds and trip reminders, even when the app is closed.'],
  vendor: ['Get new bookings the moment they happen', 'New bookings, guest arrivals, payouts and approvals, even when this tab is closed.'],
  admin: ['Get important alerts on this device', 'New vendors and properties, support requests, refunds and wallet warnings, even when this tab is closed.'],
};
const SNOOZE_DAYS = 7;
const snoozeKey = (role) => `lt_push_snooze_${role}`;
const snoozed = (role) => { const t = Number(localStorage.getItem(snoozeKey(role))); return t && Date.now() - t < SNOOZE_DAYS * 86400000; };

/**
 * One-time invitation to turn on browser notifications, shown after sign-in for guests, vendors and admins.
 * Browsers only allow the permission question after a click, so this is a banner with a button, not an automatic popup.
 * Hidden when push is not set up, already on, blocked, or "Later" was chosen in the last week.
 */
export function PushPrompt({ role, className = '' }) {
  const toast = useToast();
  useSettings(); // re-check once the server's push settings arrive
  const [hidden, setHidden] = useState(false);
  const [busy, setBusy] = useState(false);
  if (hidden || !pushSupported() || Notification.permission !== 'default' || pushEnabled(role) || snoozed(role)) return null;
  const [title, text] = COPY[role] || COPY.user;
  const later = () => { localStorage.setItem(snoozeKey(role), String(Date.now())); setHidden(true); };
  const turnOn = async () => {
    setBusy(true);
    try { await enablePush(role); setHidden(true); toast.success('Notifications are on'); } catch (e) { if (!e.silent) toast.error(e); later(); } finally { setBusy(false); }
  };
  return (
    <div className={`animate-fade-up flex items-start gap-3 rounded-2xl border border-line bg-card p-3.5 shadow-card ${className}`} role="region" aria-label="Notifications">
      <span className="grid h-10 w-10 flex-none place-items-center rounded-xl bg-primary-soft text-primary"><BellRing size={19} /></span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-bold leading-snug">{title}</p>
        <p className="mt-0.5 text-xs text-muted">{text}</p>
        <div className="mt-2.5 flex gap-2">
          <Button size="sm" loading={busy} onClick={turnOn}>Turn on</Button>
          <Button size="sm" variant="ghost" onClick={later}>Not now</Button>
        </div>
      </div>
      <button type="button" onClick={later} aria-label="Dismiss" className="-mr-1 -mt-1 grid h-8 w-8 flex-none place-items-center rounded-full text-muted hover:bg-surface"><X size={16} /></button>
    </div>
  );
}
