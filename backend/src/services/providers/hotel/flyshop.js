import fs from 'node:fs/promises';
import { env } from '../../../config/env.js';
import { ApiError } from '../../../utils/ApiError.js';
import { encodeId, decodeId } from '../seeded.js';
import { daysFromToday, platformTimezone } from '../../../utils/clock.js';
import { addDays, dayRange, round2, slugify, toDay } from '../../../utils/helpers.js';

/**
 * FlyShop hotel API ("Hotel API 1.0"). Flow: HotelSearchbyName → HotelSearch → HotelDetails → HotelTempBooking →
 * AddPayment (debits the platform's wallet with FlyShop) → HotelTicketing; HotelRequery / HotelCancellation after.
 * Amounts are for the whole stay and include the supplier's tax. FlyShop has no static hotel list: hotels, rooms
 * and prices only exist for dated searches, and its keys are valid for a short time.
 * The published docs and the live server name some fields differently, so both spellings are read.
 */

const CACHE_MS = 8 * 60000;
export const HOLD_GAP_MS = 15000; // FlyShop wants at least 10-15 seconds between a search and its temp booking (2026-12-31)
const PAGES = 25; // the first answer plus HotelSearchMore calls; a big city needs 11 or more, and the first pages are tiny
const RATES_WAIT_MS = 35000; // hotel page and checkout: the browser waits 60 seconds for these
const cache = new Map();

/** One supplier call per question however many callers ask; failures are not remembered */
function cached(key, fn, ms = CACHE_MS) {
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  for (const [k, v] of cache) if (v.until <= Date.now()) cache.delete(k); // a live city search holds 1000+ hotels
  if (cache.size > 500) cache.clear();
  const value = fn().catch((e) => { cache.delete(key); throw e; });
  cache.set(key, { value, until: Date.now() + ms });
  return value;
}

export class SupplierError extends ApiError {
  /**
   * `detail` is for the log and the admin only (it can mention the wallet); `message` is what a guest may read.
   * answered = the supplier replied with a refusal; false = we don't know whether it acted
   */
  constructor(message, answered) {
    super(502, 'The travel supplier could not complete this. Please try again.');
    this.detail = message;
    this.answered = answered;
  }
}

/** Raised before any money moves: the FlyShop wallet cannot pay this ticket. The booking then waits for a top-up. */
export class WalletShort extends SupplierError {
  constructor(detail, { needed, balance } = {}) {
    super(detail, true);
    this.wallet = true;
    this.needed = needed;
    this.balance = balance;
  }
}
/** FlyShop's own wording for a refused payment because of the balance (the exact text is not documented) */
export const walletRefused = (e) => /insufficient|low balance|not enough|balance|fund/i.test(String(e?.detail || e?.message || ''));

/**
 * FlyShop traces a booking by its RequestId, so one id is used from the search to the ticket (and a later
 * cancellation), and every new booking gets a new one. It travels with the search result and is saved in the
 * booking's `supplierTrail.requestId`; a call outside any booking gets its own.
 */
export const newRequestId = () => `${Date.now()}${Math.floor(Math.random() * 900 + 100)}`;
const auth = (requestId = newRequestId()) => ({ IPAddress: env.flyshop.ipAddress, Password: env.flyshop.password, RequestId: requestId, UserId: env.flyshop.userId });

/** The `Auth_Header` spelling used by the wallet (trade) and bus services */
/** A live ticket is paid from the platform's wallet, so the guest's payment must be real too */
export const takesRealMoney = () => (env.payment.provider === 'razorpay' && String(env.payment.razorpayKeyId).startsWith('rzp_live_')) || (env.payment.provider === 'phonepe' && env.payment.phonepeEnv === 'live');
export const walletAuth = (login = env.flyshop, requestId = newRequestId()) => ({ IP_Address: env.flyshop.ipAddress, Password: login.password, Request_Id: requestId, UserId: login.userId, IMEI_Number: '' });

const walletMemo = new Map();
/** One FlyShop wallet: { balance, credit, lien, at } or { error }. Asked at most once a minute unless `fresh`. */
export async function walletBalance(login, tradeUrl, { fresh = false, requestId } = {}) {
  const key = `${login.userId}|${tradeUrl}`;
  const hit = walletMemo.get(key);
  if (!fresh && hit && hit.until > Date.now()) return hit.value;
  let value;
  try {
    const r = await call(`${tradeUrl}/GetBalance`, { Auth_Header: walletAuth(login, requestId) }, { timeout: 15000 });
    const n = (v) => Number(String(v ?? '').replace(/,/g, '')) || 0;
    value = { balance: n(r.EffectiveBalance), credit: n(r.CreditBalance), lien: n(r.LienBalance), at: new Date() };
  } catch (e) {
    value = { error: String(e.detail || e.message).slice(0, 200), at: new Date() };
  }
  walletMemo.set(key, { value, until: Date.now() + 60_000 });
  return value;
}

