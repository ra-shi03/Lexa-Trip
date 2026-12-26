import { lazy, Suspense } from 'react';
import { createBrowserRouter, RouterProvider, Navigate } from 'react-router';
import { Protected, GuestOnly } from '@/components/auth/Protected';
import { ApprovedOnly } from '@/components/panel/VendorOnboarding';
import { VendorAppShell } from './VendorAppShell';
import { PanelLoadingContext } from '@/components/panel/PanelLoading';
import { VendorBootSkeleton, ListSkeleton, CalendarSkeleton, FormSkeleton, StatsSkeleton, INLINE_SKELETONS } from './Skeletons';
import Login from './screens/Login';
import Home from './screens/Home';
import More from './screens/More';
import Legal from './screens/Legal';

/*
 * Partner (vendor) app: the vendor panel as a phone app on the same /vendor/* addresses, so links in notifications,
 * emails and WhatsApp messages open the same screen in either experience. Home, Account and sign-in are app-only
 * screens (src/vendor-app/screens); everything else is the panel's own screen (pages/vendor, components/panel),
 * drawn at phone width by vendor-app.css — fix or extend those once and both experiences get it.
 */
const V = (name) => lazy(() => import('@/pages/vendor/Vendor').then((m) => ({ default: m[name] })));
const Bookings = V('VendorBookings'); const Inventory = V('VendorInventory'); const Deals = V('VendorDeals');
const Properties = V('VendorProperties'); const PropertyEdit = V('VendorPropertyEdit'); const Earnings = V('VendorEarnings');
const Reports = V('VendorReports'); const Profile = V('VendorProfile'); const Notifications = V('PanelNotifications');

// Lazy screens show a skeleton shaped like the screen while their code downloads
const Pad = ({ children }) => <div className="px-4 py-4">{children}</div>;
const S = (el, fallback = <ListSkeleton />) => <Suspense fallback={fallback}><Pad>{el}</Pad></Suspense>;
const A = (el, fallback) => S(<ApprovedOnly>{el}</ApprovedOnly>, fallback); // needs an approved account

const router = createBrowserRouter([
  { path: '/vendor/app', element: <Navigate to="/vendor" replace /> }, // "Switch to app view" (src/lib/mode.js)
  { path: '/vendor/login', element: <GuestOnly role="vendor" to="/vendor"><Login mode="login" /></GuestOnly> },
  { path: '/vendor/legal/:slug', element: <Legal /> }, // Terms / Privacy / Partner support inside the app, no sign-in needed
  { path: '/vendor/support', element: <Navigate to="/vendor/legal/partner-support" replace /> }, // no button points here; reachable by link only
  { path: '/vendor/register', element: <GuestOnly role="vendor" to="/vendor"><Login mode="register" /></GuestOnly> },
  {
    path: '/vendor',
    element: <Protected role="vendor" fallback={<VendorBootSkeleton />}><VendorAppShell /></Protected>,
    children: [
      { index: true, element: <Home /> },
      { path: 'more', element: <More /> },
      { path: 'bookings', element: A(<Bookings />) },
      { path: 'inventory', element: A(<Inventory />, <CalendarSkeleton />) },
      { path: 'properties', element: A(<Properties />) },
      { path: 'properties/:id', element: A(<PropertyEdit />, <FormSkeleton />) },
      { path: 'deals', element: A(<Deals />) },
      { path: 'earnings', element: A(<Earnings />, <StatsSkeleton />) },
      { path: 'reports', element: A(<Reports />, <StatsSkeleton />) },
      { path: 'profile', element: S(<Profile />, <FormSkeleton />) },
      { path: 'notifications', element: S(<Notifications endpoint="/vendor/notifications" />, <ListSkeleton filters={false} />) },
      { path: '*', element: <Navigate to="/vendor" replace /> },
    ],
  },
  { path: '*', element: <Navigate to="/vendor" replace /> }, // a partner build (dist-vendor) opens at its home
]);

export default function VendorAppRouter() {
  return <PanelLoadingContext.Provider value={INLINE_SKELETONS}><RouterProvider router={router} /></PanelLoadingContext.Provider>;
}
