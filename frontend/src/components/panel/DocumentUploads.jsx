import { useState } from 'react';
import { Upload, RefreshCw, Loader2, FileQuestion } from 'lucide-react';
import { Badge } from '../ui';
import { DocumentCard, DOCUMENT_LABELS } from './DocumentCard';
import { api } from '../../lib/api';
import { useToast } from '../../context/ToastContext';
import { cx } from '../../lib/format';

// Required ones first (the same two the server asks for in services/vendorOnboarding.service.js)
const SLOTS = [
  ['pan', 'Photo of the PAN card'],
  ['id_proof', 'Aadhaar, passport, voter ID or driving licence'],
  ['gst_certificate', 'If your business has a GSTIN'],
  ['trade_licence', 'Licence to run the business'],
  ['property_proof', 'Ownership paper or lease agreement'],
  ['cancelled_cheque', 'Helps verify your bank account'],
];
const REQUIRED = ['pan', 'id_proof'];
const ACCEPT = 'image/jpeg,image/png,image/webp,application/pdf';
const MAX_MB = 10;

/** One box per document: tap or drop a file to upload, preview what is there, replace it */
export function DocumentUploads({ documents = [], locked, onUploaded }) {
  const toast = useToast();
  const [busy, setBusy] = useState({});
  const [over, setOver] = useState(null);

  const upload = async (type, file) => {
    if (!file) return;
    if (!ACCEPT.split(',').includes(file.type)) { toast.error('Upload a JPG, PNG, WebP or PDF file'); return; }
    if (file.size > MAX_MB * 1024 * 1024) { toast.error(`The file is larger than ${MAX_MB} MB`); return; }
    const body = new FormData();
    body.append('type', type); // before the file, so the server has it while reading the upload
    body.append('file', file);
    setBusy((b) => ({ ...b, [type]: true }));
    try {
      await api.upload('/vendor/documents', body);
      toast.success(`${DOCUMENT_LABELS[type]} uploaded`);
      await onUploaded();
    } catch (e) { toast.error(e); } finally { setBusy((b) => ({ ...b, [type]: false })); }
  };

  const picker = (type) => (
    <input type="file" className="sr-only" accept={ACCEPT} disabled={busy[type]} aria-label={`Upload ${DOCUMENT_LABELS[type]}`}
      onChange={(e) => { upload(type, e.target.files[0]); e.target.value = ''; }} />
  );
  const drop = (type) => ({
    onDragOver: (e) => { e.preventDefault(); setOver(type); },
    onDragLeave: () => setOver(null),
    onDrop: (e) => { e.preventDefault(); setOver(null); upload(type, e.dataTransfer.files[0]); },
  });

  const done = REQUIRED.filter((t) => documents.some((d) => d.type === t && d.status !== 'rejected')).length;

  return (
    <div className="max-w-3xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted">JPG, PNG, WebP or PDF, up to {MAX_MB} MB. Only you and LexaTrip’s team can open these files.</p>
        <Badge tone={done === REQUIRED.length ? 'success' : 'warning'}>{done} of {REQUIRED.length} required uploaded</Badge>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {SLOTS.map(([type, help]) => {
          const doc = documents.find((d) => d.type === type);
          // after approval only a document the admin rejected can be sent again
          const canUpload = !locked || doc?.status === 'rejected';
          const tag = REQUIRED.includes(type) ? <span className="text-xs font-bold text-danger">Required</span> : <span className="text-xs font-semibold text-muted">Optional</span>;

          if (doc) {
            return (
              <div key={type} {...(canUpload && drop(type))} className={cx('rounded-brand', over === type && 'ring-2 ring-primary')}>
                <DocumentCard doc={doc} fileUrl={`/vendor/documents/${doc._id}/file`} actions={canUpload && (
                  <label className="btn btn-outline btn-sm btn-block mt-2 cursor-pointer focus-within:ring-2 focus-within:ring-primary">
                    {busy[type] ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />}
                    {doc.status === 'rejected' ? 'Upload again' : 'Replace'}
                    {picker(type)}
                  </label>
                )} />
              </div>
            );
          }

          const Box = canUpload ? 'label' : 'div';
          return (
            <Box key={type} {...(canUpload && drop(type))}
              className={cx('flex min-h-56 flex-col items-center justify-center gap-2 rounded-brand border-2 border-dashed border-line bg-card p-4 text-center',
                canUpload && 'cursor-pointer transition hover:border-primary hover:bg-primary-soft focus-within:border-primary', over === type && 'border-primary bg-primary-soft')}>
              <span className="grid h-12 w-12 place-items-center rounded-full bg-primary-soft text-primary">
                {busy[type] ? <Loader2 size={22} className="spin" /> : canUpload ? <Upload size={22} /> : <FileQuestion size={22} />}
              </span>
              <span className="text-sm font-bold">{DOCUMENT_LABELS[type]}</span>
              <span className="text-xs text-muted">{help}</span>
              {tag}
              <span className="text-xs font-bold text-primary">{busy[type] ? 'Uploading…' : canUpload ? 'Upload photo or PDF' : 'Not uploaded'}</span>
              {canUpload && picker(type)}
            </Box>
          );
        })}
      </div>
    </div>
  );
}