/** Throws WalletShort when the wallet is known to be too low. A wallet that cannot be read is not a reason to refuse. */
export async function ensureFunds(login, tradeUrl, needed, requestId) {
  if (!(needed > 0)) return;
  const w = await walletBalance(login, tradeUrl, { fresh: true, requestId });
  if (w.error === undefined && w.balance + 0.5 < needed) {
    throw new WalletShort(`the FlyShop wallet has Rs ${w.balance} and this ticket costs Rs ${needed}`, { needed, balance: w.balance });
  }
}

/**
 * Hotel request body with "/" written as "\/", the way FlyShop writes it in its answers. Both are the same value in
 * JSON; FlyShop asked for the exact text (2026-12-31). It did not cure their -703 on HotelTempBooking.
 * "/" only occurs inside strings in JSON.stringify's output, so replacing it everywhere is safe.
 */
export const hotelJson = (body, space) => JSON.stringify(body, null, space).replace(/\//g, '\\/');

export async function call(url, body, { timeout = 45000, serialize = JSON.stringify } = {}) {
  const login = body.Auth_Header || body.AuthHeader;
  if (!login?.UserId || !login?.Password) throw new SupplierError('the FlyShop user id and password are not set', true);
  const method = url.split('/').pop();
  let json;
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: serialize(body), signal: AbortSignal.timeout(timeout) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    json = await res.json();
  } catch (e) {
    console.error('[flyshop]', method, e.message);
    throw new SupplierError(`${method} did not answer (${e.message})`, false);
  }
  const head = json.ResponseHeader || json.Response_Header || {};
  const code = head.ErrorCode ?? head.Error_Code;
  const status = head.StatusId ?? head.Status_Id;
  if (!(code === '0000' || (String(status) === '11' && !code))) {
    const why = head.ErrorInnerException || head.Error_InnerException || head.ErrorDesc || head.Error_Desc || 'refused';
    console.error('[flyshop]', method, code, why);
    throw Object.assign(new SupplierError(String(why).slice(0, 200), true), { response: json });
  }
  return json;
}

const SHOWN = 4000; // a search answer is far too long for a terminal; the file has all of it
/**
 * Request and response of a hotel call, printed in the terminal and kept as files, to show FlyShop: only on its test
 * server and only when FLYSHOP_LOG_DIR is set. The password is masked. ".txt", so nodemon does not restart on them.
 */
async function trace(method, body, answer) {
  const dir = env.flyshop.logDir;
  if (!dir || !env.flyshop.hotelUrl.includes('uat.')) return;
  const id = body.AuthHeader.RequestId;
  const request = hotelJson({ ...body, AuthHeader: { ...body.AuthHeader, Password: '********' } }, 2);
  const response = hotelJson(answer, 2);
  const shown = response.length > SHOWN ? `${response.slice(0, SHOWN)}\n… [${response.length - SHOWN} more characters in the file]` : response;
  console.log(`\n===== FlyShop hotel ${method} | RequestId ${id} | ${new Date().toISOString()} =====\nPOST ${env.flyshop.hotelUrl}/${method}\nRequest:\n${request}\nResponse:\n${shown}\n===== end ${method} =====\n`);
  const name = `${dir}/${new Date().toISOString().replace(/[:.]/g, '-')}-${id}-${method}`;
  await fs.mkdir(dir, { recursive: true })
    .then(() => Promise.all([fs.writeFile(`${name}-request.txt`, request), fs.writeFile(`${name}-response.txt`, response)]))
    .catch((e) => console.error('[flyshop] log', e.message));
}

const hotelCall = async (method, body, opts) => {
  const sent = { AuthHeader: auth(opts?.requestId), ...body };
  console.log('[flyshop] hotel', method, 'RequestId:', sent.AuthHeader.RequestId);
  try {
    const res = await call(`${env.flyshop.hotelUrl}/${method}`, sent, { ...opts, serialize: hotelJson });
    await trace(method, sent, res);
    return res;
  } catch (e) {
    await trace(method, sent, e.response || { error: e.detail || e.message });
    throw e;
  }
};

const usDate = (d) => { const [y, m, day] = toDay(d).toISOString().slice(0, 10).split('-'); return `${m}/${day}/${y}`; };
const num = (v) => Number(String(v ?? '').replace(/,/g, '')) || 0;
const text = (v) => String(v || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/[ \t]+/g, ' ').trim();
const yes = (v) => v === true || String(v).toLowerCase() === 'true';

