import { api, tokens } from './api';

/**
 * Rings for the few alerts that must not be missed, played while the vendor or admin panel is open.
 * Every other alert only uses the device's own notification sound (set in the service worker).
 * Files live in frontend/public: serious-strike-533.mp3 (FlyShop wallet low), opening-message-tone.mp3 (new booking).
 */
const RINGS = {
  wallet_low: '/serious-strike-533.mp3', // admin: tickets stop when the wallet runs out
  new_booking: '/opening-message-tone.mp3', // vendor: a new booking, or a request waiting for approval
};
const ORDER = ['wallet_low', 'new_booking']; // the more urgent one wins when several arrive together

const audio = {};
let blocked = false; // the browser refuses sound until the page has been clicked once

function play(type) {
  const a = (audio[type] ||= Object.assign(new Audio(RINGS[type]), { preload: 'auto' }));
  a.currentTime = 0;
  a.play().then(() => { blocked = false; }).catch(() => { blocked = true; });
}

// after a reload nothing has been clicked yet: the first click lets a ring that was refused play next time
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', () => { blocked = false; Object.values(audio).forEach((a) => { a.muted = false; }); }, { passive: true });
}

/**
 * Asks the panel's own notifications list and rings once for the newest unheard alert of a ringing kind.
 * `seen` keeps what was already there, so opening the panel never rings for old alerts.
 */
export function createRinger(endpoint) {
  const seen = new Set();
  let primed = false;
  return async function check() {
    if (document.visibilityState !== 'visible') return;
    const role = endpoint.startsWith('/admin') ? 'admin' : 'vendor';
    if (!tokens.get(role)) return; // signed out (here or in another tab): nothing to ask, and no error to show
    let items;
    try { items = (await api.get(endpoint, undefined, { _silentAuth: true })).data; } catch { return; }
    if (!Array.isArray(items)) return;
    const fresh = items.filter((n) => !seen.has(n._id));
    items.forEach((n) => seen.add(n._id));
    if (!primed) { primed = true; return; }
    const type = ORDER.find((t) => fresh.some((n) => n.type === t && !n.read));
    if (type) play(type);
  };
}
export const ringBlocked = () => blocked;
