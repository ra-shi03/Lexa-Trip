import { getSettings } from '../settings.service.js';
import { ApiError } from '../../utils/ApiError.js';

export const PUBLISHABLE = ['SeoHotel', 'Itinerary', 'SeoArticle', 'SeoAttraction', 'HotelCategory'];

/** Content types marked "approval required" are put live (or scheduled) by the master admin only */
export async function assertMayPublish(type, admin) {
  if (!PUBLISHABLE.includes(type) || !admin || admin.role === 'master') return;
  const settings = await getSettings();
  if (settings.seo.publishing?.approval?.[type]) throw ApiError.forbidden('This content needs the master admin’s approval. Send it for review instead.');
}
