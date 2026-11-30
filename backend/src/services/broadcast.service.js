import Broadcast, { AUDIENCES } from '../models/Broadcast.js';
import User from '../models/User.js';
import Vendor from '../models/Vendor.js';
import PushToken from '../models/PushToken.js';
import { Notification } from '../models/Misc.js';
import { pushToDevices } from './push.service.js';
import { ApiError } from '../utils/ApiError.js';

const BATCH = 500;
const text = (v) => String(v || '').replace(/\r\n/g, '\n').trim();
const chunks = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, i * size + size));

// who each kind of account is: blocked guests and rejected / suspended vendors get nothing
const GROUPS = {
  users: { type: 'user', link: '/account/notifications', ids: () => User.find({ status: 'active' }).distinct('_id') },
  vendors: { type: 'vendor', link: '/vendor/notifications', ids: () => Vendor.find({ status: { $in: ['pending', 'approved'] } }).distinct('_id') },
};
const groupsOf = (audience) => (audience === 'all' ? ['users', 'vendors'] : [audience]);

export async function audienceSizes() {
  const [users, vendors] = await Promise.all([GROUPS.users.ids(), GROUPS.vendors.ids()]);
  return { users: users.length, vendors: vendors.length, all: users.length + vendors.length };
}

async function deliver(broadcast) {
  const counts = { users: 0, vendors: 0, pushed: 0, pushFailed: 0 };
  try {
    for (const key of groupsOf(broadcast.audience)) {
      const group = GROUPS[key];
      for (const ids of chunks(await group.ids(), BATCH)) {
        await Notification.insertMany(ids.map((recipient) => ({ recipientType: group.type, recipient, title: broadcast.title, body: broadcast.message, type: 'broadcast', data: { broadcastId: broadcast._id } })), { ordered: false });
        counts[key] += ids.length;
        // push is a bonus on top of the in-app message: its failure doesn't fail the broadcast
        const devices = await PushToken.find({ recipientType: group.type, recipient: { $in: ids } }).lean();
        const result = await pushToDevices(devices, { title: broadcast.title, body: broadcast.message, link: group.link });
        counts.pushed += result.sent;
        counts.pushFailed += result.failedCount;
      }
    }
    broadcast.set({ ...counts, status: 'sent' });
  } catch (e) {
    console.error('[broadcast]', e.message);
    broadcast.set({ ...counts, status: 'failed', error: e.message });
  }
  await broadcast.save();
}

/** Records the broadcast and delivers it in the background, so a large audience never times the request out. */
export async function sendBroadcast(input, sentBy) {
  const title = text(input.title);
  const message = text(input.message);
  const audience = input.audience;
  if (title.length < 3 || title.length > 80) throw ApiError.badRequest('Enter a title of 3 to 80 characters');
  if (message.length < 3 || message.length > 500) throw ApiError.badRequest('Enter a message of 3 to 500 characters');
  if (!AUDIENCES.includes(audience)) throw ApiError.badRequest('Choose who should receive it');
  // a double click or retry must not notify everyone twice
  if (await Broadcast.exists({ title, message, audience, status: { $ne: 'failed' }, createdAt: { $gt: new Date(Date.now() - 60_000) } })) {
    throw ApiError.conflict('This exact message was just sent');
  }
  const broadcast = await Broadcast.create({ title, message, audience, sentBy });
  deliver(broadcast).catch((e) => console.error('[broadcast]', e.message));
  return broadcast.toObject();
}

export const listBroadcasts = () => Broadcast.find().sort({ createdAt: -1 }).limit(100).lean();

/** Takes it out of everyone's notification list. A push already shown on a phone can't be recalled. */
export async function deleteBroadcast(id) {
  const broadcast = await Broadcast.findById(id);
  if (!broadcast) throw ApiError.notFound('Broadcast not found');
  if (broadcast.status === 'sending' && broadcast.createdAt > new Date(Date.now() - 10 * 60_000)) throw ApiError.conflict('It is still being sent — try again shortly');
  await Notification.deleteMany({ 'data.broadcastId': broadcast._id });
  await broadcast.deleteOne();
}
