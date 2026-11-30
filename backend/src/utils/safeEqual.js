import crypto from 'node:crypto';

/** Compares a received secret without leaking, through timing, how much of it was right */
export function safeEqual(received, expected) {
  const hash = (v) => crypto.createHash('sha256').update(String(v ?? '')).digest();
  return crypto.timingSafeEqual(hash(received), hash(expected));
}
