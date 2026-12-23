import { useEffect, useState } from 'react';
import { Copy, Check, Calendar, Users, Bus, Plane, BedDouble, XCircle, Clock, RotateCcw, Wallet, Search } from 'lucide-react';
import { Popup, SuccessBurst, Button, Img } from '../ui';
import { api } from '../../lib/api';
import { useToast } from '../../context/ToastContext';
import { cx, dateLabel, money, plural, time, routeLabel } from '../../lib/format';

/** Number that counts up when it appears (refund amounts) */
function CountUp({ value }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!value || window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setN(value || 0); return undefined; }
    let raf; const t0 = performance.now();
    const step = (t) => { const p = Math.min(1, (t - t0) / 700); setN(Math.round(value * (1 - (1 - p) ** 3))); if (p < 1) raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <>{money(n, true)}</>;
}

/** Booking code chip: tap to copy */
function CodeChip({ code }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(code); setCopied(true); setTimeout(() => setCopied(false), 1600); } catch { /* clipboard blocked */ } };
  return (
    <button type="button" onClick={copy} className="mx-auto flex items-center gap-2 rounded-full border border-dashed border-primary/50 bg-primary-soft px-4 py-2 text-sm font-extrabold tracking-wider text-primary transition active:scale-95" aria-label={`Copy booking code ${code}`}>
      {code}{copied ? <Check size={15} strokeWidth={3} className="pop-in" /> : <Copy size={15} />}
    </button>
  );
}

/** What was booked, in one compact card (hotel, bus or flight) */
function TripCard({ booking: b }) {
  const hotel = b.type === 'hotel';
  const Icon = hotel ? BedDouble : b.type === 'bus' ? Bus : Plane;
  return (
    <div className="flex items-center gap-3 rounded-2xl bg-surface p-3 text-left">
      {hotel && (b.snapshot?.image || b.property?.images?.[0]?.url)
        ? <Img src={b.snapshot?.image || b.property?.images?.[0]?.url} alt="" className="h-14 w-14 flex-none rounded-xl" />
        : <span className="grid h-14 w-14 flex-none place-items-center rounded-xl bg-primary-soft text-primary"><Icon size={24} /></span>}
      <div className="min-w-0">
        <p className="truncate font-extrabold">{hotel ? b.snapshot?.propertyName : routeLabel(b.trip)}</p>
        <p className="flex flex-wrap items-center gap-x-2 text-[13px] text-muted">
          <span className="inline-flex items-center gap-1"><Calendar size={12} />{hotel ? `${dateLabel(b.checkIn)} – ${dateLabel(b.checkOut)}` : `${dateLabel(b.trip?.departure)} · ${time(b.trip?.departure)}`}</span>
          <span className="inline-flex items-center gap-1"><Users size={12} />{hotel ? plural((b.guests?.adults || 0) + (b.guests?.children || 0), 'guest') : plural(b.passengers?.length || 1, 'traveller')}</span>
        </p>
      </div>
    </div>
  );
}

/** After payment (or pay-at-property): the celebration */
export function BookingSuccessPopup({ booking: b, open, onClose }) {
  if (!b) return null;
  const request = b.status === 'pending_approval';
  const atProperty = b.paymentMethod === 'at_property';
  return (
    <Popup open={open} onClose={onClose} label={request ? 'Booking request received' : 'Booking confirmed'}>
      <div className="pt-2 text-center">
        <SuccessBurst tone={request ? 'primary' : 'success'} />
        <h2 className="stagger mt-4 text-2xl font-extrabold" style={{ '--i': 0 }}>{request ? 'Request sent!' : 'You’re all set!'}</h2>
        <p className="stagger mt-1 text-[15px] text-muted" style={{ '--i': 1 }}>
          {request ? (b.type !== 'hotel' || b.provider ? 'Payment received. We are confirming your booking and will notify you shortly.' : 'The property will confirm shortly — we’ll notify you.') : b.primaryGuest?.email ? <>Your {b.type === 'hotel' ? 'voucher' : 'e-ticket'} is on its way to <b className="text-ink">{b.primaryGuest.email}</b></> : 'Your booking is confirmed.'}
        </p>
        <div className="stagger mt-4" style={{ '--i': 2 }}><CodeChip code={b.bookingCode} /></div>
        <div className="stagger mt-4" style={{ '--i': 3 }}><TripCard booking={b} /></div>
        {atProperty && <p className="stagger mt-3 flex items-center justify-center gap-1.5 rounded-xl bg-warning/10 px-3 py-2 text-sm font-bold" style={{ '--i': 4 }}><Wallet size={15} />Pay {money(b.pricing?.totalAmount, true)} at the property</p>}
        <div className="stagger mt-5 grid grid-cols-2 gap-2" style={{ '--i': 5 }}>
          <Button variant="outline" to="/account/trips">My trips</Button>
          <Button onClick={onClose}>View booking</Button>
        </div>
      </div>
    </Popup>
  );
}

