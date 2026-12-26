import { useSettings } from '../../context/SettingsContext';
import { PartnerTermsLink } from '../../components/panel/PartnerTermsLink';
import { useState } from 'react';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router';
import { LayoutDashboard, Building2, CalendarDays, CalendarCheck, Wallet, BarChart3, User, Plus, Clock, LogIn, LogOut as LogOutIcon, Percent, Receipt, Bell, Upload, QrCode, CheckCircle2, AlertCircle, X } from 'lucide-react';
import { PanelLayout } from '../../components/layout/PanelLayout';
import { Logo } from '../../components/layout/Logo';
import { PropertyEditor } from '../../components/panel/PropertyEditor';
import { DocumentUploads } from '../../components/panel/DocumentUploads';
import { BUSINESS_TYPES } from '../../lib/businessTypes';
import { FormatInput, AddressFields } from '../../components/panel/VendorFields';
import { PushToggle } from '../../components/panel/PushToggle';
import { OnboardingCard, STAGE_LABEL, useApprovalWatch } from '../../components/panel/VendorOnboarding';
import { InventoryPage } from '../../components/panel/InventoryGrid';
import { DealsPage } from '../../components/panel/DealsPage';
import { BookingsPanel } from '../../components/panel/BookingsPanel';
import { ReportsView } from '../../components/panel/ReportsView';
import { PanelLoading } from '../../components/panel/PanelLoading';
import { DeleteVendorAccount } from '../../components/panel/DeleteVendorAccount';
import { Button, Input, Select, Textarea, Modal, PageHeader, StatCard, DataTable, StatusBadge, Badge, Alert, PageLoader, Img, Tabs, EmptyState } from '../../components/ui';
import { useApi } from '../../hooks/useApi';
import { api } from '../../lib/api';
import { compressForUpload } from '../../lib/compressImage';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { money, dateLabel, dateTime, titleCase, timeAgo } from '../../lib/format';
import { switchVendorMode } from '../../lib/mode';

// ───────────── Auth ─────────────
export function VendorAuth({ mode = 'login' }) {
  const { vendor, login } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const { feature } = useSettings();
  const closed = mode === 'register' && !feature('vendorRegistration');
  const [form, setForm] = useState({ name: '', businessName: '', email: '', phone: '', password: '' });
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const { data, message } = mode === 'login' ? await api.post('/auth/vendor/login', { email: form.email, password: form.password }) : await api.post('/auth/vendor/register', form);
      login('vendor', data.token, data.vendor);
      if (message) toast.success(message);
    } catch (er) { toast.error(er); } finally { setBusy(false); }
  };
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="hidden flex-col justify-between bg-secondary p-12 text-white lg:flex">
        <Logo light suffix="Partner" />
        <div><h1 className="text-4xl font-extrabold text-white">Grow your bookings with LexaTrip</h1><p className="mt-4 max-w-md text-white/70">List hotels, villas, resorts and homestays. Manage rooms, rates, inventory and bookings — with channel-manager sync.</p></div>
        <p className="text-sm text-white/50">Commission-based · Weekly payouts · Dedicated support</p>
      </div>
      <div className="grid place-items-center p-6">
        {closed ? (
          <div className="w-full max-w-md space-y-3 text-center">
            <h2 className="text-2xl font-extrabold">Registration is closed</h2>
            <p className="text-muted">We aren’t accepting new property partners right now. Please check back later.</p>
            <Button to="/vendor/login" block>Sign in</Button>
          </div>
        ) : <form onSubmit={submit} className="w-full max-w-md space-y-4">
          <Logo className="mb-4 lg:hidden" suffix="Partner" />
          <h2 className="text-2xl font-extrabold">{mode === 'login' ? 'Partner sign in' : 'List your property'}</h2>
          {mode === 'register' && <><Input label="Your name" required value={form.name} onChange={set('name')} /><Input label="Business / brand name" required value={form.businessName} onChange={set('businessName')} /><Input label="Mobile" required maxLength={10} value={form.phone} onChange={set('phone')} /></>}
          <Input label="Email" type="email" required value={form.email} onChange={set('email')} />
          <Input label="Password" type="password" required minLength={mode === 'register' ? 8 : 1} value={form.password} onChange={set('password')} hint={mode === 'register' ? 'At least 8 characters' : undefined} />
          <Button type="submit" block size="lg" loading={busy}>{mode === 'login' ? 'Sign in' : 'Create partner account'}</Button>
          {mode === 'register' && <PartnerTermsLink className="w-full justify-center" />}
          <p className="text-center text-xs text-muted"><Link to="/vendor/legal/terms-and-conditions" className="hover:text-ink">Terms</Link><span className="mx-2">•</span><Link to="/vendor/legal/privacy-policy" className="hover:text-ink">Privacy</Link></p>
          <p className="text-center text-sm text-muted">{mode === 'login' ? feature('vendorRegistration') && <>New partner? <Link to="/vendor/register" className="font-bold text-primary">Register</Link></> : <>Already registered? <Link to="/vendor/login" className="font-bold text-primary">Sign in</Link></>}</p>
        </form>}
      </div>
    </div>
  );
}

