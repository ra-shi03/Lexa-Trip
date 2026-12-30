import { useState } from 'react';
import { Download, BedDouble, Bus, Plane, Banknote, CheckCircle2, SlidersHorizontal } from 'lucide-react';
import { api } from '../../lib/api';
import { useApi } from '../../hooks/useApi';
import { useToast } from '../../context/ToastContext';
import { DataTable, Tabs, StatusBadge, Drawer, Button, Badge, ConfirmDialog, EmptyState } from '../ui';
import { useSearchParams } from 'react-router';
import { useFilters, SearchField, FilterSelect, DateRange, ClearFilters } from './Filters';
import { PriceBreakdown } from '../stay/StayComponents';
import { money, dateLabel, dateTime, titleCase, plural, toCsvDownload, routeLabel } from './panelUtils';
import { DocumentButton, HotelVoucher, hasDocuments } from '../stay/BookingDocuments';

const TYPE_ICON = { hotel: BedDouble, bus: Bus, flight: Plane };
const adminShareOf = (b) => {
  if (b.paymentMethod === 'at_property' && b.vendorPayoutAmount < 0) return -b.vendorPayoutAmount;
  return Number(b.commission?.amount || 0) + Number(b.pricing?.taxes || 0) + Number(b.pricing?.fees || 0);
};
const vendorShareOf = (b) => (
  b.paymentMethod === 'at_property'
    ? (b.vendorPayoutAmount ? (b.pricing?.totalAmount || 0) + b.vendorPayoutAmount : 0)
    : (b.vendorPayoutAmount || 0)
);

