import { Suspense } from 'react';
import { createBrowserRouter, RouterProvider, Navigate } from 'react-router';
import { Protected, GuestOnly } from '@/components/auth/Protected';
import { PanelLoadingContext } from '@/components/panel/PanelLoading';
import { INLINE_SKELETONS } from '@/components/panel/PanelSkeletons';
import { adminRouteChildren } from '@/pages/admin/adminRoutes';
import { AdminAppShell } from './AdminAppShell';
import { AdminBootSkeleton, RouteSkeleton } from './Skeletons';
import Login from './screens/Login';

/*
 * Admin app: the master/sub-admin panel as a phone app on the same /admin/* addresses, so links in notifications and
 * emails open the same screen in either experience. Only the frame (sidebar, top bar) and sign-in are app-only; every
 * screen and its permission guard come from pages/admin/adminRoutes.jsx, the same list the desktop panel uses, drawn
 * at phone width by panel-app.css — fix or add a screen once and both experiences get it.
 */
const page = (el) => <Suspense fallback={<RouteSkeleton />}>{el}</Suspense>;
const guard = (perm, el, master) => page(<Protected role="admin" perm={perm} master={master}>{el}</Protected>);

const router = createBrowserRouter([
  { path: '/admin/app', element: <Navigate to="/admin" replace /> }, // "Switch to app view" (src/lib/mode.js)
  { path: '/admin/login', element: <GuestOnly role="admin" to="/admin"><Login /></GuestOnly> },
  {
    path: '/admin',
    element: <Protected role="admin" fallback={<AdminBootSkeleton />}><AdminAppShell /></Protected>,
    children: [...adminRouteChildren({ page, guard }), { path: '*', element: <Navigate to="/admin" replace /> }],
  },
  { path: '*', element: <Navigate to="/admin" replace /> }, // an admin build (dist-admin) opens at its dashboard
]);

export default function AdminAppRouter() {
  return <PanelLoadingContext.Provider value={INLINE_SKELETONS}><RouterProvider router={router} /></PanelLoadingContext.Provider>;
}
