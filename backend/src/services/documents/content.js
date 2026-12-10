import { formatDay, formatDateTime } from '../../utils/clock.js';
import { round2 } from '../../utils/helpers.js';
import { MEAL_PLANS } from '../../constants/enums.js';
import { sellerLine } from '../company.service.js';
import { env } from '../../config/env.js';
import { freeWindowClosed, closedLine } from '../messaging/stayFacts.js';

/**
 * What each PDF says, as plain data: { title, meta, sections: [{ heading, rows: [[label, value, bold?]] }], notes }.
 * Customer documents are built without ever reading commission or vendor figures.
 */
const money = (n) => `${n < 0 ? '- ' : ''}Rs ${new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(Number(n) || 0))}`;
const day = (d) => formatDay(d);
// website and app bookings are both shown as the LexaTrip app (client's wording)
const SOURCE = { app: 'LexaTrip app', web: 'LexaTrip app', channel: 'Channel manager', admin: 'Admin' };

function cancellationText(b, policy = {}) {
  if (b.ratePlan?.refundable === false) return 'Non-refundable rate.';
  if (policy.type === 'supplier') return b.supplierTrail?.terms || 'As per the rate booked.';
  if (policy.type === 'non_refundable') return 'Non-refundable.';
  if (freeWindowClosed(b, { ...b.property, cancellationPolicy: policy })) return closedLine({ cancellationPolicy: policy });
  const hours = policy.freeCancellationHours ?? 24;
  const after = policy.type === 'partial' ? `${policy.penaltyPercent || 0}% of the amount is charged` : 'the first night is charged';
  return `Free cancellation until ${hours} hours before check-in; after that ${after}.`;
}

function paymentText(b) {
  const atHotel = b.paymentMethod === 'at_property';
  if (b.paymentStatus === 'paid') return atHotel ? 'Paid at the hotel' : 'Paid online';
  if (atHotel) return `Pay at hotel: ${money(b.pricing.totalAmount)} to be paid`;
  return String(b.paymentStatus || '').replace('_', ' ');
}

const stayRows = (b, p) => [
  ['Property', b.snapshot?.propertyName, true],
  ['Address', [...new Set([p?.address?.line1, p?.address?.area, b.snapshot?.city].filter(Boolean))].join(', ')],
  ['Room type', `${b.snapshot?.roomName} x ${b.rooms || 1}`],
  ['Meal plan', MEAL_PLANS[b.ratePlan?.mealPlan] || b.ratePlan?.mealPlan],
  ['Rate plan', b.ratePlan?.refundable === false ? 'Non-refundable' : 'Refundable as per policy'],
  ['Check-in', `${day(b.checkIn)}${p?.checkInTime ? ` from ${p.checkInTime}` : ''}`, true],
  ['Check-out', `${day(b.checkOut)}${p?.checkOutTime ? ` until ${p.checkOutTime}` : ''}`, true],
  ['Nights', b.nights],
];

const guestRows = (b) => [
  ['Name', b.primaryGuest?.name, true],
  ['Phone', b.primaryGuest?.phone],
  ['Guests', `${b.guests?.adults || 0} adult(s), ${b.guests?.children || 0} child(ren)`],
  ['Special requests', b.specialRequests],
];

function chargeRows(b) {
  const p = b.pricing || {};
  return [
    p.baseAmount !== undefined && ['Room charges', money(p.baseAmount)],
    p.mealPlanAmount ? ['Meal plan', money(p.mealPlanAmount)] : null,
    p.extraGuestAmount ? ['Extra guests', money(p.extraGuestAmount)] : null,
    p.discount ? [`Discount${p.couponCode ? ` (${p.couponCode})` : ''}`, money(-p.discount)] : null,
    ['GST', money(p.taxes || 0)],
    p.fees ? ['Convenience fee', money(p.fees)] : null,
    ['Total', money(p.totalAmount), true],
  ].filter(Boolean);
}

/** What the hotel earns. Reads the record made at confirmation. */
function vendorMoneyRows(b) {
  const f = b.financials;
  if (!f?.resolvedAt) return [['Commission', 'As per channel agreement']];
  const p = b.pricing;
  const atHotel = b.paymentMethod === 'at_property';
  const label = `Commission${f.commissionPercent != null ? ` (${f.commissionPercent}%)` : ''}`;
  if (b.status === 'cancelled') {
    return [
      ['Cancellation charge', money(b.cancellation?.penaltyAmount || 0)],
      ['Commission on that charge', money(b.commission?.amount || 0)],
      ['Your final amount', money(b.vendorPayoutAmount || 0), true],
    ];
  }
  const rows = [
    [atHotel ? 'To collect from the guest' : 'Total paid by guest', money(p.totalAmount)],
    ['Less: GST', money(-f.taxAmount)],
    p.fees ? ['Less: convenience fee', money(-p.fees)] : null,
    [`Less: ${label.toLowerCase()}`, money(-f.commissionAmount)],
    ['Your net amount', money(f.vendorNetAmount), true],
  ].filter(Boolean);
  if (atHotel) rows.push(['Payable by you to LexaTrip', money(round2(p.totalAmount - f.vendorNetAmount)), true]);
  return rows;
}

