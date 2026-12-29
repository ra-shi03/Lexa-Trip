import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { env } from '../../../config/env.js';
import { ApiError } from '../../../utils/ApiError.js';
import { round2 } from '../../../utils/helpers.js';
import { encodeId, decodeId } from '../seeded.js';
import { call, walletAuth, takesRealMoney, ensureFunds, WalletShort, walletRefused, SupplierError, newRequestId } from '../hotel/flyshop.js';

/**
 * FlyShop flight API ("Client 2.0 Air"). Flow: Air_Search → Air_Reprice (live fare + what each passenger must give)
 * → Air_TempBooking (holds the fare, free) → AddPayment (debits the platform's wallet) → Air_Ticketing → Air_Reprint;
 * Air_TicketCancellation after. Same login as the hotel and bus APIs.
 * Its keys are thousands of characters and short-lived, so a flight id only names the flight and the keys are asked
 * again when needed. Times come as the airport's local clock; they are read as India time.
 * A round trip is one FlyShop booking: both flights come from one search, are repriced and held together, and get
 * one reference (each airline gives its own PNR).
 * Extra baggage and meals (Air_GetSSR) and seats (Air_GetSeatMap) are asked after the reprice and sent as
 * BookingSSRDetails in Air_TempBooking; AddPayment then debits fare + extras.
 */

const SEARCH_MS = 4 * 60000;
const QUOTE_MS = 3 * 60000;
const WALLET_PRODUCT = '1'; // AddPayment product id for flights, from FlyShop's sample (bus 2, hotel 26)
const CABINS = { economy: '0', business: '1', first: '2', premium_economy: '3' };
const PAX = { adult: 0, child: 1, infant: 2 };
// Indian airports: a route between two of them is domestic (no passport)
const INDIA = new Set(('DEL BOM BLR MAA HYD CCU GOI GOX JAI UDR JDH AMD PNQ COK TRV IXC KUU SXR IXB VNS LKO IXZ PAT GAU BBI IXR NAG IDR BHO '
  + 'RPR VTZ VGA TIR IXM TRZ CJB IXE MYQ HBX BDQ STV RAJ BHJ IXJ IXL DED ATQ IXA SAG GAY GOP DIB JRH IMF AJL IXS AGR GWL JLR '
  + 'KNU DHM NMI HSR RDP KLH TCR CNN CCJ JSA KQH BKB PGH').split(' '));

const cache = new Map();
function cached(key, fn, ms) {
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  if (cache.size > 200) cache.clear();
  const value = fn().catch((e) => { cache.delete(key); throw e; });
  cache.set(key, { value, until: Date.now() + ms });
  return value;
}

/**
 * Request and response files of each call, for FlyShop's test-case validation: only on its test server and only
 * when FLYSHOP_LOG_DIR is set. Of the login only the RequestId is written; passenger details are, so use test passengers.
 */
async function logged(url, body, opts) {
  const dir = env.flyshop.logDir;
  const keep = async (res) => {
    if (!dir || !url.includes('uat.')) return;
    const name = `${dir}/${new Date().toISOString().replace(/[:.]/g, '-')}-${url.split('/').pop()}`;
    const save = (kind, data) => fs.writeFile(`${name} ${kind}.txt`, JSON.stringify(data, null, 2));
    await fs.mkdir(dir, { recursive: true })
      .then(() => Promise.all([save('Request', { ...body, Auth_Header: { Request_Id: body.Auth_Header?.Request_Id } }), save('Response', res)]))
      .catch((e) => console.error('[flyshop] log', e.message));
  };
  try {
    const res = await call(url, body, opts);
    await keep(res);
    return res;
  } catch (e) {
    await keep({ error: e.detail || e.message });
    throw e;
  }
}
/** The flight login when one is set, else the login shared with hotels and buses */
export const flightLogin = () => {
  const { flightUserId: userId, flightPassword: password } = env.flyshop;
  return userId && password ? { userId, password } : env.flyshop;
};
const flightAuth = (requestId) => walletAuth(flightLogin(), requestId);
export const flightTradeUrl = () => env.flyshop.flightTradeUrl || env.flyshop.tradeUrl;
const tradeUrl = flightTradeUrl;
const airCall = (method, body, opts) => logged(`${env.flyshop.airUrl}/${method}`, { Auth_Header: flightAuth(opts?.requestId), ...body }, opts);
/** Read only: the wallet of the flight login (for scripts/checkFlyshopFlight.js) */
export const flightWallet = () => call(`${tradeUrl()}/GetBalance`, { Auth_Header: flightAuth() });

