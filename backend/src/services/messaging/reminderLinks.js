import crypto from 'node:crypto';
import { env } from '../../config/env.js';
import { safeEqual } from '../../utils/safeEqual.js';

/** "Stop these reminders" link in the email: works without signing in, only for that guest */
const sign = (userId) => crypto.createHmac('sha256', env.jwtSecret).update(`stop-reminders:${userId}`).digest('hex');

export const stopLink = (userId) => `${env.messaging.publicUrl}/api/v1/public/reminders/stop?u=${userId}&sig=${sign(userId)}`;
export const validStopLink = (userId, sig) => /^[a-f0-9]{24}$/.test(String(userId)) && safeEqual(String(sig || ''), sign(userId));
