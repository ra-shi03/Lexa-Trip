import Booking from '../models/Booking.js';
import Vendor from '../models/Vendor.js';
import ReconciliationRun from '../models/ReconciliationRun.js';
import { Payment, Payout } from '../models/Finance.js';
import { gatewayByName } from './payment/gateway.js';
import { eligiblePayoutMatch } from './payout.service.js';
import { confirmBooking } from './booking.service.js';
import { emitBookingEvent } from './messaging/booking.events.js';
import { round2 } from '../utils/helpers.js';
import { ApiError } from '../utils/ApiError.js';

/**
 * Payment reconciliation: do bookings, payment records, vendor payouts and the gateway agree?
 *
 * Repairs are only ever safe, repeatable steps:
 *   money-free  record a payment the gateway captured · confirm a paid booking · re-sync a payment state
 *   moves money finish a stuck refund · refund money taken for a booking that never happened
 * Background jobs run the money-free ones only; refunds happen when a person presses "repair".
 * Anything else is reported as "needs a person" and never edited.
 */
const PAID = ['success', 'partially_refunded', 'refunded']; // money reached the gateway
const BOOKED = ['confirmed', 'pending_approval', 'checked_in', 'checked_out', 'completed'];
const DEAD = ['expired', 'failed'];
const SETTLE_MS = 5 * 60_000; // leave a checkout that is happening right now alone
const WINDOW_DAYS = 120;