const num = (v) => Number(String(v ?? '').replace(/,/g, '')) || 0;
const clean = (v) => String(v || '').replace(/\s+/g, ' ').trim();
const titleCase = (s) => clean(s).toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
const usDate = (iso) => { const [y, m, d] = String(iso).slice(0, 10).split('-'); return `${m}/${d}/${y}`; };
/** "12/18/2026 02:10" → Date (India time) */
function at(s) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4}) (\d{1,2}):(\d{2})/.exec(clean(s));
  return m ? new Date(`${m[3]}-${m[1]}-${m[2]}T${m[4].padStart(2, '0')}:${m[5]}:00+05:30`) : null;
}
const minutes = (s) => { const m = /(\d+):(\d{2})/.exec(s || ''); return m ? Number(m[1]) * 60 + Number(m[2]) : 0; };
/** Every value under a key matching `re`, anywhere in a response */
function collect(o, re, out = []) {
  if (Array.isArray(o)) o.forEach((x) => collect(x, re, out));
  else if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) (re.test(k) && v !== null && typeof v !== 'object' ? out.push(v) : collect(v, re, out));
  return out;
}

// ── search ──
// Booking_Type: 0 one way; 1 round trip (an onward and a return list, one flight picked from each);
// 2 special round trip (each result already flies both ways, at one price). `r` = return date, `bt` = Booking_Type.
const ONE_WAY = 0;
const ROUND_TRIP = 1;
const SPECIAL_RETURN = 2;
const searchKey = (k) => `${env.flyshop.airUrl}|${k.f}|${k.t}|${k.d}|${k.r || ''}|${k.bt || 0}|${k.a}|${k.c}|${k.i}|${k.cab}`;
const domestic = (k) => INDIA.has(k.f) && INDIA.has(k.t);

/** `requestId` is FlyShop's trace id: the calls that follow a search, up to the ticket, repeat it */
const search = (k) => cached(searchKey(k), async () => {
  const requestId = newRequestId();
  let res;
  try {
    res = await airCall('Air_Search', {
      Travel_Type: domestic(k) ? 0 : 1,
      Booking_Type: k.bt || ONE_WAY,
      TripInfo: [
        { Origin: k.f, Destination: k.t, TravelDate: usDate(k.d), Trip_Id: 0 },
        ...(k.r ? [{ Origin: k.t, Destination: k.f, TravelDate: usDate(k.r), Trip_Id: 1 }] : []),
      ],
      Adult_Count: String(k.a), Child_Count: String(k.c), Infant_Count: String(k.i),
      Class_Of_Travel: CABINS[k.cab] || '0', InventoryType: 0, Filtered_Airline: [{ Airline_Code: '' }],
    }, { timeout: 60000, requestId });
  } catch (e) {
    if (e.answered && /no (flight|result|availab)|not available/i.test(e.detail)) return { key: '', trips: [[], []], requestId };
    throw e;
  }
  // the answer is large: keep only what the site uses
  const slim = (f) => ({
    Flight_Id: String(f.Flight_Id), Flight_Key: f.Flight_Key, Flight_Numbers: f.Flight_Numbers, Airline_Code: f.Airline_Code,
    Origin: f.Origin, Destination: f.Destination, Segments: f.Segments, GST_Entry_Allowed: f.GST_Entry_Allowed,
    Fares: (f.Fares || []).map(({ FareDetails, ...rest }) => ({ ...rest, FareDetails: (FareDetails || []).map(({ AirportTaxes, ...d }) => d) })),
  });
  const trips = [0, 1].map((id) => ((res.TripDetails || []).find((t) => Number(t.Trip_Id) === id)?.Flights || []).map(slim));
  return { key: res.Search_Key, trips, requestId };
}, SEARCH_MS);

/** Stays the same from one search to the next, unlike FlyShop's Fare_Id */
function fareCode(f) {
  const classes = (f.FareDetails?.[0]?.FareClasses || []).map((c) => `${c.Class_Code}/${c.FareBasis}`).join(',');
  return crypto.createHash('sha1').update([f.ProductClass, classes, f.Refundable].join('|')).digest('hex').slice(0, 12);
}

/**
 * The airline's charges as one line. ValueType 0 = rupees per passenger, 1 = percent of the fare;
 * DurationType 0 = hours before departure, 1 = days.
 */
function charges(list) {
  const rows = (list || []).filter((x) => num(x.Value) > 0);
  const amounts = rows.filter((x) => Number(x.ValueType) === 0).map((x) => num(x.Value));
  const percents = rows.filter((x) => Number(x.ValueType) === 1);
  const lastHours = percents.find((x) => num(x.Value) >= 100 && num(x.DurationFrom) === 0 && Number(x.DurationTypeTo) === 0);
  return {
    from: amounts.length ? Math.min(...amounts) : null,
    fromPercent: percents.length ? Math.min(...percents.map((x) => num(x.Value))) : null,
    noRefundHours: lastHours ? num(lastHours.DurationTo) : null,
  };
}

function cancellationText(refundable, c) {
  if (!refundable) return 'Non-refundable';
  const late = c.noRefundHours ? ` (no refund within ${c.noRefundHours} hours of departure)` : '';
  if (c.from) return `Cancellation fee from ₹${c.from.toLocaleString('en-IN')} per passenger${late}`;
  if (c.fromPercent && c.fromPercent < 100) return `Cancellation fee from ${c.fromPercent}% of the fare${late}`;
  return `Cancellation as per airline rules${late}`;
}

