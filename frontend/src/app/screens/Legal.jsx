import { useNavigate, useParams } from 'react-router';
import { ArrowLeft } from 'lucide-react';
import { PolicyView } from '@/components/pages/PolicyView';
import { ErrorState } from '@/components/ui';
import { useAuth } from '@/context/AuthContext';
import { useApi } from '@/hooks/useApi';
import { api } from '@/lib/api';
import { ArticleSkeleton } from '../Skeletons';

const TITLES = { 'terms-and-conditions': 'Terms & conditions', 'privacy-policy': 'Privacy policy', support: 'Support' };

/**
 * /legal/:slug — Terms, Privacy and the other policy pages as an in-app screen that needs no sign-in
 * (opened from Sign up). Own app header with Back; links to sibling policies stay under /legal.
 */
export default function Legal() {
  const { slug } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const { data, loading, error } = useApi(() => api.get(`/public/pages/${slug}`), [slug]);
  // back to the sign-up form it was opened from; opened directly (no in-app history) → sign up
  const back = () => (window.history.state?.idx > 0 ? navigate(-1) : navigate('/login?tab=signup', { replace: true }));

  return (
    <div className="app-frame pb-8">
      <header className="app-header z-30 border-b border-line bg-bg/95 backdrop-blur">
        <div className="flex h-16 items-center gap-2 px-3">
          <button onClick={back} className="grid h-10 w-10 flex-none place-items-center rounded-full bg-surface text-ink transition hover:bg-line active:scale-90" aria-label="Back"><ArrowLeft size={20} /></button>
          <h1 className="flex-1 truncate font-display text-lg font-extrabold">{data?.title || TITLES[slug] || ''}</h1>
        </div>
      </header>
      <main>
        {loading && <ArticleSkeleton />}
        {error && <div className="px-4 py-16"><ErrorState error={error} /></div>}
        {data && !loading && <PolicyView key={slug} page={data} slug={slug} base="/legal" support={Boolean(user)} />}
      </main>
    </div>
  );
}
