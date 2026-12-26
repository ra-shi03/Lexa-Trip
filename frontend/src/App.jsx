import { lazy, Suspense } from 'react';
import { createBrowserRouter, RouterProvider, Navigate } from 'react-router';
import { UserLayout } from './components/layout/UserLayout';
import { PageLoader } from './components/ui';
import { Protected, GuestOnly } from './components/auth/Protected';
import { SwitchMode, OpenApp } from './components/auth/SwitchMode';
import { useSettings } from './context/SettingsContext';
import Home from './pages/user/Home';
import Search from './pages/user/Search';
import PropertyDetail from './pages/user/PropertyDetail';
import { StaticPage, Offers, NotFound } from './pages/user/Misc';
import { ApprovedOnly } from './components/panel/VendorOnboarding';
import { AdminLogin, AdminShell, adminRouteChildren } from './pages/admin/adminRoutes'; // shared with the admin phone app (src/admin-app)

// Guest flows that are not on the first screen
const Checkout = lazy(() => import('./pages/user/Checkout'));
const BookingDetail = lazy(() => import('./pages/user/BookingDetail'));
const PaymentReturn = lazy(() => import('./pages/user/PaymentReturn'));
const AiPage = lazy(() => import('./pages/user/AiPage'));
const BusSearchPage = lazy(() => import('./pages/user/Bus').then((m) => ({ default: m.BusSearchPage })));
const BusSeatsPage = lazy(() => import('./pages/user/Bus').then((m) => ({ default: m.BusSeatsPage })));
const FlightsPage = lazy(() => import('./pages/user/Flights').then((m) => ({ default: m.FlightsPage })));
const FlightBookPage = lazy(() => import('./pages/user/Flights').then((m) => ({ default: m.FlightBookPage })));
const acc = (name) => lazy(() => import('./pages/user/account/Account').then((m) => ({ default: m[name] })));
const AccountLayout = acc('AccountLayout');
const Profile = acc('Profile');
const Trips = acc('Trips');
const Travellers = acc('Travellers');
const Saved = acc('Saved');
const Notifications = acc('Notifications');
const Support = acc('Support');

// Vendor panel (separate chunk)
const VendorLegal = lazy(() => import('./vendor-app/screens/Legal'));
const v = (name) => lazy(() => import('./pages/vendor/Vendor').then((m) => ({ default: m[name] })));
const VendorAuth = v('VendorAuth');
const VendorShell = v('VendorShell');
const VendorDashboard = v('VendorDashboard');
const VendorProperties = v('VendorProperties');
const VendorPropertyEdit = v('VendorPropertyEdit');
const VendorInventory = v('VendorInventory');
const VendorDeals = v('VendorDeals');
const VendorBookings = v('VendorBookings');
const VendorEarnings = v('VendorEarnings');
const VendorReports = v('VendorReports');
const VendorProfile = v('VendorProfile');
const PanelNotifications = v('PanelNotifications');

const S = (el) => <Suspense fallback={<PageLoader />}>{el}</Suspense>;

const RequireUser = ({ children }) => <Protected role="user">{children}</Protected>;

/** Hides a service route when the master admin disables it */
function Feature({ name, children }) {
  const { feature, loading } = useSettings();
  if (loading) return <PageLoader />;
  return [name].flat().some(feature) ? children : <NotFound />; // several names = any one is enough
}

const P = (perm, el, master) => S(<Protected role="admin" perm={perm} master={master}>{el}</Protected>);

