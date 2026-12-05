import { ApiError } from '../../utils/ApiError.js';
import { toE164, isEmail } from './recipients.js';
import { BOOKING_EVENTS, ROLES } from './templates.js';

const MAX = 10;
/** Every switchable "event:role:channel" */
const RULES = new Set(Object.keys(BOOKING_EVENTS).flatMap((e) => ROLES.flatMap((r) => ['whatsapp', 'email'].map((c) => `${e}:${r}:${c}`))));

function list(values, clean, label) {
  const out = [...new Set((Array.isArray(values) ? values : []).map((v) => String(v).trim()).filter(Boolean).map((v) => {
    const ok = clean(v);
    if (!ok) throw ApiError.badRequest(`“${v}” is not a valid ${label}`);
    return ok;
  }))];
  if (out.length > MAX) throw ApiError.badRequest(`Add at most ${MAX} ${label}s`);
  return out;
}

export const cleanMessaging = (body = {}) => ({
  whatsapp: { enabled: body.whatsapp?.enabled !== false },
  email: { enabled: body.email?.enabled !== false },
  disabled: [...new Set(Array.isArray(body.disabled) ? body.disabled : [])].filter((k) => RULES.has(k)),
  adminPhones: list(body.adminPhones, toE164, 'phone number'),
  adminEmails: list(body.adminEmails, (v) => (isEmail(v) ? v.toLowerCase() : null), 'email address'),
});
