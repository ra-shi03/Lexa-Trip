import { getSettings } from './settings.service.js';
import { dayStart } from '../utils/clock.js';
import { round2 } from '../utils/helpers.js';

/**
 * Cancellation charges for the platform's own (vendor) stays: Admin → Settings → Cancellation charges (master only).
 * The admin ticks the conditions that apply and sets each charge. Several can be ticked: the one whose time window the
 * cancellation falls in is used, and if two windows overlap the higher charge applies. Nothing ticked = free.
 * Supplier (API) stays, buses and flights are not touched: their provider's own terms and charges apply.
 */
export const TIER_LIMITS = { hours: 24 * 60, percent: 100 };

export const tierLabel = (t) => (t.fromHours === null ? 'After the check-in time' : t.toHours === null ? `More than ${t.fromHours} hours before check-in` : t.fromHours === 0 ? `Less than ${t.toHours} hours before check-in` : `${t.fromHours} to ${t.toHours} hours before check-in`);

/** Hours until check-in (negative once it has passed): the property's check-in time on the check-in day, in the platform timezone */
export function hoursToCheckIn(booking, property) {
  const [h, m] = String(property?.checkInTime || '14:00').split(':').map(Number);
  const checkInAt = dayStart(booking.checkIn).getTime() + ((h || 0) * 60 + (m || 0)) * 60000;
  return (checkInAt - Date.now()) / 3600000;
}

/** What the admin sent, made safe. Windows are in hours before check-in; the "after check-in" tier is fixed. */
export function cleanCharges(input = {}, current = {}) {
  const num = (v, min, max, fallback) => { const n = Number(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback; };
  const tiers = (Array.isArray(input.tiers) ? input.tiers : current.tiers || []).map((t) => {
    const late = t.key === 'late';
    const fromHours = late ? null : Math.round(num(t.fromHours, 0, TIER_LIMITS.hours, 0));
    let toHours = late ? 0 : t.toHours === null || t.toHours === '' ? null : Math.round(num(t.toHours, 0, TIER_LIMITS.hours, 0));
    if (!late && toHours !== null && toHours <= fromHours) toHours = fromHours + 1; // an empty window can never match
    return { key: String(t.key).replace(/[^\w-]/g, '').slice(0, 20), enabled: t.enabled === true, fromHours, toHours, percent: Math.round(num(t.percent, 0, TIER_LIMITS.percent, 0) * 100) / 100 };
  });
  return {
    enabled: input.enabled === true,
    basis: input.basis === 'first_night' ? 'first_night' : 'total',
    graceMinutes: { enabled: input.graceMinutes?.enabled === true, minutes: Math.round(num(input.graceMinutes?.minutes, 1, 24 * 60, 60)) },
    tiers,
  };
}

/** For the admin page: the rules with a readable label on each condition */
export const withLabels = (rules) => ({ ...rules, tiers: rules.tiers.map((t) => ({ ...t, label: tierLabel(t) })) });

/**
 * The charge for cancelling now. Returns null when the admin's rules do not apply (switched off).
 * { percent, amount, rule } — amount is of what the guest paid, never more than it.
 */
export async function chargeFor(booking, property) {
  const rules = (await getSettings()).booking?.cancellationCharges;
  if (!rules?.enabled) return null;
  const paid = booking.pricing.totalAmount;
  const hoursLeft = hoursToCheckIn(booking, property);
  const bookedMinutesAgo = (Date.now() - new Date(booking.createdAt).getTime()) / 60000;
  if (rules.graceMinutes?.enabled && hoursLeft > 0 && bookedMinutesAgo <= rules.graceMinutes.minutes) {
    return { percent: 0, amount: 0, rule: `Free cancellation within ${rules.graceMinutes.minutes} minutes of booking` };
  }
  const hits = rules.tiers.filter((t) => t.enabled && (t.fromHours === null || hoursLeft >= t.fromHours) && (t.toHours === null || hoursLeft < t.toHours));
  const hit = hits.sort((a, b) => b.percent - a.percent)[0];
  if (!hit) return { percent: 0, amount: 0, rule: 'Free cancellation' };
  const base = rules.basis === 'first_night' ? Math.min(paid, (booking.pricing.nightly?.[0]?.amount || 0) * (booking.rooms || 1)) || paid : paid;
  return { percent: hit.percent, amount: Math.min(paid, round2((base * hit.percent) / 100)), rule: `${tierLabel(hit)}: ${hit.percent}% charge` };
}
