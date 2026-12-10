import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import Otp from '../models/Otp.js';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';
import { sendOtpSms } from './sms.service.js';

const OTP_TTL_MIN = 5;
const MAX_ATTEMPTS = 5;

export async function sendOtp(phone) {
  const recent = await Otp.findOne({ phone, createdAt: { $gt: new Date(Date.now() - 30_000) } });
  if (recent) throw new ApiError(429, 'Please wait 30 seconds before requesting another OTP');

  const useDev = env.otpProvider === 'console';
  const code = useDev ? env.devOtp : String(crypto.randomInt(100000, 999999));
  await Otp.deleteMany({ phone });
  await Otp.create({ phone, codeHash: await bcrypt.hash(code, 8), expiresAt: new Date(Date.now() + OTP_TTL_MIN * 60_000) });
  if (useDev) {
    console.log(`[otp:console] ${phone} → ${code}`);
  } else {
    try {
      await sendOtpSms(phone, code, OTP_TTL_MIN);
    } catch (e) {
      await Otp.deleteMany({ phone }); // nothing was sent: don't make them wait to try again
      throw e;
    }
  }
  return { expiresInSec: OTP_TTL_MIN * 60, devOtp: useDev && !env.isProd ? code : undefined };
}

export async function verifyOtp(phone, code) {
  const otp = await Otp.findOne({ phone }).sort({ createdAt: -1 });
  if (!otp || otp.expiresAt < new Date()) throw ApiError.badRequest('OTP expired. Please request a new one.');
  if (otp.attempts >= MAX_ATTEMPTS) throw new ApiError(429, 'Too many attempts. Please request a new OTP.');
  const okCode = await bcrypt.compare(String(code), otp.codeHash);
  if (!okCode) {
    otp.attempts += 1;
    await otp.save();
    throw ApiError.badRequest('Incorrect OTP');
  }
  await Otp.deleteMany({ phone });
  return true;
}
