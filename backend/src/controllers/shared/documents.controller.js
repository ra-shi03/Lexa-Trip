import Booking from '../../models/Booking.js';
import { currentDocument, storedDocument, versionsOf, fromSignedLink, sendPdf } from '../../services/documents/documents.service.js';
import { ok } from '../../utils/response.js';
import { ApiError } from '../../utils/ApiError.js';

/** URL name → document kind */
const KINDS = { voucher: 'customer_voucher', 'hotel-voucher': 'vendor_voucher', invoice: 'invoice' };
/** Who may open what. Hotel vouchers show commission: the hotel itself and the master admin only. */
const ALLOWED = { user: () => ['voucher', 'invoice'], vendor: () => ['hotel-voucher'], admin: (req) => (req.admin.role === 'master' ? ['voucher', 'invoice', 'hotel-voucher'] : ['voucher', 'invoice']) };
const OWNER = { user: (req) => ({ user: req.user._id }), vendor: (req) => ({ vendor: req.vendor._id }), admin: () => ({}) };

async function resolve(mode, req) {
  const { kind } = req.params;
  if (!ALLOWED[mode](req).includes(kind)) throw ApiError.forbidden();
  const booking = await Booking.findOne({ _id: req.params.bookingId || req.params.id, ...OWNER[mode](req) }).select('bookingCode').lean();
  if (!booking) throw ApiError.notFound('Booking not found');
  return { booking, kind: KINDS[kind] };
}

export const documentHandlers = (mode) => ({
  async download(req, res) {
    const { booking, kind } = await resolve(mode, req);
    sendPdf(res, req.query.version ? await storedDocument(booking, kind, req.query.version) : await currentDocument(booking._id, kind));
  },
  async versions(req, res) {
    const { booking, kind } = await resolve(mode, req);
    ok(res, await versionsOf(booking._id, kind));
  },
});

export async function signedDocument(req, res) {
  sendPdf(res, { buffer: await fromSignedLink(req.params.documentId, req.query) });
}
