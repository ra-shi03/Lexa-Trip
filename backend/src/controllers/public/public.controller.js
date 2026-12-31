import { readPrivateFile } from '../../services/privateStorage.service.js';
import { defaultPage } from '../../services/sitePages.service.js';
import { getSettings } from '../../services/settings.service.js';
import { listCountries, statesIn, DEFAULT_COUNTRY } from '../../services/country.service.js';
import { featuredStays } from '../../services/featured.service.js';
import { guestStays } from '../../services/guestStays.service.js';
import { popularCities } from '../../services/destination.service.js';
import Property from '../../models/Property.js';
import RoomType from '../../models/RoomType.js';
import { State, City } from '../../models/Location.js';
import { Category, Amenity, Banner, Coupon, Page, Faq } from '../../models/Catalog.js';
import { Review } from '../../models/Misc.js';
import { ratingBreakdown } from '../../services/review.service.js';
import { getPublicSettings } from '../../services/settings.service.js';
import { env } from '../../config/env.js';
import { searchProperties } from '../../services/search.service.js';
import { quoteHotel } from '../../services/pricing.service.js';
import { childAgesOf } from '../../utils/childAges.js';
import { refreshRooms } from '../../services/supplierHotels.service.js';
import { validateCoupon } from '../../services/pricing.service.js';
import { AIRPORTS } from '../../services/providers/flight/index.js';
import { ok } from '../../utils/response.js';
import { onLive } from '../../services/live.service.js';
import { ApiError } from '../../utils/ApiError.js';
import { escapeRegex, addDays } from '../../utils/helpers.js';
import { MEAL_PLANS } from '../../constants/enums.js';
import { liveDealPropertyIds, liveDealsByProperty, publicDeal } from '../../services/deal.service.js';

import { daysFromToday } from '../../utils/clock.js';
import { activeWindow, openCoupons } from '../../services/offerWindow.js';
/** "Deals of the day" style categories carry how many visible stays run a deal today (for the tile badge). */
async function withDealCounts(categories) {
  if (!categories.some((c) => c.kind === 'deals')) return categories;
  const ids = await liveDealPropertyIds();
  const live = ids.length ? await Property.countDocuments({ _id: { $in: ids }, ...(await guestStays()) }) : 0;
  return categories.map((c) => (c.kind === 'deals' ? { ...c, dealCount: live } : c));
}

/** Theme + feature flags + home layout for web and app (drives the dynamic UI) */
export async function settings(_req, res) {
  // the browser's push config is public by design; sent only when it was filled in on the server side
  const w = Object.fromEntries(Object.entries(env.firebaseWeb).filter(([, v]) => v)); // optional parts left out when empty
  ok(res, { ...(await getPublicSettings()), push: w.apiKey && w.appId && w.vapidKey ? w : undefined });
}

/** Everything the home screen needs in one round-trip (fast first paint on mobile) */
// The home feed is identical for every visitor → build it once and share it. Dropped as soon as the admin or a
// vendor deal publishes a change (live.service); the short TTL covers everything else (e.g. rooms selling out).
const HOME_TTL = 30_000;
let homeCache = null;
onLive((e) => { if (e.topic !== 'booking') homeCache = null; }); // booking writes are frequent and change nothing on the home page

export async function home(_req, res) {
  if (!homeCache || Date.now() - homeCache.at > HOME_TTL) {
    const entry = { at: Date.now(), data: buildHome() }; // cache the promise so concurrent requests share one build
    homeCache = entry;
    entry.data.catch(() => { if (homeCache === entry) homeCache = null; });
  }
  ok(res, await homeCache.data);
}