/** "30KG|30KG" (both ways of a special return) → "30KG"; different sides are kept apart */
const bag = (s) => [...new Set(String(s || '').split('|').map(clean).filter(Boolean))].join(' / ') || '—';

function toFare(f, pax) {
  const per = (type) => f.FareDetails.find((d) => Number(d.PAX_Type) === type);
  const counts = [[PAX.adult, pax.a], [PAX.child, pax.c], [PAX.infant, pax.i]];
  if (counts.some(([t, n]) => n > 0 && !per(t))) return null;
  const adult = per(PAX.adult);
  const total = round2(counts.reduce((s, [t, n]) => s + (n ? num(per(t).Total_Amount) * n : 0), 0));
  if (!total) return null;
  const refundable = f.Refundable === true;
  const cls = adult.FareClasses?.[0] || {};
  return {
    code: fareCode(f),
    name: `${titleCase(cls.Class_Desc || f.ProductClass || 'Fare')}${refundable ? '' : ' (non-refundable)'}`,
    perPax: num(adult.Total_Amount),
    total,
    cabinBaggage: bag(adult.Free_Baggage?.Hand_Baggage),
    checkInBaggage: bag(adult.Free_Baggage?.Check_In_Baggage),
    refundable,
    changeFee: charges(adult.RescheduleCharges).from ?? undefined,
    cancellationFee: cancellationText(refundable, charges(adult.CancellationCharges)),
    seats: num(f.Seats_Available),
  };
}

/** Times, stops and flight numbers of one direction */
function legOf(segs) {
  const first = segs[0] || {};
  const last = segs.at(-1) || {};
  const departure = at(first.Departure_DateTime);
  const arrival = at(last.Arrival_DateTime);
  return {
    airline: titleCase(first.Airline_Name || first.Airline_Code),
    airlineCode: clean(first.Airline_Code),
    flightNo: segs.map((s) => `${clean(s.Airline_Code)} ${clean(s.Flight_Number)}`).join(' / '),
    from: clean(first.Origin),
    to: clean(last.Destination),
    departure: departure?.toISOString(),
    arrival: arrival?.toISOString(),
    durationMin: departure && arrival && arrival > departure ? Math.round((arrival - departure) / 60000) : segs.reduce((s, x) => s + minutes(x.Duration), 0),
    stops: Math.max(0, segs.length - 1),
    stopover: segs.length > 1 ? `via ${segs.slice(0, -1).map((s) => s.Destination).join(', ')}` : null,
    segments: segs.map((s) => ({ flightNo: `${clean(s.Airline_Code)} ${clean(s.Flight_Number)}`, from: s.Origin, to: s.Destination, departure: at(s.Departure_DateTime)?.toISOString(), arrival: at(s.Arrival_DateTime)?.toISOString(), terminal: clean(s.Origin_Terminal) })),
  };
}

/**
 * One search result as the site shows it. A special return flies both ways: its return half goes in `return`,
 * and its fares cover both.
 */
function toFlight(raw, k) {
  const all = raw.Segments || [];
  const back = k.bt === SPECIAL_RETURN ? all.filter((s) => s.Return_Flight === true) : [];
  const segs = back.length ? all.filter((s) => s.Return_Flight !== true) : all;
  const leg = legOf(segs);
  const best = new Map();
  for (const f of raw.Fares || []) {
    const fare = toFare(f, k);
    if (fare && (!best.has(fare.code) || best.get(fare.code).total > fare.total)) best.set(fare.code, fare);
  }
  const shown = new Set(); // fares a guest can't tell apart are shown once
  const fares = [...best.values()].sort((a, b) => a.total - b.total)
    .filter((f) => { const k = [f.name, f.total, f.checkInBaggage, f.refundable].join('|'); return !shown.has(k) && shown.add(k); })
    .slice(0, 6);
  const seats = fares.map((f) => f.seats).filter(Boolean);
  return {
    id: encodeId({ p: 'fs', ...k, n: raw.Flight_Id, fn: raw.Flight_Numbers }),
    ...leg,
    airlineCode: leg.airlineCode || raw.Airline_Code,
    cabin: k.cab,
    seatsLeft: seats.length ? Math.min(9, Math.max(...seats)) : 9,
    ...(back.length && { return: legOf(back) }),
    fares,
  };
}

/** `l` in a flight id: 0 = onward list, 1 = return list of the same round-trip search */
async function find(flightId) {
  const k = decodeId(flightId);
  if (k?.p !== 'fs') throw ApiError.badRequest('Invalid flight');
  const { p, n, fn, l = 0, ...key } = k;
  const found = await search(key);
  const list = found.trips[l] || [];
  const raw = list.find((f) => f.Flight_Id === n) || list.find((f) => fn && f.Flight_Numbers === fn);
  if (!raw) throw ApiError.conflict('This flight is no longer available. Please search again.');
  return { key: { ...key, l }, raw, searchKey: found.key, requestId: found.requestId };
}

