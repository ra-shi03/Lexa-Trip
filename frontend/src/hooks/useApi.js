import { useCallback, useEffect, useRef, useState } from 'react';
import { useLive } from '../lib/live';

/**
 * Minimal data-fetching hook (no external cache library to keep the stack lean).
 *   const { data, meta, loading, error, reload, setData } = useApi(() => api.get('/x'), [deps])
 * Guest-facing screens can pass `{ live: 'content' }` (or 'settings', or both) to re-fetch quietly — no loading
 * state, data swapped in place — whenever the admin changes that on the server (see lib/live.js).
 * Don't use `live` for data that seeds an editable form.
 * `refreshWhile(meta)` re-fetches quietly while it is true (e.g. live prices still on their way), every `refreshEvery`
 * ms (a number, or `(meta) => ms`) and at most
 * `refreshLimit` times.
 */
export function useApi(fn, deps = [], { enabled = true, live, refreshWhile, refreshEvery = 3000, refreshLimit = 8 } = {}) {
  const [state, setState] = useState({ data: undefined, meta: undefined, loading: enabled, error: null });
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const seq = useRef(0);

  const refreshes = useRef(0);

  const run = useCallback(async (silent) => {
    const id = ++seq.current;
    if (!silent) refreshes.current = 0;
    if (!silent) setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const res = await fnRef.current();
      if (id === seq.current) setState({ data: res?.data, meta: res?.meta, loading: false, error: null });
    } catch (e) {
      // a failed background refresh keeps the old data, unless the screen was still waiting for its first results
      if (id === seq.current) setState((s) => (silent && !s.meta?.searching ? { ...s, loading: false } : { ...s, loading: false, error: e, meta: undefined }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  const load = useCallback(() => run(false), [run]);

  useEffect(() => {
    if (enabled) load();
    else setState((s) => ({ ...s, loading: false }));
  }, [load, enabled]);

  const again = Boolean(enabled && !state.loading && state.meta && refreshWhile?.(state.meta));
  const wait = typeof refreshEvery === 'function' ? state.meta && refreshEvery(state.meta) : refreshEvery;
  useEffect(() => {
    if (!again || refreshes.current >= refreshLimit) return undefined;
    const t = setTimeout(() => { refreshes.current += 1; run(true); }, wait || 3000);
    return () => clearTimeout(t);
  }, [again, state, run, wait, refreshLimit]);

  useLive(enabled ? live : null, () => run(true));

  return { ...state, reload: load, setData: (updater) => setState((s) => ({ ...s, data: typeof updater === 'function' ? updater(s.data) : updater })) };
}

export function useDebounce(value, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function useMediaQuery(q) {
  const [m, setM] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const on = () => setM(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [q]);
  return m;
}

/** Click-outside handler for popovers */
export function useOutside(ref, onOutside, active = true) {
  useEffect(() => {
    if (!active) return undefined;
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) onOutside(); };
    document.addEventListener('mousedown', h);
    document.addEventListener('touchstart', h);
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('touchstart', h); };
  }, [ref, onOutside, active]);
}
