import Property from '../models/Property.js';
import RoomType from '../models/RoomType.js';
import { City, State } from '../models/Location.js';
import { Category, Amenity } from '../models/Catalog.js';
import { getSettings } from './settings.service.js';
import { hotelProvider } from './providers/hotel/index.js';
import { markupRule, sell } from './markup.service.js';
import { publish } from './live.service.js';
import { ApiError } from '../utils/ApiError.js';
import { dayRange, round2, slugify } from '../utils/helpers.js';

/**
 * Hotels from the supplier API. Their descriptions are copied into Property / RoomType (marked `source: 'api'`) so
 * search, hotel pages, checkout and bookings work exactly as for vendor stays; prices and availability are always
 * asked live. Vendor stays are never touched here.
 */
export const apiHotelsOn = async () => Boolean(hotelProvider()) && (await getSettings()).features.apiHotels === true;

/** Shows or hides all API hotels at once, keeping the ones the admin hid or the supplier withdrew hidden */
export async function applyVisibility() {
  if (await apiHotelsOn()) await Property.updateMany({ source: 'api', 'supplier.hidden': { $ne: true }, 'supplier.removed': { $ne: true } }, { isVisible: true });
  else await Property.updateMany({ source: 'api' }, { isVisible: false });
}

let repricing = Promise.resolve();
/**
 * "From ₹…" used for sorting and the price filter; refreshed on sync and when the markup changes (hotel page and
 * checkout price live). One run at a time, each reading the saved markup, so the latest save wins.
 */
export function applyMarkupToListings() {
  const run = repricing.then(reprice);
  repricing = run.catch(() => {});
  return run;
}

async function reprice() {
  const rule = await markupRule('hotel');
  const [properties, rooms] = await Promise.all([
    Property.find({ source: 'api' }).select('minPrice +supplier').lean(),
    RoomType.find({ supplierCode: { $exists: true } }).select('basePrice +supplierNet').lean(),
  ]);
  // One request per collection, and only for prices that really change
  const changes = (docs, field, net) => docs.flatMap((d) => {
    const price = sell(rule, net(d));
    return price === d[field] ? [] : [{ updateOne: { filter: { _id: d._id }, update: { [field]: price } } }];
  });
  const hotels = changes(properties, 'minPrice', (p) => p.supplier.fromNet);
  const roomPrices = changes(rooms, 'basePrice', (r) => r.supplierNet);
  await Promise.all([hotels.length && Property.bulkWrite(hotels), roomPrices.length && RoomType.bulkWrite(roomPrices)]);
  if (hotels.length || roomPrices.length) publish('content');
}

const citiesToSync = (filter) => City.find(filter).select('name slug state +apiHotelsKey').populate('state', 'name country').lean();
/** Changes when the hotel API or the city's name changes, so the city is asked again */
const fetchKey = (provider, city) => `${provider.name}|${slugify(city.name)}`;

let queue = Promise.resolve();
/** One fetch at a time: two at once could save the same hotel twice */
export function syncHotels(options) {
  const run = queue.then(() => runSync(options));
  queue = run.catch(() => {});
  return run;
}

/** The supplier's amenity names → our amenity ids */
function amenityMatcher(amenities) {
  const plain = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '').replace(/^free/, '');
  const ids = new Map(amenities.map((a) => [plain(a.name), a._id]));
  return (names) => [...new Set((names || []).map((n) => ids.get(plain(n))).filter(Boolean))];
}

/**
 * What a guest reads about a hotel. A supplier's city list says less than the hotel's own page, so the fuller
 * text, gallery and amenities we already have are kept.
 */
function descriptionOf(h, known, idsOf) {
  const amenities = idsOf(h.amenities);
  return {
    ...(h.description && { description: h.description }),
    ...((h.images || []).length > 0 && h.images.length >= (known?.images?.length || 0) && { images: h.images.map((url) => ({ url, alt: h.name })) }),
    ...(amenities.length > 0 && amenities.length >= (known?.amenities?.length || 0) && { amenities }),
  };
}

const WRITE_BATCH = 250;

