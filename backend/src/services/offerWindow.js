import { today } from '../utils/clock.js';

/**
 * Which coupons and banners are running. Their dates are calendar days and both ends count: an offer valid to
 * today ends at midnight of the platform's timezone, not before.
 */
export const activeWindow = () => {
  const day = today();
  return {
    isActive: true,
    $and: [
      { $or: [{ validFrom: null }, { validFrom: { $lte: day } }] },
      { $or: [{ validTo: null }, { validTo: { $gte: day } }] },
    ],
  };
};

/** Running coupons that can still be redeemed: one that has reached its usage limit is over too */
export const openCoupons = () => ({
  ...activeWindow(),
  $expr: { $or: [{ $lte: [{ $ifNull: ['$usageLimit', 0] }, 0] }, { $lt: [{ $ifNull: ['$usedCount', 0] }, '$usageLimit'] }] },
});
