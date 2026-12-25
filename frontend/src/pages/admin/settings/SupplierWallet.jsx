import { useState } from 'react';
import { Save, RefreshCw, Phone, Landmark } from 'lucide-react';
import { PageHeader, Button, Input, Alert, Badge, ErrorState } from '../../../components/ui';
import { useApi } from '../../../hooks/useApi';
import { api } from '../../../lib/api';
import { useToast } from '../../../context/ToastContext';
import { money, dateTime } from '../../../lib/format';
import { PanelLoading } from '../../../components/panel/PanelLoading'; // spinner on desktop, skeleton in the admin app

/** Admin → Developer → Supplier wallet (master only): the prepaid FlyShop balance, the warning level, and paid bookings waiting for a top-up. */
export function SupplierWalletPage() {
  const toast = useToast();
  const { data, error, reload, setData } = useApi(() => api.get('/admin/supplier-wallet'), []);
  const [level, setLevel] = useState('');
  const [busy, setBusy] = useState('');

  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return <PanelLoading kind="form" />;

  const run = async (name, fn) => {
    setBusy(name);
    try { await fn(); } catch (e) { if (!e.silent) toast.error(e); } finally { setBusy(''); }
  };
  const save = () => run('save', async () => {
    const res = await api.put('/admin/supplier-wallet', { lowBalance: Number(level) });
    setData(res.data); setLevel(''); toast.success('Saved');
  });
  const refresh = () => run('refresh', async () => setData((await api.get('/admin/supplier-wallet?fresh=1')).data));
  const retry = (id) => run(id || 'all', async () => {
    const res = await api.post('/admin/supplier-wallet/retry', id ? { id } : {});
    setData(res.data);
    toast.success(res.message || 'Done');
  });

  const anyLow = data.wallets.some((w) => w.low);
  return (
    <div className="space-y-5">
      <PageHeader title="Supplier wallet" subtitle="The prepaid FlyShop balance that pays for hotels, buses and flights" actions={<Button variant="outline" icon={RefreshCw} loading={busy === 'refresh'} onClick={refresh}>Check now</Button>} />
      {anyLow && <Alert tone="danger" title="Wallet is low">Recharge it on the FlyShop portal. Guests who pay while it is empty wait for a ticket until it is topped up.</Alert>}
      {data.waiting > 0 && <Alert tone="warning" title={`${data.waiting} paid booking(s) waiting for the supplier`}>Guests have paid and were told we are confirming. After you recharge they are confirmed automatically within 5 minutes, or press "Try again". Nothing is refunded automatically.</Alert>}

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {data.wallets.map((w) => (
          <section key={w.id} className="card card-pad space-y-1">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-extrabold">{w.label}</h2>
              <Badge tone={w.error ? 'neutral' : w.test ? 'info' : w.low ? 'danger' : 'success'}>{w.error ? 'Cannot read' : w.test ? 'Test server' : w.low ? 'Low' : 'OK'}</Badge>
            </div>
            <p className="text-3xl font-extrabold">{w.error ? '—' : money(w.balance)}</p>
            <p className="text-xs text-muted">{w.error ? w.error : w.test ? 'FlyShop test money: no alerts.' : `Checked ${dateTime(w.checkedAt)}`}</p>
          </section>
        ))}
        {!data.wallets.length && <Alert tone="info">FlyShop is not switched on for hotels, buses or flights, so there is no wallet to show.</Alert>}
      </div>

      <section className="card card-pad space-y-4">
        <h2 className="text-lg font-extrabold">Low balance warning</h2>
        <p className="text-sm text-muted">The team gets a bell, WhatsApp and email message when a wallet falls under this amount (repeated every few hours until it is recharged).</p>
        <div className="flex flex-wrap items-end gap-3">
          <Input label="Warn below (₹)" type="number" min="0" value={level || data.lowBalance} onChange={(e) => setLevel(e.target.value)} />
          <Button icon={Save} loading={busy === 'save'} disabled={!level || Number(level) === data.lowBalance} onClick={save}>Save</Button>
        </div>
      </section>

      <section className="card card-pad space-y-3">
        <h2 className="flex items-center gap-2 text-lg font-extrabold"><Landmark size={18} /> How to recharge</h2>
        <ol className="list-decimal space-y-1 pl-5 text-sm">
          <li>Transfer the money to FlyShop's bank account (details are in their email).</li>
          <li>Raise a top-up request on the FlyShop partner portal ({data.portal.where}).</li>
          <li className="flex items-center gap-1">Call FlyShop on <Phone size={13} /> <b>{data.portal.phone}</b> to confirm. The balance updates in 5 to 10 minutes.</li>
          <li>Come back here and press "Check now", then "Try again" for waiting bookings.</li>
        </ol>
      </section>

      <section className="card card-pad space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-extrabold">Paid bookings waiting</h2>
          {data.bookings.length > 0 && <Button icon={RefreshCw} loading={busy === 'all'} onClick={() => retry()}>Try all again</Button>}
        </div>
        {!data.bookings.length ? <p className="text-sm text-muted">None. Every paid booking has been confirmed.</p> : (
          <div className="divide-y divide-line">
            {data.bookings.map((b) => (
              <div key={b.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                <div className="min-w-0">
                  <p className="font-bold">{b.code} · {b.what}</p>
                  <p className="text-xs text-muted">{b.guest} · {money(b.total)} · waiting since {dateTime(b.since)} · tried {b.attempts} time(s){b.error ? ` · ${b.error}` : ''}</p>
                </div>
                <Button size="sm" variant="outline" loading={busy === b.id} onClick={() => retry(b.id)}>Try again</Button>
              </div>
            ))}
          </div>
        )}
        <p className="text-xs text-muted">To refund a guest instead, cancel the booking from Bookings: a waiting booking is refunded in full.</p>
      </section>
    </div>
  );
}
