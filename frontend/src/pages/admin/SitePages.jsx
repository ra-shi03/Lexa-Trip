import { useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { Save, Plus, ExternalLink, X, ArrowUp, ArrowDown } from 'lucide-react';
import { PageHeader, Button, Input, Textarea, Select, Toggle, Alert, Badge, IconButton, ErrorState } from '../../components/ui';
import { RichText } from '../../components/editor/RichText';
import { IconPicker } from '../../components/editor/IconPicker';
import { SingleImage } from '../../components/panel/ImageUploader';
import { FEATURE_TONES } from '../../components/pages/AboutContent';
import { api } from '../../lib/api';
import { useSettings } from '../../context/SettingsContext';
import { useToast } from '../../context/ToastContext';
import { PanelLoading } from '../../components/panel/PanelLoading'; // spinner on desktop, skeleton in the admin app

const HEADINGS = {
  about: ['About Us', 'Manage your About page content'],
  terms: ['Terms & Conditions', 'Rules customers agree to when they use the platform'],
  privacy: ['Privacy Policy', 'What data you collect and how it is used'],
  refund: ['Refund Policy', 'When and how money is returned'],
  cancellation: ['Cancellation Policy', 'How customers can cancel a booking'],
  contact: ['Contact Us', 'How customers can reach you'],
  support: ['Support Page', 'The public help page (/p/support)'],
  partnerTerms: ['Partner Terms & Conditions', 'Terms shown to vendors in the partner app (opened from sign in)'],
  partnerPrivacy: ['Partner Privacy Policy', 'Privacy policy shown to vendors in the partner app (opened from sign in)'],
  partnerSupport: ['Partner Support Page', 'Help page inside the partner (vendor) app — opened by link only'],
};

/** Admin → Pages: one editor per main page (route /admin/pages/:key) */
export function SitePageEditor() {
  const { key } = useParams();
  return <Editor key={key} pageKey={key} />; // fresh state for each menu item
}

function Editor({ pageKey }) {
  const { brand } = useSettings();
  const toast = useToast();
  const [page, setPage] = useState(null);
  const [saved, setSaved] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const isAbout = pageKey === 'about';
  const [title, subtitle] = HEADINGS[pageKey] || ['Page', ''];

  const load = (data) => {
    const about = data.about || {};
    const next = {
      title: data.title, content: data.content || '', isActive: data.isActive !== false, slug: data.slug, isNew: data.isNew,
      ...(isAbout && { about: { appName: about.appName ?? brand.appName ?? '', version: about.version ?? '', description: about.description ?? '', logoUrl: about.logoUrl ?? '', features: about.features || [] } }),
    };
    setPage(next);
    setSaved(JSON.stringify(next));
  };
  useEffect(() => {
    let stale = false; // a superseded request must not overwrite what is being typed
    api.get(`/admin/site-pages/${pageKey}`).then(({ data }) => { if (!stale) load(data); }).catch((e) => { if (!stale) setError(e); });
    return () => { stale = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (error) return <ErrorState error={error} />;
  if (!page) return <PanelLoading kind="form" />;
  const set = (patch) => setPage((p) => ({ ...p, ...patch }));
  const setAbout = (patch) => setPage((p) => ({ ...p, about: { ...p.about, ...patch } }));
  const features = page.about?.features || [];
  const setFeature = (i, patch) => setAbout({ features: features.map((f, n) => (n === i ? { ...f, ...patch } : f)) });
  const move = (from, to) => { const next = [...features]; [next[from], next[to]] = [next[to], next[from]]; setAbout({ features: next }); };
  const dirty = JSON.stringify(page) !== saved;

  const save = async () => {
    setBusy(true);
    try {
      const { data, message } = await api.put(`/admin/site-pages/${pageKey}`, page);
      load(data);
      toast.success(message);
    } catch (e) { toast.error(e); } finally { setBusy(false); }
  };

  return (
    <div className="max-w-4xl">
      <PageHeader
        title={title}
        subtitle={subtitle}
        actions={(
          <div className="flex items-center gap-2 whitespace-nowrap">
            {dirty && <Badge tone="warning">Unsaved</Badge>}
            {!page.isNew && <Button variant="outline" icon={ExternalLink} href={`/p/${page.slug}`} target="_blank" rel="noreferrer">View page</Button>}
            <Button icon={Save} loading={busy} disabled={!dirty} onClick={save}>Save changes</Button>
          </div>
        )}
      />
      {page.isNew && <Alert tone="warning" title="Not published yet" className="mb-4">Customers can’t see this page until you write it and save.</Alert>}

      <div className="space-y-6">
        {isAbout && (
          <>
            <section className="card card-pad space-y-4">
              <h2 className="font-extrabold">Basic information</h2>
              <Input label="App name" maxLength={60} value={page.about.appName} onChange={(e) => setAbout({ appName: e.target.value })} />
              <Input label="Version" maxLength={20} placeholder="1.0.0" value={page.about.version} onChange={(e) => setAbout({ version: e.target.value })} />
              <Textarea label="Description" rows={5} maxLength={2000} value={page.about.description} onChange={(e) => setAbout({ description: e.target.value })} />
              <SingleImage label="Logo" hint="Upload 512 × 512 px (square), or use Add by URL." aspect="aspect-square" contain value={page.about.logoUrl ? { url: page.about.logoUrl } : null} onChange={(v) => setAbout({ logoUrl: v?.url || '' })} uploadUrl="/admin/uploads/images" />
            </section>

            <section className="card card-pad space-y-4">
              <div className="flex items-center justify-between gap-3">
                <h2 className="font-extrabold">Features</h2>
                <Button variant="outline" size="sm" icon={Plus} disabled={features.length >= 12} onClick={() => setAbout({ features: [...features, { icon: 'sparkles', color: 'primary', title: '', text: '' }] })}>Add feature</Button>
              </div>
              {!features.length && <p className="text-sm text-muted">No features yet. Add the points that make your service worth choosing.</p>}
              {features.map((f, i) => (
                <div key={i} className="rounded-brand border border-line p-4">
                  <div className="mb-3 flex items-center justify-end gap-1">
                    <IconButton icon={ArrowUp} label="Move up" disabled={i === 0} className="disabled:opacity-30" onClick={() => move(i, i - 1)} />
                    <IconButton icon={ArrowDown} label="Move down" disabled={i === features.length - 1} className="disabled:opacity-30" onClick={() => move(i, i + 1)} />
                    <IconButton icon={X} label="Remove feature" className="text-danger" onClick={() => setAbout({ features: features.filter((_, n) => n !== i) })} />
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <IconPicker label="Icon" value={f.icon} onChange={(icon) => setFeature(i, { icon })} />
                    <Select label="Colour" value={f.color} onChange={(e) => setFeature(i, { color: e.target.value })} options={Object.entries(FEATURE_TONES).map(([value, t]) => ({ value, label: t.label }))} />
                    <Input label="Title" maxLength={80} className="sm:col-span-2" value={f.title} onChange={(e) => setFeature(i, { title: e.target.value })} hint="A feature without a title isn’t saved" />
                    <Textarea label="Description" rows={2} maxLength={300} className="sm:col-span-2" value={f.text} onChange={(e) => setFeature(i, { text: e.target.value })} />
                  </div>
                </div>
              ))}
            </section>
          </>
        )}

        <section className="card card-pad space-y-4">
          {isAbout ? <div><h2 className="font-extrabold">More details (optional)</h2><p className="text-sm text-muted">Shown below the features.</p></div>
            : <Input label="Page title" maxLength={120} value={page.title} onChange={(e) => set({ title: e.target.value })} />}
          <RichText value={page.content} onChange={(content) => set({ content })} placeholder={isAbout ? 'Anything else about your company…' : pageKey === 'contact' ? 'Email, phone, office address, support hours…' : 'Write the policy here…'} />
          <Toggle label="Show to customers" description="Off hides the page from the app and website" checked={page.isActive} onChange={(isActive) => set({ isActive })} />
        </section>
      </div>
    </div>
  );
}