// ── destinations and search ──
// FlyShop lists some Indian cities only under their older English names
const OTHER_NAMES = {
  kochi: 'cochin', bengaluru: 'bangalore', mysuru: 'mysore', mangaluru: 'mangalore', puducherry: 'pondicherry',
  gurugram: 'gurgaon', thiruvananthapuram: 'trivandrum', kozhikode: 'calicut', alappuzha: 'alleppey', prayagraj: 'allahabad',
};

async function destination(city, requestId) {
  const country = (city.countryName || 'India').toLowerCase();
  return cached(`dest|${city.slug}|${country}`, async () => {
    const name = city.name.trim().toLowerCase();
    for (const wanted of [name, OTHER_NAMES[name]].filter(Boolean)) {
      const { DestinationList: list } = await hotelCall('HotelSearchbyName', { SearchInput: wanted }, { requestId });
      // "City,State,Country": a city of the same name in another country is never ours
      const cities = (list || []).filter((d) => {
        const parts = d.Label.split(',').map((x) => x.trim().toLowerCase());
        return d.Key === 'City' && parts[0] === wanted && parts.at(-1) === country;
      });
      const found = cities.find((d) => city.stateName && d.Label.toLowerCase().includes(city.stateName.toLowerCase())) || cities[0];
      if (found) return found;
    }
    return null;
  }, 24 * 3600000);
}

/** Adults and children spread evenly over the rooms; FlyShop takes up to two child ages per room */
export const occupancy = (rooms, adults, childAges = []) => Array.from({ length: rooms }, (_, i) => {
  const kids = childAges.filter((_, n) => n % rooms === i);
  return {
    AdultCount: String(Math.floor(adults / rooms) + (i < adults % rooms ? 1 : 0)),
    ChildCount: String(kids.length), Child1Age: String(kids[0] ?? 0), Child2Age: String(kids[1] ?? 0),
  };
});

/** Why a stay can't be asked from FlyShop */
export function unsupported({ rooms, adults, children = 0, childAges = [] }) {
  if (adults < rooms) return 'Each room needs at least one adult';
  if (children > 0) {
    if (childAges.length !== children) return "Enter the age of every child";
    if (children > rooms * 2) return 'This hotel takes up to 2 children in a room. Add another room.';
  }
  return null;
}

const plain = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** FlyShop's own entry for one hotel ("Name,City,State,India"), found by its name; null when it is spelled differently there */
async function hotelDestination({ code, name, city }, requestId) {
  return cached(`dest|hotel|${code}|${plain(name)}`, async () => {
    const { DestinationList: list } = await hotelCall('HotelSearchbyName', { SearchInput: name }, { requestId });
    const places = [city.name, OTHER_NAMES[city.name.trim().toLowerCase()], city.stateName].filter(Boolean).map(plain);
    return (list || []).find((d) => {
      const [first, ...rest] = String(d.Label).split(',');
      return d.Key === 'Hotel' && plain(first) === plain(name) && places.some((x) => plain(rest.join(' ')).includes(x));
    }) || null;
  }, 24 * 3600000);
}

/**
 * One new supplier search with its own RequestId, for a city or (much faster) for one hotel. FlyShop lists hotels in
 * batches, and a big city takes up to a minute on the live server, so this returns with the first batch and `hotels` keeps filling:
 *   find(code, until) → true when listed, false when the search ended without it, undefined when time ran out
 *   finished          → resolves when the last batch is in
 *   take()            → claims the search for one booking (false when it already has one) and asks for no more batches
 */
export async function runSearch(place, { checkIn, checkOut, rooms, adults, childAges = [] }) {
  const requestId = newRequestId();
  const dest = await (place.code ? hotelDestination(place, requestId) : destination(place, requestId));
  const hotels = new Map();
  const s = { searchKey: '', hotels, requestId, at: Date.now(), complete: !dest, taken: false, finished: Promise.resolve(), find: async (code) => hotels.has(code), take: () => { const free = !s.taken; s.taken = true; return free; } };
  if (!dest) return s;
  let res = await hotelCall('HotelSearch', {
    Origin: dest.Label, Key: dest.Key, CheckInDate: usDate(checkIn), CheckOutDate: usDate(checkOut),
    HotelRoomDetail: occupancy(rooms, adults, childAges), RoomCount: String(rooms), TravelType: dest.CountryCode === 'IN' ? 0 : 1,
  }, { timeout: 60000, requestId });
  const waiting = new Set();
  const add = () => {
    (res.HotelDetails || []).forEach((h) => { if (!hotels.has(String(h.HotelId))) hotels.set(String(h.HotelId), h); });
    if (!s.taken) s.at = Date.now();
    waiting.forEach((check) => check());
  };
  s.searchKey = res.SearchKey;
  add();
  s.find = (code, until) => new Promise((resolve) => {
    let timer;
    const end = (answer) => { waiting.delete(check); clearTimeout(timer); resolve(answer); };
    const check = () => { if (hotels.has(code)) end(true); else if (s.complete) end(false); };
    waiting.add(check);
    timer = setTimeout(end, Math.max(0, until - Date.now()), undefined);
    check();
  });
  s.finished = (async () => {
    for (let i = 1; i < PAGES && res.MoreHotels && !s.taken; i += 1) {
      try {
        res = await hotelCall('HotelSearchMore', { SearchID: res.SearchID, SearchKey: res.SearchKey }, { requestId });
      } catch { break; }
      add();
    }
    s.complete = true;
    waiting.forEach((check) => check());
  })();
  return s;
}

