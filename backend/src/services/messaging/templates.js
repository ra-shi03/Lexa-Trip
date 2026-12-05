import { formatDay, formatDateTime } from '../../utils/clock.js';

/**
 * What each booking event says to whom. WhatsApp names and the ORDER of `values` must match the text approved by
 * WhatsApp (docs/WHATSAPP-TEMPLATES.md). Never put commission or payout figures in anything sent to a customer.
 *
 * `attach` = the voucher PDF that goes with it (stays only).
 */
export const BOOKING_EVENTS = {
  'booking.pending': 'Booking waiting for confirmation',
  'booking.confirmed': 'Booking confirmed',
  'booking.rejected': 'Booking rejected by the hotel',
  'booking.cancelled': 'Booking cancelled',
};
export const ROLES = ['customer', 'vendor', 'admin'];

const stay = (c) => [c.checkIn, c.checkOut];

const WHATSAPP = {
  'booking.pending': {
    customer: { name: 'lt_pending_customer', values: (c) => [c.guest, c.code, c.property, ...stay(c)] },
    vendor: { name: 'lt_pending_vendor', values: (c) => [c.code, c.property, c.guest, ...stay(c), c.room] },
    admin: { name: 'lt_pending_admin', values: (c) => [c.code, c.property, c.guest, ...stay(c), c.total] },
  },
  'booking.confirmed': {
    customer: { name: 'lt_confirmed_customer', attach: 'customer_voucher', values: (c) => [c.guest, c.code, c.property, ...stay(c), c.room, c.total, c.support] },
    // `c.commission` exists only in the hotel's own context; without it there is nothing truthful to send
    vendor: {
      attach: 'vendor_voucher',
      name: (c) => (c.payAtProperty ? 'lt_confirmed_vendor_pay_at_hotel' : 'lt_confirmed_vendor'),
      values: (c) => [c.code, c.property, c.guest, ...stay(c), c.room, c.total, ...(c.payAtProperty ? [c.payable] : [c.commission, c.share])],
      needs: 'commission',
    },
    admin: { name: 'lt_confirmed_admin', values: (c) => [c.code, c.property, c.guest, ...stay(c), c.total, c.paymentType] },
  },
  'booking.rejected': {
    customer: { name: 'lt_rejected_customer', values: (c) => [c.guest, c.property, c.code, ...stay(c), c.refund, c.support] },
    vendor: { name: 'lt_rejected_vendor', values: (c) => [c.code, c.property, ...stay(c)] },
    admin: { name: 'lt_rejected_admin', values: (c) => [c.code, c.property, c.guest, c.reason] },
  },
  'booking.cancelled': {
    customer: { name: 'lt_cancelled_customer', values: (c) => [c.guest, c.code, c.property, ...stay(c), c.refund, c.support] },
    vendor: { name: 'lt_cancelled_vendor', values: (c) => [c.code, c.property, c.guest, ...stay(c), c.room] },
    admin: { name: 'lt_cancelled_admin', values: (c) => [c.code, c.property, c.guest, c.refund] },
  },
};

// WhatsApp rejects empty variables, new lines, tabs and long runs of spaces
const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 200) || '-';

/** The approved WhatsApp message for a stay, or null when there is none to send */
export function whatsappMessage(event, role, ctx) {
  const t = ctx.hotel ? WHATSAPP[event]?.[role] : null; // the approved texts are about stays only
  if (!t || (t.needs && ctx[t.needs] === undefined)) return null;
  return { templateName: typeof t.name === 'function' ? t.name(ctx) : t.name, values: t.values(ctx).map(clean), ...(t.attach ? { attach: t.attach } : {}) };
}

