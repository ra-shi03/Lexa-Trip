import crypto from 'node:crypto';
import { env } from '../../../config/env.js';
import { ApiError } from '../../../utils/ApiError.js';
import { encodeId, decodeId } from '../seeded.js';
import { City } from '../../../models/Location.js';
import { escapeRegex } from '../../../utils/helpers.js';
import { call, walletAuth, takesRealMoney, ensureFunds, WalletShort, walletRefused, SupplierError, newRequestId } from '../hotel/flyshop.js';

/**
 * FlyShop bus API ("Client 2.0 Bus"). Flow: Bus_CityList → Bus_Search → Bus_SeatMap → Bus_TempBooking (holds the
 * seats, free) → AddPayment (debits the platform's wallet with FlyShop) → Bus_Ticketing; Bus_Requery,
 * Bus_CancellationCharge and Bus_Cancellation after. Same login as the hotel API.
 * Its search keys are long and short-lived, so a trip id only names the bus and the keys are asked again when needed.
 */

const SEARCH_MS = 4 * 60000;
const CITIES_MS = 24 * 3600000;
const WALLET_PRODUCT = '2'; // AddPayment product id for buses, found on FlyShop's test server (hotels use 26)
const cache = new Map();

function cached(key, fn, ms) {
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  if (cache.size > 300) cache.clear();
  const value = fn().catch((e) => { cache.delete(key); throw e; });
  cache.set(key, { value, until: Date.now() + ms });
  return value;
}

/** The bus login when one is set, else the login shared with hotels and flights */
export const busLogin = () => {
  const { busUserId: userId, busPassword: password } = env.flyshop;
  return userId && password ? { userId, password } : env.flyshop;
};
const busAuth = (requestId) => walletAuth(busLogin(), requestId);
export const busTradeUrl = () => env.flyshop.busTradeUrl || env.flyshop.tradeUrl;
const tradeUrl = busTradeUrl;
/** Read only: the wallet of the bus login (for scripts/checkFlyshopBus.js) */
export const busWallet = () => call(`${tradeUrl()}/GetBalance`, { Auth_Header: busAuth() });
const busCall = (method, body, opts) => call(`${env.flyshop.busUrl}/${method}`, { Auth_Header: busAuth(opts?.requestId), ...body }, opts);
const num = (v) => Number(String(v ?? '').replace(/,/g, '')) || 0;
const clean = (v) => String(v || '').replace(/\s+/g, ' ').trim();

// ── cities ──
// FlyShop names many cities with their state or district, e.g. "Jaipur (Rajasthan)", "Udaipur (Rajasthan)" beside
// "Udaipur (Chhattisgarh)"; guests pick plain names from our own city list.
const plain = (s) => clean(s).toLowerCase();
const letters = (s) => String(s || '').toLowerCase().replace(/[^a-z]/g, '');
const cities = () => cached(`cities|${env.flyshop.busUrl}`, async () => {
  const { CityDetails: list } = await busCall('Bus_CityList', {});
  const exact = new Map();
  const qualified = new Map(); // "udaipur" → [{ id, notes: ['rajasthan'] }, …], oldest (lowest) id first
  for (const c of list || []) {
    const name = plain(c.CityName);
    if (!exact.has(name)) exact.set(name, String(c.CityID));
    const m = /^(.+?)\s*\((.+)\)$/.exec(name);
    if (!m) continue;
    if (!qualified.has(m[1])) qualified.set(m[1], []);
    qualified.get(m[1]).push({ id: String(c.CityID), n: num(c.CityID), notes: m[2].split(',').map(letters) });
  }
  for (const options of qualified.values()) options.sort((a, b) => a.n - b.n);
  return { exact, qualified };
}, CITIES_MS);

/** The state of one of our cities, to choose between FlyShop cities of the same name */
async function stateOf(name) {
  const city = await City.findOne({ name: new RegExp(`^${escapeRegex(clean(name))}$`, 'i') }).select('state').populate('state', 'name').lean().catch(() => null);
  return letters(city?.state?.name);
}

