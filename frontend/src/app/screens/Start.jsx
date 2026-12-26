import { useEffect } from 'react';
import { Navigate, useLocation, useSearchParams } from 'react-router';
import { useSettings } from '@/context/SettingsContext';
import { useAuth } from '@/context/AuthContext';
import { signedInBefore } from '@/lib/api';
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
  useEffect(() => { if (signingOut) { signedInBefore.set(false); logout('user'); } }, [signingOut, logout]);
  // the page a website visitor was heading to when asked to sign in; only addresses of this site
  const [params] = useSearchParams();
  const wanted = params.get('next');
  const next = wanted?.startsWith('/') && !wanted.startsWith('//') ? wanted : null;

  if (loading || !ready.user || (signingOut && user)) return <OnboardingSkeleton />;
  if (user) return <Navigate to={next || '/home'} replace />;
  // someone who asked for a page goes straight to login, not through the walkthrough
  if (next) return <Navigate to={`/login?next=${encodeURIComponent(next)}`} replace />;
  // the session ended on its own (expired / unreadable) — not a sign out: back to Login, not the first-time walkthrough
  if (!signingOut && signedInBefore.get()) return <Navigate to="/login" replace />;
  const slides = (app?.onboarding?.slides || []).filter((s) => s.title || s.image);
  const onboarding = app?.onboarding?.enabled !== false && slides.length > 0;
  return <Navigate to={onboarding ? '/onboarding' : '/login'} replace />;
}
