import { useState } from 'react';
import { KeyRound, ShieldCheck } from 'lucide-react';
import { PageHeader, Button, Input, Alert } from '../../components/ui';
import { api } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';

const EMPTY = { currentPassword: '', newPassword: '', confirm: '' };

/** Admin → My account: the signed-in admin or sub-admin changes their own password. */
export default function MyAccount() {
  const { admin } = useAuth();
  const toast = useToast();
  const [f, setF] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const np = f.newPassword;
  const rules = [
    ['At least 8 characters', np.length >= 8],
    ['A letter', /[A-Za-z]/.test(np)],
    ['A number', /\d/.test(np)],
  ];
  const mismatch = f.confirm && np !== f.confirm;
  const ready = f.currentPassword && rules.every(([, ok]) => ok) && np === f.confirm && np !== f.currentPassword;

  const save = async (e) => {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    try {
      await api.post('/auth/admin/change-password', { currentPassword: f.currentPassword, newPassword: np });
      toast.success('Password updated. Other devices have been signed out.');
      setF(EMPTY);
    } catch (er) { if (!er.silent) toast.error(er); } finally { setBusy(false); }
  };

  return (
    <div>
      <PageHeader title="My account" subtitle={admin ? `${admin.name} · ${admin.email}` : undefined} />
      <form onSubmit={save} className="card card-pad grid max-w-lg gap-4">
        <h2 className="flex items-center gap-2 font-extrabold"><KeyRound size={18} className="text-primary" />Change password</h2>
        <Input label="Current password" type="password" autoComplete="current-password" value={f.currentPassword} onChange={set('currentPassword')} />
        <Input label="New password" type="password" autoComplete="new-password" value={np} onChange={set('newPassword')} />
        {np && (
          <ul className="-mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
            {rules.map(([t, ok]) => <li key={t} className={ok ? 'font-semibold text-success' : 'text-muted'}>{ok ? 'Done' : 'Needed'}: {t}</li>)}
          </ul>
        )}
        <Input label="Confirm new password" type="password" autoComplete="new-password" value={f.confirm} onChange={set('confirm')} error={mismatch ? 'The two passwords don’t match' : undefined} />
        {np && np === f.currentPassword && <p className="-mt-2 text-xs text-danger">The new password must be different from the current one.</p>}
        <Alert tone="info" title="Other devices">
          <span className="inline-flex items-center gap-1.5"><ShieldCheck size={14} />You stay signed in here. Every other device is signed out.</span>
        </Alert>
        <div><Button type="submit" loading={busy} disabled={!ready}>Update password</Button></div>
      </form>
    </div>
  );
}
