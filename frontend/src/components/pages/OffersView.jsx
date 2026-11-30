import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { BedDouble, Bus, Plane, LayoutGrid, Copy, Check, ChevronDown, ArrowRight, Clock, TicketPercent, Flame } from 'lucide-react';
import { Button, EmptyState, Img } from '../ui';
import { Container } from '../layout/UserLayout';
import { DealRibbon } from '../stay/StayComponents';
import { useSettings } from '../../context/SettingsContext';
import { useToast } from '../../context/ToastContext';
import { useApi } from '../../hooks/useApi';
import { api } from '../../lib/api';
import { money, cx, dateLabel } from '../../lib/format';
import { dealEnds, dealDaysLeft } from '../../lib/deals';
import { copyText, rememberOffer } from '../../lib/offer';

const SERVICES = {
  hotel: { label: 'Stays', icon: BedDouble, link: '/search', feature: 'hotels', action: 'Find stays' },
  bus: { label: 'Buses', icon: Bus, link: '/bus', feature: 'buses', action: 'Book a bus' },
  flight: { label: 'Flights', icon: Plane, link: '/flights', feature: 'flights', action: 'Search flights' },
};

function Coupon({ offer, services }) {
  const toast = useToast();
  const navigate = useNavigate();
  const [copied, setCopied] = useState(false);
  const [open, setOpen] = useState(false);
  const flat = offer.discountType === 'flat';
  const main = services[0];
  const daysLeft = offer.validTo ? dealDaysLeft({ endDate: offer.validTo }) : null;

  const copy = async () => {
    if (!(await copyText(offer.code))) return toast.error(`Couldn’t copy — your code is ${offer.code}`);
    setCopied(true);
    toast.success(`Code ${offer.code} copied`);
    setTimeout(() => setCopied(false), 2000);
  };
  const use = () => {
    if (services.includes('hotel')) rememberOffer(offer.code);
    navigate(SERVICES[main].link);
  };

  return (
    <article className="card hover-lift flex flex-col overflow-hidden">
      <div className="flex items-center gap-4 bg-primary-soft px-5 py-4">
        <p className="text-primary">
          <span className="block text-3xl font-extrabold leading-none">{flat ? money(offer.value) : `${offer.value}%`}</span>
          <span className="text-xs font-bold uppercase tracking-[.18em]">off</span>
        </p>
        <div className="ml-auto flex gap-1.5">
          {services.map((s) => { const Icon = SERVICES[s].icon; return <span key={s} title={SERVICES[s].label} className="grid h-9 w-9 place-items-center rounded-full bg-card text-primary shadow-sm"><Icon size={17} /><span className="sr-only">{SERVICES[s].label}</span></span>; })}
        </div>
      </div>

      {/* ticket tear line with side notches */}
      <div className="relative" aria-hidden="true">
        <span className="absolute -left-2.5 -top-2.5 h-5 w-5 rounded-full border border-line bg-bg" />
        <span className="absolute -right-2.5 -top-2.5 h-5 w-5 rounded-full border border-line bg-bg" />
        <div className="mx-5 border-t-2 border-dashed border-line" />
      </div>

      <div className="flex flex-1 flex-col px-5 pb-5 pt-4">
        <h3 className="text-lg font-extrabold leading-snug">{offer.title || offer.code}</h3>
        {offer.description && <p className="mt-1 text-sm text-muted">{offer.description}</p>}
        <div className="mt-3 flex flex-wrap gap-1.5 text-xs font-bold">
          {offer.minAmount > 0 && <span className="rounded-full bg-surface px-2.5 py-1">Min. {money(offer.minAmount)}</span>}
          {offer.maxDiscount > 0 && <span className="rounded-full bg-surface px-2.5 py-1">Up to {money(offer.maxDiscount)}</span>}
          {daysLeft !== null && <span className={cx('inline-flex items-center gap-1 rounded-full px-2.5 py-1', daysLeft <= 3 ? 'bg-danger/10 text-danger' : 'bg-surface')}><Clock size={12} />{dealEnds({ endDate: offer.validTo })}</span>}
        </div>

        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="mt-3 flex items-center gap-1 self-start text-xs font-bold text-primary">
          {open ? 'Hide details' : 'View details'}<ChevronDown size={14} className={cx('transition', open && 'rotate-180')} />
        </button>
        {open && (
          <ul className="animate-fade-up mt-2 list-disc space-y-1 pl-4 text-xs text-muted">
            <li>Valid on {services.map((s) => SERVICES[s].label.toLowerCase()).join(', ')}</li>
            <li>{flat ? `Flat ${money(offer.value)} off` : `${offer.value}% off${offer.maxDiscount ? `, up to ${money(offer.maxDiscount)}` : ''}`}</li>
            {offer.minAmount > 0 && <li>Booking amount of {money(offer.minAmount)} or more</li>}
            {offer.perUserLimit > 0 && <li>{offer.perUserLimit === 1 ? 'Once per customer' : `Up to ${offer.perUserLimit} times per customer`}</li>}
            <li>{offer.validTo ? `Valid till ${dateLabel(offer.validTo, { day: 'numeric', month: 'short', year: 'numeric' })}` : 'No end date announced'}</li>
          </ul>
        )}

        <div className="mt-auto pt-4">
          <button type="button" onClick={copy} aria-label={`Copy code ${offer.code}`}
            className={cx('flex w-full items-center justify-between rounded-brand border border-dashed px-4 py-2.5 font-extrabold tracking-[.14em] transition active:scale-[.98]', copied ? 'border-success bg-success/10 text-success' : 'border-primary bg-primary-soft text-primary')}>
            {offer.code}
            <span className="inline-flex items-center gap-1.5 text-xs tracking-normal">{copied ? <><Check size={15} />Copied</> : <><Copy size={15} />Copy</>}</span>
          </button>
          <Button block className="mt-2" iconRight={ArrowRight} onClick={use}>{services.length > 1 ? 'Use offer' : SERVICES[main].action}</Button>
        </div>
      </div>
    </article>
  );
}

