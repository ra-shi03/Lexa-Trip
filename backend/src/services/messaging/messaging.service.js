import crypto from 'node:crypto';
import { env } from '../../config/env.js';
import { MessageJob, MessageLog } from '../../models/Messaging.js';
import { getSettings } from '../settings.service.js';
import * as whatsapp from './whatsapp.bhash.js';
import * as email from './email.smtp.js';
import { SendError } from './errors.js';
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

/** 'live' only when the server says so explicitly; anything else sends nothing outside */
export const mode = () => env.messaging.mode;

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
      status: off ? 'skipped' : 'queued',
      error: off ? `${channel} messages are switched off` : undefined,
      expireAt: expiry(),
    });
  } catch (e) {
    if (e.code !== 11000) console.error('[messaging] could not queue', event, e.message);
    return null;
  }
}

const log = (job, outcome, extra = {}) => MessageLog.create({
  job: job._id, event: job.event, channel: job.channel, to: maskRecipient(job.to),
  attempt: job.attempts, outcome, mode: mode(), expireAt: expiry(), ...extra,
}).catch((e) => console.error('[messaging] log', e.message));

async function deliver(job) {
  const live = mode() === 'live';
  try {
    let result;
    if (live) {
      const provider = providers[job.channel];
      if (!provider.configured()) throw new SendError(`${job.channel} is not set up on the server`, 'permanent');
      result = await provider.send(job);
    } else result = { ref: `test-${job._id}` }; // test mode: pretend, send nothing
    await MessageJob.updateOne({ _id: job._id }, { status: 'sent', mode: mode(), sentAt: new Date(), providerRef: result.ref, $unset: { lockedAt: 1, error: 1 } });
    await log(job, 'sent', { providerRef: result.ref });
  } catch (e) {
    const retry = e.kind === 'retry' && job.attempts < MAX_ATTEMPTS;
    const message = e.kind === 'unknown' ? `${e.message} — it may have been delivered, so it was not sent again` : e.message;
    await MessageJob.updateOne({ _id: job._id }, {
      status: retry ? 'queued' : 'failed', mode: mode(), error: message,
      ...(retry ? { runAt: new Date(Date.now() + BACKOFF_MIN[job.attempts - 1] * 60_000) } : {}),
      $unset: { lockedAt: 1 },
    });
    await log(job, retry ? 'retry' : 'failed', { error: message });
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