/** For a supplier with a fixed room list. Others (FlyShop) get their rooms in refreshRooms(), when a guest opens the hotel. */
async function saveRooms(property, h, rule) {
  const codes = h.rooms.map((room) => room.code);
  for (const room of h.rooms) {
    await RoomType.findOneAndUpdate(
      { property, supplierCode: room.code },
      {
        name: room.name, bedType: room.bedType, images: (room.images?.length ? room.images : (h.images || []).slice(0, 4)).map((url) => ({ url, alt: room.name })), // the supplier sends no room photos: show the hotel's
        baseOccupancy: room.maxAdults, maxAdults: room.maxAdults, maxChildren: room.maxChildren, maxOccupancy: room.maxOccupancy,
        totalRooms: 0, // stock lives with the supplier
        basePrice: sell(rule, room.fromNet), supplierNet: room.fromNet, ratePlans: room.ratePlans, isActive: true,
      },
      { upsert: true, setDefaultsOnInsert: true },
    );
  }
  await RoomType.updateMany({ property, supplierCode: { $nin: codes } }, { isActive: false });
}

/** Copies the supplier's hotels for `cityIds`, or every active destination. Safe to run again: it updates in place. */
async function runSync({ cityIds } = {}) {
  const provider = hotelProvider();
  if (!provider) throw ApiError.badRequest('No hotel API is set up on the server (HOTEL_PROVIDER)');
  const [cities, category, amenities, rule, on] = await Promise.all([
    citiesToSync({ isActive: true, ...(cityIds && { _id: { $in: cityIds } }) }),
    Category.findOne({ slug: 'hotels' }).lean().then((c) => c || Category.findOne({ kind: { $ne: 'deals' } }).sort({ sortOrder: 1 }).lean()),
    Amenity.find().select('name').lean(),
    markupRule('hotel'),
    apiHotelsOn(),
  ]);
  if (!category) throw ApiError.badRequest('Add a property category (e.g. Hotels) first');
  const idsOf = amenityMatcher(amenities);
  const seen = [];
  let failedCities = 0;

  for (const city of cities) {
    let hotels;
    try {
      hotels = await provider.hotels({ city: { ...city, stateName: city.state?.name, countryName: city.state?.country } });
    } catch (e) {
      failedCities += 1;
      console.error('[hotel-api] sync', city.name, e.message);
      continue;
    }
    // a big city has over a thousand hotels: written in batches, not one by one
    for (let i = 0; i < hotels.length; i += WRITE_BATCH) {
      const batch = hotels.slice(i, i + WRITE_BATCH);
      const mine = { source: 'api', 'supplier.name': provider.name, 'supplier.code': { $in: batch.map((h) => h.code) } };
      const known = new Map((await Property.find(mine).select('images.url amenities +supplier').lean()).map((p) => [p.supplier.code, p]));
      await Property.bulkWrite(batch.map((h) => {
        const existing = known.get(h.code);
        return { updateOne: {
          filter: { source: 'api', 'supplier.name': provider.name, 'supplier.code': h.code },
          update: {
            $set: {
              name: h.name,
              ...(h.starRating && { starRating: h.starRating }),
              ...descriptionOf(h, existing, idsOf),
              'address.line1': h.address, 'address.area': h.area, 'address.city': city._id, 'address.state': city.state?._id,
              ...(h.geo && { geo: h.geo }),
              checkInTime: h.checkInTime,
              checkOutTime: h.checkOutTime,
              cancellationPolicy: h.cancellationPolicy || { type: 'free', freeCancellationHours: h.freeCancellationHours ?? 24, penaltyPercent: 0 },
              minPrice: sell(rule, h.fromNet),
              'supplier.fromNet': h.fromNet,
              'supplier.removed': false,
              isVisible: on && !existing?.supplier.hidden,
            },
            $setOnInsert: { status: 'approved', slug: slugify(`${h.name}-${h.code}`), category: category._id },
          },
          upsert: true,
        } };
      }), { ordered: false });
      const saved = await Property.find(mine).select('+supplier').lean();
      seen.push(...saved.map((p) => p._id));
      for (const h of batch) if (h.rooms) await saveRooms(saved.find((p) => p.supplier.code === h.code)._id, h, rule);
    }
    await City.updateOne({ _id: city._id }, { apiHotelsKey: fetchKey(provider, city) }, { timestamps: false });
  }
  // withdrawn by the supplier: hide, but keep for old bookings. Not when a city could not be read.
  const gone = provider.partialCatalog ? { 'supplier.name': { $ne: provider.name } } : { _id: { $nin: seen } };
  const scope = cityIds ? { 'address.city': { $in: cityIds } } : {}; // other cities were not asked
  if (!failedCities) await Property.updateMany({ source: 'api', ...scope, ...gone }, { isVisible: false, 'supplier.removed': true });
  publish('content', { scope: 'properties' });
  return { hotels: seen.length, cities: cities.length, failedCities };
}

