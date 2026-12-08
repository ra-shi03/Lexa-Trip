import { getSettings } from './settings.service.js';
import { round2 } from '../utils/helpers.js';

/**
 * The platform's own addition on top of supplier (API) prices — Admin → Finance → API & markup.
 * It never applies to vendor stays: those earn commission. Units: hotel = per room-night, bus = per seat,
 * flight = per passenger. Customers only ever see the final price.
 */
export const MARKUP_SERVICES = ['hotel', 'bus', 'flight'];

export const markupRule = async (service) => (await getSettings()).markup?.[service] || { type: 'percent', value: 0 };

/** Selling price of one unit: whole rupees once a markup applies, untouched when there is none */
export function sell(rule, net) {
  const value = Number(rule?.value) || 0;
  if (!value) return net;
  return Math.round(net + (rule.type === 'flat' ? value : (net * value) / 100));
}

// ── bus ──
export const markTrip = (rule, trip) => ({ ...trip, fare: sell(rule, trip.fare) });
export const markLayout = (rule, { trip, decks }) => ({
  trip: markTrip(rule, trip),
  decks: decks.map((d) => ({ ...d, rows: d.rows.map((row) => row.map((seat) => seat && { ...seat, price: sell(rule, seat.price) })) })),
});

/** What the guest pays for the chosen seats; `supplierFare` is what the operator charges */
export async function busFare(provider, { tripId, seats, supplierFare }) {
  const rule = await markupRule('bus');
  if (!rule.value) return { fare: supplierFare, markup: 0 };
  const all = (await provider.seatLayout(tripId)).decks.flatMap((d) => d.rows.flat()).filter(Boolean);
  const fare = round2(seats.reduce((sum, no) => sum + sell(rule, all.find((s) => s.no === no).price), 0));
  return { fare, markup: round2(fare - supplierFare) };
}

// ── flight ──
/**
 * Markup is per passenger per journey: a special return fare (one price for both ways, `flight.return`) carries a
 * flat markup twice, like an onward and a return flight bought together.
 */
export function markFare(rule, fare, seated, journeys = 1) {
  const perJourney = journeys > 1 && rule?.type === 'flat' ? { ...rule, value: (Number(rule.value) || 0) * journeys } : rule;
  const perPax = sell(perJourney, fare.perPax);
  return { ...fare, perPax, total: round2(fare.total + (perPax - fare.perPax) * seated) };
}
export const journeysOf = (flight) => (flight?.return ? 2 : 1);
export const markFlight = (rule, flight, seated) => ({ ...flight, fares: flight.fares.map((f) => markFare(rule, f, seated, journeysOf(flight))) });