// ───────────── Shell ─────────────
export function VendorShell() {
  const { vendor, ready, logout } = useAuth();
  const navigate = useNavigate();
  useApprovalWatch();
  if (!ready.vendor) return <PageLoader />;
  if (!vendor) return <Navigate to="/vendor/login" replace />;
  const nav = [
    { items: [{ to: '/vendor', label: 'Dashboard', icon: LayoutDashboard, end: true }] },
    { section: 'Property', items: [{ to: '/vendor/properties', label: 'Properties & rooms', icon: Building2 }, { to: '/vendor/inventory', label: 'Inventory & rates', icon: CalendarDays }, { to: '/vendor/deals', label: 'Deals & offers', icon: Percent }] },
    { section: 'Business', items: [{ to: '/vendor/bookings', label: 'Bookings', icon: CalendarCheck }, { to: '/vendor/earnings', label: 'Earnings & payouts', icon: Wallet }, { to: '/vendor/reports', label: 'Reports', icon: BarChart3 }] },
    { section: 'Account', items: [{ to: '/vendor/profile', label: 'Business profile', icon: User }, { to: '/vendor/notifications', label: 'Notifications', icon: Bell }] },
  ];
  // everything except the account section stays locked until the admin approves
  const locked = vendor.status !== 'approved';
  const menu = locked ? nav.map((g) => (g.section === 'Account' ? g : { ...g, items: g.items.map((i) => ({ ...i, locked: true })) })) : nav;
  return <PanelLayout nav={menu} account={vendor} roleLabel="Partner" homeTo="/vendor" notificationsTo="/vendor/notifications" onAppView={() => switchVendorMode('app')} onLogout={() => { logout('vendor'); navigate('/vendor/login'); }} />;
}

// ───────────── Dashboard ─────────────
export function VendorDashboard() {
  const canList = useSettings().feature('propertyListing');
  const { data, loading } = useApi(() => api.get('/vendor/dashboard'), []);
  if (loading) return <PageLoader />;
  return (
    <div>
      <PageHeader title="Dashboard" subtitle="Today at a glance" actions={canList && <Button icon={Plus} to="/vendor/properties/new">Add property</Button>} />
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Arrivals today" value={data.today.arrivals} icon={LogIn} />
        <StatCard label="Departures today" value={data.today.departures} icon={LogOutIcon} tone="navy" />
        <StatCard label="Awaiting approval" value={data.today.pendingApproval} icon={Clock} tone="warning" />
        <StatCard label="Occupancy (next 30d)" value={`${data.occupancyNext30}%`} icon={Percent} tone="success" />
      </div>
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <StatCard label="Bookings this month" value={data.month.bookings} icon={CalendarCheck} />
        <StatCard label="Gross this month" value={money(data.month.gross)} icon={Receipt} tone="navy" />
        <StatCard label="Net earnings (after commission)" value={money(data.month.net)} icon={Wallet} tone="success" sub={`Commission ${money(data.month.commission)}`} />
      </div>
      <div className="card">
        <div className="flex items-center justify-between border-b border-line px-5 py-3"><p className="font-bold">Recent bookings</p><Link to="/vendor/bookings" className="text-sm font-bold text-primary">View all</Link></div>
        <DataTable rows={data.recent} columns={[{ key: 'bookingCode', label: 'Booking' }, { key: 'g', label: 'Guest', render: (b) => b.primaryGuest?.name }, { key: 's', label: 'Stay', render: (b) => `${b.snapshot?.propertyName} · ${dateLabel(b.checkIn)}` }, { key: 'a', label: 'Amount', render: (b) => money(b.pricing?.totalAmount) }, { key: 'status', label: 'Status', render: (b) => <StatusBadge status={b.status} /> }]} />
      </div>
    </div>
  );
}

