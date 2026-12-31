import { shownSources } from '../../services/guestStays.service.js';
import { z } from 'zod';
import User from '../../models/User.js';
import PropertyVisit from '../../models/PropertyVisit.js';
import { recordVisit, setConsent } from '../../services/messaging/abandoned.js';
import Booking from '../../models/Booking.js';
import Property from '../../models/Property.js';
import { Notification, Review, SupportTicket } from '../../models/Misc.js';
import { notify } from '../../services/notification/notification.service.js';
import { pushTicket, alertSupportTeam } from '../../services/support.service.js';
import { ok, created } from '../../utils/response.js';
import { ApiError } from '../../utils/ApiError.js';
import { canReviewBooking } from '../../services/review.service.js';
import { publish } from '../../services/live.service.js';

export const schemas = {
  consent: z.object({ whatsapp: z.boolean().optional(), email: z.boolean().optional(), source: z.enum(['signup', 'checkout', 'preferences']) }),
  visit: z.object({ propertyId: z.string().regex(/^[a-f0-9]{24}$/), stage: z.enum(['viewed', 'checkout']), checkIn: z.string().max(10).optional(), checkOut: z.string().max(10).optional() }),
  profile: z.object({
    name: z.string().trim().min(2, 'Enter your full name').max(80).optional(),
    email: z.string().trim().toLowerCase().email('Enter a valid email').max(120).optional().or(z.literal('')),
    dob: z.string().refine((v) => v === '' || (!Number.isNaN(Date.parse(v)) && new Date(v) <= new Date() && new Date(v).getFullYear() >= 1900), 'Enter a valid date of birth').optional(),
    gender: z.enum(['male', 'female', 'other', 'prefer_not', '']).optional(),
    removeAvatar: z.boolean().optional(),
  }),
  traveller: z.object({
    fullName: z.string().trim().min(2),
    gender: z.enum(['male', 'female', 'other', '']).optional(),
    dob: z.string().optional(),
    phone: z.string().optional(),
    email: z.string().optional(),
    idType: z.enum(['aadhaar', 'passport', 'pan', 'driving_licence', 'voter_id', '']).optional(),
    idNumber: z.string().optional(),
    nationality: z.string().optional(),
  }),
  review: z.object({ bookingId: z.string(), rating: z.coerce.number().int().min(1).max(5), title: z.string().max(120).optional(), comment: z.string().max(2000).optional() }),
  ticket: z.object({ subject: z.string().trim().min(3).max(150), message: z.string().trim().min(3).max(3000), bookingId: z.string().optional(), category: z.string().optional() }),
};

export async function updateProfile(req, res) {
  const { removeAvatar, dob, ...rest } = req.body;
  Object.assign(req.user, rest);
  if (dob !== undefined) req.user.dob = dob ? new Date(dob) : undefined;
  if (removeAvatar) req.user.avatar = undefined;
  await req.user.save();
  ok(res, req.user, undefined, 'Profile updated');
}

export async function uploadAvatar(req, res) {
  if (!req.file) throw ApiError.badRequest('Choose a photo');
  req.user.avatar = req.file.url;
  await req.user.save();
  ok(res, req.user, undefined, 'Profile photo updated');
}

// ── Reminders and offers ──
export async function updateConsent(req, res) {
  const { source, ...choice } = req.body;
  ok(res, await setConsent(req.user, choice, source), undefined, 'Preferences saved');
}
export async function visit(req, res) {
  ok(res, { recorded: await recordVisit(req.user, req.body) });
}

// ── Saved travellers ──
export async function listTravellers(req, res) {
  ok(res, req.user.savedTravellers);
}
export async function addTraveller(req, res) {
  req.user.savedTravellers.push(req.body);
  await req.user.save();
  created(res, req.user.savedTravellers);
}
export async function updateTraveller(req, res) {
  const t = req.user.savedTravellers.id(req.params.id);
  if (!t) throw ApiError.notFound();
  t.set(req.body);
  await req.user.save();
  ok(res, req.user.savedTravellers);
}
export async function removeTraveller(req, res) {
  req.user.savedTravellers.pull(req.params.id);
  await req.user.save();
  ok(res, req.user.savedTravellers);
}

