import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Plane, Luggage, Check, ArrowRight, Info, Repeat, Search as SearchIcon } from 'lucide-react';
import { Container } from '../Container';
import { FlightSearchForm } from '@/components/search/SearchForms';
import { PaymentStep } from '@/components/travel/PaymentStep';
import { GenderPicker } from '@/components/travel/GenderPicker';
import { TitlePicker } from '@/components/travel/TitlePicker';
import { FlightExtras, extrasTotal, extrasPayload } from '@/components/travel/FlightExtras';
import { Button, Skeleton, EmptyState, ErrorState, Badge, Input, Stepper, Alert, Tabs } from '@/components/ui';
import { useApi } from '@/hooks/useApi';
import { api } from '@/lib/api';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { money, time, duration, dateFull, dateLabel, cx, titleCase, today } from '@/lib/format';
import { validGstin } from '@/lib/gstin';

const stopsLabel = (leg) => (leg.stops ? leg.stopover || `${leg.stops} stop` : 'Non-stop');

/** Departure, duration and arrival of one direction */
function LegLine({ leg, label }) {
  return (
    <div className="flex items-center gap-3">
      <div><p className="text-xl font-extrabold">{time(leg.departure)}</p><p className="text-xs text-muted">{label ? `${label} · ` : ''}{leg.from}</p></div>
      <div className="flex-1 text-center text-xs text-muted">{duration(leg.durationMin)}<div className="my-1 h-px bg-line" />{stopsLabel(leg)}</div>
      <div className="text-right"><p className="text-xl font-extrabold">{time(leg.arrival)}</p><p className="text-xs text-muted">{leg.to}</p></div>
    </div>
  );
}

