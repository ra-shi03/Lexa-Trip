import os from 'node:os';
import { TelegramBot } from '../../models/seo/Telegram.js';
import { call } from './api.js';
import { receive, processDue } from './intake.service.js';
import { env } from '../../config/env.js';

/**
 * Reads the bot's messages by long polling (works without a public https address). Telegram hands each message to
 * one reader only, and servers can share a database, so a lease picks the one that reads and processes: the live
 * server takes it over from a development machine. TELEGRAM_RECEIVE=false keeps a server out of it.
 */
const ME = `${os.hostname()}:${env.port}`; // the same server gets its lease back after a restart
const LEASE_MS = 60_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms).unref());
const enabled = () => Boolean(env.telegram.token && env.telegram.receive);

async function holdLease() {
  const now = new Date();
  await TelegramBot.updateOne({ _id: 'bot' }, { $setOnInsert: { offset: 0 } }, { upsert: true });
  const free = [{ owner: ME }, { leaseUntil: { $not: { $gt: now } } }, ...(env.isProd ? [{ ownerLive: false }] : [])];
  return TelegramBot.findOneAndUpdate({ _id: 'bot', $or: free }, { owner: ME, ownerLive: env.isProd, leaseUntil: new Date(now.getTime() + LEASE_MS) }, { returnDocument: 'after' });
}

const explain = (e) => {
  if (e.code === 401 || e.code === 404) return 'Telegram rejects the bot token. Check it in Admin → Developer → Env management.';
  if (e.code === 409) return 'Another program is reading this bot (another server, or a webhook is set).';
  return e.message;
};

let failing = { id: 0, times: 0 };

/** One round: ask for new messages and record them. False when this server isn't the reader. */
export async function pollOnce({ wait = 25 } = {}) {
  if (!enabled()) return false;
  let bot = await holdLease();
  if (!bot) return false;
  const botId = env.telegram.token.split(':')[0];
  if (bot.botId !== botId) { // a different bot numbers its messages afresh
    const me = await call('getMe');
    bot = await TelegramBot.findByIdAndUpdate('bot', { botId, username: me.username, offset: 0 }, { returnDocument: 'after' });
  }
  const updates = await call('getUpdates', { offset: bot.offset, timeout: wait, allowed_updates: ['channel_post', 'edited_channel_post', 'message', 'my_chat_member'] }, { timeout: (wait + 10) * 1000 });
  for (const update of updates) {
    try {
      await receive(update);
    } catch (e) {
      failing = { id: update.update_id, times: failing.id === update.update_id ? failing.times + 1 : 1 };
      if (failing.times < 3) throw e; // not confirmed to Telegram, so it comes again
      console.error('[telegram] a message was given up on:', e.message);
    }
    await TelegramBot.updateOne({ _id: 'bot' }, { offset: update.update_id + 1 });
  }
  await TelegramBot.updateOne({ _id: 'bot' }, { lastPollAt: new Date(), lastError: '' });
  return true;
}

export function startTelegram() {
  const loop = async () => {
    for (;;) {
      try {
        await sleep((await pollOnce()) ? 500 : 15_000);
      } catch (e) {
        await TelegramBot.updateOne({ _id: 'bot' }, { lastError: explain(e) }).catch(() => {});
        await sleep(15_000);
      }
    }
  };
  setTimeout(loop, 3_000).unref();
}

let busy = false;
/** Scheduler job: only the reading server processes, so files are stored by one server */
export async function processTelegram() {
  if (busy || !enabled()) return 0;
  busy = true;
  try {
    const bot = await TelegramBot.findById('bot').lean();
    return bot?.owner === ME && bot.leaseUntil > new Date() ? await processDue() : 0;
  } finally {
    busy = false;
  }
}

export const readerState = async () => {
  const bot = await TelegramBot.findById('bot').lean();
  const active = Boolean(bot?.leaseUntil > new Date());
  return { username: bot?.username, lastPollAt: bot?.lastPollAt, lastError: bot?.lastError, useAi: bot?.useAi !== false, here: active && bot.owner === ME, elsewhere: active && bot.owner !== ME };
};
