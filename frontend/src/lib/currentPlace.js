import { useCallback, useEffect, useState } from 'react';
import { api } from './api';

/**
 * The guest's current city for the app header: device GPS → POST /me/location (Google reverse geocoding on the
 * server, so the Maps key never reaches the browser) → { city, state }. Cached 30 min so Home doesn't re-ask.
 * status: 'idle' | 'locating' | 'done' | 'denied' | 'error'
 */
const KEY = 'lt_place';
const FRESH_MS = 30 * 60_000;
const readCache = () => { try { const c = JSON.parse(localStorage.getItem(KEY)); return c && Date.now() - c.at < FRESH_MS ? c : null; } catch { return null; } };

const position = () => new Promise((resolve, reject) => {
  if (!navigator.geolocation) { reject(Object.assign(new Error('unsupported'), { code: 0 })); return; }
  navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: false, timeout: 12_000, maximumAge: 10 * 60_000 });
});

export function useCurrentPlace(enabled = true) {
  const [place, setPlace] = useState(readCache);
  const [status, setStatus] = useState(() => (readCache() ? 'done' : 'idle'));

  const locate = useCallback(async ({ force = false } = {}) => {
    if (!force && readCache()) return;
    // already blocked → don't nag with a prompt that can't appear
    const perm = await navigator.permissions?.query({ name: 'geolocation' }).catch(() => null);
    if (perm?.state === 'denied') { setStatus('denied'); return; }
    setStatus('locating');
    try {
      const { coords } = await position();
      const { data } = await api.post('/me/location', { lat: +coords.latitude.toFixed(4), lng: +coords.longitude.toFixed(4) });
      if (!data?.city && !data?.state) throw new Error('No place found');
      const next = { city: data.city, state: data.state, at: Date.now() };
      try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* storage unavailable */ }
      setPlace(next);
      setStatus('done');
    } catch (e) {
      setStatus(e?.code === 1 ? 'denied' : 'error'); // 1 = PERMISSION_DENIED
    }
  }, []);

  useEffect(() => { if (enabled) locate(); }, [enabled, locate]);

  const label = place ? [place.city, place.state].filter((v, i, a) => v && a.indexOf(v) === i).join(', ') : '';
  return { label, status, refresh: () => locate({ force: true }) };
}
