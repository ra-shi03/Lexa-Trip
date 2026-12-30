import crypto from 'node:crypto';
import EnvSetting from '../models/EnvSetting.js';
import { env, applyEnv } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';

/**
 * Admin → Developer → Env management. Only the keys listed here can be changed from the panel; they are stored
 * encrypted and win over .env. Everything the server needs before it can read the database (MONGO_URI, JWT_SECRET,
 * PORT …), the backend address (PUBLIC_API_URL) and CORS origins stay in .env only.
 */

// ── checks: return the value to store, or throw a message for that field ──
const bad = (m) => { throw new Error(m); };
const line = (v) => (/[\r\n]/.test(v) ? bad('Must be a single line') : v);
const match = (re, message) => (v) => (re.test(line(v)) ? v : bad(message));
const whole = (min, max) => (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? String(n) : bad(`Enter a whole number from ${min} to ${max}`);
};
const webAddress = (v) => (/^https?:\/\/[^\s/]+(\/\S*)?$/.test(v) ? v.replace(/\/$/, '') : bad('Enter a full address, e.g. https://example.com'));
const keyFile = (v) => {
  let k;
  try { k = JSON.parse(v); } catch { bad('Paste the whole JSON key file'); }
  return k?.client_email && k?.private_key ? JSON.stringify(k) : bad('This is not a service account key (client_email and private_key are missing)');
};
const accessLife = (v) => {
  const m = /^(\d+)([mhd])$/.exec(v);
  const minutes = m ? Number(m[1]) * { m: 1, h: 60, d: 1440 }[m[2]] : 0;
  return minutes >= 5 && minutes <= 1440 ? v : bad('From 5m to 1d, e.g. 15m');
};

const text = (key, label, extra = {}) => ({ key, label, check: line, ...extra });
const secret = (key, label, extra = {}) => text(key, label, { secret: true, ...extra });
const number = (key, label, min, max, extra = {}) => text(key, label, { type: 'number', check: whole(min, max), ...extra });
const select = (key, label, options, extra = {}) => text(key, label, {
  type: 'select', options, check: (v) => (options.some((o) => o.value === v) ? v : bad('Choose one of the options')), ...extra,
});

/** What guests get from a travel API right now, for the badge on its card */
function apiStatus(provider, url, what) {
  if (!provider || provider === 'none') return { label: 'Off', tone: 'neutral' };
  if (provider === 'mock') return { label: `Sandbox: made-up ${what}`, tone: 'neutral' };
  return /\buat\./.test(url || '') ? { label: 'FlyShop test server', tone: 'warning' } : { label: 'FlyShop live', tone: 'success' };
}

