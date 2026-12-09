import { env } from '../../config/env.js';
import { SendError } from './errors.js';

/**
 * WhatsApp provider: Bhash SMS (https://developer.bhashsms.com). Another provider = another file with the same
 * exports: configured, status, listTemplates, send, deliveryStatus.
 */
export const name = 'Bhash SMS';
const cfg = () => env.messaging.bhash;
export const configured = () => Boolean(cfg().apiKey && cfg().businessCode);

/** What the admin panel may show — never the key itself */
export const status = () => ({
  provider: name,
  configured: configured(),
  businessCode: cfg().businessCode || null,
  apiKey: cfg().apiKey ? `•••• ${cfg().apiKey.slice(-4)}` : null,
});

let token = null;
let tokenUntil = 0;

// errors raised before the request could reach the provider, so a retry can't send twice
const NOT_SENT = ['ENOTFOUND', 'ECONNREFUSED', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT', 'ENETUNREACH'];

async function request(path, init = {}) {
  let res;
  try {
    res = await fetch(cfg().base + path, { signal: AbortSignal.timeout(30_000), ...init });
  } catch (e) {
    throw new SendError(`Could not reach ${name}: ${e.cause?.code || e.message}`, NOT_SENT.includes(e.cause?.code) ? 'retry' : 'unknown');
  }
  const body = await res.json().catch(() => null);
  return { status: res.status, body };
}

const reason = ({ status: code, body }) => {
  const detail = Array.isArray(body?.detail) ? body.detail.map((d) => d.msg).join(', ') : body?.detail;
  return `${name} ${code}: ${body?.message || detail || 'no details'}`.slice(0, 300);
};

async function accessToken(fresh) {
  if (!fresh && token && Date.now() < tokenUntil) return token;
  let r;
  try {
    r = await request('/auth/v1/appAuthenticate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ apiKey: cfg().apiKey }) });
  } catch (e) {
    throw new SendError(e.message, 'retry'); // nothing was sent: this is only the login
  }
  if (!r.body?.content?.accessToken) throw new SendError(`Login failed. ${reason(r)}`, r.status >= 500 || r.status === 429 ? 'retry' : 'permanent');
  token = r.body.content.accessToken;
  tokenUntil = Date.now() + 8 * 60_000; // the provider expires it after 10 minutes
  return token;
}

async function authed(path, init = {}, again = true) {
  const t = await accessToken();
  const r = await request(path, { ...init, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` } });
  if (r.status === 401 && again) {
    token = null;
    return authed(path, init, false);
  }
  return r;
}

/** The provider returns at most 20 a page whatever size is asked for, so every page is read */
export async function listTemplates() {
  const all = [];
  for (let page = 1, pages = 1; page <= pages && page <= 25; page += 1) {
    const r = await authed(`/customer/api/v1/template/getAllApiTemplates?businessCode=${encodeURIComponent(cfg().businessCode)}&page=${page}&pageSize=20`);
    if (r.status !== 200 || !Array.isArray(r.body?.content)) throw new SendError(reason(r));
    all.push(...r.body.content);
    pages = r.body.pagination?.totalPages || 1;
  }
  return all.map((t) => ({
    code: t.templateCode, name: t.name, status: t.status, category: t.category, type: t.type, content: t.content,
    variables: new Set(String(t.content).match(/\{\{\d+\}\}/g)).size,
  }));
}

let known = null;
let knownUntil = 0;

/** Booking messages name their template; the provider's code for it is looked up (and approval checked) here */
async function codeFor(name) {
  if (!known || Date.now() > knownUntil || !known.some((t) => t.name === name)) {
    known = await listTemplates();
    knownUntil = Date.now() + 10 * 60_000;
  }
  const t = known.find((x) => x.name === name);
  if (!t) throw new SendError(`Template ${name} does not exist on the WhatsApp account`, 'permanent');
  if (t.status !== 'APPROVED') throw new SendError(`Template ${name} is not approved (${t.status})`, 'permanent');
  return t.code;
}

export async function send({ to, payload }) {
  let { templateCode } = payload;
  let { values } = payload;
  try {
    templateCode ||= await codeFor(payload.templateName);
  } catch (e) {
    // a newer wording that WhatsApp has not approved yet: send the older approved one instead
    if (payload.legacy && e.kind === 'permanent') {
      try {
        templateCode = await codeFor(payload.legacy.templateName);
        values = payload.legacy.values;
      } catch (again) {
        throw new SendError(again.message, again.kind === 'permanent' ? 'permanent' : 'retry');
      }
    } else {
      throw new SendError(e.message, e.kind === 'permanent' ? 'permanent' : 'retry'); // the message itself was not sent
    }
  }
  const r = await authed('/customer/api/v1/campaign/sendMessage', {
    method: 'POST',
    body: JSON.stringify({
      businessCode: cfg().businessCode,
      templateCode,
      mobileNumbers: to.replace(/^\+/, ''),
      values: (values || []).map((value, i) => ({ variable: String(i + 1), value: String(value) })),
      ...(payload.document ? { header: { type: 'DOCUMENT', value: payload.document } } : {}),
    }),
  });
  if (r.status === 200 && r.body?.success !== false) return { ref: r.body?.content?.requestCode };
  // a 5xx can arrive after the message was already taken
  const kind = r.status === 429 ? 'retry' : r.status >= 500 ? 'unknown' : 'permanent';
  throw new SendError(reason(r), kind);
}

export async function deliveryStatus(ref) {
  const r = await authed(`/customer/api/v1/campaign/apiRequestStatus?businessCode=${encodeURIComponent(cfg().businessCode)}&requestCode=${encodeURIComponent(ref)}`);
  if (r.status !== 200 || !r.body?.content?.status) throw new SendError(reason(r));
  return { status: r.body.content.status, error: r.body.content.errorMessage };
}
