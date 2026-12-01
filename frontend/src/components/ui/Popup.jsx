import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { cx } from '../../lib/format';

const EXIT_MS = 220;
const DISMISS_PX = 110; // drag the sheet down this far to close it

/**
 * Interactive animated popup — a floating rounded card that springs in (bottom sheet on phones, centred on desktop),
 * animates out before unmounting, closes on Escape / backdrop tap, and can be swiped down from its handle on touch.
 *   <Popup open={x} onClose={…} label="Booking confirmed">…</Popup>
 * `dismissible={false}` hides the close button and ignores backdrop / swipe / Escape (use while something is saving).
 */
export function Popup({ open, onClose, label, children, dismissible = true, className }) {
  const [shown, setShown] = useState(open);
  const [leaving, setLeaving] = useState(false);
  const [drag, setDrag] = useState(0);
  const start = useRef(null);
  const panel = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  // keep it mounted while the exit animation plays
  useEffect(() => {
    if (open) { setShown(true); setLeaving(false); setDrag(0); return undefined; }
    if (!shown) return undefined;
    setLeaving(true);
    const t = setTimeout(() => { setShown(false); setLeaving(false); }, EXIT_MS);
    return () => clearTimeout(t);
  }, [open, shown]);

  // scroll lock, Escape, focus in → focus back
  useEffect(() => {
    if (!open) return undefined;
    const before = document.activeElement;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e) => { if (e.key === 'Escape' && dismissible) closeRef.current?.(); };
    window.addEventListener('keydown', onKey);
    const f = setTimeout(() => panel.current?.focus({ preventScroll: true }), 30);
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', onKey); clearTimeout(f); before?.focus?.({ preventScroll: true }); };
  }, [open, dismissible]);

  if (!shown) return null;
  const close = () => { if (dismissible) onClose?.(); };
  const down = (e) => { if (dismissible) { start.current = e.clientY; e.currentTarget.setPointerCapture?.(e.pointerId); } };
  const move = (e) => { if (start.current !== null) setDrag(Math.max(0, e.clientY - start.current)); };
  const up = () => { if (start.current === null) return; start.current = null; if (drag > DISMISS_PX) close(); else setDrag(0); };

  return createPortal(
    <div className={cx('popup-root fixed inset-0 z-[95] flex items-end justify-center p-2 sm:items-center sm:p-6', leaving && 'is-leaving')} role="dialog" aria-modal="true" aria-label={label}>
      <div className="popup-backdrop absolute inset-0 bg-secondary/55 backdrop-blur-[3px]" onClick={close} style={drag ? { opacity: Math.max(0.2, 1 - drag / 400) } : undefined} />
      <div
        ref={panel}
        tabIndex={-1}
        className={cx('popup-panel relative w-full max-w-[440px] overflow-hidden rounded-[28px] bg-card shadow-pop outline-none', className)}
        style={drag ? { transform: `translateY(${drag}px)`, transition: 'none' } : undefined}
      >
        {/* swipe handle (phones) */}
        <div className="flex cursor-grab touch-none justify-center pb-1 pt-2.5 active:cursor-grabbing sm:hidden" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
          <span className="h-1.5 w-11 rounded-full bg-line" />
        </div>
        {dismissible && (
          <button type="button" onClick={close} className="absolute right-3 top-3 z-10 grid h-9 w-9 place-items-center rounded-full bg-surface/90 text-ink transition hover:bg-line active:scale-90" aria-label="Close"><X size={18} /></button>
        )}
        <div className="safe-bottom max-h-[88dvh] overflow-y-auto px-5 pb-5 pt-2 sm:pt-6">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

/** Animated success mark: ring pulse, the check draws itself, confetti bursts out (brand colours). */
export function SuccessBurst({ tone = 'success', size = 84 }) {
  const color = { success: 'var(--lt-success)', primary: 'var(--lt-primary)' }[tone];
  return (
    <div className="success-burst relative mx-auto grid place-items-center" style={{ width: size, height: size }} aria-hidden="true">
      {Array.from({ length: 14 }).map((_, i) => <span key={i} className="confetti" style={{ '--a': `${(360 / 14) * i}deg`, '--d': `${size * (0.75 + (i % 3) * 0.18)}px`, '--c': ['var(--lt-primary)', 'var(--lt-accent)', 'var(--lt-success)', 'var(--lt-secondary)'][i % 4], animationDelay: `${180 + (i % 4) * 30}ms` }} />)}
      <span className="burst-ring absolute inset-0 rounded-full" style={{ background: `color-mix(in srgb, ${color} 16%, transparent)` }} />
      <svg viewBox="0 0 52 52" className="relative" style={{ width: size * 0.72, height: size * 0.72 }}>
        <circle className="burst-circle" cx="26" cy="26" r="24" fill="none" stroke={color} strokeWidth="3" />
        <path className="burst-check" fill="none" stroke={color} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" d="M15 27l7 7 15-16" />
      </svg>
    </div>
  );
}
