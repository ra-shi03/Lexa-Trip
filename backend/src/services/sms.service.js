import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';
import { getSettings } from './settings.service.js';

/**
 * Login OTP by SMS. Sent through SMS India Hub unless USE_DEFAULT_OTP is on (see otp.service.js).
 * Indian numbers need a DLT-approved template.
 */

const TIMEOUT_MS = 15_000; // longer than the relay's own 12 s

/** Guests type a 10-digit Indian number; a longer one already carries its country code */
const international = (phone) => {
  const digits = String(phone).replace(/\D/g, '');
  return digits.length === 10 ? `91${digits}` : digits;
};

/** DLT marks the blanks ##var## or {#var#} */
const BLANK = /##var##|\{#var#\}/g;

/** The last blank takes the code; any before it take the app's name */
export function fillTemplate(template, code, appName) {
  let left = template.match(BLANK)?.length || 0;
  return template.replace(BLANK, () => (--left ? appName : code));
}

const PROVIDERS = {
  smsindiahub: {
    // the approved DLT text is pasted into the settings as it is
    ready: () => {
      const { apiKey, senderId, templateId, message } = env.smsindiahub;
      return apiKey && senderId && templateId && message.match(BLANK);
    },
    async send(phone, code) {
      const { url, apiKey, senderId, templateId, peId, message } = env.smsindiahub;
      const { brand } = await getSettings();
      const query = new URLSearchParams({
        APIKey: apiKey, senderid: senderId, channel: 'Trans', DCS: '0', flashsms: '0',
        number: international(phone), text: fillTemplate(message, code, brand.appName), DLTTemplateId: templateId,
        ...(peId && { PEId: peId }),
      });
      const res = await fetch(new URL(`/api/mt/SendSMS?${query}`, url), { signal: AbortSignal.timeout(TIMEOUT_MS) });
      const body = await res.json().catch(() => ({}));
      // refusals come back as 200 with an error code; '000' is the only success
      if (!res.ok || body.ErrorCode !== '000') throw new Error(body.ErrorMessage ? `${body.ErrorCode} ${body.ErrorMessage}` : `HTTP ${res.status}`);
    },
  },
};

/** Throws a message fit for the guest; the provider's reason stays in the server log */
export async function sendOtpSms(phone, code, minutes) {
  const provider = PROVIDERS[env.otpProvider];
  try {
    if (!provider) throw new Error('no SMS provider');
    if (!provider.ready()) throw new Error('keys are missing (Admin → Developer → Env management)');
    await provider.send(phone, code, minutes);
  } catch (e) {
    console.error(`[otp:smsindiahub] not sent: ${e.message}`);
    throw new ApiError(502, 'We could not send the OTP right now. Please try again in a moment.');
  }
}