/** What each passenger type must give, from Air_Reprice; with two flights, whatever either asks for */
function requirements(lists) {
  const out = { adult: {}, child: { dob: true }, infant: { dob: true } };
  for (const r of lists.flat()) {
    const type = Object.keys(PAX).find((t) => PAX[t] === Number(r?.Pax_type));
    if (!type) continue;
    const was = out[type];
    out[type] = {
      dob: Boolean(r.DOB) || type !== 'adult' || Boolean(was.dob),
      passport: Boolean(r.Passport_Number) || Boolean(was.passport),
      passportExpiry: Boolean(r.Passport_Expiry) || Boolean(was.passportExpiry),
      nationality: Boolean(r.Nationality) || Boolean(was.nationality),
      pan: Boolean(r.PanCard_No) || Boolean(was.pan),
    };
  }
  return out;
}

const flightList = (raws, k, l) => raws.map((raw) => toFlight(raw, { ...k, ...(l !== undefined && { l }) }))
  .filter((x) => x.fares.length && x.departure && new Date(x.departure) > new Date())
  .sort((a, b) => a.departure.localeCompare(b.departure));

function searchInput({ from, to, date, returnDate, adults = 1, children = 0, infants = 0, cabin = 'economy' }) {
  const f = String(from).trim().toUpperCase();
  const t = String(to).trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(f) || !/^[A-Z]{3}$/.test(t)) throw ApiError.badRequest('Choose the airports from the list');
  if (f === t) throw ApiError.badRequest('Origin and destination must be different');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw ApiError.badRequest('Choose a travel date');
  if (returnDate !== undefined && (!/^\d{4}-\d{2}-\d{2}$/.test(returnDate) || returnDate < date)) throw ApiError.badRequest('The return date must be on or after the travel date');
  if (+infants > +adults) throw ApiError.badRequest('Each infant must travel with an adult');
  return { f, t, d: date, a: +adults, c: +children, i: +infants, cab: CABINS[cabin] ? cabin : 'economy' };
}

// ── booking ──
const isoToUs = (iso) => (iso ? usDate(iso) : null);
function ageOn(dob, day) {
  const b = new Date(`${dob}T00:00:00Z`);
  const d = new Date(day);
  let years = d.getUTCFullYear() - b.getUTCFullYear();
  if (d.getUTCMonth() < b.getUTCMonth() || (d.getUTCMonth() === b.getUTCMonth() && d.getUTCDate() < b.getUTCDate())) years -= 1;
  return years;
}

/**
 * Checks the passengers against the fare's needs and turns them into FlyShop's PAX_Details. On a round trip the
 * age must fit on both days: an infant is still under 2 on the way back, a child is 2 or more on the way out.
 */
export function paxDetails(passengers, required, travelDay, lastDay = travelDay) {
  const seen = { adult: 0, child: 0, infant: 0 };
  return passengers.map((p, i) => {
    const type = p.type || 'adult';
    seen[type] += 1;
    const label = `${type} ${seen[type]}`;
    const need = required[type] || {};
    const picked = { Mr: 'Mr', Mrs: 'Mrs', Miss: 'Miss', Ms: 'Ms', Mstr: 'Mstr' }[p.title]; // the traveller's own choice, when given
    const female = picked ? /^(Mrs|Miss|Ms)$/.test(picked) : /^f/i.test(p.gender === 'other' ? p.ticketGender : p.gender); // airlines know only the two
    if (need.dob && !p.dob) throw ApiError.badRequest(`Enter the date of birth of ${label}`);
    if (need.passport && !p.passportNumber) throw ApiError.badRequest(`Enter the passport number of ${label}`);
    if (need.passportExpiry && !p.passportExpiry) throw ApiError.badRequest(`Enter the passport expiry date of ${label}`);
    const age = p.dob ? ageOn(p.dob, travelDay) : Number(p.age) || null;
    const ageBack = p.dob ? ageOn(p.dob, lastDay) : age;
    const dates = lastDay === travelDay ? 'on the travel date' : 'on both travel dates';
    if (age !== null) {
      if (type === 'infant' && (age < 0 || ageBack >= 2)) throw ApiError.badRequest(`${label} must be under 2 years old ${dates}`);
      if (type === 'child' && (age < 2 || ageBack >= 12)) throw ApiError.badRequest(`${label} must be 2 to 11 years old ${dates}`);
      if (type === 'adult' && age < 12) throw ApiError.badRequest(`${label} must be 12 or older`);
    }
    const [first, ...rest] = clean(p.fullName).split(' ');
    return {
      Pax_Id: i + 1,
      Pax_type: PAX[type],
      Title: picked || (type === 'adult' ? (female ? 'Ms' : 'Mr') : (female ? 'Miss' : 'Mstr')),
      First_Name: first,
      Last_Name: rest.join(' ') || first,
      Gender: female ? 1 : 0,
      Age: age,
      DOB: isoToUs(p.dob),
      Passport_Number: p.passportNumber || null,
      Passport_Issuing_Country: p.passportNumber ? (p.nationality || 'India') : null,
      Passport_Expiry: isoToUs(p.passportExpiry),
      Nationality: p.nationality || (p.passportNumber ? 'India' : null),
      Pancard_Number: null,
      FrequentFlyerDetails: null,
    };
  });
}

