import Booking from '../../models/Booking.js';
import { round2 } from '../../utils/helpers.js';

/**
 * The money of a stay as agreed when it was confirmed. It COPIES the commission already stored on the booking
 * (pricing.service.js#resolveCommission) and is written once; vouchers read it and never work it out again.
 * Channel bookings carry no commission here, so they get no record.
 */
export async function snapshotFinancials(bookingId) {
  try {
    const b = await Booking.findById(bookingId).lean();
    if (!b || b.type !== 'hotel' || b.source === 'channel' || b.provider || b.commission?.amount === undefined) return; // API stays have no vendor
    const taxAmount = round2(b.pricing.taxes || 0);
    const base = round2(b.pricing.totalAmount - taxAmount - (b.pricing.fees || 0));
    await Booking.updateOne({ _id: b._id, 'financials.resolvedAt': { $exists: false } }, {
      $set: {
        financials: {
          commissionPercent: b.commission.type === 'percent' ? b.commission.rate : null,
          commissionType: b.commission.type,
          commissionAmount: round2(b.commission.amount),
          vendorNetAmount: round2(base - b.commission.amount),
          taxAmount,
          resolvedAt: new Date(),
        },
      },
    });
  } catch (e) {
    console.error('[financials]', String(bookingId), e.message); // never fails a booking
  }
}
