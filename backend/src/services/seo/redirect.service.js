import { Redirect } from '../../models/seo/Revision.js';
import SeoHotel from '../../models/seo/SeoHotel.js';
import Itinerary from '../../models/seo/Itinerary.js';
import SeoArticle from '../../models/seo/SeoArticle.js';
import SeoAttraction from '../../models/seo/SeoAttraction.js';
import HotelCategory from '../../models/seo/HotelCategory.js';
import { City, State } from '../../models/Location.js';
import { paths } from './url.service.js';
import { env } from '../../config/env.js';
import { ApiError } from '../../utils/ApiError.js';

/** Everything about 301s: keeping old addresses alive after renames and deletions, and the admin's own rules. */

const published = { status: 'published' };

async function cityTree(state, city, add) {
  add(`cityHotels:${city._id}`, paths.cityHotels(state, city));
  add(`cityBlog:${city._id}`, paths.cityBlog(state, city));
  add(`attractions:${city._id}`, paths.attractions(city));
  const hotels = await SeoHotel.find({ city: city._id }).select('slug status').lean();
  const [cats, articles, attractions, itineraries] = await Promise.all([
    HotelCategory.find({ city: city._id, ...published }).select('slug').lean(),
    SeoArticle.find({ city: city._id, ...published }).select('slug').lean(),
    SeoAttraction.find({ city: city._id, ...published }).select('slug').lean(),
    Itinerary.find({ $or: [{ city: city._id }, { hotel: { $in: hotels.map((h) => h._id) } }], ...published }).select('slug').lean(),
  ]);
  for (const c of cats) add(`category:${c._id}`, paths.category(state, city, c));
  for (const a of articles) add(`article:${a._id}`, paths.article(state, city, a));
  for (const a of attractions) add(`attraction:${a._id}`, paths.attraction(city, a));
  for (const i of itineraries) add(`itinerary:${i._id}`, paths.itinerary(state, city, null, i));
  for (const h of hotels) if (h.status === 'published') add(`hotel:${h._id}`, paths.hotel(state, city, h));
}

/**
 * Current public addresses of everything *under* a page whose URL is built from its slug:
 * Map(key → path). Take it before and after a save; whatever moved needs a redirect.
 */
export async function descendantPaths(type, id) {
  const map = new Map();
  const add = (key, path) => map.set(key, path);
  if (type === 'City') {
    const city = await City.findById(id).populate('state', 'slug').lean();
    if (city?.state) await cityTree(city.state, city, add);
  } else if (type === 'State') {
    const state = await State.findById(id).select('slug').lean();
    if (!state) return map;
    add(`stateBlog:${state._id}`, paths.stateBlog(state));
    for (const a of await SeoArticle.find({ state: id, city: null, ...published }).select('slug').lean()) add(`article:${a._id}`, paths.article(state, null, a));
    for (const city of await City.find({ state: id }).select('slug').lean()) await cityTree(state, city, add);
  }
  return map;
}

/** moves: [[oldPath, newPath]] — old links point at the new address, without chains or loops */
export async function addRedirects(moves) {
  for (const [from, to] of moves) {
    if (!from || !to || from === to) continue;
    await Redirect.deleteMany({ from: to }); // never redirect away from a live URL
    await Redirect.updateMany({ to: from }, { to });
    await Redirect.findOneAndUpdate({ from }, { to, code: 301, isActive: true }, { upsert: true });
  }
}

const has = {
  cityHotels: async (city) => (await SeoHotel.exists({ city: city._id, ...published })) || (await SeoAttraction.exists({ city: city._id, ...published }))
    || (await SeoArticle.exists({ city: city._id, ...published })) || Itinerary.exists({ city: city._id, ...published }),
  cityBlog: (city) => SeoArticle.exists({ city: city._id, ...published }),
  attractions: (city) => SeoAttraction.exists({ city: city._id, ...published }),
  stateBlog: async (state) => (await SeoArticle.exists({ state: state._id, ...published })) || SeoHotel.exists({ state: state._id, ...published }),
};

/** The state and city of a page; an itinerary saved before it had its own takes its hotel's */
const placeOf = (d) => (d.city ? d : d.hotel || {});

/**
 * The closest page that will still open after `d` is gone (call after deleting it). Hubs answer
 * "not found" once empty, so each is checked before visitors are sent there; the blog home is the last resort.
 */
export async function liveParent(type, d) {
  const { state, city } = placeOf(d);
  if (type === 'Itinerary' && d.hotel && await SeoHotel.exists({ _id: d.hotel._id, ...published })) return paths.hotel(state, city, d.hotel);
  if (city) {
    if (type === 'SeoArticle' && await has.cityBlog(city)) return paths.cityBlog(state, city);
    if (type === 'SeoAttraction' && await has.attractions(city)) return paths.attractions(city);
    if (await has.cityHotels(city)) return paths.cityHotels(state, city);
  }
  return state && await has.stateBlog(state) ? paths.stateBlog(state) : paths.blogHome();
}

/** A deletion can empty a hub that older redirects point at — move those on to `parent` (which still opens). */
export async function retireEmptyHubs(type, d, parent) {
  const { state, city } = placeOf(d);
  if (!state) return;
  const hubs = [
    city && !(await has.cityHotels(city)) && paths.cityHotels(state, city),
    city && !(await has.cityBlog(city)) && paths.cityBlog(state, city),
    city && !(await has.attractions(city)) && paths.attractions(city),
    !(await has.stateBlog(state)) && paths.stateBlog(state),
  ].filter(Boolean);
  if (!hubs.length) return;
  await Redirect.updateMany({ to: { $in: hubs } }, { to: parent });
  await Redirect.deleteMany({ from: parent }); // never redirect away from a live URL
}

// redirects only run for the public SEO pages (routes/ssr.routes.js)
const SERVED = /^\/(hotels|blog)\//;

function normalise(value, label) {
  let v = String(value || '').trim();
  if (!v) throw ApiError.badRequest(`Enter the “${label}” address`);
  if (v.toLowerCase().startsWith(env.siteUrl.toLowerCase())) v = v.slice(env.siteUrl.length) || '/';
  if (/^https?:\/\//i.test(v)) return v;
  if (/[\s?#]/.test(v)) throw ApiError.badRequest(`The “${label}” address can’t contain spaces, ? or #`);
  const path = `/${v.replace(/^\/+/, '')}`.replace(/\/?$/, '/');
  return path.toLowerCase();
}

export async function saveManualRedirect(body, id) {
  const from = normalise(body.from, 'from');
  const to = normalise(body.to, 'to');
  if (!SERVED.test(from)) throw ApiError.badRequest('Redirects work only for addresses that start with /hotels/ or /blog/');
  if (from === to) throw ApiError.badRequest('Source and target cannot be the same');
  if (await Redirect.exists({ from: to, to: from, _id: { $ne: id || undefined } })) throw ApiError.badRequest('That would loop: the opposite redirect already exists');
  if (await Redirect.exists({ from, _id: { $ne: id || undefined } })) throw ApiError.conflict('There is already a redirect from this address');
  const data = { from, to, code: Number(body.code) === 302 ? 302 : 301, isActive: body.isActive !== false };
  const saved = id ? await Redirect.findByIdAndUpdate(id, data, { new: true }) : await Redirect.create(data);
  if (!saved) throw ApiError.notFound('Redirect not found');
  return saved;
}
