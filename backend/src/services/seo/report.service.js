import SeoHotel from '../../models/seo/SeoHotel.js';
import Itinerary from '../../models/seo/Itinerary.js';
import SeoArticle from '../../models/seo/SeoArticle.js';
import SeoAttraction from '../../models/seo/SeoAttraction.js';
import HotelCategory from '../../models/seo/HotelCategory.js';
import { City } from '../../models/Location.js';
import { Redirect } from '../../models/seo/Revision.js';
import { getSitemapSets } from './sitemap.service.js';
import { paths, legacyPath } from './url.service.js';
import { ensureEditorialIds } from './editorialId.service.js';
import { env } from '../../config/env.js';

/** Admin → SEO CMS → Reports: what exists per destination, and what search engines would complain about */

const TYPES = [
  ['hotels', SeoHotel, 'hotels', 'name'],
  ['itineraries', Itinerary, 'itineraries', 'title'],
  ['articles', SeoArticle, 'articles', 'title'],
  ['attractions', SeoAttraction, 'attractions', 'name'],
  ['categories', HotelCategory, null, 'name'],
];
const LIMIT = 100; // issues listed per check

const imagesOf = (d) => [d.heroImage, d.coverImage, ...(d.gallery || [])].filter((i) => i?.url);
const htmlOf = (d) => [d.description, d.content?.intro, ...(d.content?.sections || []).map((s) => s.body)].join(' ');

function linksOf(d) {
  const inText = [...htmlOf(d).matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
  return [...(d.internalLinks || []).map((l) => l.url), ...inText]
    .map((u) => String(u || '').replace(env.siteUrl, '').split(/[?#]/)[0])
    .filter((u) => /^\/(blog|hotels)\//.test(u))
    .map((u) => u.toLowerCase().replace(/\/?$/, '/'));
}

export async function seoReport() {
  await ensureEditorialIds();
  const [cities, redirects, sets, ...docs] = await Promise.all([
    City.find().populate('state', 'name slug').select('name slug state').lean(),
    Redirect.find({ isActive: true }).select('from').lean(),
    getSitemapSets({ fresh: true }),
    ...TYPES.map(([, Model]) => Model.find().select('name title slug status state city hotel seo heroImage coverImage gallery description content internalLinks starRating starVerified').lean()),
  ]);

  const live = new Set(Object.values(sets).flat().map((e) => new URL(e.loc).pathname));
  const known = new Set([...live, ...redirects.map((r) => r.from), paths.blogHome()]);
  const checks = {
    missingTitle: { label: 'Published pages without an SEO title', items: [] },
    missingDescription: { label: 'Published pages without a meta description', items: [] },
    missingAlt: { label: 'Images without alt text', items: [] },
    brokenLinks: { label: 'Links to pages that are not live', items: [] },
    unverifiedStars: { label: 'Hotels with an unverified star rating (hidden on the page)', items: [] },
    noindex: { label: 'Published pages hidden from search engines', items: [] },
  };

  const hotelCity = new Map(docs[0].map((h) => [String(h._id), h.city]));
  const rows = new Map(cities.map((c) => [String(c._id), { _id: c._id, name: c.name, state: c.state?.name, hotels: 0, itineraries: 0, articles: 0, attractions: 0, categories: 0, images: 0, published: 0 }]));
  const statuses = {};

  TYPES.forEach(([key, , , nameField], i) => {
    for (const d of docs[i]) {
      statuses[key] ||= {};
      statuses[key][d.status] = (statuses[key][d.status] || 0) + 1;
      const row = rows.get(String(d.city || hotelCity.get(String(d.hotel))));
      if (row) {
        row[key] += 1;
        row.images += imagesOf(d).length;
        if (d.status === 'published') row.published += 1;
      }
      const flag = (check, note) => {
        const list = checks[check].items;
        if (list.length < LIMIT) list.push({ type: key, id: d._id, name: d[nameField], note });
      };
      if (d.starRating && d.starVerified === false && key === 'hotels') flag('unverifiedStars');
      const noAlt = imagesOf(d).filter((x) => !x.alt?.trim()).length;
      if (noAlt) flag('missingAlt', `${noAlt} image(s)`);
      if (d.status !== 'published') continue;
      if (!d.seo?.title) flag('missingTitle');
      if (!d.seo?.metaDescription) flag('missingDescription');
      if (d.seo?.robots?.index === false) flag('noindex');
      const broken = linksOf(d).filter((u) => !known.has(u) && !known.has(legacyPath(u)));
      if (broken.length) flag('brokenLinks', broken.join(', '));
    }
  });

  return {
    destinations: [...rows.values()].filter((r) => r.hotels + r.itineraries + r.articles + r.attractions + r.categories).sort((a, b) => b.published - a.published || a.name.localeCompare(b.name)),
    statuses,
    checks,
    sitemap: Object.fromEntries(Object.entries(sets).map(([k, v]) => [k, v.length])),
  };
}
