import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { ArrowLeft, ArrowUp, Clock, FileText, ShieldCheck, LifeBuoy, ChevronRight } from 'lucide-react';
import { ErrorState } from '@/components/ui';
import { SupportContacts } from '@/components/pages/CompanyInfo';
import { useApi } from '@/hooks/useApi';
import { api } from '@/lib/api';
import { cx, dateLabel } from '@/lib/format';
import { ListSkeleton } from '../Skeletons';

// address in the app → the page the admin edits (Admin → Pages & policies → Partner …)
const PAGES = {
  'terms-and-conditions': { page: 'partner-terms', title: 'Terms & conditions', icon: FileText, hint: 'The rules for listing and taking bookings on LexaTrip' },
  'privacy-policy': { page: 'partner-privacy', title: 'Privacy policy', icon: ShieldCheck, hint: 'How we handle your business data' },
  'partner-support': { page: 'partner-support', title: 'Partner support', icon: LifeBuoy, hint: 'Help with listings, bookings and payouts' },
};
const OFFSET = 150;
const smooth = () => (window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');

/** Cuts the (server-sanitised) page HTML into an introduction and one block per heading */
function split(html = '') {
  const body = new DOMParser().parseFromString(html, 'text/html').body;
  let intro = '';
  const sections = [];
  for (const node of body.childNodes) {
    if (/^H[1-4]$/.test(node.nodeName)) sections.push({ id: `part-${sections.length + 1}`, title: node.textContent.replace(/^\s*\d+[.)]\s*/, ''), html: '' });
    else {
      const part = node.outerHTML ?? node.textContent;
      if (sections.length) sections.at(-1).html += part; else intro += part;
    }
  }
  return { intro, sections, words: (body.textContent || '').trim().split(/\s+/).length };
}

/**
 * /vendor/legal/:slug — Terms, Privacy and Partner support inside the partner app, no sign-in needed.
 * The text is written by the admin (Admin → Pages & policies → Partner …), loaded from /public/pages/:page.
 */
