import User from '../../models/User.js';
import Vendor from '../../models/Vendor.js';
import Booking from '../../models/Booking.js';
import Property from '../../models/Property.js';
import PropertyVisit from '../../models/PropertyVisit.js';
import { MessageJob } from '../../models/Messaging.js';
import { env } from '../../config/env.js';
import { stopLink } from './reminderLinks.js';
import { getSettings } from '../settings.service.js';
import { sellerLine } from '../company.service.js';
import { enqueue, mode, providers } from './messaging.service.js';
import { alertBookingEvent } from './appAlerts.js';
import { EVENTS, bookingContext, vendorMoney, apiSplit, money, whatsappMessage, emailMessage } from './templates.js';
import { formatDay, today } from '../../utils/clock.js';

/**
 * The rest of the app only says what happened (`emit…Event`); who is told, on which channel and in what words is
 * decided here and in templates.js. It only queues, and no failure here may reach the caller.
 */
const ruleOff = (settings, event, role, channel) => settings.messaging.disabled?.includes(`${event}:${role}:${channel}`);

/** One message per allowed role × channel × address. `contextFor(role)` = what that reader may be told. */
async function fanOut(event, { contextFor, vendor, customer, booking, key, only }) {
  const settings = await getSettings();
  const { company, messaging } = settings;
  const to = {
    customer: { whatsapp: [customer?.phone], email: [customer?.email] },
    vendor: { whatsapp: [vendor?.phone], email: [vendor?.email] },
    admin: { whatsapp: messaging.adminPhones || [], email: messaging.adminEmails || [] },
  };
  const jobs = [];
  for (const role of only || EVENTS[event].roles) {
    const ctx = contextFor(role);
    const payload = { whatsapp: whatsappMessage(event, role, ctx), email: emailMessage(event, role, ctx, { seller: sellerLine(company) }) };
    // email switched off for this message but still available: keep it as the backup for a failed WhatsApp
    const emails = to[role].email.filter(Boolean);
    const fallback = payload.email && emails.length && messaging.email?.enabled !== false && ruleOff(settings, event, role, 'email')
      ? { to: emails, payload: payload.email } : undefined;
    for (const channel of ['whatsapp', 'email']) {
      if (!payload[channel] || ruleOff(settings, event, role, channel)) continue;
      for (const address of to[role][channel].filter(Boolean)) {
        jobs.push(enqueue({ event, channel, recipientType: role, to: address, payload: payload[channel], booking, dedupeKey: `${event}:${key}:${role}`, ...(channel === 'whatsapp' ? { fallback } : {}) }));
      }
    }
  }
  await Promise.all(jobs);
}

const supportContact = async () => {
  const { brand } = await getSettings();
  return brand.supportPhone || brand.whatsapp || brand.supportEmail;
};

async function aboutBooking(event, booking, { extra, only, key } = {}) {
  const [user, vendor, property] = await Promise.all([
    booking.user ? User.findById(booking.user).select('name email phone').lean() : null,
    // bus and flight bookings have no vendor
    booking.type === 'hotel' && booking.vendor ? Vendor.findById(booking.vendor).select('email phone').lean() : null,
    booking.type === 'hotel' && booking.property ? Property.findById(booking.property).select('checkInTime checkOutTime geo contact cancellationPolicy').lean() : null,
  ]);
  const ctx = bookingContext(booking, { guestName: user?.name, support: await supportContact(), checkInTime: property?.checkInTime, property });
  // revenue fields are read fresh from the record: the copy that raised the event may not carry them
  const record = await Booking.findById(booking._id).select('+financials commission supplierCost').lean();
  // only the hotel's copy knows commission, and only for the two messages that state it
  const own = ['booking.confirmed', 'booking.completed'].includes(event) ? vendorMoney(record?.financials, booking.pricing?.totalAmount) : {};
  // only the team's copy knows the supplier amount and the markup; the guest and the hotel never do
  const contextFor = (role) => (role === 'vendor' ? { ...ctx, ...own } : role === 'admin' ? { ...ctx, ...apiSplit(record, booking.pricing?.totalAmount), ...extra } : ctx);
  if (!only && !extra) alertBookingEvent(event, booking, contextFor).catch(never(`${event} alert`)); // app + browser notification, beside the WhatsApp/email below
  await fanOut(event, {
    contextFor,
    vendor,
    customer: { phone: booking.primaryGuest?.phone || user?.phone, email: booking.primaryGuest?.email || user?.email },
    booking: booking._id,
    key: key || booking._id,
    only,
  });
}

const never = (label) => (e) => console.error('[messaging]', label, e.message);

