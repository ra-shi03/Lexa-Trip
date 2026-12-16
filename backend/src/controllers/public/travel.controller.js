import { busProvider } from '../../services/providers/bus/index.js';
import { flightProvider } from '../../services/providers/flight/index.js';
import { getSettings } from '../../services/settings.service.js';
import { markupRule, markTrip, markLayout, markFlight } from '../../services/markup.service.js';
import { quoteFlight, flightExtrasFor, publicExtras } from '../../services/booking.service.js';
import { quickSearch } from '../../services/providers/quickSearch.js';
import { ok } from '../../utils/response.js';
import { ApiError } from '../../utils/ApiError.js';

async function ensureEnabled(feature) {
  const s = await getSettings();
  if (!s.features[feature]) throw ApiError.forbidden(`${feature === 'buses' ? 'Bus' : 'Flight'} booking is currently unavailable`);
}

export async function busSearch(req, res) {
  await ensureEnabled('buses');
  const { from, to, date } = req.query;
  if (!from || !to || !date) throw ApiError.badRequest('from, to and date are required');
  const rule = await markupRule('bus');
  const p = busProvider();
  const key = JSON.stringify(['bus', p.name, p.sandbox, String(from).trim().toLowerCase(), String(to).trim().toLowerCase(), date]);
  const { value, searching, retryIn } = await quickSearch(key, () => p.search({ from, to, date }));
  // only buses that have not left and still have seats
  const trips = (value || []).filter((t) => t.seatsAvailable > 0 && new Date(t.departure) > new Date()).map((t) => markTrip(rule, t));
  ok(res, trips, { count: trips.length, provider: p.name, sandbox: p.sandbox, searching, retryIn });
}

export async function busSeats(req, res) {
  await ensureEnabled('buses');
  ok(res, markLayout(await markupRule('bus'), await busProvider().seatLayout(req.params.tripId)));
}

/**
 * One way: `outbound`. Round trip (`returnDate`): `outbound` and `inbound`, one flight of each is booked together,
 * plus `combos` where the supplier sells special return fares (each one flies both ways at one price).
 */
export async function flightSearch(req, res) {
  await ensureEnabled('flights');
  const { from, to, date, returnDate, adults = 1, children = 0, infants = 0, cabin = 'economy' } = req.query;
  if (!from || !to || !date) throw ApiError.badRequest('from, to and date are required');
  const p = flightProvider();
  const pax = { adults: +adults, children: +children, infants: +infants, cabin };
  const find = async () => {
    if (!returnDate) return { outbound: await p.search({ from, to, date, ...pax }), inbound: null, combos: [] };
    if (p.searchRound) return p.searchRound({ from, to, date, returnDate, ...pax });
    const [outbound, inbound] = await Promise.all([p.search({ from, to, date, ...pax }), p.search({ from: to, to: from, date: returnDate, ...pax })]);
    return { outbound, inbound, combos: [] };
  };
  const key = JSON.stringify(['flight', p.name, p.sandbox, from, to, date, returnDate || '', pax]);
  const { value, searching, retryIn } = await quickSearch(key, find);
  const found = value || { outbound: [], inbound: returnDate ? [] : null, combos: [] };
  const rule = await markupRule('flight');
  const seated = pax.adults + pax.children;
  // only flights that have not left and have a fare with enough seats for everyone travelling
  const bookable = (f) => new Date(f.departure) > new Date() && (f.seatsLeft === undefined || f.seatsLeft >= seated);
  const priced = (list) => list && list.filter(bookable).map((f) => markFlight(rule, f, seated));
  ok(res, { outbound: priced(found.outbound), inbound: priced(found.inbound), combos: priced(found.combos || []) }, { provider: p.name, sandbox: p.sandbox, searching, retryIn });
}

async function quoteFromQuery(req) {
  await ensureEnabled('flights');
  const { flightId, fareCode, returnId, returnFareCode, adults = 1, children = 0, infants = 0 } = req.query;
  if (!flightId || !fareCode) throw ApiError.badRequest('flightId and fareCode are required');
  if (Boolean(returnId) !== Boolean(returnFareCode)) throw ApiError.badRequest('returnId and returnFareCode go together');
  const pax = { adults: +adults, children: +children, infants: +infants };
  const { company } = await getSettings();
  let quoted;
  try {
    quoted = await quoteFlight({ flightId, fareCode, returnId, returnFareCode, pax, mobile: String(company?.phone || '').replace(/\D/g, '').slice(-10) });
  } catch (e) {
    if (!e.detail) throw e;
    console.error('[flight-api] quote', e.detail);
    throw new ApiError(502, 'Live fares are not available just now. Please try again.');
  }
  return { quoted, pax };
}

/** Live price of the chosen fare(s) and what each passenger must give, before the passenger form */
export async function flightQuote(req, res) {
  const { quoted } = await quoteFromQuery(req);
  const { q, fare, ret, total } = quoted;
  ok(res, {
    flight: { ...q.flight, fares: undefined },
    fare,
    ret,
    total,
    changed: Boolean(q.changed),
    required: q.required || { adult: {}, child: { dob: true }, infant: { dob: true } },
    gst: q.gst || { allowed: false, mandatory: false },
  });
}

/** Seats, meals and baggage that can be added to those fares; asked only when the guest wants them */
export async function flightExtras(req, res) {
  const { quoted, pax } = await quoteFromQuery(req);
  ok(res, publicExtras(await flightExtrasFor(quoted.q, pax)));
}
