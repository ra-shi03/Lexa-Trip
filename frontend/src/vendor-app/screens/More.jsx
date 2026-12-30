import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Wallet, BadgePercent, BarChart3, Building2, CalendarDays, Store, Bell, KeyRound, Phone, Mail, MessageCircle, FileText, Languages, Monitor, LogOut, ChevronRight } from 'lucide-react';
import { Avatar, Badge, Button } from '@/components/ui';
import { Popup } from '@/components/ui/Popup';
import { STAGE_LABEL } from '@/components/panel/VendorOnboarding';
import { LanguagePicker } from '@/components/LanguagePicker';
import { DeleteVendorAccount } from '@/components/panel/DeleteVendorAccount';
import { API_BASE } from '@/lib/api';
import { useAuth } from '@/context/AuthContext';
import { useSettings } from '@/context/SettingsContext';
import { switchVendorMode } from '@/lib/mode';

const Row = ({ to, href, onClick, icon: Icon, label, hint, external }) => {
  const inner = (
    <>
      <span className="grid h-9 w-9 flex-none place-items-center rounded-xl bg-primary-soft text-primary"><Icon size={18} /></span>
      <span className="min-w-0 flex-1 text-left"><span className="block text-[15px] font-semibold">{label}</span>{hint && <span className="block truncate text-xs text-muted">{hint}</span>}</span>
      <ChevronRight size={17} className="flex-none text-muted" />
    </>
  );
  const cls = 'flex w-full items-center gap-3.5 px-4 py-3.5 active:bg-surface';
  if (to) return <Link to={to} className={cls}>{inner}</Link>;
  if (href) return <a href={href} className={cls} {...(external && { target: '_blank', rel: 'noreferrer' })}>{inner}</a>;
  return <button type="button" onClick={onClick} className={cls}>{inner}</button>;
};
const Group = ({ title, children }) => (
  <>
    {title && <p className="px-4 pb-1 pt-5 text-xs font-bold uppercase tracking-wide text-muted">{title}</p>}
    <div className="divide-y divide-line border-y border-line bg-card">{children}</div>
  </>
);

/** Account hub of the partner app: profile, business screens, notifications, help, desktop panel, sign out. */
export default function More() {
  const { vendor, logout } = useAuth();
  const { brand, partnerTerms } = useSettings();
  const navigate = useNavigate();
  const [confirmOut, setConfirmOut] = useState(false);
  const approved = vendor.status === 'approved';
  const stage = vendor.onboarding?.stage;
  // support contacts come from Admin → Business setup; each line shows only once it is filled in
  const wa = brand.whatsapp?.replace(/\D/g, '');

  const signOut = async () => {
    setConfirmOut(false);
    await logout('vendor');
    navigate('/vendor/login', { replace: true });
  };

  return (
    <div className="pb-6">
      <Link to="/vendor/profile" className="m-4 flex items-center gap-3.5 rounded-brand-lg bg-secondary p-4 text-white">
        <Avatar name={vendor.name} size={52} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-lg font-extrabold">{vendor.businessName || vendor.name}</p>
          <p className="truncate text-sm text-white/70">{vendor.email}</p>
          {stage && <Badge tone={approved ? 'success' : stage === 'review' ? 'warning' : 'danger'} className="mt-1.5">{STAGE_LABEL[stage]}</Badge>}
        </div>
        <ChevronRight size={18} className="text-white/60" />
      </Link>

      {approved && (
        <Group title="Business">
          <Row to="/vendor/earnings" icon={Wallet} label="Earnings & payouts" hint="Settlement balance and payout requests" />
          <Row to="/vendor/deals" icon={BadgePercent} label="Deals & offers" />
          <Row to="/vendor/reports" icon={BarChart3} label="Reports" hint="Bookings, revenue and occupancy" />
          <Row to="/vendor/properties" icon={Building2} label="Properties & rooms" />
          <Row to="/vendor/inventory" icon={CalendarDays} label="Rates & availability" />
        </Group>
      )}

      <Group title="Account">
        <Row to="/vendor/profile" icon={Store} label="Business profile" hint="Business, bank and documents" />
        <Row to="/vendor/notifications" icon={Bell} label="Notifications" hint="Alerts on this device" />
        <Row to="/vendor/profile?tab=security" icon={KeyRound} label="Change password" />
        <LanguagePicker>{(open, language) => <Row onClick={open} icon={Languages} label="Language" hint={language} />}</LanguagePicker>
      </Group>

      {(brand.supportPhone || brand.supportEmail || wa || partnerTerms?.available) && (
        <Group title="Help">
          {brand.supportPhone && <Row href={`tel:${brand.supportPhone}`} icon={Phone} label="Call support" hint={[brand.supportPhone, brand.supportHours].filter(Boolean).join(' · ')} />}
          {wa && <Row href={`https://wa.me/${wa}`} external icon={MessageCircle} label="WhatsApp support" />}
          {brand.supportEmail && <Row href={`mailto:${brand.supportEmail}`} icon={Mail} label="Email support" hint={brand.supportEmail} />}
          {partnerTerms?.available && <Row href={`${API_BASE}/public/partner-terms`} external icon={FileText} label="Partner terms" hint="PDF" />}
        </Group>
      )}

      {import.meta.env.VITE_APP_MODE !== 'vendor' && (
        <Group title="App">
          <Row onClick={() => switchVendorMode('web')} icon={Monitor} label="Open the desktop panel" hint="Full panel with sidebar, for a computer" />
        </Group>
      )}

      <div className="px-4 pt-6"><Button variant="outline" block icon={LogOut} className="text-danger" onClick={() => setConfirmOut(true)}>Sign out</Button></div>
      <DeleteVendorAccount className="mx-4 mt-4" />
      <p className="pt-6 text-center text-xs text-muted">{brand.appName} Partner · v1.0.0</p>

      <Popup open={confirmOut} onClose={() => setConfirmOut(false)} label="Sign out">
        <div className="pt-2 text-center">
          <span className="pop-in mx-auto grid h-20 w-20 place-items-center rounded-full bg-danger/10 text-danger"><LogOut size={38} /></span>
          <h2 className="stagger mt-4 text-2xl font-extrabold" style={{ '--i': 0 }}>Sign out?</h2>
          <p className="stagger mt-1 text-[15px] text-muted" style={{ '--i': 1 }}>New booking alerts stop on this device until you sign in again.</p>
          <div className="stagger mt-5 grid grid-cols-2 gap-3" style={{ '--i': 2 }}>
            <Button variant="outline" block onClick={() => setConfirmOut(false)}>Stay signed in</Button>
            <Button block icon={LogOut} className="!bg-danger" onClick={signOut}>Sign out</Button>
          </div>
        </div>
      </Popup>
    </div>
  );
}