const RETRY_MS = 30 * 60000;
const retryAfter = new Map();
let fetching = false;

/**
 * Background job: fetches the hotels of a destination that has never been asked (a new city, one switched back on, or
 * every city once the API hotels are first shown). One city a run. Returns how many hotels it added.
 */
export async function syncNewCities() {
  if (fetching || !(await apiHotelsOn())) return 0;
  fetching = true;
  try {
    const provider = hotelProvider();
    for (const city of await citiesToSync({ isActive: true })) {
      const key = fetchKey(provider, city);
      if (city.apiHotelsKey === key || retryAfter.get(key) > Date.now()) continue;
      // claimed first, so another server process does not fetch the same city
      const claimed = await City.updateOne({ _id: city._id, apiHotelsKey: { $ne: key } }, { apiHotelsKey: key }, { timestamps: false });
      if (!claimed.modifiedCount) continue;
      // fetched before this job existed
      if (!city.apiHotelsKey && await Property.exists({ source: 'api', 'supplier.name': provider.name, 'address.city': city._id })) continue;
      const release = () => {
        retryAfter.set(key, Date.now() + RETRY_MS);
        return City.updateOne({ _id: city._id }, { $unset: { apiHotelsKey: 1 } }, { timestamps: false });
      };
      let result;
      try {
        result = await syncHotels({ cityIds: [city._id] });
      } catch (e) {
        await release();
        throw e;
      }
      if (result.failedCities) await release();
      else console.log(`[hotel-api] ${city.name}: ${result.hotels} hotels`);
      return result.hotels;
    }
    return 0;
  } finally {
    fetching = false;
  }
}

/** What a supplier needs to find our hotels again: its own code and the city they are in */
async function supplierRefs(props) {
  const cities = await City.find({ _id: { $in: props.map((p) => p.address?.city).filter(Boolean) } }).select('name slug state').lean();
  const states = await State.find({ _id: { $in: cities.map((c) => c.state) } }).select('name country').lean();
  return props.map((p) => {
    const city = cities.find((c) => String(c._id) === String(p.address?.city));
    const state = city && states.find((s) => String(s._id) === String(city.state));
    return { code: p.supplier.code, name: p.name, city: city && { name: city.name, slug: city.slug, stateName: state?.name, countryName: state?.country } };
  });
}

/**
 * Rooms can differ from one date to another (the supplier has no fixed room list), so the hotel page adds the ones
 * on sale for the asked dates before pricing them, and the hotel's full description and gallery the first time. Returns false when the supplier gave no answer.
 */
export async function refreshRooms(propertyId, stay) {
  const provider = hotelProvider();
  if (!provider?.partialCatalog || !(await apiHotelsOn())) return true;
  const p = await Property.findOne({ _id: propertyId, source: 'api', 'supplier.name': provider.name }).select('+supplier').lean();
  if (!p) return true;
  try {
    let full;
    const rates = await provider.rates({ ...stay, hotels: await supplierRefs([p]), hotelCodes: [p.supplier.code], onHotel: (h) => { full = h; } });
    if (full) {
      const more = descriptionOf(full, p, amenityMatcher(await Amenity.find().select('name').lean()));
      const news = (more.description && more.description !== p.description) || more.images?.length > (p.images?.length || 0) || more.amenities?.length > (p.amenities?.length || 0);
      if (news) {
        await Property.updateOne({ _id: p._id }, more);
        if (more.images) p.images = more.images;
      }
    }
    const rule = await markupRule('hotel');
    const nights = dayRange(stay.checkIn, stay.checkOut).length;
    for (const code of new Set(rates.map((r) => r.roomCode))) {
      const mine = rates.filter((r) => r.roomCode === code);
      const net = Math.min(...mine.map((r) => r.total / (nights * stay.rooms)));
      const room = (await RoomType.findOne({ property: p._id, supplierCode: code }))
        || new RoomType({ property: p._id, supplierCode: code, totalRooms: 0, maxAdults: 4, baseOccupancy: 4, maxChildren: 0, maxOccupancy: 4, images: (mine[0].images?.length ? mine[0].images.map((url) => ({ url, alt: mine[0].roomName })) : (p.images || []).slice(0, 4).map((i) => ({ url: i.url, alt: mine[0].roomName }))) });
      room.name = mine[0].roomName;
      room.basePrice = sell(rule, round2(net));
      room.supplierNet = round2(net);
      room.isActive = true;
      for (const r of mine) {
        if (!room.ratePlans.some((x) => x.code === r.planCode)) room.ratePlans.push({ code: r.planCode, name: r.planName, mealPlan: r.mealPlan, refundable: r.refundable });
      }
      await room.save();
    }
  } catch (e) {
    console.error('[hotel-api] rooms', e.detail || e.message);
    return false;
  }
  return true;
}

