import { Link, useNavigate, useOutletContext } from 'react-router';
import { Bell, LogIn, LogOut, Clock, Percent, CalendarDays, Plus, BadgePercent, Wallet, BarChart3, Building2, ChevronRight, AlertCircle, CalendarCheck } from 'lucide-react';
import { Avatar, StatusBadge, EmptyState, ErrorState } from '@/components/ui';
import { OnboardingCard } from '@/components/panel/VendorOnboarding';
import { PushPrompt } from '@/components/panel/PushPrompt';
import { useApi } from '@/hooks/useApi';
import { api } from '@/lib/api';
import { useAuth } from '@/context/AuthContext';
import { useSettings } from '@/context/SettingsContext';
import { money, dateLabel, platformHour, cx } from '@/lib/format';
import { HomeBodySkeleton } from '../Skeletons';

/** Coloured hero: greeting, business name, avatar (→ account) and bell */
function Hero({ vendor, unread }) {
  const navigate = useNavigate();
  const hour = platformHour();
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  return (
    <div className="pt-safe rounded-b-[28px] bg-secondary px-4 pb-16 text-white">
      <div className="flex h-16 items-center gap-3">
        <Link to="/vendor/more" aria-label="Account" className="flex-none rounded-full ring-2 ring-white/30"><Avatar name={vendor.name} size={44} /></Link>
        <div className="min-w-0 flex-1">
          <p className="truncate font-display text-[17px] font-extrabold leading-tight">{greet}{vendor.name ? `, ${vendor.name.split(' ')[0]}` : ''}</p>
          <p className="truncate text-xs text-white/70">{vendor.businessName || 'Partner account'}</p>
        </div>
        <button onClick={() => navigate('/vendor/notifications')} className="relative grid h-11 w-11 flex-none place-items-center rounded-full bg-white/10 transition hover:bg-white/20 active:scale-90" aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}>
          <Bell size={20} />
          {unread > 0 && <span className="absolute right-2.5 top-2.5 h-2.5 w-2.5 rounded-full bg-primary ring-2 ring-secondary" />}
        </button>
      </div>
    </div>
  );
}

const Tile = ({ to, icon: Icon, label, value, tone = 'primary' }) => {
  const tones = { primary: 'bg-primary-soft text-primary', navy: 'bg-secondary/10 text-secondary', success: 'bg-success/10 text-success', warning: 'bg-warning/10 text-warning' };
  return (
    <Link to={to} className="papp-tile card flex flex-col gap-3 p-4">
      <span className={cx('grid h-9 w-9 place-items-center rounded-xl', tones[tone])}><Icon size={18} /></span>
      <span><span className="block text-2xl font-extrabold leading-none text-ink">{value}</span><span className="mt-1 block text-xs font-semibold text-muted">{label}</span></span>
    </Link>
  );
};

const Action = ({ to, icon: Icon, label }) => (
  <Link to={to} className="papp-tile flex flex-col items-center gap-1.5 text-center">
    <span className="grid h-14 w-14 place-items-center rounded-2xl border border-line bg-card text-primary shadow-card"><Icon size={22} /></span>
    <span className="text-[11.5px] font-semibold leading-tight text-ink">{label}</span>
  </Link>
);

