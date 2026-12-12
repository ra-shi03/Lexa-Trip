import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { ShieldCheck, FileText, ReceiptText, RotateCcw, Mail, Clock, ArrowUp, LifeBuoy, ChevronRight } from 'lucide-react';
import { Button } from '../ui';
import { SupportContacts } from './CompanyInfo';
import { GuestSupportForm } from './GuestSupportForm';
import { useAuth } from '../../context/AuthContext';
import { Container } from '../layout/UserLayout';
import { useSettings } from '../../context/SettingsContext';
import { cx, dateLabel } from '../../lib/format';

const PAGES = [
  ['privacy-policy', 'Privacy policy', ShieldCheck],
  ['terms-and-conditions', 'Terms & conditions', FileText],
  ['cancellation-policy', 'Cancellation policy', RotateCcw],
  ['refund-policy', 'Refund policy', ReceiptText],
  ['contact-us', 'Contact us', Mail],
  ['support', 'Support', LifeBuoy],
];
const OFFSET = 130; // sticky site / app header + the section chips

/** Cuts the page HTML (already sanitised by the server) into an introduction and one block per heading */
function split(html = '') {
  const body = new DOMParser().parseFromString(html, 'text/html').body;
  let intro = '';
  const sections = [];
  for (const node of body.childNodes) {
    if (/^H[1-4]$/.test(node.nodeName)) sections.push({ id: `part-${sections.length + 1}`, title: node.textContent.replace(/^\s*\d+[.)]\s*/, ''), html: '' });
    else {
      const part = node.outerHTML ?? node.textContent;
      if (sections.length) sections.at(-1).html += part;
      else intro += part;
    }
  }
  return { intro, sections, words: (body.textContent || '').trim().split(/\s+/).length };
}