export const ENV_GROUPS = [
  { title: 'Website', fields: [
    text('SITE_URL', 'Website address', { check: webAddress, hint: 'Used in links, emails and the sitemap', current: () => env.siteUrl }),
  ] },
  { title: 'Payment (Razorpay)', fields: [
    select('PAYMENT_PROVIDER', 'Payment provider', [{ value: 'mock', label: 'Automatic' }, { value: 'razorpay', label: 'Razorpay' }, { value: 'phonepe', label: 'PhonePe' }, { value: 'easebuzz', label: 'Easebuzz' }], { hint: 'Automatic is right for almost everyone. Which gateways guests see is set in Payment gateways' }),
    secret('RAZORPAY_KEY_ID', 'Key ID'),
    secret('RAZORPAY_KEY_SECRET', 'Key secret'),
    secret('RAZORPAY_WEBHOOK_SECRET', 'Webhook secret'),
  ] },
  { title: 'Payment (PhonePe)', fields: [
    secret('PHONEPE_CLIENT_ID', 'Client ID'),
    secret('PHONEPE_CLIENT_SECRET', 'Client secret'),
    text('PHONEPE_CLIENT_VERSION', 'Client version', { check: match(/^\d{1,4}$/, 'Digits only, usually 1'), current: () => env.payment.phonepeClientVersion }),
    select('PHONEPE_ENV', 'Environment', [{ value: 'sandbox', label: 'Sandbox (testing)' }, { value: 'live', label: 'Live (real money)' }], { current: () => env.payment.phonepeEnv }),
    secret('PHONEPE_WEBHOOK_USERNAME', 'Webhook username', { check: match(/^[\w.-]{4,40}$/, '4 to 40 letters, numbers, . _ -'), hint: 'The same username you set for the webhook on the PhonePe dashboard' }),
    secret('PHONEPE_WEBHOOK_PASSWORD', 'Webhook password', { check: match(/^[\w.-]{8,40}$/, '8 to 40 letters, numbers, . _ -') }),
  ] },
  { title: 'Payment (Easebuzz)', fields: [
    secret('EASEBUZZ_KEY', 'Merchant key', { check: match(/^[A-Za-z0-9]{6,40}$/, 'Letters and numbers only, as shown on the Easebuzz dashboard') }),
    secret('EASEBUZZ_SALT', 'Salt', { check: match(/^[A-Za-z0-9]{6,80}$/, 'Letters and numbers only, as shown on the Easebuzz dashboard') }),
    select('EASEBUZZ_ENV', 'Environment', [{ value: 'test', label: 'Test (testing, no real money)' }, { value: 'live', label: 'Live (real money)' }], { current: () => env.payment.easebuzzEnv, hint: 'Test keys and live keys are different: use the pair that matches' }),
  ] },
  { title: 'Email (SMTP)', fields: [
    text('SMTP_HOST', 'Host'),
    number('SMTP_PORT', 'Port', 1, 65535),
    text('SMTP_USER', 'User'),
    secret('SMTP_PASS', 'Password'),
    text('MAIL_FROM', 'From', { hint: 'Name <address@example.com>' }),
    text('MAIL_REPLY_TO', 'Reply to'),
  ] },
  { title: 'WhatsApp (Bhash)', fields: [
    secret('BHASH_API_KEY', 'API key'),
    text('BHASH_BUSINESS_CODE', 'Business code'),
    secret('BHASH_WEBHOOK_SECRET', 'Webhook secret', { check: match(/^[\w-]{16,100}$/, 'At least 16 letters or numbers') }),
    number('NOTIFY_RETENTION_DAYS', 'Keep message records (days)', 7, 3650, { current: () => env.messaging.retentionDays }),
  ] },
  { title: 'Login OTP', fields: [
    select('USE_DEFAULT_OTP', 'Login OTP delivery', [{ value: 'true', label: 'Default OTP for everyone (no SMS)' }, { value: 'false', label: 'Send by SMS (SMS India Hub)' }], { hint: 'Save the SMS details below before choosing SMS', current: () => String(env.otpProvider === 'console') }),
    secret('SMS_INDIA_HUB_API_KEY', 'SMS India Hub API key'),
    text('SMS_INDIA_HUB_SENDER_ID', 'Sender ID', { check: match(/^[A-Za-z0-9]{6}$/, 'The 6-character approved sender ID') }),
    text('SMS_INDIA_HUB_DLT_TEMPLATE_ID', 'DLT template ID', { check: match(/^\d{10,25}$/, 'Digits only') }),
    text('SMS_INDIA_HUB_PE_ID', 'DLT entity (PE) ID', { check: match(/^\d{10,25}$/, 'Digits only'), hint: 'Optional' }),
    text('SMS_INDIA_HUB_OTP_MESSAGE', 'OTP message', { check: match(/##var##|\{#var#\}/, 'Paste the approved text, with ##var## where the code goes'), hint: 'Exactly as approved on DLT. The last ##var## is the code; any before it is the app name' }),
    secret('DEV_OTP', 'Default OTP', { check: match(/^\d{6}$/, 'Enter 6 digits'), hint: 'Used only while no SMS is sent' }),
  ] },
  { title: 'Google sign-in', note: 'Google Cloud Console → APIs & Services → Credentials → OAuth client ID (Web application). Add your website address under Authorised JavaScript origins. Show or hide the button on Admin → Login page.', fields: [
    text('GOOGLE_CLIENT_ID', 'OAuth client ID', { check: match(/^[\w-]+(-[\w]+)*\.apps\.googleusercontent\.com$/, 'Paste the client ID, it ends with .apps.googleusercontent.com') }),
  ] },
  { title: 'Google Maps', note: 'Used for city and PIN code suggestions, “Use current location” and the apps’ language switch (also enable the Cloud Translation API). In Google Cloud Console turn on billing, the Places API (New) and the Geocoding API. The key is used by the server only, so restrict it by the server IP, not by website.', fields: [
    secret('GOOGLE_MAPS_API_KEY', 'Google Maps API key', { check: match(/^[A-Za-z0-9_-]{30,80}$/, 'Paste the key as shown in Google Cloud Console') }),
  ] },
  { title: 'Telegram publishing', fields: [
    secret('TELEGRAM_BOT_TOKEN', 'Bot token', { check: match(/^\d{6,12}:[\w-]{30,}$/, 'Paste the token exactly as @BotFather gave it'), hint: 'Create the bot with @BotFather. Channels are chosen under SEO CMS → Telegram publishing' }),
  ] },
  { title: 'Push notifications (Firebase)', fields: [
    secret('FIREBASE_SERVICE_ACCOUNT', 'Service account key (JSON)', { type: 'textarea', check: keyFile }),
    text('FIREBASE_WEB_API_KEY', 'Web API key'),
    text('FIREBASE_WEB_PROJECT_ID', 'Project ID'),
    text('FIREBASE_WEB_SENDER_ID', 'Messaging sender ID'),
    text('FIREBASE_WEB_APP_ID', 'App ID'),
    text('FIREBASE_WEB_VAPID_KEY', 'Web push (VAPID) key'),
    text('FIREBASE_WEB_AUTH_DOMAIN', 'Auth domain', { hint: 'e.g. your-project.firebaseapp.com' }),
    text('FIREBASE_WEB_STORAGE_BUCKET', 'Storage bucket', { hint: 'e.g. your-project.firebasestorage.app' }),
    text('FIREBASE_WEB_MEASUREMENT_ID', 'Measurement ID', { hint: 'Optional, starts with G-' }),
    text('FIREBASE_WEB_DATABASE_URL', 'Database URL', { hint: 'Optional', check: match(/^https:\/\/\S+$/, 'Enter a full https:// address') }),
  ] },
  { title: 'Image uploads (Cloudinary)', fields: [
    text('CLOUDINARY_CLOUD_NAME', 'Cloud name'),
    secret('CLOUDINARY_API_KEY', 'API key'),
    secret('CLOUDINARY_API_SECRET', 'API secret'),
  ] },
  { title: 'Lexa AI keys', fields: [
    secret('GEMINI_API_KEY', 'Google Gemini API key'),
    secret('OPENAI_API_KEY', 'OpenAI API key'),
    secret('ANTHROPIC_API_KEY', 'Anthropic (Claude) API key'),
  ] }, // which company and model is used: Admin → Developer → AI model
  { title: 'FlyShop login and wallet', note: 'One login and wallet for hotels, and for buses and flights unless they have their own login below. Give FlyShop the server IP so it can be whitelisted (at most 3 addresses).', fields: [
    text('FLYSHOP_USER_ID', 'FlyShop user id'),
    secret('FLYSHOP_PASSWORD', 'FlyShop password'),
    text('FLYSHOP_IP_ADDRESS', 'FlyShop IP address', { hint: 'The server IP registered with FlyShop' }),
    text('FLYSHOP_TRADE_URL', 'FlyShop trade API address', { hint: 'Wallet. Empty = test server', check: match(/^https?:\/\/\S+$/, 'Enter a web address') }),
  ] },
  { title: 'Hotel API', status: () => apiStatus(env.hotelProvider, env.flyshop.hotelUrl, 'hotels'), fields: [
    select('HOTEL_PROVIDER', 'Hotel API', [{ value: 'none', label: 'None (vendor hotels only)' }, { value: 'flyshop', label: 'FlyShop' }, { value: 'mock', label: 'Sandbox (made-up hotels, testing only)' }]),
    text('FLYSHOP_HOTEL_URL', 'FlyShop hotel API address', { hint: 'Empty = test server', check: match(/^https?:\/\/\S+$/, 'Enter a web address') }),
    number('FLYSHOP_MAX_HOTELS', 'Hotels per destination', 1, 100, { current: () => env.flyshop.maxHotels }),
  ] },
  { title: 'Bus API', status: () => apiStatus(env.busProvider, env.flyshop.busUrl, 'buses'), fields: [
    select('BUS_PROVIDER', 'Bus API', [{ value: 'mock', label: 'Sandbox (made-up buses, testing only)' }, { value: 'flyshop', label: 'FlyShop' }]),
    text('FLYSHOP_BUS_URL', 'FlyShop bus API address', { hint: 'Empty = test server', check: match(/^https?:\/\/\S+$/, 'Enter a web address') }),
    text('FLYSHOP_BUS_USER_ID', 'FlyShop bus user id', { heading: 'Own login for buses (optional)', hint: 'Leave all three empty to use the shared FlyShop login' }),
    secret('FLYSHOP_BUS_PASSWORD', 'FlyShop bus password', { hint: 'Used only together with the bus user id' }),
    text('FLYSHOP_BUS_TRADE_URL', 'FlyShop bus wallet (trade) address', { hint: 'Empty = the shared wallet address', check: match(/^https?:\/\/\S+$/, 'Enter a web address') }),
  ] },
  { title: 'Flight API', status: () => apiStatus(env.flightProvider, env.flyshop.airUrl, 'flights'), fields: [
    select('FLIGHT_PROVIDER', 'Flight API', [{ value: 'mock', label: 'Sandbox (made-up flights, testing only)' }, { value: 'flyshop', label: 'FlyShop' }]),
    text('FLYSHOP_FLIGHT_URL', 'FlyShop flight API address', { hint: 'Empty = test server', check: match(/^https?:\/\/\S+$/, 'Enter a web address') }),
    text('FLYSHOP_FLIGHT_USER_ID', 'FlyShop flight user id', { heading: 'Own login for flights (optional)', hint: 'Leave all three empty to use the shared FlyShop login' }),
    secret('FLYSHOP_FLIGHT_PASSWORD', 'FlyShop flight password', { hint: 'Used only together with the flight user id' }),
    text('FLYSHOP_FLIGHT_TRADE_URL', 'FlyShop flight wallet (trade) address', { hint: 'Empty = the shared wallet address', check: match(/^https?:\/\/\S+$/, 'Enter a web address') }),
  ] },
  { title: 'Channel manager', fields: [
    secret('CHANNEL_WEBHOOK_SECRET', 'Channel manager webhook secret', { check: match(/^\S{16,200}$/, 'At least 16 characters, no spaces') }),
  ] },
  { title: 'Google Search Console', fields: [
    text('GSC_SITE_URL', 'Property', { hint: 'e.g. sc-domain:example.com' }),
    secret('GSC_SERVICE_ACCOUNT', 'Service account key (JSON)', { type: 'textarea', check: keyFile }),
  ] },
  { title: 'Login sessions', fields: [
    text('JWT_ACCESS_EXPIRES_IN', 'Access token life', { check: accessLife, current: () => env.auth.accessTtl }),
    number('REFRESH_TTL_DAYS_USER', 'Stay signed in: guests (days)', 1, 365, { current: () => env.auth.refreshDays.user }),
    number('REFRESH_TTL_DAYS_VENDOR', 'Stay signed in: vendors (days)', 1, 365, { current: () => env.auth.refreshDays.vendor }),
    number('REFRESH_TTL_DAYS_ADMIN', 'Stay signed in: admins (days)', 1, 30, { current: () => env.auth.refreshDays.admin }),
  ] },
  // lower limits are kept high enough that the admin can't lock themselves out
  { title: 'Rate limiting', fields: [
    select('RATE_LIMIT_ENABLED', 'Rate limiting', [{ value: 'true', label: 'On' }, { value: 'false', label: 'Off' }], { current: () => String(env.rateLimit.enabled) }),
    number('RATE_LIMIT_WINDOW_SEC', 'Window length (seconds)', 10, 3600, { hint: 'Applies after the server restarts', current: () => env.rateLimit.windowSec }),
    number('RATE_LIMIT_GLOBAL', 'All requests per window', 100, 100000, { current: () => env.rateLimit.global }),
    number('RATE_LIMIT_WRITE', 'Changes per window', 30, 100000, { current: () => env.rateLimit.write }),
    number('RATE_LIMIT_LOGIN_MAX', 'Failed logins allowed', 3, 1000, { current: () => env.rateLimit.loginMax }),
    number('RATE_LIMIT_LOGIN_WINDOW_MIN', 'Failed-login window (minutes)', 1, 1440, { hint: 'Applies after the server restarts', current: () => env.rateLimit.loginWindowMin }),
    number('RATE_LIMIT_OTP_MAX', 'OTP requests per phone', 3, 1000, { current: () => env.rateLimit.otpMax }),
    number('RATE_LIMIT_OTP_WINDOW_MIN', 'OTP window (minutes)', 1, 1440, { hint: 'Applies after the server restarts', current: () => env.rateLimit.otpWindowMin }),
    number('RATE_LIMIT_OTP_IP_MAX', 'OTP requests per hour per network', 5, 10000, { current: () => env.rateLimit.otpIpMax }),
    number('RATE_LIMIT_UPLOAD_MAX', 'Uploads per 10 minutes', 10, 10000, { current: () => env.rateLimit.uploadMax }),
    number('RATE_LIMIT_AI_MAX', 'AI questions per window', 5, 10000, { current: () => env.rateLimit.aiMax }),
  ] },
];

const FIELDS = new Map(ENV_GROUPS.flatMap((g) => g.fields).map((f) => [f.key, f]));

// ── encryption: the key is ENV_ENCRYPTION_KEY from .env (never stored in the database) ──
// Values saved before that key existed were encrypted with a key made from JWT_SECRET; they are still read, and
// rewritten with the new key the next time they are saved.
const derive = (secret) => Buffer.from(crypto.hkdfSync('sha256', secret, 'lexatrip', 'env-settings', 32));
const cipherKeys = () => [env.encryptionKey, env.jwtSecret].filter(Boolean).map(derive);
function encrypt(plain) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', cipherKeys()[0], iv);
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), body].map((b) => b.toString('base64')).join('.');
}
/** null when it can't be read with any key: the .env value is used then */
function decrypt(stored) {
  const [iv, tag, body] = String(stored).split('.').map((x) => Buffer.from(x, 'base64'));
  for (const key of cipherKeys()) {
    try {
      const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
      d.setAuthTag(tag);
      return Buffer.concat([d.update(body), d.final()]).toString('utf8');
    } catch { /* try the next key */ }
  }
  return null;
}

