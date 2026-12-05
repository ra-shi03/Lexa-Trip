import { useState } from 'react';
import { BellRing } from 'lucide-react';
import { Checkbox, Toggle } from '../ui';
import { api } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';

/**
 * The guest's agreement to reminders and offers. Never ticked for them; booking messages do not depend on it.
 * `compact` = one box for both channels (checkout), otherwise one switch each (profile).
 */
export function ReminderConsent({ compact = false, source = 'preferences', className = '' }) {
  const { user, update } = useAuth();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (!user) return null;
  const has = { whatsapp: Boolean(user.consent?.whatsapp?.granted), email: Boolean(user.consent?.email?.granted) };

  const save = async (choice) => {
    setBusy(true);
    try {
      const { data } = await api.put('/me/consent', { ...choice, source });
      update('user', data);
    } catch (e) { if (!e.silent) toast.error(e); } finally { setBusy(false); }
  };

  if (compact) {
    return <Checkbox className={className} label="Send me reminders and offers on WhatsApp and email" checked={has.whatsapp || has.email} onChange={(on) => !busy && save({ whatsapp: on, email: on })} />;
  }
  return (
    <section className={`card card-pad space-y-4 ${className}`}>
      <h2 className="flex items-center gap-2 font-extrabold"><BellRing size={18} className="text-primary" />Reminders and offers</h2>
      <Toggle label="On WhatsApp" checked={has.whatsapp} disabled={busy} onChange={(whatsapp) => save({ whatsapp })} />
      <Toggle label="By email" checked={has.email} disabled={busy} onChange={(email) => save({ email })} />
      <p className="text-xs text-muted">For example, a reminder about a stay you looked at. Messages about your bookings are always sent.</p>
    </section>
  );
}
