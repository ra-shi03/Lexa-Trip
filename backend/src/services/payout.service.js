import Booking from '../models/Booking.js';
import { Payout } from '../models/Finance.js';
import { round2 } from '../utils/helpers.js';

/**
 * Bookings eligible to be included in a vendor payout or settlement:
 * - Checked-in / checked-out / completed hotel stays that have been paid (online or cash collected at property)
 * - Cancelled stays that carry a non-zero penalty / settlement balance
 */
export const eligiblePayoutMatch = (extra = {}) => ({
  type: 'hotel',
  payout: null,
  vendorPayoutAmount: { $ne: 0 },
  $or: [
    { status: { $in: ['checked_in', 'checked_out', 'completed'] }, paymentStatus: { $in: ['paid', 'partially_refunded'] } },
    { status: 'cancelled' },
  ],
  ...extra,
});

/** Breaks down a list of bookings into Online (admin pays vendor) vs Cash (vendor owes admin share). */
export function summarizeBookings(bookings = []) {
  const online = { count: 0, gross: 0, vendorShare: 0, adminShare: 0, commission: 0, taxAndFees: 0 };
  const cash = { count: 0, gross: 0, vendorShare: 0, adminShare: 0, commission: 0, taxAndFees: 0 };

  for (const b of bookings) {
    const gross = Number(b.pricing?.totalAmount || 0);
    const comm = Number(b.commission?.amount || 0);
    const taxAndFees = Number(b.pricing?.taxes || 0) + Number(b.pricing?.fees || 0);
    const payoutAmt = Number(b.vendorPayoutAmount || 0);

    if (b.paymentMethod === 'at_property') {
      cash.count += 1;
      cash.gross += gross;
      cash.vendorShare += gross + payoutAmt;
      cash.adminShare += -payoutAmt;
      cash.commission += comm;
      cash.taxAndFees += taxAndFees;
    } else {
      online.count += 1;
      online.gross += gross;
      online.vendorShare += payoutAmt;
      online.adminShare += comm + taxAndFees;
      online.commission += comm;
      online.taxAndFees += taxAndFees;
    }
  }

  for (const bucket of [online, cash]) {
    bucket.gross = round2(bucket.gross);
    bucket.vendorShare = round2(bucket.vendorShare);
    bucket.adminShare = round2(bucket.adminShare);
    bucket.commission = round2(bucket.commission);
    bucket.taxAndFees = round2(bucket.taxAndFees);
  }

  const netAmount = round2(online.vendorShare - cash.adminShare);
  const totalVendorShare = round2(online.vendorShare + cash.vendorShare);
  const totalGross = round2(online.gross + cash.gross);
  const totalCommission = round2(online.commission + cash.commission);
  const totalTaxAndFees = round2(online.taxAndFees + cash.taxAndFees);

  return { online, cash, netAmount, totalVendorShare, totalGross, totalCommission, totalTaxAndFees };
}

/** Platform / Admin Wallet metrics across all hotel online & cash bookings + payout disbursements. */
export async function adminWalletStats() {
  const [onlineAgg, cashRows, paidPayouts, pendingReqs] = await Promise.all([
    Booking.aggregate([
      {
        $match: {
          type: 'hotel',
          paymentMethod: 'online',
          paymentStatus: { $in: ['paid', 'partially_refunded'] },
          status: { $in: ['confirmed', 'checked_in', 'checked_out', 'completed'] },
        },
      },
      {
        $group: {
          _id: null,
          count: { $sum: 1 },
          gross: { $sum: '$pricing.totalAmount' },
          commission: { $sum: '$commission.amount' },
          taxes: { $sum: '$pricing.taxes' },
          fees: { $sum: '$pricing.fees' },
        },
      },
    ]),
    Booking.find({
      type: 'hotel',
      paymentMethod: 'at_property',
      paymentStatus: 'paid',
      status: { $in: ['confirmed', 'checked_in', 'checked_out', 'completed'] },
    })
      .select('pricing.totalAmount pricing.taxes pricing.fees commission.amount vendorPayoutAmount payout')
      .lean(),
    Payout.find({ status: 'paid' }).select('netAmount cashAdminDeduction').lean(),
    Payout.aggregate([
      { $match: { status: { $in: ['pending', 'processing'] } } },
      { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: '$netAmount' } } },
    ]),
  ]);

  const paidIds = new Set((await Payout.find({ status: 'paid' }).distinct('_id')).map(String));
  const on = onlineAgg[0] || { count: 0, gross: 0, commission: 0, taxes: 0, fees: 0 };
  const onlineAdminShare = round2((on.commission || 0) + (on.taxes || 0) + (on.fees || 0));

  let cashTotalGross = 0;
  let cashCommission = 0;
  let cashTaxesAndFees = 0;
  let cashAdminSettled = 0;
  let cashAdminPending = 0;

  for (const b of cashRows) {
    const share = Math.max(0, -Number(b.vendorPayoutAmount || 0));
    cashTotalGross += Number(b.pricing?.totalAmount || 0);
    cashCommission += Number(b.commission?.amount || 0);
    cashTaxesAndFees += Number(b.pricing?.taxes || 0) + Number(b.pricing?.fees || 0);
    if (b.payout && paidIds.has(String(b.payout))) cashAdminSettled += share;
    else cashAdminPending += share;
  }

  const totalPaidToVendors = round2(paidPayouts.reduce((s, p) => s + Math.max(0, Number(p.netAmount || 0)), 0));
  const pend = pendingReqs[0] || { count: 0, amount: 0 };

  return {
    adminWalletTotal: round2(onlineAdminShare + cashAdminSettled),
    online: {
      count: on.count,
      gross: round2(on.gross),
      commission: round2(on.commission),
      taxAndFees: round2((on.taxes || 0) + (on.fees || 0)),
      adminShare: onlineAdminShare,
    },
    cash: {
      count: cashRows.length,
      gross: round2(cashTotalGross),
      commission: round2(cashCommission),
      taxAndFees: round2(cashTaxesAndFees),
      adminShareTotal: round2(cashAdminSettled + cashAdminPending),
      settledViaPayouts: round2(cashAdminSettled),
      pendingFromVendors: round2(cashAdminPending),
    },
    pendingRequests: { count: pend.count, amount: round2(pend.amount) },
    totalPaidToVendors,
  };
}
