import { SupportTicket } from '../models/Misc.js';
import { emitTo, ROOMS } from './socket.service.js';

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
