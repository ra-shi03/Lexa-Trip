import jwt from 'jsonwebtoken';
import { sellerLine } from '../services/company.service.js';
import { State, City } from '../models/Location.js';
import HotelCategory from '../models/seo/HotelCategory.js';
import SeoHotel from '../models/seo/SeoHotel.js';
import Itinerary from '../models/seo/Itinerary.js';
import SeoArticle from '../models/seo/SeoArticle.js';
import SeoAttraction from '../models/seo/SeoAttraction.js';
import { guestStays } from '../services/guestStays.service.js';
import Property from '../models/Property.js';
import { Redirect } from '../models/seo/Revision.js';
import { getSettings } from '../services/settings.service.js';
import { paths, absolute, legacyPath } from '../services/seo/url.service.js';
import { breadcrumbSchema, faqSchema, hotelSchema, itinerarySchema, articleSchema, itemListSchema, attractionSchema, videoSchemas, finalSchemas } from '../services/seo/schema.service.js';
import { sitemapIndexXml, sitemapXml } from '../services/seo/sitemap.service.js';
import { stripHtml } from '../utils/sanitizeHtml.js';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';

/**
 * Server-rendered public SEO pages (EJS views).
 * Google and human visitors receive the SAME fully-rendered HTML — no cloaking,
 * no client-side rendering dependency. Pages are not linked from the main site
 * navigation; they are discovered via the XML sitemap and internal links.
 */

// ── Middlewares ──
export async function seoRedirects(req, res, next) {
  const [fullPath, ...qs] = req.originalUrl.split('?');
  const query = qs.length ? `?${qs.join('?')}` : '';
  // 1) enforce trailing slash (canonical form)
  if (!fullPath.endsWith('/') && !fullPath.split('/').pop().includes('.')) {
    return res.redirect(301, `${fullPath}/${query}`);
  }
  // 2) managed 301/302 redirects (slug changes, deleted pages), also ones recorded before the /blog/<city>/ addresses
  const path = fullPath.toLowerCase();
  const r = await Redirect.findOne({ from: path, isActive: true }).lean();
  if (r) {
    Redirect.updateOne({ _id: r._id }, { $inc: { hits: 1 } }).catch(() => {});
    return res.redirect(r.code, legacyPath(r.to));
  }
  // 3) old /hotels/<state>/<city>/… links
  const moved = legacyPath(path);
  if (moved !== path) return res.redirect(301, `${moved}${query}`);
  next();
}

/** The valid preview token's { type, id }, or null */
function previewOf(req) {
  if (!req.query.preview) return null;
  try {
    const token = jwt.verify(String(req.query.preview), env.jwtSecret);
    return token.preview ? token : null;
  } catch {
    return null;
  }
}

/** A preview link opens only the one page it was made for — never other drafts */
const previews = (req, type, doc) => {
  const token = previewOf(req);
  return Boolean(token && doc && token.type === type && String(doc._id) === token.id);
};

const visible = (req, type, doc) => doc && (doc.status === 'published' || previews(req, type, doc));
const notFound = () => ApiError.notFound('Page not found');

