import { useEffect, useState } from 'react';
import { Save, Send, RefreshCw, MessageCircle, Mail, Eye, RotateCcw, Search } from 'lucide-react';
import { PageHeader, Button, Input, Select, Toggle, Checkbox, TagInput, Badge, Alert, DataTable, ConfirmDialog, Modal, ErrorState } from '../../../components/ui';
import { useApi } from '../../../hooks/useApi';
import { api } from '../../../lib/api';
import { dateTime } from '../../../lib/format';
import { useToast } from '../../../context/ToastContext';
import { PanelLoading } from '../../../components/panel/PanelLoading'; // spinner on desktop, skeleton in the admin app

const TONE = { sent: 'success', failed: 'danger', queued: 'warning', sending: 'warning', skipped: 'neutral' };
const WHO = { customer: 'Guest', vendor: 'Hotel', admin: 'LexaTrip team' };
const TEMPLATE_TONE = { APPROVED: 'success', REJECTED: 'danger', PENDING: 'warning' };
const HOURS = Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: `${h % 12 || 12}:00 ${h < 12 ? 'AM' : 'PM'}` }));

function ProviderCard({ icon: Icon, title, status, rows, settings, onToggle }) {
  return (
    <section className="card card-pad space-y-3">
      <div className="flex items-center gap-3">
        <span className="grid h-11 w-11 flex-none place-items-center rounded-xl bg-secondary text-white"><Icon size={20} /></span>
        <h2 className="min-w-0 flex-1 font-extrabold">{title}</h2>
        <Badge tone={status.configured ? 'success' : 'warning'}>{status.configured ? 'Set up' : 'Not set up'}</Badge>
      </div>
      <dl className="space-y-1 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-3"><dt className="text-muted">{label}</dt><dd className="truncate font-semibold">{value || '—'}</dd></div>
        ))}
      </dl>
      <div className="border-t border-line pt-3"><Toggle label={`Send ${title} messages`} checked={settings.enabled !== false} onChange={onToggle} /></div>
    </section>
  );
}

