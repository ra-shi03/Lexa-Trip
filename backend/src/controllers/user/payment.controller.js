import { getSettings } from '../../services/settings.service.js';
import crypto from 'node:crypto';
import Booking from '../../models/Booking.js';
import { Payment } from '../../models/Finance.js';
import { availableFrom, gatewayByName, REAL_GATEWAYS } from '../../services/payment/gateway.js';
import { confirmBooking, failBooking, payAtProperty, enforceSingleOfferOnPending } from '../../services/booking.service.js';
import { ok } from '../../utils/response.js';
import { ApiError } from '../../utils/ApiError.js';
import { env } from '../../config/env.js';

/** Step 1 — create a gateway order for a held booking */
export async function createOrder(req, res) {
  let booking = await Booking.findOne({ _id: req.body.bookingId, user: req.user._id });
  if (!booking) throw ApiError.notFound('Booking not found');
  if (booking.status !== 'pending_payment') throw ApiError.conflict(`This booking is ${booking.status.replace('_', ' ')}`);
  if (booking.holdExpiresAt && booking.holdExpiresAt < new Date()) throw ApiError.conflict('Payment window expired — please book again');

  if (booking.type === 'hotel' && (await getSettings()).features.onlinePayment === false) throw ApiError.forbidden('Online payment is not available for stays right now');

  // a fake payment must never lead to a real bus or air ticket
  if (env.payment.sandbox && booking.type !== 'hotel') throw ApiError.forbidden('Test payments (PAYMENT_SANDBOX) are for hotel bookings only');

  booking = await enforceSingleOfferOnPending(booking);

  // The guest picks among the gateways the admin switched on; with one on, that one is used
  const open = availableFrom(await getSettings());
  if (!open.length) throw ApiError.forbidden('Online payment is not available right now. Please try again later.');
  const asked = req.body.gateway ? String(req.body.gateway) : '';
  const gw = asked ? open.find((g) => g.name === asked) : open[0];
  if (!gw) throw ApiError.badRequest('That payment method is not available right now. Please choose another.');

  // Re-use an open order only if gateway and amount still match (a redirect gateway's page expires, so an old one is replaced)
  let payment = await Payment.findOne({ booking: booking._id, status: 'created' });
  const stale = payment && gw.redirect && Date.now() - new Date(payment.createdAt).getTime() > 10 * 60_000;
  if (payment && (stale || payment.gateway !== gw.name || Math.abs(payment.amount - booking.pricing.totalAmount) > 0.01)) {
    payment.status = 'failed';
    payment.failureReason = 'Order superseded by updated gateway or amount';
    await payment.save();
    payment = null;
  }
  if (!payment) {
    const order = await gw.createOrder({
      amount: booking.pricing.totalAmount, currency: booking.pricing.currency, receipt: booking.bookingCode, notes: { bookingId: String(booking._id) },
      returnUrl: `${env.siteUrl}/payment/return`, // redirect gateways bring the guest back here
      customer: { name: booking.primaryGuest?.name || req.user.name, email: booking.primaryGuest?.email || req.user.email || `guest@${new URL(env.siteUrl).hostname}`, phone: booking.primaryGuest?.phone || req.user.phone },
    });
    payment = await Payment.create({ booking: booking._id, user: req.user._id, gateway: gw.name, gatewayOrderId: order.orderId, amount: booking.pricing.totalAmount, currency: booking.pricing.currency, ...(order.redirectUrl && { raw: { redirectUrl: order.redirectUrl, ...order.raw } }) });
  }
  ok(res, {
    gateway: payment.gateway,
    orderId: payment.gatewayOrderId,
    amount: payment.amount,
    currency: payment.currency,
    keyId: payment.gateway === 'razorpay' ? env.payment.razorpayKeyId : payment.gateway,
    ...(gw.redirect && { redirectUrl: payment.raw?.redirectUrl }),
    bookingCode: booking.bookingCode,
    holdExpiresAt: booking.holdExpiresAt,
    prefill: booking.primaryGuest,
  });
}

