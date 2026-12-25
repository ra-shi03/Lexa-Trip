import { api } from './api';

/**
 * Browser push (Firebase Cloud Messaging). The public web config comes from the server (Admin → Developer →
 * Env management) or else from frontend/.env (VITE_FIREBASE_*); the notification itself is drawn by public/sw.js.
 * Needs https (or localhost).
 */
// Read each variable by name: referencing `import.meta.env` as a whole would put every VITE_* value into the bundle
let CONFIG = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID,
  databaseURL: import.meta.env.VITE_FIREBASE_DATABASE_URL,
};
let VAPID = import.meta.env.VITE_FIREBASE_VAPID_KEY;

let settingsArrived;
const settingsReady = new Promise((resolve) => { settingsArrived = resolve; });
/** Called with `settings.push` once the public settings are loaded (undefined when the server has none) */
export function setPushConfig(push) {
  if (push) ({ vapidKey: VAPID, ...CONFIG } = push);
  settingsArrived();
}
const BASE = { user: '/me', vendor: '/vendor', admin: '/admin' };
export const pushKey = (role) => `lt_push_${role}`; // token registered for this audience on this browser
const offKey = (role) => `lt_push_off_${role}`; // the account chose "Turn off" here: never register it again on its own

export const pushSupported = () => Boolean(CONFIG.apiKey && CONFIG.appId && VAPID) && window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export const pushEnabled = (role) => pushSupported() && Notification.permission === 'granted' && Boolean(localStorage.getItem(pushKey(role)));

async function deviceToken() {
  // Firebase is only downloaded when push is actually used
  const [{ initializeApp, getApps }, { getMessaging, getToken }] = await Promise.all([import('firebase/app'), import('firebase/messaging')]);
  const app = getApps()[0] || initializeApp(CONFIG);
  // "?dev" tells the service worker to skip caching while developing
  await navigator.serviceWorker.register(import.meta.env.PROD ? '/sw.js' : '/sw.js?dev');
  const registration = await navigator.serviceWorker.ready;
  return getToken(getMessaging(app), { vapidKey: VAPID, serviceWorkerRegistration: registration });
}

async function register(role) {
  const token = await deviceToken();
  if (!token) throw new Error('This browser did not give a push token');
  await api.post(`${BASE[role]}/push-token`, { token, platform: 'web' });
  localStorage.setItem(pushKey(role), token);
}

/** Must be called from a click: browsers only show the permission prompt for a user action */
export async function enablePush(role) {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Notifications are blocked. Allow them in your browser’s site settings.');
  localStorage.removeItem(offKey(role));
  await register(role);
}

export async function disablePush(role) {
  const token = localStorage.getItem(pushKey(role));
  if (token) await api.del(`${BASE[role]}/push-token`, { data: { token } });
  localStorage.removeItem(pushKey(role));
  localStorage.setItem(offKey(role), '1');
}

/**
 * Keeps this browser's token saved for a signed-in account: on app start and right after sign-in.
 * Permission is per site, not per account, so a browser that already allowed notifications (say as a guest) registers
 * a vendor or admin sign-in by itself, with no second prompt. A browser that never allowed them still gets the
 * PushPrompt invitation (it needs a click). Tokens can rotate, so an already-registered browser registers again.
 */
export function syncPush(role) {
  settingsReady.then(() => {
    if (!pushSupported() || Notification.permission !== 'granted' || localStorage.getItem(offKey(role))) return undefined;
    return register(role);
  }).catch(() => {});
}
