import Vendor from '../models/Vendor.js';
import Property from '../models/Property.js';
import RoomType from '../models/RoomType.js';
import Booking from '../models/Booking.js';
import PropertyChange from '../models/PropertyChange.js';
import PropertyVisit from '../models/PropertyVisit.js';
import CatalogRequest from '../models/CatalogRequest.js';
import Deal from '../models/Deal.js';
import User from '../models/User.js';
import { Payout } from '../models/Finance.js';
import { Notification } from '../models/Misc.js';
import { CommissionRule } from '../models/Catalog.js';
import { Inventory, InventoryLog, PricingRule } from '../models/Inventory.js';
import { eligiblePayoutMatch, summarizeBookings } from './payout.service.js';
import { removePrivateFile } from './privateStorage.service.js';
import { revokeAllSessions } from './token.service.js';
import { notify } from './notification/notification.service.js';
import { publish } from './live.service.js';
import { ApiError } from '../utils/ApiError.js';
import { round2 } from '../utils/helpers.js';

/** The word the vendor types in the confirmation popup (the app shows the same word) */
export const DELETE_WORD = 'DELETE';

const OPEN_BOOKING = ['pending_approval', 'confirmed', 'checked_in'];
const OPEN_PAYOUT = ['pending', 'processing', 'on_hold'];

/**
 * What still stops this vendor from deleting the account: guests with a stay to come, a payout on its way, or money not settled
 * either way (deleting would lose the vendor's money, or the platform's cash share). Empty = can delete.
 */
export async function deletionBlockers(vendorId) {
  const [openBookings, openPayout, eligible] = await Promise.all([
    Booking.countDocuments({ vendor: vendorId, type: 'hotel', status: { $in: OPEN_BOOKING } }),
    Payout.exists({ vendor: vendorId, status: { $in: OPEN_PAYOUT } }),
    Booking.find(eligiblePayoutMatch({ vendor: vendorId })).select('paymentMethod pricing.totalAmount pricing.taxes pricing.fees commission.amount vendorPayoutAmount').lean(),
  ]);
  const balance = round2(summarizeBookings(eligible).netAmount || 0);
  const blockers = [];
  if (openBookings) blockers.push(`You have ${openBookings} booking${openBookings > 1 ? 's' : ''} that ${openBookings > 1 ? 'are' : 'is'} upcoming, in-house or waiting for approval. Complete or cancel ${openBookings > 1 ? 'them' : 'it'} first.`);
  if (openPayout) blockers.push('A payout request is still being processed. Wait until it is paid or rejected.');
  if (balance > 0) blockers.push(`You have ₹${balance.toLocaleString('en-IN')} not paid out yet. Request your payout first, so the money isn't lost.`);
  if (balance < 0) blockers.push(`₹${(-balance).toLocaleString('en-IN')} from cash stays is still due to the platform. Contact support to settle it.`);
  return blockers;
}

/** Everything that belongs to one of the vendor's properties (same set as deleting a property in the panel) */
async function removeProperty(p) {
  await Promise.all([
    RoomType.deleteMany({ property: p._id }),
    Inventory.deleteMany({ property: p._id }),
    InventoryLog.deleteMany({ property: p._id }),
    PricingRule.deleteMany({ property: p._id }),
    PropertyChange.deleteOne({ property: p._id }),
    PropertyVisit.deleteMany({ property: p._id }),
    User.updateMany({ wishlist: p._id }, { $pull: { wishlist: p._id } }),
  ]);
  await p.deleteOne();
}

/**
 * Permanently deletes a vendor account: profile, KYC documents (private files), bank details, properties with their rooms,
 * rates, inventory and deals, catalogue requests, notifications, vendor commission rules and every session/device.
 * Kept, because guests and the tax records need them: bookings (with their own snapshot of the stay) and paid payouts —
 * they only keep the old vendor id, like supplier (API) bookings that never had a vendor.
 * Refused while anything in `deletionBlockers` is open, while suspended, without the password and the typed word.
 */
export async function deleteVendorAccount(vendorId, { password, confirm } = {}) {
  if (String(confirm || '').trim() !== DELETE_WORD) throw ApiError.badRequest(`Type ${DELETE_WORD} to confirm`);
  const vendor = await Vendor.findById(vendorId).select('+password');
  if (!vendor) throw ApiError.notFound('Account not found');
  if (!(await vendor.checkPassword(password || ''))) throw ApiError.badRequest('Password is incorrect');
  if (vendor.status === 'suspended') throw ApiError.forbidden('This account is suspended. Contact support to close it.');
  const blockers = await deletionBlockers(vendor._id);
  if (blockers.length) throw new ApiError(409, blockers[0], { blockers });

  const who = { businessName: vendor.businessName || vendor.name, email: vendor.email };
  const properties = await Property.find({ vendor: vendor._id, source: { $ne: 'api' } });
  for (const p of properties) await removeProperty(p); // one at a time: a property is a handful of deletes
  await Promise.all([
    Deal.deleteMany({ vendor: vendor._id }),
    CatalogRequest.deleteMany({ vendor: vendor._id }),
    CommissionRule.deleteMany({ scope: 'vendor', vendor: vendor._id }),
    Notification.deleteMany({ recipientType: 'vendor', recipient: vendor._id }),
    ...(vendor.documents || []).filter((d) => d.file).map((d) => removePrivateFile(d.file).catch(() => {})),
  ]);
  await revokeAllSessions('vendor', vendor._id, { reason: 'account_deleted' }); // also removes push devices
  await vendor.deleteOne();

  if (properties.length) { publish('property'); publish('inventory'); }
  notify({ recipientType: 'admin', title: 'A partner deleted their account', body: `${who.businessName} (${who.email})${properties.length ? ` · ${properties.length} propert${properties.length > 1 ? 'ies' : 'y'} removed` : ''}`, type: 'vendor_deleted', data: { link: '/admin/vendors' } }).catch(() => {});
  return { ...who, properties: properties.length };
}
