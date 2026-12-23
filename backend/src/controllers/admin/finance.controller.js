import { emitBookingEvent, emitPayoutEvent } from '../../services/messaging/booking.events.js';
import { reconcile, overview, vendorBalances } from '../../services/reconciliation.service.js';
import { adminWalletStats, eligiblePayoutMatch, summarizeBookings } from '../../services/payout.service.js';
import { publish } from '../../services/live.service.js';
import { env } from '../../config/env.js';
import Booking from '../../models/Booking.js';
import Vendor from '../../models/Vendor.js';
import { Payment, Payout } from '../../models/Finance.js';
import { gatewayByName } from '../../services/payment/gateway.js';
import { notify } from '../../services/notification/notification.service.js';
import { audit } from '../../services/audit.service.js';
import { ok, created } from '../../utils/response.js';
import { ApiError } from '../../utils/ApiError.js';
import { buildListQuery, pageMeta } from '../../utils/queryBuilder.js';
import { toDay, addDays, toCsv } from '../../utils/helpers.js';

import { today, daysFromToday, dayStart, platformTimezone } from '../../utils/clock.js';
/** All handlers here are guarded by revenue permissions → master admin only. */

export async function transactions(req, res) {
  const { filter, skip, limit, page, sort } = buildListQuery(req.query, { searchFields: ['gatewayOrderId', 'gatewayPaymentId'], filterFields: ['status', 'gateway'] });
  const [items, total] = await Promise.all([
    Payment.find(filter).sort(sort).skip(skip).limit(limit).populate('booking', 'bookingCode type').populate('user', 'name phone').lean(),
    Payment.countDocuments(filter),
  ]);
  ok(res, items, pageMeta(total, page, limit));
}

export async function refunds(req, res) {
  const filter = { 'cancellation.refundStatus': req.query.status || { $in: ['requested', 'approved', 'processed', 'rejected'] } };
  ok(res, await Booking.find(filter).sort({ 'cancellation.requestedAt': -1 }).limit(200).select('bookingCode type user pricing.totalAmount cancellation paymentStatus snapshot').populate('user', 'name phone').lean());
}

/** Retry / manually process a refund that failed at the gateway */
export async function processRefund(req, res) {
  const b = await Booking.findById(req.params.bookingId);
  if (!b?.cancellation) throw ApiError.notFound('Booking not found');
  if (b.cancellation.refundStatus === 'processed') throw ApiError.conflict('Refund already processed');
  // Rejecting needs no amount: it is also how a ₹0 request (airline charge never arrived) is closed
  if (req.body.action === 'reject') {
    b.cancellation.refundStatus = 'rejected';
    b.cancellation.supplierPending = false; // nothing more to wait for: the scheduler stops asking the airline
    b.cancellation.note = req.body.note || 'Closed by the admin';
    await b.save();
    audit(req, 'refund.reject', 'Booking', b._id, {});
    return ok(res, b, undefined, 'Refund rejected');
  }
  if (!b.cancellation.refundAmount) throw ApiError.badRequest('No refund due on this booking');
  const payment = await Payment.findOne({ booking: b._id, status: { $in: ['success', 'partially_refunded'] } });
  if (!payment) throw ApiError.badRequest('No successful payment found for this booking');
  const r = await gatewayByName(payment.gateway).refund({ paymentId: payment.gatewayPaymentId, orderId: payment.gatewayOrderId, amount: b.cancellation.refundAmount });
  payment.refunds.push({ amount: b.cancellation.refundAmount, gatewayRefundId: r.refundId, status: r.status, at: new Date() });
  payment.status = b.cancellation.refundAmount >= payment.amount ? 'refunded' : 'partially_refunded';
  await payment.save();
  b.cancellation.refundStatus = 'processed';
  b.cancellation.processedAt = new Date();
  b.paymentStatus = payment.status;
  await b.save();
  emitBookingEvent('booking.refund', b);
  audit(req, 'refund.process', 'Booking', b._id, { amount: b.cancellation.refundAmount });
  ok(res, b, undefined, 'Refund processed');
}

