import { rememberedOffer, forgetOffer } from '@/lib/offer';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams, Link, useNavigate, useBlocker } from 'react-router';
import {
  Check, Calendar, Users, User, Mail, Phone, ChevronDown, ShieldCheck,
  AlertCircle, RotateCcw, Clock, Sparkles,
} from 'lucide-react';
import { PriceBreakdown } from '@/components/stay/StayComponents';
import { PolicyPoints } from '@/components/stay/PolicyPoints';
import { CheckoutCoupons } from '@/components/stay/CheckoutCoupons';
import { ExtraMembers } from '@/components/stay/ExtraMembers';
import { OtherGuests } from '@/components/stay/OtherGuests';
import { StayDatesEditor } from '@/components/stay/StayDatesEditor';
import { PaymentStep } from '@/components/travel/PaymentStep';
import { PaymentExitPopup } from '@/components/travel/PaymentExitPopup';
import { Button, Img, Alert, ErrorState, Badge } from '@/components/ui';
import { api } from '@/lib/api';
import { useApi } from '@/hooks/useApi';
import { useAuth } from '@/context/AuthContext';
import { useVisitReminder } from '@/hooks/useVisitReminder';
import { ReminderConsent } from '@/components/account/ReminderConsent';
import { useSettings } from '@/context/SettingsContext';
import { useToast } from '@/context/ToastContext';
import { CheckoutSkeleton } from '../Skeletons';
import { agesOf } from '@/components/search/GuestPicker';
import { dateFull, plural, uid, money, cx } from '@/lib/format';

const REQUEST_CHIPS = ['Early check-in', 'Late check-out', 'High floor', 'Quiet room', 'Extra pillows'];
const cleanPhone = (p) => String(p || '').replace(/\D/g, '').replace(/^(91|0)(?=\d{10})/, '').slice(-10);