const status = (refNo, requestId) => airCall('Air_Reprint', { Booking_RefNo: refNo, Airline_PNR: '' }, { requestId });
const pnrsOf = (r) => [...new Set(collect(r, /^Airline_PNR$/).map(String).filter(Boolean))];
/** Air_Reprint Ticket_Status_Id: 4 = ticketed; 0, 2, 3 = still in process */
const ticketState = (r) => {
  const ids = collect(r, /^Ticket_Status_Id$/).map(Number);
  if (ids.length && ids.every((x) => x === 4)) return 'done';
  if (ids.some((x) => [0, 2, 3].includes(x))) return 'pending';
  return ids.length ? 'failed' : 'pending';
};
/**
 * Where FlyShop keeps a cancellation (seen on its test server): per passenger and flight leg, in
 * PAXTicketDetails[].TicketDetails[].SegemtWiseChanges[] — CancelRequestId (non-zero once asked) and CancelStatus
 * (LIVE → TOCANCEL while its team works on it → cancelled). BookingChangeRequests stays empty until then.
 */
const legChanges = (p) => (p.PAXTicketDetails || [])
  .flatMap((x) => (x.TicketDetails || []).flatMap((t) => t.SegemtWiseChanges || t.SegmentWiseChanges || []));
const cancelAsked = (p) => legChanges(p).some((s) => num(s.CancelRequestId) > 0 || !/^live$/i.test(clean(s.CancelStatus) || 'live'));
const cancelDone = (p) => {
  const legs = legChanges(p);
  return legs.length > 0 && legs.every((s) => /cancel(l)?ed/i.test(clean(s.CancelStatus)));
};

/**
 * Cancellation charges FlyShop has recorded, or null while any airline PNR of the booking (a round trip may have
 * two) is still being worked on.
 */
function chargeOf(r) {
  const pnrs = r?.AirPNRDetails || [];
  if (!pnrs.length) return null;
  let total = 0;
  for (const p of pnrs) {
    const fees = collect(p.BookingChangeRequests || [], /^(Change_Fee|Cancellation_?Charges?|Cancel_?Charges?|Penalty_?Amount|Airline_?Penalty)$/i).map(num);
    if (!fees.length) {
      if (cancelDone(p)) console.error('[flyshop] cancelled with no charge recorded yet', r.Booking_RefNo, JSON.stringify(p.BookingChangeRequests || []).slice(0, 500));
      return null;
    }
    total += fees.reduce((sum, x) => sum + x, 0);
  }
  return round2(total);
}

// ── seats, meals and baggage ──
const SSR_KIND = { 0: 'baggage', 1: 'meal' }; // SSR_Type; 3 = seat, listed by the seat map instead
const BOOKABLE_SEAT = 1; // SSR_Status of every seat in FlyShop's booked samples
const NOTHING = /^(no ?meal|upto 0 ?kgs?)$/i; // the same as choosing nothing
const route = (x) => `${x.from} → ${x.to}`;
const ssr = (x, name) => ({ id: name, name, price: round2(num(x.Total_Amount)), paxTypes: x.ApplicablePaxTypes || [PAX.adult, PAX.child], key: x.SSR_Key });

/** Air_GetSSR → one group per flight, direction (and segment, where sold by segment) and kind */
function ssrGroups(res, flights) {
  const groups = new Map();
  for (const x of (res.SSRFlightDetails || []).flatMap((f) => f.SSRDetails || [])) {
    const kind = SSR_KIND[x.SSR_Type];
    const name = clean(x.SSR_TypeDesc).replace(/^"+|"+$/g, '');
    const i = flights.findIndex((f) => f.id === String(x.Flight_ID));
    if (!kind || !name || i < 0 || !x.SSR_Key || NOTHING.test(name)) continue;
    const { flight } = flights[i];
    const back = Boolean(flight.return) && Number(x.Leg_Index) === 1;
    const leg = back ? flight.return : flight;
    const seg = x.Segment_Wise ? leg.segments[Number(x.Segment_Id)] : null;
    const id = `${kind}:${i}:${back ? 1 : 0}:${x.Segment_Wise ? x.Segment_Id : 'all'}`;
    if (!groups.has(id)) groups.set(id, { id, kind, flight: i, route: route(seg || leg), options: [] });
    const { options } = groups.get(id);
    if (!options.some((o) => o.id === name)) options.push(ssr(x, name));
  }
  return [...groups.values()].map((g) => ({ ...g, options: g.options.sort((a, b) => a.price - b.price) }));
}

