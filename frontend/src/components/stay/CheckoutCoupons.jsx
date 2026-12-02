import { useEffect, useMemo, useRef, useState } from 'react';
import { Tag, Check, TicketPercent, Sparkles, Clock, ChevronRight, AlertCircle, X, ArrowRight, Flame } from 'lucide-react';
import { Button, Modal, Popup, SuccessBurst, Skeleton } from '../ui';
import { useApi } from '../../hooks/useApi';
import { api } from '../../lib/api';
import { money, cx } from '../../lib/format';
import { dealDaysLeft, dealEnds } from '../../lib/deals';

/** Smooth count-up animation for coupon savings inside the celebration popup */
function CountUp({ value }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!value || (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) {
      setN(value || 0);
      return undefined;
    }
    let raf;
    const t0 = performance.now();
    const step = (t) => {
      const p = Math.min(1, (t - t0) / 650);
      setN(Math.round(value * (1 - (1 - p) ** 3)));
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <>{money(n)}</>;
}

/**
 * Checkout coupon picker:
 * - Fetches active public coupons for the service and calculates live savings on this booking
 * - Highlights the best eligible coupon for 1-tap apply
 * - Plays an animated full-screen celebration popup when a coupon is applied
 * - Supports manual/private promo code entry and an all-coupons bottom sheet
 */
export function CheckoutCoupons({
  service = 'hotel',
  subTotal = 0,
  totalAmount = 0,
  applied = '',
  discount = 0,
  availableDeal = null,
  dealActive = false,
  busy = false,
  error = '',
  onApply,
  onSelectDeal,
  onRemove,
  onClearError,
}) {
  const { data: offers, loading } = useApi(() => api.get('/public/offers'), [], { live: 'content' });
  const [code, setCode] = useState('');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [pending, setPending] = useState('');
  const [celebration, setCelebration] = useState(null);
  const justAppliedRef = useRef(null);

  const coupons = useMemo(() => {
    const list = (offers || []).filter((o) => o.services?.includes(service));
    return list
      .map((o) => {
        const min = o.minAmount || 0;
        const eligible = subTotal >= min;
        const shortfall = Math.max(0, Math.ceil(min - subTotal));
        const raw = o.discountType === 'percent' ? (subTotal * o.value) / 100 : o.value;
        const capped = o.maxDiscount ? Math.min(raw, o.maxDiscount) : raw;
        const savings = Math.round(Math.min(capped, subTotal));
        const daysLeft = o.validTo ? dealDaysLeft({ endDate: o.validTo }) : null;
        return { ...o, eligible, shortfall, savings, daysLeft };
      })
      .sort((a, b) => Number(b.eligible) - Number(a.eligible) || (b.eligible ? b.savings - a.savings : a.shortfall - b.shortfall));
  }, [offers, service, subTotal]);

  const dealSavings = availableDeal?.savings || 0;
  const bestCoupon = useMemo(() => coupons.find((c) => c.eligible && c.savings > 0), [coupons]);
  const dealIsBest = dealSavings > 0 && (!bestCoupon || dealSavings >= bestCoupon.savings);
  const bestId = !dealIsBest ? bestCoupon?._id : undefined;
  const appliedOffer = useMemo(() => coupons.find((c) => c.code === applied), [coupons, applied]);
  const hasCoupon = Boolean(applied && discount > 0);
  const hasDeal = Boolean(dealActive && dealSavings > 0 && !hasCoupon);
  const inlineCoupons = coupons.slice(0, 2);

  useEffect(() => {
    const req = justAppliedRef.current;
    if (!req || busy) return;
    if (error || !applied || discount <= 0) {
      if (error || !applied) {
        justAppliedRef.current = null;
        setPending('');
      }
      return;
    }
    if (applied === req.code && discount > 0) {
      const offer = coupons.find((c) => c.code === applied);
      setCelebration({
        code: applied,
        discount,
        title: offer?.title || offer?.description || '',
        prevTotal: req.prevTotal,
        newTotal: totalAmount,
      });
      justAppliedRef.current = null;
      setPending('');
      setCode('');
    }
  }, [busy, applied, discount, error, coupons, totalAmount]);

  const submitCode = (raw) => {
    const clean = String(raw || '').toUpperCase().replace(/\s/g, '');
    if (!clean) return;
    setPending(clean);
    justAppliedRef.current = { code: clean, prevTotal: totalAmount };
    onClearError?.();
    onApply(clean);
  };

  const applyFromSheet = (c) => {
    setSheetOpen(false);
    submitCode(c);
  };

  const pickDeal = () => {
    onClearError?.();
    setSheetOpen(false);
    onSelectDeal?.();
  };

  return (
    <section className="card card-pad">
      <div className="mb-1 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-extrabold">
          <TicketPercent size={19} className="text-primary" />
          Offers &amp; coupons
        </h2>
        {coupons.length > 0 && (
          <button
            type="button"
            onClick={() => setSheetOpen(true)}
            className="inline-flex items-center gap-0.5 text-xs font-bold text-primary hover:underline"
          >
            View all ({coupons.length + (dealSavings > 0 ? 1 : 0)})
            <ChevronRight size={14} />
          </button>
        )}
      </div>
      <p className="mb-3 text-xs text-muted">Only 1 offer can apply per booking — choose the hotel deal or a coupon below.</p>

      {hasCoupon && (
        <div className="animate-fade-up mb-3.5 rounded-brand-lg border border-dashed border-success/50 bg-success/10 p-3.5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-2.5">
              <span className="pop-in mt-0.5 grid h-7 w-7 flex-none place-items-center rounded-full bg-success text-white">
                <Check size={15} strokeWidth={3} />
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-md bg-card px-2 py-0.5 text-xs font-extrabold tracking-wider text-success shadow-xs ring-1 ring-success/20">
                    {applied}
                  </span>
                  <span className="text-[15px] font-extrabold text-success">
                    You save {money(discount)}!
                  </span>
                </div>
                <p className="mt-1 truncate text-xs font-medium text-ink/75">
                  {appliedOffer?.title ? `${appliedOffer.title} · ` : ''}
                  {totalAmount > 0 ? `Payable ${money(totalAmount)}` : 'Coupon applied'}
                </p>
              </div>
            </div>
            <div className="flex flex-none items-center gap-3 text-xs font-bold">
              {(coupons.length > 1 || dealSavings > 0) && (
                <button type="button" onClick={() => setSheetOpen(true)} className="text-primary hover:underline">
                  Switch
                </button>
              )}
              <button type="button" onClick={onRemove} className="text-danger hover:underline">
                Remove
              </button>
            </div>
          </div>
        </div>
      )}

      {hasDeal && (
        <div className="animate-fade-up mb-3.5 rounded-brand-lg border border-dashed border-success/50 bg-success/10 p-3.5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-2.5">
              <span className="pop-in mt-0.5 grid h-7 w-7 flex-none place-items-center rounded-full bg-success text-white">
                <Flame size={15} />
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-md bg-card px-2 py-0.5 text-xs font-extrabold tracking-wider text-success shadow-xs ring-1 ring-success/20">
                    HOTEL DEAL
                  </span>
                  <span className="text-[15px] font-extrabold text-success">
                    You save {money(dealSavings)}!
                  </span>
                </div>
                <p className="mt-1 truncate text-xs font-medium text-ink/75">
                  {availableDeal.title || availableDeal.label} · Choose a coupon below if you prefer to switch
                </p>
              </div>
            </div>
            <button type="button" onClick={onRemove} className="flex-none text-xs font-bold text-danger hover:underline">
              Remove
            </button>
          </div>
        </div>
      )}

      {!hasCoupon && (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            submitCode(code);
          }}
        >
          <div className="relative min-w-0 flex-1">
            <Tag size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
            <input
              className={cx(
                'input h-12 !pl-10 !pr-9 text-sm font-bold uppercase tracking-wider',
                error && 'animate-shake !border-danger !ring-2 !ring-danger/15',
              )}
              aria-label="Coupon code"
              placeholder={hasDeal ? 'Enter coupon to replace deal' : 'Enter coupon code'}
              value={code}
              onChange={(e) => {
                setCode(e.target.value.toUpperCase().replace(/\s/g, ''));
                if (error) onClearError?.();
              }}
            />
            {code && (
              <button
                type="button"
                aria-label="Clear code"
                onClick={() => { setCode(''); onClearError?.(); }}
                className="absolute right-2.5 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-full text-muted hover:bg-surface hover:text-ink"
              >
                <X size={14} />
              </button>
            )}
          </div>
          <Button
            type="submit"
            variant="secondary"
            size="lg"
            className="h-12 px-5"
            loading={busy && pending === code}
            disabled={!code || busy}
          >
            {hasDeal ? 'Switch' : 'Apply'}
          </Button>
        </form>
      )}

      {error && (
        <p role="alert" className="animate-shake mt-2 flex items-center gap-1.5 text-xs font-semibold text-danger">
          <AlertCircle size={14} className="flex-none" />
          {error}
        </p>
      )}

      {loading ? (
        <div className="mt-3 space-y-2.5" aria-hidden="true">
          <Skeleton className="h-20 w-full rounded-brand-lg" />
          <Skeleton className="h-20 w-full rounded-brand-lg" />
        </div>
      ) : (dealSavings > 0 || inlineCoupons.length > 0) ? (
        <div className="mt-3.5 space-y-2.5">
          <p className="text-xs font-bold uppercase tracking-wide text-muted">
            {hasCoupon || hasDeal ? 'Switch offer (1 per booking)' : 'Available for your stay'}
          </p>
          {dealSavings > 0 && !hasDeal && (
            <DealTicket
              deal={availableDeal}
              isBest={dealIsBest}
              disabled={busy}
              onApply={pickDeal}
            />
          )}
          {inlineCoupons.filter((o) => !(hasCoupon && o.code === applied)).map((o) => (
            <CouponTicket
              key={o._id}
              offer={o}
              isBest={o._id === bestId}
              busy={busy && pending === o.code}
              disabled={busy}
              switchLabel={hasDeal || hasCoupon ? 'Switch' : 'Apply'}
              onApply={() => submitCode(o.code)}
            />
          ))}
          {coupons.length > 2 && (
            <button
              type="button"
              onClick={() => setSheetOpen(true)}
              className="flex w-full items-center justify-center gap-1.5 rounded-brand border border-line bg-surface/60 py-2.5 text-xs font-bold text-primary transition hover:border-primary/40 hover:bg-primary-soft/40"
            >
              See all {coupons.length} available coupons
              <ChevronRight size={14} />
            </button>
          )}
        </div>
      ) : !hasCoupon ? (
        <p className="mt-2.5 text-xs text-muted">Have a promo code? Enter it above to unlock instant savings.</p>
      ) : null}

      {/* All offers & coupons sheet */}
      <Modal open={sheetOpen} onClose={() => setSheetOpen(false)} title="Choose 1 offer for this booking" size="sm">
        <div className="space-y-4">
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              applyFromSheet(code);
            }}
          >
            <input
              className="input h-11 min-w-0 flex-1 text-sm font-bold uppercase tracking-wider"
              aria-label="Enter coupon code"
              placeholder="Enter coupon code"
              value={code}
              onChange={(e) => {
                setCode(e.target.value.toUpperCase().replace(/\s/g, ''));
                if (error) onClearError?.();
              }}
            />
            <Button type="submit" variant="secondary" disabled={!code || busy} loading={busy && pending === code}>
              Apply
            </Button>
          </form>

          {dealSavings > 0 && (
            <DealTicket
              deal={availableDeal}
              isBest={dealIsBest}
              isApplied={hasDeal}
              disabled={busy}
              onApply={pickDeal}
              onRemove={() => { onRemove(); setSheetOpen(false); }}
            />
          )}

          {coupons.length > 0 ? (
            <div className="space-y-3">
              {coupons.map((o) => (
                <CouponTicket
                  key={o._id}
                  offer={o}
                  isBest={o._id === bestId}
                  isApplied={applied === o.code && discount > 0}
                  busy={busy && pending === o.code}
                  disabled={busy}
                  detailed
                  switchLabel={hasDeal || hasCoupon ? 'Switch' : 'Apply'}
                  onApply={() => applyFromSheet(o.code)}
                  onRemove={() => { onRemove(); setSheetOpen(false); }}
                />
              ))}
            </div>
          ) : (
            !dealSavings && <p className="py-6 text-center text-sm text-muted">No public coupons available right now.</p>
          )}
        </div>
      </Modal>

      {/* Full-page animated celebration popup on coupon apply */}
      <CouponAppliedPopup data={celebration} onClose={() => setCelebration(null)} />
    </section>
  );
}