const refunded = (payment) => round2((payment.refunds || []).reduce((sum, r) => sum + r.amount, 0));
const rupees = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/** Every disagreement found, most serious first. Reads only (apart from asking the gateway). */
export async function findIssues({ askGateway = false, now = Date.now() } = {}) {
  const since = new Date(now - WINDOW_DAYS * 86400_000);
  const settled = new Date(now - SETTLE_MS);
  const payments = await Payment.find({ createdAt: { $gte: since } }).lean();
  const bookings = await Booking.find({
    $or: [
      { _id: { $in: payments.map((p) => p.booking) } },
      { createdAt: { $gte: since }, status: { $in: BOOKED } },
      { 'cancellation.refundStatus': { $in: ['requested', 'approved'] } },
      { payout: { $ne: null } },
    ],
  }).select('+supplierTrail').lean();
  const byId = new Map(bookings.map((b) => [String(b._id), b]));
  const paysOf = new Map();
  for (const p of payments) paysOf.set(String(p.booking), [...(paysOf.get(String(p.booking)) || []), p]);

  const issues = [];
  const add = (code, severity, fix, booking, title, detail, extra = {}) => issues.push({
    code, severity, fix, title, detail, bookingId: booking && String(booking._id), bookingCode: booking?.bookingCode, ...extra,
  });

  // 1. money the gateway has that our records don't know about
  if (askGateway) {
    for (const p of payments.filter((x) => ['created', 'pending', 'failed'].includes(x.status) && x.updatedAt < settled)) {
      const found = await gatewayByName(p.gateway).capturedPayment(p.gatewayOrderId).catch(() => null);
      if (found) add('unrecorded_payment', 'critical', 'auto', byId.get(String(p.booking)), 'Paid at the gateway, not recorded here', `${rupees(found.amount)} was captured but the payment shows “${p.status}”.`, { paymentId: String(p._id), amount: found.amount });
    }
  }

  for (const b of bookings) {
    const list = paysOf.get(String(b._id)) || [];
    const money = list.filter((p) => PAID.includes(p.status));
    const open = money.filter((p) => p.status !== 'refunded');
    const recent = b.updatedAt >= settled;
    const refundDue = b.cancellation?.refundAmount > 0 && ['requested', 'approved'].includes(b.cancellation.refundStatus);

    if (open.length > 1) add('double_payment', 'critical', 'person', b, 'Charged more than once', `${open.length} successful payments (${open.map((p) => rupees(p.amount)).join(' + ')}). Refund the extra one in the gateway.`);

    const main = open[0] || money[0];
    if (b.paymentMethod === 'at_property' && open.length) add('paid_twice_ways', 'critical', 'person', b, 'Paid online but also due at the property', `${rupees(open[0].amount)} was received online. Refund it, or tell the property not to collect.`);
    if (main && b.paymentMethod !== 'at_property') {
      const back = refunded(main);
      if (back > main.amount + 0.01) add('over_refunded', 'critical', 'person', b, 'Refunded more than was paid', `Paid ${rupees(main.amount)}, refunded ${rupees(back)}.`);
      if (Math.abs(main.amount - (b.pricing?.totalAmount || 0)) > 0.01) add('amount_mismatch', 'critical', 'person', b, 'Amount paid differs from the booking', `Paid ${rupees(main.amount)}, booking total ${rupees(b.pricing?.totalAmount)}.`);

      if (b.status === 'pending_payment' && !recent && main.status === 'success') add('paid_not_confirmed', 'critical', 'auto', b, 'Paid but not confirmed', `${rupees(main.amount)} received, the booking still waits for payment.`, { paymentId: String(main._id) });
      else if (DEAD.includes(b.status) && main.status === 'success' && !back && !refundDue && ['paying', 'paid', 'ticketing', 'ticketed'].includes(b.supplierTrail?.stage)) add('supplier_paid', 'critical', 'person', b, `Check with the ${b.type === 'hotel' ? 'hotel' : 'travel'} supplier before refunding`, `The guest paid ${rupees(main.amount)} and the supplier may have been paid too (reference ${b.supplierTrail.refNo}). Confirm or cancel it there first.`);
      else if (DEAD.includes(b.status) && main.status === 'success' && !back && !refundDue) add('paid_but_dead', 'critical', 'refund', b, 'Money taken, but there is no booking', `The booking ${b.status}, yet ${rupees(main.amount)} was received. The guest should be refunded.`, { paymentId: String(main._id), amount: main.amount });
      else if (b.status !== 'pending_payment') {
        const expected = back <= 0 ? 'paid' : back >= main.amount - 0.01 ? 'refunded' : 'partially_refunded';
        if (b.paymentStatus !== expected && !DEAD.includes(b.status)) add('state_mismatch', 'warning', 'auto', b, 'Payment state out of date', `Booking says “${b.paymentStatus}”, the payment says “${expected}”.`, { paymentId: String(main._id), expected });
        if (b.cancellation?.refundStatus && b.cancellation.refundStatus !== 'processed' && b.cancellation.refundAmount > 0 && back >= b.cancellation.refundAmount - 0.01) add('refund_not_marked', 'warning', 'auto', b, 'Refund done but still shown as pending', `${rupees(back)} has already been refunded.`, { paymentId: String(main._id) });
      }
    }

    if (refundDue && main && refunded(main) < b.cancellation.refundAmount - 0.01) add('refund_stuck', 'critical', 'refund', b, 'Refund not sent', `${rupees(b.cancellation.refundAmount)} is owed to the guest.${b.cancellation.note ? ` ${b.cancellation.note}` : ''}`, { paymentId: String(main._id), amount: b.cancellation.refundAmount });
    if (refundDue && !main) add('refund_without_payment', 'critical', 'person', b, 'Refund owed but no payment on record', `${rupees(b.cancellation.refundAmount)} is marked as owed.`);

    // channel (OTA) bookings are paid outside this platform
    if (BOOKED.includes(b.status) && b.source !== 'channel' && b.paymentMethod !== 'at_property' && !money.length && b.createdAt >= since && !recent) add('booked_without_payment', 'critical', 'person', b, 'Confirmed without a payment', `A ${b.status.replace('_', ' ')} booking of ${rupees(b.pricing?.totalAmount)} has no successful payment.`);
  }

  // 2. vendor payouts against the bookings they cover
  const payouts = await Payout.find().lean();
  const payoutIds = new Set(payouts.map((p) => String(p._id)));
  for (const payout of payouts) {
    const covered = bookings.filter((b) => String(b.payout) === String(payout._id));
    const total = round2(covered.reduce((sum, b) => sum + (b.vendorPayoutAmount || 0), 0));
    if (Math.abs(total - payout.netAmount) > 1) {
      add('payout_mismatch', payout.status === 'paid' ? 'critical' : 'warning', 'person', null, 'Vendor payout differs from its bookings', `Payout ${rupees(payout.netAmount)} (${payout.status}), its bookings now add up to ${rupees(total)}. A booking may have been cancelled after the payout was made.`, { payoutId: String(payout._id) });
    }
  }
  for (const b of bookings.filter((x) => x.payout && !payoutIds.has(String(x.payout)))) add('payout_missing', 'warning', 'person', b, 'Linked to a payout that no longer exists', 'The booking will never be paid to the vendor until this is cleared.');

  return issues.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'critical' ? -1 : 1));
}

