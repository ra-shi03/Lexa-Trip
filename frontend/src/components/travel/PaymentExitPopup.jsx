import { useEffect, useState } from 'react';
import { Clock, ShieldCheck, ShieldAlert, Sparkles, BedDouble, Lock, RotateCcw, ArrowRight } from 'lucide-react';
import { Popup, Button, Img } from '../ui';
import { cx, dateLabel, money, plural } from '../../lib/format';

const EXIT_REASONS = [
  'Just exploring',
  'Found a better rate',
  'Need to change dates or guests',
  'Facing a payment issue',
];

/**
 * Payment abandonment / exit confirmation sheet (inspired by clean D2C / Aqualogica checkout UX):
 * - Intercepts back navigation from the Payment step so guests don't lose a held room accidentally
 * - Shows live remaining hold timer, booking summary, and any active savings that would be lost
 * - Offers optional 1-tap feedback chips before releasing the room hold and navigating home
 */
export function PaymentExitPopup({ open, booking, onStay, onConfirmExit, busy = false }) {
  const [reason, setReason] = useState('');
  const [left, setLeft] = useState(null);

  useEffect(() => {
    if (open) setReason('');
  }, [open]);

  useEffect(() => {
    if (!open || !booking?.holdExpiresAt) { setLeft(null); return undefined; }
    const tick = () => setLeft(Math.max(0, Math.floor((new Date(booking.holdExpiresAt) - Date.now()) / 1000)));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [open, booking?.holdExpiresAt]);

  if (!booking) return null;

  const expired = left === 0;
  const pricing = booking.pricing || {};
  const totalSavings = (pricing.dealSavings || 0) + (pricing.discount || 0);
  const propertyName = booking.snapshot?.propertyName || 'this property';
  const roomName = booking.snapshot?.roomName;
  const mm = left !== null ? String(Math.floor(left / 60)) : '';
  const ss = left !== null ? String(left % 60).padStart(2, '0') : '';

  return (
    <Popup open={open} onClose={onStay} dismissible={!busy} label="Cancel payment confirmation">
      <div className="pt-1 text-center">
        {/* Live hold status pill */}
        {left !== null && (
          <div
            className={cx(
              'stagger mx-auto inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold',
              expired ? 'bg-danger/10 text-danger' : 'bg-warning/15 text-warning',
            )}
            style={{ '--i': 0 }}
          >
            {!expired && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-warning" />}
            <Clock size={13} />
            {expired ? 'Payment hold window elapsed' : `Room held for ${mm}:${ss}`}
          </div>
        )}

        {/* Calm warning emblem */}
        <span className="pop-in mx-auto mt-3 grid h-16 w-16 place-items-center rounded-full bg-warning/12 text-warning">
          <ShieldAlert size={32} />
        </span>

        {/* Professional headline & copy */}
        <h2 className="stagger mt-3 text-xl font-extrabold text-ink" style={{ '--i': 0 }}>
          {expired ? 'Return to home page?' : 'Cancel payment and leave?'}
        </h2>
        <p className="stagger mt-1.5 text-sm leading-relaxed text-muted" style={{ '--i': 1 }}>
          {expired
            ? 'Your room hold has expired. Return to the home page to browse stays or start a fresh booking.'
            : `Your room at ${propertyName} is currently reserved for you. Going back now will cancel this booking hold, and availability or rates may change.`}
        </p>

        {/* Compact booking & savings snapshot */}
        <div className="stagger mt-4 rounded-2xl border border-line bg-surface/75 p-3.5 text-left" style={{ '--i': 2 }}>
          <div className="flex items-center gap-3">
            {booking.snapshot?.image ? (
              <Img src={booking.snapshot.image} alt={propertyName} className="h-12 w-14 flex-none rounded-xl" />
            ) : (
              <span className="grid h-12 w-14 flex-none place-items-center rounded-xl bg-primary-soft text-primary">
                <BedDouble size={20} />
              </span>
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-extrabold text-ink">{propertyName}</p>
              <p className="truncate text-xs text-muted">
                {[roomName, booking.checkIn && `${dateLabel(booking.checkIn)} – ${dateLabel(booking.checkOut)}`, booking.nights && plural(booking.nights, 'night')]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </div>
          </div>

          <div className="mt-3 flex items-center justify-between border-t border-line pt-2.5 text-xs">
            <span className="font-semibold text-muted">
              Ref <b className="font-bold text-ink">{booking.bookingCode}</b>
            </span>
            <span className="font-bold text-ink">
              Payable <b className="text-sm font-extrabold">{money(pricing.totalAmount, true)}</b>
            </span>
          </div>

          {totalSavings > 0 && !expired && (
            <div className="mt-2.5 flex items-center gap-1.5 rounded-xl bg-success/12 px-2.5 py-1.5 text-xs font-bold text-success">
              <Sparkles size={13} className="flex-none" />
              <span>You’ll give up {money(totalSavings)} in applied savings if you cancel</span>
            </div>
          )}
        </div>

        {/* Trust reassurance micro-points */}
        {!expired && (
          <div className="stagger mt-3 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[11px] font-semibold text-muted" style={{ '--i': 2 }}>
            <span className="inline-flex items-center gap-1"><Lock size={12} className="text-success" />100% secure payment</span>
            <span className="inline-flex items-center gap-1"><ShieldCheck size={12} className="text-primary" />Instant confirmation</span>
            {booking.ratePlan?.refundable && (
              <span className="inline-flex items-center gap-1"><RotateCcw size={12} className="text-success" />Free cancellation</span>
            )}
          </div>
        )}

        {/* Optional quick reason chips */}
        {!expired && (
          <div className="stagger mt-4 text-left" style={{ '--i': 3 }}>
            <p className="mb-2 text-xs font-bold text-muted">Why are you cancelling? <span className="font-normal">(optional)</span></p>
            <div className="flex flex-wrap gap-1.5">
              {EXIT_REASONS.map((r) => {
                const active = reason === r;
                return (
                  <button
                    key={r}
                    type="button"
                    disabled={busy}
                    aria-pressed={active}
                    onClick={() => setReason(active ? '' : r)}
                    className={cx(
                      'rounded-full border px-3 py-1.5 text-xs font-semibold transition active:scale-95',
                      active
                        ? 'border-primary bg-primary-soft text-primary'
                        : 'border-line bg-card text-muted hover:border-ink/30 hover:text-ink',
                    )}
                  >
                    {r}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Primary = Stay & Pay, Secondary = Confirm Cancel & Go Home */}
        <div className="stagger mt-5 space-y-2.5" style={{ '--i': 4 }}>
          <Button size="lg" block iconRight={ArrowRight} disabled={busy} onClick={onStay}>
            Stay &amp; Continue Payment
          </Button>
          <Button
            variant="outline"
            size="md"
            block
            loading={busy}
            onClick={() => onConfirmExit(reason)}
            className="border-danger/30 text-danger hover:border-danger hover:bg-danger/5"
          >
            {expired ? 'Return to Home Page' : 'Yes, Cancel Payment & Go Home'}
          </Button>
        </div>
      </div>
    </Popup>
  );
}
