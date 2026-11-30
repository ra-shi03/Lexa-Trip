import { useState } from 'react';
import { Link } from 'react-router';
import { BedDouble, Bus, Plane, Sparkles, ArrowRight, ChevronDown, Mail, Store, ShieldCheck, FileText } from 'lucide-react';
import { Button, Img, Reveal } from '../ui';
import { Container } from '../layout/UserLayout';
import { DynIcon } from '../stay/StayComponents';
import { useSettings } from '../../context/SettingsContext';
import { cx } from '../../lib/format';

/** Colours an admin can give a feature — theme tokens only, so they follow Theme & branding */
export const FEATURE_TONES = {
  primary: { label: 'Orange (main)', box: 'bg-primary-soft text-primary' },
  secondary: { label: 'Navy', box: 'bg-secondary/10 text-secondary' },
  success: { label: 'Green', box: 'bg-success/10 text-success' },
  warning: { label: 'Amber', box: 'bg-warning/10 text-warning' },
  danger: { label: 'Red', box: 'bg-danger/10 text-danger' },
};

// shown only while the service is switched on in Toggle management
const SERVICES = [
  ['/search', 'Stays', 'Hotels, villas & more', BedDouble, ['hotels']],
  ['/bus', 'Buses', 'Pick your seat', Bus, ['buses']],
  ['/flights', 'Flights', 'Compare fares', Plane, ['flights']],
  ['/ai', 'AI planner', 'Plan by chatting', Sparkles, ['aiAssistant', 'aiTripPlanner']],
];

const Heading = ({ children }) => <h2 className="mb-3 text-lg font-extrabold">{children}</h2>;

/** A feature card: tap to read its description */
function Feature({ item, open, onToggle }) {
  const tone = (FEATURE_TONES[item.color] || FEATURE_TONES.primary).box;
  return (
    <button type="button" onClick={onToggle} aria-expanded={item.text ? open : undefined} className={cx('card hover-lift group h-full w-full p-4 text-left transition', open && 'border-primary/60 shadow-card')}>
      <span className="flex items-center gap-3">
        <span className={cx('grid h-12 w-12 flex-none place-items-center rounded-2xl transition duration-300 group-hover:rotate-6 group-hover:scale-110', tone)}><DynIcon name={item.icon} size={22} /></span>
        <span className="min-w-0 flex-1 font-bold leading-snug">{item.title}</span>
        {item.text && <ChevronDown size={17} className={cx('flex-none text-muted transition duration-300', open && 'rotate-180 text-primary')} />}
      </span>
      {item.text && (
        <span className={cx('grid transition-[grid-template-rows,opacity] duration-300 motion-reduce:transition-none', open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0')}>
          <span className="overflow-hidden"><span className="block pt-3 text-sm text-muted">{item.text}</span></span>
        </span>
      )}
    </button>
  );
}

/** /p/about-us on the website and in the app. Everything shown comes from Admin → Pages → About Us. */
export function AboutView({ page }) {
  const { brand, feature } = useSettings();
  const about = page.about;
  const [open, setOpen] = useState(0);
  const name = about.appName || brand.appName;
  const services = SERVICES.filter(([, , , , keys]) => keys.some(feature));

  return (
    <Container className="py-6">
      <title>{`${page.metaTitle || page.title} | LexaTrip`}</title>
      {page.metaDescription && <meta name="description" content={page.metaDescription} />}

      <header className="relative isolate overflow-hidden rounded-[28px] bg-secondary px-5 py-10 text-center text-white">
        <div className="orb -left-16 -top-10 h-52 w-52 bg-primary/40" aria-hidden="true" />
        <div className="orb -bottom-16 -right-10 h-60 w-60 bg-primary/25" style={{ animationDelay: '3s' }} aria-hidden="true" />
        <div className="relative">
          {about.logoUrl && <span className="float mx-auto grid h-24 w-24 place-items-center rounded-full bg-white p-1.5 shadow-pop"><Img src={about.logoUrl} alt={`${name} logo`} className="h-full w-full rounded-full !object-contain" /></span>}
          <p className="animate-fade-up mt-4 text-xs font-bold uppercase tracking-[.2em] text-white/60">{page.title}</p>
          <h1 className="animate-fade-up mt-1 text-3xl font-extrabold !text-white">{name}</h1>
          {brand.tagline && <p className="animate-fade-up mt-1 text-sm font-semibold text-primary">{brand.tagline}</p>}
          {about.version && <span className="mt-3 inline-block rounded-full bg-white/15 px-3 py-1 text-xs font-bold">Version {about.version}</span>}
        </div>
      </header>

      <div className="mx-auto max-w-3xl space-y-9 pt-7">
        {about.description && <Reveal><p className="whitespace-pre-line text-center text-base leading-relaxed text-ink/80">{about.description}</p></Reveal>}

        {services.length > 0 && (
          <section>
            <Heading>What you can do here</Heading>
            <div className="grid grid-cols-2 gap-3">
              {services.map(([to, label, text, Icon], i) => (
                <Reveal key={to} delay={i * 70} scale>
                  <Link to={to} className="card hover-lift group flex h-full items-center gap-3 p-3.5 transition active:scale-[.97]">
                    <span className="grid h-11 w-11 flex-none place-items-center rounded-2xl bg-primary-soft text-primary transition group-hover:bg-primary group-hover:text-white"><Icon size={20} /></span>
                    <span className="min-w-0 flex-1"><span className="block font-extrabold leading-tight">{label}</span><span className="block text-xs text-muted">{text}</span></span>
                  </Link>
                </Reveal>
              ))}
            </div>
          </section>
        )}

        {about.features?.length > 0 && (
          <section>
            <Heading>Why choose {name}</Heading>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] items-start gap-3">
              {about.features.map((item, i) => (
                <Reveal key={`${item.title}-${i}`} delay={i * 80}>
                  <Feature item={item} open={open === i} onToggle={() => setOpen(open === i ? -1 : i)} />
                </Reveal>
              ))}
            </div>
          </section>
        )}

        {page.content && <Reveal><section className="card card-pad prose-lt [&>*:first-child]:!mt-0 [&>*:last-child]:!mb-0" dangerouslySetInnerHTML={{ __html: page.content }} /></Reveal>}

        <Reveal>
          <section className="rounded-[22px] bg-primary-soft p-6 text-center">
            <h2 className="text-xl font-extrabold">Ready for your next trip?</h2>
            <div className="mt-4 flex flex-wrap justify-center gap-2.5">
              {feature('hotels') && <Button to="/search" iconRight={ArrowRight}>Start exploring</Button>}
              <Link to="/p/contact-us" className="btn btn-outline"><Mail size={18} />Contact us</Link>
            </div>
            {feature('vendorRegistration') && <Link to="/vendor/register" className="mt-4 inline-flex items-center gap-1.5 text-sm font-bold text-primary"><Store size={16} />Own a property? List it with us</Link>}
          </section>
        </Reveal>

        <p className="flex flex-wrap justify-center gap-x-5 gap-y-2 text-sm font-semibold text-muted">
          <Link to="/p/privacy-policy" className="inline-flex items-center gap-1.5 hover:text-primary"><ShieldCheck size={15} />Privacy policy</Link>
          <Link to="/p/terms-and-conditions" className="inline-flex items-center gap-1.5 hover:text-primary"><FileText size={15} />Terms &amp; conditions</Link>
        </p>
      </div>
    </Container>
  );
}
