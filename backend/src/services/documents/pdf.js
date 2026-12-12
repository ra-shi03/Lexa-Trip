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
  if (content.layout === 'voucher') return renderVoucher(content, image);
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

const GREEN = '#15803D';
const GREEN_BG = '#E8F5EC';
const GREY_BG = '#F4F5F7';
const FADE = '#8A92A3';

/**
 * The guest voucher: page 1 the booking, page 2 the policies, each with the support / app footer.
 * Drawn at fixed positions on A4 (595 x 842) — the content is short by design, so nothing flows over.
 */
async function renderVoucher(c, image) {
  const doc = new PDFDocument({ size: 'A4', margin: 0, info: { Title: c.title } });
  const chunks = [];
  const done = new Promise((resolve, reject) => {
    doc.on('data', (d) => chunks.push(d));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  const L = 46;
  const R = 549;
  const W = R - L;
  const text = (t, x, y, { font = 'Helvetica', size = 9, color = NAVY, ...opts } = {}) => {
    doc.font(font).fontSize(size).fillColor(color).text(safe(t), x, y, opts);
  };
  const rule = (y, color = NAVY, w = 0.8) => doc.moveTo(L, y).lineTo(R, y).lineWidth(w).strokeColor(color).stroke();

  const header = (title, subtitle) => {
    doc.rect(24, 24, 547, 794).lineWidth(0.8).strokeColor(NAVY).stroke();
    if (image) doc.image(image, L, 40, { fit: [130, 60] });
    else text(c.brandName, L, 58, { font: 'Helvetica-Bold', size: 18, color: ORANGE });
    text(title, L, 52, { font: 'Helvetica-Bold', size: 19, align: 'center', width: W });
    text(subtitle, L, 76, { font: 'Helvetica-Bold', size: 7, color: ORANGE, align: 'center', width: W });
    text(`ID: ${c.code}`, L, 56, { font: 'Helvetica-Bold', size: 8, color: MUTED, align: 'right', width: W });
    text(`Booked: ${c.bookedOn}`, L, 72, { font: 'Helvetica-Bold', size: 8, color: MUTED, align: 'right', width: W });
    rule(112);
  };

  // the two store buttons, with the real marks drawn as vectors (no image files needed)
  const APPLE = 'M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701';
  const playMark = (x, y, size) => {
    const pt = (u, v) => [x + u * size, y + (v - 0.5) * size];
    const shape = (pts, color) => { doc.moveTo(...pt(...pts[0])); pts.slice(1).forEach((q) => doc.lineTo(...pt(...q))); doc.closePath().fillColor(color).fill(); };
    shape([[0.1, 0.02], [0.1, 0.98], [0.52, 0.5]], '#00C3FF');
    shape([[0.1, 0.02], [0.72, 0.38], [0.52, 0.5]], '#00F076');
    shape([[0.1, 0.98], [0.72, 0.62], [0.52, 0.5]], '#FF3A44');
    shape([[0.72, 0.38], [0.94, 0.5], [0.72, 0.62], [0.52, 0.5]], '#FFD500');
  };
  const storeButton = (x, y, kind) => {
    doc.roundedRect(x, y, 106, 23, 5).fillColor(NAVY).fill();
    if (kind === 'play') playMark(x + 9, y + 11.5, 13);
    else { doc.save(); doc.translate(x + 8, y + 4.5).scale(0.58).path(APPLE).fillColor('#FFFFFF').fill(); doc.restore(); }
    text(kind === 'play' ? 'GET IT ON' : 'Download on the', x + 28, y + 3.5, { size: 5, color: '#FFFFFF' });
    text(kind === 'play' ? 'Google Play' : 'App Store', x + 28, y + 10.5, { font: 'Helvetica-Bold', size: 9, color: '#FFFFFF' });
  };

  const footer = () => {
    doc.moveTo(L, 740).lineTo(R, 740).lineWidth(0.6).strokeColor(LINE).stroke();
    text('FOR ANY SUPPORT', L, 752, { font: 'Helvetica-Bold', size: 8, color: ORANGE });
    text([c.support.email, c.support.phone].filter(Boolean).join('   '), L, 768, { font: 'Helvetica-Bold', size: 9.5 });
    doc.roundedRect(L, 786, 240, 18, 4).fillColor('#FFF3E8').fill();
    text(c.support.website, L + 10, 791, { font: 'Helvetica-Bold', size: 9, color: ORANGE });
    text('AVAILABLE ON', 400, 752, { font: 'Helvetica-Bold', size: 7, color: MUTED });
    storeButton(400, 764, 'play');
    storeButton(400, 790, 'apple');
  };

  if (c.variant === 'invoice') {
    header(c.title, c.subtitle);
    const half = W / 2 - 30;
    const party = (label, who, x) => {
      text(label, x, 130, { font: 'Helvetica-Bold', size: 7, color: FADE });
      text(who.name, x, 146, { font: 'Helvetica-Bold', size: 11, width: half });
      let py = 146 + doc.heightOfString(safe(who.name), { width: half }) + 5;
      for (const [k, v] of who.lines) {
        const line = `${k}: ${v}`;
        text(line, x, py, { size: 8.5, color: MUTED, width: half });
        py += doc.heightOfString(safe(line), { width: half }) + 4;
      }
      return py;
    };
    const mid = L + W / 2 + 16;
    let y = Math.max(party('BILLED BY', c.billedBy, L + 14), party('BILLED TO', c.billedTo, mid)) + 10;
    doc.moveTo(L + W / 2, 124).lineTo(L + W / 2, y - 8).lineWidth(0.6).strokeColor('#D5D8DF').stroke();
    rule(y);

    text(c.property, L + 14, y + 16, { font: 'Helvetica-Bold', size: 13, width: W - 28 });
    y += 16 + doc.heightOfString(safe(c.property), { width: W - 28 }) + 4;
    text(c.room, L + 14, y, { size: 9, color: MUTED, width: W - 28 });
    y += 22;
    doc.rect(L, y, W, 58).fillColor(GREY_BG).fill();
    c.stayGrid.forEach((g, i) => {
      const x = L + i * (W / 4) + 14;
      if (i) doc.moveTo(L + i * (W / 4), y + 10).lineTo(L + i * (W / 4), y + 48).lineWidth(0.6).strokeColor('#D5D8DF').stroke();
      text(g.title, x, y + 13, { font: 'Helvetica-Bold', size: 7, color: FADE });
      text(g.value, x, y + 27, { font: 'Helvetica-Bold', size: 10, width: W / 4 - 18 });
      text(g.sub, x, y + 43, { size: 7.5, color: FADE });
    });
    y += 78;

    text('PAYMENT DETAILS', L + 14, y, { font: 'Helvetica-Bold', size: 7, color: FADE });
    y += 20;
    for (const [label, value, bold] of c.charges) {
      if (bold) { rule(y - 4, LINE, 0.8); y += 6; }
      text(label, L + 14, y, { font: bold ? 'Helvetica-Bold' : 'Helvetica', size: bold ? 12 : 9, color: bold ? NAVY : MUTED });
      text(value, L + 14, y, { font: 'Helvetica-Bold', size: bold ? 12 : 9, align: 'right', width: W - 28 });
      y += bold ? 24 : 18;
    }
    text('Payment status', L + 14, y, { size: 9, color: MUTED });
    text(c.payment, L + 14, y, { font: 'Helvetica-Bold', size: 9, color: GREEN, align: 'right', width: W - 28 });
    y += 22;
    rule(y);
    y += 14;
    if (c.cancellation.length) {
      text('CANCELLATION', L + 14, y, { font: 'Helvetica-Bold', size: 7, color: '#DC2626' });
      y += 16;
      for (const [label, value] of c.cancellation) {
        text(label, L + 14, y, { size: 9, color: MUTED });
        text(value, L + 14, y, { font: 'Helvetica-Bold', size: 9, align: 'right', width: W - 28 });
        y += 18;
      }
      y += 6;
    }
    text(c.note, L + 14, y, { size: 7.5, color: FADE, width: W - 28 });
    footer();
    doc.end();
    return done;
  }

  // ── page 1 ──
  header(c.title, c.subtitle);
  text(c.property, L, 130, { font: 'Helvetica-Bold', size: 15, width: 380 });
  const nameH = doc.heightOfString(safe(c.property), { width: 380 });
  text(c.location, L, 130 + nameH + 4, { size: 9, color: MUTED, width: 380 });
  text(`Booking reference: ${c.code}`, L, 130 + nameH + 22, { font: 'Helvetica-Bold', size: 9, color: ORANGE });
  const tone = c.status === 'CANCELLED' ? '#DC2626' : GREEN;
  doc.save();
  doc.rotate(-12, { origin: [490, 165] });
  doc.circle(490, 165, 44).lineWidth(3).strokeColor(tone).stroke();
  text(c.status, 446, 160, { font: 'Helvetica-Bold', size: c.status === 'CANCELLED' ? 10 : 11, color: tone, align: 'center', width: 88 });
  doc.restore();
  rule(222);

  doc.roundedRect(L, 234, W, 38, 8).fillColor(c.status === 'CANCELLED' ? '#FDECEC' : GREEN_BG).fill();
  doc.circle(L + 22, 253, 9).fillColor(tone).fill();
  if (c.status === 'CANCELLED') doc.moveTo(L + 18, 249).lineTo(L + 26, 257).moveTo(L + 26, 249).lineTo(L + 18, 257).lineWidth(1.8).strokeColor('#FFFFFF').stroke();
  else doc.moveTo(L + 17.5, 253).lineTo(L + 21, 256.5).lineTo(L + 27, 249.5).lineWidth(1.8).strokeColor('#FFFFFF').stroke();
  text(`BOOKING STATUS: ${c.status}`, L + 42, 247, { font: 'Helvetica-Bold', size: 11, color: tone });

  doc.rect(L, 272, W, 74).fillColor(GREY_BG).fill();
  const colW = W / 4;
  c.stayGrid.forEach((g, i) => {
    const x = L + i * colW + 14;
    if (i) doc.moveTo(L + i * colW, 284).lineTo(L + i * colW, 336).lineWidth(0.6).strokeColor('#D5D8DF').stroke();
    text(g.title, x, 286, { font: 'Helvetica-Bold', size: 7, color: FADE });
    text(g.value, x, 302, { font: 'Helvetica-Bold', size: 10, width: colW - 18 });
    text(g.sub, x, 320, { size: 7.5, color: FADE, width: colW - 18 });
  });

  rule(356, '#D5D8DF', 0.6);
  doc.moveTo(L + W / 2, 356).lineTo(L + W / 2, 460).lineWidth(0.6).strokeColor('#D5D8DF').stroke();
  const mid = L + W / 2 + 16;
  text(c.labels?.guest || 'GUEST', L + 14, 372, { font: 'Helvetica-Bold', size: 7, color: FADE });
  text(c.guest.name, L + 14, 388, { font: 'Helvetica-Bold', size: 11, width: W / 2 - 30 });
  text(c.guest.detail, L + 14, 406, { size: 8.5, color: MUTED });
  text(c.labels?.contact || 'GUEST CONTACT', L + 14, 428, { font: 'Helvetica-Bold', size: 7, color: FADE });
  text(c.guest.contact, L + 14, 442, { size: 8.5, color: MUTED, width: W / 2 - 30 });
  text(c.labels?.room || 'ROOM', mid, 372, { font: 'Helvetica-Bold', size: 7, color: FADE });
  text(c.room.name, mid, 388, { font: 'Helvetica-Bold', size: 11, width: W / 2 - 30 });
  text(c.room.detail, mid, 406, { size: 8.5, color: MUTED });
  if (c.room.meal) {
    text(c.labels?.meal || 'MEAL PLAN', mid, 428, { font: 'Helvetica-Bold', size: 7, color: FADE });
    text(c.room.meal, mid, 442, { font: 'Helvetica-Bold', size: 8.5, color: ORANGE, width: W / 2 - 30 });
  }
  rule(460, NAVY, 0.8);

  text('PAYMENT DETAILS', L + 14, 476, { font: 'Helvetica-Bold', size: 7, color: FADE });
  text(c.payment.totalLabel, L + 14, 494, { size: 8.5, color: MUTED });
  text(c.payment.total, L + 14, 509, { font: 'Helvetica-Bold', size: 13 });
  text('Payment status', 300, 494, { size: 8.5, color: MUTED });
  text(c.payment.arrangement, 300, 511, { font: 'Helvetica-Bold', size: 9, width: R - 300 });
  text(c.payment.note, L + 14, 534, { size: 7.5, color: FADE });
  rule(556, NAVY, 0.8);

  text(c.labels?.inclusions || 'INCLUSIONS', L + 14, 572, { font: 'Helvetica-Bold', size: 7, color: FADE });
  let y = 592;
  for (const line of c.inclusions) {
    doc.circle(L + 17, y + 4, 2).fillColor(ORANGE).fill();
    text(line, L + 28, y, { size: 8.5, width: W - 40 });
    y += doc.heightOfString(safe(line), { width: W - 40 }) + 7;
  }
  footer();

  // ── page 2 ──
  doc.addPage({ size: 'A4', margin: 0 });
  header(c.labels?.policyTitle || 'Guest Policies', c.labels?.policySubtitle || 'IMPORTANT INFORMATION FOR YOUR STAY');
  y = 134;
  for (const [heading, body] of c.policies) {
    text(heading.toUpperCase(), L + 14, y, { font: 'Helvetica-Bold', size: 8, color: ORANGE });
    text(body, L + 14, y + 15, { size: 8.5, width: W - 28, lineGap: 2 });
    y += 15 + doc.heightOfString(safe(body), { width: W - 28, lineGap: 2 }) + 14;
    rule(y - 6, LINE, 0.6);
    y += 8;
  }
  footer();
  doc.end();
  return done;
}