const stayId = (stay) => {
  const day = (d) => toDay(d).toISOString().slice(0, 10);
  return `${day(stay.checkIn)}|${day(stay.checkOut)}|${stay.rooms}|${stay.adults}|${(stay.childAges || []).join('-')}`;
};
const searchId = (place, stay) => `search|${place.code ? `hotel-${place.code}` : place.slug}|${stayId(stay)}`;
const search = (place, stay) => cached(searchId(place, stay), () => runSearch(place, stay));
const openSearch = async (place, stay) => {
  const hit = cache.get(searchId(place, stay));
  return hit && hit.until > Date.now() ? hit.value.catch(() => null) : null;
};

/**
 * A search that lists this hotel, or null when it is not on sale: the city search the guest came from when it already has it,
 * then a search for the hotel alone (a few seconds), then the rest of the city search.
 */
async function searchWith(hotel, stay, waitMs) {
  const until = Date.now() + waitMs;
  const listed = await openSearch(hotel.city, stay);
  if (listed?.hotels.has(hotel.code)) return listed;
  if (hotel.name) {
    const own = await search(hotel, stay).catch(() => null);
    if (await own?.find(hotel.code, until)) return own;
  }
  const all = await search(hotel.city, stay);
  const found = await all.find(hotel.code, until);
  // ended early for another guest's booking: this hotel may still be on sale
  if (found === undefined || (!found && all.taken)) throw new SupplierError('the hotel search is still running', false);
  return found ? all : null;
}

/**
 * The search a booking continues: the one the guest has been looking at, taken out of the cache so that no other
 * booking gets its RequestId. A new one when it is too old or already used.
 */
async function takeSearch(hotel, stay) {
  for (let i = 0; i < 3; i += 1) {
    const s = await searchWith(hotel, stay, 40000);
    if (!s) return null;
    for (const place of [hotel, hotel.city]) if (await openSearch(place, stay) === s) cache.delete(searchId(place, stay));
    if (s.take()) return s;
  }
  return null;
}

// ── rooms and rates ──
const MEALS = [
  ['AP', /all meals|full board|breakfast.*lunch.*dinner|american plan(?! modified)/i, 'All meals'],
  ['MAP', /half board|dinner|two meals|modified american/i, 'Breakfast and one meal'],
  ['CP', /breakfast/i, 'Breakfast included'],
];

/** HotelDetails → offers in one shape. Offers we can't sell (pay at hotel, PAN needed, no rooms) are left out. */
export function parseOffers(details, rooms) {
  const raw = details.RatePlanRecommendations?.length
    ? details.RatePlanRecommendations.flatMap((rec) => {
      const plans = rec.RatePlanDetails || [];
      if (!plans.length || !rec.RecommendationId) return [];
      const p = plans[0];
      const list = plans.flatMap((x) => x.RoomDetails || []);
      // the wallet is charged the recommendation total, which can be higher than the sum of its plans
      const total = Math.max(num(rec.TotalAmount), plans.reduce((s, x) => s + num(x.TotalAmount), 0));
      const blocked = plans.some((x) => yes(x.PayatHotel) || yes(x.IsPANMandatory) || x.RoomAvailability === false);
      return blocked ? [] : [{ ...p, total, recommendationId: rec.RecommendationId, roomName: list.map((r) => r.GroupName || r.HotelRoomTypeDesc).join('|'), roomImages: list[0]?.HotelGallery }];
    })
    : (details.HotelRatePlanDetails || []).map((p) => ({ ...p, total: num(p.Total_Amount ?? p.TotalAmount), roomName: p.HotelRoomTypeDesc, roomImages: p.HotelGallery }));

  const best = new Map();
  for (const p of raw) {
    // several rooms come as "Deluxe | Deluxe": the same room type as when one is asked
    const roomName = [...new Set(text(p.roomName).split('|').map((x) => x.trim()).filter(Boolean))].join(' + ');
    if (!roomName || !(p.RateplanId || p.recommendationId) || !p.total) continue;
    if (yes(p.PayatHotel) || yes(p.IsPANMandatory ?? p.PANMandatory) || p.RoomAvailability === false) continue;
    const inclusion = text(p.Inclusion).replace(/[ ,]+$/, '');
    const meal = MEALS.find(([, re]) => re.test(inclusion));
    const refundable = !(p.Refundable !== undefined && p.Refundable !== null && !yes(p.Refundable));
    const offer = {
      roomCode: slugify(roomName).slice(0, 60),
      roomName: roomName.slice(0, 120),
      planCode: `${meal?.[0] || 'EP'}${refundable ? '' : '-NR'}`,
      planName: `${meal?.[2] || 'Room only'}${refundable ? '' : ' (non-refundable)'}`,
      mealPlan: meal?.[0] || 'EP',
      refundable,
      total: round2(p.total),
      rateplanId: p.RateplanId,
      recommendationId: p.recommendationId,
      cancellation: { policy: text(p.CancellationPolicy), base: num(p.TotalAmount ?? p.Total_Amount) || p.total },
      images: [...new Set((p.roomImages || []).map((i) => String(i.ImageURL || '').trim()).filter(Boolean))].slice(0, 8),
      rooms,
    };
    const key = `${offer.roomCode}|${offer.planCode}`;
    if (!best.has(key) || best.get(key).total > offer.total) best.set(key, offer);
  }
  return [...best.values()];
}

