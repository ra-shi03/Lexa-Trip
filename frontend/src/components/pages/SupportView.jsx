import { useEffect, useRef, useState } from 'react';
import { SupportContacts } from './CompanyInfo';
import { Link, useSearchParams } from 'react-router';
import { LifeBuoy, Plus, Send, CalendarCheck, CircleHelp, RotateCcw, Wallet, User, MessageSquare, ChevronRight, Mail, CheckCircle2 } from 'lucide-react';
import { Button, Input, Select, Textarea, Modal, Badge, EmptyState, ErrorState, Skeleton } from '../ui';
import { useSettings } from '../../context/SettingsContext';
import { useToast } from '../../context/ToastContext';
import { useApi } from '../../hooks/useApi';
import { api } from '../../lib/api';
import { useSocket } from '../../lib/socket';
import { cx, timeAgo, dateLabel, money } from '../../lib/format';

const TOPICS = [
  { value: 'booking', label: 'Booking', icon: CalendarCheck, example: 'I need to change my check-in date' },
  { value: 'payment', label: 'Payment', icon: Wallet, example: 'Money was debited but no confirmation' },
  { value: 'refund', label: 'Refund', icon: RotateCcw, example: 'My refund hasn’t arrived' },
  { value: 'account', label: 'Account', icon: User, example: 'I want to update my mobile number' },
  { value: 'other', label: 'Something else', icon: CircleHelp, example: 'Tell us in a few words' },
];
const topicOf = (value) => TOPICS.find((t) => t.value === value) || TOPICS[TOPICS.length - 1];
const FILTERS = [['all', 'All'], ['active', 'Active'], ['done', 'Resolved']];
const isDone = (t) => ['resolved', 'closed'].includes(t.status);
const hasReply = (t) => !isDone(t) && t.messages.at(-1)?.from === 'admin';

/** What the status means to the guest */
function Status({ ticket }) {
  if (ticket.status === 'resolved') return <Badge tone="success">Resolved</Badge>;
  if (ticket.status === 'closed') return <Badge>Closed</Badge>;
  if (hasReply(ticket)) return <Badge tone="primary">Reply received</Badge>;
  return <Badge tone="warning">Waiting for us</Badge>;
}

const bookingName = (b) => `${b.bookingCode} · ${b.snapshot?.propertyName || (b.trip?.from ? `${b.trip.from} → ${b.trip.to}` : b.type)}${b.checkIn ? ` · ${dateLabel(b.checkIn)}` : ''}${b.pricing?.totalAmount ? ` · ${money(b.pricing.totalAmount)}` : ''}`;

/** Every booking a guest might need help with — not only the upcoming ones */
const allBookings = async () => {
  const lists = await Promise.all(['upcoming', 'completed', 'cancelled'].map((tab) => api.get('/me/bookings', { tab, limit: 30 })));
  return { data: [...new Map(lists.flatMap((r) => r.data).map((b) => [b._id, b])).values()] };
};

function NewRequest({ open, bookingId, onClose, onSent }) {
  const toast = useToast();
  const { data: bookings } = useApi(allBookings, [], { enabled: open });
  const [form, setForm] = useState({ category: 'booking', subject: '', message: '', bookingId: bookingId || '' });
  const [busy, setBusy] = useState(false);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const ready = form.subject.trim().length >= 3 && form.message.trim().length >= 3;

  const submit = async () => {
    setBusy(true);
    try {
      const { data } = await api.post('/me/support', { ...form, bookingId: form.bookingId || undefined });
      toast.success('Request sent — we’ll reply here');
      setForm({ category: 'booking', subject: '', message: '', bookingId: '' });
      onSent(data);
    } catch (e) { toast.error(e); } finally { setBusy(false); }
  };

  return (
    <Modal open={open} onClose={onClose} title="New support request" footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button icon={Send} loading={busy} disabled={!ready} onClick={submit}>Send request</Button></>}>
      <div className="space-y-4">
        <div>
          <p className="field-label">What is it about?</p>
          <div className="flex flex-wrap gap-2">
            {TOPICS.map(({ value, label, icon: Icon }) => (
              <button key={value} type="button" aria-pressed={form.category === value} onClick={() => set({ category: value })}
                className={cx('inline-flex h-10 items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold transition active:scale-95', form.category === value ? 'border-primary bg-primary-soft text-primary' : 'border-line hover:border-primary/50')}>
                <Icon size={15} />{label}
              </button>
            ))}
          </div>
        </div>
        <Select label="Related booking" placeholder="Not about a booking" value={form.bookingId} onChange={(e) => set({ bookingId: e.target.value })} options={(bookings || []).map((b) => ({ value: b._id, label: bookingName(b) }))} />
        <Input label="Subject" maxLength={150} placeholder={topicOf(form.category).example} value={form.subject} onChange={(e) => set({ subject: e.target.value })} />
        <Textarea label="How can we help?" rows={5} maxLength={3000} placeholder="What happened, and what would you like us to do?" value={form.message} onChange={(e) => set({ message: e.target.value })} hint={`${form.message.length}/3000`} />
      </div>
    </Modal>
  );
}

