import mongoose from 'mongoose';
import { ContentIntake, TelegramChat, TelegramBot } from '../../models/seo/Telegram.js';
import { City } from '../../models/Location.js';
import SeoHotel from '../../models/seo/SeoHotel.js';
import HotelCategory from '../../models/seo/HotelCategory.js';
import { saveEntity, SEO_MODELS } from '../seo/content.service.js';
import { getSettings } from '../settings.service.js';
import { parsePack, toHtml, toSections, clip } from './parser.js';
import { takeFile } from './media.js';
import { completeMissing } from './ai.js';
import { call } from './api.js';
import { ApiError } from '../../utils/ApiError.js';
import { slugify, escapeRegex } from '../../utils/helpers.js';

/**
 * From a channel post to a CMS page. `receive` only records the post (once); `processDue` downloads its files,
 * reads it and writes the page through saveEntity like any other editor. A pack that fails stays in the admin's
 * list with the reason, and can be run again without making a second page.
 */

const ACTOR = { name: 'Telegram' };
const WAIT_MS = 3_000; // the parts of an album arrive one by one
const ALBUM_WAIT_MS = 6_000;
const BACKOFF_MIN = [0.5, 2, 10, 30];
const MAX_ATTEMPTS = BACKOFF_MIN.length + 1;
const MAX_FILES = 30;

/** A greeting or note in the channel: one short line with no type tag or title is not a content pack */
const isChatter = (text) => text.length < 100 && !/[\n#]|title\s*:/i.test(text);

// ── receiving ──
export async function seenChat(chat) {
  const title = chat.title || [chat.first_name, chat.last_name].filter(Boolean).join(' ') || chat.username || String(chat.id);
  return TelegramChat.findOneAndUpdate({ chatId: String(chat.id) }, { title, kind: chat.type, lastSeenAt: new Date() }, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true });
}

function filesOf(m) {
  const of = (f, kind, mime, extra = {}) => ({ messageId: m.message_id, fileId: f.file_id, uniqueId: f.file_unique_id, kind, mime, size: f.file_size, ...extra });
  if (m.photo?.length) return [of(m.photo.at(-1), 'image', 'image/jpeg')];
  if (m.video) return [of(m.video, 'video', m.video.mime_type || 'video/mp4', { name: m.video.file_name, thumbId: m.video.thumbnail?.file_id })];
  const doc = m.animation ? null : m.document;
  const kind = /^(image|video)\//.exec(doc?.mime_type || '')?.[1];
  return kind ? [of(doc, kind, doc.mime_type, { name: doc.file_name, thumbId: doc.thumbnail?.file_id })] : [];
}

