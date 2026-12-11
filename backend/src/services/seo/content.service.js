import { descendantPaths, addRedirects } from './redirect.service.js';
import { Revision, Redirect } from '../../models/seo/Revision.js';
import SeoHotel from '../../models/seo/SeoHotel.js';
import Itinerary from '../../models/seo/Itinerary.js';
import SeoArticle from '../../models/seo/SeoArticle.js';
import SeoAttraction from '../../models/seo/SeoAttraction.js';
import HotelCategory from '../../models/seo/HotelCategory.js';
import { City, State } from '../../models/Location.js'; // State used in SEO_MODELS
import { cleanHtml } from '../../utils/sanitizeHtml.js';
import { slugify } from '../../utils/helpers.js';
import { ApiError } from '../../utils/ApiError.js';
import { pathFor, RESERVED_CITY_SLUGS, RESERVED_PAGE_SLUGS } from './url.service.js';
import { nextEditorialId } from './editorialId.service.js';
import { assertMayPublish, PUBLISHABLE } from './publishing.service.js';
import { invalidateSitemap } from './sitemap.service.js';

export const SEO_MODELS = { SeoHotel, Itinerary, SeoArticle, SeoAttraction, HotelCategory, City, State };

const POPULATE = {
  SeoHotel: [{ path: 'state', select: 'name slug' }, { path: 'city', select: 'name slug' }],
  SeoAttraction: [{ path: 'state', select: 'name slug' }, { path: 'city', select: 'name slug' }],
  Itinerary: [{ path: 'state', select: 'name slug' }, { path: 'city', select: 'name slug' }, { path: 'hotel', select: 'name slug state city', populate: [{ path: 'state', select: 'name slug' }, { path: 'city', select: 'name slug' }] }],
  SeoArticle: [{ path: 'state', select: 'name slug' }, { path: 'city', select: 'name slug' }],
  HotelCategory: [{ path: 'state', select: 'name slug' }, { path: 'city', select: 'name slug' }],
  City: [{ path: 'state', select: 'name slug' }],
  State: [],
};

export async function loadPopulated(type, id) {
  return SEO_MODELS[type].findById(id).populate(POPULATE[type]).lean();
}

/** Sanitises every rich-text field coming from the editor */
export function sanitizeContent(body) {
  if (body.description !== undefined) body.description = cleanHtml(body.description);
  if (body.content) {
    if (body.content.intro !== undefined) body.content.intro = cleanHtml(body.content.intro);
    body.content.sections = (body.content.sections || []).map((s) => ({ ...s, body: cleanHtml(s.body) }));
  }
  if (body.days) body.days = body.days.map((d) => ({ ...d, description: cleanHtml(d.description) }));
  if (body.faqs) body.faqs = body.faqs.filter((f) => f.question).map((f) => ({ ...f, answer: cleanHtml(f.answer) }));
  if (body.videos) body.videos = body.videos.filter((v) => v.url);
  if (body.slug) body.slug = slugify(body.slug);
  return body;
}

/** Prevents two pages from claiming one address under /blog/ */
export async function assertSlugFree(type, body, id) {
  const slug = body.slug;
  if (!slug) return;
  const other = { _id: { $ne: id || undefined } };
  const city = body.city?._id || body.city;
  if (['SeoHotel', 'HotelCategory'].includes(type) && city) {
    const Other = type === 'SeoHotel' ? HotelCategory : SeoHotel;
    if (await Other.exists({ city, slug })) throw ApiError.conflict(`"${slug}" is already used by a ${type === 'SeoHotel' ? 'category' : 'hotel'} in this city`);
    if (RESERVED_PAGE_SLUGS.includes(slug)) throw ApiError.badRequest(`"${slug}" is a reserved address`);
  }
  if (type === 'Itinerary') {
    // all itineraries of a destination share /blog/<city>/itineraries/
    const hotels = city ? await SeoHotel.find({ city }).distinct('_id') : [];
    if (await Itinerary.exists({ ...other, slug, $or: [{ city }, { hotel: { $in: hotels } }] })) throw ApiError.conflict(`Another itinerary here already uses "${slug}"`);
  }
  if (type === 'City') {
    if (RESERVED_CITY_SLUGS.includes(slug)) throw ApiError.badRequest(`"${slug}" is a reserved address`);
    // the destination address has no state in it
    if (await City.exists({ ...other, slug })) throw ApiError.conflict(`Another city already uses the address "${slug}". Add the state, e.g. "${slug}-goa"`);
  }
}

/** An itinerary of a hotel lives in the hotel's destination */
async function placeItinerary(body) {
  if (body.hotel === '') body.hotel = null;
  if (body.city === '') body.city = null;
  if (body.hotel) {
    const hotel = await SeoHotel.findById(body.hotel).select('state city').lean();
    if (!hotel) throw ApiError.badRequest('Choose a hotel');
    Object.assign(body, { state: hotel.state, city: hotel.city });
  } else if (body.city) {
    const city = await City.findById(body.city).select('state').lean();
    if (!city) throw ApiError.badRequest('Choose a city');
    body.state = city.state;
  } else {
    throw ApiError.badRequest('Choose a hotel or a destination city');
  }
}

export async function snapshot(type, doc, admin, note) {
  await Revision.create({
    entityType: type,
    entityId: doc._id,
    version: doc.version,
    status: doc.status,
    snapshot: doc.toObject ? doc.toObject() : doc,
    note,
    author: admin?._id,
    authorName: admin?.name,
  });
}