// ───────────── Properties ─────────────
const CHANGE_HINT = { draft: 'Changes not sent for approval yet', pending: 'Changes under review', rejected: 'Changes rejected' };
const PROPERTY_HINT = { draft: 'Open it and submit for approval', pending: 'Admin is reviewing', rejected: 'Fix and submit again' };

export function VendorProperties() {
  const canList = useSettings().feature('propertyListing');
  const { data, loading } = useApi(() => api.get('/vendor/properties'), []);
  const navigate = useNavigate();
  return (
    <div>
      <PageHeader title="Properties" subtitle="Add properties, rooms, rate plans and policies" actions={canList && <Button icon={Plus} to="/vendor/properties/new">Add property</Button>} />
      {!canList && <Alert tone="warning" className="mb-4">Adding new properties is paused at the moment. You can still manage your existing ones.</Alert>}
      <DataTable
        loading={loading}
        rows={data}
        onRowClick={(p) => navigate(`/vendor/properties/${p._id}`)}
        empty={<EmptyState icon={Building2} title="No properties yet" action={canList && <Button to="/vendor/properties/new" icon={Plus}>Add your first property</Button>} />}
        columns={[
          { key: 'name', label: 'Property', render: (p) => <div className="flex items-center gap-3"><Img src={p.images?.[0]?.url} className="h-10 w-14 rounded-md" /><div><p className="font-semibold">{p.name}</p><p className="text-xs text-muted">{p.category?.name} · {p.address?.city?.name}</p></div></div> },
          { key: 'minPrice', label: 'From', render: (p) => money(p.minPrice) },
          { key: 'rating', label: 'Rating', render: (p) => (p.rating?.count ? `${p.rating.avg} (${p.rating.count})` : '—') },
          { key: 'status', label: 'Status', render: (p) => <div><StatusBadge status={p.status} />{PROPERTY_HINT[p.status] && <p className="mt-1 text-xs text-muted">{PROPERTY_HINT[p.status]}</p>}{p.changeStatus && <p className="mt-1 text-xs font-semibold text-warning">{CHANGE_HINT[p.changeStatus]}</p>}</div> },
          { key: 'u', label: 'Updated', render: (p) => timeAgo(p.updatedAt) },
          {
            key: 'inv',
            label: '',
            align: 'right',
            render: (p) => (
              <div className="flex justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
                <Button size="xs" variant="outline" icon={CalendarDays} to={`/vendor/inventory?property=${p._id}`}>Inventory</Button>
                <Button size="xs" variant="ghost" to={`/vendor/properties/${p._id}?tab=channel`}>Channel</Button>
              </div>
            ),
          },
        ]}
      />
    </div>
  );
}
export function VendorPropertyEdit() {
  const { id } = useParams();
  return <PropertyEditor apiBase="/vendor" id={id} listPath="/vendor/properties" />;
}
export const VendorInventory = () => <InventoryPage apiBase="/vendor" />;
export const VendorDeals = () => <DealsPage apiBase="/vendor" />;
export const VendorBookings = () => <div><PageHeader title="Bookings" subtitle="Upcoming, in-house, completed and cancelled reservations" /><BookingsPanel apiBase="/vendor" showRevenue /></div>;
export const VendorReports = () => <ReportsView endpoint="/vendor/reports" />;

