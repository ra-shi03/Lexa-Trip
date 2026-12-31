import { useEffect, useRef, useState } from 'react';
import { Info, Loader2, Check } from 'lucide-react';
import { PageHeader, Toggle, ErrorState, Alert, ConfirmDialog } from '../../components/ui';
import { useApi } from '../../hooks/useApi';
import { api } from '../../lib/api';
import { useSettings } from '../../context/SettingsContext';
import { useToast } from '../../context/ToastContext';
import { cx } from '../../lib/format';
import { PanelLoading } from '../../components/panel/PanelLoading'; // spinner on desktop, skeleton in the admin app

// [feature key, title, what it does]. Each is enforced by the server (middlewares/features.js and friends).
const GROUPS = [
  ['System', [
    ['maintenanceMode', 'Maintenance mode', 'Takes the app and website offline and stops new bookings and payments'],
    ['customerRegistration', 'Customer registration', 'Allow new customers to sign up'],
    ['vendorRegistration', 'Vendor registration', 'Allow new property partners to join'],
    ['propertyListing', 'New property listings', 'Allow vendors to add new properties'],
    ['requestToBook', 'Request to book', 'Every stay booking waits for the vendor to accept it'],
  ]],
  ['Payments', [
    ['onlinePayment', 'Online payment', 'Pay now by UPI, card or net banking. Buses and flights are always online'],
    ['cashPayment', 'Pay at property (COD)', 'Guests book a stay now and pay the property on arrival'],
  ]],
  ['Services', [
    ['hotels', 'Hotels & stays', 'Search and booking of stays'],
    ['vendorHotels', 'Vendor hotels', 'Show stays listed by vendors. Off hides them from guests; nothing is deleted and existing bookings continue'],
    ['buses', 'Bus booking', 'Needs the bus provider’s API for real tickets'],
    ['flights', 'Flight booking', 'Needs the flight provider’s API for real tickets'],
  ]],
  ['Lexa AI', [
    ['aiAssistant', 'AI chat assistant', 'Chat help in the app and website'],
    ['aiSmartSearch', 'Smart search', 'Search by typing a sentence (website only)'],
    ['aiTripPlanner', 'Trip planner', 'AI-made itineraries'],
    ['aiReviewSummary', 'Review summaries', 'Short AI summary on property pages'],
  ]],
  ['Guest experience', [
    ['coupons', 'Coupons & offers', 'Coupon codes and the Offers page'],
    ['reviews', 'Ratings & reviews', 'Guests can read and write reviews'],
    ['wishlist', 'Saved stays', 'Guests can save properties'],
    ['savedTravellers', 'Saved travellers', 'Reuse traveller details at checkout'],
    ['supportTickets', 'Support requests', 'Guests can raise a request in their account'],
    ['priceInsights', 'Price insights', 'Price hints on search results'],
    ['mapView', 'Map on property page', 'Show where the property is'],
  ]],
];

// [booking key, title, what it does, unit, min, max]
const LIMITS = [
  ['maxCashAmount', 'Max pay-at-property amount', 'Larger stays must be paid online (0 for no limit)', '₹', 0, 1000000],
  ['holdMinutes', 'Payment hold', 'How long a room or seat is held while the guest pays', 'minutes', 5, 60],
  ['maxRoomsPerBooking', 'Max rooms per booking', 'Largest number of rooms in one booking', 'rooms', 1, 20],
  ['maxNights', 'Max nights per stay', 'Longest stay that can be booked', 'nights', 1, 90],
  ['convenienceFee', 'Convenience fee', 'Added to every booking (0 for none)', '₹', 0, 10000],
];