let applied = '{}';
const hooks = [];
/** Runs after the values in use have changed */
export const onSettingsApplied = (fn) => hooks.push(fn);

/** Reads the saved values and puts them into use. Safe to call often: nothing happens when nothing changed. */
let warnedNoKey = false;
const warnedUnreadable = new Set();
/** Said once per process (the values are re-read every 30 seconds), so the log is not flooded */
function warnAboutKeys(unreadable) {
  const say = process.env.NODE_ENV === 'production' ? console.error : console.warn;
  if (!env.encryptionKey && !warnedNoKey) {
    warnedNoKey = true;
    say('[env] ENV_ENCRYPTION_KEY is not set in .env: values saved in Env management use the older JWT_SECRET key. Set the same ENV_ENCRYPTION_KEY on every server that shares this database.');
  }
  const fresh = unreadable.filter((k) => !warnedUnreadable.has(k));
  if (fresh.length) {
    fresh.forEach((k) => warnedUnreadable.add(k));
    say(`[env] ${fresh.length} saved value(s) cannot be read and are ignored (${fresh.join(', ')}). The key they were saved with differs from this server's ENV_ENCRYPTION_KEY / JWT_SECRET. Use the same key, or enter them again in Admin → Env management.`);
  }
}

export async function loadEnvSettings() {
  const overrides = {};
  const unreadable = [];
  for (const row of await EnvSetting.find().lean()) {
    if (!FIELDS.has(row.key)) continue;
    const value = decrypt(row.value);
    if (value !== null) overrides[row.key] = value;
    else unreadable.push(row.key);
  }
  warnAboutKeys(unreadable);
  const signature = JSON.stringify(Object.entries(overrides).sort());
  if (signature === applied || (applied === '{}' && signature === '[]')) return false;
  applied = signature;
  applyEnv(overrides);
  return true;
}

