import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import sharp from 'sharp';
import { UPLOAD_DIR } from '../storage.service.js';

const NAVY = '#14213D';
const ORANGE = '#F26B1D';
const MUTED = '#5B6478';
const LINE = '#E6E8EE';

// the built-in PDF font has Western characters only; anything else would print as rubbish
const safe = (v) => String(v ?? '').replace(/[^\n\x20-\x7E -ÿ–—‘’“”•…]/g, '?');

const logos = new Map();
/** PNG bytes of the brand logo (uploads are WebP, which PDFs can't hold); null if it can't be read */
async function logo(url) {
  if (!url) return null;
  if (logos.has(url)) return logos.get(url);
  try {
    let raw;
    if (/^https?:\/\//.test(url)) raw = Buffer.from(await (await fetch(url, { signal: AbortSignal.timeout(8000) })).arrayBuffer());
    else {
      const name = path.basename(url);
      const places = url.startsWith('/uploads/') ? [path.join(UPLOAD_DIR, name)] : ['../frontend/public', '../frontend/dist'].map((d) => path.resolve(d, name));
      const found = places.find((f) => fs.existsSync(f));
      if (!found) return null;
      raw = await fs.promises.readFile(found);
    }
    const png = await sharp(raw).resize({ width: 360, height: 120, fit: 'inside', withoutEnlargement: true }).flatten({ background: '#ffffff' }).png().toBuffer();
    logos.set(url, png);
    return png;
  } catch {
    return null;
  }
}

/** Renders documentContent() onto A4 and resolves with the PDF bytes. */
export async function renderPdf(content, { version }) {
  const image = await logo(content.logoUrl);
  const doc = new PDFDocument({ size: 'A4', margin: 42, info: { Title: content.title } });
  const chunks = [];
  const done = new Promise((resolve, reject) => {
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;
  const bottom = () => doc.page.height - doc.page.margins.bottom;
  const room = (h) => { if (doc.y + h > bottom()) doc.addPage(); };

  if (image) doc.image(image, left, 36, { fit: [150, 46] });
  else doc.font('Helvetica-Bold').fontSize(18).fillColor(ORANGE).text(safe(content.brandName), left, 46);
  doc.font('Helvetica-Bold').fontSize(16).fillColor(NAVY).text(safe(content.title), left, 42, { width, align: 'right' });
  doc.font('Helvetica').fontSize(8.5).fillColor(MUTED).text(`Version ${version}`, left, 62, { width, align: 'right' });
  if (content.cancelled) doc.font('Helvetica-Bold').fontSize(11).fillColor('#DC2626').text('CANCELLED', left, 74, { width, align: 'right' });
  doc.moveTo(left, 92).lineTo(left + width, 92).lineWidth(2).strokeColor(ORANGE).stroke();
  doc.x = left;
  doc.y = 102;

  const row = ([label, value, bold]) => {
    if (value === undefined || value === null || value === '') return;
    const text = safe(value);
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9.5);
    const h = Math.max(doc.heightOfString(text, { width: width - 170 }), 12) + 4;
    room(h);
    const y = doc.y;
    doc.font('Helvetica').fillColor(MUTED).text(safe(label), left, y, { width: 160 });
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fillColor(NAVY).text(text, left + 170, y, { width: width - 170 });
    doc.x = left;
    doc.y = y + h;
  };
  content.meta.forEach(row);
  for (const s of content.sections) {
    room(50);
    doc.y += 8;
    doc.font('Helvetica-Bold').fontSize(11).fillColor(ORANGE).text(safe(s.heading), left, doc.y);
    doc.moveTo(left, doc.y + 2).lineTo(left + width, doc.y + 2).lineWidth(0.7).strokeColor(LINE).stroke();
    doc.y += 7;
    s.rows.forEach(row);
  }
  room(60);
  doc.y += 14;
  doc.font('Helvetica').fontSize(8.5).fillColor(MUTED);
  for (const line of [...content.notes, content.support && `Support: ${content.support}`, content.seller].filter(Boolean)) doc.text(safe(line), left, doc.y, { width });
  doc.end();
  return done;
}
