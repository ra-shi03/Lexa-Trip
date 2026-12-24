import { useEffect } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router';
import { ArrowLeft, Bell } from 'lucide-react';
import { PushPrompt } from '@/components/panel/PushPrompt';
import { FloatingNav } from '@/components/layout/FloatingNav';
import { useSettings } from '@/context/SettingsContext';
import { useAuth } from '@/context/AuthContext';
import { cx } from '@/lib/format';
import { visibleNavbar, activeNavIndex } from '@/lib/navbar';

const TITLES = [
  ['/search', 'Explore stays'], ['/stay/', 'Stay details'], ['/checkout', 'Checkout'], ['/booking/', 'Booking'], ['/bus', 'Bus tickets'], ['/flights/book', 'Passengers'], ['/flights', 'Flights'],
  ['/ai', 'Lexa AI'], ['/offers', 'Offers & coupons'], ['/profile', 'Profile'], ['/account/trips', 'My trips'], ['/account/travellers', 'Saved travellers'], ['/account/saved', 'Saved stays'],
  ['/account/notifications', 'Notifications'], ['/account/support', 'Help & support'], ['/account', 'Edit profile'], ['/p/', ''],
];

/** Native-style frame: sticky top bar with back button, content, dynamic bottom tab bar. Re-themes live from the admin panel. */
export function AppShell() {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const { feature, ai, features, app } = useSettings();
  const { user } = useAuth();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);

  if (features?.maintenanceMode === true && !pathname.startsWith('/p/')) {
    return <div className="app-frame grid place-items-center p-8 text-center"><div><h1 className="text-2xl font-extrabold">We’ll be right back</h1><p className="mt-2 text-muted">The app is under scheduled maintenance.</p></div></div>;
  }

  const tabs = visibleNavbar(app?.navbar, feature, ai?.assistantName, 'app');
  const activeIdx = activeNavIndex(tabs, pathname, search);
  const isRoot = activeIdx >= 0 || pathname === '/home';
  const activeTab = activeIdx >= 0 ? tabs[activeIdx] : null;
  const title = activeTab?.label || TITLES.find(([p]) => pathname.startsWith(p))?.[1];

  return (
    <div className={cx('app-frame', isRoot ? 'pb-32' : 'pb-8')}>
      {pathname !== '/home' && (
        <header className="app-header z-30 border-b border-line bg-bg/95 backdrop-blur">
          <div className="flex h-16 items-center gap-2 px-3">
            <button onClick={() => (isRoot || window.history.length <= 1 ? navigate('/home') : navigate(-1))} className="grid h-10 w-10 flex-none place-items-center rounded-full bg-surface text-ink transition hover:bg-line active:scale-90" aria-label="Back"><ArrowLeft size={20} /></button>
            <h1 className="flex-1 truncate font-display text-lg font-extrabold">{title}</h1>
            {user && <button onClick={() => navigate('/account/notifications')} className="grid h-10 w-10 place-items-center rounded-full bg-surface transition hover:bg-line active:scale-90" aria-label="Notifications"><Bell size={20} /></button>}
          </div>
        </header>
      )}
      {/* spacing lives on the prompt itself: a wrapper would leave an empty gap above the home hero when it renders nothing */}
      {user && isRoot && <PushPrompt role="user" className="mx-4 mt-3" />}
      <main><Outlet /></main>
      {isRoot && <FloatingNav tabs={tabs} activeIdx={activeIdx} />}
    </div>
  );
}