export function documentContent(kind, b, { brand, company }) {
  const p = b.property;
  const cancelled = b.status === 'cancelled';
  const refund = Number(b.cancellation?.refundAmount) || 0;
  const support = [brand.supportPhone, brand.supportEmail].filter(Boolean).join(' · ');
  const meta = [
    ['Booking ID', b.bookingCode],
    ['Booked on', formatDateTime(b.createdAt)],
    kind === 'vendor_voucher' && ['Source', SOURCE[b.source] || b.source],
    ['Payment', paymentText(b)],
  ].filter(Boolean);
  const cancelledRows = cancelled ? [{ heading: 'Cancellation', rows: [['Cancelled on', formatDateTime(b.cancellation?.requestedAt || b.updatedAt)], kind !== 'vendor_voucher' && ['Refund', refund ? money(refund) : 'No refund', true]].filter(Boolean) }] : [];
  const seller = sellerLine(company) || brand.appName;
  const common = { brandName: brand.appName, logoUrl: brand.logoUrl, cancelled, support, seller };

  if (kind === 'invoice') return stayInvoice(b, { brand, company, common, cancelledRows });
  if (kind === 'vendor_voucher') {
    return {
      ...common,
      title: 'Vendor Booking Voucher',
      meta,
      sections: [
        { heading: 'Stay', rows: stayRows(b, p) },
        { heading: 'Guest', rows: guestRows(b) },
        { heading: 'Cancellation policy', rows: [['Policy', cancellationText(b, p?.cancellationPolicy)]] },
        { heading: 'Guest charges', rows: chargeRows(b) },
        { heading: 'Your earnings', rows: vendorMoneyRows(b) },
        ...cancelledRows,
      ],
      notes: ['Payouts are made as per your agreement with LexaTrip.'],
    };
  }
  return guestVoucher(b, { brand, company, common });
}

const inr = (n) => `INR ${new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(n) || 0)}`;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const sentence = (t) => (/[.!?]$/.test(t) ? t : `${t}.`);

