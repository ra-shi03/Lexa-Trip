import { useState } from 'react';
import { Check } from 'lucide-react';
import { Modal } from '@/components/ui';
import { LANGUAGES, currentLanguage, setLanguage } from '@/lib/i18n';
import { useToast } from '@/context/ToastContext';

/** The apps' language button. `children(open, languageName)` draws the trigger to suit the screen it sits on. */
export function LanguagePicker({ children }) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState('');
  const toast = useToast();
  const current = currentLanguage();

  const choose = async (code) => {
    if (code === current) { setOpen(false); return; }
    setSaving(code);
    try { await setLanguage(code); }
    catch (e) { setSaving(''); if (!e.silent) toast.error(e); }
  };

  return (
    <>
      {children(() => setOpen(true), <span translate="no">{LANGUAGES.find((l) => l.code === current).name}</span>)}
      <Modal open={open} onClose={() => setOpen(false)} title="Choose language" size="sm">
        <div className="grid grid-cols-2 gap-2.5" translate="no">
          {LANGUAGES.map((l) => (
            <button key={l.code} type="button" disabled={Boolean(saving)} onClick={() => choose(l.code)} className={`flex h-12 items-center justify-between rounded-2xl border px-4 text-[15px] font-semibold text-ink transition active:scale-95 disabled:opacity-60 ${l.code === current ? 'border-primary bg-primary-soft' : 'border-line bg-card'}`}>
              {l.name}
              {l.code === current && <Check size={17} className="text-primary" />}
            </button>
          ))}
        </div>
      </Modal>
    </>
  );
}
