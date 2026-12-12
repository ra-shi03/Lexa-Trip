import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Booking from '../../models/Booking.js';
import BookingDocument from '../../models/BookingDocument.js';
import { env } from '../../config/env.js';
import { getSettings } from '../settings.service.js';
import { storePrivate, readPrivateFile, removePrivateFile } from '../privateStorage.service.js';
import { snapshotFinancials } from './snapshot.js';
import { documentContent } from './content.js';
import { renderPdf } from './pdf.js';
import { safeEqual } from '../../utils/safeEqual.js';
import { ApiError } from '../../utils/ApiError.js';

export const FILE_PREFIX = { customer_voucher: 'Voucher', vendor_voucher: 'Vendor-voucher', invoice: 'Invoice' };
const AFTER_CONFIRM = ['confirmed', 'checked_in', 'checked_out', 'completed'];
const LINK_HOURS = 24;

/** Stays, buses and flights, once confirmed (and afterwards, including a later cancellation) */
export function hasDocuments(b) {
  if (!['hotel', 'bus', 'flight'].includes(b?.type)) return false;
  return AFTER_CONFIRM.includes(b.status) || (b.status === 'cancelled' && b.statusHistory?.some((h) => h.status === 'confirmed'));
}

const load = (id) => Booking.findById(id).select('+financials +supplierTrail').populate({ path: 'property', select: 'name address contact checkInTime checkOutTime cancellationPolicy houseRules petPolicy childPolicy', populate: { path: 'address.state', select: 'name country' } }).lean();

async function write(content, version) {
  const buffer = await renderPdf(content, { version });
  const tmp = path.join(os.tmpdir(), `lt-doc-${crypto.randomBytes(8).toString('hex')}.pdf`);
  await fs.promises.writeFile(tmp, buffer, { mode: 0o600 });
  try {
    return { buffer, file: await storePrivate({ filename: path.basename(tmp), path: tmp, mimetype: 'application/pdf' }) };
  } finally {
    await fs.promises.rm(tmp, { force: true });
  }
}

/** The up-to-date document, generating a new version when what it says has changed. */
export async function currentDocument(bookingId, kind) {
  if (!FILE_PREFIX[kind]) throw ApiError.notFound('Unknown document');
  let booking = await load(bookingId);
  if (!booking) throw ApiError.notFound('Booking not found');
  if (!hasDocuments(booking)) throw ApiError.conflict('This document is available once the booking is confirmed');
  if (booking.type !== 'hotel' && kind === 'vendor_voucher') throw ApiError.notFound('Unknown document'); // buses and flights have no hotel
  // stays confirmed before this record existed: copy it now (not for cancelled ones, whose commission was reduced)
  if (booking.type === 'hotel' && !booking.financials?.resolvedAt && booking.status !== 'cancelled') {
    await snapshotFinancials(booking._id);
    booking = await load(bookingId);
  }
  const content = documentContent(kind, booking, await getSettings());
  const fingerprint = crypto.createHash('sha256').update(JSON.stringify(content)).digest('hex');
  const latest = await BookingDocument.findOne({ booking: booking._id, kind }).sort({ version: -1 });
  const result = (doc, buffer) => ({ doc, buffer, fileName: `${FILE_PREFIX[kind]}-${booking.bookingCode}-v${doc.version}.pdf` });

  if (latest?.fingerprint === fingerprint) {
    try {
      return result(latest, await readPrivateFile(latest.file));
    } catch { // the file is gone (e.g. another server's disk): make it again under the same version
      const { buffer, file } = await write(content, latest.version);
      latest.file = file;
      await latest.save();
      return result(latest, buffer);
    }
  }
  const version = (latest?.version || 0) + 1;
  const { buffer, file } = await write(content, version);
  try {
    return result(await BookingDocument.create({ booking: booking._id, kind, version, fingerprint, file }), buffer);
  } catch (e) {
    if (e.code !== 11000) throw e;
    await removePrivateFile(file); // another request made this version first
    return currentDocument(bookingId, kind);
  }
}

/** An earlier version, exactly as it was issued */
export async function storedDocument(booking, kind, version) {
  const doc = await BookingDocument.findOne({ booking: booking._id, kind, version: Number(version) || 0 });
  if (!doc) throw ApiError.notFound('Document not found');
  return { doc, buffer: await readPrivateFile(doc.file), fileName: `${FILE_PREFIX[kind]}-${booking.bookingCode}-v${doc.version}.pdf` };
}

export const versionsOf = (bookingId, kind) => BookingDocument.find({ booking: bookingId, kind }).select('kind version createdAt').sort({ version: -1 }).lean();

const sign = (id, exp) => crypto.createHmac('sha256', env.jwtSecret).update(`document:${id}:${exp}`).digest('hex');

/** A link the WhatsApp provider can fetch without logging in; it stops working after a day. */
export function signedUrl({ doc, fileName }) {
  const exp = Math.floor(Date.now() / 1000) + LINK_HOURS * 3600;
  return `${env.messaging.publicUrl}/api/v1/public/documents/${doc._id}/${fileName}?exp=${exp}&sig=${sign(doc._id, exp)}`;
}

export async function fromSignedLink(id, { exp, sig }) {
  if (!(Number(exp) > Date.now() / 1000) || !safeEqual(sig, sign(id, Number(exp)))) throw ApiError.forbidden('This link has expired');
  const doc = /^[a-f0-9]{24}$/.test(id) ? await BookingDocument.findById(id) : null;
  if (!doc) throw ApiError.notFound('Document not found');
  return readPrivateFile(doc.file);
}

export function sendPdf(res, { buffer, fileName = 'document.pdf' }) {
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${fileName}"`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
  res.send(buffer);
}