export async function receive(update) {
  if (update.my_chat_member) return seenChat(update.my_chat_member.chat); // the bot was just added somewhere
  const m = update.channel_post || update.edited_channel_post;
  if (!m) {
    // a direct or group message is never content: it only makes the chat selectable for alerts
    if (!update.message) return null;
    await seenChat(update.message.chat);
    if (/^\/start/.test(update.message.text || '')) await call('sendMessage', { chat_id: update.message.chat.id, text: 'Connected. An administrator can now choose this chat for LexaTrip alerts.' }).catch(() => {});
    return null;
  }

  const chat = await seenChat(m.chat);
  if (!chat.authorised) return null; // nothing of an unknown channel is kept
  const chatId = String(m.chat.id);
  const key = `${chatId}:${m.message_id}`;
  const text = m.text || m.caption || '';
  const files = filesOf(m);
  const nextRunAt = new Date(Date.now() + (m.media_group_id ? ALBUM_WAIT_MS : WAIT_MS));
  const restart = { nextRunAt, attempts: 0 };
  /** A pack being processed keeps its status; `changes` makes it run once more afterwards */
  const queue = (id) => ContentIntake.updateOne({ _id: id, status: { $ne: 'processing' } }, { status: 'received' });

  const known = await ContentIntake.findOne({ keys: key });
  if (known) {
    if (!update.edited_channel_post) return known; // delivered twice
    known.texts = [...known.texts.filter((t) => t.messageId !== m.message_id), ...(text ? [{ messageId: m.message_id, text }] : [])];
    const old = known.files.filter((f) => f.messageId === m.message_id);
    if (files.some((f) => !old.some((o) => o.uniqueId === f.uniqueId))) known.files = [...known.files.filter((f) => f.messageId !== m.message_id), ...files];
    Object.assign(known, restart, { changes: known.changes + 1 });
    await known.save();
    return queue(known._id);
  }
  // editing a post that was never taken in (e.g. sent before the channel was authorised) creates nothing
  if (update.edited_channel_post || (!text && !files.length)) return null;

  const groupKey = m.media_group_id ? String(m.media_group_id) : undefined;
  const target = (groupKey && await ContentIntake.findOne({ chatId, groupKey }))
    || (m.reply_to_message && await ContentIntake.findOne({ keys: `${chatId}:${m.reply_to_message.message_id}` }));
  if (!target && !files.length && isChatter(text)) return null;
  if (target) {
    await ContentIntake.updateOne({ _id: target._id }, {
      $addToSet: { keys: key },
      $push: { files: { $each: files }, ...(text && { texts: { messageId: m.message_id, text } }) },
      $set: { ...restart, ...(groupKey && !target.groupKey && { groupKey }) },
      $inc: { changes: 1 },
    });
    return queue(target._id);
  }
  try {
    return await ContentIntake.create({ chatId, keys: [key], groupKey, texts: text ? [{ messageId: m.message_id, text }] : [], files, nextRunAt });
  } catch (e) {
    if (e.code === 11000) return null;
    throw e;
  }
}

// ── telling the team ──
export async function alert(text) {
  const chats = await TelegramChat.find({ alerts: true }).select('chatId').lean();
  // plain words only: these can be read by anyone in the chat, so no admin addresses
  for (const c of chats) await call('sendMessage', { chat_id: c.chatId, text }).catch((e) => console.warn('[telegram] alert not sent:', e.message));
  return chats.length;
}

// ── processing ──
/** The destinations a channel is set to: the list, or the older single one */
export const destinationsOf = (chat) => (chat.cities?.length ? chat.cities : chat.city ? [chat.city] : []).map(String);

async function destinationFor(chat, named) {
  const mine = destinationsOf(chat);
  if (named) {
    const re = new RegExp(`^${escapeRegex(named.split(',')[0].trim())}$`, 'i');
    const city = await City.findOne({ $or: [{ name: re }, { slug: re }, { aliases: re }] }).sort({ createdAt: 1 }).lean();
    if (!city) throw ApiError.badRequest(`The city "${named}" is not in the CMS. Add it under Destinations, or correct the City line.`);
    // a channel set to several destinations publishes for those only
    if (mine.length > 1 && !mine.includes(String(city._id))) throw ApiError.badRequest(`"${city.name}" is not one of this channel's destinations. Add it in Telegram publishing → Channels, or correct the City line.`);
    return city;
  }
  if (mine.length > 1) throw ApiError.badRequest('This channel has several destinations, so every post needs a "City: …" line.');
  const city = mine[0] && (await City.findById(mine[0]).lean());
  if (!city) throw ApiError.badRequest('This channel has no destination. Choose one in Admin → SEO CMS → Telegram publishing, or add a "City: …" line.');
  return city;
}

const number = (v) => Number(String(v || '').replace(/[^\d.]/g, '')) || undefined;
const unique = (list) => [...new Set(list.filter(Boolean))];

