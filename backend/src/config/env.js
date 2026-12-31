import 'dotenv/config';

const list = (v, d = '') => (v || d).split(',').map((s) => s.trim()).filter(Boolean);

const jwtSecret = process.env.JWT_SECRET || 'dev-only-secret-change-me';
const localSandbox = process.env.NODE_ENV !== 'production' && process.env.PAYMENT_SANDBOX === 'true';
if (process.env.NODE_ENV === 'production' && (jwtSecret.length < 32 || jwtSecret.startsWith('dev-only') || jwtSecret.startsWith('change-me'))) {
  throw new Error('JWT_SECRET must be a random string of at least 32 characters in production');
}

/**
 * Builds the settings from a set of variables: .env, plus the values saved in Admin → Developer → Env management
 * (services/envSettings.service.js). Anything that panel can change must be read from `env` when it is used,
 * not copied into a constant at import time.
 */
function build(source) {
  const num = (k, d) => { const v = Number(source[k]); return Number.isFinite(v) && v > 0 ? v : d; };
  return {
  nodeEnv: source.NODE_ENV || 'development',
  isProd: source.NODE_ENV === 'production',
  port: Number(source.PORT || 5001),
  mongoUri: source.MONGO_URI || 'mongodb://127.0.0.1:27017/lexatrip',
  jwtSecret,
  /** Encrypts Env management values; .env only. Empty = the older JWT_SECRET-based key */
  encryptionKey: process.env.ENV_ENCRYPTION_KEY || '',
  /** Number of proxies in front of Node (Nginx/LB = 1). Needed for correct client IPs in rate limiting. */
  trustProxy: Number(source.TRUST_PROXY ?? 1),
  clusterWorkers: Number(source.CLUSTER_WORKERS || 0), // 0 = single process, -1 = one per CPU
  /** Google Places + Geocoding, called only from the server (services/places.service.js) */
  googleMapsKey: source.GOOGLE_MAPS_API_KEY || '',
  /** New characters the server sends to Google Translation per day (services/translate.service.js) */
  translateDailyChars: num('TRANSLATE_DAILY_CHARS', 200_000),
  /** Google sign-in (Env management): the OAuth web client id. Public by nature; guests' tokens are checked against it. */
  googleClientId: source.GOOGLE_CLIENT_ID || '',
  /** Rate limiting — every number is tunable from .env (see .env.example) */
  rateLimit: {
    enabled: source.RATE_LIMIT_ENABLED !== 'false',
    windowSec: num('RATE_LIMIT_WINDOW_SEC', 60),
    global: num('RATE_LIMIT_GLOBAL', 300), // all API calls / window / IP
    write: num('RATE_LIMIT_WRITE', 90), // POST/PUT/PATCH/DELETE / window / IP
    loginMax: num('RATE_LIMIT_LOGIN_MAX', 10), // failed logins per login window, per IP + account
    loginWindowMin: num('RATE_LIMIT_LOGIN_WINDOW_MIN', 15),
    otpMax: num('RATE_LIMIT_OTP_MAX', 6), // OTP requests per otp window, per IP + phone
    otpIpMax: num('RATE_LIMIT_OTP_IP_MAX', 30), // OTP requests per hour per IP
    otpWindowMin: num('RATE_LIMIT_OTP_WINDOW_MIN', 15),
    uploadMax: num('RATE_LIMIT_UPLOAD_MAX', 60), // uploads per 10 min
    webhookMax: num('RATE_LIMIT_WEBHOOK_MAX', 600), // provider callbacks per window per IP: several per message sent
    translateMax: num('RATE_LIMIT_TRANSLATE_MAX', 30), // translation batches per window (paid Google API)
    aiMax: num('RATE_LIMIT_AI_MAX', 20), // AI calls per window
    placesMax: num('RATE_LIMIT_PLACES_MAX', 90), // address / city / pincode lookups per window (paid Google API)
    refreshMax: num('RATE_LIMIT_REFRESH_MAX', 60), // token refreshes per 15 min per IP
    liveMax: num('RATE_LIMIT_LIVE_MAX', 30), // live-update stream (re)connections per window per IP
    messageTestMax: num('RATE_LIMIT_MESSAGE_TEST', 10), // admin test WhatsApp / email per 10 min
    pushTestMax: num('RATE_LIMIT_PUSH_TEST', 10), // "send me a test notification" per 10 min
    supportMax: num('RATE_LIMIT_SUPPORT_MAX', 5), // support requests without login per hour per IP
  },
  /** MongoDB connection pool & index behaviour */
  db: {
    maxPoolSize: num('MONGO_MAX_POOL', 20),
    minPoolSize: num('MONGO_MIN_POOL', 2),
    // Build indexes on boot in dev; in production run `npm run indexes` during deploys instead
    autoIndex: source.MONGO_AUTO_INDEX ? source.MONGO_AUTO_INDEX === 'true' : source.NODE_ENV !== 'production',
  },
  /** Access tokens are short-lived JWTs; refresh tokens are opaque, stored hashed, rotated on every use. */
  auth: {
    accessTtl: source.JWT_ACCESS_EXPIRES_IN || '15m',
    refreshDays: { user: num('REFRESH_TTL_DAYS_USER', 30), vendor: num('REFRESH_TTL_DAYS_VENDOR', 30), admin: num('REFRESH_TTL_DAYS_ADMIN', 1) },
  },
  siteUrl: (source.SITE_URL || 'http://localhost:5173').replace(/\/$/, ''),
  clientOrigins: list(source.CLIENT_ORIGINS, 'http://localhost:5173'),
  serveFrontend: source.SERVE_FRONTEND === 'true',

  devOtp: source.DEV_OTP || '123456',
  // 'console' = nothing is sent and everyone uses DEV_OTP: while USE_DEFAULT_OTP is true, or unset with no SMS key
  otpProvider: source.USE_DEFAULT_OTP === 'true' || (source.USE_DEFAULT_OTP !== 'false' && !source.SMS_INDIA_HUB_API_KEY)
    ? 'console' : 'smsindiahub',
  smsindiahub: {
    // a relay (Cloudflare Worker) for servers that cannot reach SMS India Hub themselves
    url: source.SMS_INDIA_HUB_URL?.trim() || 'https://cloud.smsindiahub.in',
    apiKey: source.SMS_INDIA_HUB_API_KEY || '',
    senderId: source.SMS_INDIA_HUB_SENDER_ID || '',
    templateId: source.SMS_INDIA_HUB_DLT_TEMPLATE_ID || '',
    peId: source.SMS_INDIA_HUB_PE_ID || '',
    message: source.SMS_INDIA_HUB_OTP_MESSAGE || '',
  },

  /** Telegram-to-publish (services/telegram). TELEGRAM_RECEIVE=false: this server never reads the bot's messages */
  telegram: {
    token: source.TELEGRAM_BOT_TOKEN || '',
    apiBase: (source.TELEGRAM_API_BASE || 'https://api.telegram.org').replace(/\/$/, ''),
    receive: source.TELEGRAM_RECEIVE !== 'false',
  },

  smtp: {
    host: source.SMTP_HOST,
    port: Number(source.SMTP_PORT || 587),
    user: source.SMTP_USER,
    pass: source.SMTP_PASS,
    from: source.MAIL_FROM || 'LexaTrip <no-reply@lexatrip.com>',
    replyTo: source.MAIL_REPLY_TO || '',
  },

  /** WhatsApp + email queue (services/messaging). Test or live is the admin's switch; NOTIFY_MODE=test locks this server to test */
  messaging: {
    forceTest: source.NOTIFY_MODE === 'test',
    retentionDays: num('NOTIFY_RETENTION_DAYS', 90),
    /** Where the internet reaches this API, for voucher links (WhatsApp needs https) */
    publicUrl: (source.PUBLIC_API_URL || source.SITE_URL || 'http://localhost:5001').replace(/\/$/, ''),
    bhash: {
      base: (source.BHASH_API_BASE || 'https://apiv2.bhashsms.com').replace(/\/$/, ''),
      apiKey: source.BHASH_API_KEY || '',
      businessCode: source.BHASH_BUSINESS_CODE || '',
      /** Part of the webhook address given to Bhash; the address is off while this is shorter than 16 characters */
      webhookSecret: source.BHASH_WEBHOOK_SECRET || '',
    },
  },

  payment: {
    /** Fake payments on a developer's computer, whatever keys the panel holds. .env only; never in production */
    sandbox: localSandbox,
    provider: localSandbox ? 'mock' : (source.PAYMENT_PROVIDER && source.PAYMENT_PROVIDER !== 'mock')
      ? source.PAYMENT_PROVIDER
      : (source.RAZORPAY_KEY_ID && source.RAZORPAY_KEY_SECRET)
        ? 'razorpay'
        : (source.PHONEPE_CLIENT_ID && source.PHONEPE_CLIENT_SECRET)
          ? 'phonepe'
          : (source.EASEBUZZ_KEY && source.EASEBUZZ_SALT)
            ? 'easebuzz'
            : 'mock',
    razorpayKeyId: source.RAZORPAY_KEY_ID,
    razorpayKeySecret: source.RAZORPAY_KEY_SECRET,
    razorpayWebhookSecret: source.RAZORPAY_WEBHOOK_SECRET,
    /** PhonePe Payment Gateway (Standard Checkout v2). Which gateways guests see is set in Admin → Developer → Payment gateways */
    phonepeClientId: source.PHONEPE_CLIENT_ID,
    phonepeClientSecret: source.PHONEPE_CLIENT_SECRET,
    phonepeClientVersion: source.PHONEPE_CLIENT_VERSION || '1',
    phonepeEnv: source.PHONEPE_ENV === 'live' ? 'live' : 'sandbox',
    phonepeWebhookUser: source.PHONEPE_WEBHOOK_USERNAME,
    phonepeWebhookPass: source.PHONEPE_WEBHOOK_PASSWORD,
    /** Easebuzz (hosted checkout). Test or live is chosen in Admin → Developer → Payment gateways */
    easebuzzKey: source.EASEBUZZ_KEY,
    easebuzzSalt: source.EASEBUZZ_SALT,
    easebuzzEnv: source.EASEBUZZ_ENV === 'live' ? 'live' : 'test',
  },

  ai: {
    geminiKey: source.GEMINI_API_KEY,
    openaiKey: source.OPENAI_API_KEY,
    anthropicKey: source.ANTHROPIC_API_KEY,
  },

  /** Used when Admin → Developer → Image setting is set to Cloudinary */
  cloudinary: {
    cloudName: source.CLOUDINARY_CLOUD_NAME,
    apiKey: source.CLOUDINARY_API_KEY,
    apiSecret: source.CLOUDINARY_API_SECRET,
  },

  /** Development only: a file missing from backend/uploads is fetched from this site (the live one shares the database) */
  uploadsFallbackUrl: source.NODE_ENV === 'production' ? '' : String(source.UPLOADS_FALLBACK_URL || '').replace(/\/+$/, ''),

  /** Push notifications (Firebase Cloud Messaging): inline JSON, base64 JSON or a file path */
  firebase: { serviceAccount: source.FIREBASE_SERVICE_ACCOUNT },
  /** Public browser config for push. Empty here = the website uses its own VITE_FIREBASE_* build values */
  firebaseWeb: {
    apiKey: source.FIREBASE_WEB_API_KEY || '',
    projectId: source.FIREBASE_WEB_PROJECT_ID || '',
    messagingSenderId: source.FIREBASE_WEB_SENDER_ID || '',
    appId: source.FIREBASE_WEB_APP_ID || '',
    vapidKey: source.FIREBASE_WEB_VAPID_KEY || '',
    authDomain: source.FIREBASE_WEB_AUTH_DOMAIN || '',
    storageBucket: source.FIREBASE_WEB_STORAGE_BUCKET || '',
    measurementId: source.FIREBASE_WEB_MEASUREMENT_ID || '',
    databaseURL: source.FIREBASE_WEB_DATABASE_URL || '',
  },

  hotelProvider: source.HOTEL_PROVIDER || '', // empty = no hotel API; 'flyshop'; 'mock' = sandbox hotels
  flyshop: {
    userId: source.FLYSHOP_USER_ID || '',
    password: source.FLYSHOP_PASSWORD || '',
    ipAddress: source.FLYSHOP_IP_ADDRESS || '1', // sent with every call; FlyShop may require the server's public IP
    hotelUrl: (source.FLYSHOP_HOTEL_URL || 'http://uat.flyshop.in/HotelHost/HotelAPIService.svc/JSONService').replace(/\/+$/, ''),
    airUrl: (source.FLYSHOP_FLIGHT_URL || 'http://uat.flyshop.in/AirlineHost/AirAPIService.svc/JSONService').replace(/\/+$/, ''),
    busUrl: (source.FLYSHOP_BUS_URL || 'http://uat.flyshop.in/BusHost/BusAPIService.svc/JSONService').replace(/\/+$/, ''),
    tradeUrl: (source.FLYSHOP_TRADE_URL || 'http://uat.flyshop.in/TradeHost/TradeAPIService.svc/JSONService').replace(/\/+$/, ''),
    maxHotels: Number(source.FLYSHOP_MAX_HOTELS) || 20, // per destination
    logDir: source.FLYSHOP_LOG_DIR || '', // test server only: keeps flight + hotel request/response files for FlyShop
    // flights may have their own login (FlyShop issues live flight access separately); used only when both are set
    flightUserId: source.FLYSHOP_FLIGHT_USER_ID || '',
    flightPassword: source.FLYSHOP_FLIGHT_PASSWORD || '',
    // buses may have their own login (FlyShop issues live bus access separately); used only when both are set
    busUserId: source.FLYSHOP_BUS_USER_ID || '',
    busPassword: source.FLYSHOP_BUS_PASSWORD || '',
    busTradeUrl: (source.FLYSHOP_BUS_TRADE_URL || '').replace(/\/+$/, ''), // wallet of that login; empty = tradeUrl
    flightTradeUrl: (source.FLYSHOP_FLIGHT_TRADE_URL || '').replace(/\/+$/, ''), // wallet of that login; empty = tradeUrl
  },
  busProvider: source.BUS_PROVIDER || 'mock',
  flightProvider: source.FLIGHT_PROVIDER || 'mock',
  /** Shared secret the channel manager sends in `x-channel-secret`; the webhook is off while empty */
  channelWebhookSecret: source.CHANNEL_WEBHOOK_SECRET || '',

  gsc: {
    serviceAccount: source.GSC_SERVICE_ACCOUNT, // key pasted as JSON
    serviceAccountFile: source.GSC_SERVICE_ACCOUNT_FILE,
    siteUrl: source.GSC_SITE_URL,
  },

  seed: {
    adminEmail: source.SEED_ADMIN_EMAIL || 'admin@lexatrip.com',
    adminPassword: source.SEED_ADMIN_PASSWORD || 'Admin@123',
  },
  };
}

export const env = build(process.env);

const isGroup = (v) => v && typeof v === 'object' && !Array.isArray(v);
/** Writes new values into the same objects, so modules holding e.g. `env.rateLimit` see them */
const assign = (target, next) => {
  for (const [k, v] of Object.entries(next)) {
    if (isGroup(v) && isGroup(target[k])) assign(target[k], v);
    else target[k] = v;
  }
};

const listeners = [];
/** For modules that cache something made from a setting (mail transport, access token …) */
export const onEnvChange = (fn) => listeners.push(fn);
export function applyEnv(overrides) {
  assign(env, build({ ...process.env, ...overrides }));
  for (const fn of listeners) fn();
}
