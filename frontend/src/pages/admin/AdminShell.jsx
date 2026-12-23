import { Navigate, useLocation, useNavigate } from 'react-router';
import {
  LayoutDashboard, Users, Store, Building2, CalendarDays, CalendarCheck, Receipt, RotateCcw, Wallet, Percent, BarChart3, Layers, MapPin, Tag, Image, FileText,
  HelpCircle, Star, LifeBuoy, Palette, ToggleLeft, Plug, UserCog, ScrollText, Globe, FolderOpen, FileSpreadsheet, Network, ArrowLeftRight, Images, Bot, Settings, Smartphone, LogIn, Globe2,
  TrendingUp, MessagesSquare, HardDriveUpload, ThumbsUp, Sparkles, BedDouble, ClipboardList, TicketPercent, HandCoins, LayoutTemplate, Monitor, Info, Lock, ReceiptText, CircleX, Mail, ListChecks, Megaphone, Briefcase, Cable, Database, BrainCircuit , Landmark, ClipboardCheck, Send, CreditCard } from 'lucide-react';
import { PanelLayout } from '../../components/layout/PanelLayout';
import { PanelLogin } from '../../components/panel/PanelLogin';
import { PageLoader } from '../../components/ui';
import { useApi } from '../../hooks/useApi';
import { api } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';

export function AdminLogin() {
  const { login } = useAuth();
  const toast = useToast();
  // Throws on failure so the form can shake; the toast shows the server's message.
  const submit = async (form) => {
    try {
      const { data } = await api.post('/auth/admin/login', form);
      login('admin', data.token, data.admin);
    } catch (er) { toast.error(er); throw er; }
  };
  return <PanelLogin onSubmit={submit} />;
}