function Dashboard() {
  const canList = useSettings().feature('propertyListing');
  const { data, loading, error, reload } = useApi(() => api.get('/vendor/dashboard'), [], { live: 'booking' });
  if (loading && !data) return <HomeBodySkeleton />;
  if (error) return <div className="-mt-12 px-4"><div className="card"><ErrorState error={error} onRetry={reload} /></div></div>;
  const { today, month, recent } = data;
  return (
    <div className="-mt-12 space-y-5 px-4">
      {/* this month: what the partner earns, after commission */}
      <Link to="/vendor/earnings" className="papp-tile card block p-4 shadow-pop">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">Net earnings this month</p>
            <p className="mt-1 font-display text-3xl font-extrabold text-ink">{money(month.net)}</p>
          </div>
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-success/10 text-success"><Wallet size={20} /></span>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2 border-t border-line pt-3 text-center">
          <div><p className="text-sm font-extrabold text-ink">{month.bookings}</p><p className="text-[11px] text-muted">Bookings</p></div>
          <div><p className="text-sm font-extrabold text-ink">{money(month.gross)}</p><p className="text-[11px] text-muted">Gross</p></div>
          <div><p className="text-sm font-extrabold text-ink">{money(month.commission)}</p><p className="text-[11px] text-muted">Commission</p></div>
        </div>
      </Link>

      {today.pendingApproval > 0 && (
        <Link to="/vendor/bookings?tab=approval" className="papp-tile flex items-center gap-3 rounded-brand-lg border border-warning/30 bg-warning/10 p-3.5">
          <AlertCircle size={20} className="flex-none text-warning" />
          <span className="min-w-0 flex-1 text-sm font-bold text-ink">{today.pendingApproval === 1 ? '1 booking request is' : `${today.pendingApproval} booking requests are`} waiting for your approval</span>
          <ChevronRight size={18} className="text-muted" />
        </Link>
      )}

      <PushPrompt role="vendor" />

      <section>
        <h2 className="mb-2.5 text-sm font-extrabold uppercase tracking-wide text-muted">Today</h2>
        <div className="grid grid-cols-2 gap-3">
          <Tile to="/vendor/bookings?tab=upcoming" icon={LogIn} label="Arrivals today" value={today.arrivals} />
          <Tile to="/vendor/bookings?tab=active" icon={LogOut} label="Departures today" value={today.departures} tone="navy" />
          <Tile to="/vendor/bookings?tab=approval" icon={Clock} label="Awaiting approval" value={today.pendingApproval} tone="warning" />
          <Tile to="/vendor/inventory" icon={Percent} label="Occupancy, next 30 days" value={`${data.occupancyNext30}%`} tone="success" />
        </div>
      </section>

      <section>
        <h2 className="mb-2.5 text-sm font-extrabold uppercase tracking-wide text-muted">Quick actions</h2>
        <div className="grid grid-cols-4 gap-x-2 gap-y-4">
          <Action to="/vendor/inventory" icon={CalendarDays} label="Rates & stock" />
          {canList ? <Action to="/vendor/properties/new" icon={Plus} label="Add property" /> : <Action to="/vendor/properties" icon={Building2} label="Properties" />}
          <Action to="/vendor/deals" icon={BadgePercent} label="Deals" />
          <Action to="/vendor/reports" icon={BarChart3} label="Reports" />
        </div>
      </section>

      <section>
        <div className="mb-2.5 flex items-center justify-between">
          <h2 className="text-sm font-extrabold uppercase tracking-wide text-muted">Recent bookings</h2>
          <Link to="/vendor/bookings" className="text-sm font-bold text-primary">View all</Link>
        </div>
        <div className="card divide-y divide-line overflow-hidden">
          {!recent?.length && <EmptyState icon={CalendarCheck} title="No bookings yet" text="New bookings show up here the moment they come in." />}
          {recent?.map((b) => (
            <Link key={b._id} to={`/vendor/bookings?q=${encodeURIComponent(b.bookingCode)}`} className="flex items-center gap-3 px-4 py-3.5 active:bg-surface">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-bold">{b.primaryGuest?.name || 'Guest'}</p>
                <p className="truncate text-xs text-muted">{b.snapshot?.propertyName} · {dateLabel(b.checkIn)}</p>
                <p className="mt-0.5 text-[11px] font-semibold text-muted">{b.bookingCode}</p>
              </div>
              <div className="flex flex-none flex-col items-end gap-1">
                <span className="text-sm font-extrabold">{money(b.pricing?.totalAmount)}</span>
                <StatusBadge status={b.status} />
              </div>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}

/** Partner app home: this month, today, quick actions, recent bookings. Before approval: the onboarding checklist. */
export default function Home() {
  const { vendor } = useAuth();
  const { unread } = useOutletContext() || {};
  const approved = vendor.status === 'approved';
  return (
    <div className="pb-4">
      <Hero vendor={vendor} unread={unread} />
      {approved ? <Dashboard /> : (
        <div className="-mt-12 space-y-4 px-4">
          <OnboardingCard />
          <PushPrompt role="vendor" />
        </div>
      )}
    </div>
  );
}

