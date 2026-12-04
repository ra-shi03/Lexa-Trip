import { useCallback, useEffect, useState } from 'react';
import { api } from './api';

/**
 * The guest's CURRENT address for the app header ("121, Badi Bhamori, Vijaynagar, Indore"; area + city as fallback).
 *  1. A precise GPS fix: phones often answer first with a rough network guess (±1–3 km), so we watch the position
 *     for up to 8 s and keep the most accurate reading (stopping early once it's within 50 m).
 *  2. POST /me/location → Google reverse geocoding on the server (the Maps key never reaches the browser)
 *     → { area, city, state }.
 *  3. Every Home visit shows the last known place at once and refreshes it in the background; Google is only asked
 *     again when the guest has moved more than ~30 m (or the saved place is a day old).
 * status: 'idle' | 'locating' | 'done' | 'denied' | 'error'
 */
const KEY = 'lt_place_v4'; // v4 = with street address (older entries are ignored)
const RECHECK_MS = 2 * 60_000; // re-read GPS at most every 2 minutes
const KEEP_MS = 24 * 3_600_000; // a saved place older than a day is looked up again even if we haven't moved
const MOVED_M = 30; // moved further than this (≈ next building) → ask Google again
const GOOD_ACCURACY_M = 25; // house-level fix → stop waiting
const WATCH_MS = 10_000;

const read = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
const save = (p) => { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* storage unavailable */ } };
try { ['lt_place', 'lt_place_v2', 'lt_place_v3'].forEach((k) => localStorage.removeItem(k)); } catch { /* ignore */ }

/** metres between two coordinates */
function distance(a, b) {
  const r = (d) => (d * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}

/** The most accurate reading within WATCH_MS (resolves early once it's within GOOD_ACCURACY_M) */
function precisePosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) { reject(Object.assign(new Error('unsupported'), { code: 0 })); return; }
    let best = null;
    let id = null;
    const finish = (err) => {
      if (id !== null) navigator.geolocation.clearWatch(id);
      clearTimeout(timer);
      if (best) resolve(best); else reject(err || Object.assign(new Error('timeout'), { code: 3 }));
    };
    const timer = setTimeout(() => finish(), WATCH_MS);
    id = navigator.geolocation.watchPosition(
      (pos) => {
        if (!best || pos.coords.accuracy < best.coords.accuracy) best = pos;
        if (pos.coords.accuracy <= GOOD_ACCURACY_M) finish();
      },
      (err) => { if (err.code === 1 || !best) finish(err); }, // denied → stop; other errors keep waiting for a reading
      { enableHighAccuracy: true, maximumAge: 0, timeout: WATCH_MS },
    );
  });
}

let inflight = null; // one GPS read + lookup at a time, shared by every caller

export function useCurrentPlace(enabled = true) {
  const [place, setPlace] = useState(read);
  const [status, setStatus] = useState('idle');

  const locate = useCallback(({ force = false } = {}) => {
    if (!inflight) inflight = run(force).finally(() => { inflight = null; });
    return inflight;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function run(force) {
    const saved = read();
    if (!force && saved && Date.now() - saved.checkedAt < RECHECK_MS) { setStatus('done'); return; }
    // already blocked → don't nag with a prompt that can't appear
    const perm = await navigator.permissions?.query({ name: 'geolocation' }).catch(() => null);
    if (perm?.state === 'denied') { setStatus('denied'); return; }
    setStatus('locating');
    try {
      const { coords } = await precisePosition();
      const here = { lat: +coords.latitude.toFixed(5), lng: +coords.longitude.toFixed(5) };
      // still at (about) the same spot and the name is recent → no new Google lookup needed
      if (!force && saved?.lat !== undefined && distance(saved, here) < MOVED_M && Date.now() - saved.namedAt < KEEP_MS) {
        const next = { ...saved, checkedAt: Date.now() };
        save(next); setPlace(next); setStatus('done');
        return;
      }
      const { data } = await api.post('/me/location', here);
      if (!data?.address && !data?.area && !data?.city && !data?.state) throw new Error('No place found');
      const next = { address: data.address, area: data.area, city: data.city, state: data.state, ...here, accuracy: Math.round(coords.accuracy), namedAt: Date.now(), checkedAt: Date.now() };
      save(next); setPlace(next); setStatus('done');
    } catch (e) {
      setStatus(e?.code === 1 ? 'denied' : 'error'); // 1 = PERMISSION_DENIED
    }
  }

  // every Home visit: show the saved place now, refresh it in the background
  useEffect(() => { if (enabled) locate(); }, [enabled, locate]);

  // "121, Badi Bhamori, Vijaynagar, Indore"; compact header label prefers "Area, City"
  const parts = !place ? [] : place.address ? [place.address] : place.area ? [place.area, place.city] : [place.city, place.state];
  const label = parts.filter((v, i, a) => v && a.indexOf(v) === i).join(', ');
  const shortParts = !place ? [] : place.area && place.city ? [place.area, place.city] : place.city ? [place.city, place.state] : [place.address];
  const shortLabel = shortParts.filter((v, i, a) => v && a.indexOf(v) === i).join(', ');
  const full = place ? [place.address || place.area, place.address ? '' : place.city, place.state].filter((v, i, a) => v && a.indexOf(v) === i).join(', ') : '';
  return { label, shortLabel, full, status, refresh: () => locate({ force: true }) };
}