/** The CMS record for one pack. Only what was posted goes in; what is missing is listed in `warnings`. */
async function buildPage(type, title, pack, { city, files }) {
  const f = pack.fields;
  const warnings = [];
  const captions = String(f.caption || '').split('\n').filter(Boolean);
  const images = files.filter((x) => x.url && x.kind === 'image').map((x, i) => ({
    url: x.url,
    ...(x.srcset && { srcset: x.srcset }),
    alt: captions[i] || `${title}, ${city.name}${i ? ` photo ${i + 1}` : ''}`,
    ...(captions[i] && { caption: captions[i] }),
  }));
  const videos = files.filter((x) => x.url && x.kind === 'video').map((x) => ({ url: x.url, poster: x.poster, title, caption: captions[0] }));

  const { intro, sections } = toSections(pack.body);
  const description = f.description ? toHtml(f.description.split('\n')) : '';
  const firstText = f.description?.split('\n').find(Boolean) || pack.body.find((b) => b.text)?.text || pack.days.map((d) => d.text[0] || d.title).find(Boolean) || '';
  const summary = clip(f.summary || firstText, 400);
  const figures = (list) => list.map((i) => `<figure><img src="${i.url}" alt="${i.alt.replace(/"/g, '&quot;')}"></figure>`).join('');
  const keywords = unique([...(f.keywords || []), ...(f.tags || []), ...pack.hashtags]);

  const page = {
    state: city.state,
    city: city._id,
    slug: slugify(f.slug || title),
    faqs: pack.faqs.filter((q) => q.question && q.answer).map((q) => ({ question: q.question, answer: toHtml([q.answer]) })),
    videos,
    seo: {
      title: clip(f.seoTitle || (type === 'SeoHotel' && !title.toLowerCase().includes(city.name.toLowerCase()) ? `${title}, ${city.name}` : title), 110),
      primaryKeyword: keywords[0],
      secondaryKeywords: keywords.slice(1, 10),
      robots: { index: true, follow: true },
    },
  };
  if (!page.slug) throw ApiError.badRequest('The title has no English letters for the web address. Add a "Slug: …" line.');

  if (type === 'SeoHotel') {
    const stars = number(f.stars);
    let categories = [];
    if (f.category) {
      const all = await HotelCategory.find({ city: city._id }).select('name slug').lean();
      const wanted = f.category.split(',').map((x) => slugify(x));
      categories = all.filter((c) => wanted.includes(c.slug) || wanted.includes(slugify(c.name))).map((c) => c._id);
      if (!categories.length) warnings.push(`No hotel category called "${f.category}" in ${city.name}`);
    }
    if (stars) warnings.push('The star rating is unverified: it stays hidden until ticked as checked');
    Object.assign(page, {
      name: title,
      propertyType: /resort/i.test(title) ? 'Resort' : 'Hotel',
      shortDescription: summary,
      description,
      content: { intro, sections },
      ...(stars >= 1 && stars <= 5 && { starRating: Math.round(stars), starVerified: false }),
      categories,
      amenities: f.amenities || [],
      facilities: f.facilities || [],
      address: { full: f.address?.replace(/\n/g, ', ') },
      priceFrom: number(f.price),
      checkInTime: f.checkIn,
      checkOutTime: f.checkOut,
      contact: { phone: f.phone, website: f.website },
      heroImage: images[0],
      gallery: images.slice(1),
    });
  } else if (type === 'SeoAttraction') {
    Object.assign(page, {
      name: title, kind: f.kind, shortDescription: summary, description, content: { intro, sections },
      timings: f.timings, entryFee: f.entryFee, bestTime: f.bestTime, howToReach: f.howToReach, address: f.address?.replace(/\n/g, ', '),
      heroImage: images[0], gallery: images.slice(1),
    });
  } else if (type === 'Itinerary') {
    const count = pack.days.length || number(f.days) || 1;
    const hotel = f.hotel && (await SeoHotel.findOne({ city: city._id, name: new RegExp(`^${escapeRegex(f.hotel)}$`, 'i') }).select('_id').lean());
    if (f.hotel && !hotel) warnings.push(`No editorial hotel called "${f.hotel}" here: saved as a destination itinerary`);
    if (!pack.days.length) warnings.push('No "Day 1: …" lines: there is no day-wise plan');
    // photos after the first go to the days, any left over below the introduction
    const days = pack.days.map((d, i) => ({ day: d.day, title: d.title || `Day ${d.day}`, description: toHtml(d.text), activities: d.activities, meals: d.meals, ...(images[i + 1] && { image: images[i + 1] }) }));
    Object.assign(page, {
      title, hotel: hotel?._id || null, durationDays: count, durationNights: Math.max(count - 1, 0), summary, days,
      heroImage: images[0],
      content: { intro: description + intro + figures(images.slice(days.length + 1)), sections },
    });
  } else {
    Object.assign(page, {
      title, excerpt: summary, coverImage: images[0], tags: unique([...(f.tags || []), ...pack.hashtags]).slice(0, 10),
      content: { intro: description + intro + figures(images.slice(1)), sections },
    });
  }

  const hasBody = Boolean(description || intro || sections.length || pack.days.length);
  if (!hasBody) warnings.push('No description or article text');
  if (!images.length) warnings.push('No photos');
  const meta = f.metaDescription ? clip(f.metaDescription, 160) : clip(summary.length >= 50 ? summary : [firstText, ...pack.body.map((b) => b.text)].filter(Boolean).join(' '), 155);
  page.seo.metaDescription = meta || undefined;
  return { page, warnings, hasBody, shortMeta: meta.length < 70 };
}

