import { call } from './api.js';
import { loadPopulated } from '../seo/content.service.js';
import { pathFor, absolute } from '../seo/url.service.js';
import { env } from '../../config/env.js';
import { ApiError } from '../../utils/ApiError.js';
import { clip } from './parser.js';

/**
 * Messages the team writes in the admin and sends through the bot. Telegram never hands a bot its own posts back,
 * so these are announcements only and cannot turn into pages.
 */
const PRIVATE_ADDRESS = /(localhost|127\.0\.0\.1|0\.0\.0\.0|\/\/192\.168\.|\/\/10\.\d)/i;
export const isPublicSite = () => !PRIVATE_ADDRESS.test(env.siteUrl);

/** A ready message about a published page, using only what the page says */
export async function draftFor(type, id) {
  const doc = await loadPopulated(type, id);
  if (!doc) throw ApiError.notFound('Page not found');
  if (doc.status !== 'published') throw ApiError.badRequest('Publish the page first');
  const name = doc.name || doc.title;
  const city = doc.city?.name || doc.hotel?.city?.name;
  const about = doc.shortDescription || doc.summary || doc.excerpt || doc.seo?.metaDescription || '';
  return [
    city && !name.toLowerCase().includes(city.toLowerCase()) ? `${name}, ${city}` : name,
    clip(about, 300),
    // a development machine's address means nothing to a reader
    isPublicSite() && `Read more: ${absolute(pathFor(type, doc))}`,
  ].filter(Boolean).join('\n\n');
}

export async function sendMessage(chatId, text) {
  if (!env.telegram.token) throw ApiError.badRequest('Add the bot token first');
  if (!text) throw ApiError.badRequest('Write a message');
  if (text.length > 4000) throw ApiError.badRequest('Keep the message under 4000 characters');
  if (PRIVATE_ADDRESS.test(text)) throw ApiError.badRequest('The message contains a localhost address that readers cannot open. Remove it first.');
  try {
    await call('sendMessage', { chat_id: chatId, text });
  } catch (e) {
    throw new ApiError(502, `Telegram did not send it: ${e.message}`);
  }
}
