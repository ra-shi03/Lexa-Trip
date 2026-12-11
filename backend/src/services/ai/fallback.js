import { addDays, isoDay, toDay } from '../../utils/helpers.js';

import { today as platformToday } from '../../utils/clock.js';
/**
 * Rule-based natural-language parser used when no AI key is configured
 * (and as a safety net if the AI call fails). Handles common Indian travel phrasing.
 */
const CATEGORY_WORDS = {
  villas: ['villa', 'villas', 'private pool'],
  resorts: ['resort', 'resorts'],
  hostels: ['hostel', 'hostels', 'backpacker', 'dorm'],
  'guest-houses': ['guest house', 'guesthouse'],
  homestays: ['homestay', 'home stay'],
  'serviced-apartments': ['apartment', 'serviced'],
  hotels: ['hotel', 'hotels'],
};
const AMENITY_WORDS = {
  'swimming-pool': ['pool', 'swimming'],
  spa: ['spa', 'massage', 'ayurveda'],
  'free-wifi': ['wifi', 'wi-fi', 'internet'],
  breakfast: ['breakfast'],
  parking: ['parking'],
  gym: ['gym', 'fitness'],
  'pet-friendly': ['pet', 'dog'],
  restaurant: ['restaurant'],
  'airport-shuttle': ['airport'],
};
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function parseDates(t) {
  const today = platformToday();
  let checkIn;
  let nights;
  const m = t.match(/(\d{1,2})(?:st|nd|rd|th)?\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*(?:\s*(?:to|-|till|until)\s*(\d{1,2})(?:st|nd|rd|th)?\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)?)?/);
  if (m) {
    const mon = MONTHS.indexOf(m[2]);
    let y = today.getUTCFullYear();
    let d = new Date(Date.UTC(y, mon, +m[1]));
    if (d < today) d = new Date(Date.UTC(++y, mon, +m[1]));
    checkIn = d;
    if (m[3]) {
      const mon2 = m[4] ? MONTHS.indexOf(m[4]) : mon;
      let out = new Date(Date.UTC(y, mon2, +m[3]));
      if (out <= d) out = new Date(Date.UTC(y + 1, mon2, +m[3]));
      nights = Math.round((out - d) / 86400000);
    }
  } else if (/tomorrow/.test(t)) checkIn = addDays(today, 1);
  else if (/today|tonight/.test(t)) checkIn = today;
  else if (/this weekend|weekend/.test(t)) {
    const day = today.getUTCDay();
    const add = day === 6 || day === 0 ? 0 : (6 - day + 7) % 7; // Sat/Sun → tonight
    checkIn = addDays(today, add);
    nights = nights || (day === 0 ? 1 : 2);
  } else if (/next week/.test(t)) checkIn = addDays(today, 7);

  const n = t.match(/(\d+)\s*(?:nights?|n\b)/) || t.match(/(\d+)\s*days?/);
  if (n) nights = Math.max(1, +n[1] - (/days?/.test(n[0]) ? 1 : 0));
  return checkIn ? { checkIn: isoDay(checkIn), checkOut: isoDay(addDays(checkIn, nights || 1)) } : {};
}