async function baseView(req, { path, seo = {}, title, description, image, crumbs, schemas = [] }) {
  const s = await getSettings();
  const preview = Boolean(previewOf(req)); // any preview request is never indexed or cached
  const robots = preview ? { index: false, follow: false } : { index: seo.robots?.index !== false, follow: seo.robots?.follow !== false };
  const pageTitle = seo.title || title;
  return {
    site: { url: env.siteUrl, name: s.brand.appName, tagline: s.brand.tagline, logo: s.brand.logoUrl, mark: s.brand.markUrl, favicon: s.brand.faviconUrl, seller: sellerLine(s.company), email: s.brand.supportEmail, phone: s.brand.supportPhone },
    theme: s.theme,
    meta: {
      title: pageTitle.includes(s.seo.siteName) ? pageTitle : `${pageTitle}${s.seo.titleSuffix || ''}`,
      description: (seo.metaDescription || description || s.seo.defaultDescription || '').slice(0, 320),
      canonical: seo.canonicalUrl ? absolute(seo.canonicalUrl) : absolute(path),
      robots: `${robots.index ? 'index' : 'noindex'},${robots.follow ? 'follow' : 'nofollow'},max-image-preview:large`,
      keywords: [seo.primaryKeyword, ...(seo.secondaryKeywords || [])].filter(Boolean).join(', '),
      ogTitle: seo.ogTitle || pageTitle,
      ogDescription: seo.ogDescription || seo.metaDescription || description,
      ogImage: absolute(seo.ogImage || image || s.seo.defaultOgImage),
      gscVerification: s.seo.gscVerification,
      bingVerification: s.seo.bingVerification,
    },
    preview,
    crumbs,
    ads: !preview && s.seo.ads?.enabled && /^ca-pub-\d{10,20}$/.test(s.seo.ads.client || '') ? s.seo.ads : null,
    schemas: finalSchemas([breadcrumbSchema(crumbs, env.siteUrl), ...schemas], seo),
    stripHtml,
    fmt: (n) => (n ? new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(n) : ''),
    paths,
  };
}

function send(res, view, data) {
  if (data.preview) res.set('X-Robots-Tag', 'noindex, nofollow');
  else if (data.meta.robots.startsWith('noindex')) res.set('X-Robots-Tag', data.meta.robots);
  res.set('Cache-Control', data.preview ? 'no-store' : 'public, max-age=300');
  res.render(view, data);
}

const HOTEL_CARD = 'name slug shortDescription heroImage starRating starVerified priceFrom categories propertyType';
const BLOG = { label: 'Blog', url: paths.blogHome() };

async function loadState(slug) {
  const state = await State.findOne({ slug, isActive: true }).lean();
  if (!state) throw notFound();
  return state;
}

/** The destination of /blog/<city>/…, with its state; null when there is no such city */
async function findDestination(slug) {
  const city = await City.findOne({ slug, isActive: true }).sort({ createdAt: 1 }).lean();
  const state = city && (await State.findOne({ _id: city.state, isActive: true }).lean());
  return state ? { city, state } : null;
}

const crumbsFor = (city, extra = []) => [{ label: 'Home', url: '/' }, BLOG, { label: city.name, url: paths.cityHotels(null, city) }, ...extra];

/** Published itineraries of a destination: its own, and those of its live hotels */
function itinerariesOf(city, hotelIds, filter = {}) {
  return Itinerary.find({ ...filter, status: 'published', $or: [{ city: city._id, hotel: null }, { hotel: { $in: hotelIds } }] })
    .select('title slug summary durationDays durationNights heroImage travellerType').lean();
}

// ── /blog/ ──
export async function blogHome(req, res) {
  const [hotelCities, attractionCities, articleCities, itineraryCities, latest] = await Promise.all([
    SeoHotel.distinct('city', { status: 'published' }),
    SeoAttraction.distinct('city', { status: 'published' }),
    SeoArticle.distinct('city', { status: 'published', city: { $ne: null } }),
    Itinerary.distinct('city', { status: 'published', city: { $ne: null } }),
    SeoArticle.find({ status: 'published' }).select('title slug excerpt coverImage city state').populate('city', 'name slug').populate('state', 'slug').sort({ publishedAt: -1 }).limit(9).lean(),
  ]);
  const cities = await City.find({ _id: { $in: [...hotelCities, ...attractionCities, ...articleCities, ...itineraryCities] }, isActive: true }).select('name slug image state').populate('state', 'name').sort({ name: 1 }).lean();
  const path = paths.blogHome();
  const data = await baseView(req, {
    path,
    title: 'Travel Blog — Destinations, Hotels, Itineraries & Guides',
    description: 'Destination guides, hotel features, day-wise itineraries and places to see across India, from LexaTrip.',
    crumbs: [{ label: 'Home', url: '/' }, BLOG],
    schemas: [itemListSchema(cities.map((c) => ({ name: c.name, url: paths.cityHotels(null, c) })), env.siteUrl)],
  });
  send(res, 'seo/blog-home', { ...data, cities, latest });
}

