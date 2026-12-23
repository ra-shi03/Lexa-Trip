/**
 * Small facts about a stay that the confirmation message and the voucher both state, worked out in one place.
 * Times are the property's own ("destination time"): a calendar day plus the property's clock time, no zone maths.
 */
import { parts } from '../../utils/clock.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** "14:00" → "2 PM", "09:30" → "9:30 AM" */
export function clockLabel(hhmm = '') {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(hhmm));
  if (!m) return '';
  const h = Number(m[1]);
  const minutes = m[2] === '00' ? '' : `:${m[2]}`;
  return `${h % 12 || 12}${minutes} ${h < 12 ? 'AM' : 'PM'}`;
}

/** The moment as a plain UTC "wall clock" Date: calendar day (stored as UTC midnight) + the hotel's clock time */
function wall(day, hhmm = '00:00') {
  const d = new Date(day);
  const m = /^(\d{1,2}):(\d{2})/.exec(String(hhmm)) || [0, 0, 0];
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), Number(m[1]), Number(m[2])));
}

const dayText = (d) => `${String(d.getUTCDate()).padStart(2, '0')}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()}, ${WEEKDAYS[d.getUTCDay()]}`;

/** "24-Oct-2026, Saturday, 12 PM (Destination Time)" */
export function stamp(day, hhmm) {
  if (!day) return '-';
  const time = clockLabel(hhmm);
  return `${dayText(wall(day))}${time ? `, ${time}` : ''} (Destination Time)`;
}

/** Date part only, same style: "24-Oct-2026, Saturday" */
export const dayLabel = (day) => (day ? dayText(wall(day)) : '-');

/** The deadline by the rate's rules, whether or not it had already passed */
function deadline(b, property) {
  const policy = property?.cancellationPolicy || {};
  if (b.ratePlan?.refundable === false || ['non_refundable', 'supplier'].includes(policy.type) || !b.checkIn) return null;
  const start = wall(b.checkIn, property?.checkInTime || '14:00');
  return new Date(start.getTime() - (policy.freeCancellationHours ?? 24) * 3600000);
}

/** True when the booking was made after its own free-cancellation deadline (booked close to check-in) */
export function freeWindowClosed(b, property) {
  const until = deadline(b, property);
  if (!until) return false;
  const p = parts(b.createdAt || new Date());
  return until.getTime() <= Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
}

/** The moment free cancellation ends, or null when this booking has no free period */
export function freeUntil(b, property) {
  return freeWindowClosed(b, property) ? null : deadline(b, property);
}

/** What cancelling costs once there is no free period */
const charge = (policy) => (policy.type === 'partial' ? `${policy.penaltyPercent || 0}% of the amount is charged` : 'the first night is charged');

export const closedLine = (property) => `The free cancellation period had already ended when this booking was made. If you cancel, ${charge(property?.cancellationPolicy || {})}.`;

/** One sentence for the guest */
export function cancellationLine(b, property) {
  const policy = property?.cancellationPolicy || {};
  if (b.ratePlan?.refundable === false || policy.type === 'non_refundable') return 'Non-refundable rate.';
  if (policy.type === 'supplier') return 'As per the rate booked. The terms are on your voucher.';
  if (freeWindowClosed(b, property)) return closedLine(property);
  const until = freeUntil(b, property);
  const when = `${dayText(until)}, ${clockLabel(`${String(until.getUTCHours()).padStart(2, '0')}:${String(until.getUTCMinutes()).padStart(2, '0')}`)} (Destination Time)`;
  const after = policy.type === 'partial' ? ` After that ${policy.penaltyPercent || 0}% of the amount is charged.` : ' After that the first night is charged.';
  return `Free Cancellation (100% refund) till ${when}.${after}`;
}

/** The deadline split for the voucher's timeline */
export function freeUntilParts(b, property) {
  const until = freeUntil(b, property);
  if (!until) return null;
  const hhmm = `${String(until.getUTCHours()).padStart(2, '0')}:${String(until.getUTCMinutes()).padStart(2, '0')}`;
  return { short: `${until.getUTCDate()} ${MONTHS[until.getUTCMonth()]}`, full: `${WEEKDAYS[until.getUTCDay()].slice(0, 3)}, ${until.getUTCDate()} ${MONTHS[until.getUTCMonth()]} ${until.getUTCFullYear()}, ${clockLabel(hhmm)}`, time: clockLabel(hhmm) };
}

/** A Google Maps link that opens the hotel by name and address (a place, not bare coordinates); coordinates only when nothing else is known */
export function directionsUrl(property, snapshot = {}) {
  const a = property?.address || {};
  const text = (v) => (typeof v === 'string' ? v : v?.name);
  const parts = [snapshot.propertyName || property?.name, a.line1, a.area, snapshot.address, text(snapshot.city), text(a.city), text(a.state), a.pincode];
  const seen = new Set();
  const q = parts.map((x) => String(x || '').trim()).filter((x) => x && !seen.has(x.toLowerCase()) && seen.add(x.toLowerCase())).join(', ');
  if (q) return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
  const { lat, lng } = property?.geo || {};
  return Number.isFinite(lat) && Number.isFinite(lng) ? `https://www.google.com/maps/search/?api=1&query=${lat},${lng}` : '';
}