const smooth = () => (window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');

/**
 * Terms, privacy, refund, cancellation, contact… on the website and in the app.
 * `base` = where sibling policy pages live (/p, or /legal for the signed-out app screens); `support` hides the support-ticket button.
 */
export function PolicyView({ page, slug, base = '/p', support = true }) {
  const { feature } = useSettings();
  const { user } = useAuth();
  const [asking, setAsking] = useState(false);
  const navigate = useNavigate();
  const { intro, sections, words } = useMemo(() => split(page.content), [page.content]);
  const [active, setActive] = useState('');
  const [progress, setProgress] = useState(0);
  const article = useRef(null);
  const chips = useRef(null);
  const Icon = PAGES.find(([key]) => key === slug)?.[2] || FileText;

  useEffect(() => {
    const onScroll = () => {
      const box = article.current?.getBoundingClientRect();
      if (!box) return;
      const room = box.height - window.innerHeight + OFFSET;
      setProgress(room > 0 ? Math.min(1, Math.max(0, (OFFSET - box.top) / room)) : 0);
      const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
      const passed = sections.filter((s) => document.getElementById(s.id)?.getBoundingClientRect().top <= OFFSET + 20);
      setActive((atEnd && window.scrollY > 0 ? sections.at(-1) : passed.at(-1))?.id || sections[0]?.id || '');
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => { window.removeEventListener('scroll', onScroll); window.removeEventListener('resize', onScroll); };
  }, [sections]);

  // keep the highlighted chip in view without moving the page
  useEffect(() => {
    const row = chips.current;
    const chip = row?.querySelector('[aria-current="true"]');
    if (chip) row.scrollTo({ left: chip.offsetLeft - 16, behavior: smooth() });
  }, [active]);

  const go = (id) => window.scrollTo({ top: document.getElementById(id).getBoundingClientRect().top + window.scrollY - OFFSET + 8, behavior: smooth() });
  // links written inside the page open inside the site / app instead of reloading it
  const follow = (e) => {
    const href = e.target.closest('a')?.getAttribute('href');
    if (href?.startsWith('/') && !e.metaKey && !e.ctrlKey) { e.preventDefault(); navigate(href.startsWith('/p/') ? base + href.slice(2) : href); window.scrollTo(0, 0); }
  };

  const contents = (
    <ul className="space-y-1">
      {sections.map((s, i) => (
        <li key={s.id}>
          <button type="button" aria-current={active === s.id} onClick={() => go(s.id)} className={cx('flex w-full items-start gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-semibold transition', active === s.id ? 'bg-primary-soft text-primary' : 'text-muted hover:bg-surface hover:text-ink')}>
            <span className="w-4 flex-none">{i + 1}</span>{s.title}
          </button>
        </li>
      ))}
    </ul>
  );

  return (
    <Container className="py-6">
      <title>{`${page.metaTitle || page.title} | LexaTrip`}</title>
      {page.metaDescription && <meta name="description" content={page.metaDescription} />}
      <div className="fixed inset-x-0 top-0 z-[60] h-1" aria-hidden="true"><div className="h-full bg-primary transition-[width] duration-150" style={{ width: `${progress * 100}%` }} /></div>

      <header className="flex items-center gap-4 rounded-[22px] bg-secondary px-5 py-6 text-white">
        <span className="grid h-14 w-14 flex-none place-items-center rounded-2xl bg-primary"><Icon size={27} /></span>
        <div className="min-w-0">
          <h1 className="text-2xl font-extrabold !text-white">{page.title}</h1>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-3 text-xs text-white/70">
            {page.updatedAt && <span>Updated {dateLabel(page.updatedAt, { day: 'numeric', month: 'short', year: 'numeric' })}</span>}
            <span className="inline-flex items-center gap-1"><Clock size={12} />{Math.max(1, Math.round(words / 200))} min read</span>
          </p>
        </div>
      </header>

      {/* phones: section chips that follow along */}
      {sections.length > 1 && (
        <nav ref={chips} aria-label="Sections" className="no-scrollbar sticky below-header z-20 -mx-4 flex gap-2 overflow-x-auto bg-bg/95 px-4 py-3 backdrop-blur lg:hidden">
          {sections.map((s, i) => (
            <button key={s.id} type="button" aria-current={active === s.id} onClick={() => go(s.id)} className={cx('h-9 flex-none whitespace-nowrap rounded-full border px-3.5 text-xs font-bold transition', active === s.id ? 'border-primary bg-primary text-white' : 'border-line bg-card')}>
              {i + 1}. {s.title}
            </button>
          ))}
        </nav>
      )}

      <div className={cx('mt-3 items-start gap-8 lg:mt-8', sections.length > 1 && 'lg:grid lg:grid-cols-[260px_minmax(0,1fr)]')}>
        {sections.length > 1 && (
          <aside className="card sticky top-24 hidden max-h-[calc(100vh-7rem)] overflow-y-auto p-3 lg:block">
            <p className="px-3 pb-2 text-xs font-bold uppercase tracking-wide text-muted">On this page</p>
            {contents}
          </aside>
        )}

        <article ref={article} onClick={follow} className="max-w-3xl space-y-3">
          {intro && <div className="prose-lt rounded-brand border-l-4 border-primary bg-primary-soft px-4 py-3 [&>*:first-child]:!mt-0 [&>*:last-child]:!mb-0" dangerouslySetInnerHTML={{ __html: intro }} />}
          {(slug === 'contact-us' || slug === 'support') && <SupportContacts />}
          {sections.map((s, i) => (
            <section key={s.id} id={s.id} className={cx('card card-pad transition', active === s.id && 'border-primary/50 shadow-card')}>
              <h2 className="flex items-start gap-3 text-base font-extrabold">
                <span className={cx('grid h-7 w-7 flex-none place-items-center rounded-full text-xs transition', active === s.id ? 'bg-primary text-white' : 'bg-primary-soft text-primary')}>{i + 1}</span>
                <span className="pt-0.5">{s.title}</span>
              </h2>
              <div className="prose-lt mt-2 text-sm [&>*:last-child]:!mb-0" dangerouslySetInnerHTML={{ __html: s.html }} />
            </section>
          ))}

          <aside className="card card-pad !mt-6">
            <p className="font-extrabold">Related pages</p>
            <div className="mt-2 divide-y divide-line">
              {PAGES.filter(([key]) => key !== slug).map(([key, label, PageIcon]) => (
                <Link key={key} to={`${base}/${key}`} onClick={() => window.scrollTo(0, 0)} className="flex items-center gap-3 py-3 text-sm font-semibold transition hover:text-primary">
                  <span className="grid h-9 w-9 flex-none place-items-center rounded-xl bg-primary-soft text-primary"><PageIcon size={17} /></span>
                  <span className="flex-1">{label}</span><ChevronRight size={17} className="text-muted" />
                </Link>
              ))}
            </div>
            {support && feature('supportTickets') && (
              // signed in: their ticket list with replies; otherwise a short form, no login
              <Button block variant="outline" icon={LifeBuoy} className="mt-3" {...(user ? { to: '/account/support' } : { onClick: () => setAsking(true) })}>Ask our support team</Button>
            )}
          </aside>
        </article>
      </div>

      <GuestSupportForm open={asking} onClose={() => setAsking(false)} />

      {progress > 0.25 && (
        <button type="button" onClick={() => window.scrollTo({ top: 0, behavior: smooth() })} aria-label="Back to top" className="animate-fade-up fixed bottom-24 left-4 z-30 grid h-11 w-11 place-items-center rounded-full bg-secondary text-white shadow-pop">
          <ArrowUp size={19} />
        </button>
      )}
    </Container>
  );
}
