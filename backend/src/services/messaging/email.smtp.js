import dns from 'node:dns/promises';
import net from 'node:net';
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

// ── can this address receive mail at all? ──
// Gmail accepts a message for any address and reports a failure much later in the sender's inbox (as a bounce), so the
// queue would show "sent". A domain with no mail server is found here instead and the reason is written on the message.
const domains = new Map(); // domain → { problem, until }
const DOMAIN_MS = 30 * 60000;

const canConnect = (host) => new Promise((resolve) => {
  const socket = net.connect({ host, port: 25, timeout: 4000 });
  socket.once('connect', () => { socket.destroy(); resolve(true); });
  socket.once('timeout', () => { socket.destroy(); resolve(false); });
  socket.once('error', () => resolve(false));
});

async function domainProblem(domain) {
  try {
    const mx = await dns.resolveMx(domain).catch((e) => (['ENODATA', 'ENOTFOUND'].includes(e.code) ? [] : Promise.reject(e)));
    if (mx.length) return null;
    // no MX: mail goes to the domain's own address, if something answers there
    const hosts = await dns.resolve4(domain).catch((e) => (['ENODATA', 'ENOTFOUND'].includes(e.code) ? [] : Promise.reject(e)));
    if (!hosts.length) return `The domain "${domain}" does not exist or has no mail server, so email to it cannot be delivered. Check the spelling of the address.`;
    if (await canConnect(hosts[0])) return null;
    return `The domain "${domain}" has no mail server set up (no MX record, and nothing answers for mail at ${hosts[0]}), so email to @${domain} addresses cannot be delivered. Use an address on a working mail service, or set up email for ${domain}.`;
  } catch {
    return null; // our own DNS trouble is not a reason to refuse an address
  }
}

async function recipientProblem(to) {
  const domain = String(Array.isArray(to) ? to[0] : to).split(',')[0].trim().split('@').pop().toLowerCase();
  if (!domain || !domain.includes('.')) return `"${to}" is not a valid email address.`;
  const known = domains.get(domain);
  if (known && known.until > Date.now()) return known.problem;
  const problem = await domainProblem(domain);
  if (domains.size > 500) domains.clear();
  domains.set(domain, { problem, until: Date.now() + DOMAIN_MS });
  return problem;
}

/** The mail server's refusal in plain words (the raw text is hard to read) */
function plainReason(e) {
  const text = String(e.response || e.message || '');
  if (e.code === 'EAUTH') return `The email account was refused the login (wrong user or password in Email settings). ${text.slice(0, 120)}`;
  if (/5\.1\.1|user unknown|no such user|mailbox unavailable|does not exist/i.test(text)) return `This email address does not exist: the mailbox was not found. ${text.slice(0, 120)}`;
  if (/5\.7\.|spam|blocked|blacklist|policy/i.test(text)) return `The receiving mail server blocked the message as spam or by policy. ${text.slice(0, 120)}`;
  if (/5\.2\.2|mailbox full|quota/i.test(text)) return `The mailbox is full and cannot take new mail. ${text.slice(0, 120)}`;
  if (e.code === 'ETIMEDOUT' || e.code === 'ESOCKET' || e.command === 'CONN') return `Could not connect to the email server (${env.smtp.host}:${env.smtp.port}). It will be tried again.`;
  return text.slice(0, 300);
}

export async function send({ to, payload }) {
  const problem = await recipientProblem(to);
  if (problem) throw new SendError(problem, 'permanent');
  try {
    const info = await mailer().sendMail({ from: env.smtp.from, replyTo: env.smtp.replyTo || undefined, to, subject: payload.subject, html: payload.html, attachments: payload.attachments });
    return { ref: info.messageId };
  } catch (e) {
    let kind = 'unknown';
    if (e.responseCode >= 500 || e.code === 'EAUTH') kind = 'permanent';
    else if (e.responseCode >= 400 || e.command === 'CONN' || ['ECONNECTION', 'EDNS'].includes(e.code)) kind = 'retry';
    throw new SendError(plainReason(e), kind);
  }
}