/** The other way to settle a stay: confirm now, pay the property */
export async function atProperty(req, res) {
  let booking = await Booking.findOne({ _id: req.body.bookingId, user: req.user._id });
  if (!booking) throw ApiError.notFound('Booking not found');
  booking = await enforceSingleOfferOnPending(booking);
  ok(res, await payAtProperty(booking), undefined, 'Booking confirmed — pay at the property');
}

/** Step 2 — verify the signature returned by the checkout and confirm the booking */
export async function verify(req, res) {
  const { orderId, paymentId, signature, method } = req.body;
  const payment = await Payment.findOne({ gatewayOrderId: orderId, user: req.user._id });
  if (!payment) throw ApiError.notFound('Payment not found');
  const booking = await Booking.findById(payment.booking);

  if (payment.status === 'success') return ok(res, booking, undefined, 'Already confirmed');
  if (gatewayByName(payment.gateway).redirect) throw ApiError.badRequest('Use the confirm step for this payment');

  const valid = await gatewayByName(payment.gateway).verifyPayment({ orderId, paymentId, signature });
  if (!valid) {
    payment.status = 'failed';
    payment.failureReason = 'Signature mismatch';
    await payment.save();
    throw ApiError.badRequest('Payment verification failed');
  }
  payment.status = 'success';
  payment.gatewayPaymentId = paymentId;
  payment.method = method;
  await payment.save();
  ok(res, await confirmBooking(booking), undefined, 'Payment successful');
}

/** Records what the gateway reports for an order (asked from the gateway, never taken from the browser). Safe to run twice. */
async function settleFromGateway(payment) {
  const gw = gatewayByName(payment.gateway);
  const booking = await Booking.findById(payment.booking);
  if (payment.status === 'success') return { status: 'paid', booking };
  const found = await gw.orderStatus(payment.gatewayOrderId);
  if (found.state === 'paid') {
    if (Math.abs(found.amount - payment.amount) > 0.01) {
      payment.status = 'failed';
      payment.failureReason = 'Amount paid does not match the booking';
      await payment.save();
      return { status: 'failed', booking, message: 'The amount paid did not match this booking. Please contact support.' };
    }
    payment.set({ status: 'success', gatewayPaymentId: found.paymentId, method: found.method, failureReason: undefined });
    await payment.save();
    return { status: 'paid', booking: await confirmBooking(booking) };
  }
  if (found.state === 'failed') {
    // the booking stays held so the guest can try again (a new order is made)
    payment.status = 'failed';
    payment.failureReason = found.reason || 'Payment failed';
    await payment.save();
    return { status: 'failed', booking, message: 'The payment did not go through. No money was deducted.' };
  }
  return { status: 'pending', booking };
}

/** After the guest returns from a redirect gateway (PhonePe): ask the gateway what happened */
export async function confirm(req, res) {
  const payment = await Payment.findOne({ gatewayOrderId: String(req.body.orderId || ''), user: req.user._id });
  if (!payment || typeof gatewayByName(payment.gateway).orderStatus !== 'function') throw ApiError.notFound('Payment not found');
  const out = await settleFromGateway(payment);
  ok(res, out, undefined, out.status === 'paid' ? 'Payment successful' : undefined);
}

/** PhonePe → server. The body is only a nudge: the real state is asked from PhonePe. */
export async function phonepeWebhook(req, res) {
  if (!gatewayByName('phonepe').verifyWebhook(null, req.get('authorization'))) return res.status(401).json({ success: false });
  const orderId = req.body?.payload?.merchantOrderId || req.body?.payload?.originalMerchantOrderId;
  const payment = orderId && (await Payment.findOne({ gatewayOrderId: String(orderId), gateway: 'phonepe' }));
  if (payment && payment.status !== 'success') await settleFromGateway(payment).catch((e) => console.error('[phonepe webhook]', e.message));
  res.json({ success: true });
}

const REDIRECT_WEBHOOKS = (name) => {
  const gw = gatewayByName(name);
  return REAL_GATEWAYS.includes(name) && gw.redirect && typeof gw.verifyWebhook === 'function' ? gw : null;
};
const orderOf = (gw, body) => (gw.verifyWebhook(body) ? String(body.txnid || '') : '');