// ── /blog/:city/ ──
export async function destination(req, res, next) {
  const found = await findDestination(req.params.city);
  if (!found) return next();
  const { state, city } = found;
  const [categories, hotels, articles, attractions] = await Promise.all([
    HotelCategory.find({ city: city._id, status: 'published' }).sort({ sortOrder: 1 }).lean(),
    SeoHotel.find({ city: city._id, status: 'published' }).select(HOTEL_CARD).sort({ starRating: -1, name: 1 }).lean(),
    SeoArticle.find({ city: city._id, status: 'published' }).select('title slug excerpt coverImage').sort({ publishedAt: -1 }).limit(6).lean(),
    SeoAttraction.find({ city: city._id, status: 'published' }).select('name slug shortDescription heroImage kind').sort({ name: 1 }).limit(8).lean(),
  ]);
  const itineraries = await itinerariesOf(city, hotels.map((h) => h._id));
  if (!hotels.length && !articles.length && !attractions.length && !itineraries.length && !previews(req, 'City', city)) return next();
  const path = paths.cityHotels(state, city);
  const data = await baseView(req, {
    path,
    seo: city.seo,
    title: city.content?.h1 || `${city.name} Travel Guide — Hotels, Places to See & Itineraries`,
    description: `Plan a trip to ${city.name}, ${state.name}: where to stay, places to see, day-wise itineraries and travel guides.`,
    image: city.image,
    crumbs: crumbsFor(city),
    schemas: [itemListSchema(hotels.map((h) => ({ name: h.name, url: paths.hotel(state, city, h) })), env.siteUrl)],
  });
  send(res, 'seo/city', { ...data, state, city, categories, hotels, articles, attractions, itineraries });
}

// ── /blog/:city/:slug/  (category OR hotel) ──
export async function categoryOrHotel(req, res, next) {
  const found = await findDestination(req.params.city);
  if (!found) return next();
  const { state, city } = found;
  const category = await HotelCategory.findOne({ city: city._id, slug: req.params.slug }).lean();
  if (category) {
    if (!visible(req, 'HotelCategory', category)) return next();
    const hotels = await SeoHotel.find({ city: city._id, categories: category._id, status: 'published' }).select(HOTEL_CARD).lean();
    const siblings = await HotelCategory.find({ city: city._id, _id: { $ne: category._id }, status: 'published' }).select('name slug').lean();
    const path = paths.category(state, city, category);
    const data = await baseView(req, {
      path,
      seo: category.seo,
      title: category.content?.h1 || `${category.name} in ${city.name}`,
      description: `Compare the best ${category.name.toLowerCase()} in ${city.name}, ${state.name}: photos, rooms, amenities and itineraries.`,
      image: category.image || hotels[0]?.heroImage?.url,
      crumbs: crumbsFor(city, [{ label: category.name, url: path }]),
      schemas: [itemListSchema(hotels.map((h) => ({ name: h.name, url: paths.hotel(state, city, h) })), env.siteUrl), faqSchema(category.faqs)],
    });
    return send(res, 'seo/category', { ...data, state, city, category, hotels, siblings });
  }

  const hotel = await SeoHotel.findOne({ city: city._id, slug: req.params.slug }).populate('categories', 'name slug status').lean();
  if (!visible(req, 'SeoHotel', hotel)) return next();
  const [itineraries, related, articles, property, attractions] = await Promise.all([
    Itinerary.find({ hotel: hotel._id, status: 'published' }).select('title slug summary durationDays durationNights heroImage travellerType').lean(),
    SeoHotel.find({ _id: { $in: hotel.relatedHotels?.length ? hotel.relatedHotels : [] }, status: 'published' }).select(HOTEL_CARD).lean().then(async (r) =>
      r.length ? r : SeoHotel.find({ city: city._id, _id: { $ne: hotel._id }, status: 'published' }).select(HOTEL_CARD).limit(4).lean(),
    ),
    SeoArticle.find({ status: 'published', $or: [{ hotels: hotel._id }, { city: city._id }] }).select('title slug excerpt city').limit(4).lean(),
    hotel.property ? Property.findOne({ _id: hotel.property, ...(await guestStays()) }).select('slug minPrice').lean() : null,
    SeoAttraction.find({ city: city._id, status: 'published' }).select('name slug').limit(6).lean(),
  ]);
  const path = paths.hotel(state, city, hotel);
  const full = { ...hotel, state, city };
  const data = await baseView(req, {
    path,
    seo: hotel.seo,
    title: hotel.content?.h1 || `${hotel.name}, ${city.name}`,
    description: hotel.shortDescription || stripHtml(hotel.description).slice(0, 160),
    image: hotel.heroImage?.url,
    crumbs: crumbsFor(city, [{ label: hotel.name, url: path }]),
    schemas: [hotelSchema(full, absolute(path), env.siteUrl), faqSchema(hotel.faqs), ...videoSchemas(hotel, env.siteUrl)],
  });
  const bookUrl = property ? `/stay/${property.slug}` : `/search?city=${encodeURIComponent(city.name)}`;
  send(res, 'seo/hotel', { ...data, state, city, hotel, itineraries, related, articles, attractions, bookUrl, livePriceFrom: property?.minPrice });
}

