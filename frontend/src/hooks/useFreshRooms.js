import { useEffect, useRef } from 'react';
import { api } from '../lib/api';

/**
 * A hotel from the hotel API may get its rooms, description and photos only when its live prices are asked. When the
 * prices name a room the page doesn't have yet, the hotel is read once more and swapped in place (no loading state).
 */
export function useFreshRooms(slug, data, rates, setData) {
  const asked = useRef(null);
  const missing = Boolean(data && rates?.some((r) => !data.rooms.some((rt) => String(rt._id) === String(r.roomTypeId))));
  useEffect(() => {
    if (!missing || asked.current === rates) return;
    asked.current = rates; // once per answer
    api.get(`/public/properties/${slug}`).then(({ data: fresh }) => setData((now) => (now?.property?._id === fresh.property._id ? fresh : now))).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [missing, rates, slug]);
  return missing;
}
