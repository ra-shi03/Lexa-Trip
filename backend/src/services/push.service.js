import { firebaseConfigured, firebaseProjectId, firebaseAccessToken } from '../config/firebase.js';
import PushToken from '../models/PushToken.js';
import Admin from '../models/Admin.js';
import { ApiError } from '../utils/ApiError.js';

/** Push notifications through Firebase Cloud Messaging (HTTP v1). Connection setup: config/firebase.js */
const MAX_DEVICES = 10; // newest devices per account

export const pushConfigured = firebaseConfigured;

/** Returns 'sent', 'gone' (token no longer valid → delete it) or an error message */
export async function sendToToken(device, { title, body, link, urgent, ring }) {
  const data = { title: String(title || ''), body: String(body || ''), link: link || '/', ...(urgent && { urgent: '1' }), ...(ring && { ring: '1' }) };
  // Web gets data only (our service worker draws it); native apps need a `notification` block
  const message = { token: device.token, data, ...(device.platform === 'web' ? { webpush: { headers: { Urgency: 'high', TTL: '86400' } } } : { notification: { title: data.title, body: data.body }, android: { priority: 'high', notification: { sound: 'default' } }, apns: { payload: { aps: { sound: 'default' } } } }) };
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${firebaseProjectId()}/messages:send`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${await firebaseAccessToken()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message }),
    signal: AbortSignal.timeout(10_000),
  });
  if (res.ok) return 'sent';
  const err = (await res.json().catch(() => ({}))).error || {};
  const code = err.details?.find((d) => d.errorCode)?.errorCode;
  if (code === 'UNREGISTERED' || code === 'SENDER_ID_MISMATCH' || (res.status === 400 && /registration token/i.test(err.message || ''))) return 'gone';
  return err.message || `FCM returned ${res.status}`;
}

async function deliver(devices, message) {
  const results = await Promise.all(devices.map((d) => sendToToken(d, message).catch((e) => e.message)));
  const gone = devices.filter((_, i) => results[i] === 'gone').map((d) => d._id);
  if (gone.length) await PushToken.deleteMany({ _id: { $in: gone } });
  const failed = results.find((r) => r !== 'sent' && r !== 'gone');
  if (failed) console.error('[push]', failed);
  const sent = results.filter((r) => r === 'sent').length;
  return { sent, failed, failedCount: results.length - sent - gone.length };
}

/** Many devices at once (broadcasts), a hundred at a time */
export async function pushToDevices(devices, message) {
  const total = { sent: 0, failedCount: 0 };
  if (!pushConfigured()) return total;
  for (let i = 0; i < devices.length; i += 100) {
    const r = await deliver(devices.slice(i, i + 100), message);
    total.sent += r.sent;
    total.failedCount += r.failedCount;
  }
  return total;
}

/** Push to every device of one account; no `recipient` = all active admins (same audience as the in-app list). */
export async function sendPush({ recipientType, recipient, title, body, link, urgent, ring, masterOnly }) {
  if (!pushConfigured()) return;
  const who = recipient ? { recipient } : recipientType === 'admin' ? { recipient: { $in: await Admin.find({ status: 'active', ...(masterOnly && { role: 'master' }) }).distinct('_id') } } : null;
  if (!who) return;
  const devices = await PushToken.find({ recipientType, ...who }).sort({ updatedAt: -1 }).limit(recipient ? MAX_DEVICES : 200).lean();
  if (devices.length) await deliver(devices, { title, body, link, urgent, ring });
}

/** Which kind of device a token is from. The app says so; without it an app request (X-Client: app) is a phone, a browser is "web". */
function platformOf(req) {
  const given = String(req.body?.platform || '').toLowerCase();
  if (['android', 'ios', 'web'].includes(given)) return given;
  if (String(req.get('x-client') || '').toLowerCase() !== 'app') return 'web';
  return /iphone|ipad|ios|darwin/i.test(req.get('user-agent') || '') ? 'ios' : 'android'; // a phone token saved as "web" would get no notification block
}

/**
 * Express handlers for /push-token in the user, vendor and admin routers:
 *   POST   register this device (body { token, platform? } — the FCM registration token; `fcmToken` / `fcm_token` also accepted)
 *   DELETE remove it (sign-out)
 *   GET    the devices saved for this account (token tail only) — to check that a device really registered
 *   POST /test  send a test notification to this account's own devices
 */
export function pushHandlers(recipientType, accountOf) {
  const read = (req) => {
    const token = String(req.body?.token || req.body?.fcmToken || req.body?.fcm_token || '').trim();
    if (token.length < 20 || token.length > 4096) throw ApiError.badRequest('Invalid device token');
    return token;
  };
  return {
    async register(req, res) {
      const token = read(req);
      const platform = platformOf(req);
      const recipient = accountOf(req)._id;
      await PushToken.findOneAndUpdate({ token, recipientType }, { recipient, platform, updatedAt: new Date() }, { upsert: true });
      res.json({ success: true, data: { platform } });
    },
    async remove(req, res) {
      await PushToken.deleteOne({ token: read(req), recipientType, recipient: accountOf(req)._id });
      res.json({ success: true, data: null });
    },
    async list(req, res) {
      const devices = await PushToken.find({ recipientType, recipient: accountOf(req)._id }).sort({ updatedAt: -1 }).limit(MAX_DEVICES).lean();
      res.json({ success: true, data: { configured: pushConfigured(), devices: devices.map((d) => ({ platform: d.platform, token: `…${d.token.slice(-8)}`, updatedAt: d.updatedAt })) } });
    },
    async test(req, res) {
      if (!pushConfigured()) throw ApiError.badRequest('Push notifications are not set up on the server (Firebase service account missing).');
      const devices = await PushToken.find({ recipientType, recipient: accountOf(req)._id }).sort({ updatedAt: -1 }).limit(MAX_DEVICES).lean();
      if (!devices.length) throw ApiError.badRequest('No device is registered for this account yet. Register the FCM token first (POST /push-token).');
      const link = { user: '/me/bookings', vendor: '/vendor/bookings', admin: '/admin' }[recipientType];
      const r = await deliver(devices, { title: 'Test notification', body: 'Push notifications are working on this device.', link, ring: recipientType === 'vendor' });
      res.json({ success: true, data: { devices: devices.length, sent: r.sent, failed: r.failed || null } });
    },
  };
}
