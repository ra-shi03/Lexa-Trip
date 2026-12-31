import Property from '../models/Property.js';
import RoomType from '../models/RoomType.js';
import { City } from '../models/Location.js';
import { Category, Amenity } from '../models/Catalog.js';
import { PricingRule } from '../models/Inventory.js';
import { getAvailability } from './inventory.service.js';
import { nightlyRates } from './pricing.service.js';
import { liveOffers } from './supplierHotels.service.js';
import { guestStays } from './guestStays.service.js';
import { dealsForMany, liveDealPropertyIds, liveDealsByProperty, publicDeal } from './deal.service.js';
import { escapeRegex, addDays, toDay, round2 } from '../utils/helpers.js';
import { pageMeta } from '../utils/queryBuilder.js';

import { today, daysFromToday } from '../utils/clock.js';
import { childAgesOf } from '../utils/childAges.js';
const AVAILABILITY_SCAN = 150; // vendor stays priced one by one; API hotels have no limit
const SORTS = {
  recommended: { isFeatured: -1, 'rating.avg': -1, minPrice: 1 },
  price_asc: { minPrice: 1 },
  price_desc: { minPrice: -1 },
  rating: { 'rating.avg': -1, 'rating.count': -1 },
  popularity: { 'rating.count': -1 },
  stars: { starRating: -1 },
};

/** Resolves a free-text place ("udaipur", "lake city", "goa") to a City id. */
export async function resolveCity(text) {
  if (!text) return null;
  const rx = new RegExp(`^${escapeRegex(String(text).trim())}`, 'i');
  return City.findOne({ isActive: true, $or: [{ name: rx }, { slug: rx }, { aliases: rx }] }).populate('state', 'name slug').lean();
}

/** The given stays with what a results card shows; the caller restores the order */
const loadStays = (ids) => (ids.length ? Property.find({ _id: { $in: ids } })
  .populate('category', 'name slug icon')
  .populate('address.city', 'name slug')
  .populate('amenities', 'name slug icon')
  .lean() : Promise.resolve([]));

/**
 * Stay search used by web, app and the AI assistant.
 * Filters run in MongoDB; exact date pricing + availability is computed for the returned page.
 */