const router = createBrowserRouter([
  { path: '/login', element: <OpenApp /> }, // the website has no login/sign-up page: customers continue in the app
  {
    element: <UserLayout />,
    children: [
      { path: '/', element: <Home /> },
      { path: '/search', element: <Feature name="hotels"><Search /></Feature> },
      { path: '/stay/:slug', element: <Feature name="hotels"><PropertyDetail /></Feature> },
      { path: '/checkout', element: <RequireUser>{S(<Checkout />)}</RequireUser> },
      { path: '/booking/:id', element: <RequireUser>{S(<BookingDetail />)}</RequireUser> },
      { path: '/payment/return', element: <RequireUser>{S(<PaymentReturn />)}</RequireUser> },
      { path: '/bus', element: <Feature name="buses">{S(<BusSearchPage />)}</Feature> },
      { path: '/bus/:tripId', element: <Feature name="buses">{S(<BusSeatsPage />)}</Feature> },
      { path: '/flights', element: <Feature name="flights">{S(<FlightsPage />)}</Feature> },
      { path: '/flights/book', element: <Feature name="flights">{S(<FlightBookPage />)}</Feature> },
      { path: '/ai', element: <Feature name={['aiAssistant', 'aiTripPlanner']}>{S(<AiPage />)}</Feature> },
      { path: '/app', element: <SwitchMode to="app" /> },
      { path: '/offers', element: <Feature name="coupons"><Offers /></Feature> },
      { path: '/p/:slug', element: <StaticPage /> },
      {
        path: '/account',
        element: <RequireUser>{S(<AccountLayout />)}</RequireUser>,
        children: [
          { index: true, element: S(<Profile />) },
          { path: 'trips', element: S(<Trips />) },
          { path: 'travellers', element: <Feature name="savedTravellers">{S(<Travellers />)}</Feature> },
          { path: 'saved', element: <Feature name="wishlist">{S(<Saved />)}</Feature> },
          { path: 'notifications', element: S(<Notifications />) },
          { path: 'support', element: <Feature name="supportTickets">{S(<Support />)}</Feature> },
        ],
      },
      { path: '*', element: <NotFound /> },
    ],
  },
  { path: '/vendor/legal/:slug', element: S(<div className="mx-auto max-w-xl"><VendorLegal /></div>) }, // Terms / Privacy / Partner support (same screen as the partner app)
  { path: '/vendor/web', element: <Navigate to="/vendor" replace /> }, // desktop panel chosen (src/lib/mode.js#isVendorAppMode)
  { path: '/vendor/login', element: S(<GuestOnly role="vendor" to="/vendor"><VendorAuth mode="login" /></GuestOnly>) },
  { path: '/vendor/register', element: S(<GuestOnly role="vendor" to="/vendor"><VendorAuth mode="register" /></GuestOnly>) },
  {
    path: '/vendor',
    element: S(<Protected role="vendor"><VendorShell /></Protected>),
    children: [
      { index: true, element: S(<ApprovedOnly><VendorDashboard /></ApprovedOnly>) },
      { path: 'properties', element: S(<ApprovedOnly><VendorProperties /></ApprovedOnly>) },
      { path: 'properties/:id', element: S(<ApprovedOnly><VendorPropertyEdit /></ApprovedOnly>) },
      { path: 'inventory', element: S(<ApprovedOnly><VendorInventory /></ApprovedOnly>) },
      { path: 'deals', element: S(<ApprovedOnly><VendorDeals /></ApprovedOnly>) },
      { path: 'bookings', element: S(<ApprovedOnly><VendorBookings /></ApprovedOnly>) },
      { path: 'earnings', element: S(<ApprovedOnly><VendorEarnings /></ApprovedOnly>) },
      { path: 'reports', element: S(<ApprovedOnly><VendorReports /></ApprovedOnly>) },
      { path: 'profile', element: S(<VendorProfile />) },
      { path: 'notifications', element: S(<PanelNotifications endpoint="/vendor/notifications" />) },
    ],
  },
  { path: '/admin/web', element: <Navigate to="/admin" replace /> }, // desktop panel chosen (src/lib/mode.js#isAdminAppMode)
  { path: '/admin/login', element: S(<GuestOnly role="admin" to="/admin"><AdminLogin /></GuestOnly>) },
  {
    path: '/admin',
    element: S(<Protected role="admin"><AdminShell /></Protected>),
    children: adminRouteChildren({ page: S, guard: P }),
  },
]);

export default function App() {
  return <RouterProvider router={router} />;
}
