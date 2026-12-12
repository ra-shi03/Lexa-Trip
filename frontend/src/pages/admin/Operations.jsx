import { useRef, useState } from 'react';
import { useParams } from 'react-router';
import { Check, X, Send, Download, Plus, Receipt, Percent, RotateCcw, Wallet, QrCode } from 'lucide-react';
import { PropertyEditor } from '../../components/panel/PropertyEditor';
import { InventoryPage } from '../../components/panel/InventoryGrid';
import { DealsPage } from '../../components/panel/DealsPage';
import { BookingsPanel } from '../../components/panel/BookingsPanel';
import { ReportsView } from '../../components/panel/ReportsView';
import { BarsChart, TrendChart } from '../../components/panel/Charts';
import { DataTable, PageHeader, StatusBadge, Tabs, Button, Drawer, Select, Badge, Modal, Input, Textarea, ConfirmDialog, StatCard, Img } from '../../components/ui';
import { useApi } from '../../hooks/useApi';
import { api } from '../../lib/api';
import { useSocket } from '../../lib/socket';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { dateLabel, dateTime, money, titleCase, timeAgo, isoDate, addDays, cx } from '../../lib/format';

export const AdminBookings = () => {
  const { isMaster } = useAuth();
  return <div><PageHeader title="Bookings" subtitle="Hotel, bus and flight bookings across the platform" /><BookingsPanel apiBase="/admin" admin showRevenue={isMaster} /></div>;
};
export const AdminInventory = () => <InventoryPage apiBase="/admin" />;
export const AdminDeals = () => <DealsPage apiBase="/admin" />;
export function AdminPropertyEdit() {
  const { id } = useParams();
  return <PropertyEditor apiBase="/admin" id={id} listPath="/admin/properties" admin />;
}

export function ReviewsPage() {
  const [rating, setRating] = useState('');
  const [page, setPage] = useState(1);
  const { data, meta, loading } = useApi(() => api.get('/admin/reviews', { rating: rating || undefined, page }), [rating, page], { live: 'content' });
  return (
    <div>
      <PageHeader title="Reviews" subtitle="Guest reviews and ratings published naturally after completed stays" />
      <Tabs pill className="mb-4 w-fit" value={rating} onChange={(v) => { setRating(v); setPage(1); }} tabs={[
        { value: '', label: 'All' },
        { value: '5', label: '5★' },
        { value: '4', label: '4★' },
        { value: '3', label: '3★' },
        { value: '2', label: '2★' },
        { value: '1', label: '1★' },
      ]} />
      <DataTable rows={data} meta={meta} onPage={setPage} loading={loading} columns={[
        { key: 'p', label: 'Property', render: (r) => r.property?.name },
        { key: 'u', label: 'Guest', render: (r) => r.user?.name },
        { key: 'rating', label: 'Rating', render: (r) => <Badge tone="navy">{r.rating}/5</Badge> },
        { key: 'comment', label: 'Review', render: (r) => <div className="max-w-md"><p className="font-semibold">{r.title}</p><p className="text-xs text-muted line-clamp-2">{r.comment}</p></div> },
        { key: 'date', label: 'Submitted', render: (r) => <span className="text-xs text-muted">{dateTime(r.createdAt)}</span> },
      ]} />
    </div>
  );
}

