import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Save, PlugZap, ListRestart } from 'lucide-react';
import { PageHeader, Button, Input, Select, Alert, Badge, ErrorState } from '../../../components/ui';
import { useApi } from '../../../hooks/useApi';
import { api } from '../../../lib/api';
import { useSettings } from '../../../context/SettingsContext';
import { useToast } from '../../../context/ToastContext';
import { PanelLoading } from '../../../components/panel/PanelLoading'; // spinner on desktop, skeleton in the admin app

/** Admin → Developer → AI model (master only): which company and model answers as the assistant. */
export function AiSettings() {
  const toast = useToast();
  const { reload: reloadPublic } = useSettings();
  const { data, error, reload, setData } = useApi(() => api.get('/admin/ai'), []);
  const [form, setForm] = useState(null);
  const [models, setModels] = useState([]);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState('');

  useEffect(() => {
    if (data && !form) setForm({ provider: data.provider, model: data.model, assistantName: data.assistantName, key: '' });
  }, [data, form]);

  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  if (!data || !form) return <PanelLoading kind="form" />;

  const provider = data.providers.find((p) => p.id === form.provider); // undefined = switched off
  const set = (patch) => { setForm((f) => ({ ...f, ...patch })); setResult(null); };
  const pickProvider = (id) => {
    const next = data.providers.find((p) => p.id === id);
    // a model belongs to one company: go back to the saved one, or that company's usual one
    set({ provider: id, model: id === data.provider ? data.model : next?.defaultModel || '', key: '' });
    setModels([]);
  };
  const canAsk = Boolean(provider && (form.key.trim() || provider.keySet));

  const run = async (name, fn) => {
    setBusy(name);
    try { await fn(); } catch (e) { if (!e.silent) setResult({ tone: 'danger', text: e.message }); } finally { setBusy(''); }
  };
  const body = () => ({ provider: form.provider, model: form.model, key: form.key.trim() || undefined });
  const loadModels = () => run('models', async () => {
    const { data: list } = await api.post('/admin/ai/models', body());
    setModels(list);
    setResult({ tone: 'success', text: `${list.length} models found. Choose one from the Model box.` });
  });
  const test = () => run('test', async () => {
    const { data: out } = await api.post('/admin/ai/test', body());
    setResult({ tone: 'success', text: `Working (${(out.ms / 1000).toFixed(1)} s). The model replied: “${out.reply}”` });
  });
  const save = () => run('save', async () => {
    const res = await api.put('/admin/ai', { ...form, key: form.key.trim() || undefined });
    setData(res.data);
    setForm({ provider: res.data.provider, model: res.data.model, assistantName: res.data.assistantName, key: '' });
    setResult(null);
    reloadPublic();
    toast.success('Saved');
  });

  return (
    <form onSubmit={(e) => e.preventDefault()} autoComplete="off">
      <PageHeader
        title="AI model"
        subtitle="Which AI answers in chat, smart search, trip planner, review summaries and the SEO writer"
        actions={<Badge tone={data.working ? 'success' : 'warning'}>{data.working ? 'AI is on' : 'Basic replies only'}</Badge>}
      />
      <div className="card card-pad max-w-2xl space-y-4">
        <Input label="Assistant name" value={form.assistantName} maxLength={40} onChange={(e) => set({ assistantName: e.target.value })} />
        <Select label="AI company" value={form.provider} onChange={(e) => pickProvider(e.target.value)} options={[...data.providers.map((p) => ({ value: p.id, label: p.label })), { value: 'none', label: 'Off (basic replies only)' }]} />
        {provider && (
          <>
            <Input
              label={`${provider.label} API key`}
              type="password"
              name="ai-key"
              autoComplete="new-password"
              value={form.key}
              onChange={(e) => set({ key: e.target.value })}
              placeholder={provider.keySet ? '••••••••  saved (type to replace)' : 'Paste the key'}
              hint={provider.keySource === 'env' ? 'Now read from the server’s .env file' : 'Stored encrypted, also listed under Env management'}
            />
            <div className="flex flex-wrap items-end gap-3">
              <Input className="min-w-0 flex-1 basis-60" label="Model" list="ai-models" value={form.model} onChange={(e) => set({ model: e.target.value })} placeholder="Load the list, or type a model name" />
              <datalist id="ai-models">{models.map((m) => <option key={m} value={m} />)}</datalist>
              <Button variant="outline" icon={ListRestart} loading={busy === 'models'} disabled={!canAsk} onClick={loadModels}>Load models</Button>
            </div>
          </>
        )}
        {result && <Alert tone={result.tone}>{result.text}</Alert>}
        <div className="flex flex-wrap gap-3 border-t border-line pt-4">
          <Button icon={Save} loading={busy === 'save'} disabled={Boolean(provider) && !form.model.trim()} onClick={save}>Save</Button>
          {provider && <Button variant="outline" icon={PlugZap} loading={busy === 'test'} disabled={!canAsk || !form.model.trim()} onClick={test}>Test this model</Button>}
        </div>
        <p className="text-sm text-muted">Test before you save: a test sends one short question and is charged by the AI company. If the AI fails, guests still get basic replies. Switch single AI features on or off in <Link to="/admin/settings/toggles" className="font-bold text-primary">Toggle management</Link>.</p>
      </div>
    </form>
  );
}