const esc = (v) => String(v ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

const TITLE = { 'booking.pending': 'Booking waiting for confirmation', 'booking.confirmed': 'Booking confirmed', 'booking.rejected': 'Booking not accepted', 'booking.cancelled': 'Booking cancelled' };
const INTRO = {
  customer: {
    'booking.pending': 'We have received your booking. We will write again as soon as it is confirmed.',
    'booking.confirmed': 'Your booking is confirmed.',
    'booking.rejected': 'We are sorry, your booking could not be accepted.',
    'booking.cancelled': 'Your booking has been cancelled.',
  },
  vendor: {
    'booking.pending': 'A new booking is waiting. Please check it in your vendor panel.',
    'booking.confirmed': 'You have a new confirmed booking.',
    'booking.rejected': 'This booking has been marked as rejected. No further action is needed.',
    'booking.cancelled': 'This booking has been cancelled.',
  },
  admin: {
    'booking.pending': 'A booking is waiting for confirmation.',
    'booking.confirmed': 'A booking has been confirmed.',
    'booking.rejected': 'A booking was rejected. Please check the refund and help the guest if needed.',
    'booking.cancelled': 'A booking has been cancelled.',
  },
};

export const attachmentFor = (event, role, ctx) => (event === 'booking.confirmed' && ctx.hotel ? { customer: 'customer_voucher', vendor: 'vendor_voucher' }[role] : undefined);

export function emailMessage(event, role, ctx, { seller = '' } = {}) {
  const ended = event === 'booking.rejected' || event === 'booking.cancelled';
  const rows = [
    ['Booking ID', ctx.code],
    role !== 'customer' && ['Guest', ctx.guest],
    ctx.hotel ? ['Property', ctx.property] : ['Journey', ctx.property],
    ctx.hotel && ['Room', ctx.room],
    ctx.hotel ? ['Check-in', ctx.checkIn] : ['Departure', ctx.departure],
    ctx.hotel && ['Check-out', ctx.checkOut],
    !ctx.hotel && ctx.pnr && ['PNR', ctx.pnr],
    role === 'vendor' && !ended && ctx.payAtProperty && ['Collect from guest', `Rs ${ctx.total}`],
    role !== 'vendor' && !ended && [ctx.payAtProperty ? 'To pay at the property' : 'Total amount', `Rs ${ctx.total}`],
    role !== 'vendor' && ended && ['Refund', ctx.refund],
    role === 'admin' && ended && ['Reason', ctx.reason],
  ].filter(Boolean);
  const attach = attachmentFor(event, role, ctx);
  return {
    ...(attach ? { attach } : {}),
    subject: `${TITLE[event]} · ${ctx.code}`,
    html: `<div style="font-family:Arial,sans-serif;color:#14213D"><h2 style="color:#F26B1D">${TITLE[event]}</h2>
<p>${role === 'customer' ? `Hello ${esc(ctx.guest)}, ` : ''}${INTRO[role][event]}</p>
<table cellpadding="4">${rows.map(([k, v]) => `<tr><td style="color:#5B6478">${k}</td><td><b>${esc(v)}</b></td></tr>`).join('')}</table>
${attach ? '<p>Your voucher is attached.</p>' : ''}
${role === 'customer' ? `<p>For help, contact ${esc(ctx.support)}.</p>` : ''}${seller ? `<p style="font-size:12px;color:#5B6478">${esc(seller)}</p>` : ''}</div>`,
  };
}

/** The hotel's own figures, from the record made at confirmation */
export const vendorMoney = (financials, total) => (financials?.resolvedAt
  ? { commission: money(financials.commissionAmount), share: money(financials.vendorNetAmount), payable: money(Math.round((total - financials.vendorNetAmount) * 100) / 100) }
  : {});

const money = (n) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(Number(n) || 0);
const day = (d) => (d ? formatDay(d, { day: 'numeric', month: 'short', year: 'numeric' }) : '-');

/** Everything a message may mention. Deliberately holds no commission or payout figure. */
export function bookingContext(b, { guestName, support }) {
  const hotel = b.type === 'hotel';
  const refunded = Number(b.cancellation?.refundAmount) || 0;
  const payAtProperty = b.paymentMethod === 'at_property';
  let refund = 'No refund as per policy';
  if (refunded > 0) refund = `Rs ${money(refunded)}`;
  else if (payAtProperty) refund = 'Not applicable (pay at hotel)';
  return {
    hotel,
    code: b.bookingCode,
    guest: b.primaryGuest?.name || guestName || 'Guest',
    property: hotel ? b.snapshot?.propertyName : `${b.trip?.from} → ${b.trip?.to}`,
    room: hotel ? `${b.snapshot?.roomName} x ${b.rooms || 1}` : '',
    checkIn: day(b.checkIn),
    checkOut: day(b.checkOut),
    departure: b.trip?.departure ? formatDateTime(b.trip.departure) : '-',
    pnr: b.pnr,
    total: money(b.pricing?.totalAmount),
    payAtProperty,
    paymentType: payAtProperty ? 'Pay at hotel' : 'Paid online',
    refund,
    reason: b.cancellation?.reason || 'Not given',
    support: support || 'our support team',
  };
}