async function cityId(list, name) {
  const wanted = plain(name);
  if (list.exact.has(wanted)) return list.exact.get(wanted);
  const options = list.qualified.get(wanted);
  if (!options?.length) return null;
  if (options.length === 1) return options[0].id;
  const state = (await stateOf(name)).slice(0, 6); // a prefix, as FlyShop misspells some ("Maharastra")
  const same = state && options.find((o) => o.notes.some((n) => n.startsWith(state)));
  return (same || options[0]).id; // else the oldest entry, which is the well-known city
}

// ── times: FlyShop sends India time as "09:01 PM" and a "05:29:00" duration ──
function at(date, clock) {
  const m = /^(\d{1,2}):(\d{2})\s*([AP]M)$/i.exec(clean(clock));
  if (!m) return null;
  const hour = (Number(m[1]) % 12) + (m[3].toUpperCase() === 'PM' ? 12 : 0);
  return new Date(`${date}T${String(hour).padStart(2, '0')}:${m[2]}:00+05:30`);
}
const minutes = (duration) => {
  const m = /^(?:(\d+)\.)?(\d{1,3}):(\d{2})/.exec(clean(duration));
  return m ? num(m[1]) * 1440 + Number(m[2]) * 60 + Number(m[3]) : 0;
};
/** A stop's clock time is within half a day of the journey point it belongs to */
function near(base, date, clock) {
  const t = at(date, clock);
  if (!t) return base;
  const gap = Math.round((base - t) / 86400000);
  return new Date(t.getTime() + gap * 86400000);
}

const policyText = (p) => clean(p).split(';').map((x) => clean(x.replace(/\s*-\s+/, ': '))).filter(Boolean).join('; ');

// ── search ──
/** Names one bus of a search without FlyShop's keys, which change from search to search */
const identity = (b) => crypto.createHash('sha1').update([b.Operator_Name, b.Bus_Type, b.Departure_Time, b.Arrival_Time, b.Duration].join('|')).digest('hex').slice(0, 12);

/** `requestId` is FlyShop's trace id: the calls that follow a search, up to the ticket, repeat it */
const searchKeyOf = (fromId, toId, date) => `search|${env.flyshop.busUrl}|${fromId}|${toId}|${date}`;
const search = (fromId, toId, date) => cached(searchKeyOf(fromId, toId, date), async () => {
  const requestId = newRequestId();
  const [y, m, d] = date.split('-');
  let res;
  try {
    res = await busCall('Bus_Search', { From_City: fromId, To_City: toId, TravelDate: `${m}/${d}/${y}` }, { timeout: 60000, requestId });
  } catch (e) {
    if (e.answered && /no services|no bus/i.test(e.detail)) return { searchKey: '', buses: new Map(), requestId };
    throw e;
  }
  const buses = new Map();
  for (const b of res.Buses || []) {
    const id = identity(b);
    let n = 0;
    while (buses.has(`${id}-${n}`)) n += 1;
    buses.set(`${id}-${n}`, b);
  }
  return { searchKey: res.Search_Key, buses, requestId };
}, SEARCH_MS);

