import { formatDay, formatDateTime } from '../../utils/clock.js';
import { stamp, cancellationLine, directionsUrl } from './stayFacts.js';

/**
 * What each booking event says to whom. WhatsApp names and the ORDER of `values` must match the text approved by
 * WhatsApp (docs/WHATSAPP-TEMPLATES.md). Never put commission or payout figures in anything sent to a customer.
 *
 * `attach` = the voucher PDF that goes with it (stays only).
 */
export const ROLES = ['customer', 'vendor', 'admin'];
const ALL = ROLES;
const PARTNERS = ['vendor', 'admin'];

/** Every message this app can send: its admin-page label and who it goes to */
export const EVENTS = {
  'booking.pending': { label: 'Booking waiting for confirmation', roles: ALL },
  'booking.confirmed': { label: 'Booking confirmed', roles: ALL },
  'booking.rejected': { label: 'Booking rejected by the hotel', roles: ALL },
  'booking.cancelled': { label: 'Booking cancelled', roles: ALL },
  'booking.checkin_reminder': { label: 'Reminder the day before check-in', roles: ['customer', 'vendor'] },
  'booking.completed': { label: 'Stay completed', roles: ALL },
  'booking.refund': { label: 'Refund started', roles: ALL },
  'booking.payment_failed': { label: 'Payment failed', roles: ['customer', 'admin'] },
  'payout.processed': { label: 'Vendor payout sent', roles: PARTNERS },
  'channel.booking': { label: 'Channel manager booking', roles: PARTNERS },
  'channel.cancelled': { label: 'Channel manager cancellation', roles: PARTNERS },
  'channel.sync_failed': { label: 'Channel manager update failed', roles: PARTNERS },
  'visit.abandoned': { label: 'Reminder: looked at a stay, did not book', roles: ['customer'] },
  'booking.supplier_wait': { label: 'Paid booking waiting for the supplier (FlyShop wallet)', roles: ['customer', 'admin'] },
  'wallet.low': { label: 'FlyShop wallet is low', roles: ['admin'] },
};

const stay = (c) => [c.checkIn, c.checkOut];

