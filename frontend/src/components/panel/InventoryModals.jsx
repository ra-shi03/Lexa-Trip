import { useState } from 'react';
import { Layers, Lock, Ban, Copy, CheckCircle2, Calendar, IndianRupee } from 'lucide-react';
import { api } from '../../lib/api';
import { useToast } from '../../context/ToastContext';
import { Button, Modal, Input, Toggle, Checkbox, Badge } from '../ui';
import { addDays, isoDate, money, cx } from '../../lib/format';

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MEAL_SHORT = { EP: 'Room Only', CP: 'Room + Breakfast', MAP: 'Breakfast + Dinner', AP: 'All Meals' };

function RoomPicker({ rooms, selected, onChange }) {
  const all = selected.length === rooms.length;
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between">
        <p className="field-label mb-0">Room categories</p>
        <button
          type="button"
          onClick={() => onChange(all ? [] : rooms.map((r) => r.roomType._id))}
          className="text-xs font-bold text-primary hover:underline"
        >
          {all ? 'Clear all' : 'Select all'}
        </button>
      </div>
      <div className="flex flex-wrap gap-3">
        {rooms.map((r) => (
          <Checkbox
            key={r.roomType._id}
            label={r.roomType.name}
            checked={selected.includes(r.roomType._id)}
            onChange={(v) => onChange(v ? [...selected, r.roomType._id] : selected.filter((x) => x !== r.roomType._id))}
          />
        ))}
      </div>
    </div>
  );
}

