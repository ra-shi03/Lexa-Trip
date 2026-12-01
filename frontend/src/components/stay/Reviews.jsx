import { useEffect, useState } from 'react';
import { Star } from 'lucide-react';
import { api } from '../../lib/api';
import { useToast } from '../../context/ToastContext';
import { Modal, Popup, SuccessBurst, Button, Input, Textarea, Avatar } from '../ui';
import { cx, timeAgo, plural } from '../../lib/format';

const WORDS = ['', 'Terrible', 'Poor', 'Okay', 'Good', 'Excellent'];
const STAR_ON = 'fill-[#f5a524] text-[#f5a524]'; // same amber as <Stars>

export function StarRow({ value, size = 14, className }) {
  return (
    <span className={cx('inline-flex gap-0.5', className)} role="img" aria-label={`${value} out of 5`}>
      {[1, 2, 3, 4, 5].map((n) => <Star key={n} size={size} className={n <= Math.round(value) ? STAR_ON : 'text-line'} />)}
    </span>
  );
}

const TAGS = ['Clean rooms', 'Great location', 'Friendly staff', 'Value for money', 'Comfy beds', 'Good food'];

/**
 * "Rate your stay" — interactive popup: stars bounce as you pick, quick tags, then an animated thank-you.
 * `booking` null = closed. `onLater` (optional) shows a "Maybe later" button — used by the automatic prompt.
 */
export function ReviewSheet({ booking, onClose, onDone, onLater }) {
  const toast = useToast();
  const [form, setForm] = useState({ rating: 0, title: '', comment: '' });
  const [tags, setTags] = useState([]);
  const [busy, setBusy] = useState(false);
  const [thanks, setThanks] = useState('');
  const [last, setLast] = useState(booking); // keeps the content while the popup animates out
  useEffect(() => { if (booking) { setLast(booking); setForm({ rating: 0, title: '', comment: '' }); setTags([]); setThanks(''); } }, [booking?._id]); // eslint-disable-line react-hooks/exhaustive-deps
  const b = booking || last;
  const toggle = (t) => setTags((list) => (list.includes(t) ? list.filter((x) => x !== t) : [...list, t]));
  const submit = async () => {
    setBusy(true);
    try {
      const comment = [tags.join(', '), form.comment.trim()].filter(Boolean).join('\n\n');
      const r = await api.post('/me/reviews', { bookingId: b._id, ...form, comment });
      setThanks(r.message || 'Thanks for your review!');
    } catch (e) { if (!e.silent) toast.error(e); } finally { setBusy(false); }
  };

  // refresh the caller only after the thank-you (a reload there may unmount this popup mid-animation)
  const close = () => { if (thanks) onDone?.(); onClose(); };

  return (
    <Popup open={Boolean(booking)} onClose={close} dismissible={!busy} label="Rate your stay">
      {b && (thanks ? (
        <div className="pt-2 text-center">
          <SuccessBurst tone="primary" />
          <h2 className="stagger mt-4 text-2xl font-extrabold" style={{ '--i': 0 }}>Thank you!</h2>
          <p className="stagger mt-1 text-[15px] text-muted" style={{ '--i': 1 }}>{thanks}</p>
          <StarRow value={form.rating} size={22} className="stagger mt-3" />
          <div className="stagger mt-5" style={{ '--i': 2 }}><Button block onClick={close}>Done</Button></div>
        </div>
      ) : (
        <div className="pt-1 text-center">
          <p className="pr-8 text-sm font-semibold text-muted">How was your stay at</p>
          <h2 className="stagger text-xl font-extrabold" style={{ '--i': 0 }}>{b.snapshot?.propertyName}</h2>
          <div className="stagger mt-4 flex justify-center gap-1.5" style={{ '--i': 1 }} role="radiogroup" aria-label="Rating">
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} type="button" role="radio" onClick={() => setForm({ ...form, rating: n })} aria-label={`${n} ${n === 1 ? 'star' : 'stars'}`} aria-checked={form.rating === n} className="rounded-full p-1 transition hover:scale-110 active:scale-90">
                <Star key={n <= form.rating ? `on${form.rating}` : 'off'} size={40} className={cx(n <= form.rating ? `${STAR_ON} star-bounce` : 'text-line')} style={{ animationDelay: `${(n - 1) * 45}ms` }} />
              </button>
            ))}
          </div>
          <p key={form.rating} className={cx('mt-1 min-h-6 text-base font-extrabold', form.rating ? 'animate-fade-up text-ink' : 'text-muted !font-semibold !text-sm')}>{form.rating ? WORDS[form.rating] : 'Tap a star to rate'}</p>
          {form.rating > 0 && (
            <div className="animate-fade-up mt-4 space-y-4 text-left">
              <div>
                <p className="mb-2 text-sm font-bold">{form.rating >= 4 ? 'What did you love?' : 'What stood out?'} <span className="font-medium text-muted">optional</span></p>
                <div className="flex flex-wrap gap-2">
                  {TAGS.map((t) => (
                    <button key={t} type="button" aria-pressed={tags.includes(t)} onClick={() => toggle(t)}
                      className={cx('h-9 rounded-full border px-3.5 text-sm font-semibold transition active:scale-95', tags.includes(t) ? 'pop-in border-primary bg-primary-soft text-primary' : 'border-line hover:border-primary/50')}>{t}</button>
                  ))}
                </div>
              </div>
              <Input label="Title (optional)" maxLength={120} placeholder="Sum it up in a line" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
              <Textarea label="Your review (optional)" maxLength={1800} rows={3} placeholder="What did you like? What could be better?" value={form.comment} onChange={(e) => setForm({ ...form, comment: e.target.value })} />
            </div>
          )}
          <div className={cx('mt-5 grid gap-2', onLater && 'grid-cols-2')}>
            {onLater && <Button variant="outline" disabled={busy} onClick={onLater}>Maybe later</Button>}
            <Button block loading={busy} disabled={!form.rating} onClick={submit}>Submit review</Button>
          </div>
        </div>
      ))}
    </Popup>
  );
}

