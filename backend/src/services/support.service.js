import { SupportTicket } from '../models/Misc.js';
import { emitTo, ROOMS } from './socket.service.js';
import { notify } from './notification/notification.service.js';

/** The support team's bell + browser push for a new request, or a guest's new message on one. Never throws. */
export async function alertSupportTeam(ticketId, reply = false) {
  try {
    const t = await SupportTicket.findById(ticketId).select('subject contact user messages').lean();
    if (!t) return;
    const last = t.messages?.[t.messages.length - 1]?.text || '';
    await notify({ recipientType: 'admin', title: reply ? 'New reply on a support request' : 'New support request', body: `${t.subject || 'Support'}${last ? ` · ${last.slice(0, 90)}` : ''}`, type: 'support', data: { ticketId: t._id, link: '/admin/support' } });
  } catch (e) { console.error('[support alert]', e.message); }
}

/**
 * Pushes the latest state of a ticket over Socket.IO (`support:ticket`):
 * the guest gets it shaped like GET /me/support, the support team like GET /admin/support.
 * Best effort — the REST response has already been sent, and screens re-fetch on reconnect.
 */
export async function pushTicket(ticketId) {
  try {
    const [forUser, forAdmin] = await Promise.all([
      SupportTicket.findById(ticketId).populate('booking', 'bookingCode type').lean(),
      SupportTicket.findById(ticketId).populate('user', 'name phone').populate('booking', 'bookingCode type').lean(),
    ]);
    if (!forAdmin) return;
    const plain = (doc) => JSON.parse(JSON.stringify(doc)); // ObjectIds/Dates → strings, safe for cluster IPC
    if (forUser.user) emitTo(ROOMS.user(String(forUser.user)), 'support:ticket', plain(forUser));
    emitTo(ROOMS.support, 'support:ticket', plain(forAdmin));
  } catch (e) {
    console.error('[socket] support push failed', e.message);
  }
}
