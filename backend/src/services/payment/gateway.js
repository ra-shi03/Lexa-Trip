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
 * Redirect gateways (PhonePe) also give createOrder → redirectUrl and orderStatus(orderId) → { state, paymentId, method, amount, reason }.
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

const GATEWAYS = { mock, razorpay, phonepe };
/** Real gateways in the order guests see them */
export const REAL_GATEWAYS = ['razorpay', 'phonepe'];
/**
 * The gateways a guest can pay with: switched on in settings AND keys present.
 * The sandbox is used only when no real gateway has any keys at all (never because the admin switched them off).
 */
export function availableFrom(settings) {
  const on = settings?.integrations?.payment?.gateways || {};
  const live = REAL_GATEWAYS.filter((n) => on[n] === true && GATEWAYS[n].configured());
  if (live.length) return live.map((n) => GATEWAYS[n]);
  const anyKeys = REAL_GATEWAYS.some((n) => GATEWAYS[n].configured()) || env.payment.provider !== 'mock';
  return anyKeys ? [] : [mock];
}
export const gatewayByName = (n) => GATEWAYS[n] || mock;
