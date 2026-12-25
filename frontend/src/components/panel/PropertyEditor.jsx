import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Save, Send, Plus, Trash2, Pencil, ArrowLeft, Plug, RefreshCw, CheckCircle2, Circle, CalendarDays, IndianRupee, AlertTriangle } from 'lucide-react';
import { ChangeList } from './ChangeList';
import { ImageUploader } from './ImageUploader';
import { PROPERTY_PHOTO_HINT, ROOM_PHOTO_HINT } from '../../lib/imageSizes';
import { RequestBox, OptionPicker } from './VendorRequests';
import { PolicyPoints, policyPoints } from '../stay/PolicyPoints';
import { Button, Input, Textarea, Select, Tabs, TagInput, Toggle, Checkbox, Modal, StatusBadge, DataTable, Badge, Alert, ConfirmDialog } from '../ui';
import { PanelLoading } from './PanelLoading';
import { api } from '../../lib/api';
import { useApi } from '../../hooks/useApi';
import { useToast } from '../../context/ToastContext';
import { htmlToText, textToHtml } from '../../lib/plainText';
import { money, dateLabel, dateTime, titleCase } from '../../lib/format';

const EMPTY = {
  name: '', category: '', shortDescription: '', description: '', _descText: '',
  address: { line1: '', area: '', landmark: '', pincode: '', city: '', state: '' }, geo: { lat: '', lng: '' },
  images: [], amenities: [], checkInTime: '14:00', checkOutTime: '11:00', houseRules: [], childPolicy: '', petPolicy: '',
  cancellationPolicy: { type: 'free', freeCancellationHours: 48, penaltyPercent: 0, text: '' }, contact: { phone: '', email: '' }, tags: [],
};

/**
 * Full property management (vendor + admin). `apiBase` = '/vendor' | '/admin'.
 * Tabs: Details · Location · Photos · Amenities · Policies · Rooms & rates · Pricing rules · Channel manager
 */