export function SupportPage() {
  const [status, setStatus] = useState('open');
  const { data, loading, reload, setData } = useApi(() => api.get('/admin/support', { status: status || undefined }), [status]);
  const [open, setOpen] = useState(null);
  const [msg, setMsg] = useState('');
  const toast = useToast();
  // live: new requests and guest replies appear without a refresh
  const openRef = useRef(open);
  openRef.current = open;
  useSocket('admin', {
    'support:ticket': (t) => {
      if (openRef.current?._id === t._id) setOpen(t);
      else if (t.messages.at(-1)?.from === 'user') toast.info(`${t.user?.name || t.contact?.name || 'A guest'}: ${t.subject}`);
      setData((rows) => {
        const rest = (rows || []).filter((r) => r._id !== t._id);
        return !status || t.status === status ? [t, ...rest] : rest;
      });
    },
    connect: () => api.get('/admin/support', { status: status || undefined }).then(({ data: rows }) => setData(rows)).catch(() => {}), // catch up after a reconnect
  });
  const reply = async (newStatus) => { const { data: t } = await api.post(`/admin/support/${open._id}`, { message: msg || undefined, status: newStatus }); setOpen({ ...open, ...t }); setMsg(''); reload(); };
  return (
    <div>
      <PageHeader title="Support tickets" subtitle="Booking-related help requests from guests" />
      <Tabs pill className="mb-4 w-fit" value={status} onChange={setStatus} tabs={[{ value: 'open', label: 'Open' }, { value: 'in_progress', label: 'In progress' }, { value: 'resolved', label: 'Resolved' }, { value: '', label: 'All' }]} />
      <DataTable rows={data} loading={loading} onRowClick={setOpen} columns={[{ key: 'subject', label: 'Subject', render: (t) => <p className="font-semibold">{t.subject}</p> }, { key: 'u', label: 'Guest', render: (t) => (t.user ? `${t.user.name || ''} · ${t.user.phone || ''}` : `${t.contact?.name || ''} · ${t.contact?.phone || ''} (not signed in)`) }, { key: 'b', label: 'Booking', render: (t) => t.booking?.bookingCode || '—' }, { key: 'updatedAt', label: 'Updated', render: (t) => timeAgo(t.updatedAt) }, { key: 'status', label: 'Status', render: (t) => <StatusBadge status={t.status} /> }]} />
      <Drawer open={Boolean(open)} onClose={() => setOpen(null)} title={open?.subject} footer={open && (
        <div className="space-y-2">
          <div className="flex gap-2"><input className="input" placeholder={open.user ? 'Reply to guest' : 'Add a note (the guest does not see it)'} value={msg} onChange={(e) => setMsg(e.target.value)} /><Button icon={Send} disabled={!msg} onClick={() => reply('in_progress')} /></div>
          <div className="flex gap-2"><Button size="sm" variant="outline" onClick={() => reply('resolved')}>Mark resolved</Button><Button size="sm" variant="ghost" onClick={() => reply('closed')}>Close</Button></div>
        </div>
      )}>
        {open?.contact?.phone && !open.user && (
          <div className="card card-pad mb-3 space-y-1 text-sm">
            <p className="font-semibold">{open.contact.name} wrote without signing in. Reply by phone or email.</p>
            <p><a className="font-bold text-primary" href={`tel:${open.contact.phone}`}>{open.contact.phone}</a></p>
            {open.contact.email && <p><a className="font-bold text-primary" href={`mailto:${open.contact.email}`}>{open.contact.email}</a></p>}
            {open.contact.bookingCode && <p className="text-muted">Booking ID given: {open.contact.bookingCode}</p>}
          </div>
        )}
        <div className="space-y-3">{open?.messages?.map((m, i) => <div key={i} className={cx('max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm', m.from === 'admin' ? 'ml-auto bg-secondary text-white' : 'bg-surface')}>{m.text}<p className={cx('mt-1 text-[10px]', m.from === 'admin' ? 'text-white/60' : 'text-muted')}>{dateTime(m.at)}</p></div>)}</div>
      </Drawer>
    </div>
  );
}

export function AiConversationsPage() {
  const { data, loading } = useApi(() => api.get('/admin/ai/conversations'), []);
  const [open, setOpen] = useState(null);
  return (
    <div>
      <PageHeader title="Lexa AI conversations" subtitle="Review what guests ask the assistant — improve content, offers and inventory" />
      <DataTable rows={data} loading={loading} onRowClick={setOpen} columns={[{ key: 'u', label: 'Guest', render: (c) => c.user?.name || 'Anonymous' }, { key: 'first', label: 'First question', render: (c) => <span className="line-clamp-2 max-w-md text-sm">{c.messages?.find((m) => m.role === 'user')?.content}</span> }, { key: 'n', label: 'Messages', render: (c) => c.messages?.length }, { key: 'updatedAt', label: 'Last activity', render: (c) => timeAgo(c.updatedAt) }]} />
      <Drawer open={Boolean(open)} onClose={() => setOpen(null)} title="Conversation">
        <div className="space-y-3">{open?.messages?.map((m, i) => <div key={i} className={cx('max-w-[90%] rounded-2xl px-3.5 py-2.5 text-sm', m.role === 'user' ? 'ml-auto bg-secondary text-white' : 'bg-surface')}>{m.content}</div>)}</div>
      </Drawer>
    </div>
  );
}

