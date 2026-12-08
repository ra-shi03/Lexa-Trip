import { Check, X, Pencil, MapPin, ExternalLink, CalendarDays } from 'lucide-react';
import { Modal, Button, Badge, StatusBadge, Alert, PageLoader, ErrorState, Img } from '../ui';
import { ChangeList } from './ChangeList';
import { useApi } from '../../hooks/useApi';
import { api } from '../../lib/api';
import { htmlToText } from '../../lib/plainText';
import { money, dateLabel, titleCase } from '../../lib/format';

const CANCELLATION = { free: 'Free cancellation', partial: 'Partly refundable', non_refundable: 'Non-refundable', supplier: 'Depends on the rate (hotel API)' };

function Section({ title, children }) {
  return (
    <section>
      <h3 className="mb-2 text-sm font-extrabold uppercase tracking-wide text-muted">{title}</h3>
      {children}
    </section>
  );
}

/** Label / value pairs; a missing value is shown, so the admin notices what the vendor left out */
function Facts({ items }) {
  return (
    <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
      {items.map(([label, value, wide]) => (
        <div key={label} className={wide ? 'sm:col-span-2' : undefined}>
          <dt className="text-xs font-semibold text-muted">{label}</dt>
          <dd className="whitespace-pre-line break-words text-sm font-medium">{value || value === 0 ? value : <span className="text-muted">Not given</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

const Chips = ({ list }) => (list?.length
  ? <div className="flex flex-wrap gap-1.5">{list.map((x) => <Badge key={x}>{x}</Badge>)}</div>
  : <p className="text-sm text-muted">None added</p>);

function Photos({ images }) {
  if (!images?.length) return <p className="text-sm text-muted">No photos added</p>;
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {images.map((img, i) => <a key={img._id || img.url} href={img.url} target="_blank" rel="noreferrer" title="Open full size"><Img src={img.url} alt={img.alt || `Photo ${i + 1}`} className="aspect-[4/3] w-full rounded-brand" /></a>)}
    </div>
  );
}

function Room({ room }) {
  return (
    <div className="rounded-brand border border-line p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-bold">{room.name}{room.isActive === false && <Badge tone="warning" className="ml-2">Not selling</Badge>}</p>
        <p className="text-sm font-extrabold">{money(room.basePrice)}<span className="text-xs font-medium text-muted"> weekday</span> · {money(room.weekendPrice || room.basePrice)}<span className="text-xs font-medium text-muted"> weekend</span></p>
      </div>
      <p className="mt-1 text-xs text-muted">{[`${room.totalRooms} room(s)`, room.bedType, room.sizeSqft && `${room.sizeSqft} sq ft`, room.view, `${room.maxAdults} adults + ${room.maxChildren} children (max ${room.maxOccupancy})`, `Extra adult ${money(room.extraAdultCharge)}`, `extra child ${money(room.extraChildCharge)}`].filter(Boolean).join(' · ')}</p>
      {room.description && <p className="mt-2 text-sm">{htmlToText(room.description)}</p>}
      {room.ratePlans?.length > 0 && (
        <ul className="mt-2 space-y-0.5 text-sm">
          {room.ratePlans.map((plan) => (
            <li key={plan.code}>
              <b>{plan.code}</b> {plan.name}
              <span className="text-muted">
                {' '}· {plan.priceAdjustment >= 0 ? '+' : ''}{money(plan.priceAdjustment || 0)}
                {plan.extraPersonCharge !== null && plan.extraPersonCharge !== undefined ? ` · Extra person ${money(plan.extraPersonCharge)}` : ''}
                {' '}· {plan.refundable ? 'Refundable' : 'Non-refundable'}
              </span>
              {plan.isActive === false && <Badge tone="danger" className="ml-2">Stopped</Badge>}
            </li>
          ))}
        </ul>
      )}
      {room.amenities?.length > 0 && <div className="mt-2"><Chips list={room.amenities.map((a) => a.name).filter(Boolean)} /></div>}
      {room.images?.length > 0 && <div className="mt-2"><Photos images={room.images} /></div>}
    </div>
  );
}

/**
 * Admin → Properties: everything about a listing in one place, with the approve / reject buttons underneath.
 * onDecide(property, action) acts on a new listing; onDecideChanges(property, action) on edits to a live one.
 */
export function PropertyReviewModal({ propertyId, onClose, onDecide, onDecideChanges, onEdit }) {
  const { data: p, loading, error, reload } = useApi(() => api.get(`/admin/properties/${propertyId}`, { view: 1 }), [propertyId], { enabled: Boolean(propertyId) });
  const ready = !loading && p?._id === propertyId;
  const changes = ready && p.change?.status === 'pending';
  const vendorWaiting = ready && p.vendor && p.vendor.status !== 'approved';
  const cp = p?.cancellationPolicy || {};

  const footer = ready && (
    <>
      {p.source !== 'api' && <>
        <Button variant="ghost" icon={Pencil} onClick={() => onEdit(p)}>Open editor</Button>
        <Button variant="outline" icon={CalendarDays} to={`/admin/inventory?property=${p._id}`} onClick={onClose}>Inventory</Button>
      </>}
      <span className="flex-1" />
      {p.status === 'pending' && <><Button variant="outline" icon={X} onClick={() => onDecide(p, 'reject')}>Reject</Button><Button icon={Check} disabled={vendorWaiting} onClick={() => onDecide(p, 'approve')}>Approve property</Button></>}
      {changes && <><Button variant="outline" icon={X} onClick={() => onDecideChanges(p, 'reject')}>Reject changes</Button><Button icon={Check} onClick={() => onDecideChanges(p, 'approve')}>Approve changes</Button></>}
      {p.status !== 'pending' && !changes && <Button variant="outline" onClick={onClose}>Close</Button>}
    </>
  );

  return (
    <Modal open={Boolean(propertyId)} onClose={onClose} title={ready ? p.name : 'Property details'} size="xl" footer={footer}>
      {error ? <ErrorState error={error} onRetry={reload} /> : !ready ? <PageLoader /> : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={p.status} />
            {p.category?.name && <Badge tone="primary">{p.category.name}</Badge>}
            <span className="text-sm text-muted">Added {dateLabel(p.createdAt)}</span>
          </div>
          {vendorWaiting && p.status === 'pending' && <Alert tone="warning" title="Approve the vendor first">This vendor’s account isn’t approved yet, so the property can’t be approved.</Alert>}
          {changes && (
            <Section title="Changes waiting for approval">
              <p className="mb-2 text-sm text-muted">Guests see the details below until you approve these changes.</p>
              <ChangeList rows={p.change.summary} />
            </Section>
          )}
          <Section title="Photos"><Photos images={p.images} /></Section>
          <Section title="About">
            <Facts items={[['Short summary', p.shortDescription, true], ['Description', htmlToText(p.description), true]]} />
          </Section>
          {p.source === 'api' ? <Alert title="From the hotel API">The supplier controls this hotel’s details, rooms and prices. You can show, hide or feature it.</Alert> : (
            <Section title="Vendor">
              <Facts items={[['Business', p.vendor?.businessName], ['Account status', titleCase(p.vendor?.status || '')], ['Email', p.vendor?.email], ['Phone', p.vendor?.phone]]} />
            </Section>
          )}
          <Section title="Location & contact">
            <Facts items={[['Address', [p.address?.line1, p.address?.area, p.address?.landmark].filter(Boolean).join(', '), true], ['City', p.address?.city?.name], ['State', p.address?.state?.name], ['Country', p.address?.state?.country || 'India'], ['Pincode', p.address?.pincode], ['Property phone', p.contact?.phone], ['Property email', p.contact?.email]]} />
            {p.geo?.lat && <a href={`https://www.google.com/maps?q=${p.geo.lat},${p.geo.lng}`} target="_blank" rel="noreferrer" className="mt-3 inline-flex items-center gap-1.5 text-sm font-bold text-primary"><MapPin size={15} />View on map<ExternalLink size={13} /></a>}
          </Section>
          <Section title={`Rooms & rate plans (${p.rooms.length})`}>
            {p.rooms.length ? <div className="space-y-3">{p.rooms.map((room) => <Room key={room._id} room={room} />)}</div> : <p className="text-sm text-muted">No rooms added</p>}
          </Section>
          <Section title="Amenities"><Chips list={p.amenities?.map((a) => a.name).filter(Boolean)} /></Section>
          <Section title="Search tags"><Chips list={p.tags} /></Section>
          <Section title="Policies">
            <Facts items={[
              ['Check-in', p.checkInTime], ['Check-out', p.checkOutTime],
              ['Cancellation', [CANCELLATION[cp.type], !['non_refundable', 'supplier'].includes(cp.type) && `free until ${cp.freeCancellationHours} hours before check-in`, cp.penaltyPercent ? `${cp.penaltyPercent}% charge after that` : null].filter(Boolean).join(' · '), true],
              ['Cancellation note', cp.text, true], ['Child policy', p.childPolicy], ['Pet policy', p.petPolicy],
            ]} />
            <p className="mb-1.5 mt-3 text-xs font-semibold text-muted">House rules</p>
            <Chips list={p.houseRules} />
          </Section>
        </div>
      )}
    </Modal>
  );
}