// ── /blog/:city/itineraries/:slug/ ──
export async function itineraryPage(req, res, next) {
  const found = await findDestination(req.params.city);
  if (!found) return next();
  const { state, city } = found;
  const hotels = await SeoHotel.find({ city: city._id }).select('name slug status heroImage property').lean();
  const it = await Itinerary.findOne({ slug: req.params.slug, $or: [{ city: city._id }, { hotel: { $in: hotels.map((h) => h._id) } }] }).lean();
  if (!visible(req, 'Itinerary', it)) return next();
  const hotel = it.hotel ? hotels.find((h) => String(h._id) === String(it.hotel)) : null;
  if (it.hotel && hotel?.status !== 'published' && !previews(req, 'Itinerary', it)) return next();
  const others = await itinerariesOf(city, hotels.filter((h) => h.status === 'published').map((h) => h._id), { _id: { $ne: it._id } });
  const path = paths.itinerary(state, city, hotel, it);
  const data = await baseView(req, {
    path,
    seo: it.seo,
    title: it.content?.h1 || it.title,
    description: it.summary,
    image: it.heroImage?.url || hotel?.heroImage?.url,
    crumbs: crumbsFor(city, [{ label: it.title, url: path }]),
    schemas: [itinerarySchema(it, absolute(path)), faqSchema(it.faqs), ...videoSchemas(it, env.siteUrl)],
  });
  const property = hotel?.property ? await Property.findOne({ _id: hotel.property, ...(await guestStays()) }).select('slug').lean() : null;
  send(res, 'seo/itinerary', { ...data, state, city, hotel, it, others, bookUrl: property ? `/stay/${property.slug}` : `/search?city=${encodeURIComponent(city.name)}` });
}

// ── /blog/:city/tourist-attractions/ ──
export async function attractionList(req, res, next) {
  const found = await findDestination(req.params.city);
  if (!found) return next();
  const { state, city } = found;
  const attractions = await SeoAttraction.find({ city: city._id, status: 'published' }).select('name slug shortDescription heroImage kind').sort({ name: 1 }).lean();
  if (!attractions.length) return next();
  const path = paths.attractions(city);
  const data = await baseView(req, {
    path,
    title: `Places to Visit in ${city.name} — Tourist Attractions`,
    description: `Tourist attractions in ${city.name}, ${state.name}: what to see, with visitor information and photos.`,
    image: attractions[0].heroImage?.url || city.image,
    crumbs: crumbsFor(city, [{ label: 'Tourist attractions', url: path }]),
    schemas: [itemListSchema(attractions.map((a) => ({ name: a.name, url: paths.attraction(city, a) })), env.siteUrl)],
  });
  send(res, 'seo/attractions', { ...data, state, city, attractions });
}

