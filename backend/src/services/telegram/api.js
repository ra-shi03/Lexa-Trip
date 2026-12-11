import { env } from '../../config/env.js';

/** Telegram Bot API (https://core.telegram.org/bots/api). The token is part of every address, so addresses are never logged. */
export class TelegramError extends Error {
  constructor(message, code) {
    super(String(message).replaceAll(env.telegram.token || '\0', '…'));
    this.code = code;
  }
}

export async function call(method, params = {}, { timeout = 20_000 } = {}) {
  if (!env.telegram.token) throw new TelegramError('The bot token is not set');
  let res;
  try {
    res = await fetch(`${env.telegram.apiBase}/bot${env.telegram.token}/${method}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(params), signal: AbortSignal.timeout(timeout),
    });
  } catch (e) {
    throw new TelegramError(`Telegram did not answer (${e.cause?.code || e.name})`);
  }
  const body = await res.json().catch(() => ({}));
  if (!body.ok) throw new TelegramError(body.description || `HTTP ${res.status}`, body.error_code || res.status);
  return body.result;
}

/** Bots can fetch files up to 20 MB */
export const MAX_FILE = 20 * 1024 * 1024;

export async function download(fileId) {
  const file = await call('getFile', { file_id: fileId });
  let res;
  try {
    res = await fetch(`${env.telegram.apiBase}/file/bot${env.telegram.token}/${file.file_path}`, { signal: AbortSignal.timeout(90_000) });
  } catch (e) {
    throw new TelegramError(`The file could not be downloaded (${e.cause?.code || e.name})`);
  }
  if (!res.ok) throw new TelegramError(`The file could not be downloaded (HTTP ${res.status})`, res.status);
  return { buffer: Buffer.from(await res.arrayBuffer()), path: file.file_path };
}