const WHATSAPP = {
  'booking.pending': {
    customer: { name: 'lt_pending_customer', values: (c) => [c.guest, c.code, c.property, ...stay(c)] },
    vendor: { name: 'lt_pending_vendor', values: (c) => [c.code, c.property, c.guest, ...stay(c), c.room] },
    admin: { name: 'lt_pending_admin', values: (c) => [c.code, c.property, c.guest, ...stay(c), c.total] },
  },
  'booking.confirmed': {
    customer: {
      // flights and buses: the same facts for the traveller, one total (no supplier or markup figures, ever)
      trip: {
        name: 'lt_confirmed_trip_customer', attach: 'customer_voucher', values: (c) => [c.guest, c.kind, c.code, c.property, c.departure, c.pnr || 'Will be shared shortly', c.passengersText, c.total, c.support],
        // until WhatsApp has the text above, the approved stay text carries the journey (Property = route, Stay = departure to arrival)
        legacy: { name: 'lt_confirmed_customer', values: (c) => [c.guest, c.code, c.tripTitle, c.departure, c.arrival || '-', c.tripLine, c.total, c.support] },
      },
      name: 'lt_confirmed_customer', attach: 'customer_voucher', values: (c) => [c.guest, c.code, c.property, ...stay(c), c.room, c.total, c.support],
      // the fuller text (docs/WHATSAPP-TEMPLATES.md, "v2"); used as soon as WhatsApp has approved it, the older text until then
      upgrade: { name: 'lt_confirmed_customer_v2', values: (c) => [c.guest, c.code, c.propertyTitle, c.checkInFull, c.checkOutFull, c.directions, c.propertyPhone, c.cancelLine, c.support] },
    },
    // `c.commission` exists only in the hotel's own context; without it there is nothing truthful to send
    vendor: {
      attach: 'vendor_voucher',
      name: (c) => (c.payAtProperty ? 'lt_confirmed_vendor_pay_at_hotel' : 'lt_confirmed_vendor'),
      values: (c) => [c.code, c.property, c.guest, ...stay(c), c.room, c.total, ...(c.payAtProperty ? [c.payable] : [c.commission, c.share])],
      needs: 'commission',
      upgrade: {
        name: (c) => (c.payAtProperty ? 'lt_confirmed_vendor_pay_at_hotel_v2' : 'lt_confirmed_vendor_v2'),
        values: (c) => [c.code, c.propertyTitle, c.guest, c.guestPhone, c.checkInFull, c.checkOutFull, c.roomGuests, c.total, ...(c.payAtProperty ? [c.payable] : [c.commission, c.share])],
      },
    },
    admin: {
      // the team sees the total and how it splits: supplier (API) amount and LexaTrip's markup
      trip: {
        name: 'lt_confirmed_trip_admin', values: (c) => [c.kind, c.code, c.property, c.departure, c.guest, c.total, c.split?.api ?? '-', c.split?.markup ?? '-', c.paymentType],
        legacy: { name: 'lt_confirmed_admin', values: (c) => [c.code, c.tripTitle, c.guest, c.departure, c.arrival || '-', c.total, c.paymentType] }, // the email carries the split
      },
      api: {
        name: 'lt_confirmed_admin_api', values: (c) => [c.code, c.propertyTitle, c.guest, ...stay(c), c.total, c.split?.api, c.split?.markup, c.paymentType],
        legacy: { name: 'lt_confirmed_admin', values: (c) => [c.code, c.property, c.guest, ...stay(c), c.total, c.paymentType] }, // until its own text is approved
      },
      name: 'lt_confirmed_admin', values: (c) => [c.code, c.property, c.guest, ...stay(c), c.total, c.paymentType],
      upgrade: { name: 'lt_confirmed_admin_v2', values: (c) => [c.code, c.propertyTitle, c.guest, c.guestPhone, c.checkInFull, c.checkOutFull, c.roomGuests, c.total, c.paymentType] },
    },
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
  'booking.checkin_reminder': {
    customer: { name: 'lt_checkin_customer', values: (c) => [c.guest, c.property, c.checkIn, c.code, c.checkInTime] },
    vendor: { name: 'lt_checkin_vendor', values: (c) => [c.guest, c.property, c.checkIn, c.code, c.room] },
  },
  'booking.completed': {
    customer: { name: 'lt_completed_customer', attach: 'invoice', values: (c) => [c.guest, c.property, c.code] },
    vendor: {
      name: (c) => (c.payAtProperty ? 'lt_completed_vendor_pay_at_hotel' : 'lt_completed_vendor'),
      values: (c) => [c.code, c.property, c.total, ...(c.payAtProperty ? [c.payable] : [c.commission, c.share])],
      needs: 'commission',
    },
    admin: { name: 'lt_completed_admin', values: (c) => [c.code, c.property, c.guest, c.total] },
  },
  'booking.refund': {
    customer: { name: 'lt_refund_customer', values: (c) => [c.guest, c.refundAmount, c.code, c.support] },
    vendor: { name: 'lt_refund_vendor', values: (c) => [c.code, c.property, c.refundAmount] },
    admin: { name: 'lt_refund_admin', values: (c) => [c.code, c.guest, c.refundAmount] },
  },
  'booking.payment_failed': {
    customer: { name: 'lt_payment_failed_customer', values: (c) => [c.guest, c.code, c.property] },
    admin: { name: 'lt_payment_failed_admin', values: (c) => [c.code, c.property, c.guest, c.total] },
  },
  'payout.processed': {
    vendor: { anyType: true, name: 'lt_payout_vendor', values: (c) => [c.amount, c.reference] },
    admin: { anyType: true, name: 'lt_payout_admin', values: (c) => [c.amount, c.vendorName, c.reference] },
  },
  'channel.booking': {
    vendor: { name: 'lt_channel_vendor', values: (c) => [c.code, c.property, c.guest, ...stay(c), c.room] },
    admin: { name: 'lt_channel_admin', values: (c) => [c.code, c.property, c.channelRef, ...stay(c)] },
  },
  // the approved cancellation texts say what is needed here too
  'channel.cancelled': {
    vendor: { name: 'lt_cancelled_vendor', values: (c) => [c.code, c.property, c.guest, ...stay(c), c.room] },
    admin: { name: 'lt_cancelled_admin', values: (c) => [c.code, c.property, c.guest, 'Handled by the channel'] },
  },
  'channel.sync_failed': {
    vendor: { anyType: true, name: 'lt_sync_failed_vendor', values: (c) => [c.property, c.date] },
    admin: { anyType: true, name: 'lt_sync_failed_admin', values: (c) => [c.property, c.date, c.reason] },
  },
  // the guest is never told about the wallet: only that the ticket is being confirmed
  'booking.supplier_wait': {
    customer: { anyType: true, name: 'lt_waiting_customer', values: (c) => [c.guest, c.kind, c.code, c.property, c.support] },
    admin: { anyType: true, name: 'lt_wallet_short_admin', values: (c) => [c.code, c.kind, c.property, c.walletNeeded ?? '-', c.walletBalance ?? '-'] },
  },
  'wallet.low': {
    admin: { anyType: true, name: 'lt_wallet_low_admin', values: (c) => [c.wallet, c.balance, c.threshold] },
  },
  // MARKETING category, unlike the others
  'visit.abandoned': {
    customer: { anyType: true, name: 'lt_visit_reminder', values: (c) => [c.guest, c.property] },
  },
};

export const hasWhatsapp = (event, role) => Boolean(WHATSAPP[event]?.[role]);

// WhatsApp rejects empty variables, new lines, tabs and long runs of spaces
const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 200) || '-';

