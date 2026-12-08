import { createPortal } from 'react-dom';
import { useSettings } from '../../context/SettingsContext';
import { companyAddress } from '../../lib/company';
import { dateFull, dateTime, time, duration, money, plural, titleCase } from '../../lib/format';

/** Line items of the bill — same rules as PriceBreakdown, so screen and paper always agree. */
function lineItems(b) {
  const p = b.pricing || {};
  const base = (p.baseAmount || 0) + (p.dealSavings || 0);
  const baseLabel = b.type === 'hotel'
    ? `Room charges — ${b.snapshot?.roomName || 'Room'} (${plural(b.rooms || 1, 'room')} × ${plural(b.nights || 1, 'night')})`
    : b.type === 'bus' ? `Bus fare (${plural(b.passengers?.length || 1, 'passenger')})` : `Air fare (${plural(b.passengers?.length || 1, 'passenger')})`;
  return [
    [baseLabel, base],
    p.dealSavings ? [`Hotel deal${p.dealTitle ? ` (${p.dealTitle})` : ''}`, -p.dealSavings] : null,
    p.mealPlanAmount ? [`Meal plan${b.ratePlan?.mealPlan ? ` (${b.ratePlan.mealPlan})` : ''}`, p.mealPlanAmount] : null,
    p.extraGuestAmount ? ['Extra guests', p.extraGuestAmount] : null,
    p.discount ? [`Discount${p.couponCode ? ` (${p.couponCode})` : ''}`, -p.discount] : null,
    [`Taxes${p.taxRate !== undefined ? ` (GST ${p.taxRate}%)` : ''}`, p.taxes || 0],
    p.fees ? ['Convenience fee', p.fees] : null,
  ].filter(Boolean);
}

const amount = (v) => (v < 0 ? `− ${money(-v, true)}` : money(v, true));

/**
 * A4 tax invoice for a booking. Hidden on screen; when the guest prints / saves as PDF only this is
 * printed (see `.invoice-print` in components.css), on one A4 page. Portalled to <body> so the app shell,
 * tab bar and phone-width layout never end up on paper.
 */
