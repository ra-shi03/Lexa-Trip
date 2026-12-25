import { useEffect, useRef, useState } from 'react';
import { Save, Info, RotateCcw, Upload, Trash2, FileText } from 'lucide-react';
import { BrandImages } from '../../../components/panel/BrandImages';
import { PartnerTermsLink } from '../../../components/panel/PartnerTermsLink';
import { dateLabel } from '../../../lib/format';
import { PageHeader, Button, Input, Select, Textarea, Field, Badge, Alert } from '../../../components/ui';
import { FormatInput } from '../../../components/panel/VendorFields';
import { api } from '../../../lib/api';
import { useSettings } from '../../../context/SettingsContext';
import { useToast } from '../../../context/ToastContext';
import { PanelLoading } from '../../../components/panel/PanelLoading'; // spinner on desktop, skeleton in the admin app

const CODES = [['+91', 'IN'], ['+977', 'NP'], ['+975', 'BT'], ['+94', 'LK'], ['+880', 'BD'], ['+960', 'MV'], ['+971', 'AE'], ['+65', 'SG'], ['+66', 'TH'], ['+44', 'UK'], ['+1', 'US']];
const SUPPORT = ['supportEmail', 'supportPhone', 'whatsapp', 'supportHours'];
const LOGOS = ['logoUrl', 'markUrl', 'faviconUrl'];
const values = (brand, keys) => Object.fromEntries(keys.map((k) => [k, brand[k] || '']));
const pick = (s) => ({ company: s.company, support: values(s.brand, SUPPORT), logos: values(s.brand, LOGOS) });

