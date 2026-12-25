/**
 * The same React project serves two experiences:
 *  - website + vendor/admin panels (default)
 *  - customer APP (phone-first shell: onboarding, bottom tabs)
 * App mode is on when: built/served with VITE_APP_MODE=true (`npm run dev:app`), the page runs as an installed
 * PWA (standalone), or the user opened /app (remembered for deep links like /home). Opening / always gives the website. Panels (/admin, /vendor) are never in app mode.
 * The vendor panel has its own phone app (src/vendor-app), chosen by isVendorAppMode() below.
 */
const APP_ONLY = ['/onboarding', '/legal']; // routes that exist only in app/AppRouter.jsx

export function isAppMode() {
  try {
    const p = window.location.pathname;
    if (p.startsWith('/admin') || p.startsWith('/vendor')) return false;
    const forced = import.meta.env.VITE_APP_MODE === 'true'
      || window.matchMedia('(display-mode: standalone)').matches
      || window.navigator.standalone === true; // dedicated app build / installed PWA
    if (forced) return true;
    // Address decides the experience: "/" = website, "/app" = customer app. Other paths keep the last choice.
    // /app and the app-only screens (onboarding, in-app Terms/Privacy) always open the app — the website has no such pages
    if (p === '/app' || p === '/app/' || APP_ONLY.some((x) => p === x || p.startsWith(`${x}/`))) { localStorage.setItem('lt_mode', 'app'); return true; }
    if (p === '/' || p === '/web') { localStorage.removeItem('lt_mode'); return false; }
    return localStorage.getItem('lt_mode') === 'app';
  } catch { return false; }
}

export function switchMode(mode) {
  try { localStorage.setItem('lt_mode', mode); } catch { /* storage unavailable */ }
  window.location.replace('/');
}

/**
 * Partner (vendor) app: the vendor panel as a phone-first app (src/vendor-app) on the same /vendor/* addresses.
 * On when: built/served with VITE_APP_MODE=vendor (`npm run dev:vendor`, every path), the installed partner app
 * (standalone), /vendor/app was opened (remembered), or — with no choice made — a phone-sized screen.
 * /vendor/web switches back to the desktop panel (remembered). /admin is never the vendor app.
 */
const VENDOR_KEY = 'lt_vendor_mode';
export function isVendorAppMode() {
  try {
    if (import.meta.env.VITE_APP_MODE === 'vendor') return true;
    const p = window.location.pathname.replace(/\/+$/, '');
    if (p !== '/vendor' && !p.startsWith('/vendor/')) return false;
    if (p === '/vendor/app') { localStorage.setItem(VENDOR_KEY, 'app'); return true; }
    if (p === '/vendor/web') { localStorage.setItem(VENDOR_KEY, 'web'); return false; }
    if (window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true) return true;
    const chosen = localStorage.getItem(VENDOR_KEY);
    if (chosen) return chosen === 'app';
    return window.matchMedia('(max-width: 767px), (pointer: coarse) and (max-height: 500px)').matches; // phones, upright or sideways
  } catch { return false; }
}

/** Full page load: the two vendor experiences are separate bundles */
export const switchVendorMode = (mode) => window.location.assign(mode === 'app' ? '/vendor/app' : '/vendor/web');
