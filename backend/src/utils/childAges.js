/**
 * Ages of the children on a stay. Comes as "5,8" (query string) or [5, 8] (JSON body).
 * Returns whole numbers 0–17; anything else is dropped. The caller checks the count against `children`.
 */
export function childAgesOf(raw) {
  const list = Array.isArray(raw) ? raw : String(raw ?? '').split(',');
  return list
    .map((a) => (typeof a === 'string' ? a.trim() : a))
    .filter((a) => a !== '' && a !== null && a !== undefined)
    .map(Number)
    .filter((a) => Number.isInteger(a) && a >= 0 && a <= 17)
    .slice(0, 30);
}