/** Air_GetSeatMap → one group per flight segment, in travel order */
function seatGroups(res, flights) {
  return (res.AirSeatMaps || []).flatMap((map) => {
    const i = flights.findIndex((f) => f.id === String(map.Flight_Id));
    if (i < 0) return [];
    const { flight } = flights[i];
    const segments = [...flight.segments, ...(flight.return?.segments || [])];
    return (map.Seat_Segments || []).map((segment, j) => {
      const rows = (segment.Seat_Row || []).map((row) => {
        const seats = [];
        for (const x of row.Seat_Details || []) {
          const name = clean(x.SSR_TypeName);
          if (!/^\d+[A-Z]/.test(name)) { // the aisle: FlyShop sends a "SEAT" cell (its samples repeat a number)
            if (seats.length) seats.at(-1).aisle = true;
            continue;
          }
          if (!x.SSR_Key) continue;
          const seat = { ...ssr(x, name), available: Number(x.SSR_Status) === BOOKABLE_SEAT };
          const at = seats.findIndex((s) => s.id === name);
          if (at < 0) seats.push(seat);
          else seats[at] = { ...(seats[at].available ? seats[at] : seat), aisle: true };
        }
        return seats;
      }).filter((r) => r.length);
      return { id: `seat:${i}:${j}`, kind: 'seat', flight: i, route: segments[j] ? route(segments[j]) : route(flight), rows };
    }).filter((g) => g.rows.some((r) => r.some((s) => s.available)));
  });
}

/** Air_GetSeatMap wants passengers; only their number and type matter for the map */
const standIns = ({ adults = 1, children = 0 }) => [...Array(adults).fill(PAX.adult), ...Array(children).fill(PAX.child)].map((type, i) => ({
  Pax_Id: i + 1, Pax_type: type, Title: type === PAX.child ? 'Mstr' : 'Mr', First_Name: 'Passenger', Last_Name: String.fromCharCode(65 + i), Gender: 0,
  Age: null, DOB: null, Passport_Number: null, Passport_Issuing_Country: null, Passport_Expiry: null, Nationality: null, FrequentFlyerDetails: null,
}));