const SEARCH_WAIT_MS = 100; // enough for an answer the adapter already holds
const KEEP_MS = 30 * 60000;
const OUTAGE_MS = 60000;
const lastPrices = new Map(); // supplier + hotel + stay → { total, until }; total 0 = not on sale

/**
 * A supplier search takes seconds, so the search page never waits for it: it gets the last known prices and
 * `updating` until the answer is in. Returns { [hotelCode]: { total, updating } }; no `total` = nothing known yet.
 * Only the search list uses this — hotel page and checkout ask live.
 */
async function quickOffers(provider, stay) {
  const day = (d) => new Date(d).toISOString().slice(0, 10);
  const suffix = [day(stay.checkIn), day(stay.checkOut), stay.rooms, stay.adults, stay.children, (stay.childAges || []).join('-')].join('|');
  const key = (code) => `${provider.name}|${code}|${suffix}`;
  const remember = (code, total, ms) => lastPrices.set(key(code), { total, until: Date.now() + ms });
  let answered = false;
  const onFound = (offers) => offers.forEach((o) => remember(o.hotelCode, o.total, KEEP_MS)); // shown before the whole answer is in
  const asked = provider.offers({ ...stay, onFound }).then((offers) => {
    if (lastPrices.size > 50000) lastPrices.clear(); // a search covers a whole city, up to 1,600 hotels
    const totals = new Map(offers.map((o) => [o.hotelCode, o.total]));
    for (const code of stay.hotelCodes) remember(code, totals.get(code) || 0, KEEP_MS);
    answered = true;
  }).catch((e) => {
    console.error('[hotel-api] search rates', e.message);
    for (const code of stay.hotelCodes) if (!(lastPrices.get(key(code))?.until > Date.now())) remember(code, 0, OUTAGE_MS);
    answered = true;
  });
  let timer;
  await Promise.race([asked, new Promise((resolve) => { timer = setTimeout(resolve, SEARCH_WAIT_MS); })]);
  clearTimeout(timer);
  return Object.fromEntries(stay.hotelCodes.map((code) => {
    const last = lastPrices.get(key(code));
    return [code, { total: last?.until > Date.now() ? last.total : undefined, updating: !answered }];
  }));
}

const MAX_CITIES = 5; // live city searches started by one search page (a search without a destination covers them all)
const MAX_PER_ROOM = 4; // guests in one room, as in refreshRooms()

/**
 * "From" price for API hotels on a search page, `ids` in their order on it: { [propertyId]: { avg, left, updating, … } }.
 * { pending: true } = the first answer is still on its way; { unasked: true } = its city was not asked (no destination
 * chosen), so only the saved price is known. A supplier outage only makes its own hotels unavailable.
 */
