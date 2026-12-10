import { formatDay, formatDateTime } from '../../utils/clock.js';
import { round2 } from '../../utils/helpers.js';
import { MEAL_PLANS } from '../../constants/enums.js';
import { sellerLine } from '../company.service.js';
import { env } from '../../config/env.js';
import { clockLabel, freeUntilParts, freeWindowClosed, closedLine } from '../messaging/stayFacts.js';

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

  if (kind === 'invoice') {
    return {
      ...common,
      title: 'Booking Invoice',
      meta,
      sections: [
        { heading: 'Billed by', rows: [['Name', company.name || brand.appName, true], ['Address', [company.address, company.state, company.pincode].filter(Boolean).join(', ')], ['GSTIN', company.gstin], ['CIN', company.cin]] },
        { heading: 'Billed to', rows: [['Name', b.primaryGuest?.name, true], ['Email', b.primaryGuest?.email], ['Phone', b.primaryGuest?.phone]] },
        { heading: 'Stay', rows: [['Property', b.snapshot?.propertyName], ['Room', `${b.snapshot?.roomName} x ${b.rooms || 1}`], ['Dates', `${day(b.checkIn)} to ${day(b.checkOut)} (${b.nights} night(s))`]] },
        { heading: 'Amount', rows: chargeRows(b) },
        ...cancelledRows,
      ],
      notes: [`This is a computer-generated invoice and does not require a signature.`, websiteName()],
    };
  }
  if (kind === 'vendor_voucher') {
    return { ...stayVoucher(b, { brand, common, audience: 'vendor' }), earnings: vendorMoneyRows(b), notes: ['Payouts are made as per your agreement with LexaTrip.'] };
  }
  return stayVoucher(b, { brand, common, audience: 'customer' });
}

const inr = (n) => `INR ${new Intl.NumberFormat('en-IN', { minimumFractionDigits: Number.isInteger(Number(n)) ? 0 : 2, maximumFractionDigits: 2 }).format(Number(n) || 0)}`;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const sentence = (t) => (/[.!?]$/.test(t) ? t : `${t}.`);
const GROUPS = { general: 'General services', room: 'Room amenities', food: 'Food and drinks', wellness: 'Health and wellness', business: 'Business facilities', family: 'Family and kids', accessibility: 'Accessibility', safety: 'Safety and security' };