/** Sends (or records) a refund once: whatever the gateway already refunded is counted, never repeated. */
async function settleRefund(booking, payment, amount) {
  const gw = gatewayByName(payment.gateway);
  const known = new Set(payment.refunds.map((r) => r.gatewayRefundId));
  for (const r of await gw.refundsOf(payment.gatewayPaymentId)) {
    if (!known.has(r.refundId)) payment.refunds.push({ amount: r.amount, gatewayRefundId: r.refundId, status: r.status, at: new Date() });
  }
  const left = round2(Math.min(amount, payment.amount) - refunded(payment));
  if (left > 0) {
    const r = await gw.refund({ paymentId: payment.gatewayPaymentId, orderId: payment.gatewayOrderId, amount: left });
    payment.refunds.push({ amount: left, gatewayRefundId: r.refundId, status: r.status, at: new Date() });
  }
  payment.status = refunded(payment) >= payment.amount - 0.01 ? 'refunded' : 'partially_refunded';
  await payment.save();
  booking.cancellation.refundStatus = 'processed';
  booking.cancellation.processedAt = new Date();
  booking.paymentStatus = payment.status;
  await booking.save();
  emitBookingEvent('booking.refund', booking); // one per booking however often this runs
}

/** Each repair re-reads the records first, so running it twice (or after a manual fix) does nothing. */
async function repairOne(issue) {
  const booking = await Booking.findById(issue.bookingId);
  const payment = await Payment.findById(issue.paymentId);
  if (!booking || !payment) throw new Error('The record no longer exists');

  if (issue.code === 'unrecorded_payment') {
    if (PAID.includes(payment.status)) return;
    const found = await gatewayByName(payment.gateway).capturedPayment(payment.gatewayOrderId);
    if (!found) throw new Error('The gateway no longer reports this payment');
    payment.set({ status: 'success', gatewayPaymentId: found.paymentId, method: found.method, failureReason: undefined });
    await payment.save();
    // the next step (confirm or refund) is judged on the next pass
    if (booking.status === 'pending_payment') await confirmBooking(booking);
    return;
  }
  if (issue.code === 'paid_not_confirmed') {
    if (booking.status === 'pending_payment' && payment.status === 'success') await confirmBooking(booking);
    return;
  }
  if (issue.code === 'state_mismatch') {
    booking.paymentStatus = issue.expected;
    await booking.save();
    return;
  }
  if (issue.code === 'refund_not_marked') {
    booking.cancellation.refundStatus = 'processed';
    booking.cancellation.processedAt ||= new Date();
    booking.paymentStatus = payment.status === 'success' ? booking.paymentStatus : payment.status;
    await booking.save();
    emitBookingEvent('booking.refund', booking);
    return;
  }
  if (issue.code === 'refund_stuck') {
    if (['requested', 'approved'].includes(booking.cancellation?.refundStatus)) await settleRefund(booking, payment, booking.cancellation.refundAmount);
    return;
  }
  if (issue.code === 'paid_but_dead') {
    if (!DEAD.includes(booking.status) || payment.status !== 'success') return;
    booking.cancellation = { requestedAt: new Date(), requestedBy: 'system', reason: 'Payment received for a booking that had already ended', refundAmount: payment.amount, penaltyAmount: 0, refundStatus: 'approved' };
    await booking.save();
    await settleRefund(booking, payment, payment.amount);
  }
}

let running = null; // one pass at a time, so two repairs can't refund the same booking together

/**
 * type: 'check' (look only) · 'repair' (a person: everything fixable) · 'full' (hourly job) · 'selfheal' (10-minute job).
 * Jobs apply money-free repairs only.
 */
