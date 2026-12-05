import { ApiError } from '../../utils/ApiError.js';
import { toE164, isEmail } from './recipients.js';

const MAX = 10;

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
  adminPhones: list(body.adminPhones, toE164, 'phone number'),
  adminEmails: list(body.adminEmails, (v) => (isEmail(v) ? v.toLowerCase() : null), 'email address'),
});