const sleepUntil = (attempt) => new Date(Date.now() + BACKOFF_MIN[attempt - 1] * 60_000);

async function publishPack(job) {
  const chat = await TelegramChat.findOne({ chatId: job.chatId, authorised: true }).lean();
  if (!chat) throw ApiError.badRequest('This channel is not authorised any more');
  const text = [...job.texts].sort((a, b) => a.messageId - b.messageId).map((t) => t.text).join('\n\n');
  const pack = parsePack(text);
  if (pack.fields.review) throw ApiError.badRequest('Reviews can’t be published from Telegram yet');
  const city = text.trim() || destinationsOf(chat).length ? await destinationFor(chat, pack.fields.city) : null;

  for (const file of job.files.slice(0, MAX_FILES)) {
    if (file.url || file.skipped) continue;
    await takeFile(file, { folder: `telegram/${city?.slug || 'general'}`, title: pack.title || city?.name || 'photo' });
    // saved file by file, so a retry never downloads or stores one twice
    await ContentIntake.updateOne({ _id: job._id, 'files.fileId': file.fileId }, { $set: { 'files.$.url': file.url, 'files.$.srcset': file.srcset, 'files.$.poster': file.poster, 'files.$.skipped': file.skipped } });
  }
  const skipped = job.files.filter((f) => f.skipped).map((f) => `${f.name || (f.kind === 'video' ? 'A video' : 'A file')}: ${f.skipped}`);

  if (!text.trim()) {
    if (!job.files.some((f) => f.url)) throw ApiError.badRequest(skipped[0] || 'Nothing in this post could be used');
    return { status: 'stored', title: 'Photos / videos', warnings: ['Saved to the media library. To add them to a page, send them as a reply to its text post.', ...skipped] };
  }

  const useAi = (await TelegramBot.findById('bot').lean())?.useAi !== false;
  const missing = [!pack.type && !job.contentType && 'type', !pack.title && 'title'].filter(Boolean);
  const guessed = useAi ? await completeMissing(missing, { text, title: pack.title, city: city.name }) : {};
  // the page, once made, keeps its type; before that the post (perhaps corrected) decides
  const type = (job.contentVersion && job.contentType) || pack.type || job.contentType || guessed.type;
  const title = clip(pack.title || guessed.title || '', 120);
  if (!type) throw ApiError.badRequest('Could not tell what this is. Add #hotel, #attraction, #itinerary or #article.');
  if (!title) throw ApiError.badRequest('No title. Add a line "Title: …".');

  const built = await buildPage(type, title, pack, { city, files: job.files });
  const warnings = [...built.warnings, ...skipped];
  const aiMeta = useAi && !pack.fields.metaDescription && built.shortMeta && text.length >= 200
    ? await completeMissing(['metaDescription'], { text, title, city: city.name }) : {};
  if (aiMeta.metaDescription) built.page.seo.metaDescription = aiMeta.metaDescription;
  const usedAi = Boolean(guessed.title || guessed.type || aiMeta.metaDescription);
  if (guessed.title) warnings.push('The title was written by AI: check it');
  if (guessed.type) warnings.push('The content type was chosen by AI: check it');
  if (aiMeta.metaDescription) warnings.push('The meta description was written by AI: check it');
  if (!built.page.seo.metaDescription) warnings.push('No meta description');

  // live at once only where the channel allows it, nothing forbids it, and there is something to read
  const settings = await getSettings();
  const auto = chat.autoPublish.includes(type) && !settings.seo.publishing?.approval?.[type] && built.hasBody && !guessed.title && !guessed.type;

  const Model = SEO_MODELS[type];
  let contentId = job.contentId;
  const current = contentId && (await Model.findById(contentId).select('status version').lean());
  const result = { title, contentType: type, usedAi, warnings };
  const asStatus = (doc) => (doc.status === 'published' ? 'published' : 'approval');

  if (!current) {
    if (job.contentVersion) throw ApiError.badRequest('Its page was deleted in the CMS, so it is not made again');
    contentId ||= new mongoose.Types.ObjectId();
    await ContentIntake.updateOne({ _id: job._id }, { contentId, contentType: type }); // a retry finds this page
    const doc = await saveEntity(type, null, { ...built.page, status: auto ? 'published' : 'review' }, ACTOR, 'Created from Telegram', { newId: contentId });
    return { ...result, contentId, contentVersion: doc.version, status: asStatus(doc) };
  }
  const keep = (why) => ({ ...result, status: asStatus(current), warnings: [...warnings, why] });
  if (current.version > (job.contentVersion || current.version)) return keep('The page has been edited in the CMS, so this change from Telegram was not applied');
  if (current.status === 'published' && !auto) return keep('The page is live and this type needs approval, so the change was not applied: edit it in the CMS');
  const { slug, ...changes } = built.page; // the address stays
  const doc = await saveEntity(type, contentId, { ...changes, ...(auto && { status: 'published' }) }, ACTOR, 'Updated from Telegram');
  return { ...result, contentId, contentVersion: doc.version, status: asStatus(doc) };
}