/** A number that saves itself shortly after typing stops */
function Limit({ title, text, unit, min, max, value, onSave }) {
  const [draft, setDraft] = useState(String(value));
  const [state, setState] = useState(''); // saving | saved | message
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  const change = (next) => {
    setDraft(next);
    clearTimeout(timer.current);
    const number = Number(next);
    if (next === '' || !Number.isInteger(number) || number < min || number > max) { setState(`Enter ${min} to ${max}`); return; }
    if (number === value) { setState(''); return; }
    setState('');
    timer.current = setTimeout(async () => {
      setState('saving');
      setState((await onSave(number)) ? 'saved' : 'Not saved — try again');
    }, 900);
  };

  return (
    <div className="flex items-start justify-between gap-4 rounded-brand border border-line p-4">
      <div className="min-w-0">
        <p className="font-bold">{title}</p>
        <p className="text-sm text-muted">{text}</p>
        <p className={cx('mt-1 flex h-4 items-center gap-1 text-xs font-semibold', state === 'saved' ? 'text-success' : 'text-danger')} aria-live="polite">
          {state === 'saving' ? <><Loader2 size={12} className="spin text-muted" /><span className="text-muted">Saving…</span></> : state === 'saved' ? <><Check size={12} />Saved</> : state}
        </p>
      </div>
      <label className="flex flex-none items-center gap-2 text-sm text-muted">
        <input type="number" inputMode="numeric" min={min} max={max} value={draft} onChange={(e) => change(e.target.value)} aria-label={`${title} (${unit})`} className="input h-11 w-24 text-right" />
        <span className="w-12">{unit}</span>
      </label>
    </div>
  );
}

/** Admin → Team & system → Toggle management (master only). Everything here saves on its own. */
export function ToggleManagement() {
  const { data, loading, error, reload, setData } = useApi(() => api.get('/admin/settings'), []);
  const { reload: reloadPublic } = useSettings();
  const toast = useToast();
  const [pending, setPending] = useState('');
  const [confirm, setConfirm] = useState(false);

  if (loading && !data) return <PanelLoading kind="list" />;
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  const features = data.features || {};
  const booking = data.booking || {};
  const on = (key) => features[key] === true || (features[key] === undefined && !['maintenanceMode', 'requestToBook', 'cashPayment'].includes(key));

  const save = async (section, key, value) => {
    try {
      const { data: next } = await api.put(`/admin/settings/${section}`, { [key]: value });
      setData((current) => ({ ...current, [section]: next[section] }));
      reloadPublic();
      return true;
    } catch (e) { toast.error(e); return false; }
  };
  const flip = async (key, value, title) => {
    setPending(key);
    if (await save('features', key, value)) toast.success(`${title} ${value ? 'turned on' : 'turned off'}`);
    setPending('');
    setConfirm(false);
  };

  return (
    <div className="max-w-5xl">
      <PageHeader title="Toggle management" subtitle="Turn parts of the app, website and panels on or off. No release needed." />
      <p className="mb-5 flex items-start gap-2.5 rounded-brand border border-warning/30 bg-warning/10 px-4 py-3 text-sm">
        <Info size={17} className="mt-0.5 flex-none text-warning" />Switches save as soon as you tap them, and numbers save after you stop typing. Changes reach everyone right away.
      </p>
      {on('maintenanceMode') && <Alert tone="danger" title="Maintenance mode is on" className="mb-5">Guests can’t use the app or website right now.</Alert>}

      <div className="space-y-6">
        {GROUPS.map(([group, items]) => (
          <section key={group} className="card card-pad">
            <h2 className="mb-3 font-extrabold">{group}</h2>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-3">
              {items.map(([key, title, text]) => (
                <div key={key} className={cx('rounded-brand border border-line p-4 transition', key === 'maintenanceMode' && on(key) && 'border-danger/50 bg-danger/5', pending === key && 'opacity-60')}>
                  <Toggle label={title} description={text} checked={on(key)} disabled={Boolean(pending)}
                    onChange={(value) => (key === 'maintenanceMode' && value ? setConfirm(true) : flip(key, value, title))} />
                </div>
              ))}
            </div>
          </section>
        ))}

        <section className="card card-pad">
          <h2 className="mb-3 font-extrabold">Booking limits</h2>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(340px,1fr))] gap-3">
            {LIMITS.map(([key, title, text, unit, min, max]) => (
              <Limit key={key} title={title} text={text} unit={unit} min={min} max={max} value={booking[key] ?? min} onSave={(value) => save('booking', key, value)} />
            ))}
          </div>
        </section>
      </div>

      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} loading={pending === 'maintenanceMode'} confirmLabel="Turn on" title="Turn on maintenance mode?"
        message="The app and website go offline for all guests, and no new bookings or payments are accepted until you turn it off." onConfirm={() => flip('maintenanceMode', true, 'Maintenance mode')} />
    </div>
  );
}
