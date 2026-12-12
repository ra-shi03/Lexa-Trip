import { useEffect, useMemo, useRef, useState } from 'react';
import { PlaneTakeoff } from 'lucide-react';
import { useOutside } from '../../hooks/useApi';

const label = (a) => (a ? `${a.city} (${a.code})` : '');

/** Best matches first: the airport code, then a city that starts with the text, then any city or airport name that contains it */
function matches(airports, text) {
  const t = text.trim().toLowerCase();
  if (!t) return airports.slice(0, 8);
  const score = (a) => {
    const code = a.code.toLowerCase();
    const city = a.city.toLowerCase();
    if (code === t) return 0;
    if (city.startsWith(t)) return 1;
    if (code.startsWith(t)) return 2;
    if (city.includes(t)) return 3;
    if (a.name.toLowerCase().includes(t)) return 4;
    return 9;
  };
  return airports.map((a) => [a, score(a)]).filter(([, s]) => s < 9).sort((x, y) => x[1] - y[1]).map(([a]) => a).slice(0, 8);
}

/** Type a city, airport or code and pick from the list. `value` is the airport code ('' = nothing chosen). */
export function AirportInput({ id, label: title, value, onChange, airports = [], placeholder = 'City or airport' }) {
  const chosen = airports.find((a) => a.code === value);
  const [text, setText] = useState('');
  const [typing, setTyping] = useState(false);
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const ref = useRef(null);
  const list = useMemo(() => matches(airports, typing ? text : ''), [airports, text, typing]);

  // the box shows the chosen airport until the guest starts typing (also after Swap)
  useEffect(() => { if (!typing) setText(chosen ? label(chosen) : value || ''); }, [chosen, value, typing]);

  // leaving the box with one clear match (e.g. "pune") picks it, so the guest isn't left with an empty field
  const close = () => { if (typing && !value && text.trim() && list.length === 1) onChange(list[0].code); setOpen(false); setTyping(false); };
  useOutside(ref, close, open);

  const pick = (a) => { onChange(a.code); setOpen(false); setTyping(false); };
  const onKey = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setAt((i) => Math.min(i + 1, list.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((i) => Math.max(i - 1, 0)); }
    else if (e.key === 'Enter' && open && list[at]) { e.preventDefault(); pick(list[at]); }
    else if (e.key === 'Escape' || e.key === 'Tab') close();
  };

  return (
    <div className="search-cell min-w-[170px]" ref={ref}>
      <label htmlFor={id}>{title}</label>
      <input
        id={id}
        value={text}
        autoComplete="off"
        placeholder={placeholder}
        role="combobox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        onFocus={(e) => { setOpen(true); setAt(0); e.target.select(); }}
        onChange={(e) => { setText(e.target.value); setTyping(true); setOpen(true); setAt(0); if (value) onChange(''); }}
        onKeyDown={onKey}
      />
      {open && (
        <div id={`${id}-list`} role="listbox" className="animate-fade-up absolute left-0 top-full z-30 mt-2 w-full min-w-[300px] overflow-hidden rounded-brand-lg border border-line bg-card py-2 shadow-pop">
          {!typing && <p className="px-4 py-1.5 text-[11px] font-bold uppercase tracking-wide text-muted">Popular airports</p>}
          {list.map((a, i) => (
            <button
              key={a.code}
              type="button"
              role="option"
              aria-selected={i === at}
              className={`flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-surface ${i === at ? 'bg-surface' : ''}`}
              onMouseEnter={() => setAt(i)}
              onClick={() => pick(a)}
            >
              <PlaneTakeoff size={17} className="flex-none text-muted" />
              <span className="min-w-0 flex-1"><b className="text-sm">{a.city}</b><span className="block truncate text-xs text-muted">{a.name}</span></span>
              <span className="rounded-brand bg-surface px-2 py-0.5 text-xs font-bold text-ink">{a.code}</span>
            </button>
          ))}
          {typing && !list.length && <p className="px-4 py-3 text-sm text-muted">No airport found. Try the city name or the 3-letter code.</p>}
        </div>
      )}
    </div>
  );
}
