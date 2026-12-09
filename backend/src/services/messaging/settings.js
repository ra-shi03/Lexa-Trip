import { ApiError } from '../../utils/ApiError.js';
import { toE164, isEmail } from './recipients.js';
import { EVENTS } from './templates.js';

const MAX = 10;
/** Every switchable "event:role:channel" */
const RULES = new Set(Object.entries(EVENTS).flatMap(([e, { roles }]) => roles.flatMap((r) => ['whatsapp', 'email'].map((c) => `${e}:${r}:${c}`))));

function list(values, clean, label) {
  const out = [...new Set((Array.isArray(values) ? values : []).map((v) => String(v).trim()).filter(Boolean).map((v) => {
    const ok = clean(v);
    if (!ok) throw ApiError.badRequest(`“${v}” is not a valid ${label}`);
    return ok;
  }))];
  if (out.length > MAX) throw ApiError.badRequest(`Add at most ${MAX} ${label}s`);
  return out;
}

function whole(value, fallback, min, max, label) {
  const n = value === undefined || value === '' ? fallback : Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw ApiError.badRequest(`${label} must be a whole number from ${min} to ${max}`);
  return n;
}

function cleanAbandoned(a = {}) {
  const out = {
    enabled: a.enabled === true,
    delayMinutes: whole(a.delayMinutes, 45, 15, 720, 'Reminder delay (minutes)'),
    quietFrom: whole(a.quietFrom, 21, 0, 23, 'Quiet hours start'),
    quietTo: whole(a.quietTo, 9, 0, 23, 'Quiet hours end'),
  };
  if (out.quietFrom === out.quietTo) throw ApiError.badRequest('Quiet hours must start and end at different times');
  return out;
}

export const cleanMessaging = (body = {}) => ({
  testMode: body.testMode === true, // real sending is the default; only an explicit "on" holds messages back
  whatsapp: { enabled: body.whatsapp?.enabled !== false },
  email: { enabled: body.email?.enabled !== false },
  abandoned: cleanAbandoned(body.abandoned),
  disabled: [...new Set(Array.isArray(body.disabled) ? body.disabled : [])].filter((k) => RULES.has(k)),
  adminPhones: list(body.adminPhones, toE164, 'phone number'),
  adminEmails: list(body.adminEmails, (v) => (isEmail(v) ? v.toLowerCase() : null), 'email address'),
});