function toTrip(b, key) {
  const departure = at(key.d, b.Departure_Time) || new Date(`${key.d}T00:00:00+05:30`);
  const durationMin = minutes(b.Duration);
  const arrival = new Date(departure.getTime() + durationMin * 60000);
  const type = clean(b.Bus_Type);
  const fares = (b.FareMasters || []).map((f) => num(f.Total_Amount)).filter(Boolean);
  const stop = (id, name, time) => ({ id: String(id), name: clean(name), time: time.toISOString() });
  return {
    id: encodeId({ p: 'fs', ...key }),
    operator: clean(b.Operator_Name),
    busType: type,
    isSleeper: /sleeper/i.test(type.replace(/semi[ -]?sleeper/i, '')),
    isAc: b.AC === true || String(b.AC).toLowerCase() === 'true',
    from: key.fn,
    to: key.tn,
    departure: departure.toISOString(),
    arrival: arrival.toISOString(),
    durationMin,
    fare: fares.length ? Math.min(...fares) : 0,
    seatsAvailable: num(b.Available_Seats),
    amenities: [],
    boardingPoints: (b.BoardingDetails || []).map((p) => stop(p.Boarding_Id, p.Boarding_Name, near(departure, key.d, p.Boarding_Time))),
    droppingPoints: (b.DroppingDetails || []).map((p) => stop(p.Dropping_Id, p.Dropping_Name, near(arrival, arrival.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }), p.Dropping_Time))),
    cancellationPolicy: policyText(b.CancellationPolicy),
  };
}

async function find(tripId) {
  const key = decodeId(tripId);
  if (key?.p !== 'fs') throw ApiError.badRequest('Invalid trip');
  const found = await search(key.f, key.t, key.d);
  const bus = found.buses.get(key.k);
  if (!bus) throw ApiError.conflict('This bus is no longer available. Please search again.');
  const { p, ...rest } = key;
  return { searchKey: found.searchKey, requestId: found.requestId, cacheKey: searchKeyOf(key.f, key.t, key.d), bus, trip: toTrip(bus, rest) };
}

const pointId = (points, name) => (points.find((p) => p.name === name) || points[0])?.id || '';

async function seatMap({ searchKey, requestId, bus, trip }, boardingPoint, droppingPoint) {
  const boarding = pointId(trip.boardingPoints, boardingPoint);
  const dropping = pointId(trip.droppingPoints, droppingPoint);
  const res = await busCall('Bus_SeatMap', { Search_Key: searchKey, Bus_Key: String(bus.Bus_Key), Boarding_Id: boarding, Dropping_Id: dropping }, { requestId });
  if (!res.SeatMap?.length) throw ApiError.conflict('The seat plan of this bus is not available. Please choose another bus.');
  return { ...res, boarding, dropping };
}

/**
 * FlyShop's `Row` is the position across the bus and `Column` the position along it; the site draws one line per
 * position along it. Positions with no seat stay empty, which draws the aisle.
 */
export function toDecks(seats) {
  const zs = [...new Set(seats.map((s) => num(s.ZIndex)))].sort((a, b) => a - b);
  return zs.map((z, i) => {
    const deck = seats.filter((s) => num(s.ZIndex) === z);
    const across = deck.map((s) => num(s.Row));
    const along = [...new Set(deck.map((s) => num(s.Column)))].sort((a, b) => a - b);
    const first = Math.min(...across);
    const width = Math.max(...across) - first + 1;
    const rows = along.map((column) => Array.from({ length: width }, (_, n) => {
      const s = deck.find((x) => num(x.Column) === column && num(x.Row) === first + n);
      if (!s) return null;
      return {
        no: String(s.Seat_Number),
        type: num(s.Length) > 1 || num(s.Width) > 1 ? 'sleeper' : 'seater',
        price: num(s.FareMaster?.Total_Amount),
        available: s.Bookable === true,
        ladiesOnly: s.Ladies_Seat === true,
      };
    }));
    return { name: zs.length > 1 ? (i ? 'Upper deck' : 'Lower deck') : 'Seats', rows };
  });
}

// ── bookings ──
const status = (providerRef, requestId) => busCall('Bus_Requery', { Booking_RefNo: providerRef }, { requestId });
const confirmed = (r) => /confirm/i.test(r.Ticket_Status_Desc);
const cancelled = (p) => /cancel/i.test(p.Status);