// the whole keys: encrypted values can share their ending
const details = (searchKey, hotelKey, requestId) => cached(`details|${hotelKey}|${searchKey}`, () => hotelCall('HotelDetails', { HotelKey: hotelKey, SearchKey: searchKey }, { requestId }));

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
/** "…between date 26 November 2025 00:00 - 03 December 2025 12:29 deduct the amount is-0" → [{ until, penalty }] (India time) */
export function cancellationBands(policy) {
  const at = (s) => {
    const m = /(\d{1,2})[ -]([A-Za-z]+)[ -](\d{4})\s+(\d{1,2}):(\d{2})/.exec(s);
    const month = m ? MONTHS.findIndex((x) => x.startsWith(m[2].toLowerCase())) : -1;
    return month < 0 ? null : new Date(Date.UTC(+m[3], month, +m[1], +m[4], +m[5]) - 330 * 60000);
  };
  return [...String(policy || '').matchAll(/between date (.+?) - (.+?) deduct the amount is\s*-?\s*([\d.,]+)/gi)]
    .map(([, , to, amount]) => ({ until: at(to), penalty: num(amount) }))
    .filter((b) => b.until);
}

/**
 * What a booked stay costs to cancel at `now`, from the terms HotelRequery gives (India time):
 * "Cancel from 30-12-2026 00:00:00 will charge 0.00 | Cancel from 07-02-2027 00:00:00 100% Charge". null = not readable.
 */
export function bookedPenalty(policy, paid, now = Date.now()) {
  const steps = [...String(policy || '').matchAll(/cancel from (\d{2})-(\d{2})-(\d{4}) (\d{2}):(\d{2}):\d{2}\s+(?:will charge\s+([\d.,]+)|([\d.]+)% charge)/gi)]
    .map(([, d, m, y, h, min, amount, percent]) => ({ from: Date.UTC(+y, m - 1, +d, +h, +min) - 330 * 60000, charge: percent ? round2((paid * Number(percent)) / 100) : num(amount) }))
    .filter((x) => x.from <= now)
    .sort((a, b) => b.from - a.from);
  return steps.length ? steps[0].charge : null;
}

/**
 * The same terms for a guest. FlyShop writes its own amounts into the text, which would show the platform's cost,
 * so only dates and shares of the price are passed on. `base` is the rate those amounts are measured against.
 */
