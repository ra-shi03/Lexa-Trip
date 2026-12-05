import WebhookEvent from '../../models/WebhookEvent.js';
import { env } from '../../config/env.js';
import { safeEqual } from '../../utils/safeEqual.js';

const MAX = 20_000; // characters kept of one call

/**
 * The address given to Bhash (Integration → Webhook URL). For now it only records what arrives, because the format
 * is not documented. It must not change bookings, messages or consent until the provider's calls are understood.
 */
export async function whatsappWebhook(req, res) {
  const { webhookSecret } = env.messaging.bhash;
  if (webhookSecret.length < 16) return res.status(503).json({ success: false, message: 'WhatsApp webhook is not configured' });
  if (!safeEqual(String(req.query.key || ''), webhookSecret)) return res.status(401).json({ success: false, message: 'Invalid key' });

  const body = req.rawBody ?? (typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? ''));
  const query = new URLSearchParams(req.originalUrl.split('?')[1] || '');
  query.delete('key');
  await WebhookEvent.create({
    provider: 'bhash',
    method: req.method,
    contentType: String(req.get('content-type') || '').slice(0, 100),
    query: query.toString().slice(0, 2000),
    body: String(body).slice(0, MAX),
    headerNames: Object.keys(req.headers).slice(0, 50),
    expireAt: new Date(Date.now() + env.messaging.retentionDays * 86400000),
  });
  // some providers check a new address by asking it to repeat a value
  const challenge = req.query['hub.challenge'] ?? req.query.challenge;
  if (challenge) return res.type('text/plain').send(String(challenge).slice(0, 200));
  res.json({ success: true });
}
