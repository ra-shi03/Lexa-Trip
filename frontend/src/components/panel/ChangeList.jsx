import { Img } from '../ui';

/** Unapproved edits of a live property as old → new (server: propertyReview.service#changeSummary) */
export function ChangeList({ rows = [] }) {
  return (
    <ul className="divide-y divide-line rounded-brand border border-line bg-card px-3">
      {rows.map((row, i) => (
        <li key={`${row.label}-${i}`} className="py-2 text-sm">
          <p className="font-bold">{row.label}</p>
          <p className="break-words text-muted"><span className="line-through">{row.before}</span> → <span className="font-semibold text-ink">{row.after}</span></p>
          {row.images?.length > 0 && <div className="mt-1.5 flex flex-wrap gap-2">{row.images.map((src) => <a key={src} href={src} target="_blank" rel="noreferrer"><Img src={src} alt="" className="h-14 w-20 rounded-md" /></a>)}</div>}
        </li>
      ))}
    </ul>
  );
}
