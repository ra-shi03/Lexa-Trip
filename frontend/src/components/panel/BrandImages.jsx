import { SingleImage } from './ImageUploader';
import { Img } from '../ui';

/**
 * Admin → Business setup: the three brand images, each with the size to upload and a preview of how
 * the app and website really draw it (components/layout/Logo.jsx, app Splash / Login, services/brand.service.js).
 */
function Shot({ label, children }) {
  return (
    <figure className="flex flex-col items-center gap-1.5">
      <div className="grid h-24 place-items-center">{children}</div>
      <figcaption className="text-[11px] font-semibold text-muted">{label}</figcaption>
    </figure>
  );
}

function Block({ title, hint, value, onChange, aspect, children }) {
  return (
    <div className="grid gap-4 border-t border-line pt-4 first:border-0 first:pt-0 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <SingleImage label={title} hint={hint} aspect={aspect} contain value={value ? { url: value } : null} onChange={(v) => onChange(v?.url || '')} uploadUrl="/admin/uploads/images" />
      <div className="rounded-brand bg-surface p-3">
        <p className="mb-2 text-xs font-bold uppercase tracking-wide text-muted">How it looks</p>
        {children}
      </div>
    </div>
  );
}

export function BrandImages({ brand, onChange }) {
  const mark = brand.markUrl || '/lexatrip-mark.jpg';
  const favicon = brand.faviconUrl || mark;
  const name = brand.appName || 'LexaTrip';
  return (
    <section className="card card-pad space-y-4">
      <div>
        <h2 className="font-extrabold">Logos & icons</h2>
        <p className="text-sm text-muted">Use PNG, WebP or JPG. Click “Save information” after uploading.</p>
      </div>

      <Block title="Logo mark" aspect="aspect-square" value={brand.markUrl} onChange={(v) => onChange('markUrl', v)}
        hint="Upload 512 × 512 px (1:1, square). It is cut into a circle, so keep the design inside the middle and away from the corners.">
        <div className="flex flex-wrap items-end justify-around gap-4">
          <Shot label="Website header">
            <span className="flex items-center gap-2 rounded-lg bg-card px-2.5 py-1.5 shadow-card"><img src={mark} alt="" className="h-9 w-9 rounded-full object-cover" /><b className="text-xs">{name}</b></span>
          </Shot>
          <Shot label="App splash"><img src={mark} alt="" className="h-20 w-20 rounded-full bg-white object-cover p-1 shadow-pop" /></Shot>
          <Shot label="Installed app icon"><img src={mark} alt="" className="h-16 w-16 rounded-2xl object-cover shadow-card" /></Shot>
        </div>
      </Block>

      <Block title="Favicon" aspect="aspect-square" value={brand.faviconUrl} onChange={(v) => onChange('faviconUrl', v)}
        hint="Upload 512 × 512 px (1:1, square). Used for the browser tab only; keep it simple, it is shown very small.">
        <Shot label="Browser tab">
          <span className="flex w-52 items-center gap-2 rounded-t-lg bg-card px-3 py-2 shadow-card"><Img src={favicon} alt="" className="h-4 w-4 flex-none rounded-sm" /><span className="truncate text-xs">{name} — {brand.tagline}</span></span>
        </Shot>
      </Block>

      <Block title="Full logo" aspect="aspect-square" value={brand.logoUrl} onChange={(v) => onChange('logoUrl', v)}
        hint="Upload 1200 × 1200 px (1:1, square), mark and name together on a white or transparent background.">
        <p className="text-sm text-muted">The app and website don’t display this image at present — their headers use the <b>logo mark</b> with the app name written beside it. It is kept as your master logo.</p>
      </Block>
    </section>
  );
}
