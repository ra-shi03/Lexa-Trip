import { Link } from 'react-router';
import { RefreshCw } from 'lucide-react';
import { PageHeader, Button, DataTable, Badge, ErrorState } from '../../../components/ui';
import { useApi } from '../../../hooks/useApi';
import { api } from '../../../lib/api';
import { titleCase } from '../../../lib/format';
import { PanelLoading } from '../../../components/panel/PanelLoading'; // spinner on desktop, skeleton in the admin app

const EDIT = { hotels: '/admin/seo/hotels', itineraries: '/admin/seo/itineraries', articles: '/admin/seo/articles', attractions: '/admin/seo/attractions', categories: '/admin/seo/locations/HotelCategory' };

export function SeoReports() {
  const { data, loading, error, reload } = useApi(() => api.get('/admin/seo/report'), []);
  if (error) return <ErrorState error={error} />;
  if (loading || !data) return <PanelLoading kind="stats" />;
  const num = (key, label) => ({ key, label, align: 'right', render: (r) => r[key] });
  return (
    <div>
      <PageHeader title="Reports & checks" subtitle="Content per destination, status of every type and SEO problems to fix" actions={<Button variant="outline" icon={RefreshCw} onClick={reload}>Refresh</Button>} />
      <p className="mb-2 font-extrabold">By destination</p>
      <DataTable rows={data.destinations} empty={<p className="p-6 text-center text-sm text-muted">No content yet.</p>} columns={[{ key: 'name', label: 'Destination', render: (r) => <div><p className="font-semibold">{r.name}</p><p className="text-xs text-muted">{r.state}</p></div> }, num('hotels', 'Hotels'), num('attractions', 'Attractions'), num('itineraries', 'Itineraries'), num('articles', 'Articles'), num('categories', 'Categories'), num('images', 'Photos'), num('published', 'Published')]} />

      <p className="mb-2 mt-8 font-extrabold">By status</p>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {Object.entries(data.statuses).map(([type, byStatus]) => (
          <div key={type} className="card card-pad text-sm">
            <p className="mb-2 font-bold">{titleCase(type)}</p>
            {Object.entries(byStatus).map(([status, n]) => <p key={status} className="flex justify-between text-muted"><span>{titleCase(status)}</span><b className="text-ink">{n}</b></p>)}
          </div>
        ))}
      </div>

      <p className="mb-2 mt-8 font-extrabold">SEO checks</p>
      <div className="space-y-3">
        {Object.entries(data.checks).map(([key, check]) => (
          <details key={key} className="card card-pad">
            <summary className="flex cursor-pointer items-center justify-between gap-3 text-sm font-semibold">{check.label}<Badge tone={check.items.length ? 'warning' : 'success'}>{check.items.length}</Badge></summary>
            <ul className="mt-3 space-y-1 text-sm">
              {check.items.map((i) => <li key={i.id}><Link className="text-primary" to={`${EDIT[i.type]}/${i.id}`}>{i.name}</Link>{i.note && <span className="text-muted"> · {i.note}</span>}</li>)}
              {!check.items.length && <li className="text-muted">Nothing to fix.</li>}
            </ul>
          </details>
        ))}
      </div>
      <p className="mt-6 text-sm text-muted">In the sitemap: {Object.entries(data.sitemap).map(([k, v]) => `${v} ${k}`).join(', ') || 'nothing yet'}.</p>
    </div>
  );
}
