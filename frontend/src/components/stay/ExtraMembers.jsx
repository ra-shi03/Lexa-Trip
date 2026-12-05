import { Users, UserPlus, BedDouble, Minus, Plus, Check, Info } from 'lucide-react';
import { Badge } from '../ui';
import { money, plural, cx } from '../../lib/format';

const EXTRA_ADULT_REQ = 'Request extra adult / extra bed';
const EXTRA_CHILD_REQ = 'Request extra child / crib';

/**
 * Checkout guest & extra-member manager:
 * - Lets guests add/remove extra adults, children, and rooms up to the room type's vendor-configured occupancy
 * - Displays live vendor extra-adult & extra-child per-night charges and total impact
 * - Lets guests send a property request for an extra bed/member when at capacity
 */
export function ExtraMembers({
  roomType = {},
  rooms = 1,
  adults = 2,
  children = 0,
  nights = 1,
  roomsLeft = 1,
  maxRooms = 5,
  extraGuestAmount = 0,
  extraAdultRate,
  busy = false,
  requests = '',
  onChangeGuests,
  onToggleRequest,
}) {
  const baseOcc = roomType.baseOccupancy ?? 2;
  const maxAdultsPerRoom = roomType.maxAdults ?? 2;
  const maxChildrenPerRoom = roomType.maxChildren ?? 0;
  const maxOccPerRoom = roomType.maxOccupancy ?? Math.max(baseOcc, maxAdultsPerRoom);
  // from the quote: the plan / date charge actually billed, which can differ from the room's default
  const lowest = extraAdultRate?.min ?? roomType.extraAdultCharge ?? 0;
  const extraAdultCharge = extraAdultRate?.max ?? roomType.extraAdultCharge ?? 0;
  const adultPrice = lowest === extraAdultCharge ? money(extraAdultCharge) : `${money(lowest)}–${money(extraAdultCharge)}`;
  const oneAdultStay = extraAdultRate?.total ?? extraAdultCharge * nights;
  const extraChildCharge = roomType.extraChildCharge || 0;

  const includedAdults = rooms * baseOcc;
  const maxAdultsTotal = rooms * maxAdultsPerRoom;
  const maxChildrenTotal = rooms * maxChildrenPerRoom;
  const maxGuestsTotal = rooms * maxOccPerRoom;
  const maxBookableRooms = Math.max(rooms, Math.min(roomsLeft || rooms, maxRooms || 5));

  const extraAdults = Math.max(0, adults - includedAdults);
  const atCapacity = adults + children >= maxGuestsTotal || (adults >= maxAdultsTotal && children >= maxChildrenTotal);

  const setCounts = (nextRooms, nextAdults, nextChildren) => {
    const r = Math.max(1, Math.min(maxBookableRooms, nextRooms));
    const maxA = r * maxAdultsPerRoom;
    const maxC = r * maxChildrenPerRoom;
    const maxG = r * maxOccPerRoom;
    const a = Math.max(1, Math.min(maxA, nextAdults));
    const c = Math.max(0, Math.min(maxC, nextChildren, Math.max(0, maxG - a)));
    onChangeGuests?.({ rooms: r, adults: a, children: c });
  };

  const hasReq = (phrase) => new RegExp(`(^|,\\s*)${phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(,|$)`, 'i').test(requests);
  const adultReqActive = hasReq(EXTRA_ADULT_REQ);
  const childReqActive = hasReq(EXTRA_CHILD_REQ);

  return (
    <section className="card card-pad">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-extrabold">
          <UserPlus size={19} className="text-primary" />
          Guests &amp; extra members
        </h2>
        {extraGuestAmount > 0 ? (
          <Badge tone="primary">+{money(extraGuestAmount)} extra</Badge>
        ) : (
          <Badge tone="neutral">{plural(adults + children, 'guest')} · {plural(rooms, 'room')}</Badge>
        )}
      </div>

      {/* Room occupancy & vendor extra-guest pricing summary */}
      <div className="mb-4 rounded-brand-lg bg-surface/80 px-3.5 py-2.5 text-xs text-muted">
        <p className="font-semibold text-ink">
          {plural(includedAdults, 'adult')} included in room rate · Max {plural(maxGuestsTotal, 'guest')}
          {maxChildrenTotal > 0 ? ` (${plural(maxAdultsTotal, 'adult')}, ${plural(maxChildrenTotal, 'child', 'children')})` : ` (${plural(maxAdultsTotal, 'adult')})`}
        </p>
        {(extraAdultCharge > 0 || extraChildCharge > 0) && (
          <p className="mt-0.5">
            Extra charges:{' '}
            {[
              extraAdultCharge > 0 && `Adult ${adultPrice}/night`,
              extraChildCharge > 0 && `Child ${money(extraChildCharge)}/night`,
            ].filter(Boolean).join(' · ')}
          </p>
        )}
      </div>

      <div className="divide-y divide-line">
        {/* Adults */}
        <StepperRow
          label="Adults"
          hint="Age 13+"
          sub={
            extraAdults > 0 && extraAdultCharge > 0
              ? `${extraAdults} extra × ${adultPrice}/night (${money(extraAdults * oneAdultStay)} total)`
              : extraAdultCharge > 0
                ? `First ${plural(includedAdults, 'adult')} included · +${adultPrice}/night extra`
                : `Up to ${plural(maxAdultsTotal, 'adult')} · No extra charge`
          }
          highlight={extraAdults > 0 && extraAdultCharge > 0}
          value={adults}
          canDec={adults > 1 && !busy}
          canInc={adults < maxAdultsTotal && adults + children < maxGuestsTotal && !busy}
          onDec={() => setCounts(rooms, adults - 1, children)}
          onInc={() => setCounts(rooms, adults + 1, children)}
        />

        {/* Children */}
        <StepperRow
          label="Children"
          hint="Age 0–12"
          sub={
            maxChildrenTotal === 0
              ? 'Not included in standard room limit'
              : children > 0 && extraChildCharge > 0
                ? `${children} ${children === 1 ? 'child' : 'children'} × ${money(extraChildCharge)}/night (${money(children * extraChildCharge * nights)} total)`
                : extraChildCharge > 0
                  ? `${money(extraChildCharge)}/night per child`
                  : `Up to ${plural(maxChildrenTotal, 'child', 'children')} · No extra charge`
          }
          highlight={children > 0 && extraChildCharge > 0}
          value={children}
          canDec={children > 0 && !busy}
          canInc={children < maxChildrenTotal && adults + children < maxGuestsTotal && !busy}
          onDec={() => setCounts(rooms, adults, children - 1)}
          onInc={() => setCounts(rooms, adults, children + 1)}
        />

        {/* Rooms */}
        <StepperRow
          label="Rooms"
          icon={BedDouble}
          sub={
            roomsLeft > 0 && roomsLeft <= 5
              ? `${plural(roomsLeft, 'room')} available for these dates`
              : 'Add a room for more guests'
          }
          value={rooms}
          canDec={rooms > 1 && !busy}
          canInc={rooms < maxBookableRooms && !busy}
          onDec={() => setCounts(rooms - 1, adults, children)}
          onInc={() => setCounts(rooms + 1, adults, children)}
        />
      </div>

      {/* Request extra member / extra mattress beyond room occupancy */}
      <div className={cx(
        'mt-4 rounded-brand-lg border p-3.5 transition',
        atCapacity || adultReqActive || childReqActive
          ? 'border-primary/35 bg-primary-soft/35'
          : 'border-line bg-surface/50',
      )}>
        <p className="flex items-center gap-1.5 text-xs font-bold text-ink">
          <Info size={14} className="flex-none text-primary" />
          Need an extra member or extra bed beyond room limit?
        </p>
        <p className="mt-1 text-[11px] text-muted">
          Request an extra adult or child with the property (subject to availability
          {(extraAdultCharge > 0 || extraChildCharge > 0)
            ? ` · property rate ${[extraAdultCharge > 0 && `Adult ${adultPrice}/nt`, extraChildCharge > 0 && `Child ${money(extraChildCharge)}/nt`].filter(Boolean).join(', ')}`
            : ''}
          ).
        </p>
        <div className="mt-2.5 flex flex-wrap gap-2">
          <button
            type="button"
            aria-pressed={adultReqActive}
            onClick={() => onToggleRequest?.(EXTRA_ADULT_REQ)}
            className={cx(
              'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold transition active:scale-95',
              adultReqActive
                ? 'border-primary bg-primary text-white'
                : 'border-line bg-card text-ink hover:border-primary/50',
            )}
          >
            {adultReqActive ? <Check size={13} strokeWidth={3} /> : <Plus size={13} />}
            Request extra adult / bed
          </button>
          <button
            type="button"
            aria-pressed={childReqActive}
            onClick={() => onToggleRequest?.(EXTRA_CHILD_REQ)}
            className={cx(
              'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold transition active:scale-95',
              childReqActive
                ? 'border-primary bg-primary text-white'
                : 'border-line bg-card text-ink hover:border-primary/50',
            )}
          >
            {childReqActive ? <Check size={13} strokeWidth={3} /> : <Plus size={13} />}
            Request extra child / crib
          </button>
        </div>
      </div>
    </section>
  );
}

