import mongoose from 'mongoose';
import { env } from '../config/env.js';
import Booking from '../models/Booking.js';
import { Payment } from '../models/Finance.js';
import { enforceSingleOfferOnPending } from '../services/booking.service.js';
import { gstRateFor, commissionAmount } from '../services/pricing.service.js';
import { getSettings } from '../services/settings.service.js';
import { round2 } from '../utils/helpers.js';

/**
 * Normalises existing bookings that previously stacked both a hotel deal AND a coupon.
 * Usage:
 *   node src/scripts/enforceSingleOfferBookings.js               # updates incomplete/unpaid holds only
 *   node src/scripts/enforceSingleOfferBookings.js --all         # also updates non-payout-settled active/completed bookings
 */
const includeCompleted = process.argv.includes('--all');

async function normalizeCompletedBooking(b, settings) {
  const deal = Number(b.pricing?.dealSavings || 0);
  const coupon = Number(b.pricing?.discount || 0);
  if (!(deal > 0 && coupon > 0)) return false;

  // Customer explicitly chose the coupon code; keep coupon and restore pre-deal base.
  const restoredBase = round2((b.pricing.baseAmount || 0) + deal);
  const subTotal = round2(restoredBase + (b.pricing.extraGuestAmount || 0) + (b.pricing.mealPlanAmount || 0));
  const taxable = round2(subTotal - coupon);
  const perNight = taxable / Math.max(1, (b.rooms || 1) * (b.nights || 1));
  const taxRate = gstRateFor(perNight, settings.tax);
  const taxes = settings.tax.pricesIncludeTax ? 0 : round2((taxable * taxRate) / 100);
  const fees = round2(b.pricing.fees ?? (settings.booking.convenienceFee || 0));
  const totalAmount = round2(taxable + taxes + fees);

  b.pricing.nightly = (b.pricing.nightly || []).map((n) => ({ date: n.date, amount: n.original ?? n.amount }));
  b.pricing.baseAmount = restoredBase;
  b.pricing.dealSavings = 0;
  b.pricing.dealTitle = undefined;
  b.pricing.offerType = coupon > 0 ? 'coupon' : 'none';
  b.pricing.taxRate = taxRate;
  b.pricing.taxes = taxes;
  b.pricing.totalAmount = totalAmount;

  if (b.commission) {
    const commBase = round2(totalAmount - taxes - fees);
    const commAmt = commissionAmount(b.commission, commBase);
    b.commission.amount = commAmt;
    b.vendorPayoutAmount = b.paymentMethod === 'at_property' ? -round2(commAmt + taxes + fees) : round2(commBase - commAmt);
  }
  await b.save();

  if (b.paymentMethod !== 'at_property') {
    await Payment.updateMany({ booking: b._id, status: 'success' }, { $set: { amount: totalAmount } });
  }
  return true;
}

async function main() {
  await mongoose.connect(env.mongoUri);
  const settings = await getSettings();
  const stacked = await Booking.find({ 'pricing.dealSavings': { $gt: 0 }, 'pricing.discount': { $gt: 0 } });

  let updatedIncomplete = 0;
  let updatedComplete = 0;
  let skippedSettled = 0;

  for (const b of stacked) {
    if (b.status === 'pending_payment') {
      await enforceSingleOfferOnPending(b);
      updatedIncomplete += 1;
    } else if (['failed', 'expired'].includes(b.status) || includeCompleted) {
      if (b.payout) {
        skippedSettled += 1;
        continue;
      }
      if (await normalizeCompletedBooking(b, settings)) updatedComplete += 1;
    }
  }

  console.log({ found: stacked.length, updatedIncomplete, updatedComplete, skippedSettled });
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