export async function payouts(req, res) {
  const filter = {};
  if (req.query.status) filter.status = req.query.status;
  if (req.query.vendor) filter.vendor = req.query.vendor;
  const [list, wallet] = await Promise.all([
    Payout.find(filter).sort({ createdAt: -1 }).limit(200).populate('vendor', 'businessName email phone bank').lean(),
    adminWalletStats(),
  ]);
  ok(res, list, { wallet });
}

/** Groups eligible unpaid bookings per vendor into payout records for a period */
export async function generatePayouts(req, res) {
  const to = req.body.to ? addDays(req.body.to, 1) : today();
  const from = req.body.from ? toDay(req.body.from) : addDays(to, -30);
  const bookings = await Booking.find(eligiblePayoutMatch({ checkOut: { $gte: from, $lt: to } }))
    .select('_id vendor paymentMethod pricing.totalAmount pricing.taxes pricing.fees commission.amount vendorPayoutAmount')
    .lean();

  const byVendor = new Map();
  for (const b of bookings) {
    const k = String(b.vendor);
    if (!byVendor.has(k)) byVendor.set(k, []);
    byVendor.get(k).push(b);
  }
  const vendors = await Vendor.find({ _id: { $in: [...byVendor.keys()] } }).select('bank').lean();
  const bankOf = new Map(vendors.map((v) => [String(v._id), v.bank || {}]));

  const createdList = [];
  for (const [vendorId, list] of byVendor.entries()) {
    const s = summarizeBookings(list);
    const ids = list.map((b) => b._id);
    const p = await Payout.create({
      vendor: vendorId,
      periodStart: from,
      periodEnd: addDays(to, -1),
      bookings: ids,
      grossAmount: s.totalGross,
      commissionAmount: s.totalCommission,
      taxAndFeeAmount: s.totalTaxAndFees,
      netAmount: s.netAmount,
      onlineGross: s.online.gross,
      onlineVendorShare: s.online.vendorShare,
      onlineAdminShare: s.online.adminShare,
      cashGross: s.cash.gross,
      cashVendorShare: s.cash.vendorShare,
      cashAdminDeduction: s.cash.adminShare,
      requestedByVendor: false,
      bankDetails: bankOf.get(vendorId),
    });
    await Booking.updateMany({ _id: { $in: ids }, payout: null }, { $set: { payout: p._id } });
    createdList.push(p);
  }
  audit(req, 'payout.generate', 'Payout', null, { count: createdList.length, from, to });
  if (createdList.length) publish('payouts');
  created(res, createdList, `${createdList.length} payout(s) generated`);
}

export async function updatePayout(req, res) {
  const p = await Payout.findById(req.params.id);
  if (!p) throw ApiError.notFound();
  if (p.status === 'rejected') throw ApiError.conflict('Rejected payouts cannot be modified — vendor must submit a new request');
  const { status, reference, note, rejectionReason } = req.body;
  if (!['pending', 'processing', 'paid', 'on_hold', 'rejected'].includes(status)) {
    throw ApiError.badRequest('Invalid payout status');
  }
  if (status === 'rejected') {
    const reason = String(rejectionReason || note || '').trim();
    if (reason.length < 3) throw ApiError.badRequest('Provide a reason for rejecting this payout');
    p.set({ status: 'rejected', rejectionReason: reason, note: note || reason, rejectedAt: new Date(), reference: undefined });
    await p.save();
    await Booking.updateMany({ payout: p._id }, { $set: { payout: null } });
    await notify({
      recipientType: 'vendor',
      recipient: p.vendor,
      title: 'Payout request rejected',
      body: `₹${Number(p.netAmount || 0).toLocaleString('en-IN')} · ${reason}`,
      type: 'payout_rejected',
      data: { payoutId: p._id },
    });
  } else {
    p.set({ status, reference, note, rejectionReason: undefined });
    if (status === 'paid') p.paidAt = new Date();
    await p.save();
    if (status === 'paid') {
      emitPayoutEvent(p);
      await notify({
        recipientType: 'vendor',
        recipient: p.vendor,
        title: 'Payout sent',
        body: `₹${Number(p.netAmount || 0).toLocaleString('en-IN')} · Ref ${reference || '-'}`,
        type: 'payout_paid',
        data: { payoutId: p._id },
      });
    }
  }
  audit(req, `payout.${status}`, 'Payout', p._id, { reference, rejectionReason: p.rejectionReason });
  publish('payouts');
  ok(res, p, undefined, status === 'rejected' ? 'Payout rejected & bookings released' : 'Payout updated');
}