export default function Legal() {
  const { slug } = useParams();
  const cfg = PAGES[slug];
  const navigate = useNavigate();
  const { data, loading, error } = useApi(() => api.get(`/public/pages/${cfg.page}`), [slug], { enabled: Boolean(cfg) });
  const { intro, sections, words } = useMemo(() => split(data?.content), [data?.content]);
  const [active, setActive] = useState('');
  const [progress, setProgress] = useState(0);
  const chips = useRef(null);
  const Icon = cfg?.icon || FileText;
  const back = () => (window.history.state?.idx > 0 ? navigate(-1) : navigate('/vendor/login', { replace: true }));

  useEffect(() => {
    const onScroll = () => {
      const room = document.documentElement.scrollHeight - window.innerHeight;
      setProgress(room > 0 ? Math.min(1, window.scrollY / room) : 0);
      const passed = sections.filter((s) => document.getElementById(s.id)?.getBoundingClientRect().top <= OFFSET + 20);
      setActive(passed.at(-1)?.id || sections[0]?.id || '');
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [sections]);
  useEffect(() => { // keep the highlighted chip in view
    const row = chips.current; const chip = row?.querySelector('[aria-current="true"]');
    if (chip) row.scrollTo({ left: chip.offsetLeft - 16, behavior: smooth() });
  }, [active]);

  const go = (id) => window.scrollTo({ top: document.getElementById(id).getBoundingClientRect().top + window.scrollY - OFFSET + 8, behavior: smooth() });
  const follow = (e) => { // links written inside the page stay in the app
    const href = e.target.closest('a')?.getAttribute('href');
    const to = href?.startsWith('/p/') ? `/vendor/legal/${{ 'terms-and-conditions': 'terms-and-conditions', 'privacy-policy': 'privacy-policy', support: 'partner-support' }[href.slice(3)] || 'partner-support'}` : href?.startsWith('/') ? href : null;
    if (to) { e.preventDefault(); navigate(to); window.scrollTo(0, 0); }
  };

  return (
    <div className="papp-frame pb-10">
      <div className="fixed inset-x-0 top-0 z-[60] h-1" aria-hidden="true"><div className="h-full bg-primary transition-[width] duration-150" style={{ width: `${progress * 100}%` }} /></div>
      <header className="papp-header z-30 border-b border-line bg-bg/95 backdrop-blur">
        <div className="flex h-16 items-center gap-2 px-3">
          <button onClick={back} className="grid h-10 w-10 flex-none place-items-center rounded-full bg-surface text-ink transition hover:bg-line active:scale-90" aria-label="Back"><ArrowLeft size={20} /></button>
          <h1 className="flex-1 truncate font-display text-lg font-extrabold">{cfg?.title || ''}</h1>
        </div>
        {sections.length > 1 && (
          <nav ref={chips} aria-label="Sections" className="no-scrollbar flex gap-2 overflow-x-auto px-4 pb-3">
            {sections.map((s, i) => (
              <button key={s.id} type="button" aria-current={active === s.id} onClick={() => go(s.id)} className={cx('h-9 flex-none whitespace-nowrap rounded-full border px-3.5 text-xs font-bold transition', active === s.id ? 'border-primary bg-primary text-white' : 'border-line bg-card')}>
                {i + 1}. {s.title}
              </button>
            ))}
          </nav>
        )}
      </header>

      <main className="space-y-3 px-4 py-4">
        {!cfg && <ErrorState error={{ message: 'Page not found' }} />}
        {cfg && loading && <ListSkeleton filters={false} />}
        {error && <ErrorState error={error} />}
        {cfg && data && !loading && (
          <>
            <title>{`${data.metaTitle || data.title} | Partner`}</title>
            <section className="pop-in flex items-center gap-4 rounded-[22px] bg-secondary px-5 py-6 text-white">
              <span className="grid h-14 w-14 flex-none place-items-center rounded-2xl bg-primary"><Icon size={27} /></span>
              <div className="min-w-0">
                <h2 className="text-xl font-extrabold !text-white">{data.title || cfg.title}</h2>
                <p className="mt-0.5 text-xs text-white/70">{cfg.hint}</p>
                <p className="mt-1.5 flex flex-wrap items-center gap-x-3 text-xs text-white/70">
                  {data.updatedAt && <span>Updated {dateLabel(data.updatedAt, { day: 'numeric', month: 'short', year: 'numeric' })}</span>}
                  <span className="inline-flex items-center gap-1"><Clock size={12} />{Math.max(1, Math.round(words / 200))} min read</span>
                </p>
              </div>
            </section>

            <div onClick={follow} className="space-y-3">
              {slug === 'partner-support' && <SupportContacts title="Reach the partner team" />}
              {intro && <div className="prose-lt rounded-brand border-l-4 border-primary bg-primary-soft px-4 py-3 text-sm [&>*:first-child]:!mt-0 [&>*:last-child]:!mb-0" dangerouslySetInnerHTML={{ __html: intro }} />}
              {sections.map((s, i) => (
                <section key={s.id} id={s.id} className={cx('card card-pad transition', active === s.id && 'border-primary/50 shadow-card')}>
                  <h2 className="flex items-start gap-3 text-base font-extrabold">
                    <span className={cx('grid h-7 w-7 flex-none place-items-center rounded-full text-xs transition', active === s.id ? 'bg-primary text-white' : 'bg-primary-soft text-primary')}>{i + 1}</span>
                    <span className="pt-0.5">{s.title}</span>
                  </h2>
                  <div className="prose-lt mt-2 text-sm [&>*:last-child]:!mb-0" dangerouslySetInnerHTML={{ __html: s.html }} />
                </section>
              ))}
              {!sections.length && !intro && <p className="py-10 text-center text-sm text-muted">Nothing here yet.</p>}
            </div>

            {slug !== 'partner-support' && (
              <button type="button" onClick={() => navigate('/vendor/legal/' + (slug === 'terms-and-conditions' ? 'privacy-policy' : 'terms-and-conditions'))} className="card card-pad !mt-5 flex w-full items-center gap-3 text-left text-sm font-semibold transition active:scale-[.99]">
                <span className="grid h-9 w-9 flex-none place-items-center rounded-xl bg-primary-soft text-primary">{slug === 'terms-and-conditions' ? <ShieldCheck size={17} /> : <FileText size={17} />}</span>
                <span className="flex-1">{slug === 'terms-and-conditions' ? 'Privacy policy' : 'Terms & conditions'}</span><ChevronRight size={17} className="text-muted" />
              </button>
            )}
          </>
        )}
      </main>

      {progress > 0.25 && (
        <button type="button" onClick={() => window.scrollTo({ top: 0, behavior: smooth() })} aria-label="Back to top" className="animate-fade-up fixed bottom-6 right-4 z-30 grid h-11 w-11 place-items-center rounded-full bg-secondary text-white shadow-pop"><ArrowUp size={19} /></button>
      )}
    </div>
  );
}