export async function liveOffers(ids, { checkIn, checkOut, rooms, adults, children, childAges }) {
  const provider = hotelProvider();
  const perRoom = Math.ceil((adults + children) / rooms);
  if (!provider || !ids.length || (provider.offers && perRoom > MAX_PER_ROOM)) return {};
  const [found, rule] = await Promise.all([
    Property.find({ _id: { $in: ids }, source: 'api', 'supplier.name': provider.name }).select('name address.city +supplier').lean(),
    markupRule('hotel'),
  ]);
  const byId = new Map(found.map((p) => [String(p._id), p]));
  let props = ids.map((id) => byId.get(String(id))).filter(Boolean);
  const out = {};
  if (provider.offers) {
    const cities = new Set([...new Set(props.map((p) => String(p.address?.city)))].slice(0, MAX_CITIES));
    for (const p of props) if (!cities.has(String(p.address?.city))) out[p._id] = { unasked: true };
    props = props.filter((p) => !out[p._id]);
  }
  const stay = { checkIn, checkOut, rooms, adults, children, childAges, hotels: await supplierRefs(props), hotelCodes: props.map((p) => p.supplier.code) };
  if (provider.offers) {
    // one search gives the cheapest price per hotel; rooms and plans are asked on the hotel page
    const offers = await quickOffers(provider, stay);
    const nights = dayRange(checkIn, checkOut).length;
    for (const p of props) {
      const { total, updating } = offers[p.supplier.code];
      if (total === undefined) { if (updating) out[p._id] = { pending: true }; continue; }
      if (total) out[p._id] = { avg: round2(sell(rule, total / (nights * rooms))), left: Math.max(rooms, 9), refundable: false, breakfast: false, updating };
    }
    return out;
  }
  const codes = await RoomType.find({ property: { $in: ids }, isActive: true, maxOccupancy: { $gte: perRoom } }).select('+supplierCode').lean();
  let rates = [];
  try {
    rates = await provider.rates(stay);
  } catch (e) {
    console.error('[hotel-api] search rates', e.message);
  }
  for (const p of props) {
    const mine = codes.filter((r) => String(r.property) === String(p._id));
    for (const rate of rates.filter((r) => r.hotelCode === p.supplier.code && r.roomsLeft >= rooms)) {
      const room = mine.find((r) => r.supplierCode === rate.roomCode);
      if (!room) continue;
      const avg = rate.nightly.reduce((s, n) => s + sell(rule, n), 0) / rate.nightly.length;
      const plan = room.ratePlans.find((x) => x.code === rate.planCode);
      const best = out[p._id];
      const breakfast = (best?.breakfast || false) || (plan?.mealPlan && plan.mealPlan !== 'EP');
      if (!best || avg < best.avg) out[p._id] = { avg: round2(avg), roomType: room.name, left: rate.roomsLeft, refundable: plan?.refundable, breakfast };
      else best.breakfast = breakfast;
    }
  }
  return out;
}

/** Live price of one room and plan for the stay, with the markup applied. `net` is what the supplier charges. */
export async function liveRate({ property, roomTypeId, planCode, checkIn, checkOut, rooms, adults, children, childAges }) {
  const provider = hotelProvider();
  if (!provider || !(await apiHotelsOn())) throw ApiError.notFound('Property not available');
  const [p, room, rule] = await Promise.all([
    Property.findById(property._id).select('+supplier').lean(),
    RoomType.findById(roomTypeId).select('+supplierCode').lean(),
    markupRule('hotel'),
  ]);
  const why = provider.unsupported?.({ rooms, adults, children, childAges });
  if (why) throw ApiError.badRequest(why);
  let rates;
  try {
    rates = await provider.rates({ hotels: await supplierRefs([p]), hotelCodes: [p.supplier.code], checkIn, checkOut, rooms, adults, children, childAges });
  } catch (e) {
    console.error('[hotel-api] rate', e.message);
    throw new ApiError(502, 'Live prices are not available just now. Please try again.');
  }
  const rate = rates.find((r) => r.hotelCode === p.supplier.code && r.roomCode === room.supplierCode && r.planCode === planCode);
  if (!rate || rate.roomsLeft < 1) throw ApiError.badRequest('Sold out for the selected dates');
  const dates = dayRange(checkIn, checkOut);
  const nightly = rate.nightly.map((n, i) => ({ date: dates[i], amount: sell(rule, n) }));
  const baseAmount = round2(nightly.reduce((s, n) => s + n.amount, 0) * rooms);
  const net = round2(rate.total ?? rate.nightly.reduce((s, n) => s + n, 0) * rooms);
  return {
    nightly, baseAmount, net, markup: round2(baseAmount - net), rule, roomsLeft: rate.roomsLeft, rateKey: rate.rateKey, provider: provider.name,
    taxIncluded: Boolean(provider.taxIncluded), needsGuestTitle: Boolean(provider.needsGuestTitle), cancellationText: rate.cancellationText, cancellation: rate.cancellation,
  };
}