export async function revenueReport(req, res) {
  // createdAt is a timestamp → day boundaries in the platform timezone
  const from = dayStart(req.query.from ? toDay(req.query.from) : daysFromToday(-30));
  const to = dayStart(req.query.to ? addDays(req.query.to, 1) : daysFromToday(1));
  const match = { createdAt: { $gte: from, $lt: to }, paymentStatus: { $in: ['paid', 'partially_refunded', 'refunded'] } };
  const [byService, byVendor, daily] = await Promise.all([
    Booking.aggregate([{ $match: match }, { $group: { _id: '$type', bookings: { $sum: 1 }, gross: { $sum: '$pricing.totalAmount' }, taxes: { $sum: '$pricing.taxes' }, discount: { $sum: '$pricing.discount' }, commission: { $sum: '$commission.amount' }, refunds: { $sum: { $ifNull: ['$cancellation.refundAmount', 0] } } } }]),
    Booking.aggregate([{ $match: { ...match, type: 'hotel', vendor: { $ne: null } } }, { $group: { _id: '$vendor', bookings: { $sum: 1 }, gross: { $sum: '$pricing.totalAmount' }, commission: { $sum: '$commission.amount' }, payout: { $sum: '$vendorPayoutAmount' } } }, { $sort: { gross: -1 } }, { $limit: 50 }]),
    Booking.aggregate([{ $match: match }, { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: platformTimezone() } }, gross: { $sum: '$pricing.totalAmount' }, commission: { $sum: '$commission.amount' } } }, { $sort: { _id: 1 } }]),
  ]);
  const vendors = await Vendor.find({ _id: { $in: byVendor.map((v) => v._id) } }).select('businessName').lean();
  const vmap = Object.fromEntries(vendors.map((v) => [String(v._id), v.businessName]));
  const vendorRows = byVendor.map((v) => ({ ...v, vendorName: vmap[String(v._id)] }));

  if (req.query.format === 'csv') {
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="lexatrip-revenue.csv"');
    return res.send(toCsv(byService, [
      { label: 'Service', value: '_id' }, { label: 'Bookings', value: 'bookings' }, { label: 'Gross', value: 'gross' }, { label: 'Taxes', value: 'taxes' },
      { label: 'Discounts', value: 'discount' }, { label: 'Commission', value: 'commission' }, { label: 'Refunds', value: 'refunds' },
    ]));
  }
  ok(res, { from, to, byService, byVendor: vendorRows, daily });
}

// ─── Payment reconciliation ───
export async function reconciliation(_req, res) {
  ok(res, { ...(await overview()), gateway: env.payment.provider });
}
export async function reconciliationVendors(_req, res) {
  ok(res, await vendorBalances());
}
/** { repair: boolean, askGateway: boolean } */
export async function runReconciliation(req, res) {
  const run = await reconcile({ type: req.body.repair ? 'repair' : 'check', askGateway: Boolean(req.body.askGateway), by: req.admin.name || req.admin.email });
  if (req.body.repair) audit(req, 'reconciliation.repair', 'ReconciliationRun', run._id, { repaired: run.repaired, critical: run.critical });
  ok(res, run, undefined, req.body.repair ? `${run.repaired} fixed, ${run.critical + run.warnings} still open` : `Check finished: ${run.critical} critical, ${run.warnings} warning(s)`);
}
