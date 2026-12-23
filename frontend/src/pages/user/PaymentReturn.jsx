import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { Button, Alert, Spinner } from '../../components/ui';

/** Where a redirect gateway (PhonePe, Easebuzz …) brings the guest back: ask the server what happened, then show the booking. */
export default function PaymentReturn() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const orderId = params.get('order');
  const [state, setState] = useState({ status: 'checking' });
  const tries = useRef(0);

  useEffect(() => {
    let stop = false;
    const ask = async () => {
      try {
        const { data } = await api.post('/me/payments/confirm', { orderId });
        if (stop) return;
        if (data.status === 'paid') return navigate(`/booking/${data.booking._id}?new=1`, { replace: true });
        if (data.status === 'pending' && tries.current++ < 20) return setTimeout(ask, 3000); // the bank can take a moment
        setState({ status: data.status, message: data.message, bookingId: data.booking?._id });
      } catch (e) { if (!stop) setState({ status: 'error', message: e.message }); }
    };
    if (orderId) ask(); else setState({ status: 'error', message: 'This payment link is not complete.' });
    return () => { stop = true; };
  }, [orderId, navigate]);

  if (state.status === 'checking') return <div className="grid place-items-center gap-3 py-20 text-center"><Spinner /><p className="font-semibold">Confirming your payment…</p><p className="text-sm text-muted">Please do not close this page.</p></div>;
  return (
    <div className="mx-auto max-w-md space-y-4 px-4 py-16 text-center">
      <Alert tone={state.status === 'pending' ? 'warning' : 'danger'} title={state.status === 'pending' ? 'Payment is still pending' : 'Payment did not complete'}>
        {state.status === 'pending' ? 'Your bank has not confirmed yet. If money was deducted, your booking will be confirmed automatically.' : state.message || 'No money was deducted. You can try again.'}
      </Alert>
      <Button onClick={() => navigate(state.bookingId ? `/booking/${state.bookingId}` : '/account/trips', { replace: true })}>{state.status === 'pending' ? 'View my booking' : 'Back to booking'}</Button>
    </div>
  );
}
