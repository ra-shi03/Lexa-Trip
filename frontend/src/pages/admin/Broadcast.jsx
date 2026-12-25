import { useEffect, useState } from 'react';
import { Send, Trash2, Bell, Users, Store } from 'lucide-react';
import { PageHeader, Button, Input, Select, Textarea, Badge, ConfirmDialog, ErrorState, EmptyState, Alert, IconButton } from '../../components/ui';
import { useApi } from '../../hooks/useApi';
import { api } from '../../lib/api';
import { useToast } from '../../context/ToastContext';
import { dateTime, num } from '../../lib/format';
import { PanelLoading } from '../../components/panel/PanelLoading'; // spinner on desktop, skeleton in the admin app

const AUDIENCE = { all: 'All', users: 'Customers', vendors: 'Vendors' };
const EMPTY = { title: '', audience: 'all', message: '' };

/** Admin → Broadcast notification (master only): one message to every customer and/or vendor. */
export function BroadcastNotification() {
  const toast = useToast();
  const { data, loading, error, reload, setData } = useApi(() => api.get('/admin/broadcasts'), []);
  const [form, setForm] = useState(EMPTY);
  const [confirm, setConfirm] = useState(false);
  const [del, setDel] = useState(null);
  const [busy, setBusy] = useState(false);
  const sending = data?.items.some((b) => b.status === 'sending');

  // delivery runs in the background: refresh until it has finished
  useEffect(() => {
    if (!sending) return undefined;
    const timer = setInterval(() => api.get('/admin/broadcasts').then(({ data: next }) => setData(next)).catch(() => {}), 2000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sending]);

  if (loading && !data) return <PanelLoading kind="form" />;
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  const { items, sizes, pushReady } = data;
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const ready = form.title.trim().length >= 3 && form.message.trim().length >= 3;
  const reach = sizes[form.audience];

  const send = async () => {
    setBusy(true);
    try {
      const { message } = await api.post('/admin/broadcasts', form);
      toast.success(message);
      setForm(EMPTY);
      await reload();
    } catch (e) { toast.error(e); } finally { setBusy(false); setConfirm(false); }
  };
  const remove = async () => {
    try { const { message } = await api.del(`/admin/broadcasts/${del._id}`); toast.success(message); await reload(); } catch (e) { toast.error(e); }
    setDel(null);
  };

  return (
    <div>
      <PageHeader title="Broadcast notification" subtitle="Send one message to your customers, your vendors, or both." />
      {!pushReady && <Alert tone="warning" className="mb-4">Phone / browser push isn’t set up, so messages appear only in each person’s notification list.</Alert>}

      <div className="grid items-start gap-6 xl:grid-cols-[400px_minmax(0,1fr)]">
        <form className="card card-pad space-y-4" onSubmit={(e) => { e.preventDefault(); if (ready && reach) setConfirm(true); }}>
          <h2 className="font-extrabold">Send broadcast</h2>
          <Input label="Title" maxLength={80} placeholder="Enter notification title" value={form.title} onChange={(e) => set({ title: e.target.value })} />
          <Select label="Target type" value={form.audience} onChange={(e) => set({ audience: e.target.value })} options={Object.entries(AUDIENCE).map(([value, label]) => ({ value, label: `${label} (${num(sizes[value])})` }))} />
          <Textarea label="Message" rows={5} maxLength={500} placeholder="Enter notification message" value={form.message} onChange={(e) => set({ message: e.target.value })} hint={`${form.message.length}/500`} />
          {ready && (
            <div className="rounded-brand border border-line bg-surface p-3" aria-label="Preview">
              <p className="flex items-center gap-2 text-sm font-bold"><Bell size={15} className="text-primary" />{form.title}</p>
              <p className="mt-1 whitespace-pre-line text-sm text-muted">{form.message}</p>
            </div>
          )}
          <Button type="submit" block icon={Send} loading={busy} disabled={!ready || !reach}>Send broadcast</Button>
          {!reach && <p className="text-xs text-danger">Nobody to send to in this group yet.</p>}
        </form>

        <section className="card">
          <h2 className="border-b border-line px-5 py-4 font-extrabold">Broadcast history</h2>
          {!items.length ? <EmptyState icon={Bell} title="No broadcast notifications found" /> : (
            <ul className="divide-y divide-line">
              {items.map((b) => (
                <li key={b._id} className="flex items-start gap-3 px-5 py-4">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2"><span className="font-bold">{b.title}</span><Badge tone="primary">{AUDIENCE[b.audience]}</Badge>
                      {b.status === 'sending' && <Badge tone="warning">Sending…</Badge>}{b.status === 'failed' && <Badge tone="danger">Failed</Badge>}{b.status === 'sent' && <Badge tone="success">Sent</Badge>}
                    </p>
                    <p className="mt-1 whitespace-pre-line break-words text-sm text-muted">{b.message}</p>
                    <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                      <span>{dateTime(b.createdAt)}</span><span>by {b.sentBy}</span>
                      <span className="inline-flex items-center gap-1"><Users size={12} />{num(b.users)} customers</span>
                      <span className="inline-flex items-center gap-1"><Store size={12} />{num(b.vendors)} vendors</span>
                      <span>{num(b.pushed)} push delivered{b.pushFailed ? `, ${num(b.pushFailed)} failed` : ''}</span>
                    </p>
                    {b.error && <p className="mt-1 text-xs font-semibold text-danger">{b.error}</p>}
                  </div>
                  <IconButton icon={Trash2} label={`Delete ${b.title}`} className="hover:text-danger" onClick={() => setDel(b)} />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} loading={busy} tone="primary" confirmLabel="Send now" onConfirm={send}
        title={`Send to ${num(reach)} ${form.audience === 'all' ? 'people' : AUDIENCE[form.audience].toLowerCase()}?`} message="They are notified right away. A message already shown on a phone can’t be taken back." />
      <ConfirmDialog open={Boolean(del)} onClose={() => setDel(null)} confirmLabel="Delete" title="Delete this broadcast?" message="It is removed from everyone’s notification list. Pushes already shown on phones stay there." onConfirm={remove} />
    </div>
  );
}