/** Wrong input stays wrong however often it is tried; anything else may pass next time */
const permanent = (e) => (e instanceof ApiError && e.status < 500) || e.code === 11000 || e.code === 400 || e.name === 'ValidationError';

async function run(job) {
  const seen = job.changes;
  let result;
  try {
    result = { ...(await publishPack(job)), error: null, attempts: 0 };
  } catch (e) {
    const attempts = job.attempts + 1;
    const error = e.code === 11000 ? 'A page with this address already exists here' : e.message;
    const retry = !permanent(e) && attempts < MAX_ATTEMPTS;
    result = { status: retry ? 'retrying' : 'failed', error, attempts, ...(retry && { nextRunAt: sleepUntil(attempts) }), title: job.title || clip(parsePack(job.texts[0]?.text).title, 80) };
    if (!retry) console.warn(`[telegram] pack ${job._id} failed: ${error}`);
  }
  // a part that arrived while we were working: keep what we learned and run again
  const done = await ContentIntake.updateOne({ _id: job._id, changes: seen }, result);
  if (!done.matchedCount) {
    await ContentIntake.updateOne({ _id: job._id }, { ...result, status: 'received' });
    return;
  }
  if (result.status === 'failed') await alert(`Could not publish "${result.title || 'a post'}": ${result.error}`);
  if (result.status === 'approval' && !job.contentVersion) await alert(`Waiting for approval: ${result.title}`);
}

export async function processDue(limit = 20) {
  const now = new Date();
  // a server that stopped half way: run those again
  await ContentIntake.updateMany({ status: 'processing', claimedAt: { $lt: new Date(now - 10 * 60_000) } }, { status: 'retrying', nextRunAt: now });
  let count = 0;
  while (count < limit) {
    const job = await ContentIntake.findOneAndUpdate(
      { status: { $in: ['received', 'retrying'] }, nextRunAt: { $lte: new Date() } },
      { status: 'processing', claimedAt: new Date() },
      { sort: { createdAt: 1 }, returnDocument: 'after' },
    );
    if (!job) break;
    await run(job);
    count += 1;
  }
  return count;
}