export const flyshop = {
  name: 'flyshop',
  get sandbox() { return env.flyshop.busUrl.includes('uat.'); },

  async search({ from, to, date }) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw ApiError.badRequest('Choose a journey date');
    const list = await cities();
    const [f, t] = await Promise.all([from, to].map((n) => cityId(list, n)));
    if (!f || !t) return [];
    const { buses } = await search(f, t, date);
    return [...buses.entries()]
      .map(([k, b]) => toTrip(b, { f, t, d: date, k, fn: clean(from), tn: clean(to) }))
      .filter((x) => x.fare && x.seatsAvailable && new Date(x.departure) > new Date())
      .sort((a, b) => a.departure.localeCompare(b.departure));
  },

  async seatLayout(tripId) {
    const found = await find(tripId);
    const map = await seatMap(found);
    return { trip: found.trip, decks: toDecks(map.SeatMap) };
  },

  /** Temp booking: holds the seats and takes no money. `fare` is FlyShop's price for them. */
  async block({ tripId, seats, passengers, contact, reference, boardingPoint, droppingPoint }) {
    const found = await find(tripId);
    const map = await seatMap(found, boardingPoint, droppingPoint);
    const need = map.Required_PAX_Detail || {};
    if (need.ID_Proof) throw ApiError.badRequest('This bus asks for an ID proof and cannot be booked online yet. Please choose another bus.');
    const chosen = seats.map((no) => map.SeatMap.find((s) => String(s.Seat_Number) === no));
    if (chosen.some((s) => !s || s.Bookable !== true)) throw ApiError.conflict('One or more selected seats are no longer available');
    const woman = (p) => /^f/i.test(p.gender);
    if (chosen.some((s, i) => s.Ladies_Seat && !woman(passengers[i]))) throw ApiError.badRequest('A ladies seat can only be booked for a woman');
    const year = new Date().getFullYear();
    cache.delete(found.cacheKey); // this search (and its RequestId) now belongs to this booking; the next guest gets a new one
    const held = await busCall('Bus_TempBooking', {
      Search_Key: found.searchKey, Bus_Key: String(found.bus.Bus_Key), SeatMap_Key: map.SeatMap_Key,
      Boarding_Id: map.boarding, Dropping_Id: map.dropping,
      Customer_Mobile: contact.phone, Passenger_Mobile: contact.phone, Passenger_Email: contact.email,
      SendSMS: false, SendEmail: false, GST: false, GSTIN: '', GSTINHolderName: '', GSTINHolderAddress: '',
      CorporatePaymentMode: 0, CorporateStatus: '0', CostCenterId: 0, ProjectId: 1, Deal_Key: '', Remarks: reference,
      PAX_Details: passengers.map((p, i) => ({
        PAX_Id: i + 1, Title: woman(p) ? 'Ms' : 'Mr', PAX_Name: clean(p.fullName), Gender: woman(p) ? 1 : 0, Age: Number(p.age),
        DOB: `01/01/${year - Number(p.age)}`, Id_Type: 0, Id_Number: '0', Primary: i === 0, Ladies_Seat: chosen[i].Ladies_Seat === true,
        Seat_Number: seats[i], Penalty_Charge: '', Status: '', Ticket_Number: '',
      })),
    }, { requestId: found.requestId });
    if (held.UpdatedFares?.length) throw new SupplierError('the fare changed before booking', true);
    return {
      blockKey: held.Booking_RefNo,
      requestId: found.requestId,
      fare: Math.round(chosen.reduce((s, x) => s + num(x.FareMaster.Total_Amount), 0) * 100) / 100,
      trip: found.trip,
    };
  },

  /**
   * Books after the guest has paid. `trail` is what earlier attempts reached and `save` records each step before the
   * next one, so a retry never pays FlyShop twice: held → paying → paid → ticketed.
   */
  async book({ providerRef, reference, expectedNet, trail = {}, save }) {
    let stage = trail.stage || 'held';
    const refNo = trail.refNo || providerRef;
    const requestId = trail.requestId || newRequestId(); // missing on bookings held before it was recorded
    if (stage === 'ticketed') return { pnr: trail.pnr, ticketNo: trail.ticketNo, providerRef: refNo };
    if (stage === 'paying') throw new SupplierError(`the wallet payment for ${refNo} had no answer. Check it with FlyShop; it will not be paid again`, true);

    if (stage === 'held') {
      if (!this.sandbox && !takesRealMoney()) throw new SupplierError('live bus ticketing is off while payments are in test mode: save the live payment keys first', true);
      await ensureFunds(busLogin(), tradeUrl(), expectedNet, requestId);
      await save({ stage: 'paying', refNo, requestId });
      let paid;
      try {
        paid = await call(`${tradeUrl()}/AddPayment`, { Auth_Header: busAuth(requestId), ClientRefNo: reference, RefNo: refNo, TransactionType: 0, ProductId: WALLET_PRODUCT });
      } catch (e) {
        if (e.answered) await save({ stage: 'held' }); // refused: nothing was taken
        if (e.answered && walletRefused(e)) throw new WalletShort(e.detail, { needed: expectedNet });
        throw e;
      }
      const debited = num(paid.DebitedAmount);
      stage = 'paid';
      await save({ stage, paymentId: String(paid.PaymentID || ''), debited, overCharged: expectedNet > 0 && debited > expectedNet + 1 });
    }

    let ticket;
    try {
      ticket = await busCall('Bus_Ticketing', { Booking_RefNo: refNo }, { timeout: 90000, requestId });
    } catch (e) {
      const now = await status(refNo, requestId).catch(() => null);
      if (!now || !confirmed(now)) throw e;
      ticket = now;
    }
    const now = await status(refNo, requestId).catch(() => null);
    const pnr = ticket.Transport_PNR || now?.Transport_PNR || refNo;
    const ticketNo = (now?.PAX_Details || []).map((p) => p.Ticket_Number).filter(Boolean).join(', ') || refNo;
    await save({ stage: 'ticketed', pnr, ticketNo });
    return { pnr, ticketNo, providerRef: refNo };
  },

  /** Cancels every seat. FlyShop's final charge decides the refund; it can differ from the one it quoted just before. */
  async cancel({ providerRef, fare, requestId = newRequestId() }) {
    const settle = (penalty) => ({ refundAmount: Math.max(0, Math.round((fare - penalty) * 100) / 100), cancellationCharge: Math.min(fare, penalty) });
    const charged = (r) => (r.BookingChangeRequests || []).reduce((s, x) => s + num(x.Change_Fee), 0);
    const now = await status(providerRef, requestId);
    const open = (now.PAX_Details || []).filter((p) => !cancelled(p));
    if (!open.length && now.PAX_Details?.length) return settle(charged(now)); // cancelled by an earlier attempt
    const tickets = open.map((p) => ({ Seat_Number: String(p.Seat_Number), Ticket_Number: p.Ticket_Number, Transport_PNR: p.TransportPNR || now.Transport_PNR }));
    if (!tickets.length) throw new SupplierError(`no tickets found for ${providerRef}`, true);
    const quote = await busCall('Bus_CancellationCharge', { Booking_RefNo: providerRef, CancelTicket_Details: tickets }, { requestId });
    if (!quote.Cancellable) throw ApiError.conflict('The operator does not allow this ticket to be cancelled now');
    try {
      const done = await busCall('Bus_Cancellation', { Booking_RefNo: providerRef, BusTicketstoCancel: tickets, CancellationCharge_Key: quote.CancellationCharge_Key }, { timeout: 90000, requestId });
      return settle((done.CancellationPenaltyValues || []).reduce((s, x) => s + num(x.Cancellation_Penalty), 0));
    } catch (e) {
      const after = await status(providerRef, requestId).catch(() => null);
      if (!after?.PAX_Details?.length || !after.PAX_Details.every(cancelled)) throw e;
      return settle(charged(after));
    }
  },
};