/** Bookings list + detail drawer with lifecycle actions. Vendor: hotel only; admin: all services. */
export function BookingsPanel({ apiBase, admin, showRevenue }) {
  const [sp] = useSearchParams();
  const empty = { q: '', tab: sp.get('tab') || '', type: '', paymentStatus: '', dateField: '', from: '', to: '' };
  const f = useFilters({ ...empty, q: sp.get('q') || '' }); // ?q=<booking code> opens the list on one booking (partner app home)
  const v = f.values;
  const toast = useToast();
  const { data, meta, loading, error, reload } = useApi(() => api.get(`${apiBase}/bookings`, f.params), f.deps, { live: 'booking' });
  const [open, setOpen] = useState(null);
  const [exporting, setExporting] = useState(false);
  const filtered = Boolean(v.q || v.type || v.paymentStatus || v.dateField || v.from || v.to);
  const activeFilters = [v.type, v.paymentStatus, v.dateField, v.from || v.to].filter(Boolean).length;
  const [showFilters, setShowFilters] = useState(false);

  // Export everything that matches the filters, not just the page on screen
  const exportCsv = async () => {
    setExporting(true);
    try {
      const all = [];
      for (let page = 1; page <= 25; page += 1) {
        const res = await api.get(`${apiBase}/bookings`, { ...f.params, page, limit: 200 });
        all.push(...res.data);
        if (page >= res.meta.pages) break;
      }
      toCsvDownload(all, 'bookings.csv', showRevenue);
    } catch (e) { toast.error(e); } finally { setExporting(false); }
  };

  const tabs = [['', 'All', 'all'], ['approval', 'Needs approval'], ['upcoming', 'Upcoming'], ['active', 'In-house'], ['completed', 'Completed'], ['cancelled', 'Cancelled'], ['failed', 'Failed / expired']]
    .map(([value, label, key]) => ({ value, label, count: meta?.counts?.[key || value] }));

  return (
    <div>
      <div className="card card-pad mb-4 space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <SearchField value={v.q} onChange={(q) => f.set({ q })} busy={f.typing} placeholder={admin ? 'Booking ID, guest, phone, email, property, PNR' : 'Booking ID, guest, phone, email, property'} />
          <ClearFilters show={filtered} onClear={() => f.set({ ...empty, tab: v.tab })} />
          {/* phones (and the partner app, where md: never applies): the filters fold away behind this button */}
          <Button variant="outline" icon={SlidersHorizontal} className="md:hidden" aria-expanded={showFilters} onClick={() => setShowFilters((x) => !x)}>Filters{activeFilters ? ` (${activeFilters})` : ''}</Button>
          <Button variant="outline" icon={Download} loading={exporting} disabled={!meta?.total} onClick={exportCsv}>Export{meta?.total ? ` ${meta.total}` : ''}</Button>
        </div>
        <div className={`${showFilters ? 'grid' : 'hidden'} grid-cols-2 gap-3 md:grid md:grid-cols-3 2xl:grid-cols-6`}>
          {admin && <FilterSelect label="Service" all="All services" value={v.type} onChange={(type) => f.set({ type })} options={[{ value: 'hotel', label: 'Hotels' }, { value: 'bus', label: 'Bus' }, { value: 'flight', label: 'Flights' }]} />}
          <FilterSelect label="Payment" all="Any payment" value={v.paymentStatus} onChange={(paymentStatus) => f.set({ paymentStatus })} options={['paid', 'pending', 'failed', 'refunded', 'partially_refunded'].map((x) => ({ value: x, label: titleCase(x) }))} />
          <FilterSelect label="Filter dates by" all="Booking date" value={v.dateField} onChange={(dateField) => f.set({ dateField })} options={[{ value: 'checkin', label: admin ? 'Check-in / departure' : 'Check-in date' }, { value: 'checkout', label: 'Check-out date' }]} />
          <DateRange from={v.from} to={v.to} ahead={Boolean(v.dateField)} onChange={(range) => f.set(range)} />
        </div>
      </div>
      <Tabs className="mb-4" value={v.tab} onChange={(tab) => f.set({ tab })} tabs={tabs} />
      <DataTable
        rows={data}
        loading={loading}
        error={error}
        onRetry={reload}
        meta={meta}
        onPage={f.setPage}
        onRowClick={setOpen}
        empty={<EmptyState title={filtered || v.tab ? 'No bookings match these filters' : 'No bookings yet'} />}
        columns={[
          { key: 'bookingCode', label: 'Booking', render: (b) => { const I = TYPE_ICON[b.type]; return <div className="flex items-center gap-2.5"><I size={16} className="text-muted" /><div><p className="font-semibold">{b.bookingCode}</p><p className="text-xs text-muted">{dateTime(b.createdAt)} · {titleCase(b.source || '')}</p></div></div>; } },
          { key: 'guest', label: 'Guest', render: (b) => <div><p className="font-medium">{b.primaryGuest?.name || b.user?.name}</p><p className="text-xs text-muted">{b.primaryGuest?.phone}</p></div> },
          { key: 'stay', label: 'Details', render: (b) => (b.type === 'hotel' ? <div><p className="font-medium">{b.snapshot?.propertyName}</p><p className="text-xs text-muted">{b.snapshot?.roomName} · {dateLabel(b.checkIn)} → {dateLabel(b.checkOut)}</p></div> : <div><p className="font-medium">{routeLabel(b.trip)}</p><p className="text-xs text-muted">{dateLabel(b.trip?.departure)}{b.trip?.return ? ` – ${dateLabel(b.trip.return.departure)}` : ''} · PNR {b.pnr || '—'}</p></div>) },
          { key: 'amount', label: 'Amount', align: 'right', render: (b) => <span className="font-semibold">{money(b.pricing?.totalAmount)}</span> },
          ...(showRevenue ? [{
            key: 'commission',
            label: 'Admin share',
            align: 'right',
            render: (b) => {
              const totalAdmin = adminShareOf(b);
              const comm = Number(b.commission?.amount || 0);
              return (
                <div>
                  <span className="font-semibold">{money(totalAdmin)}</span>
                  {totalAdmin > comm && <p className="text-[11px] text-muted">Comm {money(comm)}</p>}
                </div>
              );
            },
          }] : []),
          { key: 'status', label: 'Status', render: (b) => <div className="flex flex-col gap-1"><StatusBadge status={b.status} /><StatusBadge status={b.paymentStatus} />{b.paymentMethod === 'at_property' && <Badge tone="warning">Pay at property</Badge>}</div> },
        ]}
      />
      <BookingDrawer booking={open} onClose={() => setOpen(null)} apiBase={apiBase} admin={admin} showRevenue={showRevenue} onChanged={() => { reload(); setOpen(null); }} />
    </div>
  );
}

/** The id FlyShop traces a hotel booking by (master admin only; nothing is shown for other hotels) */
function SupplierRequestId({ url }) {
  const { data } = useApi(() => api.get(url), [url]);
  if (!data?.supplierRequestId) return null;
  return <p className="break-all">Request ID: <b className="select-all">{data.supplierRequestId}</b></p>;
}

