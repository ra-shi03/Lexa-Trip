import { guestStays } from '../guestStays.service.js';
import PropertyVisit from '../../models/PropertyVisit.js';
import Property from '../../models/Property.js';
import Booking from '../../models/Booking.js';
import User from '../../models/User.js';
import { MessageJob } from '../../models/Messaging.js';
import { getSettings } from '../settings.service.js';
import { emitVisitReminder } from './booking.events.js';
import { isQuiet } from './quiet.js';
import { today, dayStart } from '../../utils/clock.js';

/**
 * "You did not finish your booking". Marketing, so only with the guest's consent: a visit is recorded only then,
 * and consent, booking and listing are all checked again just before sending.
 */
const STALE_AFTER = 24 * 3600_000; // too old to be useful (longer than any quiet window)
const KEEP_DAYS = 7;
const BOOKED = ['pending_approval', 'confirmed', 'checked_in', 'checked_out', 'completed', 'failed']; // failed: the payment message already went

const wantsReminders = (user) => Boolean(user?.consent?.whatsapp?.granted || user?.consent?.email?.granted);
const dateOnly = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : undefined);

export async function recordVisit(user, { propertyId, stage, checkIn, checkOut }) {
  const { abandoned } = (await getSettings()).messaging;
  if (!abandoned?.enabled || !wantsReminders(user)) return false;
  if (!(await Property.exists({ _id: propertyId, ...(await guestStays()) }))) return false;
  const now = new Date();
  const set = { lastSeenAt: now, expireAt: new Date(now.getTime() + KEEP_DAYS * 86400_000) };
  if (dateOnly(checkIn) && dateOnly(checkOut)) Object.assign(set, { checkIn, checkOut });
  if (stage === 'checkout') set.stage = 'checkout'; // looking again afterwards does not undo it
  const key = { user: user._id, property: propertyId, day: today().toISOString().slice(0, 10) };
  await PropertyVisit.updateOne(key, { $set: set, $setOnInsert: { firstSeenAt: now } }, { upsert: true })
    .catch((e) => { if (e.code !== 11000) throw e; }); // two tabs at once
  return true;
}

const finish = (visit, status, note) => PropertyVisit.updateOne({ _id: visit._id, status: 'waiting' }, { status, note });

async function remind(visit, now) {
  const shown = await guestStays();
  const [user, property] = await Promise.all([
    User.findById(visit.user).select('name email phone status consent').lean(),
    Property.findOne({ _id: visit.property, ...shown }).select('name slug').lean(),
  ]);
  if (!user || user.status !== 'active' || !wantsReminders(user)) return finish(visit, 'skipped', 'No consent');
  if (!property) return finish(visit, 'skipped', 'Property is not listed');

  const mine = { user: visit.user, property: visit.property };
  // still paying: decide later
  if (await Booking.exists({ ...mine, status: 'pending_payment', holdExpiresAt: { $gt: now } })) return null;
  const since = new Date(visit.firstSeenAt.getTime() - 5 * 60_000);
  const booked = await Booking.exists({
    ...mine,
    $or: [
      { createdAt: { $gte: since }, 'statusHistory.status': { $in: BOOKED } },
      { status: { $in: ['pending_approval', 'confirmed', 'checked_in'] }, checkOut: { $gte: today() } }, // already has a stay there
    ],
  });
  if (booked) return finish(visit, 'booked');
  if (await PropertyVisit.exists({ ...mine, status: 'reminded', remindedAt: { $gte: dayStart(today()) } })) return finish(visit, 'skipped', 'Already reminded today');

  // claim it first, so two runs cannot both send
  const claimed = await PropertyVisit.updateOne({ _id: visit._id, status: 'waiting' }, { status: 'reminded', remindedAt: now });
  if (claimed.modifiedCount) await emitVisitReminder({ visit, user, property });
  return null;
}

/** Job: remind visits that have been quiet for the configured delay. Nothing during quiet hours. */
export async function sendAbandonedReminders({ now = new Date() } = {}) {
  const { abandoned } = (await getSettings()).messaging;
  if (!abandoned?.enabled || isQuiet(abandoned, now)) return 0;
  const due = PropertyVisit.find({
    status: 'waiting',
    lastSeenAt: { $lte: new Date(now.getTime() - abandoned.delayMinutes * 60_000), $gt: new Date(now.getTime() - STALE_AFTER) },
  }).sort({ lastSeenAt: -1 }).lean().cursor();
  for await (const visit of due) await remind(visit, now).catch((e) => console.error('[messaging] reminder', e.message));
  return 0; // the queue reports what it sends
}

/** Saves the guest's choice with when and where it was made; withdrawing also drops what is still waiting */
export async function setConsent(user, choice, source) {
  const at = new Date();
  for (const channel of ['whatsapp', 'email']) {
    const granted = choice[channel];
    if (granted === undefined || Boolean(user.consent?.[channel]?.granted) === granted) continue;
    user.set(`consent.${channel}`, { granted, at, source });
    if (!granted) {
      await MessageJob.updateMany(
        { dedupeKey: { $regex: `^visit\\.abandoned:${user._id}:` }, channel, status: 'queued' },
        { status: 'skipped', error: 'The guest stopped reminders' },
      );
    }
  }
  await user.save();
  if (!wantsReminders(user)) await PropertyVisit.deleteMany({ user: user._id, status: 'waiting' });
  return user;
}
