import Booking from '../../models/Booking.js';
import { emitBookingEvent } from './booking.events.js';
import { parts, daysFromToday } from '../../utils/clock.js';

const FROM_HOUR = 10;
const UNTIL_HOUR = 21; // nothing late at night

/**
 * "Your stay is tomorrow", from 10 AM platform time. Runs often and is safe to repeat: the queue keeps one copy
 * per booking and person. Channel bookings are left to the channel that sold them.
 */
export async function sendCheckinReminders({ now = new Date() } = {}) {
  const { hour } = parts(now);
  if (hour < FROM_HOUR || hour >= UNTIL_HOUR) return 0;
  const stays = Booking.find({ status: 'confirmed', checkIn: daysFromToday(1), type: 'hotel', source: { $ne: 'channel' } }).lean().cursor();
  for await (const booking of stays) await emitBookingEvent('booking.checkin_reminder', booking);
  return 0; // the queue reports what it sends
}