async function buildHome() {
  const shown = await guestStays();
  const [categories, cities, featured, heroBanners, offerBanners, offers, counts, deals] = await Promise.all([
    Category.find({ isActive: true, showOnHome: true }).sort({ sortOrder: 1 }).lean(),
    popularCities(),
    featuredStays(),
    Banner.find({ ...activeWindow(), placement: 'home_hero' }).sort({ sortOrder: 1 }).lean(),
    Banner.find({ ...activeWindow(), placement: { $in: ['home_offers', 'app_home'] } }).sort({ sortOrder: 1 }).lean(),
    Coupon.find({ ...openCoupons(), isPublic: true }).select('code title description discountType value maxDiscount minAmount services validTo').limit(8).lean(),
    Property.aggregate([
      { $match: shown },
      { $group: { _id: '$address.city', count: { $sum: 1 }, minPrice: { $min: '$minPrice' } } },
    ]),
    searchProperties({ deals: 'today', limit: 8 }), // stays with a vendor deal live today, priced for tonight
  ]);
  const byCity = Object.fromEntries(counts.map((c) => [String(c._id), c]));
  return {
    categories: await withDealCounts(categories),
    destinations: cities.map((c) => ({ ...c, propertyCount: byCity[String(c._id)]?.count || 0, priceFrom: byCity[String(c._id)]?.minPrice || null })),
    featured,
    dealStays: deals.items.filter((p) => p.available && p.deal),
    dealDates: { checkIn: deals.meta.checkIn, checkOut: deals.meta.checkOut },
    heroBanners,
    offerBanners,
    offers,
  };
}

export async function categories(_req, res) {
  ok(res, await withDealCounts(await Category.find({ isActive: true }).sort({ sortOrder: 1 }).lean()));
}

export async function amenities(_req, res) {
  ok(res, await Amenity.find({ isActive: true, isFilterable: true }).sort({ name: 1 }).lean());
}

/** Destination autocomplete: cities + properties */
export async function suggest(req, res) {
  const q = String(req.query.q || '').trim();
  if (q.length < 2) return ok(res, { cities: [], properties: [] });
  const rx = new RegExp(escapeRegex(q), 'i');
  const shown = await guestStays();
  const [cities, properties] = await Promise.all([
    City.find({ isActive: true, $or: [{ name: rx }, { aliases: rx }] }).limit(6).populate('state', 'name country').lean(),
    Property.find({ ...shown, name: rx }).limit(5).select('name slug address.area').populate('address.city', 'name').lean(),
  ]);
  ok(res, {
    cities: cities.map((c) => ({ _id: c._id, name: c.name, slug: c.slug, state: c.state?.country && c.state.country !== DEFAULT_COUNTRY ? `${c.state.name}, ${c.state.country}` : c.state?.name })),
    properties: properties.map((p) => ({ _id: p._id, name: p.name, slug: p.slug, city: p.address?.city?.name, area: p.address?.area })),
  });
}

export async function countries(_req, res) {
  ok(res, (await listCountries({ isActive: true })).map(({ _id, name, code }) => ({ _id, name, code })));
}

/** ?country=<name> narrows the list; states of a switched-off country are hidden */
export async function states(req, res) {
  const off = (await listCountries({ isActive: false })).map((c) => c.name);
  const filter = { isActive: true, ...(req.query.country ? statesIn(String(req.query.country)) : off.length && { country: { $nin: off } }) };
  const rows = await State.find(filter).sort({ sortOrder: 1, name: 1 }).select('name slug code image country').lean();
  ok(res, rows.map((s) => ({ ...s, country: s.country || DEFAULT_COUNTRY })));
}

export async function cities(req, res) {
  const filter = { isActive: true };
  if (req.query.state) filter.state = req.query.state;
  if (req.query.popular) return ok(res, await popularCities());
  ok(res, await City.find(filter).sort({ sortOrder: 1, name: 1 }).populate('state', 'name slug country').lean());
}

export async function search(req, res) {
  // guests only see stays that can be booked for their dates (`onlyAvailable=false` keeps the full list)
  const { items, meta } = await searchProperties({ ...req.query, onlyAvailable: req.query.onlyAvailable !== 'false' });
  ok(res, items, meta);
}

export async function propertyDetail(req, res) {
  const key = req.params.idOrSlug;
  const shown = await guestStays();
  const property = await Property.findOne({ ...(key.match(/^[a-f0-9]{24}$/) ? { _id: key } : { slug: key }), ...shown })
    .populate('category', 'name slug icon')
    .populate('amenities', 'name slug icon group')
    .populate({ path: 'address.city', select: 'name slug', populate: { path: 'state', select: 'name slug country' } })
    .lean();
  if (!property) throw ApiError.notFound('Property not found');
  const [rooms, reviews, similar] = await Promise.all([
    RoomType.find({ property: property._id, isActive: true }).populate('amenities', 'name icon').lean(),
    Review.find({ property: property._id, status: { $ne: 'rejected' } }).sort({ createdAt: -1 }).limit(10).populate('user', 'name').lean(),
    Property.find({ _id: { $ne: property._id }, 'address.city': property.address.city?._id, ...shown }).limit(4).select('name slug images minPrice rating starRating').lean(),
  ]);
  const deal = publicDeal((await liveDealsByProperty([property._id]))[String(property._id)]);
  ok(res, { property, rooms, reviews, similar, mealPlans: MEAL_PLANS, deal, ratingBreakdown: await ratingBreakdown(property._id) });
}

