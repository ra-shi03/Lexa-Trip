import { ContentIntake, TelegramChat, TelegramBot, INTAKE_TYPES } from '../../models/seo/Telegram.js';
import { City } from '../../models/Location.js';
import { SEO_MODELS } from '../../services/seo/content.service.js';
import { readerState } from '../../services/telegram/bot.js';
import { alert } from '../../services/telegram/intake.service.js';
import { draftFor, sendMessage, isPublicSite } from '../../services/telegram/announce.js';
import { storageStatus } from '../../services/storage.service.js';
import { isAiConfigured } from '../../services/ai/llm.js';
import { getSettings } from '../../services/settings.service.js';
import { audit } from '../../services/audit.service.js';
import { env } from '../../config/env.js';
import { ok } from '../../utils/response.js';
import { ApiError } from '../../utils/ApiError.js';
import { buildListQuery, pageMeta } from '../../utils/queryBuilder.js';

export async function status(_req, res) {
  const [bot, chats, grouped, aiReady, storage, settings] = await Promise.all([
    readerState(),
    TelegramChat.find().sort({ authorised: -1, lastSeenAt: -1 }).lean(),
    ContentIntake.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
    isAiConfigured(),
    storageStatus(),
    getSettings(),
  ]);
  const tokenSet = Boolean(env.telegram.token);
  ok(res, {
    ...bot,
    tokenSet,
    publicSite: isPublicSite(),
    receive: env.telegram.receive,
    aiReady,
    // pictures saved to a development machine's disk can't be seen by the live website
    localImages: !env.isProd && storage.active === 'local',
    approval: settings.seo.publishing?.approval || {},
    chats,
    counts: Object.fromEntries(grouped.map((g) => [g._id, g.n])),
  });
}

export async function saveChat(req, res) {
  const { authorised, alerts, city, cities, autoPublish, label } = req.body;
  const patch = {};
  if (typeof authorised === 'boolean') patch.authorised = authorised;
  if (typeof alerts === 'boolean') patch.alerts = alerts;
  if (city !== undefined) {
    if (city && !(await City.exists({ _id: String(city) }))) throw ApiError.badRequest('Choose a city');
    patch.city = city || null;
  }
  if (label !== undefined) {
    const name = String(label ?? '').trim().slice(0, 80);
    patch.label = name; // empty = go back to Telegram's own name
  }
  if (Array.isArray(cities)) {
    const ids = [...new Set(cities.map(String))];
    if (ids.length && (await City.countDocuments({ _id: { $in: ids } })) !== ids.length) throw ApiError.badRequest('Choose cities that exist');
    patch.cities = ids;
    patch.city = ids[0] || null;
  }
  if (Array.isArray(autoPublish)) patch.autoPublish = INTAKE_TYPES.filter((t) => autoPublish.includes(t));
  const chat = await TelegramChat.findById(req.params.id);
  if (!chat) throw ApiError.notFound('Chat not found');
  if (patch.authorised && chat.kind !== 'channel') throw ApiError.badRequest('Content is read from channels only');
  chat.set(patch);
  await chat.save();
  audit(req, 'seo.telegram.channel', 'TelegramChat', chat._id, { title: chat.label || chat.title, ...patch });
  ok(res, chat, undefined, 'Saved');
}

export async function removeChat(req, res) {
  const chat = await TelegramChat.findByIdAndDelete(req.params.id);
  if (!chat) throw ApiError.notFound('Chat not found');
  audit(req, 'seo.telegram.channel.remove', 'TelegramChat', chat._id, { title: chat.label || chat.title });
  ok(res, null, undefined, 'Removed from the list');
}

export async function saveOptions(req, res) {
  await TelegramBot.updateOne({ _id: 'bot' }, { useAi: Boolean(req.body.useAi) }, { upsert: true });
  audit(req, 'seo.telegram.options', 'TelegramBot', undefined, { useAi: Boolean(req.body.useAi) });
  ok(res, null, undefined, 'Saved');
}

export async function testAlert(_req, res) {
  if (!env.telegram.token) throw ApiError.badRequest('Add the bot token first');
  if (!(await alert('Test alert from LexaTrip.'))) throw ApiError.badRequest('Switch on “Alerts” for a chat first');
  ok(res, null, undefined, 'Test alert sent. Check Telegram.');
}

export async function draft(req, res) {
  if (!INTAKE_TYPES.includes(req.params.type)) throw ApiError.badRequest('Unknown page type');
  ok(res, { text: await draftFor(req.params.type, req.params.id) });
}

export async function send(req, res) {
  const chat = await TelegramChat.findById(req.params.id);
  if (!chat) throw ApiError.notFound('Chat not found');
  const text = String(req.body.text || '').trim();
  await sendMessage(chat.chatId, text);
  audit(req, 'seo.telegram.send', 'TelegramChat', chat._id, { title: chat.label || chat.title, text: text.slice(0, 200) });
  ok(res, null, undefined, `Sent to ${chat.label || chat.title}`);
}

export async function intakes(req, res) {
  const { filter, skip, limit, page } = buildListQuery(req.query, { filterFields: ['status'] });
  const [items, total] = await Promise.all([
    ContentIntake.find(filter).select('-keys -files.fileId -files.thumbId').sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    ContentIntake.countDocuments(filter),
  ]);
  const chats = Object.fromEntries((await TelegramChat.find().select('chatId title label').lean()).map((c) => [c.chatId, c.label || c.title]));
  // what the page is now: it may have been approved, edited or deleted since
  for (const type of INTAKE_TYPES) {
    const mine = items.filter((i) => i.contentType === type && i.contentId);
    if (!mine.length) continue;
    const docs = await SEO_MODELS[type].find({ _id: { $in: mine.map((i) => i.contentId) } }).select('status').lean();
    const byId = new Map(docs.map((d) => [String(d._id), d.status]));
    for (const i of mine) i.pageStatus = byId.get(String(i.contentId)) || 'deleted';
  }
  ok(res, items.map((i) => ({
    ...i,
    channel: chats[i.chatId] || i.chatId,
    preview: [...i.texts].sort((a, b) => a.messageId - b.messageId).map((t) => t.text).join('\n\n').slice(0, 2000),
    texts: undefined,
    images: i.files.filter((f) => f.kind === 'image').length,
    videos: i.files.filter((f) => f.kind === 'video').length,
    thumb: i.files.find((f) => f.url && f.kind === 'image')?.url,
    files: undefined,
  })), pageMeta(total, page, limit));
}

export async function retry(req, res) {
  const done = await ContentIntake.updateOne(
    { _id: req.params.id, status: { $in: ['failed', 'retrying'] } },
    { status: 'received', attempts: 0, error: null, nextRunAt: new Date() },
  );
  if (!done.matchedCount) throw ApiError.badRequest('Only a failed post can be run again');
  audit(req, 'seo.telegram.retry', 'ContentIntake', req.params.id);
  ok(res, null, undefined, 'Running it again');
}

/** Removes the entry from this list only; its page and pictures stay */
export async function removeIntake(req, res) {
  const done = await ContentIntake.deleteOne({ _id: req.params.id, status: { $ne: 'processing' } });
  if (!done.deletedCount) throw ApiError.badRequest('This post is being processed, or is already gone');
  audit(req, 'seo.telegram.delete', 'ContentIntake', req.params.id);
  ok(res, null, undefined, 'Removed from the list');
}
