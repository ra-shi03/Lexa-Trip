import nodemailer from 'nodemailer';
import { env, onEnvChange } from '../../config/env.js';
import { Notification } from '../../models/Misc.js';
import { sendPush } from '../push.service.js';

import { formatDay, formatDateTime } from '../../utils/clock.js';
let transporter = null;
onEnvChange(() => { transporter = null; });
function mailer() {
  if (!env.smtp.host) return null;
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: env.smtp.host,
      port: env.smtp.port,
      secure: env.smtp.port === 465,
      auth: env.smtp.user ? { user: env.smtp.user, pass: env.smtp.pass } : undefined,
    });
  }
  return transporter;
}

export async function sendEmail({ to, subject, html }) {
  if (!to) return;
  const t = mailer();
  if (!t) {
    console.log(`[email:console] → ${to} | ${subject}`);
    return;
  }
  try {
    await t.sendMail({ from: env.smtp.from, to, subject, html });
  } catch (e) {
    console.error('[email] failed', e.message);
  }
}

/** Alerts that must not be missed: they stay on screen until tapped (the device's own sound plays for every alert) */
const URGENT = new Set(['wallet_low', 'supplier_wait', 'payment_failed']);
/** Alerts with their own ring while the panel is open (public/serious-strike-533.mp3, opening-message-tone.mp3): see lib/sound.js */
const RING = new Set(['wallet_low', 'new_booking']);

/** Where tapping the push takes the recipient */
const linkFor = (type, data) => {
  if (data?.link && String(data.link).startsWith('/')) return data.link; // the sender says exactly where it should open
  if (type === 'user') return data?.bookingId ? `/booking/${data.bookingId}` : '/account/notifications';
  return data?.bookingId ? `/${type}/bookings` : `/${type}/notifications`;
};

/** In-app notification + push to the recipient's devices (+ optional email). */
export async function notify({ recipientType, recipient, title, body, type, data, email, masterOnly }) {
  // data.link (a path on this site) is where tapping the alert opens; it is kept with the in-app notification too
  await Notification.create({ recipientType, recipient, title, body, type, data, ...(masterOnly && { masterOnly: true }) }).catch(() => {});
  // not awaited: a slow push service must never delay a booking
  sendPush({ recipientType, recipient, title, body, link: linkFor(recipientType, data), urgent: URGENT.has(type), ring: RING.has(type), masterOnly }).catch((e) => console.error('[push]', e.message));
  if (email) await sendEmail({ to: email, subject: title, html: `<p>${body}</p>` });
}

export function bookingEmailHtml(b, { seller = '', support = '' } = {}) {
  const safe = (v) => String(v).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const amount = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(b.pricing.totalAmount);
  const lines =
    b.type === 'hotel'
      ? `<p><b>${b.snapshot?.propertyName}</b> — ${b.snapshot?.roomName}<br/>Check-in ${formatDay(b.checkIn)} · Check-out ${formatDay(b.checkOut)}<br/>${b.rooms} room(s), ${b.guests?.adults} adult(s)</p>`
      : `<p>${b.trip?.from} → ${b.trip?.to}<br/>${b.trip?.operator || b.trip?.airline || ''} · ${formatDateTime(b.trip?.departure)}<br/>PNR: ${b.pnr || '-'}</p>`;
  return `<div style="font-family:Arial,sans-serif;color:#14213D">
    <h2 style="color:#F26B1D">Booking confirmed</h2>
    <p>Booking ID: <b>${b.bookingCode}</b></p>${lines}<p>${b.paymentMethod === 'at_property' ? 'To pay at the property' : 'Total paid'}: <b>${amount}</b></p>
    <p>Thank you for choosing LexaTrip — Book. Explore. Repeat.</p>
    ${support ? `<p>Need help? ${safe(support)}</p>` : ''}${seller ? `<p style="font-size:12px;color:#5B6478">${safe(seller)}</p>` : ''}</div>`;
}
