import { generate, isAiConfigured } from '../ai/llm.js';
import { INTAKE_TYPES } from '../../models/seo/Telegram.js';
import { clip } from './parser.js';

/**
 * Short completion of the few things rules can't supply. Asked only when something is missing; sends at most
 * 1500 characters of the pack; any failure leaves the rules' result.
 * `need`: any of 'type' | 'title' | 'metaDescription'
 */
export async function completeMissing(need, { text, title, city }) {
  if (!need.length || !String(text).trim() || !(await isAiConfigured())) return {};
  try {
    const out = await generate({
      system: `You complete missing fields for a travel page about ${city || 'India'}. Use ONLY facts written in the text. Never add prices, ratings, timings, distances, awards or facilities. Return ONLY JSON with these keys: ${need.map((n) => ({
        type: `"type": one of ${INTAKE_TYPES.join(' | ')} (SeoHotel = a hotel, SeoAttraction = a place to see, Itinerary = a day-wise plan, SeoArticle = a guide)`,
        title: '"title": string, at most 70 characters, naming what the text is about',
        metaDescription: '"metaDescription": string, 120-155 characters',
      }[n])).join('; ')}`,
      messages: [{ role: 'user', content: `${title ? `Title: ${title}\n` : ''}${String(text).slice(0, 1500)}` }],
      json: true,
      temperature: 0.2,
      maxTokens: 400,
    });
    return {
      ...(need.includes('type') && INTAKE_TYPES.includes(out.type) && { type: out.type }),
      ...(need.includes('title') && typeof out.title === 'string' && { title: clip(out.title, 100) }),
      ...(need.includes('metaDescription') && typeof out.metaDescription === 'string' && { metaDescription: clip(out.metaDescription, 160) }),
    };
  } catch (e) {
    console.warn('[telegram] AI completion skipped:', e.message);
    return {};
  }
}
