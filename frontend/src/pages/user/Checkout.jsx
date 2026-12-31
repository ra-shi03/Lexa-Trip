import { rememberedOffer, forgetOffer } from '../../lib/offer';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams, Link, useNavigate, useBlocker } from 'react-router';
import { Check, Calendar, Users, ArrowLeft, ShieldCheck, RotateCcw, Clock, User, Sparkles } from 'lucide-react';
import { Container } from '../../components/layout/UserLayout';
import { PriceBreakdown } from '../../components/stay/StayComponents';
import { PolicyPoints } from '../../components/stay/PolicyPoints';
import { CheckoutCoupons } from '../../components/stay/CheckoutCoupons';
import { ExtraMembers } from '../../components/stay/ExtraMembers';
import { OtherGuests } from '../../components/stay/OtherGuests';
import { StayDatesEditor } from '../../components/stay/StayDatesEditor';
import { PaymentStep } from '../../components/travel/PaymentStep';
import { PaymentExitPopup } from '../../components/travel/PaymentExitPopup';
import { Input, Select, Textarea, Button, Stepper, Img, Alert, PageLoader, ErrorState, Badge } from '../../components/ui';
import { api } from '../../lib/api';
import { useApi } from '../../hooks/useApi';
import { useAuth } from '../../context/AuthContext';
import { useVisitReminder } from '../../hooks/useVisitReminder';
import { ReminderConsent } from '../../components/account/ReminderConsent';
import { useSettings } from '../../context/SettingsContext';
import { useToast } from '../../context/ToastContext';
import { agesOf } from '../../components/search/GuestPicker';
import { dateFull, plural, uid, money, cx } from '../../lib/format';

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
  const [requests, setRequests] = useState('');
  const [errors, setErrors] = useState({});
  const [others, setOthers] = useState([]);
  const [booking, setBooking] = useState(null);
  const [busy, setBusy] = useState(false);
  const [idemKey] = useState(uid);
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
      navigate('/', { replace: true });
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

  const updateDates = (checkIn, checkOut) => {
    const next = new URLSearchParams(sp);
    next.set('checkIn', checkIn);
    next.set('checkOut', checkOut);
    setSp(next, { replace: true });
    setEditDates(false);
  };

  const validate = () => {
    const e = {};
    if (quote?.needsGuestTitle && !guest.title) e.title = 'Choose Mr, Mrs or Ms';
    if (guest.name.trim().length < 2) e.name = 'Enter the guest’s full name';
    if (!/^\S+@\S+\.\S+$/.test(guest.email)) e.email = 'Enter a valid email for your voucher';
    if (!/^[6-9]\d{9}$/.test(guest.phone)) e.phone = 'Enter a valid 10-digit mobile number';
    setErrors(e);
    return !Object.keys(e).length;
  };

  const fillGuest = (name, email, phone) => {
    setGuest((g) => ({
      title: g.title,
      name: String(name || '').replace(/[^A-Za-z .'-]/g, '').slice(0, 60),
      email: String(email || '').trim().toLowerCase(),
      phone: cleanPhone(phone),
    }));
    setErrors({});
  };

  const updateGuests = ({ rooms, adults, children }) => {
    const next = new URLSearchParams(sp);
    next.set('rooms', String(rooms));
    next.set('adults', String(adults));
    next.set('children', String(children));
    if (children !== input.children) next.delete('childAges');
    setSp(next, { replace: true });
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
    if (!validate()) return;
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
  if (!quote) return <PageLoader label="Fetching the latest price…" />;

  const pricing = quote.pricing || {};
  const subTotal = (pricing.baseAmount || 0) + (pricing.extraGuestAmount || 0) + (pricing.mealPlanAmount || 0);
  const totalSavings = (pricing.dealSavings || 0) + (pricing.discount || 0);
  const policy = quote.property.cancellationPolicy;

  return (
    <Container className="py-6 sm:py-10">
      <title>Checkout | LexaTrip</title>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <button onClick={() => navigate(-1)} className="flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-ink"><ArrowLeft size={16} />Back</button>
        <Stepper steps={['Choose room', 'Guest details', 'Payment']} current={booking ? 2 : 1} />
      </div>
      <div className="grid gap-8 lg:grid-cols-[1fr_380px]">
        <div className="space-y-6">
          {!quote.available && <Alert tone="danger" title="Not available">{quote.reason}</Alert>}
          {!booking ? (
            <>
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
                  extraAdultRate={pricing.extraAdultRate}
                  busy={quoting}
                  requests={requests}
                  onChangeGuests={updateGuests}
                  onToggleRequest={toggleChip}
                />
              </div>

              <section className="card card-pad">
                <h2 className="text-lg font-extrabold">Who’s checking in?</h2>
                <p className="mb-4 text-sm text-muted">We’ll send the booking voucher to this email and mobile.</p>

                {travellers?.length > 0 && (
                  <div className="mb-5">
                    <p className="mb-2 text-xs font-bold uppercase tracking-wide text-muted">Quick fill</p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => fillGuest(user?.name, user?.email, user?.phone)}
                        className={cx(
                          'inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-bold transition',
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
                              'inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-bold transition',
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

                <div className="grid gap-4 sm:grid-cols-2">
                  {quote.needsGuestTitle && (
                    <Select label="Title" required error={errors.title} value={guest.title || ''} onChange={(e) => setGuest({ ...guest, title: e.target.value || undefined })} options={[{ value: '', label: 'Choose' }, { value: 'Mr', label: 'Mr' }, { value: 'Mrs', label: 'Mrs' }, { value: 'Ms', label: 'Ms' }]} className="sm:col-span-2" />
                  )}
                  <Input label="Full name (as on ID)" required value={guest.name} error={errors.name} onChange={(e) => setGuest({ ...guest, name: e.target.value })} className="sm:col-span-2" />
                  <Input label="Email" type="email" required value={guest.email} error={errors.email} onChange={(e) => setGuest({ ...guest, email: e.target.value })} />
                  <Input label="Mobile number" inputMode="numeric" maxLength={10} required value={guest.phone} error={errors.phone} onChange={(e) => setGuest({ ...guest, phone: e.target.value.replace(/\D/g, '') })} />
                  {quote.needsGuestTitle && <div className="sm:col-span-2"><OtherGuests count={quote.guests.adults - 1} value={others} onChange={setOthers} /></div>}
                  <ReminderConsent compact source="checkout" className="sm:col-span-2" />
                  <div className="sm:col-span-2">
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
                              'inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-semibold transition',
                              active ? 'border-primary bg-primary-soft text-primary' : 'border-line bg-surface text-muted hover:border-ink/30 hover:text-ink',
                            )}
                          >
                            {active && <Check size={12} strokeWidth={3} />}
                            {c}
                          </button>
                        );
                      })}
                    </div>
                    <Textarea label="Special requests (optional)" rows={3} maxLength={300} value={requests} onChange={(e) => setRequests(e.target.value)} hint="Subject to availability — e.g. early check-in, high floor." />
                  </div>
                </div>
              </section>

              {feature('coupons') && (
                <CheckoutCoupons
                  service="hotel"
                  subTotal={pricing.preDealSubTotal || subTotal}
                  totalAmount={pricing.totalAmount}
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

              <section className="card card-pad">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="flex items-center gap-2 text-lg font-extrabold">
                    <ShieldCheck size={19} className="text-primary" />
                    Property &amp; booking policies
                  </h2>
                  {policy?.type === 'non_refundable' ? (
                    <Badge tone="warning">Non-refundable</Badge>
                  ) : policy?.type === 'supplier' ? (
                    <Badge tone="neutral">Charges depend on the rate</Badge>
                  ) : policy?.freeCancellationHours > 0 ? (
                    <Badge tone="success">Free cancellation ({policy.freeCancellationHours}h prior)</Badge>
                  ) : null}
                </div>
                <PolicyPoints
                  text={policy?.text || 'Cancellation as per property policy.'}
                  icon={RotateCcw}
                  max={4}
                />
              </section>

              <Button size="lg" block loading={busy} disabled={!quote.available || quoting} onClick={proceed}>
                Continue to payment · {money(pricing.totalAmount)}
              </Button>
              {busy && quote.needsGuestTitle && <p role="status" className="text-center text-sm text-muted">Holding your room with the hotel. This can take up to 30 seconds.</p>}
              <p className="text-center text-xs text-muted">By continuing you agree to the property policies and LexaTrip’s <Link to="/p/terms-and-conditions" className="underline">terms</Link>.</p>
            </>
          ) : (
            <section className="card card-pad">
              <h2 className="mb-1 text-lg font-extrabold">Payment</h2>
              <p className="mb-4 text-sm text-muted">Booking ref <b className="text-ink">{booking.bookingCode}</b> · rooms are held while you pay.</p>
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
                        totalAmount={booking.pricing?.totalAmount || pricing.totalAmount}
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
        </div>

        <aside className="space-y-4">
          <div className="card overflow-hidden lg:sticky lg:top-20">
            <div className="flex gap-3 p-4">
              <Img src={quote.property.image} alt={quote.property.name} className="h-20 w-24 flex-none rounded-lg" />
              <div className="min-w-0">
                <p className="font-bold leading-snug">{quote.property.name}</p>
                <p className="text-sm text-muted">{quote.property.city}</p>
                <p className="mt-1 text-sm font-semibold">{quote.roomType.name}</p>
                {quote.roomsLeft > 0 && quote.roomsLeft <= 3 && (
                  <p className="mt-1 inline-flex rounded-full bg-danger/10 px-2 py-0.5 text-[11px] font-bold text-danger">Only {plural(quote.roomsLeft, 'room')} left</p>
                )}
              </div>
            </div>
            <div className="space-y-2 border-t border-line p-4 text-sm">
              <div className="flex items-center justify-between gap-2">
                <p className="flex items-center gap-2"><Calendar size={15} className="text-muted" />{dateFull(quote.checkIn)} → {dateFull(quote.checkOut)}</p>
                {!booking && (
                  <button type="button" onClick={() => setEditDates((v) => !v)} className="text-xs font-bold text-primary hover:underline">
                    {editDates ? 'Close' : 'Edit'}
                  </button>
                )}
              </div>
              {editDates && !booking && <StayDatesEditor checkIn={quote.checkIn} checkOut={quote.checkOut} onApply={updateDates} onCancel={() => setEditDates(false)} />}
              {(quote.property.checkInTime || quote.property.checkOutTime) && (
                <p className="flex items-center gap-2 text-xs text-muted">
                  <Clock size={14} />
                  {quote.property.checkInTime ? `Check-in from ${quote.property.checkInTime}` : ''}
                  {quote.property.checkInTime && quote.property.checkOutTime ? ' · ' : ''}
                  {quote.property.checkOutTime ? `Check-out until ${quote.property.checkOutTime}` : ''}
                </p>
              )}
              <div className="flex items-center justify-between gap-2">
                <p className="flex items-center gap-2"><Users size={15} className="text-muted" />{plural(quote.guests.adults, 'adult')}{quote.guests.children ? `, ${plural(quote.guests.children, 'child', 'children')}` : ''} · {plural(quote.rooms, 'room')}</p>
                {!booking && (
                  <button type="button" onClick={() => membersRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })} className="text-xs font-bold text-primary hover:underline">
                    Edit
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5 pt-1">
                <Badge tone="primary">{quote.ratePlan.name}</Badge>
                {quote.ratePlan.termsBySupplier ? <Badge tone="neutral">Cancellation terms apply</Badge> : quote.ratePlan.refundable ? <Badge tone="success">Refundable</Badge> : <Badge tone="warning">Non-refundable</Badge>}
                {pricing.dealSavings > 0 && <Badge tone="success"><Sparkles size={11} />Deal saved {money(pricing.dealSavings)}</Badge>}
                {pricing.discount > 0 && <Badge tone="success"><Sparkles size={11} />{pricing.couponCode || 'Coupon'} saved {money(pricing.discount)}</Badge>}
                {pricing.extraGuestAmount > 0 && <Badge tone="primary">Extra guest +{money(pricing.extraGuestAmount)}</Badge>}
              </div>
            </div>
            <div className="border-t border-line p-4">
              {totalSavings > 0 && (
                <div className="mb-3 rounded-brand bg-success/10 px-3 py-2 text-xs font-bold text-success">
                  You’re saving {money(totalSavings)} on this booking
                </div>
              )}
              <PriceBreakdown pricing={pricing} nights={quote.nights} rooms={quote.rooms} />
            </div>
          </div>
        </aside>
      </div>
      <PaymentExitPopup
        open={Boolean(booking) && (blocker.state === 'blocked' || exitOpen)}
        booking={booking}
        onStay={stayOnPayment}
        onConfirmExit={confirmExit}
        busy={cancellingExit}
      />
    </Container>
  );
}