/** The guest booked: forget the "you did not finish" reminder, also one already waiting in the queue */
async function dropReminders(userId, propertyId) {
  if (!userId || !propertyId) return;
  await PropertyVisit.updateMany({ user: userId, property: propertyId, status: 'waiting' }, { status: 'booked' });
  await MessageJob.updateMany(
    { dedupeKey: { $regex: `^visit\\.abandoned:${userId}:${propertyId}:` }, status: 'queued' },
    { status: 'skipped', error: 'The guest has booked' },
  );
}

/** Call after the booking is saved. Never throws. */
export function emitBookingEvent(event, booking) {
  const copy = typeof booking.toObject === 'function' ? booking.toObject() : { ...booking }; // later edits don't change the message
  if (['booking.pending', 'booking.confirmed'].includes(event)) {
    dropReminders(copy.user?._id || copy.user, copy.property?._id || copy.property).catch(never('drop reminders'));
  }
  return aboutBooking(event, copy).catch(never(`${event} ${copy.bookingCode}`));
}

/** Only on the channels the guest agreed to */
export async function emitVisitReminder({ visit, user, property }) {
  try {
    const dates = visit.checkIn ? `?checkIn=${visit.checkIn}&checkOut=${visit.checkOut}` : '';
    const ctx = { guest: user.name || 'Guest', property: property.name, link: `${env.siteUrl}/stay/${property.slug}${dates}`, stopLink: stopLink(user._id) };
    await fanOut('visit.abandoned', {
      contextFor: () => ctx,
      customer: { phone: user.consent?.whatsapp?.granted && user.phone, email: user.consent?.email?.granted && user.email },
      key: `${user._id}:${property._id}:${visit.day}`,
    });
  } catch (e) { never('visit.abandoned')(e); }
}

export async function emitPayoutEvent(payout) {
  try {
    const vendor = await Vendor.findById(payout.vendor).select('name businessName email phone').lean();
    const ctx = { vendorName: vendor?.businessName || vendor?.name, amount: money(payout.netAmount), reference: payout.reference || 'not given' };
    await fanOut('payout.processed', { contextFor: () => ctx, vendor, key: payout._id });
  } catch (e) { never('payout.processed')(e); }
}

/** At most one a day per property: a broken connection fails on every update */
export async function emitSyncFailure(propertyId, reason) {
  try {
    const property = await Property.findById(propertyId).select('name vendor').lean();
    if (!property) return;
    const vendor = await Vendor.findById(property.vendor).select('email phone').lean();
    const day = today();
    const ctx = { property: property.name, date: formatDay(day, { day: 'numeric', month: 'short', year: 'numeric' }), reason };
    await fanOut('channel.sync_failed', { contextFor: () => ctx, vendor, key: `${property._id}:${day.toISOString().slice(0, 10)}` });
  } catch (e) { never('channel.sync_failed')(e); }
}

/** True when the queue will really email the guest, so the older booking email must not also go */
export async function emailsGuest(event) {
  try {
    const settings = await getSettings();
    return (await mode()) === 'live' && providers.email.configured() && settings.messaging.email?.enabled !== false && !ruleOff(settings, event, 'customer', 'email');
  } catch {
    return false;
  }
}

/**
 * A guest has paid but the supplier cannot be paid yet (FlyShop wallet too low). The guest hears a plain "we are
 * confirming" note, once; the team hears the details, again every 2 hours while it stays unsolved. Never throws.
 */
export function emitSupplierWait(booking, { needed, balance, again = false } = {}) {
  const copy = typeof booking.toObject === 'function' ? booking.toObject() : { ...booking };
  const extra = { ...(needed !== undefined && { walletNeeded: money(needed) }), ...(balance !== undefined && { walletBalance: money(balance) }) };
  const opts = again
    ? { only: ['admin'], key: `${copy._id}:${Math.floor(Date.now() / (2 * 3600_000))}`, extra }
    : { key: `${copy._id}:first`, extra };
  return aboutBooking('booking.supplier_wait', copy, opts).catch(never(`booking.supplier_wait ${copy.bookingCode}`));
}

/** The wallet is under the warning amount. One message per wallet every 6 hours, however often it is checked. */
export async function emitWalletLow({ wallet, balance, threshold, id }) {
  try {
    const ctx = { wallet, balance: money(balance), threshold: money(threshold) };
    await fanOut('wallet.low', { contextFor: () => ctx, key: `${id}:${Math.floor(Date.now() / (6 * 3600_000))}` });
  } catch (e) { never('wallet.low')(e); }
}
