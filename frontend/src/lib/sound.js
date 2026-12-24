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

const MAX_MS = 4000; // an alarm rings for 3–4 seconds (serious-strike-533.mp3 is 7 s long)
const audio = {};
let blocked = false; // the browser refuses sound until the page has been clicked once
let waiting = null; // a ring the browser refused: it plays on the next click or key press, the first moment it is allowed
let stopTimer;

function play(type) {
  const a = (audio[type] ||= Object.assign(new Audio(RINGS[type]), { preload: 'auto' }));
  Object.values(audio).forEach((x) => x.pause()); // never two rings on top of each other
  clearTimeout(stopTimer);
  a.currentTime = 0;
  a.play().then(() => {
    blocked = false; waiting = null;
    stopTimer = setTimeout(() => a.pause(), MAX_MS);
  }).catch(() => { blocked = true; waiting = type; });
}

// After a reload nothing has been clicked yet and Chrome refuses sound. The device's own sound is switched off while the
// panel is open (public/sw.js), so a refused ring would be silent: play it at the first click instead.
if (typeof window !== 'undefined') {
  const unlock = () => { blocked = false; if (waiting) play(waiting); };
  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('keydown', unlock, { passive: true });
}

/**
 * Asks the panel's own notifications list and rings once for the newest unheard alert of a ringing kind.
 * `seen` keeps what was already there, so opening the panel never rings for old alerts (except an unread wallet-low one).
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
    if (!primed) {
      primed = true;
      // opening the panel while the wallet is still low and nobody has read the alert: ring (the team must act). Other
      // old alerts stay quiet. The alert is made at most once in 6 hours, so waiting for a "new" one would stay silent.
      if (items.some((n) => n.type === 'wallet_low' && !n.read)) play('wallet_low');
      return;
    }
    const type = ORDER.find((t) => fresh.some((n) => n.type === t && !n.read));
    if (type) play(type);
  };
}
export const ringBlocked = () => blocked;