export async function reconcile({ type, askGateway = false, by = 'system' }) {
  if (running) {
    if (by === 'system') return null;
    throw ApiError.conflict('A reconciliation is already running — try again in a moment');
  }
  running = type;
  const startedAt = new Date();
  try {
    const allowed = type === 'check' ? [] : type === 'repair' ? ['auto', 'refund'] : ['auto'];
    const attempted = new Map();
    // a second pass picks up what a repair uncovered (recorded payment → now needs a refund)
    for (let pass = 0; pass < 2; pass += 1) {
      const todo = (await findIssues({ askGateway })).filter((i) => allowed.includes(i.fix) && !attempted.has(`${i.code}:${i.bookingId}`));
      for (const issue of todo) {
        try {
          await repairOne(issue);
          attempted.set(`${issue.code}:${issue.bookingId}`, { ...issue, repaired: true });
        } catch (e) {
          attempted.set(`${issue.code}:${issue.bookingId}`, { ...issue, repaired: false, repairError: e.message });
        }
      }
      if (!todo.length) break;
    }
    const left = await findIssues({ askGateway });
    const failed = new Map([...attempted.values()].filter((i) => !i.repaired).map((i) => [`${i.code}:${i.bookingId}`, i.repairError]));
    const open = left.map((i) => ({ ...i, repairError: failed.get(`${i.code}:${i.bookingId}`) }));
    const done = [...attempted.values()].filter((i) => i.repaired);
    return (await ReconciliationRun.create({
      type, askedGateway: askGateway, by, startedAt, finishedAt: new Date(),
      critical: open.filter((i) => i.severity === 'critical').length,
      warnings: open.filter((i) => i.severity === 'warning').length,
      repaired: done.length,
      issues: [...open, ...done],
    })).toObject();
  } catch (e) {
    if (by === 'system') await ReconciliationRun.create({ type, startedAt, finishedAt: new Date(), by, error: e.message });
    throw e;
  } finally {
    running = null;
  }
}

/** What the page shows when it opens */
export async function overview() {
  const [latest, lastFull, lastHeal, history] = await Promise.all([
    ReconciliationRun.findOne({ error: null }).sort({ startedAt: -1 }).lean(),
    ReconciliationRun.findOne({ type: { $in: ['full', 'repair', 'check'] }, error: null }).sort({ startedAt: -1 }).lean(),
    ReconciliationRun.findOne({ type: 'selfheal', error: null }).sort({ startedAt: -1 }).lean(),
    ReconciliationRun.find().sort({ startedAt: -1 }).limit(40).select('-issues').lean(),
  ]);
  return { latest, lastFull, lastHeal, history };
}

/** Per vendor: earned but not yet in a payout, waiting to be sent, and already sent */
export async function vendorBalances() {
  const [due, payouts] = await Promise.all([
    Booking.aggregate([
      { $match: eligiblePayoutMatch() },
      { $group: { _id: '$vendor', amount: { $sum: '$vendorPayoutAmount' }, bookings: { $sum: 1 } } },
    ]),
    Payout.aggregate([
      { $match: { status: { $ne: 'rejected' } } },
      { $group: { _id: { vendor: '$vendor', paid: { $eq: ['$status', 'paid'] } }, amount: { $sum: '$netAmount' } } },
    ]),
  ]);
  const rows = new Map();
  const row = (id) => rows.get(String(id)) || rows.set(String(id), { vendorId: String(id), due: 0, dueBookings: 0, pending: 0, paid: 0 }).get(String(id));
  for (const d of due) Object.assign(row(d._id), { due: round2(d.amount), dueBookings: d.bookings });
  for (const p of payouts) row(p._id._id ?? p._id.vendor)[p._id.paid ? 'paid' : 'pending'] = round2(p.amount);
  const vendors = await Vendor.find({ _id: { $in: [...rows.keys()] } }).select('businessName').lean();
  const names = new Map(vendors.map((v) => [String(v._id), v.businessName]));
  return [...rows.values()].map((r) => ({ ...r, name: names.get(r.vendorId) || 'Removed vendor' })).sort((a, b) => b.due + b.pending - (a.due + a.pending));
}
