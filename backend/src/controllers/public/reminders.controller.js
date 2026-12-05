import User from '../../models/User.js';
import { setConsent } from '../../services/messaging/abandoned.js';
import { validStopLink } from '../../services/messaging/reminderLinks.js';
import { ApiError } from '../../utils/ApiError.js';

const html = (res, body) => res.set('Cache-Control', 'no-store').type('html').send(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Reminder emails</title>
<body style="font-family:Arial,sans-serif;color:#14213D;max-width:420px;margin:60px auto;padding:0 20px;text-align:center">${body}</body></html>`);

function check(req) {
  if (!validStopLink(req.query.u, req.query.sig)) throw ApiError.forbidden('This link is not valid');
}

/** Opening the link changes nothing (mail scanners open links); the button does */
export function page(req, res) {
  check(req);
  html(res, `<h2>Stop reminder emails?</h2><p>Messages about your bookings will still reach you.</p>
<form method="post" action="?u=${encodeURIComponent(req.query.u)}&amp;sig=${encodeURIComponent(req.query.sig)}"><button style="background:#F26B1D;color:#fff;border:0;border-radius:6px;padding:12px 22px;font-size:16px">Stop these emails</button></form>`);
}

export async function stop(req, res) {
  check(req);
  const user = await User.findById(req.query.u);
  if (user && user.status === 'active') await setConsent(user, { email: false }, 'email_link');
  html(res, '<h2>Done</h2><p>You will not get reminder emails any more.</p>');
}
