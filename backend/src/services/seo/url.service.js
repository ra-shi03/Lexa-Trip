import { env } from '../../config/env.js';

/**
 * Single source of truth for public SEO URLs (always trailing slash). `<city>` is the destination.
 *   /blog/                                                 blog home
 *   /blog/<city>/                                          destination page
 *   /blog/<city>/<category>/                               e.g. five-star-hotels
 *   /blog/<city>/<hotel>/                                  hotel editorial page
 *   /blog/<city>/tourist-attractions/[<attraction>/]
 *   /blog/<city>/itineraries/<itinerary>/
 *   /blog/<city>/guides/[<article>/]
 *   /blog/state/<state>/[<article>/]                       state guide hub and state-level articles
 * The older /hotels/<state>/<city>/… and /blog/<state>/… addresses redirect here (see legacyPath).
 */
const s = (x) => (typeof x === 'string' ? x : x?.slug);

/** City slugs and city-level page slugs that would collide with the addresses above */
export const RESERVED_CITY_SLUGS = ['state'];
export const RESERVED_PAGE_SLUGS = ['tourist-attractions', 'itineraries', 'itinerary', 'guides'];

export const paths = {
  blogHome: () => '/blog/',
  cityHotels: (state, city) => `/blog/${s(city)}/`,
  category: (state, city, cat) => `/blog/${s(city)}/${s(cat)}/`,
  hotel: (state, city, hotel) => `/blog/${s(city)}/${s(hotel)}/`,
  itinerary: (state, city, hotel, it) => `/blog/${s(city)}/itineraries/${s(it)}/`,
  stateBlog: (state) => `/blog/state/${s(state)}/`,
  cityBlog: (state, city) => `/blog/${s(city)}/guides/`,
  article: (state, city, a) => (city ? `/blog/${s(city)}/guides/${s(a)}/` : `/blog/state/${s(state)}/${s(a)}/`),
  attractions: (city) => `/blog/${s(city)}/tourist-attractions/`,
  attraction: (city, a) => `/blog/${s(city)}/tourist-attractions/${s(a)}/`,
};

/** The new address of an old /hotels/… link, or the path unchanged. Old /blog/ links need the database: see ssr.controller */
export function legacyPath(path) {
  const m = /^\/hotels\/[^/]+\/([^/]+)\/(?:([^/]+)\/(?:itinerary\/([^/]+)\/)?)?$/.exec(path || '');
  if (!m) return path;
  const [, city, page, itinerary] = m;
  if (itinerary) return paths.itinerary(null, city, page, itinerary);
  return page ? paths.hotel(null, city, page) : paths.cityHotels(null, city);
}

export const absolute = (path, siteUrl = env.siteUrl) => (/^https?:\/\//.test(path || '') ? path : `${siteUrl}${path || '/'}`);

/** Path for any populated SEO entity (state/city must be populated with slug) */
export function pathFor(type, doc) {
  switch (type) {
    case 'SeoHotel': return paths.hotel(doc.state, doc.city, doc);
    case 'Itinerary': return paths.itinerary(null, doc.city?.slug ? doc.city : doc.hotel.city, doc.hotel, doc);
    case 'SeoArticle': return paths.article(doc.state, doc.city, doc);
    case 'SeoAttraction': return paths.attraction(doc.city, doc);
    case 'HotelCategory': return paths.category(doc.state, doc.city, doc);
    case 'City': return paths.cityHotels(doc.state, doc);
    case 'State': return paths.stateBlog(doc);
    default: return '/';
  }
}