/**
 * Saves an SEO entity: sanitise → collision check → bump version → revision snapshot
 * → auto 301 redirect if a published URL changed → sitemap refresh.
 */
export async function saveEntity(type, id, body, admin, note, { newId } = {}) {
  const Model = SEO_MODELS[type];
  sanitizeContent(body);
  delete body._id;
  delete body.version;
  delete body.createdAt;
  delete body.updatedAt;
  delete body.editorialId; // given once, by the server

  if (!id) {
    if (!body.slug && (body.name || body.title)) body.slug = slugify(body.name || body.title);
    if (body.status === 'published') await assertMayPublish(type, admin);
    if (type === 'Itinerary') await placeItinerary(body);
    await assertSlugFree(type, body);
    if (type === 'SeoHotel' && body.city) body.editorialId = await nextEditorialId(body.city);
    // an importer that must not create a page twice chooses the id before saving
    const doc = await Model.create({ ...body, ...(newId && { _id: newId }), createdBy: admin?._id, updatedBy: admin?._id, publishedAt: body.status === 'published' ? new Date() : undefined });
    await snapshot(type, doc, admin, note || 'Created');
    invalidateSitemap();
    return doc;
  }

  const before = await loadPopulated(type, id);
  if (!before) throw ApiError.notFound();
  if (body.status === 'published' && before.status !== 'published') await assertMayPublish(type, admin);
  if (type === 'Itinerary') {
    if (body.hotel === undefined) body.hotel = before.hotel?._id || null;
    if (body.city === undefined) body.city = before.city?._id || null;
    await placeItinerary(body);
  }
  // only a changed address is checked: pages saved before these rules stay editable
  const was = { slug: before.slug, city: String(before.city?._id || before.hotel?.city?._id || '') };
  const next = { slug: body.slug || before.slug, city: String(body.city?._id || body.city || was.city) };
  if (next.slug !== was.slug || next.city !== was.city) await assertSlugFree(type, { ...body, slug: next.slug, city: next.city || undefined }, id);

  // addresses of the pages underneath, so a rename can keep their old links working
  const below = await descendantPaths(type, id);

  const doc = await Model.findById(id);
  doc.set({ ...body, updatedBy: admin?._id });
  if (body.status === 'published' && before.status !== 'published') doc.publishedAt = new Date();
  doc.version = (doc.version || 1) + 1;
  await doc.save();
  await snapshot(type, doc, admin, note);

  const moves = [];
  if (before.status === 'published') {
    const after = await loadPopulated(type, id);
    moves.push([pathFor(type, before), pathFor(type, after)]);
  }
  if (below.size) {
    const now = await descendantPaths(type, id);
    for (const [key, path] of below) moves.push([path, now.get(key)]);
  }
  await addRedirects(moves);
  invalidateSitemap();
  return doc;
}

const TRANSITIONS = {
  draft: ['review', 'published', 'archived'],
  review: ['draft', 'published', 'archived'],
  published: ['draft', 'archived', 'review'],
  archived: ['draft'],
};

export async function changeStatus(type, id, status, admin, { scheduledAt, reviewNotes } = {}) {
  const doc = await SEO_MODELS[type].findById(id);
  if (!doc) throw ApiError.notFound();
  if (scheduledAt || status === 'published') await assertMayPublish(type, admin);
  if (scheduledAt) {
    doc.scheduledAt = new Date(scheduledAt);
    if (doc.status === 'draft') doc.status = 'review';
  } else {
    if (doc.status !== status && !TRANSITIONS[doc.status]?.includes(status)) throw ApiError.badRequest(`Cannot move from ${doc.status} to ${status}`);
    doc.status = status;
    if (status === 'published') {
      doc.publishedAt = doc.publishedAt || new Date();
      doc.scheduledAt = undefined;
    }
  }
  if (reviewNotes !== undefined) doc.reviewNotes = reviewNotes;
  doc.updatedBy = admin?._id;
  doc.version += 1;
  await doc.save();
  await snapshot(type, doc, admin, scheduledAt ? `Scheduled for ${new Date(scheduledAt).toISOString()}` : `Status → ${status}`);
  invalidateSitemap();
  return doc;
}

/** Scheduler hook: publishes entities whose scheduledAt has passed. */
export async function publishScheduled() {
  let count = 0;
  for (const [type, Model] of PUBLISHABLE.map((t) => [t, SEO_MODELS[t]])) {
    const due = await Model.find({ scheduledAt: { $lte: new Date() }, status: { $in: ['draft', 'review'] } });
    for (const doc of due) {
      doc.status = 'published';
      doc.publishedAt = new Date();
      doc.scheduledAt = undefined;
      doc.version += 1;
      await doc.save();
      await snapshot(type, doc, null, 'Auto-published (schedule)');
      count++;
    }
  }
  if (count) invalidateSitemap();
  return count;
}

export async function restoreRevision(revisionId, admin) {
  const rev = await Revision.findById(revisionId).lean();
  if (!rev) throw ApiError.notFound('Revision not found');
  const data = { ...rev.snapshot };
  // restoring brings back content only: a live page must not turn back into a draft (or the reverse)
  for (const k of ['_id', '__v', 'createdAt', 'updatedAt', 'version', 'createdBy', 'status', 'publishedAt', 'scheduledAt']) delete data[k];
  return saveEntity(rev.entityType, rev.entityId, data, admin, `Restored v${rev.version}`);
}
