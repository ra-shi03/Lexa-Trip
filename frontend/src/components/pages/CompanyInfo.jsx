import { Mail, Phone, MessageCircle, Clock, MapPin } from 'lucide-react';
import { useSettings } from '../../context/SettingsContext';
import { companyAddress, whatsappLink, telLink } from '../../lib/company';

/** "Reach us directly": whatever Business setup has filled in. Renders nothing when it is all empty. */
export function SupportContacts({ title = 'Reach us directly' }) {
  const { brand, company } = useSettings();
  const address = companyAddress(company);
  const rows = [
    brand.supportPhone && [Phone, 'Call us', brand.supportPhone, telLink(brand.supportPhone)],
    brand.whatsapp && [MessageCircle, 'WhatsApp', brand.whatsapp, whatsappLink(brand.whatsapp)],
    brand.supportEmail && [Mail, 'Email', brand.supportEmail, `mailto:${brand.supportEmail}`],
    brand.supportHours && [Clock, 'Support hours', brand.supportHours],
    address && [MapPin, company.name || 'Address', address],
  ].filter(Boolean);
  if (!rows.length) return null;
  return (
    <section className="card card-pad">
      <h2 className="font-extrabold">{title}</h2>
      <ul className="mt-3 grid gap-3 sm:grid-cols-2">
        {rows.map(([Icon, label, value, href]) => (
          <li key={label} className="min-w-0">
            <a href={href} target={href?.startsWith('http') ? '_blank' : undefined} rel="noreferrer" className="flex items-start gap-3">
              <span className="grid h-10 w-10 flex-none place-items-center rounded-xl bg-primary-soft text-primary"><Icon size={18} /></span>
              <span className="min-w-0"><span className="block text-xs text-muted">{label}</span><span className="block break-words text-sm font-bold">{value}</span></span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Seller details under a booking voucher */
export function VoucherSeller() {
  const { company } = useSettings();
  if (!company?.name) return null;
  const parts = [company.name, companyAddress(company), company.gstin && `GSTIN ${company.gstin}`, company.cin && `CIN ${company.cin}`].filter(Boolean);
  return <p className="mt-1">{parts.join(' · ')}</p>;
}
