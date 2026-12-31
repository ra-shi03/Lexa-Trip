import crypto from 'node:crypto';
import { env, onEnvChange } from '../../config/env.js';
import { ApiError } from '../../utils/ApiError.js';

/**
 * Payment gateway adapters. Contract:
 *   createOrder({ amount, currency, receipt, notes }) → { orderId, amount, currency, keyId }
 *   verifyPayment({ orderId, paymentId, signature }) → boolean
 *   refund({ paymentId, amount })                    → { refundId, status }
 *   verifyWebhook(rawBody, signature)                → boolean
 *   capturedPayment(orderId)  → { paymentId, amount, method } | null   (reconciliation: was it actually paid?)
 *   refundsOf(paymentId, orderId) → [{ refundId, amount, status }]      (reconciliation: never refund twice)
 *   configured()              → are the keys present
 * Redirect gateways (PhonePe, Easebuzz) also give createOrder → redirectUrl and orderStatus(orderId) → { state, paymentId, method, amount, reason }.
 *
 * Admin → Developer → Payment gateways is built from the adapter itself, so a new gateway needs no admin-page change:
 *   label, help (one line shown on its card), fields (Env management keys, in order), webhook (path shown to copy),
 *   redirect: true for redirect gateways. Then add the adapter to GATEWAYS and its name to REAL_GATEWAYS, add its keys to
 *   ENV_GROUPS (envSettings.service.js) and config/env.js. The on/off switch, key entry and the guest's choice work by themselves.
 */

/** Sandbox gateway: lets the full booking flow be tested without real money. */
const mock = {
  name: 'mock',
  async createOrder({ amount, currency = 'INR' }) {
    return { orderId: `mock_order_${crypto.randomBytes(6).toString('hex')}`, amount, currency, keyId: 'mock' };
  },
  sign(orderId, paymentId) {
    return crypto.createHmac('sha256', env.jwtSecret).update(`${orderId}|${paymentId}`).digest('hex');
  },
  async verifyPayment({ orderId, paymentId, signature }) {
    return signature === this.sign(orderId, paymentId);
  },
  async refund({ amount }) {
    return { refundId: `mock_rfnd_${crypto.randomBytes(5).toString('hex')}`, status: 'processed', amount };
  },
  verifyWebhook() { return true; },
  configured() { return true; },
  // the sandbox keeps no records of its own
  async capturedPayment() { return null; },
  async refundsOf() { return []; },
};

