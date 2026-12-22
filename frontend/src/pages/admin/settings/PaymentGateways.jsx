import { useState } from 'react';
import { Save, Copy } from 'lucide-react';
import { PageHeader, Button, Input, Select, Toggle, Alert, Badge, PageLoader, ErrorState } from '../../../components/ui';
import { useApi } from '../../../hooks/useApi';
import { api } from '../../../lib/api';
import { useSettings } from '../../../context/SettingsContext';
import { useToast } from '../../../context/ToastContext';

const HELP = {
  razorpay: 'Razorpay Dashboard → Account & Settings → API keys. Webhook: Settings → Webhooks, event payment.captured and payment.failed.',
  phonepe: 'PhonePe Business dashboard → Developer settings → API keys. Webhook: add the address below with the username and password saved here.',
};

function GatewayCard({ g, enabled, onToggle, values, onValue, webhook }) {
  const copy = () => navigator.clipboard?.writeText(webhook);
  return (
    <section className="card card-pad space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h2 className="text-lg font-extrabold">{g.label}</h2>
          <Badge tone={g.showing ? 'success' : enabled ? 'warning' : 'neutral'}>{g.showing ? 'Showing to guests' : enabled ? 'On, but keys missing' : 'Off'}</Badge>
        </div>
        <Toggle checked={enabled} onChange={onToggle} label={enabled ? 'On' : 'Off'} />
      </div>
      <p className="text-sm text-muted">{HELP[g.id]}</p>
      <div className="grid gap-4 md:grid-cols-2">
        {g.fields.map((f) => {
          const common = { label: f.label, hint: f.hint, name: f.key, value: values[f.key] ?? f.value ?? '', onChange: (e) => onValue(f.key, e.target.value), autoComplete: 'off', spellCheck: false };
          return f.type === 'select'
            ? <Select key={f.key} {...common} options={f.options} />
            : <Input key={f.key} {...common} type={f.secret ? 'password' : 'text'} autoComplete={f.secret ? 'new-password' : 'off'} placeholder={f.secret ? (f.source === 'unset' ? 'Not set' : '••••••••  saved (type to replace)') : 'Not set'} />;
        })}
      </div>
      <div className="flex items-center gap-2 rounded-brand bg-surface px-3 py-2 text-xs">
        <span className="font-bold">Webhook address</span>
        <code className="min-w-0 flex-1 truncate">{webhook}</code>
        <button type="button" onClick={copy} className="inline-flex items-center gap-1 font-bold text-primary"><Copy size={12} /> Copy</button>
      </div>
    </section>
  );
}

/** Admin → Developer → Payment gateways (master only): switch Razorpay / PhonePe on or off and keep their keys. */
export function PaymentGatewaySettings() {
  const toast = useToast();
  const { reload: reloadPublic } = useSettings();
  const { data, error, reload, setData } = useApi(() => api.get('/admin/payment-gateways'), []);
  const [enabled, setEnabled] = useState({});
  const [values, setValues] = useState({});
  const [busy, setBusy] = useState(false);

  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return <PageLoader />;

  const isOn = (g) => enabled[g.id] ?? g.enabled;
  const dirty = Object.keys(enabled).length > 0 || Object.values(values).some((v) => String(v).trim());
  const save = async () => {
    setBusy(true);
    try {
      const res = await api.put('/admin/payment-gateways', { enabled, values });
      setData(res.data);
      setEnabled({});
      setValues({});
      reloadPublic();
      toast.success('Saved. Guests see the change now.');
    } catch (e) { if (!e.silent) toast.error(e); } finally { setBusy(false); }
  };

  const showing = data.gateways.filter((g) => g.showing);
  return (
    <form onSubmit={(e) => e.preventDefault()} autoComplete="off" className="space-y-5">
      <PageHeader title="Payment gateways" subtitle="Choose which gateways guests can pay with, and keep their keys here" />
      {data.sandbox && <Alert tone="info" title="Sandbox payments">No gateway has keys yet, so guests pay with the test sandbox (no real money).</Alert>}
      {!data.sandbox && !showing.length && <Alert tone="danger" title="Guests cannot pay online right now">Switch on at least one gateway that has its keys saved.</Alert>}
      {showing.length > 1 && <Alert tone="success">Both gateways are on: guests choose Razorpay or PhonePe at payment. Switch one off if it stops working.</Alert>}
      <div className="grid gap-5 xl:grid-cols-2">
        {data.gateways.map((g) => (
          <GatewayCard key={g.id} g={g} enabled={isOn(g)} onToggle={(v) => setEnabled((e) => ({ ...e, [g.id]: v }))} values={values} onValue={(k, v) => setValues((s) => ({ ...s, [k]: v }))} webhook={data.webhooks[g.id]} />
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button icon={Save} loading={busy} disabled={!dirty} onClick={save}>Save</Button>
        <p className="text-sm text-muted">Keys are stored encrypted and also appear under Env management. Leave a key box empty to keep what is saved.</p>
      </div>
    </form>
  );
}
