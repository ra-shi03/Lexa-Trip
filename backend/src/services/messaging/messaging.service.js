import crypto from 'node:crypto';
import { env } from '../../config/env.js';
import { MessageJob, MessageLog } from '../../models/Messaging.js';
import { getSettings } from '../settings.service.js';
import * as whatsapp from './whatsapp.bhash.js';
import * as email from './email.smtp.js';
import { SendError } from './errors.js';
import { isQuiet } from './quiet.js';
import { currentDocument, signedUrl } from '../documents/documents.service.js';
import { toE164, isEmail, maskRecipient } from './recipients.js';

/**
 * The only way this app sends WhatsApp / templated email. Callers `enqueue` (a quick database write that never
 * throws into their flow); the worker (jobs/scheduler.js) does the sending later.
 */
export const providers = { whatsapp, email };
export const MAX_ATTEMPTS = 4; // first try + 3 retries
const BACKOFF_MIN = [1, 5, 25];
const STUCK_AFTER = 5 * 60_000;
const BATCH = 20; // per run, which also caps the sending rate

/** 'live' only when the admin has switched test mode off (and the server isn't locked to test). Read fresh: switching back must stop at once */
export async function mode() {
  if (env.messaging.forceTest) return 'test';
  return (await getSettings({ fresh: true })).messaging.testMode === false ? 'live' : 'test';
}

const expiry = () => new Date(Date.now() + env.messaging.retentionDays * 86400000);

/**
 * Queues one message. Returns the job, or null when it was not queued (duplicate, bad recipient, error).
 * `dedupeKey` should be event + booking + recipient type + (version); the channel and address are added here.
 */
export async function enqueue({ event, channel, recipientType, to, payload, booking, dedupeKey, test = false }) {
  try {
    const address = channel === 'whatsapp' ? toE164(to) : isEmail(to) ? String(to).trim().toLowerCase() : null;
    if (!providers[channel] || !address) return null;
    const settings = (await getSettings()).messaging;
    const off = !test && settings[channel]?.enabled === false;
    return await MessageJob.create({
      dedupeKey: dedupeKey ? `${dedupeKey}:${channel}:${address}` : crypto.randomUUID(),
      event, channel, recipientType, to: address, payload, booking,
      // what was queued during test mode stays a test, even if it is still waiting when real sending is switched on
      queuedLive: (await mode()) === 'live',
      status: off ? 'skipped' : 'queued',
      error: off ? `${channel} messages are switched off` : undefined,
      expireAt: expiry(),
    });
  } catch (e) {
    if (e.code !== 11000) console.error('[messaging] could not queue', event, e.message);
    return null;
  }
}

/** Adds the voucher named by `payload.attach`, made at send time so it says what is true now */
async function withAttachment(job, live) {
  const { channel, payload } = job;
  if (!payload.attach) return payload;
  let file;
  try {
    file = await currentDocument(job.booking, payload.attach);
  } catch (e) {
    throw new SendError(`Voucher could not be made: ${e.message}`, e.status && e.status < 500 ? 'permanent' : 'retry');
  }
  if (channel === 'email') return { ...payload, attachments: [{ filename: file.fileName, content: file.buffer, contentType: 'application/pdf' }] };
  if (live && !env.messaging.publicUrl.startsWith('https://')) throw new SendError('WhatsApp needs a public https address for the voucher (PUBLIC_API_URL)', 'permanent');
  return { ...payload, document: signedUrl(file) };
}

const log = (job, mode, outcome, extra = {}) => MessageLog.create({
  job: job._id, event: job.event, channel: job.channel, to: maskRecipient(job.to),
  attempt: job.attempts, outcome, mode, expireAt: expiry(), ...extra,
}).catch((e) => console.error('[messaging] log', e.message));

async function deliver(job) {
  // a reminder (or its retry) that reaches the quiet hours waits for them to end; booking messages go any time
  if (job.event === 'visit.abandoned' && isQuiet((await getSettings()).messaging.abandoned)) {
    await MessageJob.updateOne({ _id: job._id }, { status: 'queued', runAt: new Date(Date.now() + 15 * 60_000), $inc: { attempts: -1 }, $unset: { lockedAt: 1 } });
    return;
  }
  const sendMode = job.queuedLive && (await mode()) === 'live' ? 'live' : 'test';
  const live = sendMode === 'live';
  try {
    const provider = providers[job.channel];
    if (live && !provider.configured()) throw new SendError(`${job.channel} is not set up on the server`, 'permanent');
    const payload = await withAttachment(job, live);
    // test mode: everything is prepared, nothing is sent
    const result = live ? await provider.send({ to: job.to, payload }) : { ref: `test-${job._id}` };
    await MessageJob.updateOne({ _id: job._id }, { status: 'sent', mode: sendMode, sentAt: new Date(), providerRef: result.ref, $unset: { lockedAt: 1, error: 1 } });
    await log(job, sendMode, 'sent', { providerRef: result.ref });
  } catch (e) {
    const retry = e.kind === 'retry' && job.attempts < MAX_ATTEMPTS;
    const message = e.kind === 'unknown' ? `${e.message} — it may have been delivered, so it was not sent again` : e.message;
    await MessageJob.updateOne({ _id: job._id }, {
      status: retry ? 'queued' : 'failed', mode: sendMode, error: message,
      ...(retry ? { runAt: new Date(Date.now() + BACKOFF_MIN[job.attempts - 1] * 60_000) } : {}),
      $unset: { lockedAt: 1 },
    });
    await log(job, sendMode, retry ? 'retry' : 'failed', { error: message });
  }
}

let running = false;

/** Sends what is due. Safe to call from several processes: each job is claimed atomically. */
export async function processQueue() {
  if (running) return 0;
  running = true;
  try {
    // a job left "sending" by a crash may already have reached the provider
    await MessageJob.updateMany(
      { status: 'sending', lockedAt: { $lt: new Date(Date.now() - STUCK_AFTER) } },
      { status: 'failed', error: 'Sending was interrupted — it may have been delivered, so it was not sent again', $unset: { lockedAt: 1 } },
    );
    let done = 0;
    while (done < BATCH) {
      const job = await MessageJob.findOneAndUpdate(
        { status: 'queued', runAt: { $lte: new Date() } },
        { status: 'sending', lockedAt: new Date(), $inc: { attempts: 1 } },
        { sort: { runAt: 1 }, returnDocument: 'after' },
      );
      if (!job) break;
      await deliver(job);
      done += 1;
    }
    return done;
  } finally {
    running = false;
  }
}
