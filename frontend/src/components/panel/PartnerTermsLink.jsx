import { FileText } from 'lucide-react';
import { useSettings } from '../../context/SettingsContext';
import { API_BASE } from '../../lib/api';
import { cx } from '../../lib/format';

/** Link to the partner terms PDF from Admin → Business setup. Renders nothing until one is uploaded. */
export function PartnerTermsLink({ className }) {
  const { partnerTerms } = useSettings();
  if (!partnerTerms?.available) return null;
  return (
    <a href={`${API_BASE}/public/partner-terms`} target="_blank" rel="noreferrer" className={cx('inline-flex items-center gap-1.5 text-sm font-semibold text-primary', className)}>
      <FileText size={15} />Read the partner terms (PDF)
    </a>
  );
}
