import { MessageJob, MessageLog } from '../../models/Messaging.js';
import Booking from '../../models/Booking.js';
import { escapeRegex } from '../../utils/helpers.js';
import WebhookEvent from '../../models/WebhookEvent.js';
import { enqueue, mode, providers, refreshStatus } from '../../services/messaging/messaging.service.js';
import { toE164, isEmail } from '../../services/messaging/recipients.js';
import { EVENTS, hasWhatsapp } from '../../services/messaging/templates.js';
import { getSettings } from '../../services/settings.service.js';
import { audit } from '../../services/audit.service.js';
import { env } from '../../config/env.js';
import { ok, created } from '../../utils/response.js';
import { ApiError } from '../../utils/ApiError.js';
import { buildListQuery, pageMeta } from '../../utils/queryBuilder.js';

const { whatsapp, email } = providers;

async function templates() {
  if (!whatsapp.configured()) return { templates: [], templateError: 'WhatsApp is not set up on the server' };
  try {
    return { templates: await whatsapp.listTemplates() };
  } catch (e) {
    return { templates: [], templateError: e.message };
  }
}

const rules = Object.entries(EVENTS).flatMap(([event, { label, roles }]) => roles.map((role) => ({ event, label, role, whatsapp: hasWhatsapp(event, role) })));

/** Status (masked), switches, team recipients and the provider's templates */
export async function overview(_req, res) {
  ok(res, {
    mode: await mode(),
    testLocked: env.messaging.forceTest,
    retentionDays: env.messaging.retentionDays,
    whatsapp: whatsapp.status(),
    email: email.status(),
    settings: (await getSettings({ fresh: true })).messaging,
    rules,
    ...(await templates()),
  });
}

const LIST_FIELDS = 'event channel recipientType to status mode attempts runAt sentAt providerRef providerStatus error createdAt resendOf booking payload.templateName payload.subject';

/** `q` finds by booking code, phone number or email address */
export async function messages(req, res) {
  const { filter, page, limit, skip } = buildListQuery(req.query, { filterFields: ['channel', 'status', 'event'] });
  const q = String(req.query.q || '').trim().slice(0, 80);
  if (q) {
    const text = new RegExp(escapeRegex(q), 'i');
    const bookings = await Booking.find({ bookingCode: q.toUpperCase() }).distinct('_id');
    filter.$or = [{ to: text }, { booking: { $in: bookings } }];
  }
  const [items, total] = await Promise.all([
    MessageJob.find(filter).select(LIST_FIELDS).populate('booking', 'bookingCode').sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    MessageJob.countDocuments(filter),
  ]);
  ok(res, items, pageMeta(total, page, limit));
}

/** One message with what it said and every attempt. Email HTML is not sent to the browser. */
export async function messageDetail(req, res) {
  const job = await MessageJob.findById(req.params.id).select(`${LIST_FIELDS} payload.values payload.attach`).populate('booking', 'bookingCode').lean();
  if (!job) throw ApiError.notFound('Message not found');
  const attempts = await MessageLog.find({ job: job._id }).select('attempt outcome mode error providerRef createdAt').sort({ createdAt: 1 }).lean();
  ok(res, { ...job, history: attempts });
}

/** Sends the same message to the same person again, as a new record */
export async function resend(req, res) {
  const old = await MessageJob.findById(req.params.id).lean();
  if (!old) throw ApiError.notFound('Message not found');
  if (['queued', 'sending'].includes(old.status)) throw ApiError.conflict('This message is still waiting to be sent');
  // consent may have been withdrawn since: a reminder is only ever made by the reminder job
  if (old.event === 'visit.abandoned') throw ApiError.badRequest('Marketing reminders cannot be sent again');
  const settings = (await getSettings({ fresh: true })).messaging;
  if (old.event !== 'admin.test' && settings[old.channel]?.enabled === false) throw ApiError.badRequest(`${old.channel === 'email' ? 'Email' : 'WhatsApp'} messages are switched off`);
  const live = (await mode()) === 'live';
  if (live && !providers[old.channel].configured()) throw ApiError.badRequest(`${old.channel === 'email' ? 'Email' : 'WhatsApp'} is not set up on the server`);
  // a second click while the first copy is still waiting adds nothing
  if (await MessageJob.exists({ resendOf: old._id, status: { $in: ['queued', 'sending'] } })) throw ApiError.conflict('It is already waiting to be sent again');
  const job = await enqueue({ event: old.event, channel: old.channel, recipientType: old.recipientType, to: old.to, payload: old.payload, booking: old.booking, resendOf: old._id, test: old.event === 'admin.test' });
  if (!job) throw ApiError.badRequest('Could not queue the message');
  audit(req, 'messaging.resend', 'MessageJob', job._id, { of: old._id, channel: old.channel });
  created(res, { _id: job._id }, live ? 'Queued — it goes out within a few seconds' : 'Queued in test mode — nothing will actually be sent');
}

/** One test message through the real queue and worker */
export async function sendTest(req, res) {
  const { channel, to, templateCode } = req.body || {};
  const live = (await mode()) === 'live';
  let payload;
  if (channel === 'whatsapp') {
    if (!toE164(to)) throw ApiError.badRequest('Enter a valid phone number');
    const t = (await templates()).templates.find((x) => x.code === templateCode);
    if (!t) throw ApiError.badRequest('Choose a template');
    if (t.category !== 'UTILITY' || t.type !== 'TEXT') throw ApiError.badRequest('Test with a text booking (utility) template');
    if (live && t.status !== 'APPROVED') throw ApiError.badRequest('WhatsApp has not approved this template yet');
    payload = { templateCode: t.code, templateName: t.name, values: Array.from({ length: t.variables }, (_, i) => `TEST ${i + 1}`) };
  } else if (channel === 'email') {
    if (!isEmail(to)) throw ApiError.badRequest('Enter a valid email address');
    payload = { subject: 'LexaTrip test email', html: '<p>This is a test email from your LexaTrip admin panel. Email sending works.</p>' };
  } else throw ApiError.badRequest('Choose WhatsApp or email');
  if (live && !providers[channel].configured()) throw ApiError.badRequest(`${channel === 'email' ? 'Email' : 'WhatsApp'} is not set up on the server`);
  const job = await enqueue({ event: 'admin.test', channel, recipientType: 'admin', to, payload, test: true });
  if (!job) throw ApiError.badRequest('Could not queue the test message');
  audit(req, 'messaging.test', 'MessageJob', job._id, { channel });
  created(res, { _id: job._id }, live ? 'Test message queued — it goes out within a few seconds' : 'Queued in test mode — nothing will actually be sent');
}

/** The latest calls Bhash made to our webhook, as received */
export async function webhookEvents(_req, res) {
  const items = await WebhookEvent.find({ provider: 'bhash' }).sort({ createdAt: -1 }).limit(20).select('method contentType query body headerNames createdAt').lean();
  ok(res, { configured: env.messaging.bhash.webhookSecret.length >= 16, items });
}

/** Asks the provider what happened to a WhatsApp message (until delivery webhooks are connected) */
export async function checkStatus(req, res) {
  const job = await MessageJob.findById(req.params.id);
  if (!job) throw ApiError.notFound('Message not found');
  if (job.channel !== 'whatsapp' || job.mode !== 'live' || !job.providerRef) throw ApiError.badRequest('Only a WhatsApp message that was really sent can be checked');
  let result;
  try {
    result = await refreshStatus(job);
  } catch (e) {
    throw new ApiError(502, e.message);
  }
  ok(res, { providerStatus: result.status }, undefined, `Provider says: ${result.status}`);
}