// ── /blog/:city/tourist-attractions/:slug/ ──
export async function attractionPage(req, res, next) {
  const found = await findDestination(req.params.city);
  if (!found) return next();
  const { state, city } = found;
  const a = await SeoAttraction.findOne({ city: city._id, slug: req.params.slug }).lean();
  if (!visible(req, 'SeoAttraction', a)) return next();
  const [others, hotels] = await Promise.all([
    SeoAttraction.find({ city: city._id, _id: { $ne: a._id }, status: 'published' }).select('name slug').limit(8).lean(),
    SeoHotel.find({ city: city._id, status: 'published' }).select(HOTEL_CARD).limit(4).lean(),
  ]);
  const path = paths.attraction(city, a);
  const data = await baseView(req, {
    path,
    seo: a.seo,
    title: a.content?.h1 || `${a.name}, ${city.name}`,
    description: a.shortDescription || stripHtml(a.description).slice(0, 160),
    image: a.heroImage?.url,
    crumbs: crumbsFor(city, [{ label: 'Tourist attractions', url: paths.attractions(city) }, { label: a.name, url: path }]),
    schemas: [attractionSchema({ ...a, city, state }, absolute(path), env.siteUrl), faqSchema(a.faqs), ...videoSchemas(a, env.siteUrl)],
  });
  send(res, 'seo/attraction', { ...data, state, city, a, others, hotels });
}

// ── /blog/:city/guides/ ──
export async function guideList(req, res, next) {
  const found = await findDestination(req.params.city);
  if (!found) return next();
  const { state, city } = found;
  const articles = await SeoArticle.find({ city: city._id, status: 'published' }).sort({ publishedAt: -1 }).lean();
  if (!articles.length) return next();
  const hotels = await SeoHotel.find({ city: city._id, status: 'published' }).select('name slug').limit(12).lean();
  const path = paths.cityBlog(state, city);
  const data = await baseView(req, {
    path,
    title: `${city.name} Travel Guides — Things to Do, Stays & Tips`,
    description: `Guides for a trip to ${city.name}, ${state.name}: things to do, when to go and where to stay.`,
    image: city.image,
    crumbs: crumbsFor(city, [{ label: 'Guides', url: path }]),
  });
  send(res, 'seo/blog-city', { ...data, state, city, articles, hotels });
}

// ── /blog/state/:state/ ──
export async function stateBlog(req, res) {
  const state = await loadState(req.params.state);
  const [articles, hotelCities] = await Promise.all([
    SeoArticle.find({ state: state._id, status: 'published' }).populate('city', 'name slug').sort({ publishedAt: -1 }).lean(),
    SeoHotel.distinct('city', { state: state._id, status: 'published' }),
  ]);
  if (!articles.length && !hotelCities.length && !previews(req, 'State', state)) throw notFound();
  const withContent = new Set([...articles.filter((a) => a.city).map((a) => String(a.city._id)), ...hotelCities.map(String)]);
  const cities = (await City.find({ state: state._id, isActive: true }).select('name slug').lean()).filter((c) => withContent.has(String(c._id)));
  const path = paths.stateBlog(state);
  const data = await baseView(req, {
    path,
    seo: state.seo,
    title: state.content?.h1 || `${state.name} Travel Guide — Places, Stays & Itineraries`,
    description: `Plan your ${state.name} trip: city guides, where to stay, itineraries and travel tips from LexaTrip.`,
    image: state.image,
    crumbs: [{ label: 'Home', url: '/' }, BLOG, { label: `${state.name} travel guide`, url: path }],
  });
  send(res, 'seo/blog-state', { ...data, state, articles, cities });
}

