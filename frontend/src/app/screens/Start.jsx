import { useEffect } from 'react';
import { Navigate, useLocation } from 'react-router';
import { useSettings } from '@/context/SettingsContext';
import { useAuth } from '@/context/AuthContext';
import { OnboardingSkeleton } from './Onboarding';

/**
 * /app — the app's start route (no splash screen). Signed out (new guest, or after sign out) → Onboarding → Login → Home,
 * every time /app is opened. Signed in → Home. (Onboarding switched off / no slides → Login.)
 * Sign out also lands here ({ state: { signOut: true } }) and the session ends only now, when no signed-in screen is
 * mounted — ending it on /profile made that screen's guard redirect to /login?next=/profile.
 */
export default function Start() {
  const { app, loading } = useSettings();
  const { user, ready, logout } = useAuth();
  const { state } = useLocation();
  const signingOut = Boolean(state?.signOut);
  useEffect(() => { if (signingOut) logout('user'); }, [signingOut, logout]);

  if (loading || !ready.user || (signingOut && user)) return <OnboardingSkeleton />;
  if (user) return <Navigate to="/home" replace />;
  const slides = (app?.onboarding?.slides || []).filter((s) => s.title || s.image);
  const onboarding = app?.onboarding?.enabled !== false && slides.length > 0;
  return <Navigate to={onboarding ? '/onboarding' : '/login'} replace />;
}
