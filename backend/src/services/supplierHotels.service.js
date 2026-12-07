import Property from '../models/Property.js';
import RoomType from '../models/RoomType.js';
import { City } from '../models/Location.js';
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

/** "From ₹…" used for sorting and the price filter; refreshed on sync and when the markup changes */
export async function applyMarkupToListings() {
  const rule = await markupRule('hotel');
  for await (const p of Property.find({ source: 'api' }).select('+supplier').lean().cursor()) {
    await Property.updateOne({ _id: p._id }, { minPrice: sell(rule, p.supplier.fromNet) });
  }
  for await (const r of RoomType.find({ supplierCode: { $exists: true } }).select('+supplierNet').lean().cursor()) {
    await RoomType.updateOne({ _id: r._id }, { basePrice: sell(rule, r.supplierNet) });
  }
}

/** Copies the supplier's hotels for every active destination. Safe to run again: it updates in place. */
export async function syncHotels() {
  const provider = hotelProvider();
  if (!provider) throw ApiError.badRequest('No hotel API is set up on the server (HOTEL_PROVIDER)');
  const [cities, category, amenities, rule, on] = await Promise.all([
    City.find({ isActive: true }).select('name slug state').lean(),
    Category.findOne({ slug: 'hotels' }).lean().then((c) => c || Category.findOne({ kind: { $ne: 'deals' } }).sort({ sortOrder: 1 }).lean()),
    Amenity.find().select('name').lean(),
    markupRule('hotel'),
    apiHotelsOn(),
  ]);
  if (!category) throw ApiError.badRequest('Add a property category (e.g. Hotels) first');
  const amenityId = new Map(amenities.map((a) => [a.name.toLowerCase(), a._id]));
  const seen = [];
  let failedCities = 0;

  for (const city of cities) {
    let hotels;
    try {
      hotels = await provider.hotels({ city });
    } catch (e) {
      failedCities += 1;
      console.error('[hotel-api] sync', city.name, e.message);
      continue;
    }
    for (const h of hotels) {
      const existing = await Property.findOne({ source: 'api', 'supplier.name': provider.name, 'supplier.code': h.code }).select('+supplier');
      const p = existing || new Property({ source: 'api', status: 'approved', slug: slugify(`${h.name}-${h.code}`), supplier: { name: provider.name, code: h.code } });
      p.set({
        name: h.name,
        category: existing?.category || category._id,
        starRating: h.starRating,
        description: h.description,
        address: { line1: h.address, area: h.area, city: city._id, state: city.state },
        geo: h.geo || undefined,
        images: (h.images || []).map((url) => ({ url, alt: h.name })),
        amenities: (h.amenities || []).map((n) => amenityId.get(String(n).toLowerCase())).filter(Boolean),
        checkInTime: h.checkInTime,
        checkOutTime: h.checkOutTime,
        cancellationPolicy: { type: 'free', freeCancellationHours: h.freeCancellationHours ?? 24, penaltyPercent: 0 },
        minPrice: sell(rule, h.fromNet),
        'supplier.fromNet': h.fromNet,
        'supplier.removed': false,
      });
      p.isVisible = on && !p.supplier.hidden;
      await p.save();
      seen.push(p._id);

      const codes = [];
      for (const room of h.rooms) {
        codes.push(room.code);
        await RoomType.findOneAndUpdate(
          { property: p._id, supplierCode: room.code },
          {
            name: room.name, bedType: room.bedType, images: (room.images || []).map((url) => ({ url, alt: room.name })),
            baseOccupancy: room.maxAdults, maxAdults: room.maxAdults, maxChildren: room.maxChildren, maxOccupancy: room.maxOccupancy,
            totalRooms: 0, // stock lives with the supplier
            basePrice: sell(rule, room.fromNet), supplierNet: room.fromNet, ratePlans: room.ratePlans, isActive: true,
          },
          { upsert: true, setDefaultsOnInsert: true },
        );
      }
      await RoomType.updateMany({ property: p._id, supplierCode: { $nin: codes } }, { isActive: false });
    }
  }
  // withdrawn by the supplier: hide, but keep for old bookings. Not when a city could not be read.
  if (!failedCities) await Property.updateMany({ source: 'api', _id: { $nin: seen } }, { isVisible: false, 'supplier.removed': true });
  publish('content', { scope: 'properties' });
  return { hotels: seen.length, cities: cities.length, failedCities };
}

/**
 * Live "from" price for API hotels on a search page: { [propertyId]: { avg, left, roomType, … } }.
 * A supplier outage only makes its own hotels unavailable.
 */
export async function liveOffers(ids, roomTypes, { checkIn, checkOut, rooms, adults, children }) {
  const provider = hotelProvider();
  if (!provider || !ids.length) return {};
  const [props, codes, rule] = await Promise.all([
    Property.find({ _id: { $in: ids }, source: 'api' }).select('+supplier').lean(),
    RoomType.find({ _id: { $in: roomTypes.map((r) => r._id) } }).select('+supplierCode').lean(),
    markupRule('hotel'),
  ]);
  let rates = [];
  try {
    rates = await provider.rates({ hotelCodes: props.map((p) => p.supplier.code), checkIn, checkOut, rooms, adults, children });
  } catch (e) {
    console.error('[hotel-api] search rates', e.message);
  }
  const out = {};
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
export async function liveRate({ property, roomTypeId, planCode, checkIn, checkOut, rooms, adults, children }) {
  const provider = hotelProvider();
  if (!provider || !(await apiHotelsOn())) throw ApiError.notFound('Property not available');
  const [p, room, rule] = await Promise.all([
    Property.findById(property._id).select('+supplier').lean(),
    RoomType.findById(roomTypeId).select('+supplierCode').lean(),
    markupRule('hotel'),
  ]);
  let rates;
  try {
    rates = await provider.rates({ hotelCodes: [p.supplier.code], checkIn, checkOut, rooms, adults, children });
  } catch (e) {
    console.error('[hotel-api] rate', e.message);
    throw new ApiError(502, 'Live prices are not available just now. Please try again.');
  }
  const rate = rates.find((r) => r.hotelCode === p.supplier.code && r.roomCode === room.supplierCode && r.planCode === planCode);
  if (!rate || rate.roomsLeft < 1) throw ApiError.badRequest('Sold out for the selected dates');
  const dates = dayRange(checkIn, checkOut);
  const nightly = rate.nightly.map((n, i) => ({ date: dates[i], amount: sell(rule, n) }));
  const baseAmount = round2(nightly.reduce((s, n) => s + n.amount, 0) * rooms);
  const net = round2(rate.nightly.reduce((s, n) => s + n, 0) * rooms);
  return { nightly, baseAmount, net, markup: round2(baseAmount - net), rule, roomsLeft: rate.roomsLeft, rateKey: rate.rateKey, provider: provider.name };
}
