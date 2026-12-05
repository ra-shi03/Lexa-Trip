import User from '../../models/User.js';
import Vendor from '../../models/Vendor.js';
import Booking from '../../models/Booking.js';
import Property from '../../models/Property.js';
import { getSettings } from '../settings.service.js';
import { sellerLine } from '../company.service.js';
import { enqueue, mode, providers } from './messaging.service.js';
import { EVENTS, bookingContext, vendorMoney, money, whatsappMessage, emailMessage } from './templates.js';
import { formatDay, today } from '../../utils/clock.js';

/**
 * The rest of the app only says what happened (`emit…Event`); who is told, on which channel and in what words is
 * decided here and in templates.js. It only queues, and no failure here may reach the caller.
 */
const ruleOff = (settings, event, role, channel) => settings.messaging.disabled?.includes(`${event}:${role}:${channel}`);

/** One message per allowed role × channel × address. `contextFor(role)` = what that reader may be told. */
async function fanOut(event, { contextFor, vendor, customer, booking, key }) {
  const settings = await getSettings();
  const { company, messaging } = settings;
  const to = {
    customer: { whatsapp: [customer?.phone], email: [customer?.email] },
    vendor: { whatsapp: [vendor?.phone], email: [vendor?.email] },
    admin: { whatsapp: messaging.adminPhones || [], email: messaging.adminEmails || [] },
  };
  const jobs = [];
  for (const role of EVENTS[event].roles) {
    const ctx = contextFor(role);
    const payload = { whatsapp: whatsappMessage(event, role, ctx), email: emailMessage(event, role, ctx, { seller: sellerLine(company) }) };
    for (const channel of ['whatsapp', 'email']) {
      if (!payload[channel] || ruleOff(settings, event, role, channel)) continue;
      for (const address of to[role][channel].filter(Boolean)) {
        jobs.push(enqueue({ event, channel, recipientType: role, to: address, payload: payload[channel], booking, dedupeKey: `${event}:${key}:${role}` }));
      }
    }
  }
  await Promise.all(jobs);
}

const supportContact = async () => {
  const { brand } = await getSettings();
  return brand.supportPhone || brand.whatsapp || brand.supportEmail;
};

async function aboutBooking(event, booking) {
  const [user, vendor, property] = await Promise.all([
    booking.user ? User.findById(booking.user).select('name email phone').lean() : null,
    // bus and flight bookings have no vendor
    booking.type === 'hotel' && booking.vendor ? Vendor.findById(booking.vendor).select('email phone').lean() : null,
    event === 'booking.checkin_reminder' ? Property.findById(booking.property).select('checkInTime').lean() : null,
  ]);
  const ctx = bookingContext(booking, { guestName: user?.name, support: await supportContact(), checkInTime: property?.checkInTime });
  const record = vendor ? await Booking.findById(booking._id).select('+financials').lean() : null;
  // only the hotel's copy knows commission, and only for the two messages that state it
  const own = ['booking.confirmed', 'booking.completed'].includes(event) ? vendorMoney(record?.financials, booking.pricing?.totalAmount) : {};
  await fanOut(event, {
    contextFor: (role) => (role === 'vendor' ? { ...ctx, ...own } : ctx),
    vendor,
    customer: { phone: booking.primaryGuest?.phone || user?.phone, email: booking.primaryGuest?.email || user?.email },
    booking: booking._id,
    key: booking._id,
  });
}

const never = (label) => (e) => console.error('[messaging]', label, e.message);

/** Call after the booking is saved. Never throws. */
export function emitBookingEvent(event, booking) {
  const copy = typeof booking.toObject === 'function' ? booking.toObject() : { ...booking }; // later edits don't change the message
  return aboutBooking(event, copy).catch(never(`${event} ${copy.bookingCode}`));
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
    return mode() === 'live' && providers.email.configured() && settings.messaging.email?.enabled !== false && !ruleOff(settings, event, 'customer', 'email');
  } catch {
    return false;
  }
}
