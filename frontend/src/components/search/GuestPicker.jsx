import { useRef, useState } from 'react';
import { Counter, Button } from '../ui';
import { useOutside } from '../../hooks/useApi';
import { plural } from '../../lib/format';

/** "5,8" (from the address bar) → one entry per child: the age, or '' while it is not chosen */
export function parseAges(text, children) {
  const given = String(text || '').split(',').map((a) => (a.trim() === '' ? '' : Number(a)));
  return Array.from({ length: children }, (_, i) => (Number.isInteger(given[i]) && given[i] >= 0 && given[i] <= 17 ? given[i] : ''));
}

/** Child ages for a link: "5,8", or nothing until every age is chosen */
export const agesParam = (ages = []) => (ages.length && ages.every((a) => a !== '') ? ages.join(',') : '');

/** The ages in an address (?children=2&childAges=5,8) as numbers, or [] until every child has one */
export function agesOf(sp) {
  const ages = parseAges(sp.get('childAges'), Number(sp.get('children') || 0));
  return agesParam(ages) ? ages : [];
}

/** Adds the ages of the children to a set of stay query values */
export const withAges = (params, guests) => (agesParam(guests.childAges) ? { ...params, childAges: agesParam(guests.childAges) } : params);

export function GuestPicker({ value, onChange, maxRooms = 8 }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useOutside(ref, () => setOpen(false), open);
  const { adults, children, rooms } = value;
  const ages = value.childAges || [];
  const set = (k, v) => {
    const next = { ...value, [k]: v };
    if (k === 'rooms' && next.adults < v) next.adults = v; // at least 1 adult per room
    if (k === 'children') next.childAges = Array.from({ length: v }, (_, i) => ages[i] ?? ''); // one age per child
    onChange(next);
  };
  const setAge = (i, age) => onChange({ ...value, childAges: Array.from({ length: children }, (_, n) => (n === i ? age : ages[n] ?? '')) });
  const missing = children > 0 && !agesParam(ages);
  return (
    <div className="search-cell min-w-[170px]" ref={ref}>
      <label>Guests &amp; rooms</label>
      <button type="button" className="cell-value truncate" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        {plural(adults + children, 'guest')}, {plural(rooms, 'room')}
        {missing && <span className="ml-1 text-danger">· add ages</span>}
      </button>
      {open && (
        <div className="animate-fade-up absolute right-0 top-full z-30 mt-2 w-[300px] rounded-brand-lg border border-line bg-card p-4 shadow-pop">
          <Counter label="Adults" sub="13+ years" value={adults} min={rooms} max={rooms * 4} onChange={(v) => set('adults', v)} />
          <Counter label="Children" sub="0–12 years" value={children} min={0} max={rooms * 3} onChange={(v) => set('children', v)} />
          {children > 0 && (
            <div className="mb-2 rounded-brand bg-surface p-3">
              <p className="mb-2 text-xs font-bold text-muted">Age of each child on the day you check in</p>
              <div className="grid grid-cols-2 gap-2">
                {Array.from({ length: children }, (_, i) => (
                  <label key={i} className="block text-xs font-semibold text-muted">
                    Child {i + 1}
                    <select
                      value={ages[i] ?? ''}
                      onChange={(e) => setAge(i, e.target.value === '' ? '' : Number(e.target.value))}
                      className={`mt-1 h-10 w-full rounded-brand border bg-card px-2 text-sm font-semibold text-ink outline-none focus:border-primary ${ages[i] === '' || ages[i] === undefined ? 'border-danger' : 'border-line'}`}
                      aria-label={`Age of child ${i + 1}`}
                    >
                      <option value="">Select age</option>
                      {Array.from({ length: 13 }, (_, a) => <option key={a} value={a}>{a === 0 ? 'Under 1 year' : plural(a, 'year')}</option>)}
                    </select>
                  </label>
                ))}
              </div>
            </div>
          )}
          <Counter label="Rooms" value={rooms} min={1} max={maxRooms} onChange={(v) => set('rooms', v)} />
          <Button size="sm" block className="mt-3" onClick={() => setOpen(false)}>Done</Button>
        </div>
      )}
    </div>
  );
}