export function PropertyEditor({ apiBase, id, listPath, admin }) {
  const isNew = !id || id === 'new';
  const navigate = useNavigate();
  const [sp, setSp] = useSearchParams();
  const toast = useToast();
  const [tab, setTab] = useState(() => sp.get('tab') || 'details');
  useEffect(() => {
    const t = sp.get('tab');
    if (t) setTab(t);
  }, [sp]);
  const switchTab = (next) => {
    setTab(next);
    if (!isNew) {
      const p2 = new URLSearchParams(sp);
      p2.set('tab', next);
      setSp(p2, { replace: true });
    }
  };
  const [p, setP] = useState(isNew ? EMPTY : null);
  const [busy, setBusy] = useState(false);
  const [countryPick, setCountryPick] = useState('');
  const [version, setVersion] = useState(0); // remounts the rooms table after changes are applied or discarded
  const { data: cats } = useApi(() => api.get('/public/categories'), []);
  // approved options (tags, house rules, amenities) + the vendor's own pending / rejected requests
  const { data: options, reload: reloadOptions } = useApi(() => api.get(`${apiBase}/options`), [apiBase, tab]);
  const { data: requests, reload: reloadRequests } = useApi(() => api.get('/vendor/requests'), [tab], { enabled: !admin });
  const amenities = (options?.amenities || []).filter((a) => a.scope !== 'room');
  const roomFeatures = (options?.amenities || []).filter((a) => a.scope !== 'property');
  const sent = () => { reloadRequests(); reloadOptions(); };
  const { data: countries } = useApi(() => api.get('/public/countries'), []);
  const { data: states } = useApi(() => api.get('/public/states'), []);
  const { data: cities } = useApi(() => api.get('/public/cities', p?.address?.state ? { state: p.address.state } : {}), [p?.address?.state]);
  const { data: vendors } = useApi(() => api.get('/admin/vendors', { limit: 200, status: 'approved' }), [], { enabled: Boolean(admin && isNew) });

  const load = async () => {
    const { data } = await api.get(`${apiBase}/properties/${id}`);
    setP({ ...EMPTY, ...data, _descText: htmlToText(data.description), address: { ...EMPTY.address, ...data.address }, geo: data.geo || { lat: '', lng: '' }, cancellationPolicy: { ...EMPTY.cancellationPolicy, ...data.cancellationPolicy }, contact: { ...EMPTY.contact, ...data.contact } });
  };
  useEffect(() => { if (!isNew) load().catch((e) => toast.error(e)); /* eslint-disable-next-line */ }, [id]);
  // the submit checklist needs to know about rooms added in the Rooms tab
  const refreshRooms = () => api.get(`${apiBase}/properties/${id}`).then(({ data }) => setP((s) => ({ ...s, rooms: data.rooms, change: data.change }))).catch(() => {});
  if (!p) return <PanelLoading kind="form" />;

  // read-only for the owner while the admin is deciding (the server refuses edits too)
  const locked = !admin && !isNew && (p.status === 'pending' || p.change?.status === 'pending');
  // the property stores its state; the country follows from it (picked first to narrow the state list)
  const stateId = p.address.state?._id || p.address.state;
  const country = countryPick || states?.find((s) => s._id === stateId)?.country || 'India';
  const set = (k, v) => setP((s) => ({ ...s, [k]: v }));
  const setIn = (k, sub, v) => setP((s) => ({ ...s, [k]: { ...s[k], [sub]: v } }));

  const save = async () => {
    if (admin && isNew && !p.vendor) { setTab('details'); return toast.error('Select a vendor owner'); }
    if (!p.name || !p.category) { setTab('details'); return toast.error('Enter property name and property type'); }
    if (!p.address.state || !p.address.city) { setTab('location'); return toast.error('Select state and city on the Location & contact tab'); }
    setBusy(true);
    try {
      const body = { ...p, geo: p.geo?.lat ? { lat: Number(p.geo.lat), lng: Number(p.geo.lng) } : undefined, amenities: p.amenities.map((a) => a._id || a) };
      delete body.rooms;
      body.description = textToHtml(p._descText);
      delete body._descText;
      if (isNew) {
        const { data } = await api.post(`${apiBase}/properties`, body);
        toast.success(admin ? 'Property created — now add rooms' : 'Saved as draft — add photos and a room, then submit it for approval');
        navigate(`${listPath}/${data._id}`, { replace: true });
      } else {
        const { message } = await api.put(`${apiBase}/properties/${id}`, body);
        toast.success(message || 'Saved');
        load();
      }
    } catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  const submit = async () => { try { await api.post(`${apiBase}/properties/${id}/submit`); toast.success('Submitted for approval'); load(); } catch (e) { toast.error(e); } };

  const discard = async () => { try { await api.del(`${apiBase}/properties/${id}/changes`); toast.success('Changes discarded'); await load(); setVersion((v) => v + 1); } catch (e) { toast.error(e); } };
  const decide = async (action, note) => { try { const { message } = await api.post(`${apiBase}/properties/${id}/changes`, { action, note }); toast.success(message); await load(); setVersion((v) => v + 1); } catch (e) { toast.error(e); } };

  const tabs = [
    { value: 'details', label: 'Details' }, { value: 'location', label: 'Location & contact' }, { value: 'photos', label: `Photos (${p.images.length})` },
    { value: 'amenities', label: 'Amenities' }, { value: 'policies', label: 'Policies' },
    ...(!isNew ? [{ value: 'rooms', label: 'Rooms & rate plans' }, { value: 'pricing', label: 'Pricing rules' }, { value: 'channel', label: 'Channel manager' }] : []),
  ];

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <button onClick={() => navigate(listPath)} className="mb-1 flex items-center gap-1 text-sm font-semibold text-muted hover:text-ink"><ArrowLeft size={15} />Properties</button>
          <h1 className="flex flex-wrap items-center gap-3 text-2xl font-extrabold">{isNew ? 'Add property' : p.name}{!isNew && <StatusBadge status={p.status} />}</h1>
          {p.statusNote && <p className="mt-1 text-sm text-danger">{p.statusNote}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {!isNew && <Button variant="outline" icon={CalendarDays} to={`${apiBase}/inventory?property=${id}`}>Rate &amp; availability</Button>}
          {!locked && !['rooms', 'pricing', 'channel'].includes(tab) && <Button icon={Save} loading={busy} onClick={save}>{isNew ? 'Create property' : 'Save changes'}</Button>}
        </div>
      </div>
      {!isNew && <ApprovalNotice property={p} admin={admin} onSubmit={submit} />}
      {!isNew && <ChangesNotice property={p} admin={admin} onSubmit={submit} onDiscard={discard} onDecide={decide} />}
      <Tabs tabs={tabs} value={tab} onChange={switchTab} className="mb-6" />

      <fieldset disabled={locked} className="min-w-0">
      {tab === 'details' && (
        <div className="space-y-5">
          <section className="card card-pad grid gap-4 md:grid-cols-2">
            <div className="md:col-span-2"><h2 className="text-lg font-extrabold">Basic information</h2><p className="text-sm text-muted">What guests see first on the search results and at the top of your stay page.</p></div>
            {admin && isNew && <Select label="Vendor (owner)" required placeholder="Select vendor" value={p.vendor || ''} onChange={(e) => set('vendor', e.target.value)} options={(vendors || []).map((v) => ({ value: v._id, label: `${v.businessName} (${v.email})` }))} className="md:col-span-2" />}
            <Input label="Property name" required value={p.name} onChange={(e) => set('name', e.target.value)} placeholder="e.g. Pink City Courtyard Hotel" className="md:col-span-2" />
            <Select label="Property type" required placeholder="Select type" value={p.category?._id || p.category} onChange={(e) => set('category', e.target.value)} options={(cats || []).filter((c) => c.kind !== 'deals').map((c) => ({ value: c._id, label: c.name }))} hint="Hotel, villa, resort, homestay…" />
          </section>

          <section className="card card-pad space-y-4">
            <div><h2 className="text-lg font-extrabold">Describe your property</h2><p className="text-sm text-muted">Write naturally, like you’re telling a guest about your stay. No formatting needed.</p></div>
            <Textarea label="Short summary" rows={2} maxLength={300} value={p.shortDescription} onChange={(e) => set('shortDescription', e.target.value)} placeholder="One or two lines that make guests want to click — e.g. “Central hotel near MI Road, ideal for sightseeing and business trips.”" hint={`${p.shortDescription?.length || 0}/300 · shown on search results`} />
            <Textarea label="About this property" rows={8} value={p._descText} onChange={(e) => set('_descText', e.target.value)} placeholder={'Tell guests what makes your place special — the location, the rooms, food, nearby attractions, who it suits best.\n\nPress Enter twice to start a new paragraph. Start lines with “•” to make a list.'} hint={`${p._descText?.length || 0} characters · press Enter twice for a new paragraph`} />
          </section>

          <section className="card card-pad">
            {admin
              ? <TagInput label="Search tags" value={p.tags || []} onChange={(v) => set('tags', v)} placeholder="Type and press Enter" suggestions={options?.tags || []} />
              : (
                <div >
                  <div className="space-y-3">
                    <OptionPicker label="Search tags" hint="Words guests might search for. Tap to select, then save." value={p.tags || []} options={options?.tags || []} onChange={(v) => set('tags', v)} />
                    <RequestBox kind="tag" propertyId={isNew ? undefined : id} requests={requests || []} onSent={sent} placeholder="e.g. Sea view" />
                  </div>
                </div>
              )}
          </section>
        </div>
      )}

      {tab === 'location' && (
        <div className="card card-pad grid gap-4 md:grid-cols-2">
          <Select label="Country" required value={country} onChange={(e) => { setCountryPick(e.target.value); setP((s) => ({ ...s, address: { ...s.address, state: '', city: '' } })); }} options={(countries || []).map((c) => ({ value: c.name, label: c.name }))} className="md:col-span-2" />
          <Select label="State" required placeholder="Select state" value={p.address.state?._id || p.address.state} onChange={(e) => setP((s) => ({ ...s, address: { ...s.address, state: e.target.value, city: '' } }))} options={(states || []).filter((s) => s.country === country).map((s) => ({ value: s._id, label: s.name }))} />
          <Select label="City" required placeholder="Select city" disabled={!stateId} value={p.address.city?._id || p.address.city} onChange={(e) => setIn('address', 'city', e.target.value)} options={(cities || []).map((c) => ({ value: c._id, label: c.name }))} />
          <Input label="Address line" value={p.address.line1} onChange={(e) => setIn('address', 'line1', e.target.value)} className="md:col-span-2" />
          <Input label="Area / locality" value={p.address.area} onChange={(e) => setIn('address', 'area', e.target.value)} />
          <Input label="Landmark" value={p.address.landmark} onChange={(e) => setIn('address', 'landmark', e.target.value)} />
          <Input label={country === 'India' ? 'Pincode' : 'Postal code'} value={p.address.pincode} onChange={(e) => setIn('address', 'pincode', e.target.value)} />
          <Input label="Reception phone" value={p.contact.phone} onChange={(e) => setIn('contact', 'phone', e.target.value)} />
          <Input label="Reservations email" value={p.contact.email} onChange={(e) => setIn('contact', 'email', e.target.value)} />
        </div>
      )}

      {tab === 'photos' && <div className="card card-pad"><p className="mb-4 text-sm text-muted">First photo is the cover. Drag to reorder. Add descriptive alt text for accessibility &amp; SEO.</p><ImageUploader hint={PROPERTY_PHOTO_HINT} value={p.images} onChange={(v) => set('images', v)} uploadUrl={`${apiBase}/uploads/images`} /></div>}

      {tab === 'amenities' && (
        <div className="card card-pad">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {amenities.map((a) => {
              const ids = p.amenities.map((x) => x._id || x);
              return <Checkbox key={a._id} label={a.name} checked={ids.includes(a._id)} onChange={(on) => set('amenities', on ? [...ids, a._id] : ids.filter((x) => x !== a._id))} />;
            })}
          </div>
          {!admin && <div className="mt-5"><RequestBox kind="amenity" propertyId={isNew ? undefined : id} requests={requests || []} onSent={sent} placeholder="e.g. EV charging" /></div>}
        </div>
      )}

      {tab === 'policies' && (
        <div className="card card-pad grid gap-4 md:grid-cols-2">
          <Input label="Check-in time" type="time" value={p.checkInTime} onChange={(e) => set('checkInTime', e.target.value)} />
          <Input label="Check-out time" type="time" value={p.checkOutTime} onChange={(e) => set('checkOutTime', e.target.value)} />
          <Select label="Cancellation policy" value={p.cancellationPolicy.type} onChange={(e) => setIn('cancellationPolicy', 'type', e.target.value)} options={[{ value: 'free', label: 'Free cancellation, then first night charged' }, { value: 'partial', label: 'Free cancellation, then % penalty' }, { value: 'non_refundable', label: 'Non-refundable' }]} />
          <Input label="Free cancellation until (hours before check-in)" type="number" min={0} value={p.cancellationPolicy.freeCancellationHours} onChange={(e) => setIn('cancellationPolicy', 'freeCancellationHours', Number(e.target.value))} />
          {p.cancellationPolicy.type === 'partial' && <Input label="Penalty % after free window" type="number" min={0} max={100} value={p.cancellationPolicy.penaltyPercent} onChange={(e) => setIn('cancellationPolicy', 'penaltyPercent', Number(e.target.value))} />}
          <PolicyField className="md:col-span-2" label="Cancellation & stay rules shown to guests" value={p.cancellationPolicy.text} onChange={(v) => setIn('cancellationPolicy', 'text', v)}
            placeholder={'Valid ID: Guests must carry a government photo ID.\nEarly check-in: Subject to availability.\nCancellation: Free up to 48 hours before check-in.'} />
          {admin
            ? <TagInput label="House rules" className="md:col-span-2" value={p.houseRules || []} onChange={(v) => set('houseRules', v)} placeholder="Type and press Enter" suggestions={options?.houseRules || []} />
            : (
              <div className="md:col-span-2" >
                <div className="space-y-3">
                  <OptionPicker label="House rules" hint="Shown to guests before they book. Tap to select, then save." value={p.houseRules || []} options={options?.houseRules || []} onChange={(v) => set('houseRules', v)} />
                  <RequestBox kind="house_rule" propertyId={isNew ? undefined : id} requests={requests || []} onSent={sent} placeholder="e.g. No parties" />
                </div>
              </div>
            )}
          <PolicyField label="Child policy" value={p.childPolicy} onChange={(v) => set('childPolicy', v)} placeholder={'Children under 5 stay free.\nExtra bed for kids: ₹500 per night.'} />
          <PolicyField label="Pet policy" value={p.petPolicy} onChange={(v) => set('petPolicy', v)} placeholder={'Pets allowed on request.\nPet fee: ₹800 per stay.'} />
        </div>
      )}

      </fieldset>
      {tab === 'rooms' && <RoomsManager key={version} locked={locked} onChanged={refreshRooms} apiBase={apiBase} propertyId={id} amenities={roomFeatures}
        requestBox={admin ? null : <RequestBox kind="room_feature" propertyId={id} requests={requests || []} onSent={sent} placeholder="e.g. Bathtub" />} />}
      {tab === 'pricing' && <PricingRules apiBase={apiBase} propertyId={id} />}
      {tab === 'channel' && <ChannelManager apiBase={apiBase} propertyId={id} />}
    </div>
  );
}

const ROOM_EMPTY = { name: '', description: '', bedType: '', sizeSqft: '', view: '', baseOccupancy: 2, maxAdults: 2, maxChildren: 1, maxOccupancy: 3, totalRooms: 1, basePrice: '', weekendPrice: '', extraAdultCharge: 0, extraChildCharge: 0, images: [], ratePlans: [{ name: 'Room only · Free cancellation', code: 'EP-FLEX', mealPlan: 'EP', refundable: true, priceAdjustment: 0, isActive: true }], isActive: true };

function RoomsManager({ locked, onChanged, apiBase, propertyId, amenities = [], requestBox }) {
  const { data, reload } = useApi(() => api.get(`${apiBase}/properties/${propertyId}/rooms`), [propertyId]);
  const [edit, setEdit] = useState(null);
  const [del, setDel] = useState(null);
  const toast = useToast();
  const save = async () => {
    if (!edit.name?.trim()) return toast.error('Enter room name');
    const base = Number(edit.basePrice);
    if (edit.basePrice === '' || !(base > 0)) return toast.error('Weekday price / night must be greater than ₹0');
    const hasWeekend = edit.weekendPrice !== '' && edit.weekendPrice !== null && edit.weekendPrice !== undefined;
    const weekend = hasWeekend ? Number(edit.weekendPrice) : base;
    if (hasWeekend && !(weekend > 0)) return toast.error('Weekend price (Sat/Sun) cannot be ₹0 — enter a positive price or leave blank');
    if (edit.isActive !== false && !(Number(edit.totalRooms) >= 1)) return toast.error('Total rooms (inventory) must be at least 1 for an active room');
    if (Number(edit.maxAdults) < Number(edit.baseOccupancy)) return toast.error('Max adults cannot be less than Adults included in price');
    if (Number(edit.maxOccupancy) < Number(edit.maxAdults)) return toast.error('Max occupancy must be at least equal to Max adults');
    const badPlan = (edit.ratePlans || []).find((rp) => !rp.name?.trim() || !rp.code?.trim());
    if (badPlan) return toast.error('Each rate plan needs a plan name and code');
    const zeroPlan = (edit.ratePlans || []).find((rp) => base + Number(rp.priceAdjustment || 0) <= 0 || weekend + Number(rp.priceAdjustment || 0) <= 0);
    if (zeroPlan) return toast.error(`Rate plan “${zeroPlan.name || zeroPlan.code}” makes the nightly price ₹0 or less`);
    try {
      const body = { ...edit, basePrice: base, weekendPrice: hasWeekend ? weekend : null, amenities: (edit.amenities || []).map((a) => a._id || a) };
      const res = edit._id ? await api.put(`${apiBase}/properties/${propertyId}/rooms/${edit._id}`, body) : await api.post(`${apiBase}/properties/${propertyId}/rooms`, body);
      toast.success(res.message || 'Room saved'); setEdit(null); reload(); onChanged?.();
    } catch (e) { toast.error(e); }
  };
  const setR = (k, v) => setEdit((s) => ({ ...s, [k]: v }));
  const setPlan = (i, k, v) => setEdit((s) => ({ ...s, ratePlans: s.ratePlans.map((r, j) => (j === i ? { ...r, [k]: v } : r)) }));
  const addPlan = () => {
    const used = new Set((edit.ratePlans || []).map((r) => r.mealPlan));
    const defaults = [
      ['CP', 'CP-FLEX', 'Breakfast included', 500],
      ['MAP', 'MAP-FLEX', 'Breakfast + Dinner', 1200],
      ['AP', 'AP-FLEX', 'All meals included', 1800],
    ];
    const pick = defaults.find(([m]) => !used.has(m)) || ['EP', `PLAN-${(edit.ratePlans?.length || 0) + 1}`, 'Custom plan', 0];
    setR('ratePlans', [...(edit.ratePlans || []), { name: pick[2], code: pick[1], mealPlan: pick[0], refundable: true, priceAdjustment: pick[3], isActive: true }]);
  };
  return (
    <div>
      {!locked && <div className="mb-4 flex justify-end"><Button icon={Plus} onClick={() => setEdit({ ...ROOM_EMPTY })}>Add room type</Button></div>}
      <DataTable
        rows={data}
        columns={[
          { key: 'name', label: 'Room', render: (r) => <div><p className="font-semibold">{r.name}</p><p className="text-xs text-muted">{r.bedType} · max {r.maxOccupancy} guests</p>{r.pending && <Badge tone="warning">{{ create: 'New — not approved yet', update: 'Edited — not approved yet', delete: 'Will be removed' }[r.pending]}</Badge>}</div> },
          { key: 'totalRooms', label: 'Inventory' },
          { key: 'basePrice', label: 'Weekday', render: (r) => money(r.basePrice) },
          { key: 'weekendPrice', label: 'Weekend', render: (r) => money(r.weekendPrice || r.basePrice) },
          { key: 'ratePlans', label: 'Rate plans', render: (r) => <div className="flex flex-wrap gap-1">{r.ratePlans?.map((x) => <Badge key={x.code}>{x.code}</Badge>)}</div> },
          { key: 'isActive', label: 'Status', render: (r) => <StatusBadge status={r.isActive ? 'active' : 'closed'} /> },
          { key: 'a', label: '', align: 'right', render: (r) => !locked && r.pending !== 'delete' && <div className="flex justify-end gap-1"><Button size="xs" variant="ghost" icon={Pencil} onClick={() => setEdit({ ...ROOM_EMPTY, ...r, amenities: (r.amenities || []).map((a) => a._id || a) })} /><Button size="xs" variant="ghost" icon={Trash2} className="text-danger" onClick={() => setDel(r)} /></div> },
        ]}
      />
      <Modal open={Boolean(edit)} onClose={() => setEdit(null)} title={edit?._id ? 'Edit room type' : 'Add room type'} size="lg" footer={<Button onClick={save}>Save room</Button>}>
        {edit && (() => {
          const baseNum = Number(edit.basePrice) || 0;
          const hasWeekend = edit.weekendPrice !== '' && edit.weekendPrice !== null && edit.weekendPrice !== undefined;
          const weekendNum = hasWeekend ? Number(edit.weekendPrice) : baseNum;
          const baseInvalid = edit.basePrice === '' || !(baseNum > 0);
          const weekendInvalid = hasWeekend && !(Number(edit.weekendPrice) > 0);
          return (
            <div className="space-y-5">
              {/* Section 1: Basic Room Details */}
              <div className="grid gap-4 sm:grid-cols-3">
                <Input label="Room name" required className="sm:col-span-2" value={edit.name} onChange={(e) => setR('name', e.target.value)} placeholder="e.g. Deluxe Room, Superior Room" />
                <Input label="Total rooms (inventory)" type="number" min={edit.isActive !== false ? 1 : 0} value={edit.totalRooms} onChange={(e) => setR('totalRooms', Math.max(0, Number(e.target.value)))} />
                <Input label="Bed type" value={edit.bedType} onChange={(e) => setR('bedType', e.target.value)} placeholder="e.g. King Bed" />
                <Input label="Size (sq ft)" type="number" min={0} value={edit.sizeSqft || ''} onChange={(e) => setR('sizeSqft', e.target.value ? Number(e.target.value) : '')} />
                <Input label="View" value={edit.view || ''} onChange={(e) => setR('view', e.target.value)} placeholder="e.g. Pool, City, Garden" />
                <Textarea label="Description" rows={2} className="sm:col-span-3" value={edit.description} onChange={(e) => setR('description', e.target.value)} />
              </div>

              {/* Section 2: Nightly Pricing & Occupancy */}
              <div className="rounded-xl border border-black/10 bg-cream/40 p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <p className="flex items-center gap-1.5 font-bold text-navy"><IndianRupee size={16} className="text-primary" /> Nightly pricing &amp; extra guests</p>
                  <span className="text-xs font-medium text-muted">Room prices must be greater than ₹0</span>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Input
                    label="Weekday price / night (Mon–Fri)"
                    required
                    type="number"
                    min={1}
                    value={edit.basePrice ?? ''}
                    error={edit.basePrice === 0 ? 'Cannot be ₹0' : undefined}
                    hint="Base rate for 1 room per night (must be > ₹0)"
                    onChange={(e) => setR('basePrice', e.target.value === '' ? '' : Number(e.target.value))}
                  />
                  <Input
                    label="Weekend price (Sat/Sun)"
                    type="number"
                    min={1}
                    placeholder={baseNum > 0 ? `Same as weekday (₹${baseNum.toLocaleString('en-IN')})` : 'Optional'}
                    value={edit.weekendPrice ?? ''}
                    error={weekendInvalid ? 'Cannot be ₹0 (leave empty to use weekday price)' : undefined}
                    hint="Saturday & Sunday nights; leave empty to use weekday price"
                    onChange={(e) => setR('weekendPrice', e.target.value !== '' ? Number(e.target.value) : null)}
                  />
                </div>
                {(baseInvalid || weekendInvalid) && (
                  <p className="mt-2 flex items-center gap-1.5 text-xs font-semibold text-danger">
                    <AlertTriangle size={14} /> Nightly room price cannot be ₹0.
                  </p>
                )}

                <div className="mt-4 grid gap-4 border-t border-black/10 pt-4 sm:grid-cols-3">
                  <Input label="Adults included in price" type="number" min={1} value={edit.baseOccupancy} onChange={(e) => setR('baseOccupancy', Math.max(1, Number(e.target.value)))} />
                  <Input label="Max adults / room" type="number" min={1} value={edit.maxAdults} onChange={(e) => setR('maxAdults', Math.max(1, Number(e.target.value)))} />
                  <Input label="Max children / room" type="number" min={0} value={edit.maxChildren} onChange={(e) => setR('maxChildren', Math.max(0, Number(e.target.value)))} />
                  <Input label="Max total guests / room" type="number" min={1} value={edit.maxOccupancy} onChange={(e) => setR('maxOccupancy', Math.max(1, Number(e.target.value)))} />
                  <Input label="Extra adult / night" type="number" min={0} value={edit.extraAdultCharge} onChange={(e) => setR('extraAdultCharge', Math.max(0, Number(e.target.value)))} hint="Charged above included adults" />
                  <Input label="Extra child / night" type="number" min={0} value={edit.extraChildCharge} onChange={(e) => setR('extraChildCharge', Math.max(0, Number(e.target.value)))} hint="0 = children stay free" />
                </div>
                <p className="mt-2.5 text-xs text-muted">
                  Summary: Base price covers up to <b>{edit.baseOccupancy || 2}</b> adult(s). Max <b>{edit.maxOccupancy || 3}</b> guests/room ({edit.maxAdults || 2} adults, {edit.maxChildren || 0} children).
                </p>
              </div>

              {/* Section 3: Rate plans with live guest price preview & accidental double-price guard */}
              <div>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-bold">Rate plans (meal add-on · refundability)</p>
                    <p className="text-xs text-muted">Enter <b>only the extra meal add-on per night</b> on top of the room price (<b>₹0 for Room only</b>, e.g. +₹500 for Breakfast). Do not enter the full room price here.</p>
                  </div>
                  <Button size="xs" variant="soft" icon={Plus} onClick={addPlan}>Add plan</Button>
                </div>
                <div className="space-y-2.5">
                  {edit.ratePlans.map((r, i) => {
                    const adj = Number(r.priceAdjustment || 0);
                    const effWeekday = baseNum + adj;
                    const effWeekend = weekendNum + adj;
                    const looksLikeFullPrice = baseNum > 0 && adj >= baseNum;
                    const epWithExtra = r.mealPlan === 'EP' && adj > 0;
                    const zeroEffective = baseNum > 0 && (effWeekday <= 0 || effWeekend <= 0);
                    return (
                      <div key={i} className="rounded-brand border border-line bg-card p-3">
                        <div className="grid items-end gap-2 sm:grid-cols-[1.5fr_0.9fr_1fr_1.1fr_auto_auto]">
                          <Input size="sm" label="Plan name" value={r.name} onChange={(e) => setPlan(i, 'name', e.target.value)} />
                          <Input size="sm" label="Code" value={r.code} onChange={(e) => setPlan(i, 'code', e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''))} />
                          <Select size="sm" label="Meals" value={r.mealPlan} onChange={(e) => setPlan(i, 'mealPlan', e.target.value)} options={[{ value: 'EP', label: 'Room only' }, { value: 'CP', label: 'Breakfast' }, { value: 'MAP', label: 'Half board' }, { value: 'AP', label: 'Full board' }]} />
                          <Input size="sm" label="Meal add-on / night" type="number" value={r.priceAdjustment ?? 0} onChange={(e) => setPlan(i, 'priceAdjustment', e.target.value === '' ? 0 : Number(e.target.value))} />
                          <Checkbox label="Refundable" checked={r.refundable} onChange={(v) => setPlan(i, 'refundable', v)} className="pb-2" />
                          <Button size="xs" variant="ghost" icon={Trash2} className="mb-1 text-danger" onClick={() => setR('ratePlans', edit.ratePlans.filter((_, j) => j !== i))} />
                        </div>
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-line/60 pt-2 text-xs">
                          <span className={zeroEffective ? 'font-bold text-danger' : 'text-muted'}>
                            Guest pays (before tax): <b className={zeroEffective ? 'text-danger' : 'text-ink'}>{money(effWeekday)}/night</b>
                            {hasWeekend && weekendNum !== baseNum && <> · Sat/Sun: <b className="text-ink">{money(effWeekend)}/night</b></>}
                            {r.extraPersonCharge !== null && r.extraPersonCharge !== undefined && <> · Extra person: <b className="text-ink">{money(r.extraPersonCharge)}</b></>}
                            {r.isActive === false && <Badge tone="danger" className="ml-2">Stopped</Badge>}
                          </span>
                          {(looksLikeFullPrice || epWithExtra) && (
                            <span className="inline-flex items-center gap-2 font-semibold text-warning">
                              <AlertTriangle size={13} />
                              {epWithExtra ? 'Room only (EP) usually has ₹0 add-on' : 'Add-on looks like full room price — did you mean ₹0?'}
                              <button type="button" onClick={() => setPlan(i, 'priceAdjustment', 0)} className="rounded bg-warning/15 px-2 py-0.5 text-[11px] font-bold text-ink hover:bg-warning/25">
                                Set ₹0
                              </button>
                            </span>
                          )}
                          {zeroEffective && (
                            <span className="font-bold text-danger">Nightly price cannot be ₹0 or less</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div>
                <p className="mb-2 font-bold">Room features <span className="text-xs font-normal text-muted">shown on the guest's stay page under this room</span></p>
                <div className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">
                  {amenities.map((a) => { const ids = (edit.amenities || []).map((x) => x._id || x); return <Checkbox key={a._id} label={a.name} checked={ids.includes(a._id)} onChange={(on) => setR('amenities', on ? [...ids, a._id] : ids.filter((x) => x !== a._id))} />; })}
                </div>
                {requestBox && <div className="mt-3">{requestBox}</div>}
              </div>
              <ImageUploader hint={ROOM_PHOTO_HINT} value={edit.images || []} onChange={(v) => setR('images', v)} uploadUrl={`${apiBase}/uploads/images`} max={10} />
              <Toggle label="Room type active" checked={edit.isActive} onChange={(v) => setR('isActive', v)} />
            </div>
          );
        })()}
      </Modal>
      <ConfirmDialog open={Boolean(del)} onClose={() => setDel(null)} title={`Delete ${del?.name}?`} message="Inventory for this room will be removed. Rooms with upcoming bookings cannot be deleted." onConfirm={async () => { try { await api.del(`${apiBase}/properties/${propertyId}/rooms/${del._id}`); setDel(null); reload(); onChanged?.(); } catch (e) { toast.error(e); } }} />
    </div>
  );
}

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function PricingRules({ apiBase, propertyId }) {
  const { data, reload } = useApi(() => api.get(`${apiBase}/properties/${propertyId}/pricing-rules`), [propertyId]);
  const { data: rooms } = useApi(() => api.get(`${apiBase}/properties/${propertyId}/rooms`), [propertyId]);
  const [edit, setEdit] = useState(null);
  const toast = useToast();
  const save = async () => {
    try {
      if (edit._id) await api.put(`${apiBase}/properties/${propertyId}/pricing-rules/${edit._id}`, edit); else await api.post(`${apiBase}/properties/${propertyId}/pricing-rules`, edit);
      setEdit(null); reload(); toast.success('Rule saved');
    } catch (e) { toast.error(e); }
  };
  return (
    <div>
      <Alert className="mb-4">Price precedence: <b>date override</b> (inventory calendar) → <b>highest-priority rule</b> → weekend price → weekday price.</Alert>
      <div className="mb-4 flex justify-end"><Button icon={Plus} onClick={() => setEdit({ name: '', type: 'seasonal', roomType: '', startDate: '', endDate: '', daysOfWeek: [], adjustmentType: 'percent', value: 10, priority: 0, isActive: true })}>Add rule</Button></div>
      <DataTable
        rows={data}
        columns={[
          { key: 'name', label: 'Rule', render: (r) => <div><p className="font-semibold">{r.name}</p><p className="text-xs text-muted">{titleCase(r.type)} · {r.roomType?.name || 'All rooms'}</p></div> },
          { key: 'dates', label: 'Applies', render: (r) => <span className="text-sm">{r.startDate ? `${dateLabel(r.startDate)} – ${dateLabel(r.endDate)}` : 'Always'}{r.daysOfWeek?.length ? ` · ${r.daysOfWeek.map((d) => DOW[d]).join(', ')}` : ''}</span> },
          { key: 'value', label: 'Adjustment', render: (r) => (r.adjustmentType === 'percent' ? `${r.value > 0 ? '+' : ''}${r.value}%` : r.adjustmentType === 'amount' ? `${r.value > 0 ? '+' : ''}${money(r.value)}` : `= ${money(r.value)}`) },
          { key: 'priority', label: 'Priority' },
          { key: 'isActive', label: 'Status', render: (r) => <StatusBadge status={r.isActive ? 'active' : 'closed'} /> },
          { key: 'a', label: '', align: 'right', render: (r) => <div className="flex justify-end gap-1"><Button size="xs" variant="ghost" icon={Pencil} onClick={() => setEdit({ ...r, roomType: r.roomType?._id || '', startDate: r.startDate?.slice(0, 10) || '', endDate: r.endDate?.slice(0, 10) || '' })} /><Button size="xs" variant="ghost" icon={Trash2} className="text-danger" onClick={async () => { await api.del(`${apiBase}/properties/${propertyId}/pricing-rules/${r._id}`); reload(); }} /></div> },
        ]}
      />
      <Modal open={Boolean(edit)} onClose={() => setEdit(null)} title="Pricing rule" footer={<Button onClick={save}>Save rule</Button>}>
        {edit && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="Name" className="sm:col-span-2" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="Diwali peak / Monsoon offer" />
            <Select label="Type" value={edit.type} onChange={(e) => setEdit({ ...edit, type: e.target.value })} options={[{ value: 'seasonal', label: 'Seasonal (date range)' }, { value: 'special_date', label: 'Special date(s)' }, { value: 'day_of_week', label: 'Day of week' }]} />
            <Select label="Room type" placeholder="All room types" value={edit.roomType} onChange={(e) => setEdit({ ...edit, roomType: e.target.value })} options={(rooms || []).map((r) => ({ value: r._id, label: r.name }))} />
            {edit.type !== 'day_of_week' && <><Input label="From" type="date" value={edit.startDate} onChange={(e) => setEdit({ ...edit, startDate: e.target.value })} /><Input label="To" type="date" value={edit.endDate} onChange={(e) => setEdit({ ...edit, endDate: e.target.value })} /></>}
            <div className="sm:col-span-2"><p className="field-label">Days of week (optional)</p><div className="flex flex-wrap gap-2">{DOW.map((d, i) => <button key={d} type="button" className={`chip h-8 text-xs ${edit.daysOfWeek.includes(i) ? 'active' : ''}`} onClick={() => setEdit({ ...edit, daysOfWeek: edit.daysOfWeek.includes(i) ? edit.daysOfWeek.filter((x) => x !== i) : [...edit.daysOfWeek, i] })}>{d}</button>)}</div></div>
            <Select label="Adjustment" value={edit.adjustmentType} onChange={(e) => setEdit({ ...edit, adjustmentType: e.target.value })} options={[{ value: 'percent', label: '% change' }, { value: 'amount', label: '₹ change' }, { value: 'fixed_price', label: 'Fixed price' }]} />
            <Input label="Value" type="number" value={edit.value} onChange={(e) => setEdit({ ...edit, value: Number(e.target.value) })} hint="Negative = discount" />
            <Input label="Priority" type="number" value={edit.priority} onChange={(e) => setEdit({ ...edit, priority: Number(e.target.value) })} hint="Higher wins when rules overlap" />
            <Toggle label="Active" checked={edit.isActive} onChange={(v) => setEdit({ ...edit, isActive: v })} />
          </div>
        )}
      </Modal>
    </div>
  );
}

function ChannelManager({ apiBase, propertyId }) {
  const { data, reload } = useApi(() => api.get(`${apiBase}/properties/${propertyId}/channel-manager`), [propertyId]);
  const [cfg, setCfg] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState('');
  const toast = useToast();

  useEffect(() => {
    if (!data) return;
    setCfg({
      enabled: data.config?.enabled || false,
      provider: data.config?.provider || 'mock',
      hotelCode: data.config?.hotelCode || '',
      roomMappings: (data.rooms || []).map((r) => ({
        roomTypeId: r._id,
        name: r.name,
        channelRoomId: r.channelRoomId || '',
        ratePlans: (r.ratePlans || []).map((rp) => ({
          code: rp.code,
          name: rp.name,
          mealPlan: rp.mealPlan,
          channelRatePlanId: rp.channelRatePlanId || '',
        })),
      })),
    });
    setDirty(false);
  }, [data]);

  if (!cfg) return <PanelLoading kind="form" />;
  const patch = (next) => { setCfg(next); setDirty(true); };

  const persist = async () => {
    await api.put(`${apiBase}/properties/${propertyId}/channel-manager`, cfg);
    setDirty(false);
  };

  const save = async () => {
    setBusy('save');
    try { await persist(); toast.success('Channel manager settings saved'); reload(); }
    catch (e) { toast.error(e); } finally { setBusy(''); }
  };

  const test = async () => {
    setBusy('test');
    try {
      if (dirty) await persist();
      const { data: r } = await api.post(`${apiBase}/properties/${propertyId}/channel-manager/test`);
      toast[r.ok ? 'success' : 'error'](r.message);
      reload();
    } catch (e) { toast.error(e); } finally { setBusy(''); }
  };

  const sync = async () => {
    setBusy('sync');
    try {
      if (dirty) await persist();
      const r = await api.post(`${apiBase}/properties/${propertyId}/channel-manager/sync`);
      toast.success(r.message);
      reload();
    } catch (e) { toast.error(e); } finally { setBusy(''); }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_1.2fr]">
      <div className="card card-pad space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 font-extrabold"><Plug size={18} className="text-primary" />Connection</h2>
          <Button size="xs" variant="outline" icon={CalendarDays} to={`${apiBase}/inventory?property=${propertyId}`}>Open calendar</Button>
        </div>
        <Alert>Syncs availability, meal plan rates, stop-sale and restrictions with OTAs (Booking.com, MakeMyTrip…) through STAAH / AxisRooms once API access is approved. “Sandbox (mock)” lets you test end-to-end immediately.</Alert>
        <Toggle label="Enable channel sync" checked={cfg.enabled} onChange={(v) => patch({ ...cfg, enabled: v })} />
        <Select label="Provider" value={cfg.provider} onChange={(e) => patch({ ...cfg, provider: e.target.value })} options={(data.providers || []).map((p) => ({ value: p, label: p === 'mock' ? 'Sandbox (mock)' : p.toUpperCase() }))} />
        <Input label="Hotel code at channel manager" placeholder="e.g. LEXA-HTL-1001" value={cfg.hotelCode} onChange={(e) => patch({ ...cfg, hotelCode: e.target.value })} />

        <div>
          <p className="field-label">Room &amp; rate plan mapping</p>
          {!cfg.roomMappings.length ? (
            <p className="text-xs text-muted">Add room types on the Rooms &amp; rate plans tab first.</p>
          ) : (
            <div className="space-y-3">
              {cfg.roomMappings.map((m, i) => (
                <div key={m.roomTypeId} className="rounded-brand border border-line p-3 space-y-2">
                  <div className="grid grid-cols-2 items-center gap-2">
                    <span className="text-sm font-bold">{m.name}</span>
                    <input
                      className="input input-sm"
                      placeholder="Channel room ID"
                      value={m.channelRoomId}
                      onChange={(e) => patch({ ...cfg, roomMappings: cfg.roomMappings.map((x, j) => (j === i ? { ...x, channelRoomId: e.target.value } : x)) })}
                    />
                  </div>
                  {m.ratePlans?.length > 0 && (
                    <div className="space-y-1.5 border-t border-line/70 pt-2">
                      {m.ratePlans.map((rp, rIdx) => (
                        <div key={rp.code} className="grid grid-cols-2 items-center gap-2 text-xs">
                          <span className="truncate text-muted"><b>{rp.code}</b> ({rp.mealPlan})</span>
                          <input
                            className="input input-sm h-8 text-xs"
                            placeholder="Channel rate plan ID"
                            value={rp.channelRatePlanId}
                            onChange={(e) => patch({
                              ...cfg,
                              roomMappings: cfg.roomMappings.map((x, j) => (j === i ? {
                                ...x,
                                ratePlans: x.ratePlans.map((p2, k) => (k === rIdx ? { ...p2, channelRatePlanId: e.target.value } : p2)),
                              } : x)),
                            })}
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          <Button loading={busy === 'save'} onClick={save}>Save</Button>
          <Button variant="outline" loading={busy === 'test'} onClick={test}>Test connection</Button>
          <Button variant="outline" icon={RefreshCw} loading={busy === 'sync'} onClick={sync} disabled={!cfg.enabled}>Full sync (90 days)</Button>
        </div>
        <p className="text-[11px] text-muted">Webhook URL for inbound OTA bookings: <code className="rounded bg-surface px-1.5 py-0.5">/api/v1/webhooks/channel/{cfg.provider}</code></p>
        {data.config?.lastSyncAt && <p className="text-xs text-muted">Last sync {dateTime(data.config.lastSyncAt)} · {data.config.lastSyncStatus}</p>}
      </div>
      <div className="card overflow-hidden">
        <p className="border-b border-line px-4 py-3 font-bold">Sync log</p>
        <div className="max-h-[480px] divide-y divide-line overflow-y-auto">
          {!data.logs.length && <p className="p-4 text-sm text-muted">No sync activity yet. Inventory edits automatically push here when enabled.</p>}
          {data.logs.map((l) => <div key={l._id} className="flex items-start gap-3 px-4 py-2.5 text-sm"><StatusBadge status={l.status === 'success' ? 'success' : l.status === 'failed' ? 'failed' : 'pending'} /><div className="flex-1"><p className="font-medium">{titleCase(l.direction)} · {l.kind}</p><p className="text-xs text-muted">{l.message}</p></div><span className="text-xs text-muted">{dateTime(l.createdAt)}</span></div>)}
        </div>
      </div>
    </div>
  );
}

/** Edits to a live property: the owner sends or discards them, the admin approves or rejects them */
function ChangesNotice({ property: p, admin, onSubmit, onDiscard, onDecide }) {
  const [rejecting, setRejecting] = useState(false);
  const change = p.change;
  if (!change || p.status !== 'approved') return null;
  const waiting = change.status === 'pending';
  const [tone, title, text] = {
    draft: ['warning', 'You have changes that aren’t approved yet', admin ? 'The vendor is still editing and hasn’t sent them.' : 'Guests still see the old version. Finish your edits, then send them for approval.'],
    pending: ['info', admin ? 'Changes waiting for your approval' : 'Changes waiting for approval', admin ? 'Guests see the old version until you approve.' : 'The admin is reviewing them. Editing is locked until then; guests still see the old version.'],
    rejected: ['danger', 'Changes rejected', admin ? 'The vendor can edit and send them again.' : 'Fix them and send again, or discard them.'],
  }[change.status];
  return (
    <Alert tone={tone} title={title} className="mb-4">
      <p>{text}</p>
      {change.note && <p className="mt-1 font-semibold">Reason: {change.note}</p>}
      <div className="mt-3"><ChangeList rows={change.summary} /></div>
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        {!admin && !waiting && <><Button size="sm" variant="outline" onClick={onDiscard}>Discard changes</Button><Button size="sm" icon={Send} onClick={onSubmit}>Send for approval</Button></>}
        {admin && waiting && <><Button size="sm" variant="outline" onClick={() => setRejecting(true)}>Reject</Button><Button size="sm" icon={CheckCircle2} onClick={() => onDecide('approve')}>Approve changes</Button></>}
      </div>
      <ConfirmDialog open={rejecting} onClose={() => setRejecting(false)} withReason title="Reject these changes?" message="The vendor is told your reason. The live listing stays as it is." onConfirm={async (note) => { await onDecide('reject', note); setRejecting(false); }} />
    </Alert>
  );
}

/** Tells the owner (and admins) why a listing isn't visible to guests yet and what happens next */
function ApprovalNotice({ property: p, admin, onSubmit }) {
  if (p.status === 'approved') return null;
  const hasPhoto = p.images?.length > 0;
  const hasRoom = p.rooms?.some((r) => r.isActive !== false);
  const canSubmit = !admin && ['draft', 'rejected'].includes(p.status);
  const [tone, title, text] = {
    draft: ['warning', 'Not submitted yet — guests can’t see this property', admin ? 'The vendor hasn’t sent it for approval yet.' : 'Complete the steps below and submit it. It appears in the app only after the admin approves it.'],
    pending: ['info', 'Waiting for approval', admin ? 'Click Review in the Properties list to see all details and decide.' : 'The admin is reviewing it. It appears in the app as soon as it is approved.'],
    rejected: ['danger', 'Rejected — not visible to guests', admin ? 'The vendor can fix it and submit again.' : 'Fix the issue and submit it again.'],
    suspended: ['danger', 'Suspended — not visible to guests', admin ? 'Restore it from the Properties list.' : 'Contact the LexaTrip team.'],
  }[p.status] || [];
  if (!title) return null;
  const step = (done, label) => <li className="flex items-center gap-1.5">{done ? <CheckCircle2 size={15} className="text-success" /> : <Circle size={15} className="text-muted" />}<span className={done ? 'text-muted line-through' : 'font-semibold'}>{label}</span></li>;
  return (
    <Alert tone={tone} title={title} className="mb-4">
      <p>{text}</p>
      {canSubmit && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <ul className="flex flex-wrap gap-x-5 gap-y-1">{step(hasPhoto, 'Add at least one photo and save')}{step(hasRoom, 'Add at least one room')}</ul>
          <Button size="sm" icon={Send} disabled={!hasPhoto || !hasRoom} onClick={onSubmit}>Submit for approval</Button>
        </div>
      )}
    </Alert>
  );
}

/** Policy textarea with the format hint and a live preview of the points guests will see */
function PolicyField({ label, value, onChange, placeholder, className }) {
  const [preview, setPreview] = useState(false);
  const count = policyPoints(value).length;
  return (
    <div className={className}>
      <Textarea label={label} rows={4} value={value || ''} onChange={(e) => onChange(e.target.value)} placeholder={placeholder}
        hint="One point per line. Start a line with a short title and a colon (“Pets: …”) to show it as a heading." />
      {count > 0 && (
        <div className="mt-2">
          <button type="button" onClick={() => setPreview((v) => !v)} className="text-xs font-bold text-primary">{preview ? 'Hide preview' : `Preview for guests · ${count} point${count > 1 ? 's' : ''}`}</button>
          {preview && <div className="mt-2 rounded-brand border border-line bg-surface/50 p-3"><PolicyPoints text={value} max={20} /></div>}
        </div>
      )}
    </div>
  );
}
