import { useState } from 'react';
import { isoDate, addDays, today } from '@/lib/format';
import { Button } from '@/components/ui';

/** Change check-in / check-out on checkout. The parent re-quotes when `onApply` gives it the new days. */
export function StayDatesEditor({ checkIn, checkOut, onApply, onCancel }) {
  const [ci, setCi] = useState(isoDate(checkIn));
  const [co, setCo] = useState(isoDate(checkOut));
  const pickIn = (v) => { setCi(v); if (v && co <= v) setCo(isoDate(addDays(v, 1))); };
  const valid = ci && co && ci >= today() && co > ci;
  return (
    <div className="space-y-3 border-t border-line bg-surface/60 p-3.5 text-sm">
      <div className="grid grid-cols-2 gap-3">
        <label className="block text-xs font-semibold text-muted">Check-in
          <input type="date" className="input mt-1 w-full" min={today()} value={ci} onChange={(e) => pickIn(e.target.value)} />
        </label>
        <label className="block text-xs font-semibold text-muted">Check-out
          <input type="date" className="input mt-1 w-full" min={ci ? isoDate(addDays(ci, 1)) : today()} value={co} onChange={(e) => setCo(e.target.value)} />
        </label>
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onCancel}>Cancel</Button>
        <Button type="button" size="sm" disabled={!valid} onClick={() => onApply(ci, co)}>Update dates</Button>
      </div>
    </div>
  );
}
