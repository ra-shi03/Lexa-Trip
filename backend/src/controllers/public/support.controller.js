import { z } from 'zod';
import { SupportTicket } from '../../models/Misc.js';
import { pushTicket, alertSupportTeam } from '../../services/support.service.js';
import { created } from '../../utils/response.js';

export const schemas = {
  request: z.object({
    name: z.string().trim().min(2, 'Enter your name').max(80),
    phone: z.string().trim().regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit mobile number'),
    email: z.union([z.literal(''), z.string().trim().email('Enter a valid email address').max(120)]).optional(),
    bookingCode: z.string().trim().max(40).optional(),
    subject: z.string().trim().min(3).max(150),
    message: z.string().trim().min(3).max(3000),
  }),
};

/** A support request from someone who is not signed in: the team answers by phone or email. */
export async function createGuestTicket(req, res) {
  const { name, phone, email, bookingCode, subject, message } = req.body;
  const t = await SupportTicket.create({ contact: { name, phone, email, bookingCode }, subject, messages: [{ from: 'user', text: message }] });
  // nothing about the ticket goes back: the sender has no account to read it with
  created(res, null, 'Support request received');
  pushTicket(t._id);
  alertSupportTeam(t._id);
}
