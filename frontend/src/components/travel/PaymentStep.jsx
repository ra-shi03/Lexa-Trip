import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { CreditCard, Smartphone, Landmark, Wallet, Lock, Clock, ShieldCheck } from 'lucide-react';
import { api } from '../../lib/api';
import { useToast } from '../../context/ToastContext';
import { useSettings } from '../../context/SettingsContext';
import { Button, Alert } from '../ui';
import { money, cx } from '../../lib/format';
import { PaymentFailedPopup, HoldExpiredPopup } from './BookingPopups';

const METHODS = { upi: ['UPI', Smartphone, 'GPay, PhonePe, Paytm & more'], card: ['Credit / Debit card', CreditCard, 'Visa, Mastercard, RuPay'], netbanking: ['Net banking', Landmark, 'All major banks'], wallet: ['Wallets', Wallet, 'Paytm, Amazon Pay'] };

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error('Could not load payment gateway'));
    document.body.appendChild(s);
  });
}

/**
 * Generic payment step for hotel / bus / flight bookings.
 * - mock gateway: sandbox buttons (success / failure / pending) for end-to-end testing
 * - razorpay: opens Razorpay Checkout, then verifies the signature server-side
 */
export function PaymentStep({ booking, onPaid, onLeave }) {
  const { payment, features, booking: rules } = useSettings();
  // Admin → Toggle management. Buses and flights are ticketed by the provider, so they are always paid online.
  const stay = booking.type === 'hotel';
  const online = !stay || features?.onlinePayment !== false;
  const cashOn = stay && !booking.provider && features?.cashPayment === true; // supplier (API) stays are paid online
  const overLimit = cashOn && rules?.maxCashAmount > 0 && booking.pricing.totalAmount > rules.maxCashAmount;
  const cash = cashOn && !overLimit;
  const [choice, setChoice] = useState('online');
  const atProperty = cash && (!online || choice === 'at_property');
  const gateways = payment?.gateways || [];
  const [gatewayId, setGatewayId] = useState('');
  const chosen = gateways.some((g) => g.id === gatewayId) ? gatewayId : gateways[0]?.id; // the admin's first gateway until the guest picks
  const methods = (payment?.methods || Object.keys(METHODS)).filter((m) => METHODS[m]);
  const [method, setMethod] = useState(methods[0] || 'upi');
  const [order, setOrder] = useState(null);
  const [orderError, setOrderError] = useState('');
  const [busy, setBusy] = useState(false);
  const [left, setLeft] = useState(null);
  const toast = useToast();
  const navigate = useNavigate();
  const [failed, setFailed] = useState(null); // message → "payment didn't go through" popup
  const [expiredSeen, setExpiredSeen] = useState(false);

  const loadOrder = () => {
    if (!online) return;
    setOrderError('');
    setOrder(null);
    api.post('/me/payments/order', { bookingId: booking._id, gateway: chosen })
      .then(({ data }) => setOrder(data))
      .catch((e) => {
        setOrderError(e.message || 'Could not initialize payment order');
        if (!e.silent) toast.error(e);
      });
  };

  useEffect(() => {
    loadOrder();
  }, [booking._id, booking.pricing?.totalAmount, online, chosen]);

  const holdUntil = order?.holdExpiresAt || booking.holdExpiresAt;

  useEffect(() => {
    if (!holdUntil) return undefined;
    const tick = () => setLeft(Math.max(0, Math.floor((new Date(holdUntil) - Date.now()) / 1000)));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [holdUntil]);

  const payLater = async () => {
    setBusy(true);
    try {
      const { data, message } = await api.post('/me/payments/at-property', { bookingId: booking._id });
      toast.success(message);
      done(data);
    } catch (e) { toast.error(e); setBusy(false); }
  };

  const done = (b) => { onPaid?.(b); navigate(`/booking/${booking._id}?new=1`, { replace: true }); };

  const pay = async (outcome = 'success') => {
    setBusy(true);
    try {
      if (order.gateway === 'mock') {
        const { data, message } = await api.post('/me/payments/mock', { orderId: order.orderId, outcome, method });
        if (data?.status === 'pending') toast.info(message);
        else done(data);
      } else if (order.redirectUrl) {
        window.location.assign(order.redirectUrl); // the gateway's own page (PhonePe, Easebuzz …), then back to /payment/return
        return;
      } else {
        await loadScript('https://checkout.razorpay.com/v1/checkout.js');
        if (!window.Razorpay) throw new Error('Razorpay checkout could not load. Please check your internet connection.');
        if (!order?.keyId || order.keyId === 'mock') throw new Error('Razorpay key is missing from server configuration.');
        const rzp = new window.Razorpay({
          key: order.keyId,
          order_id: order.orderId,
          amount: Math.round(order.amount * 100),
          currency: order.currency || 'INR',
          name: 'LexaTrip',
          description: `Booking ${order.bookingCode}`,
          prefill: {
            name: order.prefill?.name || '',
            email: order.prefill?.email || '',
            contact: order.prefill?.phone || '',
            method,
          },
          theme: { color: getComputedStyle(document.documentElement).getPropertyValue('--lt-primary').trim() || '#F26B1D' },
          handler: async (resp) => {
            try {
              const { data } = await api.post('/me/payments/verify', { orderId: resp.razorpay_order_id, paymentId: resp.razorpay_payment_id, signature: resp.razorpay_signature, method });
              done(data);
            } catch (e) { setFailed(e.message); setBusy(false); }
          },
          modal: { ondismiss: () => setBusy(false) },
        });
        rzp.on('payment.failed', (resp) => { setFailed(resp?.error?.description || 'The bank declined this payment. No money was deducted.'); setBusy(false); });
        rzp.open();
        return;
      }
    } catch (e) {
      if (!e.silent) setFailed(e.message || 'Payment failed — no money was deducted.');
    }
    setBusy(false);
  };

  const expired = left === 0;
  const restart = () => {
    onLeave?.();
    navigate(booking.type === 'bus' ? '/bus' : booking.type === 'flight' ? '/flights' : '/search', { replace: true });
  };
  return (
    <div className="space-y-5">
      <PaymentFailedPopup open={Boolean(failed)} message={failed} onClose={() => setFailed(null)} onRetry={() => { setFailed(null); pay('success'); }} />
      <HoldExpiredPopup open={expired && !expiredSeen} onClose={() => setExpiredSeen(true)} onRestart={restart} />
      {left !== null && (
        <div className={cx('flex items-center gap-2 rounded-brand px-4 py-3 text-sm font-semibold', expired ? 'bg-danger/10 text-danger' : 'bg-warning/10 text-warning')}>
          <Clock size={17} />
          {expired ? 'Your hold has expired — please start a new booking.' : `We’re holding this for you · ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')} left`}
        </div>
      )}
      {online && cash && (
        <div className="grid grid-cols-2 gap-2 rounded-brand bg-surface p-1" role="group" aria-label="How to pay">
          {[['online', 'Pay online now'], ['at_property', 'Pay at property']].map(([key, label]) => (
            <button key={key} type="button" aria-pressed={choice === key} onClick={() => setChoice(key)} className={cx('h-11 rounded-brand text-sm font-bold transition', choice === key ? 'bg-card text-primary shadow-card' : 'text-muted')}>{label}</button>
          ))}
        </div>
      )}
      {overLimit && <p className="text-sm text-muted">Pay at property is available for bookings up to {money(rules.maxCashAmount)}.</p>}
      {!online && !cash && <Alert tone="warning" title="This booking can’t be paid right now">Online payment is paused. Please try a smaller booking or check back later.</Alert>}

      {atProperty ? (
        <>
          <Alert tone="info" title="Pay when you arrive">Your room is booked now. Pay {money(booking.pricing.totalAmount, true)} to the property at check-in.</Alert>
          <Button size="lg" block icon={Wallet} loading={busy} disabled={expired} onClick={payLater}>Confirm — pay {money(booking.pricing.totalAmount, true)} at property</Button>
        </>
      ) : online && (
        <>
      {gateways.length > 1 && (
        <div className={cx('grid gap-2 rounded-brand bg-surface p-1', gateways.length > 2 ? 'grid-cols-3' : 'grid-cols-2')} role="group" aria-label="Pay with">
          {gateways.map((g) => (
            <button key={g.id} type="button" aria-pressed={chosen === g.id} onClick={() => setGatewayId(g.id)} className={cx('h-11 rounded-brand text-sm font-bold transition', chosen === g.id ? 'bg-card text-primary shadow-card' : 'text-muted')}>{g.label}</button>
          ))}
        </div>
      )}
      {order?.redirectUrl ? (
        <Alert tone="info" title={`Pay with ${gateways.find((g) => g.id === order.gateway)?.label || 'the gateway'}`}>You will go to the secure payment page to pay by UPI, card or net banking, then come straight back here.</Alert>
      ) : (
      <div className="grid gap-3 sm:grid-cols-2">
        {methods.map((m) => {
          const [label, Icon, sub] = METHODS[m];
          return (
            <button key={m} type="button" onClick={() => setMethod(m)} className={cx('flex items-center gap-3 rounded-brand border-2 p-4 text-left transition', method === m ? 'border-primary bg-primary-soft/40' : 'border-line hover:border-ink/30')}>
              <span className={cx('grid h-10 w-10 place-items-center rounded-full', method === m ? 'bg-primary text-white' : 'bg-surface text-ink')}><Icon size={19} /></span>
              <span><span className="block text-sm font-bold">{label}</span><span className="block text-xs text-muted">{sub}</span></span>
            </button>
          );
        })}
      </div>
      )}
      {order?.gateway === 'mock' && (
        <Alert tone="info" title="Sandbox payments">No real money is charged. Use the buttons below to simulate gateway outcomes. Save live gateway keys under Admin → Payment gateways to go live.</Alert>
      )}
      {orderError && (
        <Alert tone="danger" title="Could not connect to payment gateway">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{orderError}</span>
            <Button size="xs" variant="outline" onClick={loadOrder}>Retry</Button>
          </div>
        </Alert>
      )}
      <Button size="lg" block icon={Lock} loading={busy || (!order && !orderError)} disabled={expired || !order} onClick={() => pay('success')}>Pay {money(booking.pricing.totalAmount, true)}</Button>
      {order?.gateway === 'mock' && (
        <div className="flex flex-wrap justify-center gap-2">
          <Button size="xs" variant="ghost" disabled={busy || expired} onClick={() => pay('failure')}>Simulate failure</Button>
          <Button size="xs" variant="ghost" disabled={busy || expired} onClick={() => pay('pending')}>Simulate pending</Button>
        </div>
      )}
        </>
      )}
      <p className="flex items-center justify-center gap-1.5 text-xs text-muted"><ShieldCheck size={14} />Payments are encrypted and processed by a PCI-DSS compliant gateway</p>
    </div>
  );
}
