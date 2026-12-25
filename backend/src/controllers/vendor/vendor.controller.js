import { VENDOR_EARNED } from '../../constants/enums.js';
import { removePrivateFile, sendPrivateFile } from '../../services/privateStorage.service.js';
import { onboarding, vendorView, publicDocuments, isProfileLocked, missingProfile } from '../../services/vendorOnboarding.service.js';
import { notify } from '../../services/notification/notification.service.js';
import { eligiblePayoutMatch, summarizeBookings } from '../../services/payout.service.js';
import { publish } from '../../services/live.service.js';
import { deletionBlockers, deleteVendorAccount, DELETE_WORD } from '../../services/vendorAccount.service.js';
import { audit } from '../../services/audit.service.js';
import Property from '../../models/Property.js';
import Booking from '../../models/Booking.js';
import { Payout } from '../../models/Finance.js';
import { Notification } from '../../models/Misc.js';
import { Inventory } from '../../models/Inventory.js';
import Vendor from '../../models/Vendor.js';
import { ok, created } from '../../utils/response.js';
import { ApiError } from '../../utils/ApiError.js';
import { toDay, addDays, round2 } from '../../utils/helpers.js';

import { today as platformToday } from '../../utils/clock.js';
export async function dashboard(req, res) {
  const vendor = req.vendor._id;
  const today = platformToday();
  const monthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
  const live = { $nin: ['pending_payment', 'failed', 'expired', 'cancelled'] };
  const [properties, statusCounts, arrivals, departures, pendingApproval, month, recent, inv] = await Promise.all([
    Property.aggregate([{ $match: { vendor } }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
    Booking.aggregate([{ $match: { vendor, status: { $ne: 'pending_payment' } } }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
    Booking.countDocuments({ vendor, checkIn: today, status: 'confirmed' }),
    Booking.countDocuments({ vendor, checkOut: today, status: 'checked_in' }),
    Booking.countDocuments({ vendor, status: 'pending_approval' }),
    Booking.aggregate([{ $match: { vendor, status: live, createdAt: { $gte: monthStart } } }, { $group: { _id: null, bookings: { $sum: 1 }, gross: { $sum: '$pricing.totalAmount' }, net: { $sum: VENDOR_EARNED }, commission: { $sum: '$commission.amount' } } }]),
    Booking.find({ vendor, status: { $ne: 'pending_payment' } }).sort({ createdAt: -1 }).limit(8).select('bookingCode snapshot checkIn checkOut status paymentMethod paymentStatus pricing.totalAmount vendorPayoutAmount primaryGuest.name').lean(),
    Inventory.aggregate([
      { $match: { property: { $in: (await Property.find({ vendor }).select('_id').lean()).map((p) => p._id) }, date: { $gte: today, $lt: addDays(today, 30) } } },
      { $group: { _id: null, total: { $sum: '$totalRooms' }, booked: { $sum: '$booked' } } },
    ]),
  ]);
  ok(res, {
    properties: Object.fromEntries(properties.map((p) => [p._id, p.count])),
    bookings: Object.fromEntries(statusCounts.map((s) => [s._id, s.count])),
    today: { arrivals, departures, pendingApproval },
    month: month[0] || { bookings: 0, gross: 0, net: 0, commission: 0 },
    occupancyNext30: inv[0]?.total ? Math.round((inv[0].booked / inv[0].total) * 100) : 0,
    recent,
    accountStatus: req.vendor.status,
  });
}

// Format checks run only on values being changed, so older records can still be saved
const FORMATS = [
  ['phone', /^[6-9]\d{9}$/, 'Enter a valid 10-digit mobile number'],
  ['pan', /^[A-Z]{5}\d{4}[A-Z]$/i, 'Enter a valid PAN (e.g. ABCDE1234F)'],
  ['gstin', /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/i, 'Enter a valid GSTIN (e.g. 08ABCDE1234F1Z5)'],
];
const BANK_FORMATS = [
  ['accountNumber', /^\d{9,18}$/, 'Account number must be 9 to 18 digits'],
  ['upiId', /^[\w.-]{2,256}@[a-z][a-z0-9.-]{1,64}$/i, 'Enter a valid UPI ID (e.g. name@okhdfcbank)'],
];

/** A suspended account is frozen. An approved one may edit, and the admin is told what changed (never the values). */
function checkCanEdit(vendor) {
  if (vendor.status === 'suspended') throw ApiError.forbidden('Your account is suspended, so details cannot be changed. Contact support.');
}

/** After approval the required details can be changed but never emptied */
function checkNotEmptied(vendor, section) {
  if (vendor.status !== 'approved') return;
  const gone = missingProfile(vendor).filter((m) => m.section === section);
  if (gone.length) throw ApiError.badRequest(`These cannot be empty: ${gone.map((m) => m.label).join(', ')}`);
}

async function recordChange(vendor, section, fields) {
  if (vendor.status !== 'approved' || !fields.length) return;
  await Vendor.updateOne({ _id: vendor._id }, { $push: { profileChanges: { $each: [{ at: new Date(), section, fields }], $slice: -50 } } });
  await notify({
    recipientType: 'admin',
    title: section === 'bank' ? 'Vendor changed bank details' : 'Vendor changed business details',
    body: `${vendor.businessName || vendor.name} (${vendor.email}) changed: ${fields.join(', ')}. Please check it if you did not expect this.`,
    type: 'vendor_profile',
    data: { vendorId: String(vendor._id) },
  }).catch((e) => console.error('[vendor] profile change notice', e.message));
}

export async function updateProfile(req, res) {
  checkCanEdit(req.vendor);
  for (const [key, pattern, message] of FORMATS) {
    const value = req.body[key];
    if (value && value !== req.vendor[key] && !pattern.test(value)) throw ApiError.badRequest(message);
  }
  const pincode = req.body.address?.pincode;
  if (pincode && pincode !== req.vendor.address?.pincode && !/^[1-9]\d{5}$/.test(pincode)) throw ApiError.badRequest('Enter a valid 6-digit pincode');
  const allowed = ['name', 'phone', 'businessName', 'businessType', 'gstin', 'pan', 'address'];
  const same = (a, b) => JSON.stringify(a ?? '') === JSON.stringify(b ?? '');
  const changed = [];
  for (const k of allowed) {
    if (req.body[k] === undefined) continue;
    const before = req.vendor[k]?.toObject ? req.vendor[k].toObject() : req.vendor[k];
    if (!same(before, req.body[k])) changed.push(k);
    req.vendor[k] = req.body[k];
  }
  checkNotEmptied(req.vendor, 'business');
  await req.vendor.save();
  await recordChange(req.vendor, 'business', changed);
  ok(res, req.vendor, undefined, 'Profile updated');
}

export async function updateBank(req, res) {
  checkCanEdit(req.vendor);
  const { accountHolder, accountNumber, ifsc, bankName, upiId, qrUrl } = req.body;
  if (ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/i.test(ifsc)) throw ApiError.badRequest('Invalid IFSC code');
  for (const [key, pattern, message] of BANK_FORMATS) {
    const value = req.body[key];
    if (value && value !== req.vendor.bank?.[key] && !pattern.test(value)) throw ApiError.badRequest(message);
  }
  const next = { accountHolder, accountNumber, ifsc: ifsc?.toUpperCase(), bankName, upiId, qrUrl: qrUrl || req.vendor.bank?.qrUrl };
  const changed = Object.keys(next).filter((k) => String(next[k] ?? '') !== String(req.vendor.bank?.[k] ?? ''));
  // payouts go to this account: an approved vendor proves it is them by typing the password again
  if (req.vendor.status === 'approved' && changed.length) {
    const acc = await Vendor.findById(req.vendor._id).select('+password');
    if (!(await acc.checkPassword(req.body.currentPassword || ''))) throw ApiError.badRequest('Enter your current password to change bank details');
  }
  req.vendor.bank = next;
  checkNotEmptied(req.vendor, 'bank');
  await req.vendor.save();
  await recordChange(req.vendor, 'bank', changed);
  ok(res, req.vendor.bank, undefined, 'Bank details saved');
}

const DOCUMENT_TYPES = ['gst_certificate', 'pan', 'trade_licence', 'property_proof', 'id_proof', 'cancelled_cheque'];

/** One document per type: a new upload replaces the old file. */
export async function uploadDocument(req, res) {
  const { file, vendor } = req;
  if (!file) throw ApiError.badRequest('Choose a file');
  const { type } = req.body;
  const existing = vendor.documents.filter((d) => d.type === type);
  let problem;
  if (!DOCUMENT_TYPES.includes(type)) problem = ApiError.badRequest('Choose a document type');
  else if (isProfileLocked(vendor) && !existing.some((d) => d.status === 'rejected')) problem = ApiError.forbidden('Only a document the admin rejected can be uploaded again');
  if (problem) {
    await removePrivateFile(file.key);
    throw problem;
  }
  const replaced = existing.map((d) => d.file);
  existing.forEach((d) => vendor.documents.pull(d._id));
  vendor.documents.push({ type, file: file.key, mime: file.mimetype });
  await vendor.save();
  await Promise.all(replaced.filter(Boolean).map(removePrivateFile));
  ok(res, publicDocuments(vendor.documents), undefined, 'Document uploaded for verification');
}

/** A vendor can open only their own documents. */
export async function documentFile(req, res) {
  await sendPrivateFile(res, req.vendor.documents.id(req.params.docId));
}

/** Ask the admin to approve the account — only once everything required is filled in */
export async function submitProfile(req, res) {
  const { stage, missing } = onboarding(req.vendor);
  if (stage === 'approved') throw ApiError.conflict('Your account is already approved');
  if (stage === 'review') throw ApiError.conflict('Your profile is already under review');
  if (stage === 'suspended') throw ApiError.forbidden('Your vendor account is suspended');
  if (missing.length) throw ApiError.badRequest(`Complete your profile first: ${missing.map((m) => m.label).join(', ')}`, missing);
  req.vendor.set({ status: 'pending', statusNote: undefined, submittedAt: new Date() });
  await req.vendor.save();
  await notify({ recipientType: 'admin', title: 'Vendor ready for approval', body: `${req.vendor.businessName} (${req.vendor.email}) submitted their business profile`, type: 'vendor_pending', data: { vendorId: req.vendor._id } });
  ok(res, vendorView(req.vendor), undefined, 'Submitted for approval');
}

export async function earnings(req, res) {
  const vendor = req.vendor._id;
  const [paidBookings, eligibleBookings, upcomingPaid, unpaidCashRows, payouts] = await Promise.all([
    Booking.find({
      vendor,
      type: 'hotel',
      paymentStatus: { $in: ['paid', 'partially_refunded'] },
      status: { $in: ['confirmed', 'checked_in', 'checked_out', 'completed', 'cancelled'] },
    })
      .select('paymentMethod pricing.totalAmount pricing.taxes pricing.fees commission.amount vendorPayoutAmount')
      .lean(),
    Booking.find(eligiblePayoutMatch({ vendor }))
      .select('paymentMethod pricing.totalAmount pricing.taxes pricing.fees commission.amount vendorPayoutAmount checkIn checkOut')
      .lean(),
    Booking.aggregate([
      { $match: { vendor, type: 'hotel', payout: null, status: 'confirmed', paymentStatus: 'paid' } },
      { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: '$vendorPayoutAmount' }, gross: { $sum: '$pricing.totalAmount' } } },
    ]),
    Booking.aggregate([
      { $match: { vendor, type: 'hotel', paymentMethod: 'at_property', paymentStatus: 'pending', status: { $in: ['confirmed', 'checked_in'] } } },
      { $group: { _id: null, count: { $sum: 1 }, gross: { $sum: '$pricing.totalAmount' }, adminShare: { $sum: { $multiply: ['$vendorPayoutAmount', -1] } } } },
    ]),
    Payout.find({ vendor }).sort({ createdAt: -1 }).limit(50).lean(),
  ]);

  const allTotals = summarizeBookings(paidBookings);
  const settlement = summarizeBookings(eligibleBookings);
  const up = upcomingPaid[0] || { count: 0, amount: 0, gross: 0 };
  const cashPend = unpaidCashRows[0] || { count: 0, gross: 0, adminShare: 0 };

  ok(res, {
    totals: {
      gross: allTotals.totalGross,
      commission: allTotals.totalCommission,
      taxAndFees: allTotals.totalTaxAndFees,
      net: allTotals.totalVendorShare,
      online: allTotals.online,
      cash: allTotals.cash,
    },
    settlement: {
      ...settlement,
      bookingCount: eligibleBookings.length,
    },
    upcomingPreCheckIn: { count: up.count, amount: round2(up.amount), gross: round2(up.gross) },
    unpaidCash: { count: cashPend.count, gross: round2(cashPend.gross), adminShare: round2(cashPend.adminShare) },
    pendingPayout: { amount: settlement.netAmount, count: eligibleBookings.length },
    payouts,
    bank: req.vendor.bank || {},
  });
}

/** Vendor submits a payout request with bank / UPI / optional QR details; settles eligible online minus cash admin share. */
export async function requestPayout(req, res) {
  const rawBank = req.body.bankDetails || {};
  const b = {
    accountHolder: String(rawBank.accountHolder ?? req.vendor.bank?.accountHolder ?? '').trim(),
    accountNumber: String(rawBank.accountNumber ?? req.vendor.bank?.accountNumber ?? '').trim(),
    ifsc: String(rawBank.ifsc ?? req.vendor.bank?.ifsc ?? '').trim().toUpperCase(),
    bankName: String(rawBank.bankName ?? req.vendor.bank?.bankName ?? '').trim(),
    upiId: String(rawBank.upiId ?? req.vendor.bank?.upiId ?? '').trim(),
    qrUrl: String(rawBank.qrUrl ?? req.vendor.bank?.qrUrl ?? '').trim(),
  };

  const hasBank = Boolean(b.accountHolder && b.accountNumber && b.ifsc && b.bankName);
  const hasUpi = Boolean(b.upiId || b.qrUrl);
  if (!hasBank && !hasUpi) {
    throw ApiError.badRequest('Provide complete bank account details or a UPI ID / QR code');
  }
  if (b.accountNumber && !/^\d{9,18}$/.test(b.accountNumber)) throw ApiError.badRequest('Account number must be 9 to 18 digits');
  if (b.ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(b.ifsc)) throw ApiError.badRequest('Invalid IFSC code');
  if (b.upiId && !/^[\w.-]{2,256}@[a-z][a-z0-9.-]{1,64}$/i.test(b.upiId)) throw ApiError.badRequest('Enter a valid UPI ID');

  const eligible = await Booking.find(eligiblePayoutMatch({ vendor: req.vendor._id }))
    .select('_id paymentMethod pricing.totalAmount pricing.taxes pricing.fees commission.amount vendorPayoutAmount checkIn checkOut')
    .lean();
  if (!eligible.length) throw ApiError.badRequest('No eligible checked-in or completed bookings available to request');

  const s = summarizeBookings(eligible);
  if (s.netAmount <= 0) {
    throw ApiError.badRequest(
      `Net payout is ₹${s.netAmount}. Cash-booking admin share (₹${s.cash.adminShare}) exceeds online receivable (₹${s.online.vendorShare}).`,
    );
  }

  const dates = eligible.flatMap((x) => [x.checkIn, x.checkOut].filter(Boolean).map((d) => new Date(d).getTime()));
  const periodStart = dates.length ? new Date(Math.min(...dates)) : new Date();
  const periodEnd = dates.length ? new Date(Math.max(...dates)) : new Date();
  const ids = eligible.map((x) => x._id);

  const payout = await Payout.create({
    vendor: req.vendor._id,
    periodStart,
    periodEnd,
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
    requestedByVendor: true,
    bankDetails: b,
    status: 'pending',
    note: req.body.note ? String(req.body.note).trim().slice(0, 300) : undefined,
  });

  const claimed = await Booking.updateMany({ _id: { $in: ids }, payout: null }, { $set: { payout: payout._id } });
  if (claimed.modifiedCount !== ids.length) {
    await Booking.updateMany({ payout: payout._id }, { $set: { payout: null } });
    await Payout.deleteOne({ _id: payout._id });
    throw ApiError.conflict('Bookings changed while creating payout request — please try again');
  }

  // Persist QR/UPI onto vendor bank profile if not yet saved (so next request pre-fills it)
  if (b.qrUrl && !req.vendor.bank?.qrUrl) {
    req.vendor.bank = { ...(req.vendor.bank?.toObject?.() || req.vendor.bank || {}), qrUrl: b.qrUrl };
    await req.vendor.save().catch(() => {});
  }

  await notify({
    recipientType: 'admin',
    title: 'New payout request',
    body: `${req.vendor.businessName || req.vendor.name} requested ₹${s.netAmount.toLocaleString('en-IN')}`,
    type: 'payout_requested',
    data: { payoutId: payout._id, vendorId: req.vendor._id },
  });
  publish('payouts');
  created(res, payout, 'Payout request submitted');
}

export async function notifications(req, res) {
  const items = await Notification.find({ recipientType: 'vendor', recipient: req.vendor._id }).sort({ createdAt: -1 }).limit(50).lean();
  ok(res, items, { unread: items.filter((n) => !n.read).length });
}

export async function markRead(req, res) {
  await Notification.updateMany({ recipientType: 'vendor', recipient: req.vendor._id }, { read: true });
  ok(res, null);
}

// ── Delete account (permanent; see services/vendorAccount.service.js) ──
/** GET /vendor/account/deletion — can this account be deleted now, and the word to type */
export async function deletionCheck(req, res) {
  ok(res, { word: DELETE_WORD, suspended: req.vendor.status === 'suspended', blockers: await deletionBlockers(req.vendor._id) });
}
/** DELETE /vendor/account { password, confirm: 'DELETE' } */
export async function deleteAccount(req, res) {
  const done = await deleteVendorAccount(req.vendor._id, { password: req.body?.password, confirm: req.body?.confirm });
  audit(req, 'vendor.account_delete', 'Vendor', req.vendor._id, { businessName: done.businessName, properties: done.properties });
  ok(res, { deleted: true }, null, 'Your partner account has been deleted');
}