export async function searchProperties(params) {
  const {
    city, cityId, q, checkIn, checkOut, adults = 2, children = 0, rooms = 1, childAges: rawAges,
    category, minPrice, maxPrice, amenities, rating, stars, sort = 'recommended',
    page = 1, limit = 12, onlyAvailable = false, featured, deals,
  } = params;

  const filter = await guestStays();
  let resolvedCity = null;
  if (cityId) filter['address.city'] = cityId;
  else if (city) {
    resolvedCity = await resolveCity(city);
    if (resolvedCity) filter['address.city'] = resolvedCity._id;
    else filter.$or = [{ name: new RegExp(escapeRegex(city), 'i') }, { 'address.area': new RegExp(escapeRegex(city), 'i') }];
  }
  if (q) filter.name = new RegExp(escapeRegex(q), 'i');
  // `deals=today` or a category of kind "deals" (e.g. "Deals of the day") → stays with a vendor deal live today
  let dealsMode = deals === 'today' || deals === 'true';
  if (category) {
    const slugs = String(category).split(',');
    const cats = await Category.find({ slug: { $in: slugs } }).select('_id kind').lean();
    if (cats.some((c) => c.kind === 'deals')) dealsMode = true;
    const types = cats.filter((c) => c.kind !== 'deals');
    if (types.length || !dealsMode) filter.category = { $in: types.map((c) => c._id) };
  }
  if (dealsMode) filter._id = { $in: await liveDealPropertyIds() };
  if (amenities) {
    const slugs = String(amenities).split(',');
    const ams = await Amenity.find({ slug: { $in: slugs } }).select('_id').lean();
    if (ams.length) filter.amenities = { $all: ams.map((a) => a._id) };
  }
  if (minPrice || maxPrice) {
    filter.minPrice = {};
    if (minPrice) filter.minPrice.$gte = Number(minPrice);
    if (maxPrice) filter.minPrice.$lte = Number(maxPrice);
  }
  if (rating) filter['rating.avg'] = { $gte: Number(rating) };
  if (stars) filter.starRating = { $in: String(stars).split(',').map(Number) };
  if (featured) filter.isFeatured = true;

  const pg = Math.max(1, Number(page));
  const lim = Math.min(50, Number(limit) || 12);
  // Deals of the day are tonight's offers → default the stay to tonight (other searches default to tomorrow)
  const ci = checkIn ? toDay(checkIn) : dealsMode ? today() : daysFromToday(1);
  const co = checkOut ? toDay(checkOut) : addDays(ci, 1);
  const nights = Math.max(1, Math.round((co - ci) / 86400000));

  const stay = { checkIn: ci, checkOut: co, rooms: Number(rooms), adults: Number(adults), children: Number(children), childAges: childAgesOf(rawAges) };
  const ranked = () => Property.find(filter).sort({ ...(SORTS[sort] || SORTS.recommended), _id: 1 }); // _id: equal hotels keep their page
  const stats = Property.aggregate([{ $match: filter }, { $group: { _id: null, min: { $min: '$minPrice' }, max: { $max: '$minPrice' }, avg: { $avg: '$minPrice' } } }]);
  const isApi = (p) => p.source === 'api';

  let list;
  let total;
  let live;
  if (onlyAvailable) {
    // Availability is known only after pricing, so find the open stays first and page over those: pages stay full and the
    // total is honest. API hotels are all looked at (one supplier search prices a whole city), vendor stays up to AVAILABILITY_SCAN.
    const all = await ranked().select('_id source').lean();
    const vendorIds = all.filter((p) => !isApi(p)).slice(0, AVAILABILITY_SCAN).map((p) => p._id);
    const [offers, vendorStays] = await Promise.all([
      liveOffers(all.filter(isApi).map((p) => p._id), stay),
      loadStays(vendorIds).then((items) => describe(items, {})),
    ]);
    live = offers;
    const done = new Map(vendorStays.filter((r) => r.available).map((r) => [String(r._id), r]));
    const open = all.filter((p) => (isApi(p) ? live[p._id] : done.has(String(p._id))));
    const shown = open.slice((pg - 1) * lim, pg * lim);
    for (const r of await describe(await loadStays(shown.filter(isApi).map((p) => p._id)), live)) done.set(String(r._id), r);
    list = shown.map((p) => done.get(String(p._id))).filter(Boolean);
    total = open.length;
  } else {
    const [ids, matched] = await Promise.all([ranked().skip((pg - 1) * lim).limit(lim).select('_id source').lean(), Property.countDocuments(filter)]);
    const [items, offers] = await Promise.all([loadStays(ids.map((p) => p._id)), liveOffers(ids.filter(isApi).map((p) => p._id), stay)]);
    live = offers;
    const done = new Map((await describe(items, live)).map((r) => [String(r._id), r]));
    list = ids.map((p) => done.get(String(p._id))).filter(Boolean);
    total = matched;
  }
  const priceStats = await stats;

  /** Prices the given stays (`offers`: live prices of the API hotels among them) and shapes them for the results list */
  async function describe(items, offers) {
    if (!items.length) return [];
    // Load everything they need in a few batched queries (not several per property)
    const ids = items.map((p) => p._id);
    const [liveDeals, roomTypes, stayDealsAll, rules] = await Promise.all([
      liveDealsByProperty(ids), // badge: the property's deal running today
      RoomType.find({ property: { $in: items.filter((p) => !isApi(p)).map((p) => p._id) }, isActive: true, maxOccupancy: { $gte: Math.ceil((Number(adults) + Number(children)) / Number(rooms)) } }).lean(),
      dealsForMany(ids, ci, co),
      PricingRule.find({ property: { $in: ids }, isActive: true }).sort({ priority: -1 }).lean(),
    ]);
    const availability = roomTypes.length ? await getAvailability(roomTypes, ci, co) : {};
    return Promise.all(
      items.map(async (p) => {
        const rts = roomTypes.filter((r) => String(r.property) === String(p._id));
        const deal = publicDeal(liveDeals[String(p._id)]);
        if (!rts.length && !isApi(p)) return { ...p, available: false, nightlyFrom: p.minPrice, roomsLeft: 0, deal };
        const stayDeals = stayDealsAll.filter((d) => String(d.property) === String(p._id));
        const offer = isApi(p) ? offers[p._id] : null;
        const saved = offer?.pending || offer?.unasked;
        // no answer yet: show the saved "from" price, marked as being checked while the supplier is being asked
        const priced = saved ? { avg: p.minPrice, left: Math.max(Number(rooms), 9), updating: offer.pending } : offer;
        let best = priced ? { ...priced, avgOriginal: priced.avg } : null;
        for (const rt of rts) {
          const a = availability[String(rt._id)];
          const activePlans = (rt.ratePlans || []).filter((rp) => rp.isActive !== false);
          if (a.minAvailable < Number(rooms) || (rt.ratePlans?.length && !activePlans.length)) continue;
          // same rules as quoteHotel — only for dates the guest chose, not the default night used for browsing
          if (checkIn && (a.cta || a.ctd || nights < a.minStay || (a.maxStay && nights > a.maxStay))) continue;
          const nightly = await nightlyRates(rt, ci, co, a.nights, stayDeals, rules);
          // cheapest open plan for the stay, using the vendor's date prices exactly as quoteHotel does
          const stay = (activePlans.length ? activePlans : [{ code: 'EP', mealPlan: 'EP' }]).map((plan) => {
            const extra = nightly.map((n) => {
              const night = a.nights.find((x) => +toDay(x.date) === +toDay(n.date));
              const override = night?.planPrices?.[plan.code] ?? night?.planPrices?.[plan.mealPlan];
              return override === null || override === undefined ? Number(plan.priceAdjustment || 0) : Number(override) - (n.original ?? n.amount);
            });
            const average = (pick) => Math.max(1, nightly.reduce((s, n, i) => s + pick(n) + extra[i], 0) / nightly.length);
            return { avg: average((n) => n.amount), avgOriginal: average((n) => n.original ?? n.amount) };
          });
          const { avg, avgOriginal } = stay.reduce((low, x) => (x.avg < low.avg ? x : low));
          if (!best || avg < best.avg) best = { avg, avgOriginal, roomType: rt.name, left: a.minAvailable, refundable: activePlans.some((r) => r.refundable), breakfast: activePlans.some((r) => r.mealPlan !== 'EP') };
        }
        return {
          _id: p._id,
          name: p.name,
          slug: p.slug,
          category: p.category,
          city: p.address?.city,
          area: p.address?.area,
          starRating: p.starRating,
          rating: p.rating,
          images: p.images?.slice(0, 5),
          amenities: p.amenities?.slice(0, 6),
          shortDescription: p.shortDescription,
          geo: p.geo,
          isFeatured: p.isFeatured,
          cancellationType: p.cancellationPolicy?.type,
          available: Boolean(best),
          nightlyFrom: best ? round2(best.avg) : p.minPrice,
          // pre-deal price for the strike-through; only when the deal actually covers the searched nights
          nightlyOriginal: best && best.avgOriginal > best.avg + 0.5 ? round2(best.avgOriginal) : undefined,
          deal,
          totalFrom: best && !saved ? round2(best.avg * nights * Number(rooms)) : null,
          priceUpdating: best?.updating || undefined,
          cheapestRoom: best?.roomType,
          roomsLeft: best?.left ?? 0,
          refundable: best?.refundable,
          breakfastAvailable: best?.breakfast,
        };
      }),
    );
  }

  return {
    items: list,
    meta: {
      ...pageMeta(total, pg, lim),
      pricesUpdating: Object.values(live).some((o) => o.pending || o.updating) || undefined, // ask again shortly
      nights,
      checkIn: ci,
      checkOut: co,
      deals: dealsMode || undefined,
      city: resolvedCity ? { _id: resolvedCity._id, name: resolvedCity.name, slug: resolvedCity.slug, state: resolvedCity.state } : null,
      priceStats: priceStats[0] ? { min: priceStats[0].min, max: priceStats[0].max, avg: Math.round(priceStats[0].avg) } : null,
    },
  };
}
