import { useLocation } from 'react-router';
import { Skeleton } from '@/components/ui';
import { cx } from '@/lib/format';

/**
 * Screen-shaped loading placeholders for the partner app (shimmer from `.skeleton` in components.css), so content
 * fills in instead of jumping in after a spinner. Decorative → aria-hidden; one hidden status line for screen readers.
 */
const Busy = ({ label = 'Loading' }) => <span role="status" className="sr-only">{label}…</span>;
const n = (k) => Array.from({ length: k }, (_, i) => i);

/** Mirrors a DataTable row drawn as a card (title, then label/value lines) */
export function RowCardSkeleton() {
  return (
    <div className="space-y-2.5 border-b border-line px-4 py-4 last:border-0" aria-hidden="true">
      <Skeleton className="h-4 w-1/2" />
      {n(3).map((i) => <div key={i} className="flex justify-between gap-6"><Skeleton className="h-3 w-16" /><Skeleton className="h-3 w-24" /></div>)}
    </div>
  );
}

/** Lists (bookings, properties, earnings): filter card, tabs, rows */
export function ListSkeleton({ rows = 4, filters = true, className = 'px-4 py-4' }) {
  return (
    <div className={cx('space-y-4', className)}>
      <Busy />
      <div aria-hidden="true" className="space-y-4">
        {filters && <div className="card card-pad space-y-3"><Skeleton className="h-11 w-full" /><div className="grid grid-cols-2 gap-3"><Skeleton className="h-11" /><Skeleton className="h-11" /></div></div>}
        <div className="flex gap-2 overflow-hidden">{n(4).map((i) => <Skeleton key={i} className="h-9 w-24 flex-none rounded-full" />)}</div>
        <div className="card overflow-hidden">{n(rows).map((i) => <RowCardSkeleton key={i} />)}</div>
      </div>
    </div>
  );
}

/** Rates & availability: property picker, toolbar, calendar grid */
export function CalendarSkeleton({ className = 'px-4 py-4' } = {}) {
  return (
    <div className={cx('space-y-4', className)}>
      <Busy label="Loading calendar" />
      <div aria-hidden="true" className="space-y-4">
        <Skeleton className="h-14 w-full rounded-brand" />
        <div className="card card-pad space-y-3"><Skeleton className="h-5 w-48" /><div className="flex flex-wrap gap-2">{n(4).map((i) => <Skeleton key={i} className="h-9 w-24" />)}</div></div>
        <div className="card overflow-hidden">
          <div className="flex gap-1 p-2">{n(6).map((i) => <Skeleton key={i} className={i ? 'h-12 w-14 flex-none' : 'h-12 w-40 flex-none'} />)}</div>
          {n(5).map((r) => <div key={r} className="flex gap-1 px-2 pb-1">{n(6).map((i) => <Skeleton key={i} className={i ? 'h-10 w-14 flex-none' : 'h-10 w-40 flex-none'} />)}</div>)}
        </div>
      </div>
    </div>
  );
}

/** Forms (property editor, business profile): heading, tabs, fields */
export function FormSkeleton({ className = 'px-4 py-4' } = {}) {
  return (
    <div className={cx('space-y-4', className)}>
      <Busy />
      <div aria-hidden="true" className="space-y-4">
        <Skeleton className="h-6 w-48" />
        <div className="flex gap-2 overflow-hidden border-b border-line pb-2">{n(4).map((i) => <Skeleton key={i} className="h-7 w-24 flex-none" />)}</div>
        <div className="card card-pad space-y-4">{n(5).map((i) => <div key={i} className="space-y-1.5"><Skeleton className="h-3 w-24" /><Skeleton className="h-11 w-full" /></div>)}</div>
      </div>
    </div>
  );
}

/** Reports & earnings: stat tiles, a chart, rows */
export function StatsSkeleton({ className = 'px-4 py-4' } = {}) {
  return (
    <div className={cx('space-y-4', className)}>
      <Busy />
      <div aria-hidden="true" className="space-y-4">
        <Skeleton className="h-32 w-full rounded-brand-lg" />
        <div className="grid grid-cols-2 gap-3">{n(4).map((i) => <Skeleton key={i} className="h-24 rounded-brand" />)}</div>
        <div className="card overflow-hidden">{n(3).map((i) => <RowCardSkeleton key={i} />)}</div>
      </div>
    </div>
  );
}

/** Home below the hero: month card, today tiles, quick actions, recent bookings */
export function HomeBodySkeleton() {
  return (
    <div className="-mt-12 space-y-5 px-4" aria-hidden="true">
      <Skeleton className="h-32 w-full rounded-brand-lg shadow-card" />
      <div className="grid grid-cols-2 gap-3">{n(4).map((i) => <Skeleton key={i} className="h-24 rounded-brand" />)}</div>
      <div className="grid grid-cols-4 gap-3">{n(4).map((i) => <Skeleton key={i} className="h-20 rounded-brand" />)}</div>
      <div className="card overflow-hidden">{n(3).map((i) => <RowCardSkeleton key={i} />)}</div>
    </div>
  );
}

/** Home before the shell exists: the hero too */
export function HomeSkeleton() {
  return (
    <div>
      <Busy label="Loading your dashboard" />
      <div className="pt-safe rounded-b-[28px] bg-secondary px-4 pb-16" aria-hidden="true">
        <div className="flex h-16 items-center gap-3"><Skeleton className="h-11 w-11 rounded-full !bg-white/15" /><div className="flex-1 space-y-1.5"><Skeleton className="h-4 w-40 !bg-white/15" /><Skeleton className="h-3 w-28 !bg-white/15" /></div></div>
      </div>
      <HomeBodySkeleton />
    </div>
  );
}

/** Data loads inside shared panel screens (components/panel/PanelLoading.jsx): the screen is already padded */
export const INLINE_SKELETONS = { list: <ListSkeleton className="" />, form: <FormSkeleton className="" />, stats: <StatsSkeleton className="" /> };

/** Before the shell exists (session check on launch / deep link): draws the shell itself */
export function VendorBootSkeleton() {
  const { pathname } = useLocation();
  const p = pathname.replace(/\/+$/, '');
  if (p === '/vendor') return <div className="vapp-frame"><HomeSkeleton /></div>;
  const body = p.startsWith('/vendor/inventory') ? <CalendarSkeleton /> : p.startsWith('/vendor/properties/') || p.startsWith('/vendor/profile') ? <FormSkeleton /> : p.startsWith('/vendor/earnings') || p.startsWith('/vendor/reports') ? <StatsSkeleton /> : <ListSkeleton />;
  return (
    <div className="vapp-frame">
      <div className="pt-safe border-b border-line bg-bg" aria-hidden="true"><div className="flex h-16 items-center gap-3 px-3"><Skeleton className="h-10 w-10 rounded-full" /><Skeleton className="h-5 w-36" /></div></div>
      {body}
    </div>
  );
}