function CouponAppliedPopup({ data, onClose }) {
  const extraTaxSaved = data?.prevTotal && data?.newTotal ? Math.max(0, Math.round(data.prevTotal - data.newTotal - data.discount)) : 0;
  return (
    <Popup open={Boolean(data)} onClose={onClose} label="Coupon applied">
      {data && (
        <div className="pt-2 text-center">
          <SuccessBurst tone="success" size={88} />

          <div className="stagger mt-4 inline-flex items-center gap-1.5 rounded-full border border-dashed border-primary/50 bg-primary-soft px-3.5 py-1 text-xs font-extrabold tracking-wider text-primary" style={{ '--i': 0 }}>
            <TicketPercent size={14} />
            {data.code} APPLIED
          </div>

          <h2 className="stagger mt-3 text-lg font-extrabold text-muted" style={{ '--i': 1 }}>
            Woohoo! You saved
          </h2>
          <p className="stagger mt-0.5 text-4xl font-extrabold tracking-tight text-success tabular-nums" style={{ '--i': 1 }}>
            <CountUp value={data.discount} />
          </p>

          {(data.title || extraTaxSaved > 0) && (
            <p className="stagger mt-1.5 text-sm text-muted" style={{ '--i': 2 }}>
              {data.title || 'Instant coupon savings applied to your stay'}
              {extraTaxSaved > 0 && <span className="block text-xs font-semibold text-success">+ {money(extraTaxSaved)} extra saved on taxes!</span>}
            </p>
          )}

          {data.prevTotal > 0 && data.newTotal > 0 && data.newTotal < data.prevTotal && (
            <div className="stagger mt-4 flex items-center justify-center gap-3 rounded-2xl bg-surface px-4 py-3 text-sm" style={{ '--i': 3 }}>
              <span className="text-muted">
                Before <s className="font-semibold">{money(data.prevTotal)}</s>
              </span>
              <ArrowRight size={15} className="text-primary" />
              <span className="font-extrabold text-ink">
                New total <b className="text-base text-success">{money(data.newTotal)}</b>
              </span>
            </div>
          )}

          <div className="stagger mt-5" style={{ '--i': 4 }}>
            <Button size="lg" block className="shine" onClick={onClose}>
              Awesome, continue
            </Button>
          </div>
        </div>
      )}
    </Popup>
  );
}

