/**
 * Bus and flight searches answer in milliseconds, however slow the supplier is: wait only a moment, otherwise give
 * the last known list (or nothing yet) and mark it as still searching, so the screen asks again after `retryIn` ms,
 * timed by how long this kind of search usually takes so it asks only a few times.
 * `run` must be cached and de-duplicated by the supplier adapter: asking again joins the search already on its way.
 */
const WAIT_MS = 100;
const KEEP_MS = 15 * 60000;
const FAILED_MS = 10000;
const last = new Map();
const failed = new Map();
const started = new Map(); // when the search now on its way began
const usual = new Map(); // how long a slow bus / flight search takes (running average)
const retryIn = (left) => Math.round(Math.min(6000, Math.max(1500, left)));

export async function quickSearch(key, run) {
  const broken = failed.get(key);
  if (broken) {
    // the search a screen was waiting for failed: tell it, and keep telling it for FAILED_MS. Forgetting after one answer
    // let the screen's automatic retry of that 502 start a new search, so it showed "Searching…" for ever.
    if (broken.until > Date.now()) throw broken.error;
    failed.delete(key);
  }
  let answered = false;
  const search = run().then((value) => {
    if (last.size > 300) last.clear();
    last.set(key, { value, at: Date.now() });
    return value;
  });
  search.catch((error) => {
    if (answered) {
      if (failed.size > 300) failed.clear();
      failed.set(key, { error, until: Date.now() + FAILED_MS });
      console.error('[search]', error.detail || error.message);
    }
  });
  const [kind] = JSON.parse(key);
  let since = started.get(key);
  if (since === undefined) {
    since = Date.now();
    started.set(key, since);
    search.then(() => {
      const took = Date.now() - since;
      if (took > WAIT_MS) usual.set(kind, ((usual.get(kind) ?? took) + took) / 2);
    }, () => {}).finally(() => started.delete(key));
  }
  let timer;
  const wait = new Promise((resolve) => { timer = setTimeout(resolve, WAIT_MS, null); });
  try {
    const first = await Promise.race([search.then((value) => ({ value })), wait]);
    if (first) return { value: first.value, searching: false };
  } finally {
    clearTimeout(timer);
  }
  answered = true;
  const known = last.get(key);
  return { value: known && Date.now() - known.at < KEEP_MS ? known.value : null, searching: true, retryIn: retryIn((usual.get(kind) ?? 5000) - (Date.now() - since)) };
}
