import nodemailer from 'nodemailer';
import { env, onEnvChange } from '../../config/env.js';
import { SendError } from './errors.js';

/** Email provider: any SMTP service (SES, Zoho, Brevo …). Same shape as the WhatsApp provider. */
export const name = 'SMTP';
export const configured = () => Boolean(env.smtp.host);
export const status = () => ({
  provider: name,
  configured: configured(),
  host: env.smtp.host || null,
  from: env.smtp.from,
  replyTo: env.smtp.replyTo || null,
});

let transporter = null;
onEnvChange(() => { transporter = null; });
const mailer = () => {
  transporter ||= nodemailer.createTransport({
    host: env.smtp.host,
    port: env.smtp.port,
    secure: env.smtp.port === 465,
    auth: env.smtp.user ? { user: env.smtp.user, pass: env.smtp.pass } : undefined,
    connectionTimeout: 20_000,
    socketTimeout: 30_000,
  });
  return transporter;
};

export async function send({ to, payload }) {
  try {
    const info = await mailer().sendMail({ from: env.smtp.from, replyTo: env.smtp.replyTo || undefined, to, subject: payload.subject, html: payload.html, attachments: payload.attachments });
    return { ref: info.messageId };
  } catch (e) {
    let kind = 'unknown';
    if (e.responseCode >= 500 || e.code === 'EAUTH') kind = 'permanent';
    else if (e.responseCode >= 400 || e.command === 'CONN' || ['ECONNECTION', 'EDNS'].includes(e.code)) kind = 'retry';
    throw new SendError(String(e.message).slice(0, 300), kind);
  }
}
