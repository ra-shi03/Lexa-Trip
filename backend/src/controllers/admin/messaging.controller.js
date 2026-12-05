import { MessageJob } from '../../models/Messaging.js';
import { enqueue, mode, providers } from '../../services/messaging/messaging.service.js';
import { toE164, isEmail } from '../../services/messaging/recipients.js';
import { BOOKING_EVENTS, ROLES, whatsappMessage } from '../../services/messaging/templates.js';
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

// which of the booking messages WhatsApp can send today (the rest wait for voucher PDFs)
const sample = { hotel: true, commission: '0' };
const rules = Object.entries(BOOKING_EVENTS).flatMap(([event, label]) => ROLES.map((role) => ({
  event, label, role, whatsapp: Boolean(whatsappMessage(event, role, sample)),
})));

/** Status (masked), switches, team recipients and the provider's templates */
export async function overview(_req, res) {
  ok(res, {
    mode: mode(),
    retentionDays: env.messaging.retentionDays,
    whatsapp: whatsapp.status(),
    email: email.status(),
    settings: (await getSettings({ fresh: true })).messaging,
    rules,
    ...(await templates()),
  });
}

export async function messages(req, res) {
  const { filter, page, limit, skip } = buildListQuery(req.query, { filterFields: ['channel', 'status'] });
  const [items, total] = await Promise.all([
    MessageJob.find(filter).select('event channel recipientType to status mode attempts runAt sentAt providerRef providerStatus error createdAt payload.templateName payload.subject').sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    MessageJob.countDocuments(filter),
  ]);
  ok(res, items, pageMeta(total, page, limit));
}

/** One test message through the real queue and worker */
export async function sendTest(req, res) {
  const { channel, to, templateCode } = req.body || {};
  let payload;
  if (channel === 'whatsapp') {
    if (!toE164(to)) throw ApiError.badRequest('Enter a valid phone number');
    const t = (await templates()).templates.find((x) => x.code === templateCode);
    if (!t) throw ApiError.badRequest('Choose a template');
    if (t.category !== 'UTILITY' || t.type !== 'TEXT') throw ApiError.badRequest('Test with a text booking (utility) template');
    if (mode() === 'live' && t.status !== 'APPROVED') throw ApiError.badRequest('WhatsApp has not approved this template yet');
    payload = { templateCode: t.code, templateName: t.name, values: Array.from({ length: t.variables }, (_, i) => `TEST ${i + 1}`) };
  } else if (channel === 'email') {
    if (!isEmail(to)) throw ApiError.badRequest('Enter a valid email address');
    payload = { subject: 'LexaTrip test email', html: '<p>This is a test email from your LexaTrip admin panel. Email sending works.</p>' };
  } else throw ApiError.badRequest('Choose WhatsApp or email');
  if (mode() === 'live' && !providers[channel].configured()) throw ApiError.badRequest(`${channel === 'email' ? 'Email' : 'WhatsApp'} is not set up on the server`);
  const job = await enqueue({ event: 'admin.test', channel, recipientType: 'admin', to, payload, test: true });
  if (!job) throw ApiError.badRequest('Could not queue the test message');
  audit(req, 'messaging.test', 'MessageJob', job._id, { channel });
  created(res, { _id: job._id }, mode() === 'live' ? 'Test message queued — it goes out within a few seconds' : 'Queued in test mode — nothing will actually be sent');
}

/** Asks the provider what happened to a WhatsApp message (until delivery webhooks are connected) */
export async function checkStatus(req, res) {
  const job = await MessageJob.findById(req.params.id);
  if (!job) throw ApiError.notFound('Message not found');
  if (job.channel !== 'whatsapp' || job.mode !== 'live' || !job.providerRef) throw ApiError.badRequest('Only a WhatsApp message that was really sent can be checked');
  let result;
  try {
    result = await whatsapp.deliveryStatus(job.providerRef);
  } catch (e) {
    throw new ApiError(502, e.message);
  }
  job.providerStatus = result.status;
  if (result.error) job.error = result.error;
  await job.save();
  ok(res, { providerStatus: result.status }, undefined, `Provider says: ${result.status}`);
}
