import { useEffect } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router';
import { ArrowLeft, Bell, LayoutDashboard, CalendarCheck, CalendarDays, Building2, CircleUser, Store } from 'lucide-react';
import { FloatingNav } from '@/components/layout/FloatingNav';
import { usePanelRinger } from '@/components/layout/PanelLayout';
import { PushPrompt } from '@/components/panel/PushPrompt';
import { useApprovalWatch } from '@/components/panel/VendorOnboarding';
import { useAuth } from '@/context/AuthContext';
import { cx } from '@/lib/format';
import { useUnread } from './useUnread';

// Bottom tabs. Until the admin approves the account only home, the business profile and the account hub open (the server enforces the same).
const TABS = [
  { to: '/vendor', label: 'Home', icon: LayoutDashboard },
  { to: '/vendor/bookings', label: 'Bookings', icon: CalendarCheck, outline: true },
  { to: '/vendor/inventory', label: 'Rates & availability', icon: CalendarDays, outline: true, spotlight: true },
  { to: '/vendor/properties', label: 'Properties', icon: Building2, outline: true },
  { to: '/vendor/more', label: 'Account', icon: CircleUser, outline: true },
];
const LOCKED_TABS = [
  { to: '/vendor', label: 'Home', icon: LayoutDashboard },
  { to: '/vendor/profile', label: 'Business profile', icon: Store, outline: true },
  { to: '/vendor/more', label: 'Account', icon: CircleUser, outline: true },
];

// Top-bar title per screen, and where "back" goes when the screen was opened directly (deep link, notification)
const SCREENS = [
  ['/vendor/bookings', 'Bookings', '/vendor'], ['/vendor/inventory', 'Rates & availability', '/vendor'],
  ['/vendor/properties/new', 'Add property', '/vendor/properties'], ['/vendor/properties/', 'Edit property', '/vendor/properties'], ['/vendor/properties', 'Properties', '/vendor'],
  ['/vendor/deals', 'Deals & offers', '/vendor/more'], ['/vendor/earnings', 'Earnings & payouts', '/vendor/more'], ['/vendor/reports', 'Reports', '/vendor/more'],
  ['/vendor/profile', 'Business profile', '/vendor/more'], ['/vendor/notifications', 'Notifications', '/vendor'], ['/vendor/more', 'Account', '/vendor'],
];

/** Native-style frame of the partner app: sticky top bar (back, title, bell), the screen, floating bottom tabs on tab screens. */
export function VendorAppShell() {
  const { vendor } = useAuth();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const path = pathname.replace(/\/+$/, '') || '/vendor';
  useApprovalWatch(); // the admin's decision unlocks the app without a reload
  usePanelRinger('/vendor/notifications'); // new booking ring while the app is open
  const unread = useUnread();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);

  const tabs = vendor.status === 'approved' ? TABS : LOCKED_TABS;
  const activeIdx = tabs.findIndex((t) => t.to === path);
  const isRoot = activeIdx >= 0;
  const isHome = path === '/vendor';
  const [, title, parent] = SCREENS.find(([p]) => path.startsWith(p)) || [null, '', '/vendor'];
  // in-app history first (React Router keeps its index in history.state); a deep link goes to the screen above it
  const back = () => (window.history.state?.idx > 0 ? navigate(-1) : navigate(parent, { replace: true }));

  return (
    <div className={cx('vapp-frame', isRoot ? 'pb-32' : 'pb-10')}>
      {!isHome && (
        <header className="vapp-header z-30 border-b border-line bg-bg/95 backdrop-blur">
          <div className="flex h-16 items-center gap-2 px-3">
            {isRoot
              ? <span className="w-1" />
              : <button onClick={back} className="grid h-10 w-10 flex-none place-items-center rounded-full bg-surface text-ink transition hover:bg-line active:scale-90" aria-label="Back"><ArrowLeft size={20} /></button>}
            <h1 className="flex-1 truncate font-display text-lg font-extrabold">{title}</h1>
            {!path.startsWith('/vendor/notifications') && (
              <button onClick={() => navigate('/vendor/notifications')} className="relative grid h-10 w-10 place-items-center rounded-full bg-surface transition hover:bg-line active:scale-90" aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}>
                <Bell size={20} />
                {unread > 0 && <span className="absolute right-2 top-2 h-2.5 w-2.5 rounded-full bg-primary ring-2 ring-bg" />}
              </button>
            )}
          </div>
        </header>
      )}
      {isRoot && !isHome && <PushPrompt role="vendor" className="mx-4 mt-3" />}
      <main className="vapp-main"><Outlet context={{ unread }} /></main>
      {isRoot && <FloatingNav tabs={tabs} activeIdx={activeIdx} />}
    </div>
  );
}