function BookingDrawer({ booking: b, onClose, apiBase, admin, onChanged, showRevenue }) {
  const toast = useToast();
  const [confirm, setConfirm] = useState(null);
  const [busy, setBusy] = useState(false);
  if (!b) return null;
  const act = async (action, note, extra = {}) => {
    setBusy(true);
    try { const r = await api.post(`${apiBase}/bookings/${b._id}/action`, { action, note, ...extra }); toast.success(r.message); onChanged(); } catch (e) { toast.error(e); } finally { setBusy(false); setConfirm(null); }
  };
  const isCash = b.paymentMethod === 'at_property';
  const cashUnpaid = isCash && b.paymentStatus === 'pending' && !['cancelled', 'failed', 'expired', 'pending_payment'].includes(b.status);
  const actions = [
    b.status === 'pending_approval' && ['approve', 'Approve', 'primary'],
    b.status === 'pending_approval' && ['reject', 'Decline & refund', 'danger', true],
    b.type === 'hotel' && b.status === 'confirmed' && cashUnpaid && ['check_in', `Collect ${money(b.pricing?.totalAmount)} & Check-in`, 'primary', false, { collectCash: true }],
    b.type === 'hotel' && b.status === 'confirmed' && ['check_in', cashUnpaid ? 'Check-in (unpaid)' : 'Mark checked-in', cashUnpaid ? 'outline' : 'primary'],
    b.type === 'hotel' && cashUnpaid && ['checked_in', 'checked_out', 'completed'].includes(b.status) && ['mark_paid', `Mark cash paid (${money(b.pricing?.totalAmount)})`, 'primary'],
    b.type === 'hotel' && b.status === 'checked_in' && ['check_out', 'Mark checked-out', 'primary'],
    b.type === 'hotel' && b.status === 'confirmed' && ['no_show', 'Mark no-show', 'outline'],
    ['confirmed', 'pending_approval'].includes(b.status) && ['cancel', 'Cancel booking', 'danger', true],
  ].filter(Boolean);
  return (
    <Drawer open onClose={onClose} title={b.bookingCode} width="max-w-lg" footer={actions.length > 0 && <div className="flex flex-wrap gap-2">{actions.map(([a, l, v, needsReason, extra], idx) => <Button key={`${a}-${idx}`} size="sm" variant={v} loading={busy} onClick={() => (needsReason ? setConfirm(a) : act(a, undefined, extra))}>{l}</Button>)}</div>}>
      <div className="space-y-5 text-sm">
        <div className="flex flex-wrap gap-2"><StatusBadge status={b.status} /><StatusBadge status={b.paymentStatus} /><Badge>{titleCase(b.type)}</Badge><Badge>{titleCase(b.source || 'web')}</Badge></div>
        {b.type === 'hotel' ? (
          <div className="rounded-brand bg-surface p-4"><p className="font-bold">{b.snapshot?.propertyName}</p><p className="text-muted">{b.snapshot?.roomName} · {b.ratePlan?.name}</p><p className="mt-2">{dateLabel(b.checkIn)} → {dateLabel(b.checkOut)} · {plural(b.nights || 0, 'night')} · {plural(b.rooms || 0, 'room')} · {plural(b.guests?.adults || 0, 'adult')}{b.guests?.children ? `, ${b.guests.children} child` : ''}</p></div>
        ) : (
          <div className="rounded-brand bg-surface p-4"><p className="font-bold">{routeLabel(b.trip)}</p><p className="text-muted">{b.trip?.operator || `${b.trip?.airline} ${b.trip?.flightNo}`}</p><p className="mt-2">{dateTime(b.trip?.departure)} · PNR {b.pnr || '—'}</p>{b.trip?.return && <p>Return: {b.trip.return.airline} {b.trip.return.flightNo} · {dateTime(b.trip.return.departure)}</p>}{b.passengers?.map((p, i) => <p key={i} className="text-xs text-muted">{p.fullName} {p.seatNo ? `· seat ${p.seatNo}` : ''}</p>)}</div>
        )}
        {admin && showRevenue && b.type === 'hotel' && <SupplierRequestId url={`${apiBase}/bookings/${b._id}`} />}
        {b.paymentMethod === 'at_property' && !['cancelled', 'failed', 'expired'].includes(b.status) && (
          <div className={b.paymentStatus === 'paid' ? 'rounded-brand border border-success/30 bg-success/10 p-3.5 text-success' : 'rounded-brand border border-warning/30 bg-warning/10 p-3.5'}>
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2">
                {b.paymentStatus === 'paid' ? <CheckCircle2 size={18} className="mt-0.5 flex-none" /> : <Banknote size={18} className="mt-0.5 flex-none text-warning" />}
                <div>
                  <p className="font-bold">
                    {b.paymentStatus === 'paid'
                      ? `Cash collected at property: ${money(b.pricing.totalAmount, true)}`
                      : `Collect ${money(b.pricing.totalAmount, true)} cash from the guest`}
                  </p>
                  {showRevenue && b.vendorPayoutAmount !== undefined && (
                    <p className="mt-1 text-xs opacity-90">
                      {admin ? 'Vendor share:' : 'Your share:'} <b>{money(vendorShareOf(b), true)}</b> · Admin share (Comm. + GST + Fees): <b>{money(adminShareOf(b), true)}</b>
                    </p>
                  )}
                </div>
              </div>
              {cashUnpaid && (
                <Button size="xs" loading={busy} onClick={() => act('mark_paid')}>
                  Mark paid
                </Button>
              )}
            </div>
          </div>
        )}
        {hasDocuments(b) && (
          <div className="flex flex-wrap items-start gap-2">
            {admin && <DocumentButton size="sm" url={`${apiBase}/bookings/${b._id}/documents/voucher`} filename={`Voucher-${b.bookingCode}.pdf`}>Guest voucher</DocumentButton>}
            {admin && <DocumentButton size="sm" url={`${apiBase}/bookings/${b._id}/documents/invoice`} filename={`Invoice-${b.bookingCode}.pdf`}>Invoice</DocumentButton>}
            {showRevenue && b.type === 'hotel' && <HotelVoucher apiBase={apiBase} booking={b} />}
          </div>
        )}
        <div><p className="mb-1 font-bold">Guest</p><p>{b.primaryGuest?.name}</p><p className="text-muted">{[b.primaryGuest?.email, b.primaryGuest?.phone].filter(Boolean).join(' · ')}</p>{b.specialRequests && <p className="mt-2 rounded-lg bg-warning/10 p-2 text-xs">Request: {b.specialRequests}</p>}</div>
        <div className="rounded-brand border border-line p-4"><PriceBreakdown pricing={b.pricing} nights={b.nights} rooms={b.rooms} /></div>
        {showRevenue && (b.commission || b.pricing) && (() => {
          const comm = Number(b.commission?.amount || 0);
          const taxAndFees = Number(b.pricing?.taxes || 0) + Number(b.pricing?.fees || 0);
          const totalAdmin = adminShareOf(b);
          const vendorShare = vendorShareOf(b);
          return (
            <div className="space-y-2.5 rounded-brand bg-primary-soft/40 p-3.5">
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <p className="text-muted">Commission {b.commission ? `(${b.commission.rate}${b.commission.type === 'percent' ? '%' : ' flat'})` : ''}</p>
                  <p className="font-semibold text-ink">{money(comm, true)}</p>
                </div>
                <div>
                  <p className="text-muted">Taxes &amp; platform fees</p>
                  <p className="font-semibold text-ink">{money(taxAndFees, true)}</p>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3 border-t border-black/10 pt-2.5">
                <div>
                  <p className="text-xs text-muted">{isCash ? 'Admin share due (cash)' : 'Total admin share'}</p>
                  <p className="font-bold text-primary">{money(totalAdmin, true)}</p>
                </div>
                <div>
                  <p className="text-xs text-muted">{isCash ? 'Vendor share (kept)' : 'Vendor payout'}</p>
                  <p className="font-bold text-success">{money(vendorShare, true)}</p>
                </div>
              </div>
            </div>
          );
        })()}
        {b.cancellation?.requestedAt && <div className="rounded-brand bg-danger/5 p-3 text-xs"><p className="font-bold text-danger">Cancelled by {b.cancellation.requestedBy}</p><p>{b.cancellation.reason}</p><p>Refund {money(b.cancellation.refundAmount)} · {titleCase(b.cancellation.refundStatus)}</p></div>}
        <div><p className="mb-2 font-bold">Timeline</p><ol className="space-y-2 border-l-2 border-line pl-4">{b.statusHistory?.map((h, i) => <li key={i} className="text-xs"><p className="font-semibold">{titleCase(h.status)} <span className="font-normal text-muted">by {h.by}</span></p><p className="text-muted">{dateTime(h.at)}{h.note ? ` · ${h.note}` : ''}</p></li>)}</ol></div>
      </div>
      <ConfirmDialog open={Boolean(confirm)} onClose={() => setConfirm(null)} onConfirm={(r) => act(confirm, r)} withReason loading={busy} title={confirm === 'reject' ? 'Decline booking request?' : 'Cancel booking?'} message="The guest will be notified and refunded as per policy (full refund when the property cancels)." confirmLabel="Confirm" />
    </Drawer>
  );
}
