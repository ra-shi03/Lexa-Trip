import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { tokens, refreshSession } from './api';

/**
 * Socket.IO client — real-time push for the support chat (server: backend/src/services/socket.service.js).
 * One connection per audience ('user' | 'admin'), opened while at least one screen uses it.
 * Sending still goes through `api`; the socket only receives.
 *
 * The server drops the socket when the access token expires (or on restart): we renew the session
 * the same way `api` does and reconnect. Screens should re-fetch on `connect` to catch anything missed.
 */
const pool = {}; // role → { socket, users }

function create(role) {
  const socket = io(import.meta.env.VITE_API_URL || undefined, {
    path: '/api/v1/socket',
    transports: ['websocket'], // no long-polling → no sticky sessions needed behind cluster / Nginx
    autoConnect: false,
    reconnectionDelayMax: 10_000,
    auth: (cb) => cb({ token: tokens.get(role), role }),
  });
  const entry = { socket, users: 0 };
  let renewing = false;
  const reconnect = (renew) => {
    if (!entry.users || renewing || !tokens.get(role)) return;
    renewing = true;
    (renew ? refreshSession(role) : Promise.resolve())
      .then(() => setTimeout(() => { if (entry.users && !socket.connected) socket.connect(); }, 500 + Math.random() * 1500))
      .catch(() => {}) // session really ended — api's 401 handling signs the user out
      .finally(() => { renewing = false; });
  };
  // auth rejections are not retried automatically by socket.io
  socket.on('connect_error', (e) => { if (e.message === 'TOKEN_EXPIRED') reconnect(true); });
  socket.on('session:expired', () => reconnect(true));
  socket.on('disconnect', (reason) => { if (reason === 'io server disconnect') reconnect(false); }); // restart / deploy
  return entry;
}

function acquire(role) {
  const entry = (pool[role] ||= create(role));
  entry.users += 1;
  if (!entry.socket.connected && tokens.get(role)) entry.socket.connect();
  return entry.socket;
}

function release(role) {
  const entry = pool[role];
  if (!entry) return;
  entry.users = Math.max(0, entry.users - 1);
  if (!entry.users) entry.socket.disconnect();
}

/**
 * Listen to socket events while the component is mounted.
 *   const live = useSocket('user', { 'support:ticket': (t) => …, connect: () => refetch() });
 * Returns whether the socket is connected (use it to fall back to polling).
 */
export function useSocket(role, handlers, enabled = true) {
  const ref = useRef(handlers);
  ref.current = handlers;
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    if (!enabled) return undefined;
    const socket = acquire(role);
    const events = Object.keys(ref.current);
    const bound = Object.fromEntries(events.map((ev) => [ev, (...args) => ref.current[ev]?.(...args)]));
    const up = () => setConnected(true);
    const down = () => setConnected(false);
    socket.on('connect', up);
    socket.on('disconnect', down);
    events.forEach((ev) => socket.on(ev, bound[ev]));
    setConnected(socket.connected);
    return () => {
      socket.off('connect', up);
      socket.off('disconnect', down);
      events.forEach((ev) => socket.off(ev, bound[ev]));
      release(role);
    };
    // handler names are fixed per screen; the latest handler bodies are read through the ref
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [role, enabled]);

  return connected;
}