/**
 * Room-wise live availability & price for the property page.
 * Returns every room type × active rate plan with the server-computed total.
 */
export async function propertyRates(req, res) {
  const { checkIn, checkOut, rooms = 1, adults = 2, children = 0 } = req.query;
  const childAges = childAgesOf(req.query.childAges);
  const ci = checkIn || daysFromToday(1);
  const co = checkOut || addDays(ci, 1);
  const answered = await refreshRooms(req.params.id, { checkIn: ci, checkOut: co, rooms: +rooms, adults: +adults, children: +children, childAges });
  const roomTypes = await RoomType.find({ property: req.params.id, isActive: true }).lean();
  const out = [];
  for (const rt of roomTypes) {
    // a room with every plan stopped is not on sale; only a room that never had plans sells as plain EP
    const plans = rt.ratePlans?.length ? rt.ratePlans.filter((p) => p.isActive !== false) : [{ code: 'EP' }];
    for (const plan of plans) {
      try {
        // asking again for every plan would make the guest wait once per plan
        if (!answered) throw new Error('Live prices are not available just now. Please try again.');
        const q = await quoteHotel({ propertyId: req.params.id, roomTypeId: rt._id, ratePlanCode: plan.code, checkIn: ci, checkOut: co, rooms: +rooms, adults: +adults, children: +children, childAges });
        out.push({ roomTypeId: rt._id, ratePlan: q.ratePlan, available: q.available, reason: q.reason, roomsLeft: q.roomsLeft, nights: q.nights, pricing: q.pricing });
      } catch (e) {
        out.push({ roomTypeId: rt._id, ratePlan: { code: plan.code, name: plan.name }, available: false, reason: e.message });
      }
    }
  }
  ok(res, out);
}

export async function quote(req, res) {
  ok(res, await quoteHotel({ ...req.body, childAges: childAgesOf(req.body?.childAges), userId: req.user?._id }));
}

export async function checkCoupon(req, res) {
  const { code, service = 'hotel', amount = 0 } = req.body;
  const r = await validateCoupon(code, { service, amount: Number(amount), userId: req.user?._id });
  ok(res, { code: r.coupon.code, discount: r.discount, title: r.coupon.title });
}

export async function offers(_req, res) {
  if ((await getSettings()).features?.coupons === false) return ok(res, []);
  ok(res, await Coupon.find({ ...openCoupons(), isPublic: true }).select('-usedCount -usageLimit').lean());
}

export async function page(req, res) {
  const saved = await Page.findOne({ slug: req.params.slug }).lean();
  const p = saved ? saved.isActive && saved : defaultPage(req.params.slug);
  if (!p) throw ApiError.notFound('Page not found');
  ok(res, p);
}

export async function footerPages(_req, res) {
  ok(res, await Page.find({ isActive: true, showInFooter: true }).select('title slug').lean());
}

export async function faqs(req, res) {
  const filter = { isActive: true };
  if (req.query.category) filter.category = req.query.category;
  ok(res, await Faq.find(filter).sort({ category: 1, sortOrder: 1 }).lean());
}

export async function propertyReviews(req, res) {
  ok(res, await Review.find({ property: req.params.id, status: { $ne: 'rejected' } }).select('rating title comment createdAt user').sort({ createdAt: -1 }).limit(100).populate('user', 'name').lean());
}

export async function airports(req, res) {
  const q = String(req.query.q || '').toLowerCase();
  ok(res, q ? AIRPORTS.filter((a) => a.code.toLowerCase().includes(q) || a.city.toLowerCase().includes(q) || a.name.toLowerCase().includes(q)) : AIRPORTS);
}

/** The partner terms PDF uploaded in Admin → Business setup (public: vendors read it before registering). */
export async function partnerTerms(_req, res) {
  const { file } = (await getSettings()).partnerTerms;
  if (!file) throw ApiError.notFound('Partner terms are not available yet');
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="partner-terms.pdf"', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
  res.send(await readPrivateFile(file));
}