export function parseQueryFallback(text, cities = []) {
  const t = ` ${String(text).toLowerCase()} `;
  const out = { intent: 'hotel' };
  if (/\b(bus|buses|volvo|sleeper)\b/.test(t)) out.intent = 'bus';
  if (/\b(flight|flights|fly|airline|plane)\b/.test(t)) out.intent = 'flight';

  const found = cities
    .map((c) => ({ c, idx: Math.min(...[c.name, ...(c.aliases || [])].map((n) => { const i = t.indexOf(n.toLowerCase()); return i < 0 ? Infinity : i; })) }))
    .filter((x) => x.idx !== Infinity)
    .sort((a, b) => a.idx - b.idx);
  if (out.intent === 'hotel') out.city = found[found.length - 1]?.c.name || found[0]?.c.name;
  else {
    const fm = t.match(/from\s+([a-z ]+?)\s+to\s+([a-z ]+?)(?:\s|$|,|on|this|next|tomorrow)/);
    out.from = fm?.[1]?.trim() || found[0]?.c.name;
    out.to = fm?.[2]?.trim() || found[1]?.c.name;
  }

  Object.assign(out, parseDates(t));
  if (out.intent !== 'hotel' && out.checkIn) out.date = out.checkIn;

  const adults = t.match(/(\d+)\s*(?:adults?|people|persons?|pax|guests?)/);
  if (adults) out.adults = +adults[1];
  else if (/couple|honeymoon|wife|husband|partner/.test(t)) out.adults = 2;
  else if (/solo|alone|myself/.test(t)) out.adults = 1;
  const fam = t.match(/family of (\d+)/);
  if (fam) { out.adults = Math.min(+fam[1], 2); out.children = Math.max(0, +fam[1] - 2); }
  const kids = t.match(/(\d+)\s*(?:kids?|children|child)/);
  if (kids) out.children = +kids[1];
  const rooms = t.match(/(\d+)\s*rooms?/);
  if (rooms) out.rooms = +rooms[1];

  const budget = t.match(/(?:under|below|less than|within|budget(?: of)?|max|upto|up to)\s*(?:rs\.?|₹|inr)?\s*(\d+(?:\.\d+)?)\s*(k)?/);
  if (budget) out.maxPrice = Math.round(+budget[1] * (budget[2] ? 1000 : 1));
  if (/cheap|budget|affordable|low cost/.test(t) && !out.maxPrice) out.sort = 'price_asc';
  if (/luxury|premium|5[ -]?star|five star/.test(t)) { out.stars = '5'; out.sort = 'rating'; }

  for (const [slug, words] of Object.entries(CATEGORY_WORDS)) if (words.some((w) => t.includes(w))) { out.category = slug; break; }
  if (out.category === 'hotels') delete out.category;
  out.amenities = Object.entries(AMENITY_WORDS).filter(([, w]) => w.some((x) => t.includes(x))).map(([s]) => s);
  if (!out.amenities.length) delete out.amenities;
  return out;
}

export function planTripFallback({ destination, days = 3, interests = [] }) {
  const ideas = [
    ['Arrival & local orientation', 'Check in, relax, and take an evening walk through the old town. Try a local dinner.'],
    ['Heritage & culture', 'Visit the main palace/fort and museum in the morning; explore local markets in the afternoon.'],
    ['Nature & viewpoints', 'Head out early to a lake, beach or viewpoint; enjoy a sunset cruise or hike.'],
    ['Food & experiences', 'Join a cooking class or food walk; book a spa session in the evening.'],
    ['Day trip', 'Take a guided day trip to a nearby attraction; return for a relaxed dinner.'],
    ['Leisure & departure', 'Slow breakfast, last-minute shopping and check-out.'],
  ];
  return {
    title: `${days}-day ${destination} trip`,
    summary: `A balanced ${days}-day plan for ${destination}${interests.length ? ` focused on ${interests.join(', ')}` : ''}. Connect an AI key in Admin → Integrations for a fully personalised plan.`,
    days: Array.from({ length: Math.min(days, 10) }, (_, i) => {
      const [title, description] = i === days - 1 && days > 1 ? ideas[5] : ideas[i % 5];
      return { day: i + 1, title, description, activities: [] };
    }),
    tips: ['Book stays early for weekends and festivals', 'Carry a valid photo ID for hotel check-in', 'Keep some cash for local markets'],
  };
}

/** Cuts at a word boundary so a suggestion never ends in half a word */
const fit = (text, max) => (text.length <= max ? text : text.slice(0, max + 1).replace(/\s+\S*$/, '').replace(/[\s,:;.&—-]+$/, ''));