/** Stays with a vendor deal running today — no code needed */
function TodaysDeals() {
  const { data } = useApi(() => api.get('/public/home'), [], { live: 'content' });
  const stays = data?.dealStays || [];
  if (!stays.length) return null;
  const dates = data.dealDates ? `?checkIn=${data.dealDates.checkIn.slice(0, 10)}&checkOut=${data.dealDates.checkOut.slice(0, 10)}` : '';
  return (
    <section className="mt-8">
      <h2 className="flex items-center gap-2 text-lg font-extrabold"><Flame size={19} className="text-primary" />Deals of the day</h2>
      <p className="text-sm text-muted">Price already reduced — no code needed.</p>
      <div className="no-scrollbar -mx-4 mt-3 flex gap-3 overflow-x-auto px-4 pb-2">
        {stays.map((p) => (
          <Link key={p._id} to={`/stay/${p.slug}${dates}`} className="hover-lift group relative block h-44 w-64 flex-none overflow-hidden rounded-brand-lg">
            <Img src={p.images?.[0]?.url} alt={p.name} className="absolute inset-0 h-full w-full transition duration-700 group-hover:scale-110" />
            <div className="absolute inset-0 bg-gradient-to-t from-secondary/90 via-secondary/30 to-transparent" />
            <DealRibbon deal={p.deal} compact className="absolute left-3 top-3" />
            <div className="absolute inset-x-0 bottom-0 p-3 text-white">
              <p className="truncate font-extrabold">{p.name}</p>
              <p className="truncate text-xs text-white/80">{[p.city?.name, dealEnds(p.deal)].filter(Boolean).join(' · ')}</p>
              <p className="mt-0.5 text-sm">{p.nightlyOriginal && <s className="mr-1.5 text-white/60">{money(p.nightlyOriginal)}</s>}<b>{money(p.nightlyFrom)}</b><span className="text-white/80"> / night</span></p>
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
}

/** /offers on the website and in the app */
export function OffersView({ offers = [], loading, skeleton }) {
  const { feature } = useSettings();
  const [active, setActive] = useState('all');
  const live = (offer) => offer.services.filter((s) => SERVICES[s] && feature(SERVICES[s].feature));
  const usable = offers.filter((o) => live(o).length);
  const keys = Object.keys(SERVICES).filter((k) => usable.some((o) => live(o).includes(k)));
  const current = keys.includes(active) ? active : 'all';
  const shown = usable.filter((o) => current === 'all' || live(o).includes(current));

  const chip = (key, label, Icon, count) => (
    <button key={key} type="button" aria-pressed={current === key} onClick={() => setActive(key)}
      className={cx('inline-flex h-10 flex-none items-center gap-2 rounded-full border px-4 text-sm font-bold transition active:scale-95', current === key ? 'border-primary bg-primary text-white' : 'border-line bg-card hover:border-primary hover:text-primary')}>
      <Icon size={16} />{label}<span className={cx('rounded-full px-1.5 text-[11px]', current === key ? 'bg-white/25' : 'bg-surface text-muted')}>{count}</span>
    </button>
  );

  return (
    <Container className="py-6">
      <title>Offers | LexaTrip</title>
      <header className="flex items-center gap-4 rounded-[22px] bg-secondary px-5 py-6 text-white">
        <span className="float grid h-14 w-14 flex-none place-items-center rounded-2xl bg-primary"><TicketPercent size={28} /></span>
        <div>
          <h1 className="text-2xl font-extrabold !text-white">Offers &amp; coupons</h1>
          <p className="text-sm text-white/75">{loading ? 'Finding today’s offers…' : usable.length ? `${usable.length} coupon${usable.length === 1 ? '' : 's'} you can use now` : 'New offers appear here'}</p>
        </div>
      </header>

      {loading ? skeleton : (
        <>
          {feature('hotels') && <TodaysDeals />}
          <section className="mt-8">
            <h2 className="text-lg font-extrabold">Coupon codes</h2>
            <p className="text-sm text-muted">Copy a code, or tap the button to start booking. Enter it at checkout.</p>
            {keys.length > 1 && (
              <div className="no-scrollbar -mx-4 mt-3 flex gap-2 overflow-x-auto px-4 py-1" role="group" aria-label="Filter offers">
                {chip('all', 'All', LayoutGrid, usable.length)}
                {keys.map((k) => chip(k, SERVICES[k].label, SERVICES[k].icon, usable.filter((o) => live(o).includes(k)).length))}
              </div>
            )}
            <div key={current} className="animate-fade-up mt-4 grid grid-cols-[repeat(auto-fill,minmax(270px,1fr))] gap-4">
              {shown.map((o) => <Coupon key={o._id} offer={o} services={live(o)} />)}
            </div>
            {!shown.length && <EmptyState icon={TicketPercent} title="No coupons right now" text="Please check back soon." />}
          </section>
        </>
      )}
    </Container>
  );
}