/** Gateway declined / failed: no money taken, try again */
export function PaymentFailedPopup({ open, message, onRetry, onClose }) {
  return (
    <Popup open={open} onClose={onClose} label="Payment failed">
      <div className="pt-2 text-center">
        <span className="pop-in mx-auto grid h-20 w-20 place-items-center rounded-full bg-danger/10 text-danger"><XCircle size={44} className="animate-shake" /></span>
        <h2 className="stagger mt-4 text-2xl font-extrabold" style={{ '--i': 0 }}>Payment didn’t go through</h2>
        <p className="stagger mt-1 text-[15px] text-muted" style={{ '--i': 1 }}>{message || 'No money was deducted. Please try again.'}</p>
        <p className="stagger mt-3 rounded-xl bg-surface px-3 py-2 text-[13px] text-muted" style={{ '--i': 2 }}>Your room or seats are still held — retry or pick another payment method.</p>
        <div className="stagger mt-5 grid grid-cols-2 gap-2" style={{ '--i': 3 }}>
          <Button variant="outline" onClick={onClose}>Change method</Button>
          <Button icon={RotateCcw} onClick={onRetry}>Try again</Button>
        </div>
      </div>
    </Popup>
  );
}

/** The payment hold ran out */
export function HoldExpiredPopup({ open, onRestart, onClose }) {
  return (
    <Popup open={open} onClose={onClose} label="Hold expired">
      <div className="pt-2 text-center">
        <span className="pop-in mx-auto grid h-20 w-20 place-items-center rounded-full bg-warning/10 text-warning"><Clock size={42} /></span>
        <h2 className="stagger mt-4 text-2xl font-extrabold" style={{ '--i': 0 }}>Your hold has expired</h2>
        <p className="stagger mt-1 text-[15px] text-muted" style={{ '--i': 1 }}>We held it as long as we could. Prices and availability may have changed — start again to book.</p>
        <div className="stagger mt-5" style={{ '--i': 2 }}><Button block icon={Search} onClick={onRestart}>Search again</Button></div>
      </div>
    </Popup>
  );
}

const REASONS = ['Change of plans', 'Found a better price', 'Dates changed', 'Booked by mistake', 'Other'];

/** Cancel with tap-to-pick reasons and the refund up front → animated "cancelled" state */
export function CancelPopup({ open, booking: b, preview, onClose, onCancelled }) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [other, setOther] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  useEffect(() => { if (open) { setReason(''); setOther(''); setDone(null); } }, [open]);
  if (!b) return null;
  const text = reason === 'Other' ? other.trim() : reason;
  const refund = preview?.refundAmount;
  const confirm = async () => {
    setBusy(true);
    try { const { data } = await api.post(`/me/bookings/${b._id}/cancel`, { reason: text }); setDone(data); }
    catch (e) { if (!e.silent) toast.error(e); } finally { setBusy(false); }
  };
  const finish = () => { if (done) onCancelled?.(done); onClose(); };

  return (
    <Popup open={open} onClose={finish} dismissible={!busy} label={done ? 'Booking cancelled' : 'Cancel booking'}>
      {done ? (
        <div className="pt-2 text-center">
          <SuccessBurst tone="primary" />
          <h2 className="stagger mt-4 text-2xl font-extrabold" style={{ '--i': 0 }}>Booking cancelled</h2>
          {done.cancellation?.refundAmount > 0
            ? <p className="stagger mt-1 text-[15px] text-muted" style={{ '--i': 1 }}><b className="text-success"><CountUp value={done.cancellation.refundAmount} /></b> will be refunded to your original payment method in 5–7 working days.</p>
            : <p className="stagger mt-1 text-[15px] text-muted" style={{ '--i': 1 }}>No payment was due, so there’s nothing to refund.</p>}
          <div className="stagger mt-5" style={{ '--i': 2 }}><Button block onClick={finish}>Done</Button></div>
        </div>
      ) : (
        <div className="pt-1">
          <h2 className="pr-10 text-xl font-extrabold">Cancel this booking?</h2>
          <div className="stagger mt-3" style={{ '--i': 0 }}><TripCard booking={b} /></div>
          <div className="stagger mt-3 flex items-center justify-between rounded-2xl border border-line px-4 py-3" style={{ '--i': 1 }}>
            <span className="text-sm text-muted">{refund !== undefined ? 'You’ll get back' : 'Refund'}</span>
            {refund !== undefined
              ? <span className="text-right"><b className="text-lg text-success"><CountUp value={refund} /></b>{preview.penaltyAmount > 0 && <span className="block text-xs text-muted">Charge {money(preview.penaltyAmount, true)}{preview.rule ? ` · ${preview.rule}` : ''}</span>}</span>
              : <span className="text-right text-sm font-semibold">{preview?.note || 'As per the fare rules'}</span>}
          </div>
          <p className="stagger mb-2 mt-4 text-sm font-bold" style={{ '--i': 2 }}>Why are you cancelling?</p>
          <div className="stagger flex flex-wrap gap-2" style={{ '--i': 3 }} role="radiogroup" aria-label="Reason">
            {REASONS.map((r) => (
              <button key={r} type="button" role="radio" aria-checked={reason === r} onClick={() => setReason(r)}
                className={cx('h-10 rounded-full border px-4 text-sm font-semibold transition active:scale-95', reason === r ? 'pop-in border-primary bg-primary text-white' : 'border-line hover:border-primary/50')}>{r}</button>
            ))}
          </div>
          {reason === 'Other' && <textarea className="input animate-fade-up mt-3 !h-auto py-3" rows={2} maxLength={300} autoFocus placeholder="Tell us a little more" value={other} onChange={(e) => setOther(e.target.value)} />}
          <div className="mt-5 grid grid-cols-2 gap-2">
            <Button variant="outline" disabled={busy} onClick={onClose}>Keep booking</Button>
            <Button variant="danger" loading={busy} disabled={text.length < 3} onClick={confirm}>Cancel booking</Button>
          </div>
        </div>
      )}
    </Popup>
  );
}
