/**
 * Reads a content pack typed into a Telegram channel. Forgiving on purpose:
 *   #hotel | #attraction | #itinerary | #article       the type (guessed from the fields when missing)
 *   Title: …   City: …   Description: …                 labelled lines, in any order
 *   ## Heading                                          a section heading
 *   Day 1: Old city   /  09:00 - City Palace            an itinerary
 *   Q: …  /  A: …                                       questions and answers
 * Only what is written is used. Pure functions: nothing here reads the database or the network.
 */

const TYPE_TAGS = {
  hotel: 'SeoHotel', resort: 'SeoHotel',
  attraction: 'SeoAttraction', touristattraction: 'SeoAttraction', place: 'SeoAttraction',
  itinerary: 'Itinerary', plan: 'Itinerary',
  article: 'SeoArticle', guide: 'SeoArticle', blog: 'SeoArticle',
};
const OTHER_TAGS = ['review', 'image', 'images', 'photo', 'photos', 'video', 'reel'];

const LABELS = {
  type: ['type', 'content type'],
  title: ['title', 'name', 'hotel name', 'attraction name'],
  city: ['city', 'destination'],
  description: ['description', 'overview', 'about', 'article', 'body', 'content'],
  summary: ['summary', 'short description', 'excerpt'],
  seoTitle: ['seo title', 'meta title'],
  metaDescription: ['meta description', 'meta'],
  keywords: ['keywords', 'keyword'],
  tags: ['labels', 'tags', 'label'],
  slug: ['slug', 'url'],
  stars: ['stars', 'star', 'star rating', 'rating category'],
  category: ['category', 'categories'],
  amenities: ['amenities'],
  facilities: ['facilities'],
  address: ['address', 'location'],
  price: ['price', 'price from', 'starting price'],
  checkIn: ['check in', 'check-in', 'checkin'],
  checkOut: ['check out', 'check-out', 'checkout'],
  phone: ['phone', 'contact'],
  website: ['website'],
  timings: ['timings', 'timing', 'opening hours', 'hours'],
  entryFee: ['entry fee', 'ticket', 'tickets', 'entry'],
  bestTime: ['best time', 'best time to visit'],
  howToReach: ['how to reach', 'reach'],
  kind: ['kind', 'place type'],
  hotel: ['hotel'],
  days: ['days', 'duration'],
  caption: ['caption', 'captions'],
};
const LABEL_OF = new Map(Object.entries(LABELS).flatMap(([key, names]) => names.map((n) => [n, key])));
/** Fields whose text may run over several lines */
const LONG = new Set(['description', 'summary', 'metaDescription', 'address', 'howToReach', 'amenities', 'facilities', 'keywords', 'tags', 'caption', 'bestTime', 'timings', 'entryFee']);
const LISTS = new Set(['amenities', 'facilities', 'keywords', 'tags']);

