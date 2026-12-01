import { useEffect } from 'react';
import { Navigate, useLocation } from 'react-router';
import { useSettings } from '@/context/SettingsContext';
import { useAuth } from '@/context/AuthContext';
import { OnboardingSkeleton, ONBOARDING_SEEN } from './Onboarding';

const seen = () => { try { return sessionStorage.getItem(ONBOARDING_SEEN); } catch { return null; } };

/**
 * /app — the app's start route (no splash screen). Signed out → Onboarding (once per session, when enabled with slides)
 * → Login → Home. Signed in → Home.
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
  const onboarding = app?.onboarding?.enabled !== false && slides.length > 0 && !seen();
  return <Navigate to={onboarding ? '/onboarding' : '/login'} replace />;
}