/** Navigation is filtered by the admin's effective permissions (sub-admins never see revenue items). */
export function AdminShell() {
  const { admin, ready, logout, can, isMaster } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  // waiting vendor requests per kind, shown on the menu item they belong to
  const { data: requests, meta } = useApi(() => api.get('/admin/requests', { status: 'pending', limit: 1 }), [pathname], { enabled: Boolean(admin) && can('catalog'), live: 'content' });
  const waiting = (requests && meta?.pendingByKind) || {};
  if (!ready.admin) return <PageLoader />;
  if (!admin) return <Navigate to="/admin/login" replace />;
  // grouped by what the admin is doing; each item keeps its own permission
  const groups = [
    { items: [{ to: '/admin', label: 'Dashboard', icon: LayoutDashboard, end: true, perm: 'dashboard' }] },
    { section: 'Bookings & customers', items: [
      { to: '/admin/bookings', label: 'Bookings', icon: CalendarCheck, perm: 'bookings' },
      { to: '/admin/users', label: 'Customers', icon: Users, perm: 'users' },
      { to: '/admin/reviews', label: 'Reviews', icon: Star, perm: 'reviews' },
      { to: '/admin/support', label: 'Support', icon: LifeBuoy, perm: 'support' },
      { to: '/admin/ai-conversations', label: 'AI conversations', icon: Bot, perm: 'support' },
    ] },
    { section: 'Partners & properties', items: [
      { to: '/admin/vendors', label: 'Vendors', icon: Store, perm: 'vendors' },
      { to: '/admin/properties', label: 'Properties', icon: Building2, perm: 'properties' },
      { to: '/admin/inventory', label: 'Inventory', icon: CalendarDays, perm: 'inventory' },
    ] },
    { section: 'Property setup', items: [
      { to: '/admin/catalog/destinations', label: 'Destinations', icon: MapPin, perm: 'catalog' },
      { to: '/admin/catalog/categories', label: 'Categories', icon: Layers, perm: 'catalog' },
      { to: '/admin/catalog/amenities', label: 'Amenities', icon: Sparkles, perm: 'catalog', badge: waiting.amenity },
      { to: '/admin/catalog/room-features', label: 'Room features', icon: BedDouble, perm: 'catalog', badge: waiting.room_feature },
      { to: '/admin/catalog/house-rules', label: 'House rules', icon: ClipboardList, perm: 'catalog', badge: waiting.house_rule },
      { to: '/admin/catalog/search-tags', label: 'Search tags', icon: Tag, perm: 'catalog', badge: waiting.tag },
    ] },
    { section: 'Offers & promotions', items: [
      { to: '/admin/deals', label: 'Vendor deals', icon: Percent, perm: 'inventory' },
      { to: '/admin/coupons', label: 'Coupons', icon: TicketPercent, perm: 'coupons' },
      { to: '/admin/banners', label: 'Banners', icon: Image, perm: 'content' },
    ] },
    { section: 'App & website', items: [
      { to: '/admin/settings/home', label: 'Home page content', icon: LayoutTemplate, perm: 'appearance' },
      { to: '/admin/settings/website', label: 'Website content', icon: Monitor, perm: 'appearance' },
      { to: '/admin/catalog/popular', label: 'Popular destinations', icon: TrendingUp, perm: 'catalog' },
      { to: '/admin/catalog/handpicked', label: 'Handpicked stays', icon: ThumbsUp, perm: 'properties' },
      { to: '/admin/settings/appearance', label: 'Theme & branding', icon: Palette, perm: 'appearance' },
      { to: '/admin/settings/login-page', label: 'Login page', icon: LogIn, perm: 'appearance' },
      { to: '/admin/settings/mobile-app', label: 'Mobile app', icon: Smartphone, perm: 'appearance' },
    ] },
    { section: 'Pages & policies', items: [
      { to: '/admin/pages/about', label: 'About Us', icon: Info, perm: 'content' },
      { to: '/admin/pages/terms', label: 'Terms & Conditions', icon: FileText, perm: 'content' },
      { to: '/admin/pages/privacy', label: 'Privacy Policy', icon: Lock, perm: 'content' },
      { to: '/admin/pages/refund', label: 'Refund Policy', icon: ReceiptText, perm: 'content' },
      { to: '/admin/pages/cancellation', label: 'Cancellation Policy', icon: CircleX, perm: 'content' },
      { to: '/admin/pages/contact', label: 'Contact Us', icon: Mail, perm: 'content' },
      { to: '/admin/pages/support', label: 'Support Page', icon: LifeBuoy, perm: 'content' },
      { to: '/admin/faqs', label: 'FAQs', icon: HelpCircle, perm: 'content' },
    ] },
    { section: 'SEO CMS', items: [
      { to: '/admin/seo', label: 'SEO overview', icon: Globe, perm: 'seo', end: true },
      { to: '/admin/seo/explorer', label: 'Content explorer', icon: FolderOpen, perm: 'seo' },
      { to: '/admin/seo/attractions', label: 'Tourist attractions', icon: Landmark, perm: 'seo' },
      { to: '/admin/seo/telegram', label: 'Telegram publishing', icon: Send, perm: 'seo' },
      { to: '/admin/seo/reports', label: 'Reports & checks', icon: ClipboardCheck, perm: 'seo' },
      { to: '/admin/seo/media', label: 'Media library', icon: Images, perm: 'media' },
      { to: '/admin/seo/import', label: 'Bulk import', icon: FileSpreadsheet, perm: 'seo' },
      { to: '/admin/seo/sitemap', label: 'Sitemap & Search Console', icon: Network, perm: 'seo' },
      { to: '/admin/seo/redirects', label: 'Redirects', icon: ArrowLeftRight, perm: 'seo' },
    ] },
    { section: 'Finance', items: [
      { to: '/admin/finance/transactions', label: 'Transactions', icon: Receipt, perm: 'finance' },
      { to: '/admin/finance/refunds', label: 'Refunds', icon: RotateCcw, perm: 'finance' },
      { to: '/admin/finance/payouts', label: 'Vendor payouts', icon: Wallet, perm: 'payouts' },
      { to: '/admin/finance/commission', label: 'Commission rules', icon: HandCoins, perm: 'commission' },
      { to: '/admin/settings/business', label: 'Tax & commission', icon: Settings, perm: 'finance' },
      { to: '/admin/settings/api-markup', label: 'API & markup', icon: Cable, master: true },
      { to: '/admin/reports', label: 'Reports', icon: BarChart3, perm: 'revenue_reports' },
    ] },
    { section: 'Team & system', items: [
      { to: '/admin/settings/company', label: 'Business setup', icon: Briefcase, master: true },
      { to: '/admin/settings/toggles', label: 'Toggle management', icon: ToggleLeft, master: true },
      { to: '/admin/broadcast', label: 'Broadcast notification', icon: Megaphone, master: true },
      { to: '/admin/subadmins', label: 'Sub-admins', icon: UserCog, master: true },
      { to: '/admin/audit', label: 'Audit log', icon: ScrollText, master: true },
      { to: '/admin/settings/region', label: 'Region & time', icon: Globe2, master: true },
      { to: '/admin/settings/cancellation-charges', label: 'Cancellation charges', icon: CircleX, master: true },
    ] },
    { section: 'Developer', items: [
      { to: '/admin/settings/env', label: 'Env management', icon: Database, master: true },
      { to: '/admin/settings/payment-gateways', label: 'Payment gateways', icon: CreditCard, master: true },
      { to: '/admin/settings/supplier-wallet', label: 'Supplier wallet', icon: Wallet, master: true },
      { to: '/admin/settings/ai', label: 'AI model', icon: BrainCircuit, master: true },
      { to: '/admin/settings/integrations', label: 'Integrations', icon: Plug, perm: 'integrations' },
      { to: '/admin/settings/image-storage', label: 'Image setting', icon: HardDriveUpload, master: true },
      { to: '/admin/settings/messaging', label: 'WhatsApp & email', icon: MessagesSquare, master: true },
      { to: '/admin/finance/reconciliation', label: 'Payment reconciliation', icon: ListChecks, master: true },
    ] },
  ];
  const nav = groups.map((g) => ({ ...g, items: g.items.filter((i) => (i.master ? isMaster : can(i.perm))) })).filter((g) => g.items.length);
  return <PanelLayout nav={nav} account={admin} roleLabel={isMaster ? 'Admin' : 'Sub-admin'} homeTo="/admin" notificationsTo="/admin/notifications" passwordTo="/admin/account" onLogout={() => { logout('admin'); navigate('/admin/login'); }} />;
}

/** Route-level permission guard */
export function RequirePerm({ perm, master, children }) {
  const { can, isMaster } = useAuth();
  if ((master && !isMaster) || (perm && !can(perm))) {
    return <div className="card card-pad text-center"><h2 className="text-lg font-bold">Access restricted</h2><p className="mt-1 text-sm text-muted">{master || ['finance', 'payouts', 'commission', 'revenue_reports'].includes(perm) ? 'This area is limited to the master admin.' : 'You don’t have permission to view this page.'}</p></div>;
  }
  return children;
}
