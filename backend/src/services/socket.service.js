import cluster from 'node:cluster';
import { Server } from 'socket.io';
import { env } from '../config/env.js';
import { accountFromToken } from '../middlewares/auth.js';
import { verifyAccessToken } from './token.service.js';

/**
 * Socket.IO — real-time push for the support chat (guest ⇄ support team).
 * Writes still go through the REST API (validation, rate limits, notifications); sockets only push the result.
 *
 * Path `/api/v1/socket`, WebSocket transport only → no sticky sessions needed, so it works with CLUSTER_WORKERS.
 * Fan-out: single process → direct; cluster workers → relayed through the primary (server.js, `__ltSocket`).
 * Several servers → add @socket.io/redis-adapter (docs/SECURITY-AND-SCALING.md).
 *
 * Rooms:  user:<id>  → that guest's tickets       support → admins with the `support` permission
 * Auth:   handshake `auth: { token, role }` (the access JWT). The socket is dropped when the token expires;
 *         the client refreshes the session and reconnects, so a blocked account loses the stream within 15 min.
 */
export const SOCKET_PATH = '/api/v1/socket';
export const ROOMS = { user: (id) => `user:${id}`, support: 'support' };

let io = null;

const canSupport = (admin) => admin.role === 'master' || admin.permissions?.includes('support');

export function attachSocket(server) {
  io = new Server(server, {
    path: SOCKET_PATH,
    transports: ['websocket'],
    serveClient: false,
    maxHttpBufferSize: 10_000, // clients only listen; nothing large is ever sent up
    cors: { origin: (origin, cb) => cb(null, !origin || env.clientOrigins.includes(origin)), credentials: true },
  });

  io.use(async (socket, next) => {
    const { token, role } = socket.handshake.auth || {};
    if (typeof token !== 'string' || !['user', 'admin'].includes(role)) return next(new Error('UNAUTHORIZED'));
    try {
      const account = await accountFromToken(token, role);
      if (!account) return next(new Error('UNAUTHORIZED'));
      if (role === 'admin' && !canSupport(account)) return next(new Error('FORBIDDEN'));
      socket.data = { role, id: String(account._id), exp: verifyAccessToken(token, role).exp };
      return next();
    } catch (e) {
      return next(new Error(e.details?.code || 'UNAUTHORIZED')); // TOKEN_EXPIRED → client refreshes and retries
    }
  });

  io.on('connection', (socket) => {
    const { role, id, exp } = socket.data;
    socket.join(role === 'admin' ? ROOMS.support : ROOMS.user(id));
    // the stream lives only as long as the access token
    const ms = exp * 1000 - Date.now();
    const timer = setTimeout(() => { socket.emit('session:expired'); socket.disconnect(true); }, Math.max(ms, 0));
    socket.on('disconnect', () => clearTimeout(timer));
  });
  return io;
}

/** Graceful shutdown: drop every socket (clients reconnect to another worker/instance). */
export function closeSockets() {
  io?.disconnectSockets(true);
}

const deliver = ({ room, event, data }) => io?.to(room).emit(event, data);
if (cluster.isWorker) process.on('message', (m) => { if (m?.__ltSocket) deliver(m.__ltSocket); });

/** Emit to a room on every worker of this server. */
export function emitTo(room, event, data) {
  const msg = { room, event, data };
  if (cluster.isWorker && process.send) process.send({ __ltSocket: msg }); // primary relays to every worker, including this one
  else deliver(msg);
}
