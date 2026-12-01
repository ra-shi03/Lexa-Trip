import { useEffect, useState } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { Button, Skeleton } from '@/components/ui';
import { useSettings } from '@/context/SettingsContext';
import { useAuth } from '@/context/AuthContext';
import { cx } from '@/lib/format';

export const ONBOARDING_SEEN = 'lt_onboarding_seen'; // sessionStorage: shown this session → /app goes to Login

/** First-launch walkthrough — slides (image/title/text) are managed in Admin → Mobile app. */
export default function Onboarding() {
  const { app, loading } = useSettings();
  const { user } = useAuth();
  const slides = (app?.onboarding?.slides || []).filter((s) => s.title || s.image);
  const [i, setI] = useState(0);
  useEffect(() => { try { sessionStorage.setItem(ONBOARDING_SEEN, '1'); } catch { /* ignore */ } }, []);
  const navigate = useNavigate();
  const exit = user ? '/home' : '/login';
  const finish = () => { try { localStorage.setItem('lt_onboarded', '1'); } catch { /* ignore */ } navigate(exit, { replace: true }); };
  // opened directly (/onboarding): the slides arrive with the settings — wait for them instead of skipping to login
  if (loading) return <OnboardingSkeleton />;
  if (!slides.length) return <Navigate to={exit} replace />;
  const s = slides[i];
  const last = i === slides.length - 1;
  return (
    <div className="app-frame flex flex-col">
      <div className="relative flex-1 overflow-hidden">
        {slides.map((sl, n) => <img key={n} src={sl.image} alt="" className={cx('absolute inset-0 h-full w-full object-cover transition-opacity duration-700', n === i ? 'opacity-100' : 'opacity-0')} />)}
        <div className="absolute inset-0 bg-gradient-to-t from-bg via-bg/10 to-transparent" />
        <button onClick={finish} className="top-safe-4 absolute right-4 z-10 inline-flex h-9 items-center rounded-full bg-black/40 px-4 text-sm font-bold text-white shadow-sm ring-1 ring-white/25 backdrop-blur-md transition active:scale-95">Skip</button>
      </div>
      <div className="safe-bottom px-6 pb-8 pt-2 text-center">
        <h1 key={i} className="animate-fade-up text-2xl font-extrabold">{s.title}</h1>
        <p key={`t${i}`} className="animate-fade-up mt-2 min-h-[3rem] text-muted">{s.text}</p>
        <div className="my-5 flex justify-center gap-1.5">{slides.map((_, n) => <span key={n} className={cx('h-1.5 rounded-full transition-all', n === i ? 'w-7 bg-primary' : 'w-1.5 bg-line')} />)}</div>
        <Button size="lg" block onClick={() => (last ? finish() : setI(i + 1))}>{last ? 'Get started' : 'Next'}</Button>
      </div>
    </div>
  );
}

/** Same shape as the walkthrough: full image, title, text, dots, button */
export function OnboardingSkeleton() {
  return (
    <div className="app-frame flex flex-col" aria-busy="true" aria-label="Loading">
      <Skeleton className="flex-1 rounded-none" />
      <div className="safe-bottom flex flex-col items-center px-6 pb-8 pt-4">
        <Skeleton className="h-7 w-2/3" />
        <Skeleton className="mt-3 h-4 w-5/6" />
        <Skeleton className="mt-2 h-4 w-1/2" />
        <Skeleton className="my-5 h-1.5 w-16" />
        <Skeleton className="h-12 w-full rounded-brand" />
      </div>
    </div>
  );
}