/** Hotel checkout: guest details → secure hold → payment (single page, two steps) */
export default function Checkout() {
  const [sp, setSp] = useSearchParams();
  const { user } = useAuth();
  const { feature } = useSettings();
  const toast = useToast();
  const navigate = useNavigate();
  const input = useMemo(() => ({
    propertyId: sp.get('propertyId'), roomTypeId: sp.get('roomTypeId'), ratePlanCode: sp.get('ratePlanCode'),
    checkIn: sp.get('checkIn'), checkOut: sp.get('checkOut'), rooms: Number(sp.get('rooms') || 1), adults: Number(sp.get('adults') || 2), children: Number(sp.get('children') || 0), childAges: agesOf(sp),
  }), [sp]);
  useVisitReminder(input.propertyId, 'checkout', input);

  const [quote, setQuote] = useState(null);
  const [error, setError] = useState(null);
  const [quoting, setQuoting] = useState(false);
  const [applied, setApplied] = useState(() => (feature('coupons') ? rememberedOffer() : ''));
  const [applyDeal, setApplyDeal] = useState(() => !(feature('coupons') && rememberedOffer()));
  const [couponError, setCouponError] = useState('');
  const [editOfferOpen, setEditOfferOpen] = useState(false);
  const [editDates, setEditDates] = useState(false);

  const [guest, setGuest] = useState({ name: user?.name || '', email: user?.email || '', phone: cleanPhone(user?.phone) });
  const [others, setOthers] = useState([]);
  const [requests, setRequests] = useState('');
  const [touched, setTouched] = useState({});
  const [showPrice, setShowPrice] = useState(false);
  const [booking, setBooking] = useState(null);
  const [busy, setBusy] = useState(false);
  const [idemKey] = useState(uid);
  const priceRef = useRef(null);
  const membersRef = useRef(null);
  const allowLeaveRef = useRef(false);
  const [exitOpen, setExitOpen] = useState(false);
  const [cancellingExit, setCancellingExit] = useState(false);

  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    if (allowLeaveRef.current || !booking) return false;
    return currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search;
  });

  useEffect(() => {
    if (!booking) return undefined;
    const onBeforeUnload = (e) => {
      if (allowLeaveRef.current) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [booking]);

  const stayOnPayment = () => {
    if (cancellingExit) return;
    setExitOpen(false);
    if (blocker.state === 'blocked') blocker.reset();
  };

  const confirmExit = async (reason) => {
    setCancellingExit(true);
    try {
      if (booking?._id) {
        await api.post(`/me/bookings/${booking._id}/cancel`, {
          reason: reason || 'Cancelled by guest during payment',
        }).catch(() => {});
      }
      allowLeaveRef.current = true;
      setExitOpen(false);
      if (blocker.state === 'blocked') blocker.reset();
      toast.info('Payment cancelled. Returning to home.');
      navigate('/home', { replace: true });
    } finally {
      setCancellingExit(false);
    }
  };

  const { data: travellers } = useApi(() => api.get('/me/travellers'), [], { enabled: feature('savedTravellers') });

  useEffect(() => {
    let active = true;
    setQuoting(true);
    api.post('/public/quote', { ...input, couponCode: applied || undefined, applyDeal }, { timeout: 60000 }) // live hotel prices can take a while
      .then(({ data }) => {
        if (!active) return;
        setQuote(data);
        if (applied && data.pricing.couponError) {
          setCouponError(data.pricing.couponError);
          toast.error(data.pricing.couponError);
          setApplied('');
          forgetOffer();
        } else if (applied && data.pricing.discount > 0) {
          setCouponError('');
        }
      })
      .catch((e) => { if (active) setError(e); })
      .finally(() => { if (active) setQuoting(false); });
    return () => { active = false; };
  }, [input, applied, applyDeal, toast]);

  const rules = {
    title: (v) => (quote?.needsGuestTitle && !v ? 'Choose Mr, Mrs or Ms' : ''),
    name: (v) => (v.trim().length < 2 ? 'Enter the guest’s full name' : !/^[A-Za-z][A-Za-z .'-]*$/.test(v.trim()) ? 'Use letters only, as on the ID' : ''),
    email: (v) => (!v ? 'Enter your email for the voucher' : !EMAIL_RE.test(v.trim()) ? 'Enter a valid email, e.g. name@gmail.com' : ''),
    phone: (v) => (!v ? 'Enter your mobile number' : v.length < 10 ? `Enter ${10 - v.length} more digit${10 - v.length > 1 ? 's' : ''}` : !/^[6-9]/.test(v) ? 'Mobile number must start with 6, 7, 8 or 9' : ''),
  };
  const errors = Object.fromEntries(Object.keys(rules).map((k) => [k, rules[k](guest[k])]));
  const valid = !Object.values(errors).some(Boolean);
  const touch = (k) => setTouched((t) => ({ ...t, [k]: true }));
  const shown = (k) => (touched[k] ? errors[k] : '');
  const ok = (k) => touched[k] && !errors[k] && guest[k];

  const fillGuest = (name, email, phone) => {
    setGuest((g) => ({
      title: g.title,
      name: String(name || '').replace(/[^A-Za-z .'-]/g, '').slice(0, 60),
      email: String(email || '').trim().toLowerCase(),
      phone: cleanPhone(phone),
    }));
    setTouched({ name: true, email: true, phone: true });
  };

  const updateGuests = ({ rooms, adults, children }) => {
    const next = new URLSearchParams(sp);
    next.set('rooms', String(rooms));
    next.set('adults', String(adults));
    next.set('children', String(children));
    if (children !== input.children) next.delete('childAges');
    setSp(next, { replace: true });
  };

  const updateDates = (checkIn, checkOut) => {
    const next = new URLSearchParams(sp);
    next.set('checkIn', checkIn);
    next.set('checkOut', checkOut);
    setSp(next, { replace: true });
    setEditDates(false);
  };

  const hasChip = (label) => new RegExp(`(^|,\\s*)${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(,|$)`, 'i').test(requests);
  const toggleChip = (label) => {
    const parts = requests.split(',').map((s) => s.trim()).filter(Boolean);
    const exists = parts.some((p) => p.toLowerCase() === label.toLowerCase());
    const next = exists ? parts.filter((p) => p.toLowerCase() !== label.toLowerCase()) : [...parts, label];
    const joined = next.join(', ');
    if (joined.length <= 300) setRequests(joined);
    else toast.info('Special requests limit (300 characters) reached');
  };

  const updatePendingOffer = async (nextCoupon, nextDeal) => {
    setQuoting(true);
    setCouponError('');
    try {
      const { data } = await api.patch(`/me/bookings/${booking._id}/offer`, {
        couponCode: nextCoupon || undefined,
        applyDeal: nextDeal,
      });
      setBooking(data);
      setApplied(data.pricing?.couponCode || '');
      setApplyDeal(Boolean(data.pricing?.dealSavings > 0));
      setQuote((q) => (q ? { ...q, pricing: { ...q.pricing, ...data.pricing } } : q));
      if (!nextCoupon) forgetOffer();
      setEditOfferOpen(false);
    } catch (e) {
      setCouponError(e.message);
      toast.error(e);
    } finally {
      setQuoting(false);
    }
  };

  const applyCoupon = (code) => {
    setCouponError('');
    if (booking?._id) return updatePendingOffer(code, false);
    if (code === applied) return;
    setApplyDeal(false);
    setApplied(code);
  };

  const selectDeal = () => {
    setCouponError('');
    forgetOffer();
    if (booking?._id) return updatePendingOffer('', true);
    setApplied('');
    setApplyDeal(true);
  };

  const removeCoupon = () => {
    setCouponError('');
    forgetOffer();
    if (booking?._id) return updatePendingOffer('', false);
    setApplied('');
    setApplyDeal(false);
  };

  const proceed = async () => {
    if (!valid) { setTouched({ name: true, email: true, phone: true, title: true }); toast.error('Please fix the highlighted fields'); return; }
    setBusy(true);
    try {
      const { data } = await api.post('/me/bookings/hotel', {
        ...input,
        couponCode: applied || undefined,
        applyDeal,
        primaryGuest: { ...guest, name: guest.name.trim(), email: guest.email.trim().toLowerCase() },
        otherGuests: quote.needsGuestTitle ? others.slice(0, quote.guests.adults - 1) : undefined,
        specialRequests: requests,
        idempotencyKey: idemKey,
      }, { timeout: 90000 }); // a supplier hotel can take a while to hold the room
      setBooking(data);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) { toast.error(e); } finally { setBusy(false); }
  };

  if (error) return <ErrorState error={error} />;
  if (!quote) return <CheckoutSkeleton />;

  const pricing = quote.pricing || {};
  const total = pricing.totalAmount;
  const subTotal = (pricing.baseAmount || 0) + (pricing.extraGuestAmount || 0) + (pricing.mealPlanAmount || 0);
  const totalSavings = (pricing.dealSavings || 0) + (pricing.discount || 0);
  const policy = quote.property.cancellationPolicy;
  const step = booking ? 2 : 1;

  return (
    <div className={cx('px-4 pt-4', booking ? 'pb-6' : 'pb-28')}>
      <title>Checkout | LexaTrip</title>

      {/* progress */}
      <ol className="mb-4 grid grid-cols-3 gap-2" aria-label="Checkout progress">
        {['Room', 'Guest details', 'Payment'].map((l, i) => (
          <li key={l} className="text-center">
            <span className={cx('mb-1.5 block h-1.5 rounded-full transition-all', i <= step ? 'bg-primary' : 'bg-line')} />
            <span className={cx('text-[13px] font-semibold', i === step ? 'text-ink' : 'text-muted')}>{i < step && <Check size={12} className="mr-0.5 inline" strokeWidth={3} />}{l}</span>
          </li>
        ))}
      </ol>

      {!quote.available && <Alert tone="danger" title="Not available" className="mb-4">{quote.reason}</Alert>}

      {/* booking summary */}
      <section ref={priceRef} className="card mb-4 overflow-hidden">
        <div className="flex gap-3 p-4">
          <Img src={quote.property.image} alt={quote.property.name} className="h-20 w-24 flex-none rounded-xl" />
          <div className="min-w-0 flex-1">
            <p className="text-base font-extrabold leading-snug">{quote.property.name}</p>
            <p className="text-sm text-muted">{quote.property.city}</p>
            <p className="mt-1 text-sm font-semibold">{quote.roomType.name}</p>
            {quote.roomsLeft > 0 && quote.roomsLeft <= 3 && (
              <p className="mt-1 inline-flex items-center gap-1 rounded-full bg-danger/10 px-2 py-0.5 text-[11px] font-bold text-danger">
                Only {plural(quote.roomsLeft, 'room')} left
              </p>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 divide-x divide-line border-t border-line text-sm">
          <div className="p-3.5">
            <p className="flex items-center justify-between gap-1 text-xs font-semibold uppercase tracking-wide text-muted">
              <span className="flex items-center gap-1.5"><Calendar size={13} />Dates</span>
              {!booking && (
                <button type="button" onClick={() => setEditDates((v) => !v)} className="text-[11px] font-bold normal-case text-primary">
                  {editDates ? 'Close' : 'Edit'}
                </button>
              )}
            </p>
            <p className="mt-1 font-bold leading-snug">{dateFull(quote.checkIn)} → {dateFull(quote.checkOut)}</p>
            <p className="mt-0.5 text-xs text-muted">
              {plural(quote.nights, 'night')}
              {quote.property.checkInTime ? ` · In ${quote.property.checkInTime}` : ''}
            </p>
          </div>
          <div className="p-3.5">
            <p className="flex items-center justify-between gap-1 text-xs font-semibold uppercase tracking-wide text-muted">
              <span className="flex items-center gap-1.5"><Users size={13} />Guests</span>
              {!booking && (
                <button type="button" onClick={() => membersRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })} className="text-[11px] font-bold normal-case text-primary">
                  Edit
                </button>
              )}
            </p>
            <p className="mt-1 font-bold leading-snug">{plural(quote.guests.adults, 'adult')}{quote.guests.children ? `, ${plural(quote.guests.children, 'child', 'children')}` : ''}</p>
            <p className="mt-0.5 text-xs text-muted">
              {plural(quote.rooms, 'room')}
              {quote.property.checkOutTime ? ` · Out ${quote.property.checkOutTime}` : ''}
            </p>
          </div>
        </div>

        {editDates && !booking && <StayDatesEditor checkIn={quote.checkIn} checkOut={quote.checkOut} onApply={updateDates} onCancel={() => setEditDates(false)} />}

        <div className="flex flex-wrap gap-1.5 border-t border-line px-4 py-3">
          <Badge tone="primary">{quote.ratePlan.name}</Badge>
          {quote.ratePlan.termsBySupplier ? <Badge tone="neutral">Cancellation terms apply</Badge> : quote.ratePlan.refundable ? <Badge tone="success">Free cancellation</Badge> : <Badge tone="warning">Non-refundable</Badge>}
          {pricing.dealSavings > 0 && <Badge tone="success"><Sparkles size={11} />Deal saved {money(pricing.dealSavings)}</Badge>}
          {pricing.discount > 0 && <Badge tone="success"><Sparkles size={11} />{pricing.couponCode || 'Coupon'} saved {money(pricing.discount)}</Badge>}
          {pricing.extraGuestAmount > 0 && <Badge tone="primary">Extra guest +{money(pricing.extraGuestAmount)}</Badge>}
        </div>

        <button type="button" onClick={() => setShowPrice((v) => !v)} aria-expanded={showPrice} className="flex w-full items-center justify-between border-t border-line bg-surface/70 px-4 py-3.5 text-left transition hover:bg-surface">
          <span>
            <span className="block text-[13px] text-muted">Total payable (incl. taxes)</span>
            <span className="flex flex-wrap items-center gap-2">
              <span className="text-xl font-extrabold">{money(total)}</span>
              {totalSavings > 0 && (
                <span className="rounded-full bg-success/15 px-2 py-0.5 text-xs font-bold text-success">
                  Save {money(totalSavings)}
                </span>
              )}
            </span>
          </span>
          <span className="flex items-center gap-1 text-sm font-bold text-primary">{showPrice ? 'Hide' : 'Price details'}<ChevronDown size={16} className={cx('transition', showPrice && 'rotate-180')} /></span>
        </button>
        {showPrice && <div className="animate-fade-up border-t border-line p-4"><PriceBreakdown pricing={pricing} nights={quote.nights} rooms={quote.rooms} /></div>}
      </section>

      {!booking ? (
        <div className="space-y-4">
          {/* Extra adult, child & rooms adjuster */}
          <div ref={membersRef}>
            <ExtraMembers
              roomType={quote.roomType}
              rooms={quote.rooms}
              adults={quote.guests.adults}
              children={quote.guests.children}
              nights={quote.nights}
              roomsLeft={quote.roomsLeft}
              maxRooms={quote.maxRooms}
              extraGuestAmount={pricing.extraGuestAmount || 0}
              busy={quoting}
              requests={requests}
              onChangeGuests={updateGuests}
              onToggleRequest={toggleChip}
            />
          </div>

          <section className="card card-pad">
            <h2 className="text-xl font-extrabold">Who’s checking in?</h2>
            <p className="mb-4 mt-1 text-[15px] text-muted">We’ll send the booking voucher to this email and mobile.</p>

            {travellers?.length > 0 && (
              <div className="mb-5">
                <p className="mb-2 text-xs font-bold uppercase tracking-wide text-muted">Quick fill</p>
                <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
                  <button
                    type="button"
                    onClick={() => fillGuest(user?.name, user?.email, user?.phone)}
                    className={cx(
                      'inline-flex flex-none items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-bold transition active:scale-95',
                      guest.name.trim() === (user?.name || '').trim() && guest.phone === cleanPhone(user?.phone)
                        ? 'border-primary bg-primary-soft text-primary'
                        : 'border-line bg-surface text-ink hover:border-primary/40',
                    )}
                  >
                    <User size={13} />
                    Myself
                  </button>
                  {travellers.map((t) => {
                    const active = guest.name.trim().toLowerCase() === t.fullName.trim().toLowerCase();
                    return (
                      <button
                        key={t._id}
                        type="button"
                        onClick={() => fillGuest(t.fullName, t.email || user?.email, t.phone || user?.phone)}
                        className={cx(
                          'inline-flex flex-none items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-bold transition active:scale-95',
                          active ? 'border-primary bg-primary-soft text-primary' : 'border-line bg-surface text-ink hover:border-primary/40',
                        )}
                      >
                        {t.fullName}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="space-y-5">
              {quote.needsGuestTitle && (
                <Field id="g-title" label="Title" icon={User} error={shown('title')} good={ok('title')}>
                  <select id="g-title" value={guest.title || ''} onBlur={() => touch('title')} onChange={(e) => { touch('title'); setGuest({ ...guest, title: e.target.value || undefined }); }} className={fieldCls(shown('title'), ok('title'))}>
                    <option value="">Choose</option>
                    <option value="Mr">Mr</option>
                    <option value="Mrs">Mrs</option>
                    <option value="Ms">Ms</option>
                  </select>
                </Field>
              )}
              <Field id="g-name" label="Full name (as on ID)" icon={User} error={shown('name')} good={ok('name')}>
                <input id="g-name" autoComplete="name" value={guest.name} onBlur={() => touch('name')} onChange={(e) => setGuest({ ...guest, name: e.target.value.replace(/[^A-Za-z .'-]/g, '').slice(0, 60) })} placeholder="e.g. Rashi Jaiswal" className={fieldCls(shown('name'), ok('name'))} />
              </Field>
              <Field id="g-email" label="Email" icon={Mail} error={shown('email')} good={ok('email')} hint="Your voucher is sent here">
                <input id="g-email" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} value={guest.email} onBlur={() => { setGuest((g) => ({ ...g, email: g.email.trim().toLowerCase() })); touch('email'); }} onChange={(e) => setGuest({ ...guest, email: e.target.value.replace(/\s/g, '') })} placeholder="name@example.com" className={fieldCls(shown('email'), ok('email'))} />
              </Field>
              <Field id="g-phone" label="Mobile number" icon={Phone} error={shown('phone')} good={ok('phone')} counter={`${guest.phone.length}/10`} counterFull={guest.phone.length === 10}>
                <span className="pointer-events-none absolute left-12 top-1/2 -translate-y-1/2 text-base font-semibold text-muted">+91</span>
                <input id="g-phone" type="tel" inputMode="numeric" autoComplete="tel-national" value={guest.phone} onBlur={() => touch('phone')} onChange={(e) => setGuest({ ...guest, phone: e.target.value.replace(/\D/g, '').replace(/^(91|0)(?=\d{10})/, '').slice(0, 10) })} placeholder="10-digit mobile number" className={cx(fieldCls(shown('phone'), ok('phone')), '!pl-[5.5rem]')} />
              </Field>
              {quote.needsGuestTitle && <OtherGuests count={quote.guests.adults - 1} value={others} onChange={setOthers} />}
              <div>
                <label htmlFor="g-req" className="mb-1.5 flex items-center justify-between text-[15px] font-bold">Special requests <span className="text-xs font-medium text-muted">{requests.length}/300 · optional</span></label>
                <div className="mb-2 flex flex-wrap gap-1.5">
                  {REQUEST_CHIPS.map((c) => {
                    const active = hasChip(c);
                    return (
                      <button
                        key={c}
                        type="button"
                        aria-pressed={active}
                        onClick={() => toggleChip(c)}
                        className={cx(
                          'inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-semibold transition active:scale-95',
                          active ? 'border-primary bg-primary-soft text-primary' : 'border-line bg-surface text-muted hover:border-ink/30 hover:text-ink',
                        )}
                      >
                        {active && <Check size={12} strokeWidth={3} />}
                        {c}
                      </button>
                    );
                  })}
                </div>
                <textarea id="g-req" rows={2} maxLength={300} value={requests} onChange={(e) => setRequests(e.target.value)} placeholder="e.g. early check-in, high floor" className="input !h-auto py-3 text-base" />
                <p className="mt-1 text-[13px] text-muted">Subject to availability at check-in.</p>
              </div>
              <ReminderConsent compact source="checkout" />
            </div>
          </section>

          {feature('coupons') && (
            <CheckoutCoupons
              service="hotel"
              subTotal={pricing.preDealSubTotal || subTotal}
              totalAmount={total}
              applied={applied}
              discount={pricing.discount || 0}
              availableDeal={pricing.availableDeal}
              dealActive={Boolean(pricing.dealSavings > 0 && !pricing.discount)}
              busy={quoting}
              error={couponError}
              onApply={applyCoupon}
              onSelectDeal={selectDeal}
              onRemove={removeCoupon}
              onClearError={() => setCouponError('')}
            />
          )}

          {/* Property & booking policies rendered as scannable icon points */}
          <section className="card card-pad">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-lg font-extrabold">
                <ShieldCheck size={19} className="text-primary" />
                Property policies
              </h2>
              {policy?.type === 'non_refundable' ? (
                <Badge tone="warning">Non-refundable</Badge>
              ) : policy?.type === 'supplier' ? (
                <Badge tone="neutral">Charges depend on the rate</Badge>
              ) : policy?.freeCancellationHours > 0 ? (
                <Badge tone="success">Free cancel ({policy.freeCancellationHours}h prior)</Badge>
              ) : null}
            </div>

            {(quote.property.checkInTime || quote.property.checkOutTime) && (
              <div className="mb-4 grid grid-cols-2 gap-2.5 rounded-brand-lg bg-surface p-3 text-xs">
                {quote.property.checkInTime && (
                  <div className="flex items-center gap-2">
                    <Clock size={14} className="flex-none text-primary" />
                    <span><span className="block text-muted">Check-in</span><b className="text-sm text-ink">from {quote.property.checkInTime}</b></span>
                  </div>
                )}
                {quote.property.checkOutTime && (
                  <div className="flex items-center gap-2">
                    <Clock size={14} className="flex-none text-primary" />
                    <span><span className="block text-muted">Check-out</span><b className="text-sm text-ink">until {quote.property.checkOutTime}</b></span>
                  </div>
                )}
              </div>
            )}

            <PolicyPoints
              text={policy?.text || 'Cancellation as per property policy.'}
              icon={RotateCcw}
              max={3}
            />
          </section>

          <div className="pt-1">
            <p className="flex items-center justify-center gap-1.5 text-center text-[13px] text-muted"><ShieldCheck size={15} className="text-success" />Secure payment · rooms are held once you continue</p>
            <p className="mt-1.5 text-center text-xs text-muted">By continuing you agree to the property policies and LexaTrip’s <Link to="/p/terms-and-conditions" className="underline">terms</Link>.</p>
          </div>

          <div className="safe-bottom fixed bottom-0 left-1/2 z-40 w-full max-w-[480px] -translate-x-1/2 border-t border-line bg-bg/95 px-4 py-3 backdrop-blur">
            {busy && quote.needsGuestTitle && <p role="status" className="mb-2 text-center text-xs text-muted">Holding your room with the hotel. This can take up to 30 seconds.</p>}
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={() => {
                  setShowPrice(true);
                  priceRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }}
                className="text-left leading-tight"
              >
                <p className="flex items-center gap-1 text-xs text-muted">
                  Total
                  {totalSavings > 0 && <span className="font-bold text-success">· Saved {money(totalSavings)}</span>}
                </p>
                <p className="text-xl font-extrabold">{money(total)}</p>
              </button>
              <Button size="lg" className="flex-1" loading={busy} disabled={!quote.available || quoting} onClick={proceed}>Continue to payment</Button>
            </div>
          </div>
        </div>
      ) : (
        <section className="card card-pad">
          <h2 className="mb-1 text-xl font-extrabold">Payment</h2>
          <p className="mb-4 text-[15px] text-muted">Booking ref <b className="text-ink">{booking.bookingCode}</b> · rooms are held while you pay.</p>
          {feature('coupons') && booking.status === 'pending_payment' && (
            <div className="mb-4">
              <div className="flex items-center justify-between gap-3 rounded-brand border border-line bg-surface/60 px-3.5 py-2.5 text-xs">
                <span>
                  {booking.pricing?.discount > 0 ? (
                    <>Offer: <b className="text-success">{booking.pricing.couponCode} (− {money(booking.pricing.discount)})</b></>
                  ) : booking.pricing?.dealSavings > 0 ? (
                    <>Offer: <b className="text-success">Hotel deal (− {money(booking.pricing.dealSavings)})</b></>
                  ) : (
                    <span className="text-muted">No offer applied (1 offer max per booking)</span>
                  )}
                </span>
                <button type="button" onClick={() => setEditOfferOpen((v) => !v)} className="font-bold text-primary hover:underline">
                  {editOfferOpen ? 'Done' : 'Change offer'}
                </button>
              </div>
              {editOfferOpen && (
                <div className="mt-3">
                  <CheckoutCoupons
                    service="hotel"
                    subTotal={pricing.preDealSubTotal || subTotal}
                    totalAmount={booking.pricing?.totalAmount || total}
                    applied={booking.pricing?.couponCode || ''}
                    discount={booking.pricing?.discount || 0}
                    availableDeal={pricing.availableDeal}
                    dealActive={Boolean(booking.pricing?.dealSavings > 0 && !booking.pricing?.discount)}
                    busy={quoting}
                    error={couponError}
                    onApply={applyCoupon}
                    onSelectDeal={selectDeal}
                    onRemove={removeCoupon}
                    onClearError={() => setCouponError('')}
                  />
                </div>
              )}
            </div>
          )}
          <PaymentStep booking={booking} onPaid={() => { allowLeaveRef.current = true; }} onLeave={() => { allowLeaveRef.current = true; }} />
          <button
            type="button"
            onClick={() => setExitOpen(true)}
            className="mt-4 w-full py-2 text-center text-xs font-semibold text-muted underline-offset-2 hover:text-danger hover:underline"
          >
            Cancel payment &amp; go back
          </button>
        </section>
      )}
      <PaymentExitPopup
        open={Boolean(booking) && (blocker.state === 'blocked' || exitOpen)}
        booking={booking}
        onStay={stayOnPayment}
        onConfirmExit={confirmExit}
        busy={cancellingExit}
      />
    </div>
  );
}

const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;
const fieldCls = (err, good) => cx('input h-14 !pl-12 !pr-11 text-base', err && '!border-danger !ring-2 !ring-danger/20', good && '!border-success');

/** Labelled field with leading icon, live status icon, inline error and optional character counter */
function Field({ id, label, icon: Icon, error, good, hint, counter, counterFull, children }) {
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between"><label htmlFor={id} className="text-[15px] font-bold">{label} <span className="text-danger">*</span></label>{counter && <span className={cx('text-[13px] font-bold tabular-nums', counterFull ? 'text-success' : 'text-muted')}>{counter}</span>}</div>
      <div className="relative">
        <Icon size={19} className={cx('pointer-events-none absolute left-4 top-1/2 -translate-y-1/2', error ? 'text-danger' : 'text-muted')} />
        {children}
        {good && <Check size={19} strokeWidth={3} className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-success" />}
        {error && <AlertCircle size={19} className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-danger" />}
      </div>
      {error ? <p role="alert" className="mt-1.5 text-[13px] font-semibold text-danger">{error}</p> : hint ? <p className="mt-1.5 text-[13px] text-muted">{hint}</p> : null}
    </div>
  );
}