/** Other processes of the same server pick up a change within half a minute */
export function watchEnvSettings() {
  setInterval(() => loadEnvSettings().catch((e) => console.error('[env] reload', e.message)), 30_000).unref();
}

async function apply() {
  if (await loadEnvSettings()) for (const fn of hooks) await fn();
}

/** For the panel. Secret values are never returned, only whether one is set and where it comes from. */
export async function describeEnvSettings() {
  const rows = new Map((await EnvSetting.find().lean()).map((r) => [r.key, r]));
  return ENV_GROUPS.map((g) => ({
    title: g.title,
    note: g.note,
    status: g.status?.(),
    fields: g.fields.map(({ check, current, ...f }) => {
      const row = rows.get(f.key);
      const saved = row ? decrypt(row.value) : null;
      const value = saved ?? process.env[f.key] ?? '';
      return {
        ...f,
        source: saved !== null ? 'panel' : value ? 'env' : 'unset',
        unreadable: Boolean(row) && saved === null,
        value: f.secret ? '' : String(value || current?.() || ''),
      };
    }),
  }));
}

/** Saves the given values. All are checked first: one bad value saves nothing. */
export async function saveEnvSettings(values, adminId) {
  const entries = Object.entries(values || {}).filter(([, v]) => String(v ?? '').trim() !== '');
  if (!entries.length) throw ApiError.badRequest('Nothing to save');
  const clean = entries.map(([key, raw]) => {
    const field = FIELDS.get(key);
    if (!field) throw ApiError.badRequest(`${key.slice(0, 60)} can't be changed here`);
    const value = String(raw).trim();
    if (value.length > 8000) throw ApiError.badRequest(`${field.label}: too long`);
    try {
      return [key, field.check(value)];
    } catch (e) {
      throw ApiError.badRequest(`${field.label}: ${e.message}`);
    }
  });
  for (const [key, value] of clean) {
    await EnvSetting.updateOne({ key }, { value: encrypt(value), updatedBy: adminId }, { upsert: true });
  }
  await apply();
  return clean.map(([key]) => key);
}

/** Back to the .env value */
export async function resetEnvSetting(key) {
  if (!FIELDS.has(key)) throw ApiError.notFound('Unknown setting');
  await EnvSetting.deleteOne({ key });
  await apply();
}
