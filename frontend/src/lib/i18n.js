/**
 * Language switch of the three phone apps. The screens are written in English; when another language is chosen the
 * text on the page is translated by the server (POST /public/translate) as it appears. Only text nodes and a few
 * labels are changed: typed values are never touched. Mark anything that must stay as it is with translate="no".
 */
import { api } from './api';

export const LANGUAGES = [
  { code: 'en', name: 'English' }, { code: 'hi', name: 'हिन्दी' }, { code: 'bn', name: 'বাংলা' }, { code: 'mr', name: 'मराठी' },
  { code: 'te', name: 'తెలుగు' }, { code: 'ta', name: 'தமிழ்' }, { code: 'gu', name: 'ગુજરાતી' }, { code: 'kn', name: 'ಕನ್ನಡ' },
  { code: 'ml', name: 'മലയാളം' }, { code: 'pa', name: 'ਪੰਜਾਬੀ' },
];
const KEY = 'lt_lang';
const ATTRS = ['placeholder', 'aria-label', 'title'];
const SKIP = '[translate="no"], .notranslate, script, style, noscript, textarea, code, pre, svg, [contenteditable="true"]';

export function currentLanguage() {
  try {
    const code = localStorage.getItem(KEY);
    return LANGUAGES.some((l) => l.code === code) ? code : 'en';
  } catch { return 'en'; }
}

/** Checks that translation works, saves the choice and reloads (which also brings English back cleanly). */
export async function setLanguage(code) {
  if (code !== 'en') await api.post('/public/translate', { target: code, texts: ['Language'] });
  localStorage.setItem(KEY, code);
  window.location.reload();
}

/** Emails, links, codes and plain numbers are left alone (and not sent anywhere) */
const worthIt = (s) => s.length <= 500 && /[A-Za-z]{2}/.test(s) && !/@|https?:\/\//.test(s) && !/^(?=.*\d)[A-Z0-9-]{5,}$/.test(s);

export function startTranslator() {
  const target = currentLanguage();
  if (target === 'en') return;
  document.documentElement.lang = target;

  const cacheKey = `lt_tr_${target}`;
  let cache;
  try { cache = new Map(JSON.parse(sessionStorage.getItem(cacheKey) || '[]')); } catch { cache = new Map(); }
  const written = new WeakMap(); // node → { slot: the value we put there }, so our own changes are not translated again
  const waiting = new Map(); // English → places waiting for it
  let timer = null;
  let busy = false;

  const read = (node, slot) => (slot === 'text' ? node.nodeValue : node.getAttribute(slot));
  const write = (node, slot, value) => {
    written.set(node, { ...written.get(node), [slot]: value });
    if (slot === 'text') node.nodeValue = value;
    else node.setAttribute(slot, value);
  };
  const put = (node, slot, raw, english) => {
    if (read(node, slot) === raw) write(node, slot, raw.replace(english, () => cache.get(english))); // else it changed meanwhile
  };

  const take = (node, slot) => {
    const raw = read(node, slot);
    if (!raw || written.get(node)?.[slot] === raw) return;
    const el = slot === 'text' ? node.parentElement : node;
    if (!el || (slot === 'text' ? el.closest(SKIP) : el.closest('[translate="no"], .notranslate'))) return;
    // an option without a value submits its text: translating it would change what is saved
    if (slot === 'text' && el.tagName === 'OPTION' && !el.hasAttribute('value')) return;
    const english = raw.trim();
    if (!worthIt(english)) return;
    if (cache.has(english)) { put(node, slot, raw, english); return; }
    if (!waiting.has(english)) waiting.set(english, []);
    waiting.get(english).push({ node, slot, raw });
    timer ??= setTimeout(send, 120);
  };

  const scan = (root) => {
    if (root.nodeType === Node.TEXT_NODE) { take(root, 'text'); return; }
    if (root.nodeType !== Node.ELEMENT_NODE) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let node = root; node; node = walker.nextNode()) {
      if (node.nodeType === Node.TEXT_NODE) take(node, 'text');
      else ATTRS.forEach((a) => node.hasAttribute(a) && take(node, a));
    }
  };

  async function send() {
    timer = null;
    if (busy || !waiting.size) return;
    busy = true;
    const texts = [];
    let chars = 0;
    for (const english of waiting.keys()) {
      if (texts.length === 100 || chars + english.length > 5000) break;
      texts.push(english);
      chars += english.length;
    }
    let pause = 0;
    try {
      const { data } = await api.post('/public/translate', { target, texts });
      texts.forEach((english, i) => {
        cache.set(english, data.translations[i]);
        waiting.get(english)?.forEach((p) => put(p.node, p.slot, p.raw, english));
        waiting.delete(english);
      });
      try { sessionStorage.setItem(cacheKey, JSON.stringify([...cache].slice(-1500))); } catch { /* full: memory only */ }
    } catch {
      pause = 60_000; // the screen stays in English; try again later
    }
    busy = false;
    if (waiting.size) timer ??= setTimeout(send, pause);
  }

  new MutationObserver((changes) => {
    for (const c of changes) {
      if (c.type === 'childList') c.addedNodes.forEach(scan);
      else if (c.type === 'characterData') take(c.target, 'text');
      else take(c.target, c.attributeName);
    }
  }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  scan(document.body);
}