// ───────────── Finance (master only) ─────────────
export function TransactionsPage() {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const { data, meta, loading } = useApi(() => api.get('/admin/finance/transactions', { page, status: status || undefined }), [page, status]);
  return (
    <div>
      <PageHeader title="Transactions" subtitle="Every payment attempt across the platform" />
      <Tabs pill className="mb-4 w-fit" value={status} onChange={(v) => { setStatus(v); setPage(1); }} tabs={[{ value: '', label: 'All' }, { value: 'success', label: 'Success' }, { value: 'failed', label: 'Failed' }, { value: 'pending', label: 'Pending' }, { value: 'refunded', label: 'Refunded' }]} />
      <DataTable rows={data} meta={meta} onPage={setPage} loading={loading} columns={[
        { key: 'createdAt', label: 'Date', render: (t) => dateTime(t.createdAt) }, { key: 'b', label: 'Booking', render: (t) => <div><p className="font-semibold">{t.booking?.bookingCode}</p><p className="text-xs text-muted">{t.booking?.type}</p></div> },
        { key: 'u', label: 'Customer', render: (t) => t.user?.name || t.user?.phone }, { key: 'gateway', label: 'Gateway', render: (t) => <div><p>{t.gateway}</p><p className="text-xs text-muted">{t.gatewayPaymentId || t.gatewayOrderId}</p></div> },
        { key: 'method', label: 'Method', render: (t) => titleCase(t.method || '—') }, { key: 'amount', label: 'Amount', align: 'right', render: (t) => <b>{money(t.amount, true)}</b> },
        { key: 'refunds', label: 'Refunded', align: 'right', render: (t) => (t.refunds?.length ? money(t.refunds.reduce((s, r) => s + r.amount, 0), true) : '—') }, { key: 'status', label: 'Status', render: (t) => <StatusBadge status={t.status} /> },
      ]} />
    </div>
  );
}

export function RefundsPage() {
  const [status, setStatus] = useState('');
  const { data, loading, reload } = useApi(() => api.get('/admin/finance/refunds', { status: status || undefined }), [status]);
  const [act, setAct] = useState(null);
  const toast = useToast();
  const run = async (b, action, note) => { try { await api.post(`/admin/finance/refunds/${b._id}`, { action, note }); toast.success('Done'); setAct(null); reload(); } catch (e) { toast.error(e); } };
  return (
    <div>
      <PageHeader title="Refunds" subtitle="Cancellation refunds — retry failed gateway refunds or reject" />
      <Tabs pill className="mb-4 w-fit" value={status} onChange={setStatus} tabs={[{ value: '', label: 'All' }, { value: 'approved', label: 'Pending at gateway' }, { value: 'processed', label: 'Processed' }, { value: 'rejected', label: 'Rejected' }]} />
      <DataTable rows={data} loading={loading} columns={[
        { key: 'bookingCode', label: 'Booking', render: (b) => <div><p className="font-semibold">{b.bookingCode}</p><p className="text-xs text-muted">{b.snapshot?.propertyName || b.type}</p></div> },
        { key: 'u', label: 'Customer', render: (b) => b.user?.name }, { key: 'paid', label: 'Paid', render: (b) => money(b.pricing?.totalAmount, true) },
        { key: 'refund', label: 'Refund', render: (b) => <b>{money(b.cancellation?.refundAmount, true)}</b> }, { key: 'reason', label: 'Reason', render: (b) => <span className="text-xs">{b.cancellation?.reason}<br /><span className="text-muted">by {b.cancellation?.requestedBy} · {dateLabel(b.cancellation?.requestedAt)}</span></span> },
        { key: 'status', label: 'Status', render: (b) => <StatusBadge status={b.cancellation?.refundStatus} /> },
        { key: 'a', label: '', align: 'right', render: (b) => ['approved', 'requested'].includes(b.cancellation?.refundStatus) && <div className="flex justify-end gap-1"><Button size="xs" onClick={() => run(b, 'process')}>Process</Button><Button size="xs" variant="ghost" className="text-danger" onClick={() => setAct(b)}>Reject</Button></div> },
      ]} />
      <ConfirmDialog open={Boolean(act)} onClose={() => setAct(null)} withReason title="Reject refund?" onConfirm={(note) => run(act, 'reject', note)} />
    </div>
  );
}

