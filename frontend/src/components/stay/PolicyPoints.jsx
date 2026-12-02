import { useState } from 'react';
import { IdCard, PawPrint, Baby, CigaretteOff, CreditCard, Wallet, VolumeX, Building2, Landmark, UserPlus, RotateCcw, ShieldCheck, Clock, Utensils, ChevronDown } from 'lucide-react';
import { cx } from '../../lib/format';

/**
 * Vendor policy text (cancellation, children, pets…) → tidy points.
 * Understands what vendors actually type: one point per line, "Title: text." runs in one paragraph
 * ("Valid ID: Guests must… Pets: Allowed on request."), or plain sentences.
 */
const TITLE = /(^|[.!?]\s+)([A-Z][^:.!?\n]{1,40}):\s+/g; // "Valid ID: " at the start or after a sentence end
const BULLET = /^\s*(?:[-•*·–]|\d+[.)])\s*/;

export function policyPoints(text = '') {
  const t = String(text || '').replace(/\r/g, '').trim();
  if (!t) return [];
  const lines = t.split(/\n+/).map((l) => l.replace(BULLET, '').trim()).filter(Boolean);
  const out = [];
  for (const chunk of lines.length > 1 ? lines : [t]) {
    const marks = [...chunk.matchAll(TITLE)];
    if (!marks.length) { out.push({ title: '', body: chunk }); continue; }
    const startOf = (m) => m.index + m[1].length; // where the title itself begins
    const lead = chunk.slice(0, startOf(marks[0])).trim();
    if (lead) out.push({ title: '', body: lead });
    marks.forEach((m, i) => {
      const from = m.index + m[0].length;
      const to = i + 1 < marks.length ? startOf(marks[i + 1]) : chunk.length;
      out.push({ title: m[2].trim(), body: chunk.slice(from, to).trim() });
    });
  }
  // one untitled paragraph of several sentences → a point per sentence
  if (out.length === 1 && !out[0].title) {
    const sentences = out[0].body.match(/[^.!?]+(?:[.!?]+|$)/g)?.map((s) => s.trim()).filter(Boolean) || [];
    if (sentences.length > 1) return sentences.map((body) => ({ title: '', body }));
  }
  return out.filter((p) => p.title || p.body);
}

const ICONS = [
  [/\bid\b|identity|photo id|aadhaar|passport/i, IdCard],
  [/check-?\s?in|check-?\s?out|early|late|timing|hours/i, Clock],
  [/cancel|refund/i, RotateCcw],
  [/child|kid|infant|minor/i, Baby],
  [/\bpets?\b|animal|dog|cat\b/i, PawPrint],
  [/smok|alcohol/i, CigaretteOff],
  [/deposit/i, Wallet],
  [/payment|\bpay\b|card|upi|cash/i, CreditCard],
  [/quiet|noise|music|party/i, VolumeX],
  [/extra guest|additional guest|occupancy|visitor/i, UserPlus],
  [/meal|food|breakfast|dining/i, Utensils],
  [/government|law|regulation|legal/i, Landmark],
  [/damage|property|premises/i, Building2],
];
const iconFor = (p, fallback) => ICONS.find(([re]) => re.test(p.title) || (!p.title && re.test(p.body)))?.[1] || fallback;

/** Points with matching icons; more than `max` collapse behind "Show all". */
export function PolicyPoints({ text, icon: Fallback = ShieldCheck, max = 4, className }) {
  const points = policyPoints(text);
  const [all, setAll] = useState(false);
  if (!points.length) return null;
  const shown = all ? points : points.slice(0, max);
  return (
    <div className={className}>
      <ul className="divide-y divide-line">
        {shown.map((p, i) => {
          const Icon = iconFor(p, Fallback);
          return (
            <li key={i} className={cx('flex gap-3 py-3 first:pt-0 last:pb-0', i >= max && 'animate-fade-up')}>
              <span className="grid h-9 w-9 flex-none place-items-center rounded-xl bg-primary-soft text-primary"><Icon size={17} /></span>
              <p className="min-w-0 text-sm leading-relaxed text-muted">{p.title && <b className="block text-[15px] font-bold text-ink">{p.title}</b>}{p.body}</p>
            </li>
          );
        })}
      </ul>
      {points.length > max && (
        <button type="button" onClick={() => setAll((v) => !v)} aria-expanded={all} className="mt-3 flex items-center gap-1 text-sm font-bold text-primary">
          {all ? 'Show less' : `Show all ${points.length}`}<ChevronDown size={16} className={cx('transition', all && 'rotate-180')} />
        </button>
      )}
    </div>
  );
}