/** Razorpay via REST (no SDK dependency). Amounts are converted to paise. */
const razorpay = {
  name: 'razorpay',
  label: 'Razorpay',
  help: 'Razorpay Dashboard → Account & Settings → API keys. Webhook: Settings → Webhooks, event payment.captured and payment.failed.',
  fields: ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET'],
  webhook: '/webhooks/razorpay',
  configured() { return Boolean(env.payment.razorpayKeyId && env.payment.razorpayKeySecret); },
  auth() {
    if (!env.payment.razorpayKeyId || !env.payment.razorpayKeySecret) throw ApiError.badRequest('Razorpay keys are not configured');
    return `Basic ${Buffer.from(`${env.payment.razorpayKeyId}:${env.payment.razorpayKeySecret}`).toString('base64')}`;
  },
  async call(path, body) {
    const res = await fetch(`https://api.razorpay.com/v1${path}`, {
      method: 'POST',
      headers: { Authorization: this.auth(), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = await res.json();
    if (!res.ok) throw new ApiError(502, json?.error?.description || 'Payment gateway error');
    return json;
  },
  async read(path) {
    const res = await fetch(`https://api.razorpay.com/v1${path}`, { headers: { Authorization: this.auth() }, signal: AbortSignal.timeout(20_000) });
    const json = await res.json();
    if (!res.ok) throw new ApiError(502, json?.error?.description || 'Payment gateway error');
    return json;
  },
  async capturedPayment(orderId) {
    const { items = [] } = await this.read(`/orders/${encodeURIComponent(orderId)}/payments`);
    const p = items.find((x) => x.status === 'captured');
    return p ? { paymentId: p.id, amount: p.amount / 100, method: p.method } : null;
  },
  async refundsOf(paymentId) {
    const { items = [] } = await this.read(`/payments/${encodeURIComponent(paymentId)}/refunds`);
    return items.filter((r) => r.status !== 'failed').map((r) => ({ refundId: r.id, amount: r.amount / 100, status: r.status }));
  },
  async createOrder({ amount, currency = 'INR', receipt, notes }) {
    const o = await this.call('/orders', {
      amount: Math.max(100, Math.round(amount * 100)),
      currency,
      receipt: receipt ? String(receipt).slice(0, 40) : undefined,
      notes,
    });
    return { orderId: o.id, amount, currency, keyId: env.payment.razorpayKeyId };
  },
  async verifyPayment({ orderId, paymentId, signature }) {
    const expected = crypto.createHmac('sha256', env.payment.razorpayKeySecret).update(`${orderId}|${paymentId}`).digest('hex');
    return expected.length === String(signature).length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(String(signature)));
  },
  async refund({ paymentId, amount }) {
    const r = await this.call(`/payments/${paymentId}/refund`, { amount: Math.round(amount * 100) });
    return { refundId: r.id, status: r.status, amount };
  },
  verifyWebhook(rawBody, signature) {
    if (!env.payment.razorpayWebhookSecret) return false;
    const expected = crypto.createHmac('sha256', env.payment.razorpayWebhookSecret).update(rawBody).digest('hex');
    return expected === signature;
  },
};

/**
 * PhonePe Payment Gateway, Standard Checkout v2 (REST, no SDK). The guest is sent to PhonePe's page and comes back to
 * the site; the result is never taken from the browser — it is always asked from PhonePe (orderStatus).
 * The order id we keep (gatewayOrderId) is our own merchantOrderId. Amounts are paise.
 */
let phonepeToken = null; // { value, until }
onEnvChange(() => { phonepeToken = null; });
const phonepe = {
  name: 'phonepe',
  label: 'PhonePe',
  redirect: true,
  help: 'PhonePe Business dashboard → Developer settings → API keys. Webhook: add the address below with the username and password saved here.',
  fields: ['PHONEPE_CLIENT_ID', 'PHONEPE_CLIENT_SECRET', 'PHONEPE_CLIENT_VERSION', 'PHONEPE_ENV', 'PHONEPE_WEBHOOK_USERNAME', 'PHONEPE_WEBHOOK_PASSWORD'],
  webhook: '/webhooks/phonepe',
  configured() { return Boolean(env.payment.phonepeClientId && env.payment.phonepeClientSecret); },
  urls() {
    return env.payment.phonepeEnv === 'live'
      ? { api: 'https://api.phonepe.com/apis/pg', token: 'https://api.phonepe.com/apis/identity-manager/v1/oauth/token' }
      : { api: 'https://api-preprod.phonepe.com/apis/pg-sandbox', token: 'https://api-preprod.phonepe.com/apis/pg-sandbox/v1/oauth/token' };
  },
  async accessToken() {
    if (!this.configured()) throw ApiError.badRequest('PhonePe keys are not configured');
    if (phonepeToken && phonepeToken.until > Date.now() + 60_000) return phonepeToken.value;
    const res = await fetch(this.urls().token, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: env.payment.phonepeClientId, client_version: env.payment.phonepeClientVersion, client_secret: env.payment.phonepeClientSecret, grant_type: 'client_credentials' }),
      signal: AbortSignal.timeout(20_000),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.access_token) throw new ApiError(502, 'PhonePe refused the saved keys. Check them in Admin → Payment gateways.');
    phonepeToken = { value: json.access_token, until: json.expires_at ? json.expires_at * 1000 : Date.now() + 15 * 60_000 };
    return phonepeToken.value;
  },
  async request(method, path, body) {
    const res = await fetch(`${this.urls().api}${path}`, {
      method,
      headers: { Authorization: `O-Bearer ${await this.accessToken()}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401) phonepeToken = null;
      throw new ApiError(502, json?.message || json?.code || 'Payment gateway error');
    }
    return json;
  },
  async createOrder({ amount, receipt, returnUrl }) {
    const merchantOrderId = `LT${String(receipt || '').replace(/[^\w-]/g, '').slice(0, 24)}-${crypto.randomBytes(5).toString('hex')}`;
    const o = await this.request('POST', '/checkout/v2/pay', {
      merchantOrderId,
      amount: Math.max(100, Math.round(amount * 100)),
      paymentFlow: { type: 'PG_CHECKOUT', message: 'LexaTrip booking', merchantUrls: { redirectUrl: `${returnUrl}?order=${encodeURIComponent(merchantOrderId)}` } },
    });
    if (!o.redirectUrl) throw new ApiError(502, 'PhonePe did not return a payment page');
    return { orderId: merchantOrderId, amount, currency: 'INR', keyId: 'phonepe', redirectUrl: o.redirectUrl };
  },
  /** state: paid | failed | pending */
  async orderStatus(orderId) {
    const o = await this.request('GET', `/checkout/v2/order/${encodeURIComponent(orderId)}/status`);
    const tx = (o.paymentDetails || []).find((d) => d.state === 'COMPLETED') || (o.paymentDetails || [])[0] || {};
    const mode = String(tx.paymentMode || '').toUpperCase();
    return {
      state: o.state === 'COMPLETED' ? 'paid' : o.state === 'FAILED' ? 'failed' : 'pending',
      paymentId: tx.transactionId || o.orderId,
      method: mode.startsWith('UPI') ? 'upi' : mode.startsWith('CARD') ? 'card' : mode.startsWith('NET') ? 'netbanking' : mode ? 'wallet' : undefined,
      amount: (o.amount || 0) / 100,
      reason: tx.errorCode || tx.detailedErrorCode,
    };
  },
  async capturedPayment(orderId) {
    const s = await this.orderStatus(orderId);
    return s.state === 'paid' ? { paymentId: s.paymentId, amount: s.amount, method: s.method } : null;
  },
  // The refund id is made from the order and the amount, so asking twice for the same refund is refused by PhonePe, not repeated.
  async refund({ orderId, amount }) {
    const paise = Math.round(amount * 100);
    const merchantRefundId = `RF-${orderId}-${paise}`.slice(0, 63);
    try {
      const r = await this.request('POST', '/payments/v2/refund', { merchantRefundId, originalMerchantOrderId: orderId, amount: paise });
      return { refundId: merchantRefundId, status: String(r.state || 'PENDING').toLowerCase(), amount };
    } catch (e) {
      const known = await this.request('GET', `/payments/v2/refund/${encodeURIComponent(merchantRefundId)}/status`).catch(() => null);
      if (known?.state && known.state !== 'FAILED') return { refundId: merchantRefundId, status: String(known.state).toLowerCase(), amount };
      throw e;
    }
  },
  async refundsOf() { return []; }, // PhonePe has no list of refunds; refund ids above stop a repeat
  async verifyPayment({ orderId }) { return (await this.orderStatus(orderId)).state === 'paid'; },
  /** PhonePe sends Authorization: SHA256(username:password), set on its dashboard */
  verifyWebhook(_raw, authorization) {
    const { phonepeWebhookUser: u, phonepeWebhookPass: p } = env.payment;
    if (!u || !p || !authorization) return false;
    const expected = crypto.createHash('sha256').update(`${u}:${p}`).digest('hex');
    const given = String(authorization).replace(/^SHA256\s*\(?|\)$/gi, '').trim().toLowerCase();
    return expected.length === given.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(given));
  },
};


/**
 * Easebuzz hosted checkout (REST, no SDK). Every request and answer is signed with SHA-512 over the merchant key and salt.
 * The guest pays on Easebuzz's page; it posts back to /webhooks/easebuzz/return, which only sends the guest on to the site:
 * the real state is always asked from Easebuzz (orderStatus), never taken from the browser. Amounts are rupees with two decimals.
 */
const sha512 = (s) => crypto.createHash('sha512').update(s).digest('hex');
const rupees = (n) => Number(n).toFixed(2);
const same = (a, b) => { const x = Buffer.from(String(a || '').toLowerCase()); const y = Buffer.from(String(b || '').toLowerCase()); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const easebuzz = {
  name: 'easebuzz',
  label: 'Easebuzz',
  redirect: true,
  help: 'Easebuzz dashboard → Settings → Merchant key and salt (test and live are different pairs). Webhook: Dashboard → Webhooks, add the address below. The return address is sent with every payment, nothing to set.',
  fields: ['EASEBUZZ_KEY', 'EASEBUZZ_SALT', 'EASEBUZZ_ENV'],
  webhook: '/webhooks/easebuzz',
  configured() { return Boolean(env.payment.easebuzzKey && env.payment.easebuzzSalt); },
  urls() {
    return env.payment.easebuzzEnv === 'live'
      ? { pay: 'https://pay.easebuzz.in', dash: 'https://dashboard.easebuzz.in' }
      : { pay: 'https://testpay.easebuzz.in', dash: 'https://testdash.easebuzz.in' };
  },
  keys() {
    if (!this.configured()) throw ApiError.badRequest('Easebuzz keys are not configured');
    return { key: env.payment.easebuzzKey, salt: env.payment.easebuzzSalt };
  },
  async post(url, body, json = false) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': json ? 'application/json' : 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: json ? JSON.stringify(body) : new URLSearchParams(body),
      signal: AbortSignal.timeout(20_000),
    });
    return res.json().catch(() => ({}));
  },
  async createOrder({ amount, receipt, customer = {}, notes }) {
    const { key, salt } = this.keys();
    const txnid = `LT${String(receipt || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 18)}${crypto.randomBytes(5).toString('hex')}`;
    const f = {
      key, txnid, amount: rupees(amount), productinfo: 'LexaTrip booking',
      firstname: String(customer.name || 'Guest').replace(/[^\w .-]/g, '').slice(0, 60) || 'Guest',
      email: customer.email, phone: String(customer.phone || '').replace(/\D/g, '').slice(-10),
      surl: `${env.publicUrl}/api/v1/webhooks/easebuzz/return`, furl: `${env.publicUrl}/api/v1/webhooks/easebuzz/return`,
      udf1: notes?.bookingId || '',
    };
    // key|txnid|amount|productinfo|firstname|email|udf1..udf10|salt
    f.hash = sha512([f.key, f.txnid, f.amount, f.productinfo, f.firstname, f.email, f.udf1, ...Array(9).fill(''), salt].join('|'));
    const r = await this.post(`${this.urls().pay}/payment/initiateLink`, f);
    if (r.status !== 1 || !r.data) throw new ApiError(502, typeof r.data === 'string' ? r.data : r.error_desc || 'Easebuzz could not start the payment');
    return { orderId: txnid, amount, currency: 'INR', keyId: 'easebuzz', redirectUrl: `${this.urls().pay}/pay/${r.data}`, raw: { email: f.email, phone: f.phone } };
  },
  /** Easebuzz signs what it posts back: salt|status|udf10..udf1|email|firstname|productinfo|amount|txnid|key. True only if it is genuine. */
  verifyPosted(b = {}) {
    if (!this.configured() || !b.hash) return false;
    const mid = [b.status, b.udf10, b.udf9, b.udf8, b.udf7, b.udf6, b.udf5, b.udf4, b.udf3, b.udf2, b.udf1, b.email, b.firstname, b.productinfo, b.amount, b.txnid, b.key].map((v) => v ?? '');
    const seq = [...(b.additional_charges ? [b.additional_charges] : []), env.payment.easebuzzSalt, ...mid].join('|');
    return b.key === env.payment.easebuzzKey && same(sha512(seq), b.hash);
  },
  /** state: paid | failed | pending */
  async orderStatus(orderId) {
    const { key, salt } = this.keys();
    const { Payment } = await import('../../models/Finance.js'); // loaded here: the model file needs nothing from this one
    const p = await Payment.findOne({ gatewayOrderId: orderId, gateway: 'easebuzz' }).lean();
    if (!p) return { state: 'pending' };
    const f = { key, txnid: orderId, amount: rupees(p.amount), email: p.raw?.email || '', phone: p.raw?.phone || '' };
    f.hash = sha512([f.key, f.txnid, f.amount, f.email, f.phone, salt].join('|'));
    const r = await this.post(`${this.urls().dash}/transaction/v1/retrieve`, f);
    const t = Array.isArray(r.msg) ? r.msg[0] : r.msg;
    if (!r.status || !t || typeof t !== 'object') return { state: 'pending' }; // not found yet: the guest may still be on the payment page
    const st = String(t.status || '').toLowerCase();
    const mode = String(t.mode || '').toUpperCase();
    return {
      state: st === 'success' ? 'paid' : ['failure', 'failed', 'usercancelled', 'dropped', 'bounced'].includes(st) ? 'failed' : 'pending',
      paymentId: t.easepayid,
      method: mode === 'UPI' ? 'upi' : mode === 'CC' || mode === 'DC' ? 'card' : mode === 'NB' ? 'netbanking' : mode ? 'wallet' : undefined,
      amount: Number(t.net_amount_debit || t.amount || 0),
      reason: t.error_Message || t.error,
    };
  },
  async capturedPayment(orderId) {
    const s = await this.orderStatus(orderId);
    return s.state === 'paid' ? { paymentId: s.paymentId, amount: s.amount, method: s.method } : null;
  },
  async verifyPayment({ orderId }) { return (await this.orderStatus(orderId)).state === 'paid'; },
  // The refund id is made from the order and the amount, so asking twice for the same refund is refused by Easebuzz, not repeated.
  async refund({ paymentId, orderId, amount }) {
    const { key, salt } = this.keys();
    const merchantRefundId = `RF${orderId}${Math.round(amount * 100)}`.slice(0, 40);
    const body = { key, merchant_refund_id: merchantRefundId, easebuzz_id: paymentId, refund_amount: rupees(amount) };
    body.hash = sha512([key, body.easebuzz_id, body.refund_amount, salt].join('|'));
    const r = await this.post(`${this.urls().dash}/transaction/v1/refund`, body, true);
    if (r.status !== true && !/already|duplicate/i.test(String(r.reason || r.message || ''))) throw new ApiError(502, r.reason || r.message || 'Easebuzz did not accept the refund');
    return { refundId: r.refund_id || merchantRefundId, status: 'pending', amount };
  },
  async refundsOf() { return []; }, // no list of refunds; the refund id above stops a repeat
  /** The webhook is only a nudge: it must carry a genuine signature, and the state is still asked from Easebuzz */
  verifyWebhook(body) { return this.verifyPosted(body); },
};

const GATEWAYS = { mock, razorpay, phonepe, easebuzz };
/** Real gateways in the order guests see them */
export const REAL_GATEWAYS = ['razorpay', 'phonepe', 'easebuzz'];
/**
 * The gateways a guest can pay with: switched on in settings AND keys present.
 * The sandbox is used only when no real gateway has any keys at all (never because the admin switched them off).
 */
export function availableFrom(settings) {
  if (env.payment.sandbox) return [mock];
  const on = settings?.integrations?.payment?.gateways || {};
  const live = REAL_GATEWAYS.filter((n) => on[n] === true && GATEWAYS[n].configured());
  if (live.length) return live.map((n) => GATEWAYS[n]);
  const anyKeys = REAL_GATEWAYS.some((n) => GATEWAYS[n].configured()) || env.payment.provider !== 'mock';
  return anyKeys ? [] : [mock];
}
export const gatewayByName = (n) => GATEWAYS[n] || mock;
