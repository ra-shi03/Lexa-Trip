import { useState } from 'react';
import { Save } from 'lucide-react';
import { PageHeader, Button, Input, Select, Toggle, Alert, ErrorState } from '../../../components/ui';
import { useApi } from '../../../hooks/useApi';
import { api } from '../../../lib/api';
import { useToast } from '../../../context/ToastContext';
import { PanelLoading } from '../../../components/panel/PanelLoading'; // spinner on desktop, skeleton in the admin app

/** Admin → Settings → Cancellation charges (master only): tick the conditions that apply to a guest's late cancellation. */
export function CancellationChargeSettings() {
  const toast = useToast();
  const { data, error, reload } = useApi(() => api.get('/admin/cancellation-charges'), []);
  const [rules, setRules] = useState(null);
  const [busy, setBusy] = useState(false);

  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return <PanelLoading kind="form" />;
  const r = rules || data;
  const set = (patch) => setRules({ ...r, ...patch });
  const setTier = (key, patch) => set({ tiers: r.tiers.map((t) => (t.key === key ? { ...t, ...patch } : t)) });
  const save = async () => {
    setBusy(true);
    try {
      const res = await api.put('/admin/cancellation-charges', r);
      setRules(res.data); reload();
      toast.success('Saved. Guests see the new charges when they cancel.');
    } catch (e) { if (!e.silent) toast.error(e); } finally { setBusy(false); }
  };
  const off = !r.enabled;

  return (
    <div className="space-y-5">
      <PageHeader title="Cancellation charges" subtitle="What a guest pays when they cancel a stay close to check-in" actions={<Button icon={Save} loading={busy} disabled={!rules} onClick={save}>Save</Button>} />
      <Alert tone="info" title="Which bookings">Applies to stays listed by your vendors. Stays from a supplier (API), buses and flights follow their provider's own charges, which are shown to the guest before they cancel.</Alert>

      <section className="card card-pad space-y-3">
        <Toggle label="Use these cancellation charges" description={off ? 'Off: each property keeps its own cancellation policy' : 'On: replaces each property’s own policy for vendor stays'} checked={r.enabled} onChange={(v) => set({ enabled: v })} />
      </section>

      <section className={`card card-pad space-y-4 ${off ? 'opacity-60' : ''}`}>
        <div>
          <h2 className="text-lg font-extrabold">Conditions</h2>
          <p className="text-sm text-muted">Tick the conditions that apply. You can tick several. The hours count back from the property's check-in time. If two ticked windows overlap, the higher charge is used. A cancellation that matches none is free.</p>
        </div>
        <div className="divide-y divide-line">
          {r.tiers.map((t) => (
            <div key={t.key} className="flex flex-wrap items-center gap-4 py-3">
              <label className="flex min-w-[260px] flex-1 cursor-pointer items-center gap-3">
                <input type="checkbox" className="h-5 w-5 flex-none" checked={t.enabled} disabled={off} onChange={(e) => setTier(t.key, { enabled: e.target.checked })} />
                <span className="font-semibold">{t.label}</span>
              </label>
              {t.key !== 'late' && (
                <div className="flex items-center gap-2 text-sm">
                  <Input aria-label="From hours" type="number" min="0" className="w-20" value={t.fromHours ?? ''} disabled={off || !t.enabled} onChange={(e) => setTier(t.key, { fromHours: e.target.value })} />
                  <span className="text-muted">to</span>
                  <Input aria-label="To hours" type="number" min="1" className="w-20" value={t.toHours ?? ''} disabled={off || !t.enabled} onChange={(e) => setTier(t.key, { toHours: e.target.value })} />
                  <span className="text-muted">hours before</span>
                </div>
              )}
              <div className="flex items-center gap-2 text-sm">
                <Input aria-label="Charge percent" type="number" min="0" max="100" className="w-24" value={t.percent} disabled={off || !t.enabled} onChange={(e) => setTier(t.key, { percent: e.target.value })} />
                <span className="font-semibold">% charge</span>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className={`card card-pad grid gap-4 sm:grid-cols-2 ${off ? 'opacity-60' : ''}`}>
        <h2 className="text-lg font-extrabold sm:col-span-2">Options</h2>
        <Select label="The percentage is taken from" value={r.basis} disabled={off} onChange={(e) => set({ basis: e.target.value })} options={[{ value: 'total', label: 'The total the guest paid' }, { value: 'first_night', label: 'The first night’s room charge' }]} />
        <div className="space-y-2">
          <Toggle label="Free cancellation soon after booking" checked={r.graceMinutes.enabled} disabled={off} onChange={(v) => set({ graceMinutes: { ...r.graceMinutes, enabled: v } })} />
          <Input label="Minutes after booking" type="number" min="1" value={r.graceMinutes.minutes} disabled={off || !r.graceMinutes.enabled} onChange={(e) => set({ graceMinutes: { ...r.graceMinutes, minutes: e.target.value } })} />
        </div>
      </section>

      <p className="text-sm text-muted">The guest sees the charge and the refund before confirming, and the same numbers are used when the booking is cancelled. Every guest cancellation reaches the admin bell, and the booking appears under Refunds if the money could not go back at once.</p>
    </div>
  );
}