function StepperRow({ label, hint, sub, highlight, value, canDec, canInc, onDec, onInc }) {
  return (
    <div className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
      <div className="min-w-0 flex-1">
        <p className="flex items-baseline gap-1.5 text-[15px] font-bold text-ink">
          {label}
          {hint && <span className="text-xs font-medium text-muted">({hint})</span>}
        </p>
        <p className={cx('mt-0.5 text-xs', highlight ? 'font-semibold text-primary' : 'text-muted')}>
          {sub}
        </p>
      </div>
      <div className="flex flex-none items-center gap-2.5">
        <button
          type="button"
          aria-label={`Decrease ${label.toLowerCase()}`}
          disabled={!canDec}
          onClick={onDec}
          className="grid h-9 w-9 place-items-center rounded-full border border-line bg-card text-ink transition hover:border-primary disabled:cursor-not-allowed disabled:opacity-40 active:scale-90"
        >
          <Minus size={15} />
        </button>
        <span className="w-5 text-center text-base font-extrabold tabular-nums">{value}</span>
        <button
          type="button"
          aria-label={`Increase ${label.toLowerCase()}`}
          disabled={!canInc}
          onClick={onInc}
          className="grid h-9 w-9 place-items-center rounded-full border border-line bg-card text-ink transition hover:border-primary disabled:cursor-not-allowed disabled:opacity-40 active:scale-90"
        >
          <Plus size={15} />
        </button>
      </div>
    </div>
  );
}
