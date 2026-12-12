import { useState } from 'react';
import { Send } from 'lucide-react';
import { Button, Input, Textarea, Popup, SuccessBurst } from '../ui';
import { api } from '../../lib/api';

const EMPTY = { name: '', phone: '', email: '', bookingCode: '', subject: '', message: '' };

/** "Ask our support team" for a visitor who is not signed in. The request lands in Admin → Support. */
export function GuestSupportForm({ open, onClose }) {
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [failed, setFailed] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  const set = (key) => (e) => {
    const value = key === 'phone' ? e.target.value.replace(/\D/g, '').slice(0, 10) : e.target.value;
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((x) => ({ ...x, [key]: undefined }));
    setFailed('');
  };

  const close = () => {
    onClose();
    if (sent) { setSent(false); setForm(EMPTY); }
  };

  const submit = async (e) => {
    e.preventDefault();
    const wrong = {};
    if (form.name.trim().length < 2) wrong.name = 'Enter your name';
    if (!/^[6-9]\d{9}$/.test(form.phone)) wrong.phone = 'Enter a valid 10-digit mobile number';
    if (form.email && !/^\S+@\S+\.\S+$/.test(form.email.trim())) wrong.email = 'Enter a valid email address';
    if (form.subject.trim().length < 3) wrong.subject = 'Tell us what it is about';
    if (form.message.trim().length < 3) wrong.message = 'Write your message';
    setErrors(wrong);
    if (Object.keys(wrong).length) return;
    setBusy(true);
    setFailed('');
    try {
      await api.post('/public/support', form);
      setSent(true);
    } catch (er) {
      if (!er.silent) setFailed(er.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Popup open={open} onClose={close} label="Ask our support team" dismissible={!busy}>
      {sent ? (
        <div className="text-center">
          <SuccessBurst />
          <h2 className="mt-3 text-lg font-extrabold">Request received</h2>
          <p className="mt-1 text-sm text-muted">Our team will contact you on +91 {form.phone}{form.email ? ` or at ${form.email}` : ''}.</p>
          <Button block className="mt-4" onClick={close}>Done</Button>
        </div>
      ) : (
        <form onSubmit={submit} noValidate className="space-y-3">
          <div className="pr-10">
            <h2 className="text-lg font-extrabold">Ask our support team</h2>
            <p className="text-sm text-muted">No login needed. We will call or email you back.</p>
          </div>
          <Input label="Your name" required autoComplete="name" maxLength={80} value={form.name} onChange={set('name')} error={errors.name} />
          <Input label="Mobile number" required type="tel" inputMode="numeric" autoComplete="tel-national" value={form.phone} onChange={set('phone')} error={errors.phone} />
          <Input label="Email (optional)" type="email" autoComplete="email" maxLength={120} value={form.email} onChange={set('email')} error={errors.email} />
          <Input label="Booking ID (optional)" maxLength={40} value={form.bookingCode} onChange={set('bookingCode')} />
          <Input label="Subject" required maxLength={150} value={form.subject} onChange={set('subject')} error={errors.subject} />
          <Textarea label="Message" required maxLength={3000} value={form.message} onChange={set('message')} error={errors.message} />
          {failed && <p role="alert" className="text-sm font-semibold text-danger">{failed}</p>}
          <Button block type="submit" icon={Send} loading={busy}>Send request</Button>
        </form>
      )}
    </Popup>
  );
}
