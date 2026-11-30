import { sendBroadcast, listBroadcasts, deleteBroadcast, audienceSizes } from '../../services/broadcast.service.js';
import { pushConfigured } from '../../services/push.service.js';
import { audit } from '../../services/audit.service.js';
import { ok, created } from '../../utils/response.js';

export async function broadcasts(_req, res) {
  const [items, sizes] = await Promise.all([listBroadcasts(), audienceSizes()]);
  ok(res, { items, sizes, pushReady: Boolean(pushConfigured()) });
}
export async function send(req, res) {
  const broadcast = await sendBroadcast(req.body, req.admin.name || req.admin.email);
  audit(req, 'broadcast.send', 'Broadcast', broadcast._id, { audience: broadcast.audience, title: broadcast.title });
  created(res, broadcast, 'Broadcast is being sent');
}
export async function remove(req, res) {
  await deleteBroadcast(req.params.id);
  audit(req, 'broadcast.delete', 'Broadcast', req.params.id);
  ok(res, null, undefined, 'Broadcast deleted');
}