export const flyshop = {
  name: 'flyshop',
  get sandbox() { return env.flyshop.airUrl.includes('uat.'); },
  hasLiveQuote: true,

  async search(input) {
    const k = searchInput(input);
    const { trips } = await search(k);
    return flightList(trips[0], k);
  },

  /**
   * Round trip: one search gives the onward and the return list (a pair is booked together). Within India the
   * airlines also sell special return fares, each flying both ways at one price: those come as `combos`.
   */
  async searchRound(input) {
    const k = { ...searchInput(input), r: input.returnDate, bt: ROUND_TRIP };
    const [normal, special] = await Promise.all([
      search(k),
      domestic(k) ? search({ ...k, bt: SPECIAL_RETURN }).catch((e) => { console.error('[flyshop] special return', e.detail || e.message); return null; }) : null,
    ]);
    return {
      outbound: flightList(normal.trips[0], k, 0),
      inbound: flightList(normal.trips[1], k, 1),
      combos: special ? flightList(special.trips[0], { ...k, bt: SPECIAL_RETURN }) : [],
    };
  },

  /**
   * Live price of the chosen fare, or of an onward and a return fare together (`returnId`, `returnCode`).
   * `hold` is for this adapter only: the keys Air_TempBooking needs; never sent to a client.
   */
  async fareQuote(flightId, code, pax, { mobile, returnId, returnCode } = {}) {
    if (!/^\d{10}$/.test(mobile || '')) throw new SupplierError('add the company mobile number in Business setup (FlyShop needs it)', true);
    const legs = [await find(flightId), ...(returnId ? [await find(returnId)] : [])];
    const codes = [code, returnCode];
    const { key } = legs[0];
    if (returnId) {
      const [a, b] = legs;
      const same = (x) => searchKey({ ...x.key, l: 0 });
      if (a.key.l !== 0 || b.key.l !== 1 || same(a) !== same(b) || a.searchKey !== b.searchKey) throw ApiError.conflict('Please search again and choose both flights from the same results.');
    } else if (key.bt === ROUND_TRIP) {
      throw ApiError.badRequest('Choose the return flight too');
    }
    const chosen = legs.map((l, i) => l.raw.Fares.find((x) => fareCode(x) === codes[i]));
    if (chosen.some((x) => !x)) throw ApiError.conflict('This fare is no longer available. Please choose another one.');
    if (pax && (pax.adults !== key.a || pax.children !== key.c || pax.infants !== key.i)) throw ApiError.badRequest('The passengers do not match the search. Please search again.');
    const { searchKey: s, requestId } = legs[0];
    const res = await cached(`quote|${s}|${flightId}|${code}|${returnId || ''}|${returnCode || ''}`, () => airCall('Air_Reprice', {
      Search_Key: s,
      AirRepriceRequests: legs.map((l, i) => ({ Flight_Key: l.raw.Flight_Key, Fare_Id: chosen[i].Fare_Id })),
      Customer_Mobile: mobile, GST_Input: 'false', SinglePricing: true,
    }, { timeout: 60000, requestId }), QUOTE_MS);
    const answers = res.AirRepriceResponses || [];
    const priced = legs.map(({ raw, key: k }, i) => {
      const out = answers.find((x) => String(x?.Flight?.Flight_Id) === raw.Flight_Id) || answers[i];
      if (!out?.Flight?.Fares?.length) throw ApiError.conflict('This fare is no longer available. Please choose another one.');
      const flight = toFlight({ ...raw, ...out.Flight, Flight_Id: raw.Flight_Id, Flight_Numbers: raw.Flight_Numbers, Segments: out.Flight.Segments?.length ? out.Flight.Segments : raw.Segments }, k);
      const fare = flight.fares[0];
      if (!fare) throw ApiError.conflict('This fare is no longer available. Please choose another one.');
      return { out, flight, fare: { ...fare, code: codes[i] } };
    });
    const [first, second] = priced;
    if (second && second.flight.departure < first.flight.arrival) throw ApiError.badRequest('The return flight must leave after the onward flight lands');
    return {
      flight: first.flight,
      fare: first.fare,
      ...(second && { ret: { flight: second.flight, fare: second.fare } }),
      changed: priced.some((x) => x.out.Flight.IsFareChange === true),
      required: requirements(priced.map((x) => x.out.Required_PAX_Details || [])),
      gst: {
        allowed: priced.every((x) => x.out.Flight.GST_Entry_Allowed !== false),
        mandatory: priced.some((x) => x.out.Flight.Fares[0].GSTMandatory === true),
      },
      hold: { s, requestId, search: searchKey(key), fks: priced.map((x) => x.out.Flight.Flight_Key), ids: legs.map((l) => l.raw.Flight_Id), day: key.d, lastDay: key.r || key.d, mobile },
    };
  },

  /**
   * What can be added to a quoted fare: groups of baggage, meals (`options`) and seat maps (`rows`). `key` is
   * FlyShop's and is never sent to a client. A list the airline does not sell is simply missing.
   */
  async extras(quote, pax) {
    const { s, fks, ids, requestId } = quote.hold;
    const flights = [quote.flight, quote.ret?.flight].filter(Boolean).map((flight, i) => ({ flight, id: ids[i] }));
    const ask = (method, body) => cached(`${method}|${fks.join('|')}|${pax.adults}|${pax.children}`, () => airCall(method, body, { timeout: 60000, requestId }), QUOTE_MS);
    const answers = await Promise.allSettled([
      ask('Air_GetSSR', { Search_Key: s, AirSSRRequestDetails: fks.map((fk) => ({ Flight_Key: fk })) }),
      ask('Air_GetSeatMap', { Search_Key: s, Flight_Keys: fks, PAX_Details: standIns(pax) }),
    ]);
    answers.filter((a) => a.status === 'rejected').forEach((a) => console.error('[flyshop] extras', a.reason.detail || a.reason.message));
    const [ssrs, seats] = answers.map((a) => (a.status === 'fulfilled' ? a.value : {}));
    return [...ssrGroups(ssrs, flights), ...seatGroups(seats, flights)];
  },

  /** Air_TempBooking: holds the fare (both flights of a round trip) and takes no money. Returns FlyShop's reference. */
  async hold({ quote, reference, passengers, contact, gst, agencyMobile, extras = [] }) {
    if (!this.sandbox && !takesRealMoney()) throw new SupplierError('live flight ticketing is off while payments are in test mode: save the live Razorpay keys first', true);
    const required = quote.required;
    const body = {
      Customer_Mobile: agencyMobile || quote.hold.mobile,
      Passenger_Mobile: contact.phone,
      WhatsAPP_Mobile: null,
      Passenger_Email: contact.email,
      PAX_Details: paxDetails(passengers, required, quote.hold.day, quote.hold.lastDay),
      GST: Boolean(gst?.number),
      GST_Number: gst?.number || '',
      GST_HolderName: gst?.name || '',
      GST_Address: gst?.address || '',
      GST_Email: gst?.email || '',
      BookingFlightDetails: quote.hold.fks.map((fk, i) => ({
        Search_Key: quote.hold.s, Flight_Key: fk,
        BookingSSRDetails: extras.filter((x) => x.flight === i).map((x) => ({ Pax_Id: x.pax + 1, SSR_Key: x.key })),
      })),
      CostCenterId: 0, ProjectId: 0, BookingRemark: reference, CorporateStatus: 0, CorporatePaymentMode: 0,
      MissedSavingReason: null, CorpTripType: null, CorpTripSubType: null, TripRequestId: null, BookingAlertIds: null,
    };
    if (quote.gst?.mandatory && !body.GST) throw ApiError.badRequest('This fare needs your company GST details');
    const { requestId } = quote.hold;
    cache.delete(quote.hold.search); // this search (and its RequestId) now belongs to this booking; the next guest gets a new one
    const held = await airCall('Air_TempBooking', body, { timeout: 90000, requestId });
    if (!held.Booking_RefNo) throw new SupplierError('no booking reference came back', true);
    return { refNo: held.Booking_RefNo, requestId };
  },

  /**
   * Books after the guest has paid. Each step is saved before the next, so a retry never pays FlyShop twice and
   * never asks for a second ticket: held → paying → paid → ticketing → ticketed.
   */
  async book({ providerRef, reference, expectedNet, trail = {}, save }) {
    let stage = trail.stage || 'held';
    const refNo = trail.refNo || providerRef;
    const requestId = trail.requestId || newRequestId(); // missing on bookings held before it was recorded
    if (stage === 'ticketed') return { pnr: trail.pnr, ticketNo: trail.ticketNo, providerRef: refNo };
    if (stage === 'paying') throw new SupplierError(`the wallet payment for ${refNo} had no answer. Check it with FlyShop; it will not be paid again`, true);

    if (stage === 'held') {
      await ensureFunds(flightLogin(), tradeUrl(), expectedNet, requestId);
      await save({ stage: 'paying', refNo, requestId });
      let paid;
      try {
        paid = await logged(`${tradeUrl()}/AddPayment`, { Auth_Header: flightAuth(requestId), ClientRefNo: reference, RefNo: refNo, TransactionType: 0, ProductId: WALLET_PRODUCT });
      } catch (e) {
        if (e.answered) await save({ stage: 'held' }); // refused: nothing was taken
        if (e.answered && walletRefused(e)) throw new WalletShort(e.detail, { needed: expectedNet });
        throw e;
      }
      const debited = num(paid.DebitedAmount);
      stage = 'paid';
      await save({ stage, paymentId: String(paid.PaymentID || ''), debited, overCharged: expectedNet > 0 && debited > expectedNet + 1 });
    }

    if (stage === 'paid') {
      // asked once only: after an unclear answer FlyShop wants the status read, not a second ticketing call
      await save({ stage: 'ticketing' });
      try {
        await airCall('Air_Ticketing', { Booking_RefNo: refNo, Ticketing_Type: '1' }, { timeout: 120000, requestId });
      } catch (e) {
        console.error('[flyshop] Air_Ticketing', refNo, e.detail || e.message);
      }
    }

    const now = await status(refNo, requestId);
    const state = ticketState(now);
    if (state !== 'done') {
      throw new SupplierError(state === 'pending'
        ? `the airline has not issued ticket ${refNo} yet; read its status again later`
        : `ticketing failed for ${refNo}; check it with FlyShop before refunding`, true);
    }
    const pnr = pnrsOf(now).join(', ') || refNo;
    const ticketNo = [...new Set(collect(now, /^Ticket_?Number$/).map(String).filter(Boolean))].join(', ') || pnr;
    await save({ stage: 'ticketed', pnr, ticketNo });
    return { pnr, ticketNo, providerRef: refNo };
  },

  /**
   * Sends every passenger and flight of the booking to FlyShop's cancellation queue (normal cancellation, with the
   * airline's charge), one request per airline PNR. A PNR already sent is skipped, so asking again is safe.
   * The charge is often known only later: then `pending` is returned and `cancellationCharge` is asked again.
   */
  async cancel({ providerRef, pnr, fare, requestId = newRequestId() }) {
    const before = await status(providerRef, requestId);
    const pnrs = before.AirPNRDetails || [];
    if (!pnrs.length) throw new SupplierError(`no flights found for ${providerRef}`, true);
    for (const p of pnrs) {
      if (cancelAsked(p) || (p.BookingChangeRequests || []).length) continue; // already in FlyShop's queue
      const paxIds = [...new Set(collect(p, /^Pax_Id$/).map(String))];
      const details = [];
      for (const f of p.Flights || []) {
        for (const s of f.Segments || [{ Segment_Id: 0 }]) {
          for (const id of paxIds.length ? paxIds : ['1']) details.push({ FlightId: String(f.Flight_Id), PassengerId: id, SegmentId: String(s.Segment_Id ?? 0) });
        }
      }
      if (!details.length) throw new SupplierError(`no flights found for ${providerRef}`, true);
      await airCall('Air_TicketCancellation', {
        RefNo: providerRef, Airline_PNR: clean(p.Airline_PNR) || String(pnr || '').split(',')[0].trim(),
        CancelCode: '015', ReqRemarks: 'Please cancel my ticket with applicable penalty', CancellationType: 0,
        AirTicketCancelDetails: details,
      }, { timeout: 90000, requestId });
    }
    const penalty = await this.cancellationCharge({ providerRef, requestId });
    if (penalty === null) return { pending: true, refundAmount: 0, cancellationCharge: 0 };
    return { refundAmount: Math.max(0, round2(fare - penalty)), cancellationCharge: Math.min(fare, penalty) };
  },

  async cancellationCharge({ providerRef, requestId }) {
    const r = await status(providerRef, requestId).catch(() => null);
    return r ? chargeOf(r) : null;
  },
};
