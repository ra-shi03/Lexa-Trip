import { useEffect, useState } from 'react';
import { RefreshCw, PlugZap, Save, BedDouble, Bus, Plane } from 'lucide-react';
import { PageHeader, Button, Input, Select, Toggle, Alert, Badge, ConfirmDialog, ErrorState } from '../../../components/ui';
import { useApi } from '../../../hooks/useApi';
import { api } from '../../../lib/api';
import { useSettings } from '../../../context/SettingsContext';
import { useToast } from '../../../context/ToastContext';
import { dateTime, money } from '../../../lib/format';
import { PanelLoading } from '../../../components/panel/PanelLoading'; // spinner on desktop, skeleton in the admin app

const SERVICES = [
  { key: 'hotel', title: 'Hotels from the API', unit: 'per room per night', icon: BedDouble },
  { key: 'bus', title: 'Buses', unit: 'per seat', icon: Bus },
  { key: 'flight', title: 'Flights', unit: 'per passenger', icon: Plane },
];
const sample = (rule) => {
  const value = Number(rule.value) || 0;
  return value ? Math.round(1000 + (rule.type === 'flat' ? value : value * 10)) : 1000;
};

/** Admin → Finance → API & markup (master only). */
export function ApiMarkupSettings() {
  const toast = useToast();
  const { reload: reloadPublic } = useSettings();
  const status = useApi(() => api.get('/admin/hotel-api'), []);
  const settings = useApi(() => api.get('/admin/settings'), []);
  const [markup, setMarkup] = useState(null);
  const [saved, setSaved] = useState(null);
  const [turnOn, setTurnOn] = useState(false);
  const [busy, setBusy] = useState('');

  useEffect(() => {
    if (settings.data && !markup) { setMarkup(settings.data.markup); setSaved(settings.data.markup); }
  }, [settings.data, markup]);

  const error = status.error || settings.error;
  if (error && !markup) return <ErrorState error={error} onRetry={() => { status.reload(); settings.reload(); }} />;
  if (!status.data || !markup) return <PanelLoading kind="form" />;
  const hotel = status.data;
  const dirty = JSON.stringify(markup) !== JSON.stringify(saved);

  const run = async (name, work) => {
    setBusy(name);
    try { await work(); } catch (e) { toast.error(e); } finally { setBusy(''); setTurnOn(false); }
  };
  const save = () => run('save', async () => {
    const { data } = await api.put('/admin/settings/markup', markup);
    setMarkup(data.markup);
    setSaved(data.markup);
    toast.success('Markup saved — new searches use it');
  });
  const setEnabled = (apiHotels) => run('toggle', async () => {
    await api.put('/admin/settings/features', { apiHotels });
    await status.reload();
    reloadPublic();
    toast.success(apiHotels ? 'API hotels are now shown to guests' : 'API hotels are hidden');
  });
  const test = () => run('test', async () => {
    const { message } = await api.post('/admin/hotel-api/test');
    toast.success(message);
  });
  const sync = () => run('sync', async () => {
    const { message } = await api.post('/admin/hotel-api/sync');
    await status.reload();
    toast.success(message);
  });

  return (
    <div>
      <PageHeader title="API & markup" subtitle="Hotels, buses and flights bought from a supplier API, and what you add on top" />

      <section className="card card-pad mb-4 space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="min-w-0 flex-1 font-extrabold">Hotel API</h2>
          {hotel.provider ? <Badge tone={hotel.sandbox ? 'warning' : 'success'}>{hotel.provider === 'flyshop' ? `FlyShop${hotel.sandbox ? ' test server' : ''}` : hotel.sandbox ? 'Sandbox (sample data)' : hotel.provider}</Badge> : <Badge tone="neutral">Not set up</Badge>}
        </div>
        {!hotel.provider && <Alert tone="warning">Choose a hotel API under Developer → Env management.</Alert>}
        {hotel.sandbox && <Alert tone="warning">{hotel.provider === 'flyshop' ? 'This is FlyShop’s test server. Bookings made now are not real, so do not show these hotels to real guests.' : 'These are made-up hotels for testing. Do not show them to real guests.'}</Alert>}
        <Toggle
          label="Show API hotels to guests"
          description="Vendor hotels are not affected. While on, a new destination gets its API hotels by itself within a few minutes."
          checked={hotel.enabled}
          disabled={!hotel.provider || busy === 'toggle'}
          onChange={(on) => (on ? setTurnOn(true) : setEnabled(false))}
        />
        <div className="flex flex-wrap items-center gap-3 border-t border-line pt-3">
          <p className="min-w-0 flex-1 text-sm text-muted">
            {hotel.hotels ? `${hotel.hotels} API hotels, ${hotel.visible} shown. Last update ${dateTime(hotel.updatedAt)}.` : 'No API hotels yet. Fetch them for your active destinations.'}
          </p>
          <Button icon={PlugZap} variant="outline" loading={busy === 'test'} disabled={!hotel.provider} onClick={test}>Test connection</Button>
          <Button icon={RefreshCw} variant="outline" loading={busy === 'sync'} disabled={!hotel.provider} onClick={sync}>Fetch hotels</Button>
        </div>
      </section>

      <section className="card card-pad space-y-4">
        <div>
          <h2 className="font-extrabold">Markup</h2>
          <p className="text-sm text-muted">Added to the supplier’s price. Guests see only the final price. On API hotels, buses and flights this is your only earning (no commission). Vendor hotels have no markup; they earn commission.</p>
        </div>
        {SERVICES.map(({ key, title, unit, icon: Icon }) => {
          const rule = markup[key];
          const set = (patch) => setMarkup({ ...markup, [key]: { ...rule, ...patch } });
          return (
            <div key={key} className="grid items-end gap-3 border-t border-line pt-3 md:grid-cols-[1fr_260px_150px]">
              <div className="flex items-center gap-3">
                <span className="grid h-11 w-11 flex-none place-items-center rounded-xl bg-secondary text-white"><Icon size={20} /></span>
                <div>
                  <p className="font-bold">{title}</p>
                  <p className="text-xs text-muted">{`Supplier price ${money(1000)} → guest pays ${money(sample(rule))} ${unit}, before tax`}</p>
                </div>
              </div>
              <Select label="Type" value={rule.type} onChange={(e) => set({ type: e.target.value })} options={[{ value: 'percent', label: 'Percent (%)' }, { value: 'flat', label: `Flat ₹ ${unit}` }]} />
              <Input label={rule.type === 'flat' ? 'Amount (₹)' : 'Percent'} type="number" min={0} value={rule.value} onChange={(e) => set({ value: e.target.value === '' ? '' : Number(e.target.value) })} />
            </div>
          );
        })}
        <p className="text-sm text-muted">A coupon used on these bookings comes out of your markup, so keep coupons smaller than it.</p>
        <Button icon={Save} loading={busy === 'save'} disabled={!dirty} onClick={save}>Save markup</Button>
      </section>

      <ConfirmDialog open={turnOn} onClose={() => setTurnOn(false)} onConfirm={() => setEnabled(true)} loading={busy === 'toggle'} tone="primary" title="Show API hotels to guests?" confirmLabel="Show them"
        message={hotel.sandbox ? 'These are test hotels, not real bookings. Anyone using this database will see them and could book them.' : 'API hotels will appear in search beside vendor hotels.'} />
    </div>
  );
}
