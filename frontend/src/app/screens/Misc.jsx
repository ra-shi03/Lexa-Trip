import { PolicyView } from '@/components/pages/PolicyView';
import { OffersView } from '@/components/pages/OffersView';
import { FaqView } from '@/components/pages/FaqView';
import { AboutView } from '@/components/pages/AboutContent';
import { useSettings } from '@/context/SettingsContext';
import { Link, useParams } from 'react-router';
import { Compass } from 'lucide-react';
import { Container } from '../Container';
import { ErrorState, EmptyState, Button } from '@/components/ui';
import { useApi } from '@/hooks/useApi';
import { api } from '@/lib/api';
import { ArticleSkeleton, OffersSkeleton } from '../Skeletons';

export function StaticPage() {
  const { slug } = useParams();
  // keyed, so one page never renders with the data loaded for the page before it
  return <SitePage key={slug} slug={slug} />;
}

function SitePage({ slug }) {
  const isFaq = slug === 'faq';
  const { data, loading, error } = useApi(() => (isFaq ? api.get('/public/faqs') : api.get(`/public/pages/${slug}`)), [slug]);
  if (loading) return <ArticleSkeleton />;
  if (error) return <Container className="py-16"><ErrorState error={error} /></Container>;
  if (isFaq) return <FaqView faqs={data} />;
  if (!data.about) return <PolicyView key={slug} page={data} slug={slug} />;
  return <AboutView key={slug} page={data} />;
}

export function Offers() {
  const { data, loading } = useApi(() => api.get('/public/offers'), [], { live: 'content' });
  return <OffersView offers={data || []} loading={loading} skeleton={<OffersSkeleton />} />;
}

export function NotFound() {
  const { feature } = useSettings();
  return (
    <Container className="py-20">
      <title>Page not found | LexaTrip</title>
      <EmptyState icon={Compass} title="Looks like you’re lost" text="The page you’re looking for doesn’t exist." action={<div className="flex gap-2"><Button to="/">Go home</Button>{feature('hotels') && <Link to="/search" className="btn btn-outline">Explore stays</Link>}</div>} />
    </Container>
  );
}