function FlightCard({ f, onSelect, chosenCode }) {
  const [open, setOpen] = useState(false);
  const cheapest = f.fares[0];
  const back = f.return;
  return (
    <div className={cx('card overflow-hidden transition hover:shadow-card', chosenCode && 'ring-2 ring-primary')}>
      <div className="grid gap-4 p-4 sm:grid-cols-[1.2fr_2fr_1fr] sm:items-center sm:p-5">
        <div className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-lg bg-surface text-xs font-extrabold text-secondary">{f.airlineCode}</span><div><p className="font-bold">{f.airline}</p><p className="text-xs text-muted">{f.flightNo}{back ? ` · ${back.flightNo}` : ''} · {titleCase(f.cabin)}</p></div></div>
        <div className="space-y-3">
          <LegLine leg={f} label={back ? dateFull(f.departure) : ''} />
          {back && <LegLine leg={back} label={dateFull(back.departure)} />}
        </div>
        <div className="flex items-center justify-between gap-3 sm:flex-col sm:items-end">
          <div className="sm:text-right">
            <p className="text-xl font-extrabold">{money(cheapest.total)}</p>
            {back && <p className="text-xs text-muted">both ways</p>}
            {f.seatsLeft <= 4 && <p className="text-xs font-bold text-danger">{f.seatsLeft} seats left</p>}
          </div>
          <Button size="sm" variant={open ? 'outline' : 'primary'} onClick={() => setOpen((o) => !o)}>{open ? 'Hide fares' : chosenCode ? 'Change fare' : 'View fares'}</Button>
        </div>
      </div>
      {open && (
        <div className="grid gap-3 border-t border-line bg-surface/60 p-4 sm:grid-cols-3">
          {f.fares.map((fare) => (
            <div key={fare.code} className={cx('flex flex-col rounded-brand border bg-card p-4', fare.code === chosenCode ? 'border-primary' : 'border-line')}>
              <p className="font-bold">{fare.name}</p>
              <ul className="mt-2 flex-1 space-y-1.5 text-xs text-muted">
                <li className="flex gap-1.5"><Luggage size={13} />Cabin {fare.cabinBaggage} · Check-in {fare.checkInBaggage}</li>
                <li className="flex gap-1.5"><Check size={13} />{fare.changeFee === undefined || fare.changeFee === null ? 'Date change as per airline rules' : fare.changeFee ? `Date change fee from ${money(fare.changeFee)}` : 'Free date change'}</li>
                <li className="flex gap-1.5"><Check size={13} />{fare.cancellationFee}</li>
              </ul>
              <p className="mt-3 text-lg font-extrabold">{money(fare.total)}</p>
              <Button size="sm" className="mt-2" variant={fare.code === chosenCode ? 'outline' : 'primary'} onClick={() => { setOpen(false); onSelect(f, fare); }}>{fare.code === chosenCode ? 'Selected' : 'Select'}</Button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function FlightsPage() {
  const [sp] = useSearchParams();
  const q = Object.fromEntries(sp);
  const has = q.from && q.to && q.date;
  const round = Boolean(q.returnDate);
  const { data, meta, loading, error, reload } = useApi(() => api.get('/public/flights/search', q), [sp.toString()], { enabled: Boolean(has), refreshWhile: (m) => m.searching, refreshEvery: (m) => m.retryIn, refreshLimit: 60 });
  const waiting = loading || Boolean(meta?.searching && !data?.outbound?.length);
  const [editing, setEditing] = useState(false); // the search collapses into a summary pill once results show
  const [sort, setSort] = useState('price');
  const [nonStop, setNonStop] = useState(false);
  const [airline, setAirline] = useState('');
  const [leg, setLeg] = useState('outbound');
  // round trip: one onward and one return fare, booked together; kept per search
  const [picks, setPicks] = useState({ key: '' });
  const chosen = picks.key === sp.toString() ? picks : {};
  const navigate = useNavigate();
  const tab = leg === 'combos' && !data?.combos?.length ? 'outbound' : leg;
  const list = useMemo(() => {
    const landed = tab === 'inbound' && chosen.outbound?.f.arrival;
    const l = (data?.[tab] || []).filter((f) => (!nonStop || (!f.stops && !f.return?.stops)) && (!airline || f.airline === airline) && (!landed || f.departure > landed));
    return [...l].sort((a, b) => (sort === 'price' ? a.fares[0].total - b.fares[0].total : sort === 'duration' ? a.durationMin - b.durationMin : a.departure.localeCompare(b.departure)));
  }, [data, tab, nonStop, airline, sort, chosen.outbound]);
  const airlines = [...new Set((data?.[tab] || []).map((f) => f.airline))];

  const go = (out, back) => {
    const p = new URLSearchParams({ flightId: out.f.id, fareCode: out.fare.code, adults: q.adults || 1, children: q.children || 0, infants: q.infants || 0 });
    if (back) { p.set('returnId', back.f.id); p.set('returnFareCode', back.fare.code); }
    try { sessionStorage.setItem(`lt_flight_${out.f.id}`, JSON.stringify({ f: out.f, fare: out.fare, r: back })); } catch { /* storage unavailable */ }
    navigate(`/flights/book?${p}`);
  };
  const select = (f, fare) => {
    if (!round || tab === 'combos') return go({ f, fare });
    const next = { ...chosen, key: sp.toString(), [tab]: { f, fare } };
    // an onward flight landing after the chosen return leaves can't be paired with it
    if (tab === 'outbound' && next.inbound && next.inbound.f.departure <= f.arrival) delete next.inbound;
    setPicks(next);
    if (tab === 'outbound' && !next.inbound) { setLeg('inbound'); window.scrollTo({ top: 0, behavior: 'smooth' }); }
  };
  const pairTotal = (chosen.outbound?.fare.total || 0) + (chosen.inbound?.fare.total || 0);
  const tabs = [
    { value: 'outbound', label: `${q.from} → ${q.to}` },
    { value: 'inbound', label: `${q.to} → ${q.from}` },
    ...(data?.combos?.length ? [{ value: 'combos', label: `Special round-trip fares from ${money(Math.min(...data.combos.map((c) => c.fares[0].total)))}` }] : []),
  ];
  const heading = tab === 'combos' ? `Special round-trip fares ${q.from} – ${q.to} and back` : tab === 'outbound' ? `Flights ${q.from} → ${q.to}` : `Flights ${q.to} → ${q.from}`;
  const when = tab === 'combos' ? `${dateFull(q.date)} – ${dateFull(q.returnDate)}` : dateFull(tab === 'outbound' ? q.date : q.returnDate);

  return (
    <div className="pb-10">
      <title>Flights | LexaTrip</title>
      {has ? (
        <div className="sticky below-header z-20 border-b border-line bg-bg/95 px-4 py-3 backdrop-blur">
          <button type="button" onClick={() => setEditing((v) => !v)} aria-expanded={editing} className="flex w-full items-center gap-3 rounded-full border border-line bg-card px-4 py-2.5 text-left shadow-sm transition active:scale-[.99]">
            <SearchIcon size={20} className="flex-none text-primary" />
            <span className="min-w-0 flex-1 leading-tight">
              <span className="block truncate text-base font-bold">{q.from} → {q.to}</span>
              <span className="block truncate text-[13px] text-muted">{dateLabel(q.date)}{q.returnDate ? ` – ${dateLabel(q.returnDate)}` : ''} · {Number(q.adults || 1) + Number(q.children || 0) + Number(q.infants || 0)} traveller(s) · {titleCase(q.cabin || 'economy')}</span>
            </span>
            <span className="rounded-full bg-primary-soft px-3 py-1 text-[13px] font-bold text-primary">{editing ? 'Close' : 'Edit'}</span>
          </button>
          {editing && <div className="animate-fade-up mt-3"><FlightSearchForm initial={q} onSearch={() => setEditing(false)} /></div>}
        </div>
      ) : (
        <section className="border-b border-line bg-gradient-to-b from-primary-soft/50 to-bg py-8">
          <Container><h1 className="mb-6 text-3xl font-extrabold">Search cheap flights</h1><FlightSearchForm initial={q} /></Container>
        </section>
      )}
      {has && (
        <Container className="pt-6">
          {round && data && <Tabs className="mb-4" value={tab} onChange={setLeg} tabs={tabs} />}
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div><h1 className="text-xl font-extrabold">{heading}</h1><p className="text-sm text-muted">{when} · {waiting ? 'Searching…' : `${list.length} ${tab === 'combos' ? 'options' : 'flights'}`}</p></div>
            <div className="flex flex-wrap gap-2">
              <button className={cx('chip h-9', nonStop && 'active')} onClick={() => setNonStop(!nonStop)}>Non-stop</button>
              <select className="chip h-9 pr-3 outline-none" value={airline} onChange={(e) => setAirline(e.target.value)}><option value="">All airlines</option>{airlines.map((a) => <option key={a}>{a}</option>)}</select>
              <select className="chip h-9 pr-3 outline-none" value={sort} onChange={(e) => setSort(e.target.value)}><option value="price">Cheapest</option><option value="duration">Fastest</option><option value="departure">Earliest</option></select>
            </div>
          </div>
          {meta?.sandbox && <Alert tone="info" className="mb-4"><span className="flex items-center gap-2"><Info size={15} />These are test flights. Tickets booked now are not real.</span></Alert>}
          {round && tab === 'combos' && <Alert tone="info" className="mb-4"><span className="flex items-center gap-2"><Repeat size={15} />One fare for both ways, sold by the airline as a return ticket.</span></Alert>}
          {round && tab === 'inbound' && chosen.outbound && <p className="mb-3 text-sm text-muted">Showing return flights that leave after your onward flight lands.</p>}
          <div className="space-y-3">
            {waiting && !error && Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-28" />)}
            {error && <ErrorState error={error} onRetry={reload} />}
            {!waiting && !error && !list.length && <div className="card"><EmptyState icon={Plane} title="No flights found" /></div>}
            {list.map((f) => <FlightCard key={f.id} f={f} onSelect={select} chosenCode={chosen[tab]?.f.id === f.id ? chosen[tab].fare.code : null} />)}
          </div>
          {round && (chosen.outbound || chosen.inbound) && (
            <div className="sticky bottom-0 z-30 -mx-4 mt-4 border-t border-line bg-bg/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-brand sm:border sm:shadow-card">
              <div className="flex flex-wrap items-center gap-3">
                {['outbound', 'inbound'].map((side) => (
                  <button key={side} type="button" onClick={() => setLeg(side)} className="min-w-0 flex-1 text-left text-xs">
                    <p className="font-bold">{side === 'outbound' ? 'Onward' : 'Return'}</p>
                    {chosen[side] ? <p className="truncate text-muted">{chosen[side].f.airline} · {time(chosen[side].f.departure)} · {money(chosen[side].fare.total)}</p> : <p className="text-primary">Choose a flight</p>}
                  </button>
                ))}
                <div className="text-right"><p className="text-lg font-extrabold">{money(pairTotal)}</p><p className="text-[11px] text-muted">both ways</p></div>
                <Button disabled={!chosen.outbound || !chosen.inbound} onClick={() => go(chosen.outbound, chosen.inbound)} iconRight={ArrowRight}>Continue</Button>
              </div>
            </div>
          )}
        </Container>
      )}
    </div>
  );
}

/** One direction of the trip on the passenger page */
function LegSummary({ leg, label, fare }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <p className="text-xs font-bold uppercase text-muted">{label}</p>
        <p className="font-bold">{leg.from} → {leg.to} · {dateFull(leg.departure)}</p>
        <p className="text-muted">{time(leg.departure)} – {time(leg.arrival)} · {duration(leg.durationMin)} · {stopsLabel(leg)} · {leg.airline} {leg.flightNo}</p>
      </div>
      {fare && <Badge tone="primary">{fare.name}</Badge>}
    </div>
  );
}

export function FlightBookPage() {
  const [sp] = useSearchParams();
  const { user } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const flightId = sp.get('flightId');
  const returnId = sp.get('returnId') || undefined;
  const returnFareCode = sp.get('returnFareCode') || undefined;
  const cached = useMemo(() => { try { return JSON.parse(sessionStorage.getItem(`lt_flight_${flightId}`)); } catch { return null; } }, [flightId]);
  const counts = { adult: Number(sp.get('adults') || 1), child: Number(sp.get('children') || 0), infant: Number(sp.get('infants') || 0) };
  const initialPax = Object.entries(counts).flatMap(([type, n]) => Array.from({ length: n }, () => ({ type, fullName: '', title: '', gender: '', dob: '', passportNumber: '', passportExpiry: '', nationality: 'India' })));
  const [pax, setPax] = useState(initialPax);
  const [chosen, setChosen] = useState({}); // paid seats, meals and baggage
  const [contact, setContact] = useState({ name: user?.name || '', email: user?.email || '', phone: user?.phone || '' });
  const [useGst, setUseGst] = useState(false);
  const [gst, setGst] = useState({ number: '', name: '', address: '', email: '' });
  const [booking, setBooking] = useState(null);
  const [busy, setBusy] = useState(false);
  // live price and what each passenger must give, asked from the airline before the form
  const quote = useApi(() => api.get('/public/flights/quote', { flightId, fareCode: sp.get('fareCode'), returnId, returnFareCode, adults: counts.adult, children: counts.child, infants: counts.infant }), [sp.toString()], { enabled: Boolean(cached) });

  if (!cached || (returnId && !cached.r)) return <Container className="py-16"><EmptyState icon={Plane} title="Flight selection expired" action={<Button to="/flights">Search again</Button>} /></Container>;
  const { f } = cached;
  const back = cached.r?.f || f.return; // a separate return flight, or the way back of a special return fare
  const fare = quote.data?.fare || cached.fare;
  const retFare = quote.data?.ret?.fare || cached.r?.fare;
  const shownTotal = cached.fare.total + (cached.r?.fare.total || 0);
  const total = quote.data?.total ?? shownTotal;
  const added = extrasTotal(chosen);
  const query = { flightId, fareCode: sp.get('fareCode'), returnId, returnFareCode, adults: counts.adult, children: counts.child, infants: counts.infant };
  const need = quote.data?.required || { adult: {}, child: { dob: true }, infant: { dob: true } };
  const gstRule = quote.data?.gst || { allowed: false, mandatory: false };
  const set = (i, patch) => setPax(pax.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const clean = (p) => Object.fromEntries(Object.entries(p).filter(([k, v]) => v !== '' && !(k === 'nationality' && !p.passportNumber)));

  const book = async () => {
    if (!user) return navigate(`/login?next=${encodeURIComponent(`/flights/book?${sp}`)}`);
    if (!/^\S+@\S+\.\S+$/.test(contact.email.trim())) return toast.error('Enter your email address: your e-ticket and invoice are sent there');
    if (pax.some((p) => p.fullName.trim().split(/\s+/).length < 2 || !p.title || !p.gender || (p.gender === 'other' && !p.ticketGender))) return toast.error('Choose a title and enter first and last name and gender for every passenger (as on ID)');
    if (pax.some((p) => !p.dob || (need[p.type]?.passport && !p.passportNumber) || (need[p.type]?.passportExpiry && !p.passportExpiry))) return toast.error('Fill the date of birth and passport details asked for each passenger');
    if ((useGst || gstRule.mandatory) && !validGstin(gst.number)) return toast.error('This GSTIN is not valid. Please check it.');
    setBusy(true);
    try {
      const { data } = await api.post('/me/bookings/flight', { flightId, fareCode: sp.get('fareCode'), returnId, returnFareCode, passengers: pax.map(clean), extras: extrasPayload(chosen), primaryGuest: contact, gst: useGst || gstRule.mandatory ? gst : undefined });
      setBooking(data);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) { toast.error(e); } finally { setBusy(false); }
  };

  return (
    <Container className="max-w-4xl py-6">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3"><h1 className="text-xl font-extrabold">{f.from} → {f.to}{back ? ` → ${f.from}` : ''} · {back ? 'Round trip' : `${f.airline} ${f.flightNo}`}</h1><Stepper steps={['Flight', 'Passengers', 'Payment']} current={booking ? 2 : 1} /></div>
      <div className="card card-pad mb-5 space-y-4 text-sm">
        <LegSummary leg={f} label={back ? 'Onward' : 'Flight'} fare={fare} />
        {back && <><div className="divider" /><LegSummary leg={back} label="Return" fare={retFare} /></>}
        <div className="divider" />
        <div className="flex items-center justify-between gap-4">
          <p className="text-[11px] text-muted">{quote.loading ? 'Checking the latest fare…' : `Total for all passengers${back ? ', both ways' : ''}${added ? `, with ${money(added)} of extras` : ''}`}</p>
          {quote.loading ? <Skeleton className="h-6 w-24" /> : <p className="text-xl font-extrabold">{money(total + added)}</p>}
        </div>
      </div>
      {quote.data?.changed || (quote.data && Math.round(total) !== Math.round(shownTotal)) ? <Alert tone="warning" className="mb-4">The airline changed this fare to {money(total)}. Continue only if the new price is fine.</Alert> : null}
      {quote.error && <ErrorState error={quote.error} onRetry={quote.reload} />}
      {booking ? (
        <div className="card card-pad"><h2 className="mb-5 font-extrabold">Payment · {booking.bookingCode}</h2><PaymentStep booking={booking} /></div>
      ) : !quote.error && (
        <div className="space-y-4">
          {pax.map((p, i) => (
            <div key={i} className="card card-pad">
              <p className="mb-3 font-bold">{titleCase(p.type)} {pax.slice(0, i + 1).filter((x) => x.type === p.type).length}{p.type === 'child' ? ' (2–11 years)' : p.type === 'infant' ? ' (under 2)' : ''}</p>
              <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
                <div className="sm:col-span-2"><TitlePicker type={p.type} value={p.title} onChange={(patch) => set(i, patch)} /></div>
                <Input label="First and last name (as on ID)" value={p.fullName} onChange={(e) => set(i, { fullName: e.target.value })} />
                <GenderPicker gender={p.gender} ticketGender={p.ticketGender} onChange={(patch) => set(i, patch)} />
                <Input label="Date of birth" type="date" max={today()} value={p.dob} onChange={(e) => set(i, { dob: e.target.value })} />
                {need[p.type]?.passport && (
                  <>
                    <Input label="Passport number" value={p.passportNumber} onChange={(e) => set(i, { passportNumber: e.target.value.toUpperCase() })} />
                    <Input label="Passport expiry" type="date" min={today()} value={p.passportExpiry} onChange={(e) => set(i, { passportExpiry: e.target.value })} />
                    <Input label="Nationality" value={p.nationality} onChange={(e) => set(i, { nationality: e.target.value })} />
                  </>
                )}
              </div>
            </div>
          ))}
          {quote.data && <FlightExtras params={query} passengers={pax} chosen={chosen} onChange={setChosen} />}
          <div className="card card-pad grid gap-3 sm:grid-cols-3">
            <Input label="Contact name" value={contact.name} onChange={(e) => setContact({ ...contact, name: e.target.value })} />
            <Input label="Email (e-ticket and invoice are sent here)" type="email" value={contact.email} onChange={(e) => setContact({ ...contact, email: e.target.value })} />
            <Input label="Mobile" maxLength={10} value={contact.phone} onChange={(e) => setContact({ ...contact, phone: e.target.value.replace(/\D/g, '') })} />
          </div>
          {(gstRule.allowed || gstRule.mandatory) && (
            <div className="card card-pad space-y-3">
              {gstRule.mandatory ? <p className="font-bold">GST details (required for this fare)</p> : (
                <label className="flex items-center gap-2 font-bold"><input type="checkbox" checked={useGst} onChange={(e) => setUseGst(e.target.checked)} />Add company GST details to this ticket</label>
              )}
              {(useGst || gstRule.mandatory) && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Input label="GSTIN" maxLength={15} value={gst.number} onChange={(e) => setGst({ ...gst, number: e.target.value.toUpperCase() })} />
                  <Input label="Company name" value={gst.name} onChange={(e) => setGst({ ...gst, name: e.target.value })} />
                  <Input label="Company address" value={gst.address} onChange={(e) => setGst({ ...gst, address: e.target.value })} />
                  <Input label="Company email" value={gst.email} onChange={(e) => setGst({ ...gst, email: e.target.value })} />
                </div>
              )}
            </div>
          )}
          <Button size="lg" block loading={busy} disabled={quote.loading} onClick={book} iconRight={ArrowRight}>Continue to payment</Button>
        </div>
      )}
    </Container>
  );
}
