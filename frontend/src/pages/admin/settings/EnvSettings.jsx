import { Fragment, useState } from 'react';
import { Save, Info, RotateCcw } from 'lucide-react';
import { PageHeader, Button, Input, Select, Textarea, Badge, ConfirmDialog, ErrorState } from '../../../components/ui';
import { useApi } from '../../../hooks/useApi';
import { api } from '../../../lib/api';
import { useToast } from '../../../context/ToastContext';
import { PanelLoading } from '../../../components/panel/PanelLoading'; // spinner on desktop, skeleton in the admin app

const SOURCE = { panel: ['Set here', 'primary'], env: ['From .env', 'neutral'], unset: ['Not set', 'neutral'] };

function EnvField({ field, value, onChange, onReset }) {
  const [label, tone] = SOURCE[field.source];
  const common = {
    label: field.label,
    value: value ?? field.value,
    onChange: (e) => onChange(e.target.value),
    hint: field.unreadable ? 'The saved value can no longer be read. Enter it again.' : field.hint,
    name: field.key,
    autoComplete: 'off',
    spellCheck: false,
  };
  const secretHint = field.source === 'unset' ? 'Not set' : '••••••••  saved (type to replace)';

  let control;
  if (field.type === 'select') control = <Select {...common} placeholder="Not set" options={field.options} />;
  else if (field.type === 'textarea') control = <Textarea {...common} rows={3} placeholder={field.secret ? secretHint : ''} />;
  // "new-password" stops the browser from filling the admin's own password into a key field
  else control = <Input {...common} type={field.secret ? 'password' : field.type === 'number' ? 'number' : 'text'} autoComplete={field.secret ? 'new-password' : 'off'} placeholder={field.secret ? secretHint : 'Not set'} />;

  return (
    <div className={field.type === 'textarea' ? 'md:col-span-2 xl:col-span-3' : undefined}>
      {control}
      <div className="mt-1 flex items-center gap-2">
        <Badge tone={tone}>{label}</Badge>
        <code className="truncate text-[11px] text-muted">{field.key}</code>
        {(field.source === 'panel' || field.unreadable) && (
          <button type="button" onClick={onReset} className="ml-auto inline-flex items-center gap-1 text-xs font-bold text-primary hover:underline"><RotateCcw size={12} /> Reset</button>
        )}
      </div>
    </div>
  );
}

/** Admin → Developer → Env management (master only). */
export function EnvSettings() {
  const toast = useToast();
  const { data: groups, error, reload, setData } = useApi(() => api.get('/admin/env'), []);
  const [changes, setChanges] = useState({});
  const [confirm, setConfirm] = useState(null); // 'save' | field to reset
  const [busy, setBusy] = useState(false);

  if (error && !groups) return <ErrorState error={error} onRetry={reload} />;
  if (!groups) return <PanelLoading kind="form" />;

  const fields = groups.flatMap((g) => g.fields);
  // only what was really changed is sent; an empty box means "leave as it is"
  const values = Object.fromEntries(Object.entries(changes).filter(([key, v]) => v.trim() !== '' && v !== fields.find((f) => f.key === key)?.value));
  const names = Object.keys(values).map((key) => fields.find((f) => f.key === key)?.label);

  const run = async () => {
    setBusy(true);
    try {
      if (confirm === 'save') {
        const res = await api.put('/admin/env', { values });
        setData(res.data);
        setChanges({});
        toast.success('Saved');
      } else {
        const res = await api.del(`/admin/env/${confirm.key}`);
        setData(res.data);
        setChanges(({ [confirm.key]: _, ...rest }) => rest);
        toast.success('Using the .env value again');
      }
      setConfirm(null);
    } catch (e) {
      setConfirm(null);
      if (!e.silent) toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  const save = <Button icon={Save} disabled={!names.length} onClick={() => setConfirm('save')}>Save settings</Button>;

  return (
    <form onSubmit={(e) => e.preventDefault()} autoComplete="off">
      <PageHeader title="Env management" subtitle="Server keys and settings. A value saved here wins over the server’s .env file." actions={save} />

      <div className="card card-pad mb-6 flex gap-3">
        <Info size={20} className="mt-0.5 flex-none text-primary" />
        <ul className="list-disc space-y-1 pl-4 text-sm text-muted">
          <li>Values saved here are stored encrypted. Saved keys and passwords are never shown again.</li>
          <li>Leave a box as it is to keep it. <b>Reset</b> removes your value and uses the .env file again.</li>
          <li>Only on the server (.env): backend address, map key, database, login secret, port and allowed websites.</li>
          <li>A wrong value can stop payments, messages or logins. Change one thing at a time and test it.</li>
        </ul>
      </div>

      <div className="space-y-5">
        {groups.map((g) => (
          <section key={g.title} className="card card-pad">
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <h2 className="font-extrabold">{g.title}</h2>
              {g.status && <Badge tone={g.status.tone}>{g.status.label}</Badge>}
            </div>
            {g.note && <p className="-mt-2 mb-4 max-w-3xl text-sm text-muted">{g.note}</p>}
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {g.fields.map((f) => (
                <Fragment key={f.key}>
                  {f.heading && <p className="border-t border-line pt-4 text-xs font-extrabold uppercase tracking-wide text-muted md:col-span-2 xl:col-span-3">{f.heading}</p>}
                  <EnvField field={f} value={changes[f.key]} onChange={(v) => setChanges((c) => ({ ...c, [f.key]: v }))} onReset={() => setConfirm(f)} />
                </Fragment>
              ))}
            </div>
          </section>
        ))}
      </div>
      <div className="mt-5 flex justify-end">{save}</div>

      <ConfirmDialog
        open={Boolean(confirm)}
        onClose={() => setConfirm(null)}
        onConfirm={run}
        loading={busy}
        tone="primary"
        title={confirm === 'save' ? 'Save these settings?' : `Reset ${confirm?.label || ''}?`}
        message={confirm === 'save' ? `${names.join(', ')} — used by the live server straight away.` : 'Your saved value is removed and the .env value is used.'}
        confirmLabel={confirm === 'save' ? 'Save' : 'Reset'}
      />
    </form>
  );
}