/** Redirect gateway → server (Easebuzz …). The call must be genuinely signed, and it is only a nudge: the state is asked from the gateway. */
export async function redirectGatewayWebhook(req, res) {
  const gw = REDIRECT_WEBHOOKS(req.params.gateway);
  if (!gw) return res.status(404).json({ success: false });
  const orderId = orderOf(gw, req.body);
  if (!orderId) return res.status(401).json({ success: false });
  const payment = await Payment.findOne({ gatewayOrderId: orderId, gateway: gw.name });
  if (payment && payment.status !== 'success') await settleFromGateway(payment).catch((e) => console.error(`[${gw.name} webhook]`, e.message));
  res.json({ success: true });
}

/** The guest's browser is posted back here by a redirect gateway: settle if it is genuine, then send the guest on to the site */
export async function redirectGatewayReturn(req, res) {
  const gw = REDIRECT_WEBHOOKS(req.params.gateway);
  if (!gw) return res.status(404).end();
  const orderId = orderOf(gw, req.body) || String(req.body?.txnid || '').replace(/[^\w-]/g, '').slice(0, 60);
  const payment = orderId && (await Payment.findOne({ gatewayOrderId: orderId, gateway: gw.name }));
  if (payment && payment.status !== 'success') await settleFromGateway(payment).catch((e) => console.error(`[${gw.name} return]`, e.message));
  res.redirect(303, `${env.siteUrl}/payment/return?order=${encodeURIComponent(orderId)}`); // the page asks the server again; nothing here is trusted
}

/** Sandbox checkout (PAYMENT_PROVIDER=mock): simulates success / failure / pending */
export async function mockPay(req, res) {
  if (env.payment.provider !== 'mock') throw ApiError.forbidden('Sandbox payments are disabled');
  const { orderId, outcome = 'success', method = 'upi' } = req.body;
  const payment = await Payment.findOne({ gatewayOrderId: orderId, user: req.user._id });
  if (!payment) throw ApiError.notFound('Payment not found');
  const booking = await Booking.findById(payment.booking);

  if (outcome === 'failure') {
    payment.status = 'failed';
    payment.failureReason = 'Declined by bank (sandbox)';
    await payment.save();
    await failBooking(booking, 'Payment declined');
    throw ApiError.badRequest('Payment failed — no money was deducted. Please try again.');
  }
  if (outcome === 'pending') {
    payment.status = 'pending';
    await payment.save();
    return ok(res, { status: 'pending', booking }, undefined, 'Payment pending confirmation from bank');
  }
  const paymentId = `mock_pay_${crypto.randomBytes(6).toString('hex')}`;
  const gw = gatewayByName('mock');
  req.body = { orderId, paymentId, signature: gw.sign(orderId, paymentId), method };
  return verify(req, res);
}

/** Gateway → server webhook (handles payments completed after the browser closed) */
export async function webhook(req, res) {
  const signature = req.get('x-razorpay-signature');
  const raw = req.rawBody || JSON.stringify(req.body);
  if (!gatewayByName('razorpay').verifyWebhook(raw, signature)) return res.status(400).json({ success: false });
  const evt = req.body;
  const entity = evt?.payload?.payment?.entity;
  if (entity?.order_id) {
    const payment = await Payment.findOne({ gatewayOrderId: entity.order_id });
    if (payment && payment.status !== 'success') {
      const booking = await Booking.findById(payment.booking);
      if (evt.event === 'payment.captured') {
        payment.status = 'success';
        payment.gatewayPaymentId = entity.id;
        payment.method = entity.method;
        await payment.save();
        await confirmBooking(booking);
      } else if (evt.event === 'payment.failed') {
        payment.status = 'failed';
        payment.failureReason = entity.error_description;
        await payment.save();
        await failBooking(booking, entity.error_description);
      }
    }
  }
  res.json({ success: true });
}

export async function status(req, res) {
  const booking = await Booking.findOne({ _id: req.params.bookingId, user: req.user._id }).select('status paymentStatus bookingCode holdExpiresAt').lean();
  if (!booking) throw ApiError.notFound();
  ok(res, booking);
}