/** The address printed on documents: a bare domain is shown as www.…; a development address is never printed */
function websiteName() {
  const host = String(env.siteUrl || '').replace(/^https?:\/\//, '').replace(/\/$/, '');
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i.test(host) ? `www.${host.replace(/^www\./i, '')}` : 'www.lexatrip.com';
}

/**
 * The stay voucher, laid out like the booking-site vouchers guests know: page 1 the booking, then room, cancellation,
 * price break-up, hotel amenities and the rules. Used for the guest copy and (with the hotel's earnings added) the
 * hotel copy. The guest copy never reads commission or supplier figures.
 */
function stayVoucher(b, { brand, common, audience }) {
  const vendor = audience === 'vendor';
  const p = b.property;
  const rooms = b.rooms || 1;
  const adults = b.guests?.adults || 0;
  const children = b.guests?.children || 0;
  const guests = adults + children;
  const people = [plural(adults, 'Adult'), children ? plural(children, 'Child') : null].filter(Boolean).join(' • ');
  const refundable = b.ratePlan?.refundable !== false;
  const inTime = p?.checkInTime || '14:00';
  const outTime = p?.checkOutTime || '11:00';
  const meal = MEAL_PLANS[b.ratePlan?.mealPlan] || b.ratePlan?.mealPlan;
  const atHotel = b.paymentMethod === 'at_property';
  const pr = b.pricing || {};
  const saved = round2((pr.discount || 0) + (pr.dealSavings || 0));
  const rules = [...(p?.houseRules || [])].filter(Boolean).map(sentence);
  const website = websiteName();
  const hours = p?.cancellationPolicy?.freeCancellationHours ?? 24;
  // vendors often type the whole address into the first line: don't repeat the parts it already holds
  const addressLine = [p?.address?.line1, p?.address?.area, b.snapshot?.city, p?.address?.state?.name, p?.address?.pincode]
    .filter(Boolean)
    .reduce((out, part) => (out.toLowerCase().includes(String(part).toLowerCase()) ? out : [out, part].filter(Boolean).join(', ')), '') || b.snapshot?.address || b.snapshot?.city;
  const paid = ['paid', 'refunded', 'partially_refunded'].includes(b.paymentStatus);
  const cancelled = b.status === 'cancelled';
  const refund = Number(b.cancellation?.refundAmount) || 0;
  const until = cancelled ? null : freeUntilParts(b, p);
  let refundText = refund > 0 ? `Refund: ${inr(refund)}.` : 'No refund as per the cancellation policy.';
  if (b.cancellation?.supplierPending) refundText = 'The refund will be confirmed once the supplier states its charge.';
  if (!paid || (atHotel && refund <= 0)) refundText = 'No payment had been collected online.';
  const cancelledLine = `Cancelled on ${formatDateTime(b.cancellation?.requestedAt || b.updatedAt)}.${vendor ? '' : ` ${refundText}`}`;
  const title = [b.primaryGuest?.title, b.primaryGuest?.name].filter(Boolean).join(' ');
  const vday = (d) => formatDay(d, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).replace(/,(\s\d{4})$/, '$1'); // "Sat, 24 Oct 2026"

  // grouped hotel amenities
  const byGroup = new Map();
  for (const a of p?.amenities || []) {
    if (!a?.name) continue;
    const g = GROUPS[a.group] || 'General services';
    byGroup.set(g, [...(byGroup.get(g) || []), a.name]);
  }

  const breakup = [
    pr.baseAmount !== undefined && ['Room charges (incl. offers)', inr(pr.baseAmount)],
    pr.mealPlanAmount ? ['Meal plan', inr(pr.mealPlanAmount)] : null,
    pr.extraGuestAmount ? ['Extra guests', inr(pr.extraGuestAmount)] : null,
    pr.discount ? [`Coupon discount${pr.couponCode ? ` (${pr.couponCode})` : ''}`, `- ${inr(pr.discount)}`, 'neg'] : null,
    ['Taxes & GST', inr(pr.taxes || 0)],
    pr.fees ? ['Convenience fee', inr(pr.fees)] : null,
  ].filter(Boolean);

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
  ];
  const ruleGroups = [
    ['Guest profile', ['Primary guest should be at least 18 years of age.', p?.childPolicy && sentence(p.childPolicy)].filter(Boolean)],
    ['Id proof related', ['Passport, Driving License, Govt. ID and Aadhaar are accepted as ID proof(s).']],
    p?.petPolicy && ['Pet(s) related', [sentence(p.petPolicy)]],
    rules.length && ['Other rules', rules],
  ].filter(Boolean);

  return {
    ...common,
    layout: 'voucher',
    audience,
    title: vendor ? 'Vendor Booking Voucher' : 'Booking Voucher',
    code: b.bookingCode,
    reference: !vendor && (b.pnr || b.providerRef) ? String(b.pnr || b.providerRef) : '',
    bookedOn: formatDateTime(b.createdAt, { day: 'numeric', month: 'short', year: 'numeric' }),
    property: b.snapshot?.propertyName,
    stars: Math.round(p?.starRating || 0),
    address: addressLine,
    phone: p?.contact?.phone || '',
    email: p?.contact?.email || '',
    status: b.status === 'cancelled' ? 'CANCELLED' : 'CONFIRMED',
    stay: {
      nights: plural(b.nights || 1, 'Night'),
      checkIn: { date: vday(b.checkIn), time: `After ${clockLabel(inTime)}` },
      checkOut: { date: vday(b.checkOut), time: `Before ${clockLabel(outTime)}` },
    },
    guest: {
      count: plural(guests, 'Guest'),
      people,
      name: title,
      contact: [b.primaryGuest?.email, b.primaryGuest?.phone].filter(Boolean).join(', ') || 'Not provided',
      requests: b.specialRequests || '',
    },
    room: {
      count: plural(rooms, 'Room'),
      name: b.snapshot?.roomName,
      meal: meal || '',
      people,
      inclusions: [
        meal && `${meal} (as per booked rate plan)`,
        !refundable ? 'Non-refundable rate' : until ? 'Free cancellation as per the cancellation policy' : null,
      ].filter(Boolean),
    },
    paid: {
      label: atHotel ? 'Pay at hotel' : paid ? 'Paid Amount' : 'Total Amount',
      total: inr(pr.totalAmount),
      saved: saved > 0 ? `You saved ${inr(saved)}` : '',
      note: atHotel ? 'To be paid to the hotel at the property' : !paid ? 'Payment not received' : paymentText(b).replace(/^./, (c) => c.toUpperCase()),
    },
    cancellation: {
      line: cancelled ? cancelledLine : !refundable ? 'Non-refundable rate' : until ? `Free Cancellation (100% refund) till ${until.full}.` : cancellationText(b, p?.cancellationPolicy),
      until,
      free: refundable && Boolean(until),
      cancelled,
    },
    important: [
      'Carry a valid government photo ID for every guest. Local IDs are not accepted.',
      'Any extras not included in the booking are payable directly to the hotel.',
      'Your booking invoice is available in My Bookings on LexaTrip.',
    ],
    breakup,
    total: inr(pr.totalAmount),
    amenities: [...byGroup].map(([heading, items]) => [heading, items.join(', ')]),
    ruleGroups,
    policies,
    support: { email: brand.supportEmail || 'support@lexatrip.com', phone: brand.supportPhone, website },
  };
}