/** The approved WhatsApp message for a stay, or null when there is none to send */
export function whatsappMessage(event, role, ctx) {
  const base = WHATSAPP[event]?.[role];
  // stay texts are for stays; a flight or bus uses its own `trip` text. `api` = a stay booked through a supplier, read by the team
  const t = ctx.hotel ? (ctx.split && base?.api ? base.api : base) : (base?.anyType ? base : base?.trip);
  if (!t || (t.needs && ctx[t.needs] === undefined)) return null;
  const named = (x) => ({ templateName: typeof x.name === 'function' ? x.name(ctx) : x.name, values: x.values(ctx).map(clean) });
  const message = { ...named(t), ...(t.attach ? { attach: t.attach } : {}) };
  if (t.legacy) return { ...message, legacy: named(t.legacy) }; // flights and buses: the approved stay text stands in until their own is approved
  // the fuller text first; the sender falls back to the older approved one while WhatsApp has not approved it
  return t.upgrade ? { ...named(t.upgrade), legacy: named(t), ...(t.attach ? { attach: t.attach } : {}) } : message;
}

const esc = (v) => String(v ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

const TITLE = {
  'booking.pending': 'Booking waiting for confirmation', 'booking.confirmed': 'Booking confirmed', 'booking.rejected': 'Booking not accepted', 'booking.cancelled': 'Booking cancelled',
  'booking.checkin_reminder': 'Your stay is tomorrow', 'booking.completed': 'Stay completed', 'booking.refund': 'Refund started', 'booking.payment_failed': 'Payment failed',
  'payout.processed': 'Payout sent', 'channel.booking': 'New channel booking', 'channel.cancelled': 'Channel booking cancelled', 'channel.sync_failed': 'Channel manager update failed',
  'booking.supplier_wait': 'Payment received, ticket being confirmed', 'wallet.low': 'FlyShop wallet is low',
};
const INTRO = {
  customer: {
    'booking.pending': 'We have received your booking. We will write again as soon as it is confirmed.',
    'booking.confirmed': 'Your booking is confirmed.',
    'booking.rejected': 'We are sorry, your booking could not be accepted.',
    'booking.cancelled': 'Your booking has been cancelled.',
    'booking.checkin_reminder': 'this is a reminder that your stay starts tomorrow. Please carry a valid government photo ID.',
    'booking.completed': 'thank you for staying with us. We hope to see you again.',
    'booking.refund': 'your refund has been started. Banks usually take a few working days to show it.',
    'booking.payment_failed': 'the payment did not go through, so the booking is not confirmed. Please try booking again.',
    'booking.supplier_wait': 'we have received your payment and are confirming your booking. We will message you again as soon as it is confirmed. You do not need to pay again.',
  },
  vendor: {
    'booking.pending': 'A new booking is waiting. Please check it in your vendor panel.',
    'booking.confirmed': 'You have a new confirmed booking.',
    'booking.rejected': 'This booking has been marked as rejected. No further action is needed.',
    'booking.cancelled': 'This booking has been cancelled.',
    'booking.checkin_reminder': 'A guest is arriving tomorrow.',
    'booking.completed': 'This stay is complete. Your settlement summary is below.',
    'booking.refund': 'A refund to the guest has been started. No action is needed from you.',
    'payout.processed': 'Your payout has been processed.',
    'channel.booking': 'A booking arrived from your channel manager. Commission is as per your channel agreement.',
    'channel.cancelled': 'A channel booking has been cancelled.',
    'channel.sync_failed': 'An update to your channel manager failed. Please check your inventory page and sync again.',
  },
  admin: {
    'booking.pending': 'A booking is waiting for confirmation.',
    'booking.confirmed': 'A booking has been confirmed.',
    'booking.rejected': 'A booking was rejected. Please check the refund and help the guest if needed.',
    'booking.cancelled': 'A booking has been cancelled.',
    'booking.completed': 'A stay has been completed.',
    'booking.refund': 'A refund has been started.',
    'booking.payment_failed': 'A payment failed.',
    'payout.processed': 'A vendor payout has been marked as paid.',
    'channel.booking': 'A booking arrived from a channel manager.',
    'channel.cancelled': 'A channel booking has been cancelled.',
    'channel.sync_failed': 'A channel manager update failed.',
    'booking.supplier_wait': 'A guest has paid but the booking could not be ticketed with the supplier: the FlyShop wallet is too low. Please recharge the wallet on the FlyShop portal. The booking is kept pending and is retried automatically.',
    'wallet.low': 'The FlyShop wallet is running low. Please recharge it on the FlyShop portal (My Partner) before guests are affected.',
  },
};

export const attachmentFor = (event, role, ctx) => {
  // a bus or flight confirmation carries the guest's e-ticket; nothing else is attached for them
  if (!ctx.hotel) return event === 'booking.confirmed' && role === 'customer' ? 'customer_voucher' : undefined;
  if (event === 'booking.confirmed') return { customer: 'customer_voucher', vendor: 'vendor_voucher' }[role];
  return event === 'booking.completed' && role === 'customer' ? 'invoice' : undefined;
};

/** For the team only: how the guest's total divides between the API supplier and LexaTrip */
const splitRows = (ctx) => (ctx.split ? [['API amount (supplier)', `Rs ${ctx.split.api}`], ['LexaTrip markup', `Rs ${ctx.split.markup}`], ctx.split.other && ['Taxes and fees', `Rs ${ctx.split.other}`]] : []);

function detailRows(event, role, ctx) {
  if (event === 'payout.processed') return [role === 'admin' && ['Vendor', ctx.vendorName], ['Amount', `Rs ${ctx.amount}`], ['Reference', ctx.reference]];
  if (event === 'channel.sync_failed') return [['Property', ctx.property], ['Date', ctx.date], role === 'admin' && ['Reason', ctx.reason]];
  if (event === 'wallet.low') return [['Wallet', ctx.wallet], ['Balance', `Rs ${ctx.balance}`], ['Warning level', `Rs ${ctx.threshold}`]];
  if (event === 'booking.supplier_wait') {
    return [['Booking ID', ctx.code], role === 'admin' && ['Guest', ctx.guest], ctx.hotel ? ['Property', ctx.property] : ['Journey', ctx.property], !ctx.hotel && ['Departure', ctx.departure],
      role === 'admin' && ctx.walletNeeded !== undefined && ['Supplier amount needed', `Rs ${ctx.walletNeeded}`], role === 'admin' && ctx.walletBalance !== undefined && ['Wallet balance', `Rs ${ctx.walletBalance}`]];
  }
  const ended = event === 'booking.rejected' || event === 'booking.cancelled';
  // which amounts this message talks about
  const price = !ended && !['booking.refund', 'booking.checkin_reminder', 'channel.booking', 'channel.cancelled'].includes(event);
  const own = event === 'booking.completed' && role === 'vendor' && ctx.commission !== undefined;
  return [
    ['Booking ID', ctx.code],
    role !== 'customer' && ['Guest', ctx.guest],
    ctx.channelRef && ['Channel reference', ctx.channelRef],
    ctx.hotel ? ['Property', ctx.property] : ['Journey', ctx.property],
    ctx.hotel && ['Room', ctx.room],
    ctx.hotel ? ['Check-in', event === 'booking.checkin_reminder' && ctx.checkInTime ? `${ctx.checkIn} from ${ctx.checkInTime}` : ctx.checkIn] : ['Departure', ctx.departure],
    ctx.hotel && ['Check-out', ctx.checkOut],
    !ctx.hotel && ctx.pnr && ['PNR', ctx.pnr],
    role === 'vendor' && price && event !== 'booking.completed' && ctx.payAtProperty && ['Collect from guest', `Rs ${ctx.total}`],
    role !== 'vendor' && price && [event === 'booking.payment_failed' ? 'Amount' : ctx.payAtProperty ? 'To pay at the property' : 'Total amount', `Rs ${ctx.total}`],
    ...(role === 'admin' && price ? splitRows(ctx) : []),
    own && ['Guest total', `Rs ${ctx.total}`],
    own && !ctx.payAtProperty && ['Commission', `Rs ${ctx.commission}`],
    own && !ctx.payAtProperty && ['Your share', `Rs ${ctx.share}`],
    own && ctx.payAtProperty && ['Payable to LexaTrip', `Rs ${ctx.payable}`],
    event === 'booking.refund' && ['Refund amount', `Rs ${ctx.refundAmount}`],
    role !== 'vendor' && ended && ['Refund', ctx.refund],
    role === 'admin' && ended && ['Reason', ctx.reason],
  ];
}

/** Marketing email: always carries its own way to stop */
function reminderEmail(ctx, seller) {
  return {
    subject: `Still thinking about ${ctx.property}?`,
    html: `<div style="font-family:Arial,sans-serif;color:#14213D"><h2 style="color:#F26B1D">Still thinking about ${esc(ctx.property)}?</h2>
<p>Hello ${esc(ctx.guest)}, you were looking at this stay on LexaTrip and did not finish your booking. Rooms and prices can change.</p>
<p><a href="${esc(ctx.link)}" style="background:#F26B1D;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none">View the stay</a></p>
<p style="font-size:12px;color:#5B6478">You get this because you agreed to reminders and offers. <a href="${esc(ctx.stopLink)}">Stop these emails</a>.</p>
${seller ? `<p style="font-size:12px;color:#5B6478">${esc(seller)}</p>` : ''}</div>`,
  };
}

export function emailMessage(event, role, ctx, { seller = '' } = {}) {
  if (event === 'visit.abandoned') return reminderEmail(ctx, seller);
  if (event === 'booking.confirmed' && INTRO[role]?.[event]) return ctx.hotel ? confirmedEmail(role, ctx, seller) : tripConfirmedEmail(role, ctx, seller);
  const intro = INTRO[role]?.[event];
  if (!intro) return null;
  const rows = detailRows(event, role, ctx).filter(Boolean);
  const attach = attachmentFor(event, role, ctx);
  return {
    ...(attach ? { attach } : {}),
    subject: `${TITLE[event]} · ${ctx.code || ctx.property || ctx.vendorName || ctx.wallet}`,
    html: `<div style="font-family:Arial,sans-serif;color:#14213D"><h2 style="color:#F26B1D">${TITLE[event]}</h2>
<p>${role === 'customer' ? `Hello ${esc(ctx.guest)}, ` : ''}${intro}</p>
<table cellpadding="4">${rows.map(([k, v]) => `<tr><td style="color:#5B6478">${k}</td><td><b>${esc(v)}</b></td></tr>`).join('')}</table>
${attach ? `<p>Your ${attach === 'invoice' ? 'invoice' : 'voucher'} is attached.</p>` : ''}
${role === 'customer' ? `<p>For help, contact ${esc(ctx.support)}.</p>` : ''}${seller ? `<p style="font-size:12px;color:#5B6478">${esc(seller)}</p>` : ''}</div>`,
  };
}

/**
 * For the LexaTrip team only: how the guest's total divides on a supplier (API) booking. Never add this to a customer's
 * or hotel's context. `other` = what is left (taxes, fees), shown only when it is more than rounding.
 */
export function apiSplit(record, total) {
  if (record?.supplierCost == null) return {};
  const api = Number(record.supplierCost) || 0;
  const markup = Number(record.commission?.amount) || 0;
  const rest = Math.round((Number(total) - api - markup) * 100) / 100;
  return { split: { api: money(api), markup: money(markup), other: Math.abs(rest) > 0.5 ? money(rest) : '' } };
}

/** The hotel's own figures, from the record made at confirmation */
export const vendorMoney = (financials, total) => (financials?.resolvedAt
  ? { commission: money(financials.commissionAmount), share: money(financials.vendorNetAmount), payable: money(Math.round((total - financials.vendorNetAmount) * 100) / 100) }
  : {});

export const money = (n) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(Number(n) || 0);
const day = (d) => (d ? formatDay(d, { day: 'numeric', month: 'short', year: 'numeric' }) : '-');

/** Everything a message may mention. Deliberately holds no commission or payout figure. */
export function bookingContext(b, { guestName, support, checkInTime, property }) {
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
    property: hotel ? b.snapshot?.propertyName : `${b.trip?.from} → ${b.trip?.to}${b.trip?.return ? ` → ${b.trip.from} (round trip)` : ''}`,
    room: hotel ? `${b.snapshot?.roomName} x ${b.rooms || 1}` : '',
    checkIn: day(b.checkIn),
    checkOut: day(b.checkOut),
    departure: b.trip?.departure ? formatDateTime(b.trip.departure) : '-',
    // flights and buses
    kind: hotel ? 'stay' : b.type,
    tripTitle: hotel ? '' : `${b.type === 'flight' ? 'Flight' : 'Bus'}: ${b.trip?.from} → ${b.trip?.to}${b.trip?.return ? ' and back' : ''}`,
    tripLine: hotel ? '' : [b.trip?.airline || b.trip?.operator, b.trip?.flightNo || b.trip?.busType, plural((b.passengers || []).length || 1, 'traveller'), b.pnr && `PNR ${b.pnr}`].filter(Boolean).join(' · '),
    carrier: hotel ? '' : [b.trip?.airline || b.trip?.operator, b.trip?.flightNo].filter(Boolean).join(' · '),
    arrival: b.trip?.arrival ? formatDateTime(b.trip.arrival) : '',
    returnDeparture: b.trip?.return?.departure ? formatDateTime(b.trip.return.departure) : '',
    passengersText: hotel ? '' : (b.passengers || []).map((p) => p.fullName).filter(Boolean).join(', ') || b.primaryGuest?.name || guestName || 'Guest',
    guestPhone: b.primaryGuest?.phone || 'Not given',
    pnr: b.pnr,
    total: money(b.pricing?.totalAmount),
    payAtProperty,
    paymentType: payAtProperty ? 'Pay at hotel' : 'Paid online',
    refund,
    reason: b.cancellation?.reason || 'Not given',
    support: support || 'our support team',
    refundAmount: money(refunded),
    checkInTime: checkInTime || property?.checkInTime || '14:00',
    channelRef: b.channelBookingRef,
    ...(hotel ? stayFacts(b, property) : {}),
  };
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** What a confirmation tells about the stay itself: times, place, phone, cancellation, who is coming */
function stayFacts(b, property) {
  const adults = b.guests?.adults || 0;
  const children = b.guests?.children || 0;
  const guests = [plural(adults, 'adult'), children ? plural(children, 'child') : null].filter(Boolean).join(', ');
  const rooms = b.rooms || 1;
  return {
    propertyTitle: [b.snapshot?.propertyName, b.snapshot?.city].filter(Boolean).join(', '),
    checkInFull: stamp(b.checkIn, property?.checkInTime || '14:00'),
    checkOutFull: stamp(b.checkOut, property?.checkOutTime || '11:00'),
    directions: directionsUrl(property, b.snapshot) || 'Not available',
    propertyPhone: property?.contact?.phone || 'Not available',
    cancelLine: cancellationLine(b, property),
    guestPhone: b.primaryGuest?.phone || 'Not given',
    guestsText: guests,
    roomGuests: `${b.snapshot?.roomName} x ${rooms} (${guests})`,
    nights: b.nights || 1,
    mealPlan: b.ratePlan?.mealPlan,
  };
}

/**
 * The confirmation email for a stay, in the familiar booking-site layout: greeting, one clear "confirmed", then the
 * facts a guest needs on arrival. Partners get the same card plus the guest and their own figures.
 */
function confirmedEmail(role, ctx, seller) {
  const customer = role === 'customer';
  const vendor = role === 'vendor';
  const own = vendor && ctx.commission !== undefined;
  const rows = [
    ['Booking ID', ctx.code],
    ['Property', ctx.propertyTitle || ctx.property],
    !customer && ['Guest', `${ctx.guest}${ctx.guestPhone && ctx.guestPhone !== 'Not given' ? ` · ${ctx.guestPhone}` : ''}`],
    ['Check-in', ctx.checkInFull],
    ['Check-out', ctx.checkOutFull],
    ['Room', ctx.roomGuests],
    customer && ctx.propertyPhone !== 'Not available' && ['Property phone', ctx.propertyPhone],
    !vendor && [ctx.payAtProperty ? 'To pay at the property' : role === 'admin' && ctx.split ? 'Guest paid (total)' : 'Total amount', `Rs ${ctx.total}`],
    ...(role === 'admin' ? splitRows(ctx) : []),
    role === 'admin' && ['Payment', ctx.paymentType],
    vendor && [ctx.payAtProperty ? 'Collect from the guest' : 'Guest total', `Rs ${ctx.total}`],
    own && !ctx.payAtProperty && ['Commission', `Rs ${ctx.commission}`],
    own && !ctx.payAtProperty && ['Your share', `Rs ${ctx.share}`],
    own && ctx.payAtProperty && ['Payable to LexaTrip', `Rs ${ctx.payable}`],
    customer && ['Cancellation policy', ctx.cancelLine],
  ].filter(Boolean);
  const maps = ctx.directions && ctx.directions !== 'Not available'
    ? `<p style="margin:18px 0 0"><a href="${esc(ctx.directions)}" style="background:#F26B1D;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:bold">Property directions</a></p>` : '';
  const lead = customer
    ? `<p style="margin:0 0 6px;font-size:16px">Dear <b>${esc(ctx.guest)}</b>,</p><p style="margin:0 0 16px">Thank you for booking your stay with LexaTrip. Your booking is <b style="color:#15803D">confirmed</b>. Your voucher is attached.</p>`
    : `<p style="margin:0 0 16px">${role === 'vendor' ? 'You have a new confirmed booking.' : 'A booking has been confirmed.'}${attachmentFor('booking.confirmed', role, ctx) ? ' The voucher is attached.' : ''}</p>`;
  return {
    attach: attachmentFor('booking.confirmed', role, ctx),
    subject: `${customer ? 'Booking confirmed' : 'New confirmed booking'} · ${ctx.code} · ${ctx.property}`,
    html: confirmedCard({ lead, rows, extra: maps, tail: customer ? `<p style="margin:18px 0 0;font-size:13px">Manage your booking any time in <b>My Bookings</b> on LexaTrip. For help, contact ${esc(ctx.support)}.</p><p style="margin:14px 0 0">We wish you a comfortable stay.<br><b>Team LexaTrip</b></p>` : '', seller }),
  };
}

/** The shared "Booking confirmed" card: dark header, a table of facts, then whatever the caller adds */
function confirmedCard({ lead, rows, extra = '', tail = '', seller }) {
  const cell = 'padding:9px 0;border-bottom:1px solid #E6E8EE;vertical-align:top';
  return `<div style="font-family:Arial,sans-serif;color:#14213D;max-width:600px;margin:auto;border:1px solid #E6E8EE;border-radius:10px;overflow:hidden">
<div style="background:#14213D;color:#fff;padding:16px 24px;font-size:18px;font-weight:bold">Booking confirmed</div>
<div style="padding:24px">${lead}
<table cellpadding="0" cellspacing="0" style="width:100%;font-size:14px">${rows.map(([k, v]) => `<tr><td style="${cell};color:#5B6478;width:38%;padding-right:12px">${k}</td><td style="${cell}"><b>${esc(v)}</b></td></tr>`).join('')}</table>
${extra}
${tail}
${seller ? `<p style="font-size:12px;color:#5B6478;margin-top:20px">${esc(seller)}</p>` : ''}</div></div>`;
}

/**
 * The same card for a flight or bus. The traveller sees one total; the team also sees the API amount and LexaTrip's
 * markup (ctx.split exists only in the team's copy).
 */
function tripConfirmedEmail(role, ctx, seller) {
  const customer = role === 'customer';
  const admin = role === 'admin';
  const flight = ctx.kind === 'flight';
  const rows = [
    ['Booking ID', ctx.code],
    ['Journey', ctx.property],
    ctx.carrier && [flight ? 'Airline and flight' : 'Operator', ctx.carrier],
    ['Departure', ctx.departure],
    ctx.arrival && ['Arrival', ctx.arrival],
    ctx.returnDeparture && ['Return departure', ctx.returnDeparture],
    ctx.pnr && ['PNR', ctx.pnr],
    ['Passengers', ctx.passengersText],
    !customer && ['Booked by', `${ctx.guest}${ctx.guestPhone && ctx.guestPhone !== 'Not given' ? ` · ${ctx.guestPhone}` : ''}`],
    [admin && ctx.split ? 'Guest paid (total)' : 'Total amount', `Rs ${ctx.total}`],
    ...(admin ? splitRows(ctx) : []),
    admin && ['Payment', ctx.paymentType],
  ].filter(Boolean);
  const lead = customer
    ? `<p style="margin:0 0 6px;font-size:16px">Dear <b>${esc(ctx.guest)}</b>,</p><p style="margin:0 0 16px">Thank you for booking your ${esc(ctx.kind)} with LexaTrip. Your booking is <b style="color:#15803D">confirmed</b>. Your e-ticket${flight ? ' and invoice are' : ' is'} attached.</p>`
    : `<p style="margin:0 0 16px">A ${esc(ctx.kind)} booking has been confirmed.</p>`;
  return {
    attach: attachmentFor('booking.confirmed', role, ctx),
    // a flight has no later "completed" step, so the invoice travels with the e-ticket (email only)
    ...(customer && flight ? { attachMore: ['invoice'] } : {}),
    subject: `${customer ? 'Booking confirmed' : `New confirmed ${ctx.kind} booking`} · ${ctx.code} · ${ctx.property}`,
    html: confirmedCard({
      lead, rows, seller,
      tail: customer ? `<p style="margin:18px 0 0;font-size:13px">Please carry a valid government photo ID. Manage your booking any time in <b>My Bookings</b> on LexaTrip. For help, contact ${esc(ctx.support)}.</p><p style="margin:14px 0 0">Have a safe journey.<br><b>Team LexaTrip</b></p>` : '',
    }),
  };
}