/** Admin → Developer → WhatsApp & email (master only). Keys come from Env management or the server's .env; only masked values arrive here. */
export function MessagingSettings() {
  const toast = useToast();
  const info = useApi(() => api.get('/admin/messaging'), []);
  const [filter, setFilter] = useState({ page: 1, channel: '', status: '', event: '', q: '' });
  const [search, setSearch] = useState('');
  const [detail, setDetail] = useState(null);
  const [again, setAgain] = useState(null);
  const log = useApi(() => api.get('/admin/messaging/messages', filter), [filter.page, filter.channel, filter.status, filter.event, filter.q]);
  const hooks = useApi(() => api.get('/admin/messaging/webhook-events'), []);
  const [form, setForm] = useState(null);
  const [saved, setSaved] = useState(null);
  const [test, setTest] = useState({ channel: 'whatsapp', to: '', templateCode: '' });
  const [confirm, setConfirm] = useState(false);
  const [goLive, setGoLive] = useState(false);
  const [busy, setBusy] = useState('');

  useEffect(() => {
    if (info.data && !form) { setForm(info.data.settings); setSaved(info.data.settings); }
  }, [info.data, form]);

  // waiting messages are sent in the background: refresh until none are left
  const waiting = log.data?.some((m) => m.status === 'queued' && !m.attempts) || log.data?.some((m) => m.status === 'sending');
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setInterval(() => api.get('/admin/messaging/messages', filter).then(({ data }) => log.setData(data)).catch(() => {}), 4000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting, filter]);

  if (info.error && !info.data) return <ErrorState error={info.error} onRetry={info.reload} />;
  if (!info.data || !form) return <PanelLoading kind="form" />;
  const { mode, whatsapp, email, templates, templateError, retentionDays, rules, testLocked } = info.data;
  const live = mode === 'live';
  const dirty = JSON.stringify(form) !== JSON.stringify(saved);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const testable = templates.filter((t) => t.category === 'UTILITY' && t.type === 'TEXT' && (!live || t.status === 'APPROVED'));

  const save = async () => {
    setBusy('save');
    try {
      const { data } = await api.put('/admin/settings/messaging', form);
      setForm(data.messaging);
      setSaved(data.messaging);
      toast.success('Settings saved');
    } catch (e) { toast.error(e); } finally { setBusy(''); }
  };
  // applies at once, on top of what is already saved: other unsaved edits on the page stay unsaved
  const setTestMode = async (testMode) => {
    setBusy('mode');
    try {
      const { data } = await api.put('/admin/settings/messaging', { ...saved, testMode });
      setSaved(data.messaging);
      set({ testMode: data.messaging.testMode });
      await info.reload();
      toast.success(testMode ? 'Test mode is on: nothing is sent' : 'Test mode is off: messages are now really sent');
    } catch (e) { toast.error(e); } finally { setBusy(''); setGoLive(false); }
  };
  const sendTest = async () => {
    setBusy('test');
    try {
      const { message } = await api.post('/admin/messaging/test', test);
      toast.success(message);
      await log.reload();
    } catch (e) { toast.error(e); } finally { setBusy(''); setConfirm(false); }
  };
  const check = async (m) => {
    try {
      const { message } = await api.post(`/admin/messaging/messages/${m._id}/status`);
      toast.success(message);
      await log.reload();
    } catch (e) { toast.error(e); }
  };

  const open = async (m) => {
    try {
      const { data } = await api.get(`/admin/messaging/messages/${m._id}`);
      setDetail(data);
    } catch (e) { toast.error(e); }
  };
  const resend = async () => {
    setBusy('resend');
    try {
      const { message } = await api.post(`/admin/messaging/messages/${again._id}/resend`);
      toast.success(message);
      await log.reload();
    } catch (e) { toast.error(e); } finally { setBusy(''); setAgain(null); }
  };
  const eventLabel = (event) => rules.find((r) => r.event === event)?.label || (event === 'admin.test' ? 'Test message' : event);

  const columns = [
    { key: 'createdAt', label: 'When', render: (m) => dateTime(m.createdAt) },
    { key: 'channel', label: 'Channel', render: (m) => (m.channel === 'email' ? 'Email' : 'WhatsApp') },
    { key: 'to', label: 'To', render: (m) => <><span className="block">{m.to}</span><span className="text-xs text-muted">{WHO[m.recipientType]}</span></> },
    {
      key: 'what', label: 'Message', render: (m) => (
        <>
          <span className="block">{eventLabel(m.event)}</span>
          <span className="text-xs text-muted">{[m.booking?.bookingCode, m.resendOf && 'sent again'].filter(Boolean).join(' · ')}</span>
        </>
      ),
    },
    {
      key: 'status', label: 'Status', render: (m) => (
        <div className="max-w-[260px]">
          <div className="flex flex-wrap gap-1">
            {m.status === 'sent' && m.mode === 'test' ? <Badge tone="neutral">test only, not sent</Badge> : <Badge tone={TONE[m.status]}>{m.status}</Badge>}
            {m.providerStatus && <Badge tone="primary">{m.providerStatus}</Badge>}
          </div>
          {m.error && <p className="mt-1 text-xs text-danger">{m.error}</p>}
        </div>
      ),
    },
    {
      key: 'actions', label: '', align: 'right', render: (m) => (
        <div className="flex justify-end gap-1 whitespace-nowrap">
          <Button size="xs" variant="ghost" icon={Eye} onClick={() => open(m)}>Details</Button>
          {!['queued', 'sending'].includes(m.status) && m.event !== 'visit.abandoned' && <Button size="xs" variant="ghost" icon={RotateCcw} onClick={() => setAgain(m)}>Resend</Button>}
          {m.channel === 'whatsapp' && m.mode === 'live' && m.providerRef && <Button size="xs" variant="ghost" icon={RefreshCw} onClick={() => check(m)}>Check status</Button>}
        </div>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="WhatsApp & email"
        subtitle="Provider status, test messages and the record of what was sent."
        actions={(
          <div className="flex items-center gap-2 whitespace-nowrap">
            {dirty && <Badge tone="warning">Unsaved</Badge>}
            {dirty && <Button variant="ghost" onClick={() => setForm(saved)}>Discard</Button>}
            <Button icon={Save} loading={busy === 'save'} disabled={!dirty} onClick={save}>Save changes</Button>
          </div>
        )}
      />

      <Alert tone={live ? 'success' : 'warning'} title={live ? 'Live: messages are really sent' : 'Test mode: nothing is sent'} className="mb-4">
        {live
          ? 'Guests, hotels and your team get real WhatsApp messages and emails. WhatsApp uses your Bhash wallet balance.'
          : 'Messages are queued and recorded, but never leave the server. Until test mode is off, guests get the same booking email as before.'}
      </Alert>

      <section className="card card-pad mb-4">
        <Toggle
          label="Test mode"
          description={testLocked ? 'Locked on by NOTIFY_MODE=test in this server’s .env.' : 'Switch off to send real messages. This applies at once.'}
          checked={testLocked || form.testMode !== false}
          disabled={testLocked || busy === 'mode'}
          onChange={(on) => (on ? setTestMode(true) : setGoLive(true))}
        />
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <ProviderCard icon={MessageCircle} title="WhatsApp" status={whatsapp} settings={form.whatsapp} onToggle={(enabled) => set({ whatsapp: { enabled } })}
          rows={[['Provider', whatsapp.provider], ['Business code', whatsapp.businessCode], ['API key', whatsapp.apiKey]]} />
        <ProviderCard icon={Mail} title="Email" status={email} settings={form.email} onToggle={(enabled) => set({ email: { enabled } })}
          rows={[['Server', email.host], ['From', email.from], ['Reply to', email.replyTo]]} />
      </div>

      <section className="card card-pad mt-4 space-y-4">
        <Toggle
          label="Remind guests who did not finish booking"
          description="Only signed-in guests who agreed to reminders. At most one per guest, stay and day. This is a marketing message."
          checked={form.abandoned.enabled}
          onChange={(enabled) => set({ abandoned: { ...form.abandoned, enabled } })}
        />
        <div className="grid gap-4 sm:grid-cols-3">
          <Input label="Send after (minutes)" type="number" min={15} max={720} value={form.abandoned.delayMinutes} onChange={(e) => set({ abandoned: { ...form.abandoned, delayMinutes: e.target.value } })} />
          <Select label="No reminders from" options={HOURS} value={String(form.abandoned.quietFrom)} onChange={(e) => set({ abandoned: { ...form.abandoned, quietFrom: Number(e.target.value) } })} />
          <Select label="Until" options={HOURS} value={String(form.abandoned.quietTo)} onChange={(e) => set({ abandoned: { ...form.abandoned, quietTo: Number(e.target.value) } })} />
        </div>
      </section>

      <section className="card mt-4">
        <div className="border-b border-line px-5 py-4">
          <h2 className="font-extrabold">Automatic messages</h2>
          <p className="text-xs text-muted">Untick a message to stop sending it. Save changes to apply.</p>
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>When</th><th>To</th><th>WhatsApp</th><th>Email</th></tr></thead>
            <tbody>
              {rules.map((r) => (
                <tr key={`${r.event}:${r.role}`}>
                  <td>{r.label}</td>
                  <td data-label="To">{WHO[r.role]}</td>
                  {['whatsapp', 'email'].map((channel) => {
                    const key = `${r.event}:${r.role}:${channel}`;
                    const label = channel === 'whatsapp' ? 'WhatsApp' : 'Email'; // data-label: the phone apps show rows as cards
                    if (channel === 'whatsapp' && !r.whatsapp) return <td key={channel} data-label={label} className="text-xs text-muted">No template</td>;
                    const off = form.disabled || [];
                    return <td key={channel} data-label={label}><Checkbox label={<span className="sr-only">{`${r.label} to ${WHO[r.role]} by ${channel}`}</span>} checked={!off.includes(key)} onChange={(on) => set({ disabled: on ? off.filter((k) => k !== key) : [...off, key] })} /></td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
        <section className="card card-pad space-y-4">
          <h2 className="font-extrabold">Team who gets admin messages</h2>
          <TagInput label="WhatsApp numbers" hint="10-digit numbers are taken as Indian (+91)." max={10} value={form.adminPhones} onChange={(adminPhones) => set({ adminPhones })} />
          <TagInput label="Email addresses" max={10} value={form.adminEmails} onChange={(adminEmails) => set({ adminEmails })} />
        </section>

        <form className="card card-pad space-y-4" onSubmit={(e) => { e.preventDefault(); if (live) setConfirm(true); else sendTest(); }}>
          <h2 className="font-extrabold">Send a test message</h2>
          <Select label="Channel" value={test.channel} onChange={(e) => setTest({ channel: e.target.value, to: '', templateCode: '' })} options={[{ value: 'whatsapp', label: 'WhatsApp' }, { value: 'email', label: 'Email' }]} />
          <Input label={test.channel === 'email' ? 'Email address' : 'WhatsApp number'} type={test.channel === 'email' ? 'email' : 'tel'} required value={test.to} onChange={(e) => setTest({ ...test, to: e.target.value })} />
          {test.channel === 'whatsapp' && (
            <Select label="Template" placeholder="Choose a template" required value={test.templateCode} onChange={(e) => setTest({ ...test, templateCode: e.target.value })}
              options={testable.map((t) => ({ value: t.code, label: `${t.name} (${t.status.toLowerCase()})` }))}
              hint={templateError || (!testable.length ? 'No template can be used yet.' : undefined)} />
          )}
          <Button type="submit" icon={Send} loading={busy === 'test'} disabled={!test.to || (test.channel === 'whatsapp' && !test.templateCode)}>Send test</Button>
        </form>
      </div>

      {templates.length > 0 && (
        <section className="card card-pad mt-4">
          <h2 className="font-extrabold">WhatsApp templates</h2>
          <ul className="mt-3 grid gap-2 md:grid-cols-2 xl:grid-cols-3">
            {templates.map((t) => (
              <li key={t.code} className="flex items-center justify-between gap-2 rounded-brand border border-line px-3 py-2 text-sm">
                <span className="min-w-0 truncate" title={t.content}>{t.name}</span>
                <Badge tone={TEMPLATE_TONE[t.status] || 'neutral'}>{t.status.toLowerCase()}</Badge>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="mb-2 mt-6 flex flex-wrap items-end gap-3">
        <div className="w-full">
          <h2 className="font-extrabold">Message record</h2>
          <p className="text-xs text-muted">Kept for {retentionDays} days. WhatsApp status is checked automatically: it shows sent or rejected, not delivered or read.</p>
        </div>
        <form className="flex gap-1" onSubmit={(e) => { e.preventDefault(); setFilter({ ...filter, q: search.trim(), page: 1 }); }}>
          <Input aria-label="Search messages" placeholder="Booking ID, number or email" value={search} onChange={(e) => setSearch(e.target.value)} />
          <Button type="submit" size="sm" variant="outline" icon={Search}>Search</Button>
        </form>
        <Select size="sm" aria-label="Message filter" placeholder="All messages" value={filter.event} onChange={(e) => setFilter({ ...filter, event: e.target.value, page: 1 })} options={[...new Map(rules.map((r) => [r.event, { value: r.event, label: r.label }])).values()]} />
        <Select size="sm" aria-label="Channel filter" placeholder="All channels" value={filter.channel} onChange={(e) => setFilter({ ...filter, channel: e.target.value, page: 1 })} options={[{ value: 'whatsapp', label: 'WhatsApp' }, { value: 'email', label: 'Email' }]} />
        <Select size="sm" aria-label="Status filter" placeholder="All statuses" value={filter.status} onChange={(e) => setFilter({ ...filter, status: e.target.value, page: 1 })} options={Object.keys(TONE)} />
        <Button size="sm" variant="outline" icon={RefreshCw} onClick={log.reload}>Refresh</Button>
      </div>
      <DataTable columns={columns} rows={log.data} loading={log.loading} error={log.error} onRetry={log.reload} meta={log.meta} onPage={(page) => setFilter({ ...filter, page })} />

      <section className="card card-pad mt-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="font-extrabold">What Bhash sent (webhook)</h2>
            <p className="text-xs text-muted">The last 20 calls, exactly as received. Nothing is changed by them yet.</p>
          </div>
          <Button size="sm" variant="outline" icon={RefreshCw} onClick={hooks.reload}>Refresh</Button>
        </div>
        {hooks.data && !hooks.data.configured && <Alert tone="warning" className="mt-3" title="Webhook is off">Set the webhook secret under Developer → Env management.</Alert>}
        {hooks.data?.configured && !hooks.data.items.length && <p className="mt-3 text-sm text-muted">Nothing received yet.</p>}
        <ul className="mt-3 space-y-2">
          {hooks.data?.items.map((h) => (
            <li key={h._id} className="rounded-brand border border-line p-3">
              <p className="text-xs text-muted">{dateTime(h.createdAt)} · {h.method} · {h.contentType || 'no content type'}</p>
              <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-all text-xs">{h.body || h.query || '(empty)'}</pre>
              <p className="mt-1 break-all text-xs text-muted">Headers: {h.headerNames.join(', ')}</p>
            </li>
          ))}
        </ul>
      </section>

      <Modal open={Boolean(detail)} onClose={() => setDetail(null)} title="Message details">
        {detail && (
          <div className="space-y-3 text-sm">
            <dl className="space-y-1">
              {[
                ['Message', eventLabel(detail.event)],
                ['Booking', detail.booking?.bookingCode],
                ['Channel', detail.channel === 'email' ? 'Email' : 'WhatsApp'],
                ['To', `${detail.to} (${WHO[detail.recipientType]})`],
                ['Template or subject', detail.payload?.templateName || detail.payload?.subject],
                ['Filled-in values', detail.payload?.values?.join(' | ')],
                ['Attached', detail.payload?.attach && (detail.payload.attach === 'invoice' ? 'Invoice PDF' : 'Voucher PDF')],
                ['Status', detail.status === 'sent' && detail.mode === 'test' ? 'test only, not sent' : detail.status],
                ['WhatsApp says', detail.providerStatus],
                ['Problem', detail.error],
              ].filter(([, v]) => v).map(([k, v]) => <div key={k} className="flex justify-between gap-4"><dt className="flex-none text-muted">{k}</dt><dd className="min-w-0 break-words text-right font-semibold">{v}</dd></div>)}
            </dl>
            <div className="border-t border-line pt-3">
              <h3 className="font-bold">Attempts</h3>
              {!detail.history.length && <p className="text-muted">None yet.</p>}
              <ul className="mt-1 space-y-1">
                {detail.history.map((a) => <li key={a._id}>{dateTime(a.createdAt)} · {a.outcome}{a.mode === 'test' ? ' (test)' : ''}{a.error ? `: ${a.error}` : ''}</li>)}
              </ul>
            </div>
          </div>
        )}
      </Modal>
      <ConfirmDialog open={Boolean(again)} onClose={() => setAgain(null)} onConfirm={resend} loading={busy === 'resend'} tone="primary" title="Send this message again?" confirmLabel="Send again" message={again && (live ? `A real ${again.channel === 'email' ? 'email' : 'WhatsApp message'} goes to ${again.to}.` : 'Test mode is on, so nothing is really sent.')} />
      <ConfirmDialog open={goLive} onClose={() => setGoLive(false)} onConfirm={() => setTestMode(false)} loading={busy === 'mode'} tone="primary" title="Send real messages?" confirmLabel="Turn off test mode" message="From now on, real guests, hotels and your team get WhatsApp messages and emails for bookings. WhatsApp messages cost money from your Bhash wallet." />
      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} onConfirm={sendTest} loading={busy === 'test'} tone="primary" title="Send a real message?" confirmLabel="Send" message={`This sends a real ${test.channel === 'email' ? 'email' : 'WhatsApp message'} to ${test.to}.`} />
    </div>
  );
}
