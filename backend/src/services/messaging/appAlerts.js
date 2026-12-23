import { notify } from '../notification/notification.service.js';
import { Notification } from '../../models/Misc.js';

/**
 * In-app notification + browser/phone push for the booking events that were not announced yet, so every important
 * moment reaches the guest, the hotel and the team. Called from booking.events.js beside the WhatsApp/email queue.
 * (Booking confirmed / received / cancelled for the guest and the hotel already have their own notice in booking.service.js.)
 * Text never carries commission, payout or supplier amounts.
 */
const WHEN = (c) => (c.checkIn ? `${c.property}, check-in ${c.checkIn}` : c.property);
const ALERTS = {
  'booking.checkin_reminder': {
    customer: { title: 'Your stay is tomorrow', body: (c) => WHEN(c), type: 'checkin_reminder' },
    vendor: { title: 'Guest arriving tomorrow', body: (c) => `${c.guest} · ${c.code}`, type: 'checkin_reminder' },
  },
  'booking.completed': {
    customer: { title: 'Hope you enjoyed your stay', body: (c) => `Tell others about ${c.property}: leave a rating`, type: 'booking_completed' },
  },
  'booking.refund': {
    customer: { title: 'Your refund has started', body: (c) => `Refund for ${c.code} is on its way to your payment method`, type: 'refund' },
  },
  'booking.payment_failed': {
    customer: { title: 'Payment did not go through', body: (c) => `${c.code}: no money was kept. You can try again`, type: 'payment_failed' },
    admin: { title: 'A payment failed', body: (c) => `${c.code} · ${c.property}`, type: 'payment_failed' },
  },
  'booking.confirmed': { admin: { title: 'New booking confirmed', body: (c) => `${c.code} · ${c.property}`, type: 'booking_new' } },
  'booking.pending': { admin: { title: 'Booking waiting for confirmation', body: (c) => `${c.code} · ${c.property}`, type: 'booking_pending' } },
  'channel.booking': {
    vendor: { title: 'New booking from a channel', body: (c) => `${c.code} · ${c.property}`, type: 'channel_booking' },
    admin: { title: 'New channel booking', body: (c) => `${c.code} · ${c.property}`, type: 'channel_booking' },
  },
  'channel.cancelled': {
    vendor: { title: 'A channel booking was cancelled', body: (c) => `${c.code} · ${c.property}`, type: 'channel_cancelled' },
    admin: { title: 'A channel booking was cancelled', body: (c) => `${c.code} · ${c.property}`, type: 'channel_cancelled' },
  },
};

/** Never throws; one alert per booking, event and person even if the event is raised twice */
export async function alertBookingEvent(event, booking, ctxFor) {
  const rules = ALERTS[event];
  if (!rules) return;
  const who = { customer: booking.user, vendor: booking.type === 'hotel' ? booking.vendor : null, admin: null };
  for (const [role, rule] of Object.entries(rules)) {
    try {
      const recipientType = role === 'customer' ? 'user' : role;
      const recipient = who[role];
      if (role !== 'admin' && !recipient) continue;
      const mark = `${event}:${booking._id}`;
      if (await Notification.exists({ recipientType, ...(recipient && { recipient }), type: rule.type, 'data.mark': mark })) continue;
      const c = ctxFor(role);
      await notify({ recipientType, recipient, title: rule.title, body: rule.body(c), type: rule.type, data: { bookingId: booking._id, mark } });
    } catch (e) { console.error('[alert]', event, role, e.message); }
  }
}