/** Wording per kind of page. These are editorial pages: no prices, offers, booking promises or facts we don't have. */
const SEO_RULES = {
  hotel: {
    suffix: 'Overview & Guide',
    description: (n, at) => `${n}${at}: overview, facilities, photos and helpful information for planning your visit.`,
    secondary: (c) => [`hotels in ${c}`, `where to stay in ${c}`, `${c} hotels`],
    longTail: (n) => [`${n} photos`, `${n} facilities`, `${n} location`],
    outline: ['Overview', 'Rooms', 'Dining', 'Facilities & amenities', 'Nearby attractions', 'How to reach'],
  },
  attraction: {
    suffix: 'Visitor Guide',
    description: (n, at) => `Plan your visit to ${n}${at}: what to see and useful visitor information.`,
    secondary: (c) => [`places to visit in ${c}`, `${c} sightseeing`, `${c} tourist attractions`],
    longTail: (n) => [`${n} timings`, `${n} entry fee`, `how to reach ${n}`],
    outline: ['About', 'What to see', 'Timings and entry', 'How to reach', 'Best time to visit'],
  },
  itinerary: {
    suffix: 'Travel Plan',
    description: (n, at, c) => `${n}: a day-wise plan with places to see and helpful tips for your trip${c ? ` to ${c}` : ''}.`,
    secondary: (c) => [`${c} itinerary`, `${c} trip plan`, `places to visit in ${c}`],
    longTail: (n, c) => [`${c} day wise plan`, `things to do in ${c}`],
    outline: ['Trip overview', 'Day-wise plan', 'Where to eat', 'Getting around', 'Travel tips'],
  },
  article: {
    suffix: 'Travel Guide',
    description: (n, at, c) => `${n}. Read this travel guide before you plan your trip${c ? ` to ${c}` : ''}.`,
    secondary: (c) => [`${c} travel guide`, `places to visit in ${c}`, `${c} travel tips`],
    longTail: (n, c) => [`things to do in ${c}`, `how to plan a ${c} trip`],
    outline: ['Introduction', 'What to know', 'Places to see', 'Travel tips'],
  },
  category: {
    suffix: 'Where to Stay',
    description: (n, at) => `${n}${at}: details and photos to help you choose where to stay.`,
    secondary: (c) => [`hotels in ${c}`, `where to stay in ${c}`],
    longTail: (n, c) => [`${n} in ${c} with photos`, `places to stay in ${c}`],
    outline: ['Overview', 'Places to stay', 'Areas to consider', 'How to choose'],
  },
  guide: {
    suffix: 'Travel Guide',
    description: (n) => `A travel guide to ${n}: places to see, where to stay and tips for planning your trip.`,
    secondary: (c) => [`places to visit in ${c}`, `where to stay in ${c}`, `${c} travel tips`],
    longTail: (n, c) => [`things to do in ${c}`, `how to plan a ${c} trip`],
    outline: ['Overview', 'Places to see', 'Where to stay', 'Best time to visit', 'How to reach'],
  },
};

export function seoMetaFallback({ name, city, state, entityType = 'hotel', keyword }) {
  const kind = ['category', 'attraction', 'itinerary', 'article', 'guide'].find((k) => entityType.includes(k.slice(0, 7))) || 'hotel';
  const rule = SEO_RULES[kind];
  const subject = (name || city || state || '').trim();
  const has = (word) => !word || subject.toLowerCase().includes(word.toLowerCase());
  // Don't repeat the city when the name already says it
  const place = has(city) ? subject : `${subject}${kind === 'category' ? ' in' : ','} ${city}`;
  const at = has(city) ? '' : ` in ${[city, state !== city && state].filter(Boolean).join(', ')}`;
  const near = (city || state || '').trim();
  const full = has(rule.suffix) ? place : `${place} — ${rule.suffix}`;
  return {
    title: full.length <= 60 ? full : fit(place, 60),
    metaDescription: fit(rule.description(subject, at, near), 158),
    primaryKeyword: (keyword || subject).toLowerCase(),
    secondaryKeywords: near ? rule.secondary(near).map((s) => s.toLowerCase()) : [],
    longTailKeywords: near ? rule.longTail(subject, near).map((s) => s.toLowerCase()) : [],
    h1: kind === 'guide' ? full.replace(' — ', ' ') : place,
    outline: rule.outline,
    faqs: [], // an answer would be an invented fact
  };
}