function Conversation({ ticket, onClose, onChanged, onNew }) {
  const toast = useToast();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const end = useRef(null);
  const count = ticket?.messages.length;
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [count, ticket?._id]);

  const send = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    try {
      await api.post(`/me/support/${ticket._id}/reply`, { message: text.trim() });
      setText('');
      onChanged();
    } catch (e) { toast.error(e); } finally { setBusy(false); }
  };

  const closed = ticket?.status === 'closed';
  const footer = ticket && (closed
    ? <div className="flex w-full flex-wrap items-center justify-between gap-2"><span className="text-sm text-muted">This request is closed.</span><Button size="sm" icon={Plus} onClick={onNew}>New request</Button></div>
    : (
      <div className="w-full">
        {ticket.status === 'resolved' && <p className="mb-2 text-xs text-muted">Still not solved? Reply and we’ll reopen it.</p>}
        <div className="flex items-end gap-2">
          <textarea className="input min-h-11 flex-1 resize-none py-2.5" rows={text.includes('\n') ? 3 : 1} maxLength={3000} aria-label="Write a reply" placeholder="Write a reply" value={text}
            onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} />
          <Button icon={Send} loading={busy} disabled={!text.trim()} onClick={send} aria-label="Send reply" />
        </div>
      </div>
    ));

  return (
    <Modal open={Boolean(ticket)} onClose={onClose} title={ticket?.subject} footer={footer}>
      {ticket && (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-2 text-xs text-muted">
            <Status ticket={ticket} />
            <span>{topicOf(ticket.category).label}</span>
            {ticket.booking?.bookingCode && <Link to={`/booking/${ticket.booking._id}`} className="font-bold text-primary">Booking {ticket.booking.bookingCode}</Link>}
          </div>
          <div className="space-y-3" aria-live="polite">
            {ticket.messages.map((m, i) => (
              <div key={i} className={cx('animate-fade-up max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm', m.from === 'user' ? 'ml-auto rounded-br-md bg-primary text-white' : 'rounded-bl-md bg-surface')}>
                {m.from === 'admin' && <p className="mb-0.5 flex items-center gap-1 text-[11px] font-bold text-primary"><LifeBuoy size={11} />Support team</p>}
                <p className="whitespace-pre-line break-words">{m.text}</p>
                <p className={cx('mt-1 text-[10px]', m.from === 'user' ? 'text-white/70' : 'text-muted')}>{timeAgo(m.at)}</p>
              </div>
            ))}
            <div ref={end} />
          </div>
        </>
      )}
    </Modal>
  );
}

