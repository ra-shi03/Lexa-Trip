import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Search, X, ChevronDown, CalendarCheck, CreditCard, RotateCcw, Bus, Plane, CircleHelp, LayoutGrid, LifeBuoy, Mail, SearchX } from 'lucide-react';
import { Button, EmptyState } from '../ui';
import { Container } from '../layout/UserLayout';
import { useSettings } from '../../context/SettingsContext';
import { cx, titleCase } from '../../lib/format';

const TOPICS = {
  booking: { label: 'Bookings', icon: CalendarCheck },
  payment: { label: 'Payments', icon: CreditCard },
  cancellation: { label: 'Cancellations', icon: RotateCcw },
  bus: { label: 'Buses', icon: Bus, feature: 'buses' },
  flight: { label: 'Flights', icon: Plane, feature: 'flights' },
  general: { label: 'General', icon: CircleHelp },
};
const topic = (key) => TOPICS[key] || { label: titleCase(key), icon: CircleHelp };

/** Marks the searched words inside a question or answer */
function Highlight({ text, words }) {
  if (!words.length) return text;
  const split = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
  return text.split(split).map((part, i) => (i % 2 ? <mark key={i} className="rounded bg-primary-soft text-primary">{part}</mark> : part));
}

function Question({ item, open, onToggle, words }) {
  const id = `faq-${item._id}`;
  return (
    <div className={cx('card overflow-hidden transition', open ? 'border-primary/50 shadow-card' : 'hover:border-primary/40')}>
      <h3>
        <button type="button" aria-expanded={open} aria-controls={id} onClick={onToggle} className="flex w-full items-center gap-3 px-4 py-4 text-left">
          <span className={cx('flex-1 text-[15px] font-bold leading-snug', open && 'text-primary')}><Highlight text={item.question} words={words} /></span>
          <span className={cx('grid h-8 w-8 flex-none place-items-center rounded-full transition duration-300', open ? 'rotate-180 bg-primary text-white' : 'bg-surface text-muted')}><ChevronDown size={17} /></span>
        </button>
      </h3>
      {/* 0fr → 1fr animates to the answer's own height */}
      <div id={id} inert={!open} className={cx('grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none', open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0')}>
        <div className="overflow-hidden">
          <p className="whitespace-pre-line border-t border-line px-4 py-3.5 text-sm leading-relaxed text-muted"><Highlight text={item.answer} words={words} /></p>
        </div>
      </div>
    </div>
  );
}

/** /p/faq on the website and in the app: search, topic filter, one-open accordion, and where to go next */
export function FaqView({ faqs = [] }) {
  const { feature } = useSettings();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState('all');
  const [openId, setOpenId] = useState(null);

  const available = useMemo(() => faqs.filter((f) => !TOPICS[f.category]?.feature || feature(TOPICS[f.category].feature)), [faqs, feature]);
  const keys = useMemo(() => {
    const present = [...new Set(available.map((f) => f.category))];
    return present.sort((a, b) => (Object.keys(TOPICS).indexOf(a) + 1 || 99) - (Object.keys(TOPICS).indexOf(b) + 1 || 99));
  }, [available]);

  const words = query.trim().toLowerCase().split(/\s+/).filter((w) => w.length > 1);
  const matching = available.filter((f) => words.every((w) => `${f.question} ${f.answer}`.toLowerCase().includes(w)));
  const current = active !== 'all' && matching.some((f) => f.category === active) ? active : 'all';
  const groups = keys.filter((k) => current === 'all' || k === current).map((k) => [k, matching.filter((f) => f.category === k)]).filter(([, list]) => list.length);

  const chip = (key, label, Icon, count) => (
    <button key={key} type="button" aria-pressed={current === key} disabled={!count} onClick={() => { setActive(key); setOpenId(null); }}
      className={cx('inline-flex h-10 flex-none items-center gap-2 rounded-full border px-4 text-sm font-bold transition active:scale-95 disabled:opacity-40',
        current === key ? 'border-primary bg-primary text-white' : 'border-line bg-card hover:border-primary hover:text-primary')}>
      <Icon size={16} />{label}
      <span className={cx('rounded-full px-1.5 text-[11px]', current === key ? 'bg-white/25' : 'bg-surface text-muted')}>{count}</span>
    </button>
  );

  return (
    <Container className="max-w-3xl py-6">
      <title>FAQs | LexaTrip</title>

      <header className="rounded-[22px] bg-secondary px-5 py-7 text-center text-white">
        <h1 className="text-2xl font-extrabold !text-white">How can we help?</h1>
        <p className="mt-1 text-sm text-white/75">Frequently asked questions</p>
        <label className="mx-auto mt-4 flex h-12 max-w-md items-center gap-2.5 rounded-full bg-card px-4 text-ink shadow-pop focus-within:ring-2 focus-within:ring-primary">
          <Search size={18} className="flex-none text-muted" />
          <input value={query} onChange={(e) => { setQuery(e.target.value); setOpenId(null); }} placeholder="Search, e.g. refund or ticket" aria-label="Search questions" className="min-w-0 flex-1 bg-transparent text-[15px] outline-none" />
          {query && <button type="button" onClick={() => setQuery('')} aria-label="Clear search" className="grid h-7 w-7 flex-none place-items-center rounded-full bg-surface text-muted"><X size={14} /></button>}
        </label>
      </header>

      {keys.length > 1 && (
        <div className="no-scrollbar -mx-4 mt-4 flex gap-2 overflow-x-auto px-4 py-1" role="group" aria-label="Topics">
          {chip('all', 'All', LayoutGrid, matching.length)}
          {keys.map((k) => chip(k, topic(k).label, topic(k).icon, matching.filter((f) => f.category === k).length))}
        </div>
      )}

      <p className="sr-only" aria-live="polite">{words.length ? `${matching.length} questions found` : ''}</p>
      {!groups.length && (
        <EmptyState icon={SearchX} title={words.length ? `Nothing found for “${query.trim()}”` : 'No questions yet'}
          text={words.length ? 'Try a different word, or ask us directly.' : 'Please check back soon.'}
          action={words.length ? <Button variant="outline" onClick={() => setQuery('')}>Show all questions</Button> : null} />
      )}

      {groups.map(([key, list]) => {
        const { label, icon: Icon } = topic(key);
        return (
          <section key={key} className="animate-fade-up mt-6">
            <h2 className="mb-3 flex items-center gap-2.5 text-lg font-extrabold">
              <span className="grid h-9 w-9 place-items-center rounded-xl bg-primary-soft text-primary"><Icon size={18} /></span>{label}
            </h2>
            <div className="space-y-2.5">
              {list.map((f) => <Question key={f._id} item={f} words={words} open={openId === f._id} onToggle={() => setOpenId(openId === f._id ? null : f._id)} />)}
            </div>
          </section>
        );
      })}

      <aside className="card card-pad mt-8 text-center">
        <p className="font-extrabold">Still need help?</p>
        <p className="mt-1 text-sm text-muted">Our team can look into your booking.</p>
        <div className="mt-3 flex flex-wrap justify-center gap-2">
          {feature('supportTickets') && <Button to="/account/support" icon={LifeBuoy}>Raise a request</Button>}
          <Link to="/p/contact-us" className="btn btn-outline"><Mail size={18} />Contact us</Link>
        </div>
      </aside>
    </Container>
  );
}
