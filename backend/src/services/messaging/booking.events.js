import User from '../../models/User.js';
import Vendor from '../../models/Vendor.js';
import { getSettings } from '../settings.service.js';
import { sellerLine } from '../company.service.js';
import { enqueue, mode, providers } from './messaging.service.js';
import { bookingContext, vendorMoney, whatsappMessage, emailMessage, ROLES } from './templates.js';
import Booking from '../../models/Booking.js';

/**
 * Booking code only says what happened (`emitBookingEvent`); who is told, on which channel and in what words is
 * decided here. It only queues, and no failure here may reach the booking.
 */
const ruleOff = (settings, event, role, channel) => settings.messaging.disabled?.includes(`${event}:${role}:${channel}`);

async function queueAll(event, booking) {
  const settings = await getSettings();
  const [user, vendor] = await Promise.all([
    booking.user ? User.findById(booking.user).select('name email phone').lean() : null,
    // bus and flight bookings have no vendor
    booking.type === 'hotel' && booking.vendor ? Vendor.findById(booking.vendor).select('email phone').lean() : null,
  ]);
  const { brand, company, messaging } = settings;
  const ctx = bookingContext(booking, { guestName: user?.name, support: brand.supportPhone || brand.whatsapp || brand.supportEmail });
  const to = {
    customer: { whatsapp: [booking.primaryGuest?.phone || user?.phone], email: [booking.primaryGuest?.email || user?.email] },
    vendor: { whatsapp: [vendor?.phone], email: [vendor?.email] },
    admin: { whatsapp: messaging.adminPhones || [], email: messaging.adminEmails || [] },
  };
  const record = vendor && event === 'booking.confirmed' ? await Booking.findById(booking._id).select('+financials').lean() : null;
  const jobs = [];
  for (const role of ROLES) {
    if (role === 'vendor' && !vendor) continue;
    const own = role === 'vendor' ? { ...ctx, ...vendorMoney(record?.financials, booking.pricing?.totalAmount) } : ctx; // only the hotel's copy knows commission
    const payload = { whatsapp: whatsappMessage(event, role, own), email: emailMessage(event, role, own, { seller: sellerLine(company) }) };
    for (const channel of ['whatsapp', 'email']) {
      if (!payload[channel] || ruleOff(settings, event, role, channel)) continue;
      for (const address of to[role][channel].filter(Boolean)) {
        jobs.push(enqueue({ event, channel, recipientType: role, to: address, payload: payload[channel], booking: booking._id, dedupeKey: `${event}:${booking._id}:${role}` }));
      }
    }
  }
  await Promise.all(jobs);
}

/** Call after the booking is saved. Never awaited by a request that matters, never throws. */
export function emitBookingEvent(event, booking) {
  const copy = typeof booking.toObject === 'function' ? booking.toObject() : { ...booking }; // later edits don't change the message
  return queueAll(event, copy).catch((e) => console.error('[messaging]', event, copy.bookingCode, e.message));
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
