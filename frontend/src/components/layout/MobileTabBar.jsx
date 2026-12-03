import { useLocation } from 'react-router';
import { FloatingNav } from './FloatingNav';
import { useSettings } from '../../context/SettingsContext';
import { visibleNavbar, activeNavIndex } from '../../lib/navbar';

/** App-style floating capsule navigation on phones — synced with Admin → Mobile app → Bottom navbar. */
export function MobileTabBar() {
  const { pathname, search } = useLocation();
  const { feature, ai, app } = useSettings();
  const tabs = visibleNavbar(app?.navbar, feature, ai?.assistantName, 'web');
  return <FloatingNav tabs={tabs} activeIdx={activeNavIndex(tabs, pathname, search)} className="md:hidden" />;
}