export function InvoicePrint({ booking: b }) {
  const { brand, company } = useSettings();
  if (!b) return null;
  const seller = company?.name ? company : null;
  const sellerAddress = companyAddress(company);
  const isHotel = b.type === 'hotel';
  const title = isHotel ? 'Hotel booking invoice' : b.type === 'bus' ? 'Bus ticket invoice' : 'Flight ticket invoice';
  const paid = b.paymentStatus === 'paid';
  const payNote = b.paymentMethod === 'at_property'
    ? (paid ? 'Paid at the property' : `Payable at the property: ${money(b.pricing?.totalAmount, true)}`)
    : `Paid online · ${titleCase(b.paymentStatus || '')}`;

  return createPortal(
    <div className="invoice-print" aria-hidden="true">
      <header className="inv-head">
        <div className="inv-brand">
          {brand.logoUrl ? <img src={brand.logoUrl} alt="" /> : <strong>{brand.appName}</strong>}
        </div>
        <div className="inv-title">
          <h1>{title}</h1>
          <p>Invoice no. <b>{b.bookingCode}</b></p>
          <p>Date {dateFull(b.createdAt)}</p>
        </div>
      </header>

      <section className="inv-parties">
        <div>
          <h3>Billed by</h3>
          <p className="inv-strong">{seller?.name || brand.appName}</p>
          {sellerAddress && <p>{sellerAddress}</p>}
          {seller?.gstin && <p>GSTIN: {seller.gstin}</p>}
          {seller?.cin && <p>CIN: {seller.cin}</p>}
          {(seller?.email || brand.supportEmail) && <p>{seller?.email || brand.supportEmail}</p>}
        </div>
        <div>
          <h3>Billed to</h3>
          <p className="inv-strong">{b.primaryGuest?.name}</p>
          {b.primaryGuest?.email && <p>{b.primaryGuest.email}</p>}
          {b.primaryGuest?.phone && <p>{b.primaryGuest.phone}</p>}
        </div>
        <div>
          <h3>Booking</h3>
          <p>Booking ID: <b>{b.bookingCode}</b></p>
          {b.pnr && <p>PNR: <b>{b.pnr}</b></p>}
          {b.ticketNo && <p>Ticket: {b.ticketNo}</p>}
          <p>Status: {titleCase(b.status || '')}</p>
          <p>Booked: {dateTime(b.createdAt)}</p>
        </div>
      </section>

      <section className="inv-trip">
        {isHotel ? (
          <>
            <p className="inv-strong">{b.snapshot?.propertyName}</p>
            <p>{[b.property?.address?.line1, b.snapshot?.city].filter(Boolean).join(', ')}</p>
            <div className="inv-grid">
              <div><span>Check-in</span><b>{dateFull(b.checkIn)}</b>{b.property?.checkInTime && <em>from {b.property.checkInTime}</em>}</div>
              <div><span>Check-out</span><b>{dateFull(b.checkOut)}</b>{b.property?.checkOutTime && <em>until {b.property.checkOutTime}</em>}</div>
              <div><span>Room</span><b>{b.snapshot?.roomName}</b>{b.ratePlan?.name && <em>{b.ratePlan.name}</em>}</div>
              <div><span>Guests</span><b>{plural(b.guests?.adults || 0, 'adult')}{b.guests?.children ? `, ${plural(b.guests.children, 'child', 'children')}` : ''}</b><em>{plural(b.rooms || 1, 'room')} · {plural(b.nights || 1, 'night')}</em></div>
            </div>
          </>
        ) : b.trip ? (
          <>
            <p className="inv-strong">{b.trip.from} to {b.trip.to}</p>
            <p>{b.trip.operator || `${b.trip.airline || ''} ${b.trip.flightNo || ''}`}{b.trip.busType || b.trip.cabin ? ` · ${b.trip.busType || titleCase(b.trip.cabin)}` : ''}</p>
            <div className="inv-grid">
              <div><span>Departure</span><b>{time(b.trip.departure)}</b><em>{dateFull(b.trip.departure)}</em></div>
              <div><span>Arrival</span><b>{time(b.trip.arrival)}</b><em>{dateFull(b.trip.arrival)}</em></div>
              <div><span>Duration</span><b>{duration(b.trip.durationMin)}</b><em>{b.trip.stops ? `${b.trip.stops} stop` : b.type === 'flight' ? 'Non-stop' : ''}</em></div>
              <div><span>Passengers</span><b>{b.passengers?.length || 0}</b><em>{b.passengers?.map((p) => p.seatNo).filter(Boolean).join(', ')}</em></div>
            </div>
            {b.trip.return && (
              <>
                <p className="inv-strong">Return: {b.trip.return.from} to {b.trip.return.to}</p>
                <p>{b.trip.return.airline} {b.trip.return.flightNo}</p>
                <div className="inv-grid">
                  <div><span>Departure</span><b>{time(b.trip.return.departure)}</b><em>{dateFull(b.trip.return.departure)}</em></div>
                  <div><span>Arrival</span><b>{time(b.trip.return.arrival)}</b><em>{dateFull(b.trip.return.arrival)}</em></div>
                  <div><span>Duration</span><b>{duration(b.trip.return.durationMin)}</b><em>{b.trip.return.stops ? `${b.trip.return.stops} stop` : 'Non-stop'}</em></div>
                </div>
              </>
            )}
          </>
        ) : null}
      </section>

      <table className="inv-table">
        <thead><tr><th>#</th><th>Description</th><th className="num">Amount</th></tr></thead>
        <tbody>
          {lineItems(b).map(([label, v], i) => (
            <tr key={label}><td>{i + 1}</td><td>{label}</td><td className="num">{amount(v)}</td></tr>
          ))}
        </tbody>
        <tfoot>
          <tr><td colSpan={2}>Total amount</td><td className="num">{money(b.pricing?.totalAmount, true)}</td></tr>
        </tfoot>
      </table>

      <div className="inv-pay">
        <p><b>Payment:</b> {payNote}</p>
        {b.cancellation?.refundAmount > 0 && <p><b>Refund:</b> {money(b.cancellation.refundAmount, true)} · {titleCase(b.cancellation.refundStatus || '')}</p>}
      </div>

      <footer className="inv-foot">
        <p>Please carry a valid government photo ID.{isHotel ? ' Check-in is subject to the property’s house rules.' : ''}</p>
        <p>{[brand.supportEmail, brand.supportPhone].filter(Boolean).join(' · ')}</p>
        <p>This is a computer-generated invoice and does not require a signature.</p>
      </footer>
    </div>,
    document.body,
  );
}
