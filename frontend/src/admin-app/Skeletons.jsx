import { useLocation } from 'react-router';
import { Skeleton } from '@/components/ui';
import { Busy, n, ListSkeleton, FormSkeleton, StatsSkeleton, CalendarSkeleton } from '@/components/panel/PanelSkeletons';

/** Dashboard: stat tiles, a chart and a list */
export function DashboardSkeleton() {
  return (
    <div className="space-y-4" aria-hidden="true">
      <div className="grid grid-cols-2 gap-3">{n(4).map((i) => <Skeleton key={i} className="h-24 rounded-brand" />)}</div>
      <Skeleton className="h-56 w-full rounded-brand" />
      <div className="card space-y-3 p-4">{n(4).map((i) => <Skeleton key={i} className="h-10 w-full" />)}</div>
    </div>
  );
}

/** Skeleton shaped like the screen at this address */
export function screenSkeleton(path) {
  const p = path.replace(/\/+$/, '');
  if (p === '/admin') return <DashboardSkeleton />;
  if (p.startsWith('/admin/inventory')) return <CalendarSkeleton className="" />;
  if (/\/admin\/(reports|seo\/reports|seo$|finance\/reconciliation)/.test(p)) return <StatsSkeleton className="" />;
  if (/\/admin\/(settings|account|broadcast|seo\/(hotels|itineraries|articles|nodes|attractions)\/|properties\/|pages\/)/.test(p)) return <FormSkeleton className="" />;
  return <ListSkeleton className="" />;
}

/** Route fallback while a screen's code downloads */
export function RouteSkeleton() {
  const { pathname } = useLocation();
  return <div><Busy label="Loading" />{screenSkeleton(pathname)}</div>;
}

/** Before the shell exists (session check on launch / deep link): draws the shell itself */
export function AdminBootSkeleton() {
  const { pathname } = useLocation();
  return (
    <div className="papp-frame">
      <Busy label="Loading the admin app" />
      <div className="papp-header flex h-16 items-center gap-2 border-b border-line px-3" aria-hidden="true">
        <Skeleton className="h-10 w-10 rounded-full" />
        <Skeleton className="h-5 w-36" />
        <Skeleton className="ml-auto h-10 w-10 rounded-full" />
      </div>
      <div className="px-4 py-4">{screenSkeleton(pathname)}</div>
    </div>
  );
}