function BankQrField({ qrUrl, onChange, disabled }) {
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const handleFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      const fd = new FormData();
      const [compressed] = await compressForUpload([file]);
      fd.append('images', compressed || file);
      const { data } = await api.upload('/vendor/uploads/images', fd);
      const url = data?.[0]?.url;
      if (!url) throw new Error('Image upload did not return a URL');
      onChange(url);
      toast.success('Payment QR uploaded');
    } catch (err) { toast.error(err); }
    finally { setBusy(false); e.target.value = ''; }
  };
  return (
    <div className="sm:col-span-2">
      <label className="mb-1.5 block text-xs font-semibold text-muted">Payment QR code (optional — UPI / PhonePe / GPay)</label>
      <div className="flex flex-wrap items-center gap-4 rounded-xl border border-dashed border-black/15 bg-cream/40 p-3">
        {qrUrl ? (
          <div className="relative h-20 w-20 shrink-0 overflow-hidden rounded-lg border bg-white p-1">
            <Img src={qrUrl} alt="Payment QR" className="h-full w-full object-contain" />
            {!disabled && (
              <button type="button" onClick={() => onChange('')} className="absolute right-1 top-1 rounded-full bg-navy/80 p-0.5 text-white hover:bg-danger" title="Remove QR">
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        ) : (
          <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-lg border bg-white text-muted">
            <QrCode className="h-8 w-8 opacity-40" />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <p className="text-xs text-muted">Upload your UPI QR image so admin can scan and transfer your payout quickly (optional).</p>
          {!disabled && (
            <label className="mt-2 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border bg-white px-3 py-1.5 text-xs font-semibold hover:bg-cream">
              <Upload className="h-3.5 w-3.5" /> {busy ? 'Uploading…' : qrUrl ? 'Replace QR' : 'Upload QR image'}
              <input type="file" accept="image/*" className="hidden" disabled={busy} onChange={handleFile} />
            </label>
          )}
        </div>
      </div>
    </div>
  );
}

// ───────────── Earnings ─────────────
export function VendorEarnings() {
  const { data, loading, reload } = useApi(() => api.get('/vendor/earnings'), [], { live: 'payouts' });
  const toast = useToast();
  const [reqOpen, setReqOpen] = useState(false);
  const [qrPreview, setQrPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [bankForm, setBankForm] = useState(null);
  const [note, setNote] = useState('');

  if (loading) return <PanelLoading kind="stats" />;

  const s = data.settlement || { online: {}, cash: {}, netAmount: 0, totalVendorShare: 0, totalGross: 0, bookingCount: 0 };
  const online = s.online || {};
  const cash = s.cash || {};
  const activePending = (data.payouts || []).find((p) => ['pending', 'processing'].includes(p.status));
  const latestRejected = data.payouts?.[0]?.status === 'rejected' ? data.payouts[0] : null;
  const canRequest = s.netAmount > 0 && !activePending;

  const openRequestModal = () => {
    setBankForm({
      accountHolder: data.bank?.accountHolder || '',
      accountNumber: data.bank?.accountNumber || '',
      ifsc: data.bank?.ifsc || '',
      bankName: data.bank?.bankName || '',
      upiId: data.bank?.upiId || '',
      qrUrl: data.bank?.qrUrl || '',
    });
    setNote('');
    setReqOpen(true);
  };

  const submitRequest = async () => {
    setBusy(true);
    try {
      const res = await api.post('/vendor/payouts/request', { bankDetails: bankForm, note });
      toast.success(res.message || 'Payout request submitted');
      setReqOpen(false);
      reload();
    } catch (e) { toast.error(e); }
    finally { setBusy(false); }
  };

  return (
    <div>
      <PageHeader
        title="Earnings & payouts"
        subtitle="Track your online receivables, cash booking admin deductions, and request bank/UPI payouts"
        actions={
          <Button icon={Wallet} onClick={openRequestModal} disabled={!canRequest}>
            {activePending ? 'Request in progress' : 'Request payout'}
          </Button>
        }
      />

      {latestRejected && (
        <Alert tone="danger" className="mb-5" title="Latest payout request was rejected">
          {latestRejected.rejectionReason || 'Please verify your bank / UPI details and submit a new payout request.'} Bookings from that request have been released back to your settlement balance.
        </Alert>
      )}

      {activePending && (
        <Alert tone="info" className="mb-5" title={`Payout request ${titleCase(activePending.status)}`}>
          You have an active payout request of <b>{money(activePending.netAmount)}</b> covering {activePending.bookings?.length || 0} completed stays. Admin updates will appear here automatically.
        </Alert>
      )}

      {/* Parent-Child Settlement Card: Parent = Total / Net Settlement, Children = Online vs Cash Breakdown */}
      <div className="card card-pad mb-6 border-2 border-navy/10">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-black/10 pb-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">Net unsettled settlement balance</p>
            <div className="mt-1 flex flex-wrap items-baseline gap-3">
              <span className={`font-display text-3xl font-extrabold ${s.netAmount < 0 ? 'text-danger' : 'text-navy'}`}>
                {s.netAmount < 0 ? `You owe admin ${money(-s.netAmount)}` : money(s.netAmount)}
              </span>
              <Badge tone={s.netAmount > 0 ? 'success' : s.netAmount < 0 ? 'warning' : 'neutral'}>
                {s.bookingCount || 0} settled completed stays
              </Badge>
            </div>
            <p className="mt-1 text-xs text-muted">
              Total booking value <b>{money(s.totalGross)}</b> · Your total share <b>{money(s.totalVendorShare)}</b> (Online {money(online.vendorShare)} + Cash {money(cash.vendorShare)})
            </p>
          </div>
          <div className="flex flex-col items-end gap-1.5">
            <Button size="sm" icon={Wallet} onClick={openRequestModal} disabled={!canRequest}>
              {s.netAmount > 0 ? `Request ${money(s.netAmount)} payout` : 'Nothing to payout'}
            </Button>
            {s.netAmount < 0 && <p className="text-[11px] text-muted">Cash admin share exceeds online share; future online bookings will offset this.</p>}
          </div>
        </div>

        {/* Child Cards: Online Bookings vs Cash Bookings */}
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-bold text-navy">Online Bookings (Admin pays you)</p>
              <Badge tone="success">{online.count || 0} stays</Badge>
            </div>
            <p className="mt-1 text-xs text-muted">Customer paid online via platform checkout</p>
            <div className="mt-3 space-y-1.5 text-sm">
              <div className="flex justify-between"><span className="text-muted">Gross booking amount</span><span className="font-semibold">{money(online.gross)}</span></div>
              <div className="flex justify-between"><span className="text-muted">Admin commission + taxes/fees</span><span className="font-semibold text-warning">- {money(online.adminShare)}</span></div>
              <div className="flex justify-between border-t border-emerald-200/80 pt-1.5 text-base font-extrabold text-emerald-700">
                <span>Your receivable share</span>
                <span>+ {money(online.vendorShare)}</span>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-bold text-navy">Cash Bookings (Collected at property)</p>
              <Badge tone="warning">{cash.count || 0} stays</Badge>
            </div>
            <p className="mt-1 text-xs text-muted">Cash paid to you by guests · Admin share auto-deducted from payout</p>
            <div className="mt-3 space-y-1.5 text-sm">
              <div className="flex justify-between"><span className="text-muted">Cash collected by you</span><span className="font-semibold">{money(cash.gross)}</span></div>
              <div className="flex justify-between"><span className="text-muted">Your share (already in your hand)</span><span className="font-semibold text-emerald-700">{money(cash.vendorShare)}</span></div>
              <div className="flex justify-between border-t border-amber-200/80 pt-1.5 text-base font-extrabold text-danger">
                <span>Admin share (cut from payout)</span>
                <span>- {money(cash.adminShare)}</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="All-time gross" value={money(data.totals.gross)} icon={Receipt} sub={`Online ${money(data.totals.online?.gross)} · Cash ${money(data.totals.cash?.gross)}`} />
        <StatCard label="Your total share" value={money(data.totals.net)} icon={Wallet} tone="success" sub={`After ${money(data.totals.commission)} comm & ${money(data.totals.taxAndFees)} tax/fees`} />
        <StatCard label="Upcoming check-ins" value={money(data.upcomingPreCheckIn?.amount)} icon={Clock} tone="navy" sub={`${data.upcomingPreCheckIn?.count || 0} confirmed stays before check-in`} />
        <StatCard label="Unpaid cash stays" value={money(data.unpaidCash?.gross)} icon={Percent} tone="warning" sub={`${data.unpaidCash?.count || 0} bookings awaiting cash at check-in`} />
      </div>

      <DataTable
        rows={data.payouts}
        empty={<EmptyState icon={Wallet} title="No payout requests yet" text="Once completed stays accumulate an unsettled balance, click Request payout above." />}
        columns={[
          { key: 'p', label: 'Period & Type', render: (p) => <div><p className="font-semibold">{dateLabel(p.periodStart)} – {dateLabel(p.periodEnd)}</p><div className="mt-0.5 flex items-center gap-1.5">{p.requestedByVendor && <Badge tone="primary">Requested</Badge>}<span className="text-xs text-muted">{p.bookings?.length || 0} bookings</span></div></div> },
          { key: 'on', label: 'Online share', render: (p) => <span className="font-semibold text-emerald-700">+ {money(p.onlineVendorShare || 0)}</span> },
          { key: 'ca', label: 'Cash admin cut', render: (p) => <span className="font-semibold text-danger">- {money(p.cashAdminDeduction || 0)}</span> },
          { key: 'n', label: 'Net payout', render: (p) => <b>{p.netAmount < 0 ? `You owe ${money(-p.netAmount)}` : money(p.netAmount)}</b> },
          {
            key: 'bank', label: 'Bank / QR', render: (p) => (
              <div className="text-xs">
                <p className="font-medium">{p.bankDetails?.bankName || data.bank?.bankName || '—'} {p.bankDetails?.accountNumber ? `••${p.bankDetails.accountNumber.slice(-4)}` : ''}</p>
                {p.bankDetails?.upiId && <p className="text-muted">UPI: {p.bankDetails.upiId}</p>}
                {p.bankDetails?.qrUrl && (
                  <button type="button" onClick={() => setQrPreview(p.bankDetails.qrUrl)} className="mt-0.5 inline-flex items-center gap-1 font-semibold text-primary hover:underline">
                    <QrCode className="h-3 w-3" /> View QR
                  </button>
                )}
              </div>
            ),
          },
          {
            key: 'status', label: 'Status', render: (p) => (
              <div>
                <StatusBadge status={p.status} />
                {p.status === 'rejected' && p.rejectionReason && <p className="mt-1 max-w-[220px] text-xs font-medium text-danger">Reason: {p.rejectionReason}</p>}
                {p.status === 'paid' && p.paidAt && <p className="mt-1 text-[11px] text-muted">Paid {dateLabel(p.paidAt)}</p>}
              </div>
            ),
          },
          { key: 'r', label: 'UTR / Note', render: (p) => <div className="text-xs"><p className="font-mono">{p.reference || '—'}</p>{p.note && <p className="text-muted">{p.note}</p>}</div> },
        ]}
      />

      {/* Request Payout Modal */}
      <Modal
        open={reqOpen}
        onClose={() => setReqOpen(false)}
        title="Request payout from Admin"
        size="md"
        footer={
          <>
            <Button variant="ghost" onClick={() => setReqOpen(false)}>Cancel</Button>
            <Button onClick={submitRequest} loading={busy} icon={CheckCircle2}>Submit payout request ({money(s.netAmount)})</Button>
          </>
        }
      >
        {bankForm && (
          <div className="grid gap-4">
            <div className="rounded-xl border bg-cream/50 p-3.5 text-sm">
              <div className="flex justify-between"><span className="text-muted">Online bookings share ({online.count || 0})</span><span className="font-semibold text-emerald-700">+ {money(online.vendorShare)}</span></div>
              <div className="mt-1 flex justify-between"><span className="text-muted">Less cash bookings admin share ({cash.count || 0})</span><span className="font-semibold text-danger">- {money(cash.adminShare)}</span></div>
              <div className="mt-2 flex justify-between border-t border-black/10 pt-2 text-base font-extrabold text-navy">
                <span>Net payout to receive</span>
                <span>{money(s.netAmount)}</span>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Input label="Account holder" value={bankForm.accountHolder} onChange={(e) => setBankForm({ ...bankForm, accountHolder: e.target.value })} />
              <FormatInput type="accountNumber" label="Account number" value={bankForm.accountNumber} onChange={(accountNumber) => setBankForm({ ...bankForm, accountNumber })} />
              <FormatInput type="ifsc" label="IFSC code" value={bankForm.ifsc} onChange={(ifsc) => setBankForm({ ...bankForm, ifsc })} />
              <Input label="Bank name" value={bankForm.bankName} onChange={(e) => setBankForm({ ...bankForm, bankName: e.target.value })} />
              <div className="sm:col-span-2">
                <FormatInput type="upiId" label="UPI ID (optional)" value={bankForm.upiId} onChange={(upiId) => setBankForm({ ...bankForm, upiId })} />
              </div>
              <BankQrField qrUrl={bankForm.qrUrl} onChange={(qrUrl) => setBankForm({ ...bankForm, qrUrl })} />
              <div className="sm:col-span-2">
                <Textarea label="Note for admin (optional)" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g., Please prefer UPI / NEFT transfer" />
              </div>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={Boolean(qrPreview)} onClose={() => setQrPreview(null)} title="Submitted Payment QR" size="sm">
        {qrPreview && <div className="flex justify-center p-2"><Img src={qrPreview} alt="Payment QR" className="max-h-80 rounded-xl border object-contain" /></div>}
      </Modal>
    </div>
  );
}

// ───────────── Profile (business, bank, documents) ─────────────
export function VendorProfile() {
  const { vendor, refresh } = useAuth();
  const toast = useToast();
  const [sp] = useSearchParams();
  const [tab, setTab] = useState(['business', 'bank', 'docs', 'security'].includes(sp.get('tab')) ? sp.get('tab') : 'business'); // ?tab=security from the partner app
  const [biz, setBiz] = useState({ name: vendor.name, phone: vendor.phone, businessName: vendor.businessName || '', businessType: vendor.businessType || '', gstin: vendor.gstin || '', pan: vendor.pan || '', address: vendor.address || {} });
  const [bank, setBank] = useState(vendor.bank || {});
  const [pw, setPw] = useState({ currentPassword: '', newPassword: '' });
  // verified details are read-only; only a rejected document can be sent again (the server enforces both)
  const locked = ['approved', 'suspended'].includes(vendor.status); // documents
  const frozen = vendor.status === 'suspended'; // business and bank details: an approved vendor can change them
  const approved = vendor.status === 'approved';
  const [bankPw, setBankPw] = useState('');
  const saveBiz = async () => { try { await api.put('/vendor/profile', biz); toast.success('Saved'); refresh('vendor'); } catch (e) { toast.error(e); } };
  const saveBank = async () => { try { await api.put('/vendor/bank', { ...bank, currentPassword: approved ? bankPw : undefined }); toast.success('Bank details saved'); setBankPw(''); refresh('vendor'); } catch (e) { toast.error(e); } };
  const changePw = async () => { try { await api.post('/auth/vendor/change-password', pw); toast.success('Password updated'); setPw({ currentPassword: '', newPassword: '' }); } catch (e) { toast.error(e); } };
  return (
    <div>
      <PageHeader title="Business profile" subtitle={<>Account status: <Badge tone={vendor.status === 'approved' ? 'success' : vendor.status === 'pending' ? 'warning' : 'danger'}>{STAGE_LABEL[vendor.onboarding.stage]}</Badge></>} />
      {vendor.status !== 'approved' && <div className="mb-6 max-w-3xl"><OnboardingCard onSection={setTab} /></div>}
      {frozen && tab !== 'security' && (
        <Alert tone="warning" className="mb-4 max-w-3xl" title="Account suspended">
          Details cannot be changed while the account is suspended. Contact LexaTrip support.
        </Alert>
      )}
      {approved && (tab === 'business' || tab === 'bank') && (
        <Alert tone="info" className="mb-4 max-w-3xl" title="You can edit this">
          Changes save straight away and LexaTrip is told what you changed. {tab === 'bank' ? 'Payouts go to the account saved here, so enter your password to change it.' : ''}
        </Alert>
      )}
      {approved && tab === 'docs' && (
        <Alert tone="success" className="mb-4 max-w-3xl" title="Documents are locked">
          Your documents are verified, so they cannot be replaced. Contact LexaTrip support if one has to change.
        </Alert>
      )}
      <Tabs className="mb-6" value={tab} onChange={setTab} tabs={[{ value: 'business', label: 'Business details' }, { value: 'bank', label: 'Bank & payouts' }, { value: 'docs', label: `Documents (${vendor.documents?.length || 0})` }, { value: 'security', label: 'Security' }]} />
      {tab === 'business' && (
        <fieldset disabled={frozen} className="card card-pad grid max-w-3xl gap-4 sm:grid-cols-2">
          <Input label="Contact name *" value={biz.name} onChange={(e) => setBiz({ ...biz, name: e.target.value })} />
          <FormatInput type="phone" label="Mobile *" value={biz.phone} onChange={(phone) => setBiz({ ...biz, phone })} />
          <Input label="Business name *" value={biz.businessName} onChange={(e) => setBiz({ ...biz, businessName: e.target.value })} />
          <Select label="Business type *" placeholder="Who owns the business?" value={biz.businessType} onChange={(e) => setBiz({ ...biz, businessType: e.target.value })} options={Object.entries(BUSINESS_TYPES).map(([value, label]) => ({ value, label }))} />
          <FormatInput type="gstin" label="GSTIN (optional)" value={biz.gstin} onChange={(gstin) => setBiz({ ...biz, gstin })} />
          <FormatInput type="pan" label="PAN *" value={biz.pan} onChange={(pan) => setBiz({ ...biz, pan })} />
          <AddressFields value={biz.address} onChange={(address) => setBiz((b) => ({ ...b, address }))} />
          {!frozen && <div className="sm:col-span-2"><Button onClick={saveBiz}>Save</Button></div>}
        </fieldset>
      )}
      {tab === 'bank' && (
        <fieldset disabled={frozen} className="card card-pad grid max-w-3xl gap-4 sm:grid-cols-2">
          <Input label="Account holder *" value={bank.accountHolder || ''} onChange={(e) => setBank({ ...bank, accountHolder: e.target.value })} />
          <FormatInput type="accountNumber" label="Account number *" value={bank.accountNumber} onChange={(accountNumber) => setBank({ ...bank, accountNumber })} />
          <FormatInput type="ifsc" label="IFSC *" value={bank.ifsc} onChange={(ifsc) => setBank({ ...bank, ifsc })} />
          <Input label="Bank name *" value={bank.bankName || ''} onChange={(e) => setBank({ ...bank, bankName: e.target.value })} />
          <FormatInput type="upiId" label="UPI ID (optional)" value={bank.upiId} onChange={(upiId) => setBank({ ...bank, upiId })} />
          <BankQrField qrUrl={bank.qrUrl || ''} onChange={(qrUrl) => setBank({ ...bank, qrUrl })} disabled={frozen} />
          {approved && <div className="sm:col-span-2"><Input label="Current password *" type="password" autoComplete="current-password" value={bankPw} onChange={(e) => setBankPw(e.target.value)} hint="Needed to change bank details" /></div>}
          {!frozen && <div className="sm:col-span-2"><Button onClick={saveBank}>Save bank details</Button></div>}
        </fieldset>
      )}
      {tab === 'docs' && <DocumentUploads documents={vendor.documents} locked={locked} onUploaded={() => refresh('vendor')} />}
      {tab === 'security' && (
        <div className="card card-pad grid max-w-md gap-4">
          <Input label="Current password" type="password" value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} />
          <Input label="New password" type="password" value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} hint="At least 8 characters" />
          <Button onClick={changePw}>Update password</Button>
        </div>
      )}
      {tab === 'security' && <DeleteVendorAccount className="mt-6 max-w-md" />}
    </div>
  );
}

export function PanelNotifications({ endpoint }) {
  const { data, reload } = useApi(() => api.get(endpoint), [endpoint]);
  return (
    <div>
      <PageHeader title="Notifications" actions={<Button variant="outline" size="sm" onClick={async () => { await api.post(`${endpoint}/read`); reload(); }}>Mark all read</Button>} />
      <PushToggle role={endpoint.startsWith('/admin') ? 'admin' : 'vendor'} onMessage={reload} />
      <div className="card divide-y divide-line">
        {!data?.length && <EmptyState icon={Bell} title="No notifications" />}
        {data?.map((n) => <div key={n._id} className="flex items-start gap-3 p-4">{!n.read && <span className="mt-2 h-2 w-2 rounded-full bg-primary" />}<div className="flex-1"><p className="text-sm font-bold">{n.title}</p><p className="text-sm text-muted">{n.body}</p></div><span className="text-xs text-muted">{dateTime(n.createdAt)}</span></div>)}
      </div>
    </div>
  );
}