/** The support details printed at the foot of the voucher and the invoice */
function supportBlock(brand) {
  // a bare domain is printed as www.…; a development address is never printed on a document
  const host = String(env.siteUrl || '').replace(/^https?:\/\//, '').replace(/\/$/, '');
  const website = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i.test(host) ? `www.${host.replace(/^www\./i, '')}` : 'www.lexatrip.com';
  return { email: brand.supportEmail || 'support@lexatrip.com', phone: brand.supportPhone, website };
}

/** The guest's invoice, drawn in the same frame as the voucher. Never reads commission or supplier figures. */
function stayInvoice(b, { brand, company, common, cancelledRows }) {
  const filled = (rows) => rows.filter(([, v]) => v);
  const guests = (b.guests?.adults || 0) + (b.guests?.children || 0);
  const vday = (d) => day(d).replace(/(\w+),\s(\d{4})/, '$1 $2');
  return {
    ...common,
    layout: 'voucher',
    variant: 'invoice',
    title: 'Booking Invoice',
    subtitle: 'HOTEL RESERVATION • GUEST COPY',
    code: b.bookingCode,
    bookedOn: formatDateTime(b.createdAt, { day: 'numeric', month: 'short', year: 'numeric' }),
    billedBy: {
      name: company.name || brand.appName,
      lines: filled([['Address', [company.address, company.state, company.pincode].filter(Boolean).join(', ')], ['GSTIN', company.gstin], ['CIN', company.cin]]),
    },
    billedTo: { name: b.primaryGuest?.name || 'Guest', lines: filled([['Phone', b.primaryGuest?.phone], ['Email', b.primaryGuest?.email]]) },
    property: b.snapshot?.propertyName,
    room: `${b.snapshot?.roomName} x ${b.rooms || 1}`,
    stayGrid: [
      { title: 'STAY', value: plural(b.nights || 1, 'Night'), sub: plural(b.rooms || 1, 'Room') },
      { title: 'CHECK-IN', value: vday(b.checkIn), sub: '' },
      { title: 'CHECK-OUT', value: vday(b.checkOut), sub: '' },
      { title: 'GUESTS', value: plural(guests, 'Guest'), sub: '' },
    ],
    charges: chargeRows(b),
    payment: paymentText(b).replace(/^./, (c) => c.toUpperCase()),
    cancellation: cancelledRows[0]?.rows || [],
    note: 'This is a computer-generated invoice and does not require a signature.',
    support: supportBlock(brand),
  };
}

/** The guest's two-page voucher: the booking, then the policies. Never reads commission or supplier figures. */
function guestVoucher(b, { brand, common }) {
  const p = b.property;
  const rooms = b.rooms || 1;
  const adults = b.guests?.adults || 0;
  const children = b.guests?.children || 0;
  const guests = adults + children;
  const people = [plural(adults, 'Adult'), children ? plural(children, 'Child') : null].filter(Boolean).join(' • ');
  const refundable = b.ratePlan?.refundable !== false;
  const inTime = p?.checkInTime || '14:00';
  const outTime = p?.checkOutTime || '11:00';
  const state = p?.address?.state;
  const location = [b.snapshot?.city, state?.name, state?.country || 'India'].filter(Boolean).join(', ');
  const meal = MEAL_PLANS[b.ratePlan?.mealPlan] || b.ratePlan?.mealPlan;
  const atHotel = b.paymentMethod === 'at_property';
  const total = b.pricing?.totalAmount;
  const rules = [...(p?.houseRules || []), p?.petPolicy, p?.childPolicy].filter(Boolean).map(sentence);
  const hours = p?.cancellationPolicy?.freeCancellationHours ?? 24;
  const policies = [
    ['Cancellation policy', refundable
      ? cancellationText(b, p?.cancellationPolicy)
      : 'The booked rate is NON-REFUNDABLE. A standard cancellation refund is not available under this rate. Any exception or waiver requires written approval from LexaTrip and the hotel.'],
    ['Modification policy', 'Changes to guest name, dates, room category, occupancy or stay duration are subject to hotel approval and availability. Additional charges may apply. A change is confirmed only after written confirmation.'],
    ['No-show & early departure', refundable
      ? `If the guest does not arrive on the check-in date or leaves before the booked check-out date, the charges in the cancellation policy (free cancellation up to ${hours} hours before check-in) apply.`
      : 'If the guest does not arrive on the check-in date or leaves before the booked check-out date, refund eligibility is governed by the non-refundable rate and the booking terms.'],
    ['Check-in & check-out', `Check-in: ${inTime}. Check-out: ${outTime}. Carry valid government-issued photo identification for all guests. Early check-in and late check-out are subject to hotel availability and may involve extra charges.`],
    ['Guests & extra charges', `The reservation is for ${people.replace(' • ', ' and ').toLowerCase()}. Any extra bed, additional person, meal, food, beverage, activity, tax or service not expressly included may be charged directly by the hotel.`],
    rules.length && ['Hotel rules', rules.join(' ')],
  ].filter(Boolean);
  const stay = (title, value, sub) => ({ title, value, sub });
  const vday = (d) => day(d).replace(/(\w+),\s(\d{4})/, '$1 $2'); // "Sat, 15 Aug 2026"

  return {
    ...common,
    layout: 'voucher',
    title: 'Booking Voucher',
    subtitle: 'HOTEL RESERVATION • GUEST COPY',
    code: b.bookingCode,
    bookedOn: formatDateTime(b.createdAt, { day: 'numeric', month: 'short', year: 'numeric' }),
    property: b.snapshot?.propertyName,
    location,
    status: b.status === 'cancelled' ? 'CANCELLED' : 'CONFIRMED',
    stayGrid: [
      stay('STAY', plural(b.nights || 1, 'Night'), plural(rooms, 'Room')),
      stay('CHECK-IN', vday(b.checkIn), `After ${inTime}`),
      stay('CHECK-OUT', vday(b.checkOut), `Before ${outTime}`),
      stay('GUESTS', plural(guests, 'Guest'), people),
    ],
    guest: { name: b.primaryGuest?.name, detail: people, contact: [b.primaryGuest?.phone, b.primaryGuest?.email].filter(Boolean).join(' · ') || 'Not provided' },
    room: { name: b.snapshot?.roomName, detail: plural(rooms, 'Room'), meal: meal || '' },
    payment: {
      total: inr(total),
      totalLabel: atHotel ? 'Amount to pay at the hotel' : 'Total amount',
      arrangement: paymentText(b).replace(/^./, (c) => c.toUpperCase()),
      note: 'Any extras not included in the booking are payable directly to the hotel.',
    },
    inclusions: [
      meal && `${meal} (as per booked rate plan)`,
      !refundable ? 'Non-refundable rate' : freeWindowClosed(b, p) ? null : 'Free cancellation as per the cancellation policy',
      b.specialRequests && `Special request: ${b.specialRequests}`,
    ].filter(Boolean),
    policies,
    support: supportBlock(brand),
  };
}