const EMOJI = /[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu;
const clean = (s) => String(s || '').replace(EMOJI, '').replace(/[*_~`]+/g, '').replace(/[ \t]+/g, ' ').trim();
const BULLET = /^\s*(?:[-•▪●‣]|\d{1,2}[.)])\s+/;
const labelLine = /^\s*(?:[-•*]\s*)?\**([A-Za-z][A-Za-z -]{1,24}?)\**\s*[:：]\s*(.*)$/;

export function parsePack(text) {
  const fields = {};
  const body = []; // { heading } | { text }
  const days = [];
  const faqs = [];
  const hashtags = [];
  let type = null;
  let open = null; // the long field being continued
  let day = null;
  let faq = null;
  let looseTitle = null;

  for (const raw of String(text || '').replace(/\r/g, '').split('\n')) {
    let line = raw.trim();
    const words = line.split(/\s+/).filter(Boolean);
    for (const w of words) {
      const tag = /^#([\p{L}\p{N}_]+)[.,]?$/u.exec(w)?.[1];
      if (!tag) continue;
      const low = tag.toLowerCase().replace(/_/g, '');
      if (TYPE_TAGS[low]) type ||= TYPE_TAGS[low];
      else if (!OTHER_TAGS.includes(low)) hashtags.push(tag.replace(/_/g, ' '));
      if (low === 'review') fields.review = true;
    }
    if (words.length && words.every((w) => /^#[\p{L}\p{N}_]+[.,]?$/u.test(w))) continue;

    if (!line) {
      if (day) continue;
      if (open && fields[open]) fields[open] += '\n';
      else body.push({ text: '' });
      faq = null;
      continue;
    }

    const dayMatch = /^\**\s*day\s*(\d{1,2})\s*\**\s*(?:[:\-–—.|]\s*(.*))?$/i.exec(clean(line));
    if (dayMatch) {
      day = { day: days.length + 1, title: clean(dayMatch[2] || ''), activities: [], meals: [], text: [] };
      days.push(day);
      open = null;
      faq = null;
      continue;
    }

    const qa = /^\s*(q|a)\s*[:.)]\s*(.+)$/i.exec(line);
    if (qa) {
      if (qa[1].toLowerCase() === 'q') { faq = { question: clean(qa[2]), answer: '' }; faqs.push(faq); open = null; day = null; continue; }
      if (faq) { faq.answer = [faq.answer, clean(qa[2])].filter(Boolean).join(' '); continue; }
    }

    const heading = /^(?:#{2,3}|h2\s*:|h3\s*:)\s*(.+)$/i.exec(line);
    if (heading) {
      body.push({ heading: clean(heading[1]) });
      open = null;
      day = null;
      faq = null;
      continue;
    }

    const labelled = labelLine.exec(line);
    const key = labelled && LABEL_OF.get(labelled[1].trim().toLowerCase().replace(/\s+/g, ' '));
    if (key) {
      const value = clean(labelled[2]);
      // a repeated label (a later reply) replaces the earlier value
      fields[key] = value;
      open = LONG.has(key) ? key : null;
      day = null;
      faq = null;
      continue;
    }

    if (faq) { faq.answer = [faq.answer, clean(line)].filter(Boolean).join(' '); continue; }
    if (day) {
      const act = /^\s*(?:[-•▪●]\s*)?(\d{1,2}[:.]\d{2}\s*(?:am|pm)?|\d{1,2}\s*(?:am|pm)|morning|afternoon|evening|night)\s*[-–—:|]\s*(.+)$/i.exec(line);
      const meals = /^\s*meals?\s*:\s*(.+)$/i.exec(line);
      if (meals) day.meals = ['Breakfast', 'Lunch', 'Dinner'].filter((m) => meals[1].toLowerCase().includes(m.toLowerCase()));
      else if (act) day.activities.push({ time: clean(act[1]), title: clean(act[2]) });
      else if (BULLET.test(line)) day.activities.push({ time: '', title: clean(line.replace(BULLET, '')) });
      else day.text.push(clean(line));
      continue;
    }

    line = clean(line);
    if (!line) continue;
    if (open) { fields[open] = fields[open] ? `${fields[open]}\n${line}` : line; continue; }
    if (!looseTitle && !fields.title && !body.length && line.length <= 120) { looseTitle = line; continue; }
    body.push({ text: line });
  }

  for (const key of LISTS) {
    if (fields[key] !== undefined) fields[key] = String(fields[key]).split(/[\n,;|]+/).map((x) => clean(x.replace(BULLET, '').replace(/^#/, ''))).filter(Boolean);
  }
  for (const key of Object.keys(fields)) if (typeof fields[key] === 'string') fields[key] = fields[key].trim();

  const title = fields.title || looseTitle || '';
  const typed = fields.type && TYPE_TAGS[fields.type.toLowerCase().replace(/[^a-z]/g, '')];
  return { type: typed || type || guessType(fields, days, body), title, fields, body, days, faqs, hashtags };
}

function guessType(fields, days, body) {
  if (days.length) return 'Itinerary';
  if (fields.stars || fields.amenities?.length || fields.facilities?.length || fields.checkIn) return 'SeoHotel';
  if (fields.timings || fields.entryFee || fields.bestTime) return 'SeoAttraction';
  if (body.some((b) => b.heading) || body.map((b) => b.text || '').join('').length > 400) return 'SeoArticle';
  return null;
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Plain lines → paragraphs and bullet lists */
export function toHtml(lines) {
  const out = [];
  let list = null;
  for (const raw of lines) {
    const line = String(raw || '').trim();
    if (line && BULLET.test(line)) {
      if (!list) { list = []; out.push(list); }
      list.push(`<li>${esc(line.replace(BULLET, ''))}</li>`);
      continue;
    }
    list = null;
    if (line) out.push(`<p>${esc(line)}</p>`);
  }
  return out.map((x) => (Array.isArray(x) ? `<ul>${x.join('')}</ul>` : x)).join('');
}

/** The body as the CMS stores it: an introduction and headed sections */
export function toSections(body) {
  const intro = [];
  const sections = [];
  for (const part of body) {
    if (part.heading) sections.push({ heading: part.heading, level: 'h2', lines: [] });
    else (sections.at(-1)?.lines || intro).push(part.text);
  }
  return { intro: toHtml(intro), sections: sections.map(({ lines, ...s }) => ({ ...s, body: toHtml(lines) })) };
}

/** Cut at a word, for descriptions */
export function clip(text, max) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  return `${cut.slice(0, cut.lastIndexOf(' ') > max * 0.6 ? cut.lastIndexOf(' ') : cut.length).replace(/[,;:.\s]+$/, '')}…`;
}