/** The guest's own review of a booking, with its moderation state. */
export function MyReview({ review }) {
  const note = { pending: 'Waiting for approval', approved: 'Published', rejected: 'Not published' }[review.status];
  return (
    <div className="card card-pad mt-4">
      <div className="flex items-center justify-between gap-3"><p className="font-bold">Your review</p><span className="text-xs font-semibold text-muted">{note}</span></div>
      <StarRow value={review.rating} size={18} className="mt-2" />
      {review.title && <p className="mt-2 font-semibold">{review.title}</p>}
      {review.comment && <p className="mt-1 text-sm text-muted">{review.comment}</p>}
    </div>
  );
}

export function ReviewCard({ r }) {
  return (
    <div className="card card-pad">
      <div className="flex items-center gap-3">
        <Avatar name={r.user?.name} size={34} />
        <div><p className="text-sm font-bold">{r.user?.name || 'Guest'}</p><p className="text-xs text-muted">{timeAgo(r.createdAt)}</p></div>
      </div>
      <StarRow value={r.rating} className="mt-3" />
      {r.title && <p className="mt-2 font-semibold">{r.title}</p>}
      {r.comment && <p className="mt-1 text-sm text-muted">{r.comment}</p>}
    </div>
  );
}

/** Average + 5→1 bars + latest reviews, with "see all". */
export function ReviewsList({ propertyId, rating, breakdown, reviews }) {
  const [all, setAll] = useState(null);
  const [loading, setLoading] = useState(false);
  const toast = useToast();
  const count = rating?.count || 0;
  if (!count) return <p className="card card-pad text-sm text-muted">No reviews yet. Guests can rate this stay after they’ve stayed here.</p>;
  const total = Object.values(breakdown || {}).reduce((a, b) => a + b, 0) || 1;
  const seeAll = async () => {
    setLoading(true);
    try { setAll((await api.get(`/public/properties/${propertyId}/reviews`)).data); } catch (e) { if (!e.silent) toast.error(e); } finally { setLoading(false); }
  };
  return (
    <>
      <div className="card card-pad mb-4 flex items-center gap-5">
        <div className="text-center">
          <p className="text-4xl font-extrabold">{rating.avg.toFixed(1)}</p>
          <StarRow value={rating.avg} className="mt-1" />
          <p className="mt-1 text-xs text-muted">{plural(count, 'review')}</p>
        </div>
        <div className="flex-1 space-y-1">
          {[5, 4, 3, 2, 1].map((s) => (
            <div key={s} className="flex items-center gap-2 text-xs text-muted">
              <span className="w-3 text-right">{s}</span>
              <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface"><span className="block h-full rounded-full bg-primary" style={{ width: `${((breakdown?.[s] || 0) / total) * 100}%` }} /></span>
              <span className="w-6 tabular-nums">{breakdown?.[s] || 0}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">{reviews.slice(0, 4).map((r) => <ReviewCard key={r._id} r={r} />)}</div>
      {count > Math.min(reviews.length, 4) && <Button variant="outline" block className="mt-4" loading={loading} onClick={seeAll}>See all {count} reviews</Button>}
      <Modal open={Boolean(all)} onClose={() => setAll(null)} title="Guest reviews">
        <div className="space-y-3">{all?.map((r) => <ReviewCard key={r._id} r={r} />)}</div>
      </Modal>
    </>
  );
}
