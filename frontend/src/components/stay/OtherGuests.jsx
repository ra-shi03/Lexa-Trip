import { Input, Select } from '../ui';

const TITLES = [{ value: '', label: 'Choose' }, { value: 'Mr', label: 'Mr' }, { value: 'Mrs', label: 'Mrs' }, { value: 'Ms', label: 'Ms' }];

/** Names of the other adults — asked only for hotels (from the hotel API) that need every adult at booking time */
export function OtherGuests({ count, value, onChange }) {
  if (count < 1) return null;
  const set = (i, patch) => onChange(Array.from({ length: count }, (_, n) => ({ ...value[n], ...(n === i ? patch : {}) })));
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">This hotel needs the name of every adult, as on their photo ID.</p>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="grid grid-cols-[110px_1fr] gap-3">
          <Select label="Title" required value={value[i]?.title || ''} onChange={(e) => set(i, { title: e.target.value || undefined })} options={TITLES} />
          <Input label={`Adult ${i + 2}: first and last name`} required maxLength={60} value={value[i]?.name || ''} onChange={(e) => set(i, { name: e.target.value })} />
        </div>
      ))}
    </div>
  );
}