export function guestTerms(policy, base) {
  const bands = cancellationBands(policy);
  if (!bands.length || !base) return 'Cancellation charges apply as per the rate booked. Please ask us before booking if you may need to cancel.';
  const when = (d) => d.toLocaleString('en-IN', { timeZone: platformTimezone(), day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  const lines = bands.map((b) => {
    const share = Math.min(100, Math.round((b.penalty / base) * 100));
    return share ? `Until ${when(b.until)}: ${share}% of the amount is charged.` : `Free cancellation until ${when(b.until)}.`;
  });
  return [...lines, 'After that no refund is given.'].join('\n');
}

/**
 * HotelTempBooking body. FlyShop has two: details that come as `RatePlanRecommendations` are booked by
 * RecommendationID with OccupantDetails; details with `HotelRatePlanDetails` by RateplanId with PAXDetails.
 * Every adult is named, spread over the rooms the same way they were searched.
 */
export function tempBooking(key, { reference, rooms, adults, guest, otherGuests = [], specialRequests, agency }) {
  const people = [guest, ...otherGuests].slice(0, Math.max(adults || 1, rooms));
  const seats = occupancy(rooms, people.length).flatMap((r, i) => Array.from({ length: Number(r.AdultCount) }, (_, n) => ({ room: i + 1, type: `Adult ${n + 1}` })));
  const named = people.map((p, i) => {
    const [first, ...rest] = String(p.name).trim().split(/\s+/);
    return { id: i + 1, ...seats[i], Title: p.title, FirstName: first, LastName: rest.join(' ') || first };
  });
  const common = {
    SearchKey: key.s,
    HotelKey: key.h,
    CustomerName: `${guest.title} ${guest.name}`,
    CustomerMobile: guest.phone,
    CustomerAddress: agency.address,
    CustomerPostalCode: agency.pincode,
    OccupantMobile: guest.phone,
    OccupantEmail: guest.email,
  };
  if (key.c) {
    return {
      ...common,
      RecommendationID: key.c,
      CardDetail: { CardCVV: '', CardExpiryDate: '', CardHolderName: '', CardNumber: '' },
      OccupantDetails: named.map((p) => ({ OccupantID: p.id, RoomNo: p.room, OccupantType: p.type, Title: p.Title, FirstName: p.FirstName, LastName: p.LastName })),
      PANNumber: '',
      Remarks: reference,
    };
  }
  return {
    ...common,
    RateplanId: key.r,
    PassengerMobile: guest.phone,
    PassengerEmail: guest.email,
    PAXDetails: named.map((p) => ({ EmployeeID: String(p.id), RoomNo: String(p.room), Passengertyp: p.type, Title: p.Title, FirstName: p.FirstName, LastName: p.LastName })),
    PANnumber: '',
    Remarks: reference,
    SpecialRequestRemarks: String(specialRequests || '').replace(/\s+/g, ' ').trim(),
  };
}

// ── adapter ──
const STAY = (checkIn, rooms = 1, adults = 2) => ({ checkIn, checkOut: addDays(checkIn, 1), rooms, adults });
const stars = (h) => Math.min(5, Math.max(0, Math.round(num(h.StarCategoryId)))) || undefined;

async function inBatches(items, size, fn) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
  return out;
}

export const flyshop = {
  name: 'flyshop',
  get sandbox() { return env.flyshop.hotelUrl.includes('uat.'); },
  partialCatalog: true, // a hotel missing from one day's search is not withdrawn
  taxIncluded: true,
  needsGuestTitle: true,
  unsupported,
  cancellationBands,

  async check() {
    const dest = await destination({ name: 'Mumbai', slug: `check-${Date.now()}` });
    return { ok: Boolean(dest), message: dest ? 'Connected to FlyShop' : 'Connected, but FlyShop returned no destinations' };
  },

  /** Hotels of a city, from a sample one-night search a month ahead */
  async hotels({ city }) {
    const stay = STAY(daysFromToday(30));
    const { searchKey, hotels, requestId, finished } = await search(city, stay);
    await finished;
    const list = [...hotels.values()].slice(0, env.flyshop.maxHotels);
    const out = await inBatches(list, 4, async (h) => {
      let d;
      try {
        d = await details(searchKey, h.HotelKey, requestId);
      } catch {
        return null;
      }
      const offers = parseOffers(d, 1);
      if (!offers.length) return null;
      const images = [...new Set([d.HotelImage, h.HotelImage, ...(d.HotelGallery || []).map((i) => i.ImageURL)].map((u) => String(u || '').trim()).filter(Boolean))].slice(0, 20);
      const rooms = new Map();
      for (const o of offers) {
        const room = rooms.get(o.roomCode) || { code: o.roomCode, name: o.roomName, maxAdults: 4, maxChildren: 0, maxOccupancy: 4, fromNet: o.total, images: o.images, ratePlans: [] };
        room.fromNet = Math.min(room.fromNet, o.total);
        room.ratePlans.push({ code: o.planCode, name: o.planName, mealPlan: o.mealPlan, refundable: o.refundable });
        rooms.set(o.roomCode, room);
      }
      return {
        code: String(h.HotelId),
        name: d.HotelName || h.HotelName,
        starRating: stars(h),
        area: h.Location || '',
        address: text(h.Address || d.Address),
        geo: Number(h.Latitude) && Number(h.Longitude) ? { lat: Number(h.Latitude), lng: Number(h.Longitude) } : null,
        description: text(d.AboutHotel),
        images,
        amenities: String(d.Amenities || '').split(',').map((a) => a.trim()).filter(Boolean).concat((h.HotelFacilities || []).map((f) => String(f.FacilityName).trim())),
        checkInTime: h.CheckInTime || '12:00',
        checkOutTime: h.CheckOutTime || '11:00',
        cancellationPolicy: { type: 'supplier', freeCancellationHours: 0, penaltyPercent: 0, text: 'Cancellation charges depend on the room and rate you choose. They are shown before you pay.' },
        fromNet: Math.min(...offers.map((o) => o.total)),
        rooms: [...rooms.values()],
      };
    });
    return out.filter(Boolean);
  },

  /** Search page: the cheapest price per hotel from one search per city. [{ hotelCode, total }] for the whole stay; `onFound` gets the ones listed so far */
  async offers({ hotels, onFound, ...stay }) {
    if (unsupported(stay)) return [];
    const byCity = new Map();
    for (const h of hotels) if (h.city) byCity.set(h.city.slug, { city: h.city, codes: [...(byCity.get(h.city.slug)?.codes || []), h.code] });
    const found = await Promise.all([...byCity.values()].slice(0, 5).map(async ({ city, codes }) => {
      const s = await search(city, stay);
      const listed = () => codes.flatMap((code) => {
        const total = num(s.hotels.get(code)?.TotalAmount);
        return total ? [{ hotelCode: code, total }] : [];
      });
      const tell = setInterval(() => onFound?.(listed()), 1000);
      onFound?.(listed());
      await s.finished.finally(() => clearInterval(tell));
      // a booking stopped it early: the hotels it did not reach may well be on sale
      if (s.taken && codes.some((code) => !s.hotels.has(code))) { onFound?.(listed()); throw new SupplierError('the city search was taken by a booking', true); }
      return listed();
    }));
    return found.flat();
  },

  /** Every room and plan of the asked hotel(s) for the stay */
  async rates({ hotels, checkIn, checkOut, rooms, adults, children, childAges }) {
    if (unsupported({ rooms, adults, children, childAges })) return [];
    const nights = dayRange(checkIn, checkOut).length;
    const out = [];
    for (const hotel of hotels) {
      const s = await searchWith(hotel, { checkIn, checkOut, rooms, adults, childAges }, RATES_WAIT_MS);
      if (!s) continue;
      const { searchKey, requestId } = s;
      const found = s.hotels.get(hotel.code);
      const d = await details(searchKey, found.HotelKey, requestId);
      for (const o of parseOffers(d, rooms)) {
        const perNight = Math.ceil((o.total / (nights * rooms)) * 100) / 100;
        out.push({
          ...o,
          hotelCode: hotel.code,
          cancellationText: guestTerms(o.cancellation.policy, o.cancellation.base),
          nightly: Array(nights).fill(perNight),
          roomsLeft: Math.max(rooms, 9), // FlyShop only says whether the rate is available
          // what is being booked, not the supplier's keys: hold() asks for new ones. No amounts: guests can read this
          rateKey: encodeId({ city: hotel.city, hotel: hotel.code, name: hotel.name, room: o.roomCode, plan: o.planCode }),
        });
      }
    }
    return out;
  },

  /**
   * Temp booking: holds the room and takes no money. Asked before the guest pays, so a refusal costs nobody anything.
   * It continues the guest's own search (same keys and RequestId, which the booking keeps), as FlyShop expects, and
   * never comes sooner than HOLD_GAP_MS after it. A price that moved meanwhile is reported by FlyShop (IsPriceChanged).
   */
  async hold({ rateKey, reference, checkIn, checkOut, rooms, guests, guest, otherGuests = [], specialRequests, expectedNet, agency, save }) {
    const wanted = decodeId(rateKey);
    if (!wanted?.hotel) throw ApiError.badRequest('This rate is no longer available');
    if (!this.sandbox && !takesRealMoney()) throw new SupplierError('live hotel booking is off while payments are in test mode: save the live payment keys first', true);
    if (!agency?.address || !agency?.pincode) throw new SupplierError('add the company address and PIN code in Business setup', true);
    const s = await takeSearch({ code: wanted.hotel, name: wanted.name, city: wanted.city }, { checkIn, checkOut, rooms, adults: guests?.adults, childAges: guests?.childAges || [] });
    if (!s) throw new SupplierError('the hotel is no longer offered on a new search', true);
    const { searchKey, requestId, at } = s;
    const found = s.hotels.get(wanted.hotel);
    const d = found && await details(searchKey, found.HotelKey, requestId);
    const offer = d && parseOffers(d, rooms).find((o) => o.roomCode === wanted.room && o.planCode === wanted.plan);
    if (!offer) throw new SupplierError('the room is no longer offered on a new search', true);
    if (expectedNet > 0 && offer.total > expectedNet + 1) throw new SupplierError('the price went up on a new search', true);
    const key = { s: searchKey, h: d.HotelKey || found.HotelKey, r: offer.rateplanId, c: offer.recommendationId };
    const wait = at + HOLD_GAP_MS - Date.now();
    if (wait > 0) await new Promise((done) => { setTimeout(done, wait); });
    console.log(`[flyshop] hotel temp booking ${Math.round((Date.now() - at) / 1000)}s after its search`);
    const held = await hotelCall('HotelTempBooking', tempBooking(key, { reference, rooms, adults: guests?.adults, guest, otherGuests, specialRequests, agency }), { requestId });
    if (held.IsPriceChanged) throw new SupplierError('the price changed before booking', true);
    const done = { stage: 'held', refNo: held.BookingRefNo, searchKey, requestId };
    await save(done);
    return done;
  },

  /**
   * Books after the guest has paid. `trail` is what earlier attempts reached and `save` records each step before the
   * next one, so a retry never pays FlyShop twice: held → paying → paid → ticketed.
   */
  async book({ rateKey, reference, checkIn, checkOut, rooms, guests, guest, otherGuests = [], specialRequests, expectedNet, agency, trail = {}, save }) {
    let { stage, refNo, searchKey = decodeId(rateKey)?.s, requestId = newRequestId() } = trail; // defaults: held before these were recorded
    if (stage === 'ticketed') return { confirmationNo: trail.voucher, providerRef: refNo };
    if (stage === 'paying') throw new SupplierError(`the wallet payment for ${refNo} had no answer. Check it with FlyShop; it will not be paid again`, true);

    if (!stage) {
      ({ stage, refNo, searchKey, requestId } = await this.hold({ rateKey, reference, checkIn, checkOut, rooms, guests, guest, otherGuests, specialRequests, expectedNet, agency, save }));
    }

    if (stage === 'held') {
      await ensureFunds(env.flyshop, env.flyshop.tradeUrl, expectedNet, requestId);
      await save({ stage: 'paying', requestId });
      let paid;
      try {
        paid = await call(`${env.flyshop.tradeUrl}/AddPayment`, {
          Auth_Header: walletAuth(env.flyshop, requestId),
          ClientRefNo: reference, RefNo: refNo, TransactionType: 0, ProductId: '3', // hotel product, as FlyShop confirmed (2026-12-31)
        });
      } catch (e) {
        if (e.answered) await save({ stage: 'held' }); // refused: nothing was taken
        if (e.answered && walletRefused(e)) throw new WalletShort(e.detail, { needed: expectedNet });
        throw e;
      }
      const debited = num(paid.DebitedAmount);
      stage = 'paid';
      await save({ stage, paymentId: String(paid.PaymentID || ''), debited, overCharged: expectedNet > 0 && debited > expectedNet + 1 });
    }

    let voucher;
    try {
      const done = await hotelCall('HotelTicketing', { BookingRefNo: refNo, SearchKey: searchKey || '', CorporateFlag: '1', PaymentMode: '1' }, { timeout: 90000, requestId });
      voucher = done.InvoiceNumber || done.HotelvoucherNumber || done.ProviderRefno || refNo;
    } catch (e) {
      const now = await this.requery({ providerRef: refNo, requestId }).catch(() => null);
      if (!now?.confirmed) throw e;
      voucher = now.voucher || refNo;
    }
    await save({ stage: 'ticketed', voucher });
    return { confirmationNo: voucher, providerRef: refNo };
  },

  async requery({ providerRef, requestId }) {
    const r = await hotelCall('HotelRequery', { BookingRefNo: providerRef, VoucherId: '' }, { requestId });
    return { confirmed: String(r.TicketStatusDesc).toLowerCase() === 'confirmed', status: r.TicketStatusDesc, voucher: r.VoucherNumber || (r.InvoiceNumber !== '0' ? r.InvoiceNumber : '') };
  },

  /**
   * `penalty` is what FlyShop keeps, in supplier money. FlyShop can answer a cancellation that went through as an error
   * (0010 "Cancel Confirmed", seen 2026-12-31), so after any error the booking itself is asked. The penalty in such an
   * answer is not relied on alone: the booking's own terms count when they are higher.
   */
  async cancel({ providerRef, requestId }) {
    try {
      const r = await hotelCall('HotelCancellation', { BookingRefNo: providerRef }, { requestId });
      return { ok: true, penalty: num(r.CancellationPenalty) };
    } catch (e) {
      const now = await hotelCall('HotelRequery', { BookingRefNo: providerRef, VoucherId: '' }, { requestId }).catch(() => null);
      if (!/^cancell?ed$/i.test(String(now?.TicketStatusDesc || '').trim())) throw e;
      const paid = (now.BookingPaymentDetails || []).reduce((sum, p) => sum + num(p.Payment_Amount), 0);
      return { ok: true, penalty: Math.max(num(e.response?.CancellationPenalty), bookedPenalty(now.CancellationPolicy, paid) ?? 0) };
    }
  },
};