// ── articles: /blog/state/:state/:slug/ and /blog/:city/guides/:slug/ ──
export async function stateArticle(req, res) {
  return renderArticle(req, res, await loadState(req.params.state), null, req.params.slug);
}

export async function cityArticle(req, res, next) {
  const found = await findDestination(req.params.city);
  if (!found) return next();
  return renderArticle(req, res, found.state, found.city, req.params.slug);
}

async function renderArticle(req, res, state, city, slug) {
  const a = await SeoArticle.findOne({ state: state._id, city: city ? city._id : null, slug }).populate({ path: 'hotels', select: 'name slug city state heroImage shortDescription', populate: [{ path: 'city', select: 'slug name' }, { path: 'state', select: 'slug' }] }).lean();
  if (!visible(req, 'SeoArticle', a)) throw notFound();
  const s = await getSettings();
  const more = await SeoArticle.find({ state: state._id, _id: { $ne: a._id }, status: 'published' }).select('title slug city').populate('city', 'slug').limit(5).lean();
  const path = paths.article(state, city, a);
  const data = await baseView(req, {
    path,
    seo: a.seo,
    title: a.content?.h1 || a.title,
    description: a.excerpt,
    image: a.coverImage?.url,
    crumbs: city ? crumbsFor(city, [{ label: a.title, url: path }]) : [{ label: 'Home', url: '/' }, BLOG, { label: `${state.name} travel guide`, url: paths.stateBlog(state) }, { label: a.title, url: path }],
    schemas: [articleSchema(a, absolute(path), env.siteUrl, s.brand.appName, s.seo.organizationLogo), faqSchema(a.faqs), ...videoSchemas(a, env.siteUrl)],
  });
  send(res, 'seo/article', { ...data, state, city, a, more });
}

/** /blog/<state>/, /blog/<state>/<city or article>/ and /blog/<state>/<city>/<article>/ moved */
export async function legacyBlog(req, res) {
  const [first, second, third, extra] = req.path.toLowerCase().split('/').filter(Boolean).slice(1);
  const state = first && !extra && (await State.findOne({ slug: first }).select('slug').lean());
  if (!state) throw notFound();
  let to = null;
  if (!second) to = paths.stateBlog(state);
  else {
    const city = await City.findOne({ state: state._id, slug: second }).select('slug').lean();
    if (city && third) to = paths.article(state, city, third);
    else if (city) to = paths.cityBlog(state, city);
    else if (!third && (await SeoArticle.exists({ state: state._id, city: null, slug: second }))) to = paths.article(state, null, second);
  }
  if (!to) throw notFound();
  res.redirect(301, to);
}

// ── robots.txt & sitemaps ──
export async function robots(_req, res) {
  const s = await getSettings();
  res.type('text/plain').send(
    [
      'User-agent: *',
      'Allow: /',
      'Disallow: /api/',
      'Disallow: /admin',
      'Disallow: /vendor',
      'Disallow: /account',
      'Disallow: /checkout',
      'Disallow: /*?preview=',
      s.seo.robotsExtra || '',
      '',
      `Sitemap: ${env.siteUrl}/sitemap.xml`,
      '',
    ].join('\n'),
  );
}

export async function sitemapIndex(_req, res) {
  res.type('application/xml').set('Cache-Control', 'public, max-age=600').send(await sitemapIndexXml());
}

export async function sitemapFile(req, res) {
  const m = req.params.file.match(/^([a-z]+)-(\d+)\.xml$/);
  const xml = m && (await sitemapXml(m[1], Number(m[2])));
  if (!xml) throw notFound();
  res.type('application/xml').set('Cache-Control', 'public, max-age=600').send(xml);
}
