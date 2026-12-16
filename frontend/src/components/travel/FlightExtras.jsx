import { useState } from 'react';
import { Armchair, Luggage, Plus, Utensils } from 'lucide-react';
import { Button, ErrorState, Select, Skeleton } from '../ui';
import { useApi } from '../../hooks/useApi';
import { api } from '../../lib/api';
import { cx, money, titleCase } from '../../lib/format';

const LISTS = [['baggage', 'Extra baggage', Luggage], ['meal', 'Meals', Utensils]];
const PAX_CODE = { adult: 0, child: 1 };

/** Total of what is chosen; `chosen` is { "passenger|group": { option, price, name } } */
export const extrasTotal = (chosen) => Object.values(chosen).reduce((sum, x) => sum + x.price, 0);
/** The same choices as the booking API takes them */
export const extrasPayload = (chosen) => Object.entries(chosen).map(([key, x]) => {
  const [passenger, group] = key.split('|');
  return { passenger: Number(passenger), group, option: x.option };
});

/** One flight segment's seats: pick a passenger, then tap a seat */
function SeatMap({ group, people, chosen, pick }) {
  const [active, setActive] = useState(people[0].index);
  const mine = (i) => chosen[`${i}|${group.id}`];
  const holder = (seat) => people.find((p) => mine(p.index)?.option === seat.id);
  const tap = (seat) => {
    const owner = holder(seat);
    if (owner) return pick(owner.index, group.id, null);
    pick(active, group.id, seat);
    const next = people.find((p) => p.index !== active && !mine(p.index));
    if (next) setActive(next.index);
  };

  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-2">
        {people.map((p) => (
          <button key={p.index} type="button" className="chip" aria-pressed={active === p.index} onClick={() => setActive(p.index)}>
            {p.label}{mine(p.index) ? ` · ${mine(p.index).name}` : ''}
          </button>
        ))}
      </div>
      <div className="max-h-96 overflow-auto rounded-brand border border-line p-2">
        <div className="mx-auto w-max space-y-1">
          {group.rows.map((row, r) => (
            <div key={r} className="flex gap-1">
              {row.map((seat) => {
                const owner = holder(seat);
                const allowed = owner || (seat.available && seat.paxTypes.includes(PAX_CODE[people.find((p) => p.index === active).type]));
                return (
                  <button
                    key={seat.id} type="button" disabled={!allowed} aria-pressed={Boolean(owner)} onClick={() => tap(seat)}
                    aria-label={`Seat ${seat.id}, ${allowed ? money(seat.price) : 'not available'}${owner ? `, chosen for ${owner.label}` : ''}`}
                    className={cx(
                      'grid h-11 w-11 shrink-0 place-content-center rounded-lg border text-xs font-bold leading-tight',
                      seat.aisle && 'mr-4',
                      owner ? 'border-primary bg-primary text-white' : allowed ? 'border-line hover:border-primary' : 'border-transparent bg-surface text-muted opacity-50',
                    )}
                  >
                    {seat.id}
                    {allowed && <span className="block text-[9px] font-medium">{seat.price ? money(seat.price) : 'Free'}</span>}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * Paid seats, meals and extra baggage of a quoted flight. Asked from the airline only when the guest opens it.
 * `params` is the quote's query; `passengers` the passenger form rows (infants get none).
 */
export function FlightExtras({ params, passengers, chosen, onChange }) {
  const [open, setOpen] = useState(false);
  const [segment, setSegment] = useState(null);
  const extras = useApi(() => api.get('/public/flights/extras', params), [JSON.stringify(params)], { enabled: open });
  const count = {};
  const people = passengers.map((p, index) => {
    count[p.type] = (count[p.type] || 0) + 1;
    return { index, type: p.type, label: p.fullName.trim().split(/\s+/)[0] || `${titleCase(p.type)} ${count[p.type]}` };
  }).filter((p) => p.type !== 'infant');

  const pick = (passenger, group, option) => {
    const next = { ...chosen };
    if (option) next[`${passenger}|${group}`] = { option: option.id, name: option.name, price: option.price };
    else delete next[`${passenger}|${group}`];
    onChange(next);
  };

  const groups = extras.data || [];
  const seatGroups = groups.filter((g) => g.kind === 'seat');
  const seats = seatGroups.find((g) => g.id === segment) || seatGroups[0];

  return (
    <div className="card card-pad space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-bold">Seats, meals and extra baggage</p>
          <p className="text-xs text-muted">Optional, at the airline&apos;s price{extrasTotal(chosen) ? ` · ${money(extrasTotal(chosen))} added` : ''}</p>
        </div>
        {!open && <Button variant="outline" size="sm" icon={Plus} onClick={() => setOpen(true)}>Add</Button>}
      </div>
      {open && (extras.loading ? <Skeleton className="h-24 w-full" />
        : extras.error ? <ErrorState error={extras.error} onRetry={extras.reload} />
          : !groups.length ? <p className="text-sm text-muted">The airline offers nothing extra to add to this fare.</p>
            : (
              <>
                {LISTS.map(([kind, title, Icon]) => {
                  const list = groups.filter((g) => g.kind === kind);
                  if (!list.length) return null;
                  return (
                    <div key={kind} className="space-y-3">
                      <p className="flex items-center gap-2 text-sm font-bold"><Icon size={15} />{title}</p>
                      {list.map((g) => (
                        <div key={g.id}>
                          <p className="mb-2 text-xs font-bold uppercase text-muted">{g.route}</p>
                          <div className="grid gap-3 sm:grid-cols-2">
                            {people.map((p) => (
                              <Select
                                key={p.index} label={p.label} placeholder="None" value={chosen[`${p.index}|${g.id}`]?.option || ''}
                                onChange={(e) => pick(p.index, g.id, g.options.find((o) => o.id === e.target.value))}
                                options={g.options.filter((o) => o.paxTypes.includes(PAX_CODE[p.type])).map((o) => ({ value: o.id, label: `${o.name} · ${o.price ? money(o.price) : 'Free'}` }))}
                              />
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  );
                })}
                {seats && people.length > 0 && (
                  <div className="space-y-3">
                    <p className="flex items-center gap-2 text-sm font-bold"><Armchair size={15} />Seats</p>
                    {seatGroups.length > 1 && (
                      <div className="flex flex-wrap gap-2">
                        {seatGroups.map((g) => <button key={g.id} type="button" className="chip" aria-pressed={g.id === seats.id} onClick={() => setSegment(g.id)}>{g.route}</button>)}
                      </div>
                    )}
                    <SeatMap key={seats.id} group={seats} people={people} chosen={chosen} pick={pick} />
                  </div>
                )}
              </>
            ))}
    </div>
  );
}
