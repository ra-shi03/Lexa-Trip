import { linkOn } from './quickServices';

/**
 * Customer app bottom navigation bar (`settings.app.navbar`) — one source of truth for
 * the app shell, mobile tab bar, and admin Mobile app editor / preview.
 */
export const NAV_TYPES = [
  { value: 'home', label: 'Home', link: '/home', webLink: '/', icon: 'home', features: [] },
  { value: 'explore', label: 'Explore', link: '/search', icon: 'search', features: ['hotels'] },
  { value: 'trips', label: 'Trips', link: '/account/trips', icon: 'briefcase', features: [] },
  { value: 'ai', label: 'AI', link: '/ai', icon: 'sparkles', features: ['aiAssistant', 'aiTripPlanner'] },
  { value: 'profile', label: 'Profile', link: '/profile', webLink: '/account', icon: 'user', features: [] },
  { value: 'buses', label: 'Buses', link: '/bus', icon: 'bus', features: ['buses'] },
  { value: 'flights', label: 'Flights', link: '/flights', icon: 'plane', features: ['flights'] },
  { value: 'offers', label: 'Offers', link: '/offers', icon: 'badge-percent', features: ['coupons'] },
  { value: 'saved', label: 'Saved', link: '/account/saved', icon: 'heart', features: ['wishlist'] },
  { value: 'support', label: 'Support', link: '/account/support', icon: 'life-buoy', features: ['supportTickets'] },
  { value: 'custom', label: 'Custom link', link: '', icon: 'compass', features: [] },
];

export const DEFAULT_NAVBAR = [
  { key: 'home', label: 'Home', link: '/home', icon: 'home', image: '', spotlight: false, enabled: true },
  { key: 'explore', label: 'Explore', link: '/search', icon: 'search', image: '', spotlight: false, enabled: true },
  { key: 'ai', label: '', link: '/ai', icon: 'sparkles', image: '', spotlight: true, enabled: true },
  { key: 'trips', label: 'Trips', link: '/account/trips', icon: 'briefcase', image: '', spotlight: false, enabled: true },
  { key: 'profile', label: 'Profile', link: '/profile', icon: 'user', image: '', spotlight: false, enabled: true },
];

export const navType = (key) => NAV_TYPES.find((x) => x.value === key) || NAV_TYPES[NAV_TYPES.length - 1];

/** False when the tab's underlying service feature toggle is turned off. */
export const navItemOn = (item, feature) => {
  const f = navType(item.key).features;
  return !f.length || f.some((k) => feature(k));
};

/** Resolve destination path for app mode vs mobile website tab bar. */
export const navItemTo = (item, mode = 'app') => {
  if (mode === 'web') {
    const t = navType(item.key);
    if (t.webLink && (!item.link || item.link === t.link)) return t.webLink;
  }
  return item.link || navType(item.key).link || '';
};

/** Empty label falls back to AI assistant's first name for AI tab, preset name for built-ins, or "Tab". */
export const navItemLabel = (item, aiName) =>
  item.label?.trim() || (item.key === 'ai' ? aiName?.split(' ')[0] || 'AI' : item.key && item.key !== 'custom' ? navType(item.key).label : 'Tab');

/** Visible bottom navigation items in order, falling back to DEFAULT_NAVBAR when unconfigured. */
export const visibleNavbar = (list, feature, aiName, mode = 'app') => {
  const source = Array.isArray(list) && list.length ? list : DEFAULT_NAVBAR;
  const hasExplicitSpotlight = source.some((x) => typeof x.spotlight === 'boolean');
  return source
    .map((item) => {
      const to = navItemTo(item, mode);
      return {
        ...item,
        to,
        external: /^https?:\/\//i.test(to),
        label: navItemLabel(item, aiName),
        icon: item.icon || navType(item.key).icon || 'compass',
        spotlight: hasExplicitSpotlight ? Boolean(item.spotlight) : item.key === 'ai',
      };
    })
    .filter((item) => item.enabled !== false && item.to && navItemOn(item, feature) && linkOn(item.to, feature));
};

/** Resolve active tab index from pathname + query string (exact match beats path-only match). */
export const activeNavIndex = (tabs, pathname, search = '') => {
  const fullPath = `${pathname}${search}`;
  const exact = tabs.findIndex((t) => !t.external && t.to === fullPath);
  return exact >= 0 ? exact : tabs.findIndex((t) => !t.external && t.to.split('?')[0] === pathname);
};
