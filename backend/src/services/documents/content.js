import { formatDay, formatDateTime } from '../../utils/clock.js';
import { round2 } from '../../utils/helpers.js';
import { MEAL_PLANS } from '../../constants/enums.js';
import { sellerLine } from '../company.service.js';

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
      notes: ['This is a computer-generated invoice and does not require a signature.'],
    };
  }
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
  return {
    ...common,
    title: 'Booking Voucher',
    meta,
    sections: [
      { heading: 'Stay', rows: [...stayRows(b, p), ['Property phone', p?.contact?.phone]] },
      { heading: 'Guest', rows: guestRows(b) },
      { heading: 'Price', rows: chargeRows(b) },
      { heading: 'Cancellation policy', rows: [['Policy', cancellationText(b, p?.cancellationPolicy)]] },
      ...cancelledRows,
    ],
    notes: ['Please carry a valid government photo ID. Check-in is subject to the property’s house rules.'],
  };
}