function DealTicket({ deal, isBest, isApplied, disabled, onApply, onRemove }) {
  if (!deal) return null;
  return (
    <div
      className={cx(
        'relative rounded-brand-lg border border-dashed p-3.5 transition',
        isApplied
          ? 'border-success bg-success/5'
          : isBest
            ? 'border-primary/60 bg-primary-soft/35'
            : 'border-line bg-surface/50 hover:border-primary/40',
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-md bg-primary px-2 py-0.5 text-[11px] font-extrabold tracking-wide text-white">
              <Flame size={11} /> {deal.label}
            </span>
            <span className="rounded-md border border-line bg-card px-2 py-0.5 text-xs font-extrabold tracking-wider text-ink">
              HOTEL DEAL
            </span>
            {isBest && !isApplied && (
              <span className="inline-flex items-center gap-1 rounded-full bg-success/15 px-2 py-0.5 text-[11px] font-bold text-success">
                <Sparkles size={11} />
                Best value
              </span>
            )}
          </div>
          <p className="mt-2 text-sm font-bold leading-snug text-ink">{deal.title || 'Property deal of the day'}</p>
          <p className="mt-0.5 text-xs text-muted">Instant room discount provided by the hotel (cannot combine with coupons).</p>
        </div>
        {isApplied ? (
          <button
            type="button"
            onClick={onRemove}
            className="flex-none rounded-brand bg-card px-3 py-1.5 text-xs font-bold text-danger shadow-xs ring-1 ring-line"
          >
            Remove
          </button>
        ) : (
          <Button
            type="button"
            size="sm"
            variant={isBest ? 'primary' : 'soft'}
            disabled={disabled}
            onClick={onApply}
            className="flex-none"
          >
            Apply deal
          </Button>
        )}
      </div>
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
        <span className="rounded-full bg-success/15 px-2 py-0.5 font-bold text-success">
          Save {money(deal.savings)} on room charges
        </span>
      </div>
    </div>
  );
}

function CouponTicket({ offer, isBest, isApplied, busy, disabled, detailed, switchLabel = 'Apply', onApply, onRemove }) {
  const flat = offer.discountType === 'flat';
  const headline = flat ? `${money(offer.value)} OFF` : `${offer.value}% OFF`;

  return (
    <div
      className={cx(
        'relative rounded-brand-lg border border-dashed p-3.5 transition',
        isApplied
          ? 'border-success bg-success/5'
          : offer.eligible
            ? isBest
              ? 'border-primary/60 bg-primary-soft/35'
              : 'border-line bg-surface/50 hover:border-primary/40'
            : 'border-line bg-surface/40 opacity-80',
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded-md bg-primary px-2 py-0.5 text-[11px] font-extrabold tracking-wide text-white">
              {headline}
            </span>
            <span className="rounded-md border border-line bg-card px-2 py-0.5 text-xs font-extrabold tracking-wider text-ink">
              {offer.code}
            </span>
            {isBest && !isApplied && (
              <span className="inline-flex items-center gap-1 rounded-full bg-success/15 px-2 py-0.5 text-[11px] font-bold text-success">
                <Sparkles size={11} />
                Best value
              </span>
            )}
          </div>

          <p className="mt-2 text-sm font-bold leading-snug text-ink">{offer.title || `${headline} with ${offer.code}`}</p>
          {offer.description && (
            <p className={cx('mt-0.5 text-xs text-muted', !detailed && 'line-clamp-2')}>{offer.description}</p>
          )}
        </div>

        {isApplied ? (
          <button
            type="button"
            onClick={onRemove}
            className="flex-none rounded-brand bg-card px-3 py-1.5 text-xs font-bold text-danger shadow-xs ring-1 ring-line"
          >
            Remove
          </button>
        ) : (
          <Button
            type="button"
            size="sm"
            variant={isBest && offer.eligible ? 'primary' : 'soft'}
            disabled={!offer.eligible || disabled}
            loading={busy}
            onClick={onApply}
            className="flex-none"
          >
            {switchLabel}
          </Button>
        )}
      </div>

      <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
        {offer.eligible ? (
          offer.savings > 0 && (
            <span className="rounded-full bg-success/15 px-2 py-0.5 font-bold text-success">
              Save {money(offer.savings)} on this stay
            </span>
          )
        ) : (
          <span className="rounded-full bg-warning/15 px-2 py-0.5 font-bold text-warning">
            Add {money(offer.shortfall)} more to unlock
          </span>
        )}
        {offer.minAmount > 0 && <span className="rounded-full bg-card px-2 py-0.5 text-muted">Min. {money(offer.minAmount)}</span>}
        {!flat && offer.maxDiscount > 0 && <span className="rounded-full bg-card px-2 py-0.5 text-muted">Up to {money(offer.maxDiscount)}</span>}
        {offer.daysLeft !== null && offer.daysLeft <= 7 && (
          <span className={cx('inline-flex items-center gap-1 rounded-full px-2 py-0.5', offer.daysLeft <= 3 ? 'bg-danger/10 text-danger' : 'bg-card text-muted')}>
            <Clock size={11} />
            {dealEnds({ endDate: offer.validTo })}
          </span>
        )}
      </div>
    </div>
  );
}
