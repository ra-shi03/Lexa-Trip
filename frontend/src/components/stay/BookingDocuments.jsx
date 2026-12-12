import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { Button } from '../ui';
import { api } from '../../lib/api';
import { dateTime } from '../../lib/format';
import { useToast } from '../../context/ToastContext';

/** Same rule as the server: stays, buses and flights, once confirmed (also after a later cancellation) */
export const hasDocuments = (b) => ['hotel', 'bus', 'flight'].includes(b?.type)
  && (['confirmed', 'checked_in', 'checked_out', 'completed'].includes(b.status) || (b.status === 'cancelled' && Boolean(b.statusHistory?.some((h) => h.status === 'confirmed'))));

/** Downloads one server-made PDF (`url` needs the signed-in session) */
export function DocumentButton({ url, params, filename, children, ...rest }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const get = async () => {
    setBusy(true);
    try { await api.download(url, params, filename); } catch { toast.error('Could not download the PDF. Please try again.'); } finally { setBusy(false); }
  };
  return <Button variant="outline" icon={Download} loading={busy} onClick={get} {...rest}>{children}</Button>;
}

/** The hotel voucher with its earlier versions, for the vendor panel and the master admin */
export function HotelVoucher({ apiBase, booking: b }) {
  const url = `${apiBase}/bookings/${b._id}/documents/hotel-voucher`;
  const [versions, setVersions] = useState([]);
  const load = () => api.get(`${url}/versions`).then(({ data }) => setVersions(data)).catch(() => {});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [url, b.status, b.paymentStatus]);
  return (
    <div>
      <DocumentButton size="sm" url={url} filename={`Vendor-voucher-${b.bookingCode}.pdf`} onClickCapture={() => setTimeout(load, 2500)}>Hotel voucher</DocumentButton>
      {versions.length > 1 && (
        <ul className="mt-2 space-y-1 text-xs text-muted">
          {versions.slice(1).map((v) => (
            <li key={v._id} className="flex items-center gap-2">
              Version {v.version} · {dateTime(v.createdAt)}
              <DocumentButton size="xs" variant="ghost" url={url} params={{ version: v.version }} filename={`Vendor-voucher-${b.bookingCode}-v${v.version}.pdf`}>Download</DocumentButton>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
