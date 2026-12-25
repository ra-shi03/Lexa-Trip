import { useState } from 'react';
import { RefreshCw, Play, ShieldCheck, ShieldAlert, ListChecks, Wallet, History, CircleCheck, TriangleAlert, Wrench, UserRound } from 'lucide-react';
import { PageHeader, Button, Tabs, Badge, DataTable, ConfirmDialog, ErrorState, EmptyState, StatCard, Checkbox, Alert } from '../../../components/ui';
import { useApi } from '../../../hooks/useApi';
import { api } from '../../../lib/api';
import { useToast } from '../../../context/ToastContext';
import { money, dateTime, timeAgo, cx } from '../../../lib/format';
import { PanelLoading } from '../../../components/panel/PanelLoading'; // spinner on desktop, skeleton in the admin app

const TYPE = { check: 'Check', repair: 'Check & repair', full: 'Hourly check', selfheal: 'Self-heal' };
const FIX = {
  auto: ['success', Wrench, 'Fixes itself'],
  refund: ['warning', Wrench, 'Repair sends a refund'],
  person: ['danger', UserRound, 'Needs a person'],
};

function Issue({ issue }) {
  const [tone, Icon, label] = FIX[issue.fix] || FIX.person;
  const critical = issue.severity === 'critical';
  return (
    <li className="flex flex-col gap-2 p-4 sm:flex-row sm:items-start">
      <span className={cx('grid h-9 w-9 flex-none place-items-center rounded-xl', issue.repaired ? 'bg-success/10 text-success' : critical ? 'bg-danger/10 text-danger' : 'bg-warning/10 text-warning')}>
        {issue.repaired ? <CircleCheck size={18} /> : <TriangleAlert size={18} />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-bold">{issue.title}{issue.bookingCode && <span className="ml-2 font-mono text-xs text-muted">{issue.bookingCode}</span>}</p>
        <p className="text-sm text-muted">{issue.detail}</p>
        {issue.repairError && <p className="mt-1 text-sm font-semibold text-danger">Repair failed: {issue.repairError}</p>}
      </div>
      <div className="flex flex-none gap-1.5">
        {issue.repaired ? <Badge tone="success">Repaired</Badge> : <>
          <Badge tone={critical ? 'danger' : 'warning'}>{critical ? 'Critical' : 'Warning'}</Badge>
          <Badge tone={tone}><Icon size={11} className="mr-1 inline" />{label}</Badge>
        </>}
      </div>
    </li>
  );
}

/** Admin → Developer → Payment reconciliation (master admin only: it shows money). */
export function PaymentReconciliation() {
  const toast = useToast();
  const { data, loading, error, reload } = useApi(() => api.get('/admin/finance/reconciliation'), []);
  const [tab, setTab] = useState('issues');
  const [askGateway, setAskGateway] = useState(false);
  const [busy, setBusy] = useState('');
  const [confirm, setConfirm] = useState(false);
  const { data: vendors, loading: vendorsLoading } = useApi(() => api.get('/admin/finance/reconciliation/vendors'), [data?.latest?._id], { enabled: tab === 'vendors' });

  if (loading && !data) return <PanelLoading kind="stats" />;
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;

  const run = async (repair) => {
    setBusy(repair ? 'repair' : 'check');
    try {
      const { message } = await api.post('/admin/finance/reconciliation/run', { repair, askGateway: repair || askGateway });
      toast.success(message);
      await reload();
    } catch (e) { toast.error(e); } finally { setBusy(''); setConfirm(false); }
  };

  const { latest, lastFull, lastHeal, history, gateway } = data;
  const issues = latest?.issues || [];
  const open = issues.filter((i) => !i.repaired);
  const critical = latest?.critical || 0;
  const warnings = latest?.warnings || 0;
  const gatewayName = gateway === 'razorpay' ? 'Razorpay' : 'the payment gateway';
  const clear = !critical && !warnings;

  return (
    <div>
      <PageHeader
        title="Payment reconciliation"
        subtitle={`Checks that bookings, payment records, vendor payouts and ${gatewayName} all agree — and fixes what it safely can.`}
        actions={(
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" icon={RefreshCw} onClick={reload}>Refresh</Button>
            <Button icon={Play} loading={busy === 'repair'} disabled={Boolean(busy)} onClick={() => setConfirm(true)}>Run full check &amp; auto-repair</Button>
          </div>
        )}
      />

      {gateway === 'mock' && <Alert className="mb-4">The platform is on the <b>practice payment gateway</b>, so there is no real gateway to compare with. Records are still checked against each other.</Alert>}

      <div className={cx('mb-4 flex items-center gap-4 rounded-brand border p-4', clear ? 'border-success/30 bg-success/10' : critical ? 'border-danger/30 bg-danger/10' : 'border-warning/30 bg-warning/10')} role="status">
        {clear ? <ShieldCheck size={26} className="flex-none text-success" /> : <ShieldAlert size={26} className={cx('flex-none', critical ? 'text-danger' : 'text-warning')} />}
        <div>
          <p className="font-extrabold">{!latest ? 'Nothing checked yet' : clear ? 'All clear — payments and records agree' : `${critical + warnings} thing${critical + warnings === 1 ? '' : 's'} to look at`}</p>
          <p className="text-sm text-muted">{latest ? `${TYPE[latest.type]} ${timeAgo(latest.startedAt)}` : 'Press “Check now” to run the first check.'}</p>
        </div>
      </div>

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Critical issues" value={critical} sub={warnings ? `${warnings} warning(s)` : 'no warnings'} tone={critical ? 'danger' : 'success'} icon={TriangleAlert} />
        <StatCard label="Last full check" value={lastFull ? timeAgo(lastFull.startedAt) : 'never'} sub="runs every hour" icon={ListChecks} tone="navy" />
        <StatCard label="Last self-heal" value={lastHeal ? timeAgo(lastHeal.startedAt) : 'never'} sub="runs every 10 minutes" icon={RefreshCw} />
        <StatCard label="Auto-repaired (last full run)" value={lastFull?.repaired || 0} sub="records fixed without anyone editing them" icon={Wrench} tone="success" />
      </div>

      <Tabs className="mb-4" value={tab} onChange={setTab} tabs={[{ value: 'issues', label: 'Issues', icon: ListChecks, count: open.length || undefined }, { value: 'vendors', label: 'Vendor balances', icon: Wallet }, { value: 'history', label: 'Run history', icon: History }]} />

      {tab === 'issues' && (
        <div className="card">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-4">
            <Checkbox label={`Also ask ${gatewayName} if any “unpaid” online order was actually paid`} checked={askGateway} onChange={setAskGateway} />
            <Button variant="outline" icon={RefreshCw} loading={busy === 'check'} disabled={Boolean(busy)} onClick={() => run(false)}>Check now</Button>
          </div>
          {issues.length ? <ul className="divide-y divide-line">{issues.map((i, n) => <Issue key={`${i.code}-${i.bookingId || i.payoutId}-${n}`} issue={i} />)}</ul>
            : <EmptyState icon={CircleCheck} title="Nothing to fix" text={latest ? 'Everything matched in the last run.' : 'No run yet — press “Check now”.'} />}
        </div>
      )}

      {tab === 'vendors' && (
        <DataTable loading={vendorsLoading} rows={vendors} rowKey="vendorId" empty={<EmptyState icon={Wallet} title="Nothing owed to vendors yet" text="Balances appear after paid stays are completed." />} columns={[
          { key: 'name', label: 'Vendor', render: (v) => <span className="font-semibold">{v.name}</span> },
          { key: 'due', label: 'Earned, not yet in a payout', render: (v) => <span>{money(v.due, true)}{v.dueBookings ? <span className="text-xs text-muted"> · {v.dueBookings} booking(s)</span> : null}</span> },
          { key: 'pending', label: 'In a payout, not sent', render: (v) => money(v.pending, true) },
          { key: 'paid', label: 'Paid to date', render: (v) => <b>{money(v.paid, true)}</b> },
        ]} />
      )}

      {tab === 'history' && (
        <DataTable rows={history} empty={<EmptyState icon={History} title="No runs yet" />} columns={[
          { key: 'startedAt', label: 'When', render: (r) => dateTime(r.startedAt) },
          { key: 'type', label: 'Run', render: (r) => <span className="font-semibold">{TYPE[r.type]}</span> },
          { key: 'by', label: 'By', render: (r) => (r.by === 'system' ? 'Automatic' : r.by) },
          { key: 'critical', label: 'Critical', render: (r) => (r.error ? <Badge tone="danger">Failed</Badge> : r.critical) },
          { key: 'warnings', label: 'Warnings' },
          { key: 'repaired', label: 'Repaired' },
          { key: 'error', label: 'Note', render: (r) => r.error || (r.askedGateway ? 'Gateway asked' : '—') },
        ]} />
      )}

      <Alert tone="warning" className="mt-6">
        “Repair” only does safe, repeatable things: recording a payment the gateway already captured, confirming a paid booking, re-syncing a payment state, finishing a stuck refund and refunding money taken for a booking that never happened. It never edits amounts or payouts.
        Automatic runs never send money — refunds happen only when you press the repair button. Anything marked “Needs a person” must be looked at before changing anything.
      </Alert>

      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} loading={busy === 'repair'} tone="primary" confirmLabel="Check & repair" title="Run full check and repair?"
        message="This can confirm paid bookings and send refunds to guests for stuck refunds and for money taken without a booking. Refunds can’t be undone." onConfirm={() => run(true)} />
    </div>
  );
}