/** The PDF saves as soon as it is chosen (it is a file, not part of the form below). */
function PartnerTerms({ initial }) {
  const { reload } = useSettings();
  const toast = useToast();
  const [terms, setTerms] = useState(initial || {});
  const [busy, setBusy] = useState(false);
  const input = useRef(null);
  const run = async (request) => {
    setBusy(true);
    try { const { data, message } = await request(); setTerms(data); toast.success(message); reload(); } catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  const upload = (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (file.type !== 'application/pdf') { toast.error('Choose a PDF file'); return; }
    if (file.size > 10 * 1024 * 1024) { toast.error('The PDF must be under 10 MB'); return; }
    const form = new FormData();
    form.append('file', file);
    run(() => api.upload('/admin/settings/partner-terms', form));
  };
  return (
    <section className="card card-pad mt-4">
      <h2 className="font-extrabold">Partner terms (PDF)</h2>
      <p className="mb-4 text-sm text-muted">Vendors see a link to it on the registration page and while completing their profile. Up to 10 MB; it saves as soon as you choose it.</p>
      {terms.available && (
        <p className="mb-3 flex flex-wrap items-center gap-2 text-sm"><FileText size={17} className="text-primary" /><b className="break-all">{terms.name}</b><span className="text-muted">uploaded {dateLabel(terms.uploadedAt)}</span></p>
      )}
      <input ref={input} type="file" accept="application/pdf" className="hidden" aria-label="Partner terms PDF" onChange={upload} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" icon={Upload} loading={busy} onClick={() => input.current.click()}>{terms.available ? 'Replace PDF' : 'Upload PDF'}</Button>
        {terms.available && <PartnerTermsLink />}
        {terms.available && <Button type="button" variant="ghost" icon={Trash2} disabled={busy} onClick={() => run(() => api.del('/admin/settings/partner-terms'))}>Remove</Button>}
      </div>
    </section>
  );
}

/** Admin → Business setup (master admin only): company details, support contacts, logos and the partner terms. */
export function BusinessSetup() {
  const { brand: brandNow, reload } = useSettings();
  const toast = useToast();
  const [saved, setSaved] = useState(null);
  const [form, setForm] = useState(null);
  const [countries, setCountries] = useState([]);
  const [terms, setTerms] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get('/admin/settings').then(({ data }) => { setTerms(data.partnerTerms); setSaved(pick(data)); setForm(pick(data)); }).catch((e) => toast.error(e));
    api.get('/public/countries').then(({ data }) => setCountries(data.map((c) => c.name || c))).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!form) return <PanelLoading kind="form" />;
  const c = form.company;
  const s = form.support;
  const dirty = JSON.stringify(form) !== JSON.stringify(saved);
  const setC = (k) => (e) => setForm((f) => ({ ...f, company: { ...f.company, [k]: e?.target ? e.target.value : e } }));
  const setS = (k) => (e) => setForm((f) => ({ ...f, support: { ...f.support, [k]: e.target.value } }));
  const india = c.country === 'India';
  const setLogo = (k, v) => setForm((f) => ({ ...f, logos: { ...f.logos, [k]: v } }));
  // support contacts can be saved on their own while company details are still empty
  const companyChanged = JSON.stringify(c) !== JSON.stringify(saved.company);

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      let company = c;
      if (companyChanged) company = (await api.put('/admin/settings/company', c)).data.company;
      // the brand also holds the name and logos, so merge into the latest copy
      const { data } = await api.get('/admin/settings');
      const brand = (await api.put('/admin/settings/brand', { ...data.brand, ...s, ...form.logos })).data.brand;
      const next = pick({ company, brand });
      setSaved(next);
      setForm(next);
      toast.success('Saved — live on the app and website');
      reload();
    } catch (er) { toast.error(er); } finally { setBusy(false); }
  };

  const countryOptions = [...new Set(['India', c.country, ...countries].filter(Boolean))];

  return (
    <div>
    <form onSubmit={save} noValidate>
      <PageHeader
        title="Business setup"
        subtitle="Your company details, support contacts, logos and partner terms."
        actions={dirty && <Badge tone="warning">Unsaved</Badge>}
      />
      <Alert tone="info" title="Where these appear">Booking vouchers and confirmation emails, the website footer, the Support and Contact us pages, and the SEO pages. Changes are applied only after you click “Save information”.</Alert>

      <section className="card card-pad mt-4">
        <h2 className="mb-4 font-extrabold">Company information</h2>
        <div className="grid gap-4 md:grid-cols-2">
          <Input label="Company name" required maxLength={120} value={c.name} onChange={setC('name')} placeholder="Registered business name" />
          <Input label="Email" required type="email" value={c.email} onChange={setC('email')} placeholder="accounts@yourcompany.com" />
          <Select label="Region" required value={c.country} onChange={setC('country')} options={countryOptions} />
          <Field label="Phone" required>
            <div className="flex gap-2">
              <select aria-label="Country code" className="input !w-28 flex-none" value={c.phoneCode} onChange={setC('phoneCode')}>
                {CODES.map(([code, name]) => <option key={code} value={code}>{code} ({name})</option>)}
              </select>
              <input aria-label="Phone number" className="input min-w-0 flex-1" inputMode="numeric" value={c.phone} onChange={(e) => setC('phone')(e.target.value.replace(/\D/g, '').slice(0, 14))} placeholder="9876543210" />
            </div>
          </Field>
          <div className="md:col-span-2"><Textarea label="Address" rows={2} maxLength={300} value={c.address} onChange={setC('address')} placeholder="Building, street, area, city" /></div>
          <Input label="State" required maxLength={60} value={c.state} onChange={setC('state')} placeholder="Rajasthan" />
          <Input label={india ? 'Pincode' : 'Postal code'} required inputMode={india ? 'numeric' : undefined} maxLength={india ? 6 : 10} value={c.pincode} onChange={(e) => setC('pincode')(india ? e.target.value.replace(/\D/g, '') : e.target.value.toUpperCase())} placeholder={india ? '302001' : ''} />
          <FormatInput type="gstin" label="GSTIN (optional)" value={c.gstin} onChange={setC('gstin')} />
          <Input label="Company registration no. / CIN (optional)" maxLength={21} value={c.cin} onChange={(e) => setC('cin')(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} placeholder="U63040RJ2024PTC012345" hint="21 characters, for registered companies" />
        </div>

        <hr className="my-6 border-line" />
        <h2 className="mb-1 font-extrabold">Support information</h2>
        <p className="mb-4 text-sm text-muted">Shown to guests. Leave a box empty to hide it.</p>
        <div className="grid gap-4 md:grid-cols-2">
          <Input label="Support email" type="email" value={s.supportEmail} onChange={setS('supportEmail')} placeholder="support@yourcompany.com" />
          <Input label="Support phone" type="tel" maxLength={20} value={s.supportPhone} onChange={setS('supportPhone')} placeholder="+91 98765 43210" />
          <Input label="WhatsApp number" type="tel" maxLength={20} value={s.whatsapp} onChange={setS('whatsapp')} placeholder="+91 98765 43210" />
          <Input label="Support hours" maxLength={80} value={s.supportHours} onChange={setS('supportHours')} placeholder="Mon–Sat, 9 am to 7 pm" />
        </div>
      </section>

      <div className="mt-4"><BrandImages brand={{ ...brandNow, ...form.logos }} onChange={setLogo} /></div>

      <div className="card card-pad mt-4 flex flex-wrap items-center justify-between gap-3">
        <p className="flex items-center gap-1.5 text-sm text-muted"><Info size={15} />{dirty ? 'Click “Save information” to apply your changes.' : 'No changes to save'}</p>
        <div className="flex gap-2">
          <Button type="button" variant="outline" icon={RotateCcw} disabled={!dirty || busy} onClick={() => setForm(saved)}>Reset</Button>
          <Button type="submit" icon={Save} loading={busy} disabled={!dirty}>Save information</Button>
        </div>
      </div>
    </form>
    <PartnerTerms initial={terms} />
    </div>
  );
}