function WeekdayPicker({ value, onChange }) {
  return (
    <div>
      <p className="field-label">Only on weekdays (optional — leave empty for all days)</p>
      <div className="flex flex-wrap gap-1.5">
        {DOW.map((d, i) => {
          const active = value.includes(i);
          return (
            <button
              key={d}
              type="button"
              onClick={() => onChange(active ? value.filter((x) => x !== i) : [...value, i])}
              className={cx('chip h-8 px-2.5 text-xs', active && 'active')}
            >
              {d}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Single date + room cell editor (Availability, Blocks, Base rate, Stop Sale & Restrictions) */
export function CellEditModal({ canPrice = true, state, apiBase, propertyId, onClose, onSaved }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState(() => {
    const c = state?.cell || {};
    const rt = state?.roomType || {};
    return {
      from: state?.date || isoDate(new Date()),
      to: state?.date || isoDate(new Date()),
      totalRooms: String(c.total ?? rt.totalRooms ?? 1),
      blocked: String(c.blocked ?? 0),
      price: c.price !== null && c.price !== undefined ? String(c.price) : '',
      extraPersonCharge: c.extraPersonCharge !== null && c.extraPersonCharge !== undefined ? String(c.extraPersonCharge) : '',
      minStay: String(c.minStay ?? 1),
      maxStay: c.maxStay ? String(c.maxStay) : '',
      closed: Boolean(c.closed),
      cta: Boolean(c.cta),
      ctd: Boolean(c.ctd),
    };
  });

  if (!state) return null;
  const booked = state.cell?.booked || 0;
  const previewAvail = form.closed ? 0 : Math.max(0, (Number(form.totalRooms) || 0) - booked - (Number(form.blocked) || 0));

  const save = async () => {
    if (!form.from || !form.to || form.from > form.to) return toast.error('To date must be on or after From date');
    const minL = Math.max(1, Number(form.minStay) || 1);
    const maxL = form.maxStay === '' ? null : Math.max(1, Number(form.maxStay));
    if (maxL !== null && maxL < minL) return toast.error('Max LOS cannot be less than Min LOS');
    setBusy(true);
    try {
      const set = {
        totalRooms: Math.max(0, Number(form.totalRooms) || 0),
        blocked: Math.max(0, Number(form.blocked) || 0),
        ...(canPrice && {
          price: form.price === '' ? null : Math.max(0, Number(form.price)),
          extraPersonCharge: form.extraPersonCharge === '' ? null : Math.max(0, Number(form.extraPersonCharge)),
        }),
        minStay: minL,
        maxStay: maxL,
        closed: Boolean(form.closed),
        cta: Boolean(form.cta),
        ctd: Boolean(form.ctd),
      };
      const r = await api.put(`${apiBase}/properties/${propertyId}/inventory`, {
        roomTypeIds: [state.roomType._id],
        from: form.from,
        to: form.to,
        set,
      });
      toast.success(`${r.message} · ${r.data.updatedNights} night(s)`);
      onSaved();
    } catch (e) { toast.error(e); } finally { setBusy(false); }
  };

  return (
    <Modal
      open={Boolean(state)}
      onClose={onClose}
      title={`${state.roomType.name} · ${state.date}`}
      footer={(
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button loading={busy} onClick={save}>Save changes</Button>
        </>
      )}
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Input label="From date" type="date" value={form.from} onChange={(e) => setForm({ ...form, from: e.target.value })} />
          <Input label="To date (inclusive)" type="date" value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })} />
        </div>

        <div className="grid grid-cols-3 gap-3 rounded-brand-lg bg-surface p-3 text-center text-xs">
          <div><span className="block text-muted">Booked</span><b className="text-base font-extrabold text-ink">{booked}</b></div>
          <div><span className="block text-muted">Blocked</span><b className="text-base font-extrabold text-ink">{Number(form.blocked) || 0}</b></div>
          <div>
            <span className="block text-muted">Sellable</span>
            <b className={cx('text-base font-extrabold', form.closed ? 'text-danger' : previewAvail <= 2 ? 'text-warning' : 'text-success')}>
              {form.closed ? 'Closed' : previewAvail}
            </b>
          </div>
        </div>
        {booked > 0 && Number(form.totalRooms) < booked && (
          <p className="text-xs font-semibold text-warning">
            Note: {booked} room(s) already booked on this date — sellable inventory will be 0.
          </p>
        )}

        <div className="grid grid-cols-2 gap-3">
          <Input label="Total rooms" type="number" min={0} value={form.totalRooms} onChange={(e) => setForm({ ...form, totalRooms: e.target.value })} />
          <Input label="Blocked rooms" type="number" min={0} value={form.blocked} onChange={(e) => setForm({ ...form, blocked: e.target.value })} />
          <Input
            label="Base rate override (₹)"
            disabled={!canPrice}
            type="number"
            min={0}
            placeholder={`Default ${money(state.cell?.effectiveBasePrice ?? state.roomType.basePrice)}`}
            value={form.price}
            onChange={(e) => setForm({ ...form, price: e.target.value })}
            hint="Leave empty to use default/weekend rate"
          />
          <Input
            label="Extra person charge (₹)"
            disabled={!canPrice}
            type="number"
            min={0}
            placeholder={`Default ${money(state.roomType.extraAdultCharge ?? 0)}`}
            value={form.extraPersonCharge}
            onChange={(e) => setForm({ ...form, extraPersonCharge: e.target.value })}
            hint="Leave empty to use room/plan default"
          />
          <div className="col-span-2 grid grid-cols-2 gap-2">
            <Input label="Min LOS" type="number" min={1} value={form.minStay} onChange={(e) => setForm({ ...form, minStay: e.target.value })} />
            <Input label="Max LOS" type="number" min={1} placeholder="None" value={form.maxStay} onChange={(e) => setForm({ ...form, maxStay: e.target.value })} />
          </div>
        </div>
        {state.cell?.source && state.cell.source !== 'system' && (
          <p className="text-[11px] font-semibold text-muted">
            Last updated via: <span className="uppercase text-ink">{state.cell.source}</span>
          </p>
        )}

        <div className="space-y-3 rounded-brand-lg border border-line p-3.5">
          <Toggle label="Stop Sale (close room for selected dates)" checked={form.closed} onChange={(v) => setForm({ ...form, closed: v })} />
          <Toggle label="Closed to Arrival (CTA — block check-ins)" checked={form.cta} onChange={(v) => setForm({ ...form, cta: v })} />
          <Toggle label="Closed to Departure (CTD — block check-outs)" checked={form.ctd} onChange={(v) => setForm({ ...form, ctd: v })} />
        </div>
      </div>
    </Modal>
  );
}

/** Multi-tab Bulk Update modal: Rates & Availability · Meal Plan Rates · Copy / Clone to Next Dates */
export function BulkUpdateModal({ canPrice = true, open, initialTab = 'rates', rooms = [], defaultRoomIds, defaultFrom, apiBase, propertyId, onClose, onSaved }) {
  const toast = useToast();
  const [tab, setTab] = useState(!canPrice && initialTab === 'plans' ? 'rates' : initialTab);
  const [busy, setBusy] = useState(false);

  const [roomTypeIds, setRoomTypeIds] = useState(() => (defaultRoomIds?.length ? defaultRoomIds : rooms.map((r) => r.roomType._id)));
  const [from, setFrom] = useState(defaultFrom || isoDate(new Date()));
  const [to, setTo] = useState(isoDate(addDays(defaultFrom || new Date(), 6)));
  const [daysOfWeek, setDaysOfWeek] = useState([]);

  // Tab 1: Rates & availability
  const [mode, setMode] = useState({ price: false, extraPersonCharge: false, blocked: false, totalRooms: false, closed: false });
  const [setVals, setSetVals] = useState({ price: '', extraPersonCharge: '', blocked: '0', totalRooms: '', closed: false });

  // Tab 2: Meal plan rates
  const allPlans = Array.from(new Map(rooms.flatMap((r) => r.roomType.ratePlans || []).map((p) => [p.code, p])).values());
  const [planCode, setPlanCode] = useState(allPlans[0]?.code || 'EP');
  const [planRate, setPlanRate] = useState('');
  const [clearPlan, setClearPlan] = useState(false);

  // Tab 3: Clone dates
  const [sourceFrom, setSourceFrom] = useState(defaultFrom || isoDate(new Date()));
  const [sourceTo, setSourceTo] = useState(isoDate(addDays(defaultFrom || new Date(), 6)));
  const [targetFrom, setTargetFrom] = useState(isoDate(addDays(defaultFrom || new Date(), 7)));
  const [repeatWeeks, setRepeatWeeks] = useState('1');
  const [include, setInclude] = useState({ rates: canPrice, availability: false, restrictions: true });

  const submit = async () => {
    if (!roomTypeIds.length) return toast.error('Select at least one room category');
    if (tab !== 'clone' && (!from || !to || from > to)) return toast.error('To date must be on or after From date');
    if (tab === 'clone' && (!sourceFrom || !sourceTo || sourceFrom > sourceTo)) return toast.error('Source end date must be on or after start date');
    if (tab === 'clone' && !targetFrom) return toast.error('Select a target start date');
    setBusy(true);
    try {
      if (tab === 'rates') {
        const set = Object.fromEntries(
          Object.entries(setVals)
            .filter(([k]) => mode[k])
            .map(([k, v]) => [k, k === 'closed' ? Boolean(v) : v === '' ? null : Number(v)]),
        );
        if (!Object.keys(set).length) { setBusy(false); return toast.error('Tick at least one field to update'); }
        const r = await api.put(`${apiBase}/properties/${propertyId}/inventory`, { roomTypeIds, from, to, daysOfWeek, set });
        toast.success(`${r.message} · ${r.data.updatedNights} night(s)`);
      } else if (tab === 'plans') {
        if (!clearPlan && (planRate === '' || Number(planRate) < 0)) { setBusy(false); return toast.error('Enter a rate or choose clear overrides'); }
        const picked = allPlans.find((p) => p.code === planCode);
        const isBasePlan = picked && (picked.mealPlan || 'EP') === 'EP' && (picked.priceAdjustment || 0) === 0;
        const payload = clearPlan
          ? { roomTypeIds, from, to, daysOfWeek, planPrices: { [planCode]: null }, ...(isBasePlan ? { set: { price: null } } : {}) }
          : isBasePlan
            ? { roomTypeIds, from, to, daysOfWeek, set: { price: Number(planRate) }, planPrices: { [planCode]: null } }
            : { roomTypeIds, from, to, daysOfWeek, planPrices: { [planCode]: Number(planRate) } };
        const r = await api.put(`${apiBase}/properties/${propertyId}/inventory`, payload);
        toast.success(`Meal plan rate updated · ${r.data.updatedNights} night(s)`);
      } else {
        const r = await api.post(`${apiBase}/properties/${propertyId}/inventory/clone`, {
          roomTypeIds,
          sourceFrom,
          sourceTo,
          targetFrom,
          repeatWeeks: Number(repeatWeeks) || 1,
          include,
        });
        toast.success(`${r.message} · ${r.data.updatedNights} night(s)`);
      }
      onSaved();
    } catch (e) { toast.error(e); } finally { setBusy(false); }
  };

  const tabBtn = (id, label, Icon) => (
    <button
      key={id}
      type="button"
      onClick={() => setTab(id)}
      className={cx(
        'flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition',
        tab === id ? 'bg-card text-primary shadow-xs' : 'text-muted hover:text-ink',
      )}
    >
      <Icon size={14} />
      {label}
    </button>
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Bulk Update"
      size="lg"
      footer={(
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button loading={busy} onClick={submit}>
            {tab === 'clone' ? 'Copy rates & inventory' : 'Apply bulk update'}
          </Button>
        </>
      )}
    >
      <div className="space-y-4">
        <div className="flex gap-1 rounded-xl bg-surface p-1">
          {tabBtn('rates', 'Rates & Availability', Layers)}
          {canPrice && tabBtn('plans', 'Meal Plan Rates', Calendar)}
          {tabBtn('clone', 'Copy / Clone Dates', Copy)}
        </div>

        <RoomPicker rooms={rooms} selected={roomTypeIds} onChange={setRoomTypeIds} />

        {tab !== 'clone' ? (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Input label="From date" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
              <Input label="To date (inclusive)" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            </div>
            <WeekdayPicker value={daysOfWeek} onChange={setDaysOfWeek} />
            <div className="divider" />

            {tab === 'rates' ? (
              <div className="space-y-3">
                <p className="text-xs font-semibold text-muted">Tick the fields you want to update:</p>
                {[
                  ['price', 'Base rate override / night (₹, empty = clear)'],
                  ['extraPersonCharge', 'Extra person charge override / night (₹, empty = clear)'],
                  ['totalRooms', 'Total room inventory'],
                  ['blocked', 'Block rooms (not sellable)'],
                ].filter(([k]) => canPrice || (k !== 'price' && k !== 'extraPersonCharge')).map(([k, label]) => (
                  <div key={k} className="flex items-end gap-3">
                    <Checkbox label="" checked={mode[k]} onChange={(v) => setMode({ ...mode, [k]: v })} className="pb-3" />
                    <div className={cx('flex-1', !mode[k] && 'opacity-50')}>
                      <Input
                        label={label}
                        type="number"
                        min={0}
                        value={setVals[k]}
                        onChange={(e) => {
                          setMode({ ...mode, [k]: true });
                          setSetVals({ ...setVals, [k]: e.target.value });
                        }}
                      />
                    </div>
                  </div>
                ))}
                <div className="flex items-center gap-3 pt-1">
                  <Checkbox label="" checked={mode.closed} onChange={(v) => setMode({ ...mode, closed: v })} />
                  <div className={cx('flex-1', !mode.closed && 'opacity-50')}>
                    <Toggle
                      label="Stop Sale (block bookings for selected dates)"
                      checked={setVals.closed}
                      onChange={(v) => {
                        setMode({ ...mode, closed: true });
                        setSetVals({ ...setVals, closed: v });
                      }}
                    />
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div>
                  <label className="field-label">Select Meal Plan (Rate Type)</label>
                  <select className="input" value={planCode} onChange={(e) => setPlanCode(e.target.value)}>
                    {allPlans.map((p) => (
                      <option key={p.code} value={p.code}>
                        {p.mealPlan} ({MEAL_SHORT[p.mealPlan] || p.name}) · {p.code}
                      </option>
                    ))}
                  </select>
                </div>
                <Toggle
                  label="Clear custom date overrides (revert to base + plan adjustment)"
                  checked={clearPlan}
                  onChange={setClearPlan}
                />
                {!clearPlan && (
                  <Input
                    label="Rate per night (₹)"
                    type="number"
                    min={0}
                    placeholder="e.g. 5500"
                    value={planRate}
                    onChange={(e) => setPlanRate(e.target.value)}
                  />
                )}
              </div>
            )}
          </>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <Input label="Copy from (source start)" type="date" value={sourceFrom} onChange={(e) => setSourceFrom(e.target.value)} />
              <Input label="Copy to (source end)" type="date" value={sourceTo} onChange={(e) => setSourceTo(e.target.value)} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Input label="Paste starting at (target date)" type="date" value={targetFrom} onChange={(e) => setTargetFrom(e.target.value)} />
              <Input label="Repeat cycles forward" type="number" min={1} max={12} value={repeatWeeks} onChange={(e) => setRepeatWeeks(e.target.value)} hint="1 = copy once, 2 = repeat 2x forward" />
            </div>
            <div className="rounded-brand-lg border border-line p-3.5">
              <p className="field-label mb-2">What to copy</p>
              <div className="flex flex-wrap gap-4">
                {canPrice && <Checkbox label="Rates & Meal Plans" checked={include.rates} onChange={(v) => setInclude({ ...include, rates: v })} />}
                <Checkbox label="Availability & Blocks" checked={include.availability} onChange={(v) => setInclude({ ...include, availability: v })} />
                <Checkbox label="Restrictions & Stop Sale" checked={include.restrictions} onChange={(v) => setInclude({ ...include, restrictions: v })} />
              </div>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

/** Restrictions modal: Min LOS · Max LOS · Closed to Arrival (CTA) · Closed to Departure (CTD) */
export function RestrictionsModal({ open, rooms = [], defaultRoomIds, defaultFrom, apiBase, propertyId, onClose, onSaved }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [roomTypeIds, setRoomTypeIds] = useState(() => (defaultRoomIds?.length ? defaultRoomIds : rooms.map((r) => r.roomType._id)));
  const [from, setFrom] = useState(defaultFrom || isoDate(new Date()));
  const [to, setTo] = useState(isoDate(addDays(defaultFrom || new Date(), 6)));
  const [daysOfWeek, setDaysOfWeek] = useState([]);
  const [mode, setMode] = useState({ minStay: true, maxStay: false, cta: false, ctd: false });
  const [vals, setVals] = useState({ minStay: '2', maxStay: '', cta: false, ctd: false });

  const save = async () => {
    if (!roomTypeIds.length) return toast.error('Select at least one room category');
    if (!from || !to || from > to) return toast.error('To date must be on or after From date');
    const set = {};
    if (mode.minStay) set.minStay = Math.max(1, Number(vals.minStay) || 1);
    if (mode.maxStay) set.maxStay = vals.maxStay === '' ? null : Math.max(1, Number(vals.maxStay));
    if (set.minStay && set.maxStay && set.maxStay < set.minStay) return toast.error('Max LOS cannot be less than Min LOS');
    if (mode.cta) set.cta = Boolean(vals.cta);
    if (mode.ctd) set.ctd = Boolean(vals.ctd);
    if (!Object.keys(set).length) return toast.error('Tick at least one restriction to apply');
    setBusy(true);
    try {
      const r = await api.put(`${apiBase}/properties/${propertyId}/inventory`, { roomTypeIds, from, to, daysOfWeek, set });
      toast.success(`Restrictions updated · ${r.data.updatedNights} night(s)`);
      onSaved();
    } catch (e) { toast.error(e); } finally { setBusy(false); }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Stay & Check-in Restrictions"
      size="lg"
      footer={(
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button icon={Lock} loading={busy} onClick={save}>Apply restrictions</Button>
        </>
      )}
    >
      <div className="space-y-4">
        <RoomPicker rooms={rooms} selected={roomTypeIds} onChange={setRoomTypeIds} />
        <div className="grid grid-cols-2 gap-3">
          <Input label="From date" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          <Input label="To date (inclusive)" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
        <WeekdayPicker value={daysOfWeek} onChange={setDaysOfWeek} />
        <div className="divider" />
        <div className="space-y-3">
          <div className="flex items-end gap-3">
            <Checkbox label="" checked={mode.minStay} onChange={(v) => setMode({ ...mode, minStay: v })} className="pb-3" />
            <div className={cx('flex-1', !mode.minStay && 'opacity-50')}>
              <Input label="Minimum Length of Stay (Min LOS · nights)" type="number" min={1} value={vals.minStay} onChange={(e) => { setMode({ ...mode, minStay: true }); setVals({ ...vals, minStay: e.target.value }); }} />
            </div>
          </div>
          <div className="flex items-end gap-3">
            <Checkbox label="" checked={mode.maxStay} onChange={(v) => setMode({ ...mode, maxStay: v })} className="pb-3" />
            <div className={cx('flex-1', !mode.maxStay && 'opacity-50')}>
              <Input label="Maximum Length of Stay (Max LOS · empty = no limit)" type="number" min={1} placeholder="No limit" value={vals.maxStay} onChange={(e) => { setMode({ ...mode, maxStay: true }); setVals({ ...vals, maxStay: e.target.value }); }} />
            </div>
          </div>
          <div className="flex items-center gap-3 pt-1">
            <Checkbox label="" checked={mode.cta} onChange={(v) => setMode({ ...mode, cta: v })} />
            <div className={cx('flex-1', !mode.cta && 'opacity-50')}>
              <Toggle label="Closed to Arrival (CTA — disallow check-in on these dates)" checked={vals.cta} onChange={(v) => { setMode({ ...mode, cta: true }); setVals({ ...vals, cta: v }); }} />
            </div>
          </div>
          <div className="flex items-center gap-3">
            <Checkbox label="" checked={mode.ctd} onChange={(v) => setMode({ ...mode, ctd: v })} />
            <div className={cx('flex-1', !mode.ctd && 'opacity-50')}>
              <Toggle label="Closed to Departure (CTD — disallow check-out on these dates)" checked={vals.ctd} onChange={(v) => { setMode({ ...mode, ctd: true }); setVals({ ...vals, ctd: v }); }} />
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
}

/** Stop Sale modal: Block sales or Re-open anytime · Room category wise or Full property */
export function StopSaleModal({ open, initialAction = 'close', rooms = [], defaultRoomIds, defaultFrom, apiBase, propertyId, onClose, onSaved }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [action, setAction] = useState(initialAction); // close | open
  const [scope, setScope] = useState(() => (defaultRoomIds?.length && defaultRoomIds.length < rooms.length ? 'custom' : 'all')); // all (full property) | custom (room category wise)
  const [roomTypeIds, setRoomTypeIds] = useState(() => (defaultRoomIds?.length ? defaultRoomIds : rooms.map((r) => r.roomType._id)));
  const [from, setFrom] = useState(defaultFrom || isoDate(new Date()));
  const [to, setTo] = useState(isoDate(addDays(defaultFrom || new Date(), 2)));
  const [daysOfWeek, setDaysOfWeek] = useState([]);

  const save = async () => {
    const ids = scope === 'all' ? rooms.map((r) => r.roomType._id) : roomTypeIds;
    if (!ids.length) return toast.error('Select at least one room category');
    if (!from || !to || from > to) return toast.error('To date must be on or after From date');
    setBusy(true);
    try {
      const closed = action === 'close';
      const r = await api.put(`${apiBase}/properties/${propertyId}/inventory`, {
        roomTypeIds: ids,
        from,
        to,
        daysOfWeek,
        set: { closed },
      });
      toast.success(`${closed ? 'Stop sale activated' : 'Sales re-opened'} · ${r.data.updatedNights} night(s)`);
      onSaved();
    } catch (e) { toast.error(e); } finally { setBusy(false); }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Stop Sale Control"
      footer={(
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button
            variant={action === 'close' ? 'danger' : 'primary'}
            icon={action === 'close' ? Ban : CheckCircle2}
            loading={busy}
            onClick={save}
          >
            {action === 'close' ? 'Activate Stop Sale' : 'Re-open Sales'}
          </Button>
        </>
      )}
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2 rounded-xl bg-surface p-1">
          <button
            type="button"
            onClick={() => setAction('close')}
            className={cx('rounded-lg py-2 text-xs font-extrabold transition', action === 'close' ? 'bg-danger text-white shadow-xs' : 'text-muted')}
          >
            Block Sales (Stop Sale)
          </button>
          <button
            type="button"
            onClick={() => setAction('open')}
            className={cx('rounded-lg py-2 text-xs font-extrabold transition', action === 'open' ? 'bg-success text-white shadow-xs' : 'text-muted')}
          >
            Re-open Sales
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setScope('all')}
            className={cx('rounded-brand border px-3 py-2 text-left text-xs font-bold transition', scope === 'all' ? 'border-primary bg-primary-soft text-primary' : 'border-line bg-card')}
          >
            Full Property Stop Sale
            <span className="mt-0.5 block font-normal text-muted">All {rooms.length} room categories</span>
          </button>
          <button
            type="button"
            onClick={() => setScope('custom')}
            className={cx('rounded-brand border px-3 py-2 text-left text-xs font-bold transition', scope === 'custom' ? 'border-primary bg-primary-soft text-primary' : 'border-line bg-card')}
          >
            Room Category Wise
            <span className="mt-0.5 block font-normal text-muted">Pick specific rooms</span>
          </button>
        </div>

        {scope === 'custom' && <RoomPicker rooms={rooms} selected={roomTypeIds} onChange={setRoomTypeIds} />}

        <div className="grid grid-cols-2 gap-3">
          <Input label="From date" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          <Input label="To date (inclusive)" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
        <WeekdayPicker value={daysOfWeek} onChange={setDaysOfWeek} />
      </div>
    </Modal>
  );
}

/**
 * Image 4: Edit Plan Modal (`Edit Plan – EP (Room Only)`):
 * - Plan Status toggle (`Start (Active)` / `Stopped`)
 * - Extra Person Charge (₹)
 */
export function EditPlanModal({ canPrice = true, state, apiBase, propertyId, onClose, onSaved }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const plan = state?.plan;
  const rt = state?.roomType;

  const [isActive, setIsActive] = useState(() => (plan ? plan.isActive !== false : true));
  const initialCharge = plan ? String(plan.extraPersonCharge ?? rt?.extraAdultCharge ?? 0) : '';
  const [extraPersonCharge, setExtraPersonCharge] = useState(initialCharge);

  if (!state || !plan || !rt) return null;

  const planLabel = `${plan.mealPlan || 'EP'} (${MEAL_SHORT[plan.mealPlan] || plan.name})`;

  const save = async () => {
    const trimmed = String(extraPersonCharge).trim();
    if (trimmed !== '' && (!Number.isFinite(Number(trimmed)) || Number(trimmed) < 0)) {
      return toast.error('Extra person charge must be ₹0 or more');
    }
    setBusy(true);
    try {
      await api.patch(`${apiBase}/properties/${propertyId}/rooms/${rt._id}/rate-plans/${encodeURIComponent(plan.code)}`, {
        isActive: Boolean(isActive),
        // only when edited: starting / stopping a plan must not give it a charge of its own
        ...(canPrice && trimmed !== initialCharge && { extraPersonCharge: trimmed === '' ? null : Number(trimmed) }),
      });
      toast.success(`${plan.mealPlan} plan updated for ${rt.name}`);
      onSaved();
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={Boolean(state)}
      onClose={onClose}
      title={`Edit Plan – ${planLabel}`}
      size="md"
      footer={(
        <>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button loading={busy} onClick={save}>Save Changes</Button>
        </>
      )}
    >
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface px-3.5 py-2.5 text-xs">
          <div>
            <span className="font-extrabold text-ink">{rt.name}</span>
            <span className="mx-1.5 text-muted">·</span>
            <span className="font-semibold text-muted">{plan.name}</span>
          </div>
          <Badge tone="neutral">{plan.code}</Badge>
        </div>

        <div className="grid gap-5 sm:grid-cols-2 sm:items-start">
          <div>
            <label className="field-label">Plan Status</label>
            <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-card px-3.5 py-3">
              <button
                type="button"
                role="switch"
                aria-checked={isActive}
                onClick={() => setIsActive((v) => !v)}
                className={cx(
                  'relative inline-flex h-7 w-12 flex-none cursor-pointer items-center rounded-full transition-colors',
                  isActive ? 'bg-success' : 'bg-muted/35',
                )}
              >
                <span
                  className={cx(
                    'inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform',
                    isActive ? 'translate-x-6' : 'translate-x-1',
                  )}
                />
              </button>
              <span
                className={cx(
                  'flex-1 rounded-lg px-2.5 py-1 text-center text-xs font-extrabold',
                  isActive ? 'bg-success/15 text-success' : 'bg-danger/10 text-danger',
                )}
              >
                {isActive ? 'Start (Active)' : 'Stopped'}
              </span>
            </div>
            <p className="mt-1.5 text-[11px] text-muted">
              {isActive ? 'Guests can book this meal plan.' : 'Hidden from guest search & checkout.'}
            </p>
          </div>

          <div>
            <label className="field-label">Extra Person Charge</label>
            <div className="relative">
              <IndianRupee size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
              <input
                type="number"
                min={0}
                value={extraPersonCharge}
                disabled={!canPrice}
                onChange={(e) => setExtraPersonCharge(e.target.value)}
                placeholder={String(rt.extraAdultCharge ?? 0)}
                className="input h-12 !pl-9 text-base font-extrabold tabular-nums"
              />
            </div>
            <p className="mt-1.5 text-[11px] text-muted">
              {canPrice ? 'Per extra adult per night, for this plan only' : 'Price changes are turned off for your account'} (room default: {money(rt.extraAdultCharge ?? 0)}).
            </p>
          </div>
        </div>
      </div>
    </Modal>
  );
}
