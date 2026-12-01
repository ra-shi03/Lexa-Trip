import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { useSettings } from '../../context/SettingsContext';
import { ReviewSheet } from './Reviews';

const KEY = 'lt_review_asked'; // { [bookingId]: timestamp of "Maybe later" }
const AGAIN_MS = 3 * 86_400_000; // ask again after 3 days
const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
const remember = (id) => { try { localStorage.setItem(KEY, JSON.stringify({ ...read(), [id]: Date.now() })); } catch { /* storage unavailable */ } };

/**
 * After a stay is completed, the "Rate your stay" popup opens by itself (once per stay; "Maybe later" waits 3 days).
 * Reviews are accepted only after the stay, so this looks at completed trips that still need a rating.
 */
export function ReviewPrompt() {
  const { feature } = useSettings();
  const [booking, setBooking] = useState(null);
  const on = feature('reviews');

  useEffect(() => {
    if (!on) return undefined;
    let alive = true;
    const t = setTimeout(async () => {
      try {
        const { data } = await api.get('/me/bookings', { tab: 'completed', limit: 10 });
        const asked = read();
        const due = (data || []).find((b) => b.canReview && !(asked[b._id] > Date.now() - AGAIN_MS));
        if (alive && due) setBooking(due);
      } catch { /* a prompt is optional */ }
    }, 1200); // let the screen settle first
    return () => { alive = false; clearTimeout(t); };
  }, [on]);

  const later = () => { if (booking) remember(booking._id); setBooking(null); };
  return <ReviewSheet booking={booking} onClose={later} onLater={later} onDone={() => booking && remember(booking._id)} />;
}