/** /account/support on the website and in the app */
export function SupportView() {
  const [params, setParams] = useSearchParams();
  const fromBooking = params.get('booking');
  const { brand } = useSettings();
  const { data, loading, error, reload, setData } = useApi(() => api.get('/me/support'), []);
  const [creating, setCreating] = useState(Boolean(fromBooking));
  const [openId, setOpenId] = useState(null);
  const [filter, setFilter] = useState('all');

  const quietReload = () => api.get('/me/support').then(({ data: list }) => setData(list));
  // replies from the team arrive instantly over the socket; after a reconnect, catch up on anything missed
  const live = useSocket('user', {
    'support:ticket': (t) => setData((list) => [t, ...(list || []).filter((x) => x._id !== t._id)].sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt))),
    connect: () => quietReload().catch(() => {}),
  });
  // fallback while the socket is down: quiet polling
  useEffect(() => {
    if (live) return undefined;
    const refresh = () => { if (!document.hidden) quietReload().catch(() => {}); };
    const timer = setInterval(refresh, openId ? 10000 : 30000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId, live]);

  const tickets = data || [];
  const counts = { all: tickets.length, active: tickets.filter((t) => !isDone(t)).length, done: tickets.filter(isDone).length };
  const shown = tickets.filter((t) => filter === 'all' || (filter === 'done' ? isDone(t) : !isDone(t)));
  const closeNew = () => { setCreating(false); if (fromBooking) setParams({}, { replace: true }); };
  const help = [
    ['/account/trips', 'My trips', CalendarCheck], ['/p/faq', 'FAQs', CircleHelp],
    ['/p/cancellation-policy', 'Cancellation', RotateCcw], ['/p/refund-policy', 'Refunds', Wallet],
  ];

  return (
    <div className="space-y-6">
      <header className="rounded-[22px] bg-secondary p-5 text-white">
        <div className="flex items-center gap-3">
          <span className="float grid h-12 w-12 flex-none place-items-center rounded-2xl bg-primary"><LifeBuoy size={24} /></span>
          <div>
            <h1 className="text-xl font-extrabold !text-white">Need a hand?</h1>
            <p className="text-sm text-white/75">Tell us the problem and follow our replies here.</p>
          </div>
        </div>
        <Button block className="mt-4" icon={Plus} onClick={() => setCreating(true)}>New request</Button>
      </header>

      <nav aria-label="Quick help" className="grid grid-cols-4 gap-2.5">
        {help.map(([to, label, Icon]) => (
          <Link key={to} to={to} className="card hover-lift flex flex-col items-center gap-2 py-3.5 text-center text-xs font-bold transition active:scale-95">
            <span className="grid h-10 w-10 place-items-center rounded-2xl bg-primary-soft text-primary"><Icon size={19} /></span>{label}
          </Link>
        ))}
      </nav>

      <section>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-extrabold">Your requests</h2>
          {tickets.length > 0 && (
            <div className="flex gap-1.5" role="group" aria-label="Filter requests">
              {FILTERS.map(([key, label]) => (
                <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)} className={cx('h-9 rounded-full border px-3 text-xs font-bold transition', filter === key ? 'border-primary bg-primary text-white' : 'border-line bg-card')}>{label} {counts[key]}</button>
              ))}
            </div>
          )}
        </div>

        <div className="mt-3 space-y-2.5">
          {loading && !data && [0, 1].map((i) => <Skeleton key={i} className="h-24 w-full rounded-brand" />)}
          {error && !data && <ErrorState error={error} onRetry={reload} />}
          {data && !tickets.length && <div className="card"><EmptyState icon={MessageSquare} title="No requests yet" text="When you raise one, it appears here with our replies." action={<Button icon={Plus} onClick={() => setCreating(true)}>Raise a request</Button>} /></div>}
          {tickets.length > 0 && !shown.length && <div className="card"><EmptyState icon={CheckCircle2} title={filter === 'active' ? 'Nothing waiting' : 'Nothing resolved yet'} /></div>}
          {shown.map((t) => {
            const Icon = topicOf(t.category).icon;
            const last = t.messages.at(-1);
            return (
              <button key={t._id} type="button" onClick={() => setOpenId(t._id)} className={cx('card hover-lift flex w-full items-center gap-3 p-4 text-left transition', hasReply(t) && 'border-primary/50')}>
                <span className="relative grid h-11 w-11 flex-none place-items-center rounded-2xl bg-primary-soft text-primary"><Icon size={20} />{hasReply(t) && <span className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full border-2 border-card bg-primary" />}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-bold">{t.subject}</span>
                  <span className="block truncate text-sm text-muted">{last?.from === 'admin' ? 'Support: ' : 'You: '}{last?.text}</span>
                  <span className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted"><Status ticket={t} />{t.booking?.bookingCode && <span>{t.booking.bookingCode}</span>}<span>{timeAgo(t.updatedAt)}</span></span>
                </span>
                <ChevronRight size={18} className="flex-none text-muted" />
              </button>
            );
          })}
        </div>
      </section>

      <SupportContacts />

      <NewRequest key={fromBooking || 'new'} open={creating} bookingId={fromBooking} onClose={closeNew} onSent={(t) => { closeNew(); setFilter('all'); quietReload().then(() => setOpenId(t._id)); }} />
      <Conversation key={openId || 'none'} ticket={tickets.find((t) => t._id === openId)} onClose={() => setOpenId(null)} onChanged={quietReload} onNew={() => { setOpenId(null); setCreating(true); }} />
    </div>
  );
}