// ── Wishlist (saved properties) ──
export async function wishlist(req, res) {
  const u = await User.findById(req.user._id).populate({ path: 'wishlist', match: await shownSources(), select: 'name slug images minPrice rating starRating address', populate: { path: 'address.city', select: 'name' } }).lean();
  ok(res, u.wishlist);
}
export async function toggleWishlist(req, res) {
  const id = req.params.propertyId;
  if (!(await Property.exists({ _id: id }))) throw ApiError.notFound();
  const has = req.user.wishlist.some((w) => String(w) === id);
  if (has) req.user.wishlist.pull(id);
  else req.user.wishlist.push(id);
  await req.user.save();
  ok(res, { saved: !has, wishlist: req.user.wishlist });
}

// ── Notifications ──
export async function notifications(req, res) {
  const items = await Notification.find({ recipientType: 'user', recipient: req.user._id }).sort({ createdAt: -1 }).limit(50).lean();
  ok(res, items, { unread: items.filter((n) => !n.read).length });
}
export async function markNotificationsRead(req, res) {
  await Notification.updateMany({ recipientType: 'user', recipient: req.user._id, read: false }, { read: true });
  ok(res, null);
}

// ── Reviews ──
export async function createReview(req, res) {
  const b = await Booking.findOne({ _id: req.body.bookingId, user: req.user._id, type: 'hotel' });
  if (!b) throw ApiError.notFound('Booking not found');
  if (!canReviewBooking(b)) throw ApiError.badRequest('You can review only after your stay');
  if (await Review.exists({ booking: b._id, user: req.user._id })) throw ApiError.conflict('You have already reviewed this stay');
  const review = await Review.create({
    property: b.property,
    user: req.user._id,
    booking: b._id,
    rating: req.body.rating,
    title: req.body.title,
    comment: req.body.comment,
    status: 'approved',
  });
  const agg = await Review.aggregate([
    { $match: { property: b.property, status: { $ne: 'rejected' } } },
    { $group: { _id: null, avg: { $avg: '$rating' }, count: { $sum: 1 } } },
  ]);
  await Property.updateOne(
    { _id: b.property },
    { rating: { avg: Math.round((agg[0]?.avg || 0) * 10) / 10, count: agg[0]?.count || 0 } }
  );
  publish('content', { scope: 'reviews', propertyId: b.property });
  if (b.vendor) notify({ recipientType: 'vendor', recipient: b.vendor, title: `New ${review.rating}-star review`, body: `${b.snapshot?.propertyName || 'Your property'}${review.comment ? ` · ${String(review.comment).slice(0, 90)}` : ''}`, type: 'review', data: { propertyId: b.property } }).catch(() => {});
  created(res, review, 'Thanks! Your review and rating have been published.');
}

// ── Support ──
export async function tickets(req, res) {
  ok(res, await SupportTicket.find({ user: req.user._id }).sort({ updatedAt: -1 }).populate('booking', 'bookingCode type').lean());
}
export async function createTicket(req, res) {
  const t = await SupportTicket.create({ user: req.user._id, booking: req.body.bookingId, subject: req.body.subject, category: req.body.category, messages: [{ from: 'user', text: req.body.message }] });
  created(res, t, 'Support request submitted');
  pushTicket(t._id);
  alertSupportTeam(t._id);
}
export async function replyTicket(req, res) {
  const t = await SupportTicket.findOne({ _id: req.params.id, user: req.user._id });
  if (!t) throw ApiError.notFound();
  t.messages.push({ from: 'user', text: String(req.body.message || '').slice(0, 3000) });
  if (t.status === 'resolved') t.status = 'open';
  await t.save();
  ok(res, t);
  pushTicket(t._id);
  alertSupportTeam(t._id, true);
}

/** Delete account: anonymises the profile (bookings are kept for vendor/finance records) and signs the guest out everywhere. */
export async function deleteAccount(req, res) {
  const now = new Date();
  const upcoming = await Booking.countDocuments({
    user: req.user._id,
    status: { $in: ['confirmed', 'pending_approval', 'checked_in'] },
    $or: [{ checkOut: { $gte: now } }, { 'trip.departure': { $gte: now.toISOString() } }, { 'trip.return.departure': { $gte: now.toISOString() } }],
  });
  if (upcoming) throw ApiError.badRequest(`You have ${upcoming} upcoming trip${upcoming > 1 ? 's' : ''}. Cancel or complete them before deleting your account.`);
  const u = req.user;
  u.phone = `deleted_${u._id}`;
  u.name = 'Deleted user';
  u.email = undefined; u.avatar = undefined; u.dob = undefined; u.gender = '';
  u.savedTravellers = []; u.wishlist = []; u.favouriteCities = [];
  u.consent = undefined;
  u.status = 'blocked';
  await u.save();
  await PropertyVisit.deleteMany({ user: u._id });
  ok(res, { deleted: true }, null, 'Account deleted');
}
