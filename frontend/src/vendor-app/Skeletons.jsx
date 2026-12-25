import { useLocation } from 'react-router';
import { Skeleton } from '@/components/ui';
import { Busy, n, RowCardSkeleton, ListSkeleton, CalendarSkeleton, FormSkeleton, StatsSkeleton, INLINE_SKELETONS, TopBarSkeleton } from '@/components/panel/PanelSkeletons';

// list / calendar / form / stats skeletons are shared with the admin app (components/panel/PanelSkeletons.jsx)
export { RowCardSkeleton, ListSkeleton, CalendarSkeleton, FormSkeleton, StatsSkeleton, INLINE_SKELETONS };

/**
 * Screen-shaped loading placeholders for the partner app (shimmer from `.skeleton` in components.css), so content
 * fills in instead of jumping in after a spinner. Decorative → aria-hidden; one hidden status line for screen readers.
 */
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

/** Before the shell exists (session check on launch / deep link): draws the shell itself */
export function VendorBootSkeleton() {
  const { pathname } = useLocation();
  const p = pathname.replace(/\/+$/, '');
  if (p === '/vendor') return <div className="papp-frame"><HomeSkeleton /></div>;
  const body = p.startsWith('/vendor/inventory') ? <CalendarSkeleton /> : p.startsWith('/vendor/properties/') || p.startsWith('/vendor/profile') ? <FormSkeleton /> : p.startsWith('/vendor/earnings') || p.startsWith('/vendor/reports') ? <StatsSkeleton /> : <ListSkeleton />;
  return (
    <div className="papp-frame">
      <TopBarSkeleton />
      {body}
    </div>
  );
}
