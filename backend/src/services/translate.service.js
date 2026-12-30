import crypto from 'node:crypto';
import Translation from '../models/Translation.js';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';
import { today } from '../utils/clock.js';

/**
 * The apps' language switch: screen text (English) → the chosen language with Google Cloud Translation, using the
 * Google Maps key (Admin → Developer → Env management). That key needs the "Cloud Translation API" enabled too.
 * Translation is a paid API: answers are cached and new characters are capped per day (TRANSLATE_DAILY_CHARS).
 */
export const LANGUAGES = ['hi', 'bn', 'mr', 'te', 'ta', 'gu', 'kn', 'ml', 'pa'];
const UNAVAILABLE = 'Translation isn’t available right now';

// per server process; Google Cloud's own quota is the hard limit
let spent = { day: '', chars: 0 };

function unavailable(reason) {
  console.warn(`[translate] ${String(reason).replaceAll(env.googleMapsKey || '\0', '<key>')}`);
  return new ApiError(424, UNAVAILABLE);
}

async function google(texts, target) {
  if (!env.googleMapsKey) throw unavailable('GOOGLE_MAPS_API_KEY is not set');
  const chars = texts.reduce((n, t) => n + t.length, 0);
  if (spent.day !== today()) spent = { day: today(), chars: 0 };
  if (spent.chars + chars > env.translateDailyChars) throw unavailable('daily character limit reached (TRANSLATE_DAILY_CHARS)');
  spent.chars += chars;
  const res = await fetch('https://translation.googleapis.com/language/translate/v2', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': env.googleMapsKey },
    body: JSON.stringify({ q: texts, source: 'en', target, format: 'text' }),
    signal: AbortSignal.timeout(10000),
  }).catch((e) => { throw unavailable(e.message); });
  const data = await res.json().catch(() => ({}));
  const out = data.data?.translations;
  if (!res.ok || out?.length !== texts.length) throw unavailable(data.error?.message || res.status);
  return out.map((t) => t.translatedText);
}

const hashOf = (text) => crypto.createHash('sha256').update(text).digest('base64url');

/** Same order and length as `texts` */
export async function translateTexts(texts, target) {
  const hashes = texts.map(hashOf);
  const rows = await Translation.find({ lang: target, hash: { $in: hashes } }).lean();
  const known = new Map(rows.map((r) => [r.hash, r.text]));
  const missing = new Map(); // hash → text, each once
  texts.forEach((t, i) => { if (!known.has(hashes[i])) missing.set(hashes[i], t); });
  if (missing.size) {
    const answers = await google([...missing.values()], target);
    const fresh = [...missing.keys()].map((hash, i) => ({ lang: target, hash, text: answers[i] }));
    fresh.forEach((f) => known.set(f.hash, f.text));
    // another request may have saved the same sentence a moment ago
    await Translation.insertMany(fresh, { ordered: false }).catch(() => {});
  }
  return hashes.map((h) => known.get(h));
}