export function PayoutsPage() {
  const [status, setStatus] = useState('');
  const { data, meta, loading, reload } = useApi(() => api.get('/admin/finance/payouts', { status: status || undefined }), [status], { live: 'payouts' });
  const [gen, setGen] = useState(null);
  const [pay, setPay] = useState(null);
  const [reject, setReject] = useState(null);
  const [qrModal, setQrModal] = useState(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const wallet = meta?.wallet || { adminWalletTotal: 0, online: {}, cash: {}, pendingRequests: {}, totalPaidToVendors: 0 };
  const bankOf = (p) => (p?.bankDetails?.accountNumber || p?.bankDetails?.upiId || p?.bankDetails?.qrUrl ? p.bankDetails : p?.vendor?.bank) || {};

  const generate = async () => {
    setBusy(true);
    try { const r = await api.post('/admin/finance/payouts/generate', gen); toast.success(r.message); setGen(null); reload(); }
    catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  const update = async () => {
    setBusy(true);
    try { await api.put(`/admin/finance/payouts/${pay._id}`, { status: pay.status, reference: pay.reference, note: pay.note }); toast.success('Payout updated'); setPay(null); reload(); }
    catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  const submitReject = async () => {
    if (!reject.rejectionReason.trim()) return toast.error('Please enter a rejection reason');
    setBusy(true);
    try { await api.put(`/admin/finance/payouts/${reject._id}`, { status: 'rejected', rejectionReason: reject.rejectionReason.trim() }); toast.success('Payout rejected'); setReject(null); reload(); }
    catch (e) { toast.error(e); } finally { setBusy(false); }
  };

  return (
    <div>
      <PageHeader
        title="Admin wallet & vendor payouts"
        subtitle="Track online & cash admin shares, inspect vendor bank/QR requests, deduct cash admin dues, and settle payouts"
        actions={<Button icon={Plus} onClick={() => setGen({ from: isoDate(addDays(new Date(), -30)), to: isoDate(new Date()) })}>Generate payouts</Button>}
      />

      {/* Admin Wallet Parent-Child Summary */}
      <div className="card card-pad mb-6 border-2 border-navy/10">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-black/10 pb-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">Admin Wallet (Commission + Taxes & Fees)</p>
            <div className="mt-1 flex flex-wrap items-baseline gap-3">
              <span className="font-display text-3xl font-extrabold text-navy">{money(wallet.adminWalletTotal)}</span>
              <Badge tone="success">Settled in wallet</Badge>
              {(wallet.cash?.pendingFromVendors || 0) > 0 && (
                <Badge tone="warning">+ {money(wallet.cash.pendingFromVendors)} cash due from vendors</Badge>
              )}
            </div>
            <p className="mt-1 text-xs text-muted">
              Realized online admin share + cash booking admin shares collected via vendor payout deductions.
            </p>
          </div>
          <div className="flex flex-wrap gap-4 text-sm">
            <div className="rounded-xl bg-cream/60 px-3.5 py-2">
              <p className="text-[11px] font-semibold uppercase text-muted">Pending requests</p>
              <p className="font-bold text-navy">{money(wallet.pendingRequests?.amount)} <span className="text-xs font-normal text-muted">({wallet.pendingRequests?.count || 0})</span></p>
            </div>
            <div className="rounded-xl bg-cream/60 px-3.5 py-2">
              <p className="text-[11px] font-semibold uppercase text-muted">Paid to vendors</p>
              <p className="font-bold text-emerald-700">{money(wallet.totalPaidToVendors)}</p>
            </div>
          </div>
        </div>

        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-bold text-navy">Online Bookings (Admin collects full & pays vendor)</p>
              <Badge tone="success">{wallet.online?.count || 0} bookings</Badge>
            </div>
            <div className="mt-3 space-y-1 text-sm">
              <div className="flex justify-between"><span className="text-muted">Gross online bookings</span><span className="font-semibold">{money(wallet.online?.gross)}</span></div>
              <div className="flex justify-between"><span className="text-muted">Commission + GST/Fees kept in Admin Wallet</span><span className="font-bold text-emerald-700">{money(wallet.online?.adminShare)}</span></div>
              <p className="text-[11px] text-muted">Commission {money(wallet.online?.commission)} · Taxes & Fees {money(wallet.online?.taxAndFees)}</p>
            </div>
          </div>

          <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-bold text-navy">Cash Bookings (Vendor collects & admin deducts share)</p>
              <Badge tone="warning">{wallet.cash?.count || 0} paid cash bookings</Badge>
            </div>
            <div className="mt-3 space-y-1 text-sm">
              <div className="flex justify-between"><span className="text-muted">Gross cash collected by vendors</span><span className="font-semibold">{money(wallet.cash?.gross)}</span></div>
              <div className="flex justify-between"><span className="text-muted">Total cash admin share (Comm {money(wallet.cash?.commission)} + Tax {money(wallet.cash?.taxAndFees)})</span><span className="font-bold text-navy">{money(wallet.cash?.adminShareTotal)}</span></div>
              <p className="text-[11px] text-muted">Settled via payout cut: <b>{money(wallet.cash?.settledViaPayouts)}</b> · Pending deduction: <b>{money(wallet.cash?.pendingFromVendors)}</b></p>
            </div>
          </div>
        </div>
      </div>

      <Tabs
        className="mb-4"
        value={status}
        onChange={setStatus}
        tabs={[
          { value: '', label: 'All payouts' },
          { value: 'pending', label: `Pending (${wallet.pendingRequests?.count || 0})` },
          { value: 'processing', label: 'Processing' },
          { value: 'paid', label: 'Paid' },
          { value: 'rejected', label: 'Rejected' },
          { value: 'on_hold', label: 'On hold' },
        ]}
      />

      <DataTable
        rows={data}
        loading={loading}
        columns={[
          {
            key: 'v', label: 'Vendor & Bank / QR', render: (p) => {
              const bk = bankOf(p);
              return (
                <div>
                  <div className="flex items-center gap-1.5">
                    <p className="font-semibold">{p.vendor?.businessName}</p>
                    {p.requestedByVendor && <Badge tone="primary">Vendor request</Badge>}
                  </div>
                  <p className="text-xs text-muted">{bk.bankName || '—'} {bk.accountNumber ? `••${bk.accountNumber.slice(-4)}` : '— no bank details'}</p>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs">
                    {bk.upiId && <span className="text-muted">UPI: {bk.upiId}</span>}
                    {bk.qrUrl && (
                      <button type="button" onClick={() => setQrModal({ url: bk.qrUrl, vendorName: p.vendor?.businessName, upiId: bk.upiId })} className="inline-flex items-center gap-1 font-semibold text-primary hover:underline">
                        <QrCode className="h-3 w-3" /> View QR
                      </button>
                    )}
                  </div>
                </div>
              );
            },
          },
          { key: 'period', label: 'Period', render: (p) => <div><p>{dateLabel(p.periodStart)} – {dateLabel(p.periodEnd)}</p><p className="text-xs text-muted">{p.bookings?.length || 0} bookings</p></div> },
          { key: 'on', label: 'Online share', render: (p) => <span className="font-medium text-emerald-700">+ {money(p.onlineVendorShare || 0)}</span> },
          { key: 'ca', label: 'Cash admin cut', render: (p) => <span className="font-medium text-danger">- {money(p.cashAdminDeduction || 0)}</span> },
          { key: 'net', label: 'Net payout', render: (p) => (p.netAmount < 0 ? <b className="text-danger">Vendor owes {money(-p.netAmount)}</b> : <b>{money(p.netAmount)}</b>) },
          {
            key: 'status', label: 'Status', render: (p) => (
              <div>
                <StatusBadge status={p.status} />
                {p.status === 'rejected' && p.rejectionReason && <p className="mt-1 max-w-[200px] text-xs text-danger">{p.rejectionReason}</p>}
                {p.reference && <p className="mt-0.5 font-mono text-[11px] text-muted">{p.reference}</p>}
              </div>
            ),
          },
          {
            key: 'a', label: '', align: 'right', render: (p) => (
              <div className="flex justify-end gap-1.5">
                {p.status !== 'paid' && p.status !== 'rejected' ? (
                  <>
                    <Button size="xs" onClick={() => setPay({ ...p, status: 'paid', reference: p.reference || '' })}>Pay</Button>
                    <Button size="xs" variant="danger" onClick={() => setReject({ _id: p._id, vendorName: p.vendor?.businessName, netAmount: p.netAmount, rejectionReason: '' })}>Reject</Button>
                  </>
                ) : (
                  <Button size="xs" variant="outline" onClick={() => setPay({ ...p })}>Details</Button>
                )}
              </div>
            ),
          },
        ]}
      />

      <Modal open={Boolean(gen)} onClose={() => setGen(null)} title="Generate payouts" size="sm" footer={<Button onClick={generate} loading={busy}>Generate</Button>}>
        {gen && <div className="grid gap-4"><p className="text-sm text-muted">Creates one payout per vendor for completed stays with check-out in this period, not yet paid (automatically netting online shares against cash admin dues).</p><Input label="Check-out from" type="date" value={gen.from} onChange={(e) => setGen({ ...gen, from: e.target.value })} /><Input label="Check-out to" type="date" value={gen.to} onChange={(e) => setGen({ ...gen, to: e.target.value })} /></div>}
      </Modal>

      <Modal
        open={Boolean(pay)}
        onClose={() => setPay(null)}
        title={pay?.status === 'rejected' ? 'Payout request details' : `Settle payout · ${pay?.vendor?.businessName || ''}`}
        size="md"
        footer={
          pay && pay.status !== 'rejected' ? (
            <>
              <Button variant="ghost" onClick={() => setPay(null)}>Close</Button>
              <Button onClick={update} loading={busy} icon={Wallet}>Save payout update</Button>
            </>
          ) : (
            <Button variant="ghost" onClick={() => setPay(null)}>Close</Button>
          )
        }
      >
        {pay && (() => {
          const bk = bankOf(pay);
          return (
            <div className="grid gap-4">
              <div className="rounded-xl border bg-cream/50 p-3.5 text-sm">
                <div className="flex justify-between"><span className="text-muted">Online bookings vendor share</span><span className="font-semibold text-emerald-700">+ {money(pay.onlineVendorShare || 0)}</span></div>
                <div className="mt-1 flex justify-between"><span className="text-muted">Cash bookings admin share deducted</span><span className="font-semibold text-danger">- {money(pay.cashAdminDeduction || 0)}</span></div>
                <div className="mt-2 flex justify-between border-t border-black/10 pt-2 text-base font-extrabold text-navy">
                  <span>{pay.netAmount < 0 ? 'Vendor owes admin' : 'Net payout amount'}</span>
                  <span>{money(Math.abs(pay.netAmount))}</span>
                </div>
              </div>

              <div className="grid gap-3 rounded-xl border p-3.5 sm:grid-cols-2">
                <div className="space-y-1 text-xs">
                  <p className="font-bold uppercase tracking-wide text-muted">Bank & UPI details</p>
                  <p><b>Holder:</b> {bk.accountHolder || '—'}</p>
                  <p><b>Bank:</b> {bk.bankName || '—'}</p>
                  <p><b>Account:</b> <span className="font-mono">{bk.accountNumber || '—'}</span></p>
                  <p><b>IFSC:</b> <span className="font-mono">{bk.ifsc || '—'}</span></p>
                  <p><b>UPI ID:</b> <span className="font-mono">{bk.upiId || '—'}</span></p>
                </div>
                <div className="flex flex-col items-center justify-center rounded-lg border border-dashed bg-cream/30 p-2">
                  {bk.qrUrl ? (
                    <>
                      <Img src={bk.qrUrl} alt="Vendor QR" className="h-32 w-32 rounded object-contain" />
                      <span className="mt-1 text-[11px] text-muted">Scan to pay via UPI</span>
                    </>
                  ) : (
                    <span className="text-xs text-muted">No QR code uploaded</span>
                  )}
                </div>
              </div>

              {pay.status === 'rejected' ? (
                <div className="rounded-xl border border-danger/30 bg-danger/5 p-3 text-sm text-danger">
                  <b>Rejection reason:</b> {pay.rejectionReason || '—'}
                </div>
              ) : (
                <>
                  <Select label="Status" value={pay.status} onChange={(e) => setPay({ ...pay, status: e.target.value })} options={['pending', 'processing', 'paid', 'on_hold'].map((v) => ({ value: v, label: titleCase(v) }))} />
                  <Input label="UTR / bank reference" value={pay.reference || ''} onChange={(e) => setPay({ ...pay, reference: e.target.value })} placeholder="e.g., UTR32984723984" />
                  <Input label="Note" value={pay.note || ''} onChange={(e) => setPay({ ...pay, note: e.target.value })} />
                </>
              )}
            </div>
          );
        })()}
      </Modal>

      <Modal
        open={Boolean(reject)}
        onClose={() => setReject(null)}
        title={`Reject payout request · ${reject?.vendorName || ''}`}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setReject(null)}>Cancel</Button>
            <Button variant="danger" onClick={submitReject} loading={busy}>Reject payout</Button>
          </>
        }
      >
        {reject && (
          <div className="grid gap-3">
            <p className="text-sm text-muted">
              Rejecting this <b>{money(Math.abs(reject.netAmount || 0))}</b> payout request will notify the vendor with your reason and release the underlying bookings so they can update details and request again.
            </p>
            <Textarea
              label="Rejection reason *"
              rows={3}
              value={reject.rejectionReason}
              onChange={(e) => setReject({ ...reject, rejectionReason: e.target.value })}
              placeholder="e.g., Bank account / IFSC mismatch, or QR unreadable"
            />
          </div>
        )}
      </Modal>

      <Modal open={Boolean(qrModal)} onClose={() => setQrModal(null)} title={`Payment QR · ${qrModal?.vendorName || ''}`} size="sm">
        {qrModal && (
          <div className="flex flex-col items-center gap-2 p-2">
            <Img src={qrModal.url} alt="Vendor QR" className="max-h-80 rounded-xl border object-contain" />
            {qrModal.upiId && <p className="font-mono text-xs text-muted">UPI: {qrModal.upiId}</p>}
          </div>
        )}
      </Modal>
    </div>
  );
}

export function AdminReports() {
  const [tab, setTab] = useState('revenue');
  const [range, setRange] = useState({ from: isoDate(addDays(new Date(), -30)), to: isoDate(new Date()) });
  const { data } = useApi(() => api.get('/admin/reports/revenue', range), [range.from, range.to], { enabled: tab === 'revenue' });
  const t = (data?.byService || []).reduce((a, r) => ({ gross: a.gross + r.gross, commission: a.commission + r.commission, refunds: a.refunds + r.refunds }), { gross: 0, commission: 0, refunds: 0 });
  return (
    <div>
      <Tabs className="mb-6" value={tab} onChange={setTab} tabs={[{ value: 'revenue', label: 'Revenue & commission' }, { value: 'operations', label: 'Occupancy & cancellations' }]} />
      {tab === 'operations' ? <ReportsView endpoint="/admin/reports/operations" title="Operational reports" /> : (
        <div>
          <PageHeader title="Financial reports" actions={<><Input type="date" size="sm" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /><Input type="date" size="sm" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /><Button variant="outline" size="sm" icon={Download} onClick={() => api.download('/admin/reports/revenue', { ...range, format: 'csv' }, 'revenue.csv')}>CSV</Button></>} />
          <div className="mb-6 grid gap-4 sm:grid-cols-3"><StatCard label="Gross" value={money(t.gross)} icon={Receipt} tone="navy" /><StatCard label="Commission earned" value={money(t.commission)} icon={Percent} tone="success" /><StatCard label="Refunds" value={money(t.refunds)} icon={RotateCcw} tone="danger" /></div>
          <div className="mb-6 grid gap-6 xl:grid-cols-2"><div className="card card-pad"><p className="mb-3 font-bold">Daily gross</p><TrendChart data={data?.daily || []} dataKey="gross" currency /></div><div className="card card-pad"><p className="mb-3 font-bold">Gross by service</p><BarsChart data={data?.byService || []} dataKey="gross" currency /></div></div>
          <p className="mb-2 font-bold">Top vendors</p>
          <DataTable rows={data?.byVendor} columns={[{ key: 'vendorName', label: 'Vendor' }, { key: 'bookings', label: 'Bookings' }, { key: 'gross', label: 'Gross', render: (r) => money(r.gross) }, { key: 'commission', label: 'Commission', render: (r) => money(r.commission) }, { key: 'payout', label: 'Payout', render: (r) => money(r.payout) }]} />
        </div>
      )}
    </div>
  );
}
