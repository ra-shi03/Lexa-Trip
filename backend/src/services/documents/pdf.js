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
const GREY_BG = '#F7F7F8';
const FADE = '#8A92A3';
const RED = '#B91C3B';
const TEAL = '#4F9A94';

/**
 * The stay voucher (guest or hotel copy). Content flows down A4 pages: each page has the header on top and the
 * support footer at the bottom, and a block that does not fit moves to the next page.
 */
async function renderVoucher(c, image) {
  const doc = new PDFDocument({ size: 'A4', margin: 0, bufferPages: false, info: { Title: c.title } });
  const chunks = [];
  const done = new Promise((resolve, reject) => {
    doc.on('data', (d) => chunks.push(d));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  const L = 46;
  const R = 549;
  const W = R - L;
  const BOTTOM = 728;
  let y = 0;
  const text = (t, x, ty, { font = 'Helvetica', size = 9, color = NAVY, ...opts } = {}) => {
    doc.font(font).fontSize(size).fillColor(color).text(safe(t), x, ty, opts);
  };
  const heightOf = (t, width, size = 9, font = 'Helvetica', lineGap = 0) => {
    doc.font(font).fontSize(size);
    return doc.heightOfString(safe(t), { width, lineGap });
  };
  const rule = (ry, color = LINE, w = 0.6) => doc.moveTo(L, ry).lineTo(R, ry).lineWidth(w).strokeColor(color).stroke();
  const star = (cx, cy, r, fill) => {
    const pts = [];
    for (let i = 0; i < 10; i += 1) {
      const rad = (Math.PI / 5) * i - Math.PI / 2;
      const rr = i % 2 ? r * 0.42 : r;
      pts.push([cx + rr * Math.cos(rad), cy + rr * Math.sin(rad)]);
    }
    doc.moveTo(...pts[0]);
    pts.slice(1).forEach((pt) => doc.lineTo(...pt));
    doc.closePath().fillColor(fill).fill();
  };

  const header = () => {
    if (image) doc.image(image, L, 34, { fit: [120, 46] });
    else text(c.brandName, L, 46, { font: 'Helvetica-Bold', size: 18, color: ORANGE });
    text(c.title, L, 48, { font: 'Helvetica-Bold', size: 15, align: 'center', width: W });
    text(`Booking Id: `, L, 36, { size: 8.5, color: MUTED, align: 'right', width: W - 84 });
    text(c.code, R - 84, 36, { font: 'Helvetica-Bold', size: 8.5, align: 'right', width: 84 });
    let hy = 50;
    if (c.reference) {
      text('Hotel Confirmation Number: ', L, hy, { size: 8.5, color: MUTED, align: 'right', width: W - 84 });
      text(c.reference, R - 84, hy, { font: 'Helvetica-Bold', size: 8.5, align: 'right', width: 84 });
      hy += 14;
    }
    text(`(Booked on ${c.bookedOn})`, L, hy, { size: 8.5, color: FADE, align: 'right', width: W });
    y = 100;
  };

  // the two store buttons, with the real marks drawn as vectors (no image files needed)
  const APPLE = 'M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701';
  const playMark = (x, my, size) => {
    const pt = (u, v) => [x + u * size, my + (v - 0.5) * size];
    const tri = (pts, color) => { doc.moveTo(...pt(...pts[0])); pts.slice(1).forEach((q) => doc.lineTo(...pt(...q))); doc.closePath().fillColor(color).fill(); };
    tri([[0.1, 0.02], [0.1, 0.98], [0.52, 0.5]], '#00C3FF'); // blue
    tri([[0.1, 0.02], [0.72, 0.38], [0.52, 0.5]], '#00F076'); // green
    tri([[0.1, 0.98], [0.72, 0.62], [0.52, 0.5]], '#FF3A44'); // red
    tri([[0.72, 0.38], [0.94, 0.5], [0.72, 0.62], [0.52, 0.5]], '#FFD500'); // yellow
  };
  const storeButton = (x, by, kind) => {
    const w = 124;
    doc.roundedRect(x, by, w, 30, 6).fillColor(NAVY).fill();
    if (kind === 'play') playMark(x + 10, by + 15, 17);
    else { doc.save(); doc.translate(x + 9, by + 5.5).scale(0.8).path(APPLE).fillColor('#FFFFFF').fill(); doc.restore(); }
    text(kind === 'play' ? 'GET IT ON' : 'Download on the', x + 34, by + 5.5, { font: 'Helvetica', size: 6, color: '#FFFFFF' });
    text(kind === 'play' ? 'Google Play' : 'App Store', x + 34, by + 14, { font: 'Helvetica-Bold', size: 10.5, color: '#FFFFFF' });
  };

  const footer = () => {
    rule(746);
    text('FOR ANY SUPPORT', L, 756, { font: 'Helvetica-Bold', size: 8, color: ORANGE });
    text([c.support.email, c.support.phone].filter(Boolean).join('   '), L, 770, { font: 'Helvetica-Bold', size: 9.5 });
    text(c.support.website, L, 788, { font: 'Helvetica-Bold', size: 9, color: ORANGE });
    if (c.seller) text(c.seller, L, 804, { size: 6.5, color: FADE, width: 330 });
    text('AVAILABLE ON', R - 124, 754, { font: 'Helvetica-Bold', size: 7, color: MUTED });
    storeButton(R - 124, 765, 'play');
    storeButton(R - 124, 799, 'apple');
  };

  const page = () => { footer(); doc.addPage({ size: 'A4', margin: 0 }); header(); };
  const ensure = (h) => { if (y + h > BOTTOM) page(); };
  const section = (heading) => { ensure(44); y += 10; text(heading, L, y, { font: 'Helvetica-Bold', size: 13 }); y += 24; };
  const bullets = (lines, { x = L + 12, size = 8.5, color = '#5B6478' } = {}) => {
    for (const line of lines) {
      const h = heightOf(line, W - (x - L) - 14, size);
      ensure(h + 7);
      doc.circle(x - 6, y + 4, 1.2).fillColor(FADE).fill();
      text(line, x, y, { size, color, width: W - (x - L) - 14 });
      y += h + 5;
    }
  };

  header();
  const tone = c.status === 'CANCELLED' ? RED : GREEN;

  // ── property card ──
  const cardTop = y;
  const nameW = 340;
  const nameH = heightOf(c.property, nameW, 15);
  const addrH = c.address ? heightOf(c.address, 380, 8.5) : 0;
  const contacts = [c.phone && ['Phone', c.phone], c.email && ['Email', c.email]].filter(Boolean);
  const cardH = 20 + nameH + (c.stars ? 22 : 8) + addrH + 8 + contacts.length * 14 + 14;
  doc.roundedRect(L, cardTop, W, cardH, 6).lineWidth(0.8).strokeColor(LINE).stroke();
  let cy = cardTop + 16;
  text(c.property, L + 16, cy, { font: 'Helvetica-Bold', size: 15, width: nameW });
  cy += nameH + 6;
  if (c.stars) {
    for (let i = 0; i < 5; i += 1) star(L + 22 + i * 14, cy + 6, 6, i < c.stars ? NAVY : '#DADDE3');
    cy += 22;
  } else cy += 4;
  if (c.address) { text(c.address, L + 16, cy, { size: 8.5, color: MUTED, width: 380 }); cy += addrH + 8; }
  for (const [k, v] of contacts) { text(`${k}: `, L + 16, cy, { size: 8.5, color: MUTED, continued: true }); text(v, { font: 'Helvetica-Bold', size: 8.5, color: NAVY, continued: false }); cy += 14; }
  // stamp
  doc.save();
  doc.rotate(-10, { origin: [R - 62, cardTop + 52] });
  doc.circle(R - 62, cardTop + 52, 38).lineWidth(2.4).strokeColor(tone).stroke();
  text(c.status, R - 100, cardTop + 47, { font: 'Helvetica-Bold', size: c.status === 'CANCELLED' ? 9 : 10, color: tone, align: 'center', width: 76 });
  doc.restore();
  y = cardTop + cardH;

  // ── stay / guests / room block ──
  const colX = L + 150;
  const sepBlock = (label, draw, h) => {
    ensure(h + 8);
    rule(y);
    text(label, L + 16, y + 12, { font: 'Helvetica-Bold', size: 10.5, width: 130 });
    draw(y + 12);
    y += h;
  };
  sepBlock(c.stay.nights, (by) => {
    text('Check-in', colX, by, { font: 'Helvetica-Bold', size: 8.5, color: MUTED });
    text(c.stay.checkIn.date, colX, by + 14, { font: 'Helvetica-Bold', size: 11 });
    text(c.stay.checkIn.time, colX, by + 30, { size: 8.5, color: MUTED });
    text('Check-out', colX + 170, by, { font: 'Helvetica-Bold', size: 8.5, color: MUTED });
    text(c.stay.checkOut.date, colX + 170, by + 14, { font: 'Helvetica-Bold', size: 11 });
    text(c.stay.checkOut.time, colX + 170, by + 30, { size: 8.5, color: MUTED });
  }, 64);
  const gh = 36 + (c.guest.requests ? heightOf(`Special request: ${c.guest.requests}`, 330, 8.5) + 6 : 0) + 14;
  sepBlock(c.guest.count, (by) => {
    text(c.guest.name, colX, by, { font: 'Helvetica-Bold', size: 10.5, width: 330 });
    text(`${c.guest.people}`, colX, by + 15, { size: 8.5, color: MUTED });
    text(c.guest.contact, colX, by + 29, { size: 8.5, color: MUTED, width: 330 });
    if (c.guest.requests) text(`Special request: ${c.guest.requests}`, colX, by + 45, { size: 8.5, color: MUTED, width: 330 });
  }, Math.max(gh + 10, 66));
  const incH = c.room.inclusions.reduce((n, l) => n + heightOf(l, 320, 8.5) + 5, 0);
  sepBlock(c.room.count, (by) => {
    text(c.room.name, colX, by, { font: 'Helvetica-Bold', size: 11, width: 340 });
    let ry = by + 17;
    if (c.room.meal) { text(`Meal plan: ${c.room.meal}`, colX, ry, { size: 8.5, color: MUTED }); ry += 13; }
    text(c.room.people, colX, ry, { size: 8.5, color: MUTED });
    ry += 17;
    for (const line of c.room.inclusions) {
      doc.circle(colX + 4, ry + 4, 1.2).fillColor(FADE).fill();
      text(line, colX + 14, ry, { size: 8.5, color: '#5B6478', width: 320 });
      ry += heightOf(line, 320, 8.5) + 5;
    }
  }, 40 + (c.room.meal ? 13 : 0) + incH + 14);
  sepBlock(c.paid.label, (by) => {
    text(c.paid.total, colX, by, { font: 'Helvetica-Bold', size: 13 });
    if (c.paid.saved) {
      const sw = doc.font('Helvetica-Bold').fontSize(8.5).widthOfString(c.paid.saved) + 16;
      doc.roundedRect(colX + 100, by - 1, sw, 17, 8).fillColor(GREEN_BG).fill();
      text(c.paid.saved, colX + 108, by + 3.5, { font: 'Helvetica-Bold', size: 8.5, color: GREEN });
    }
    text(c.paid.note, colX, by + 20, { size: 8.5, color: MUTED, width: 330 });
  }, 58);
  // cancellation banner (grows with the text: supplier terms can run to several lines)
  const bannerH = heightOf(c.cancellation.line, W - 28, 9, 'Helvetica-Bold') + 18;
  ensure(bannerH + 6);
  rule(y);
  doc.rect(L, y, W, bannerH).fillColor(c.cancellation.cancelled ? '#FDECEC' : c.cancellation.free ? GREEN_BG : GREY_BG).fill();
  text(c.cancellation.line, L + 14, y + 9, { font: 'Helvetica-Bold', size: 9, color: c.cancellation.cancelled ? RED : c.cancellation.free ? GREEN : NAVY, width: W - 28 });
  y += bannerH;

  section('Important information');
  bullets(c.important);

  // ── cancellation timeline ──
  section('Cancellation Policy');
  const cl = heightOf(c.cancellation.line, W, 9);
  ensure(cl + 60);
  text(c.cancellation.line, L, y, { size: 9, color: '#5B6478', width: W });
  y += cl + 12;
  if (c.cancellation.free && c.cancellation.until) {
    const barW = 380;
    doc.roundedRect(L, y, barW, 16, 8).fillColor('#EEF0F3').fill();
    doc.roundedRect(L, y, barW * 0.62, 16, 8).fillColor(TEAL).fill();
    text(`Free Cancellation before ${c.cancellation.until.short}, ${c.cancellation.until.time}`, L + 12, y + 4.5, { font: 'Helvetica-Bold', size: 7.5, color: '#FFFFFF' });
    text('Now', L, y + 22, { font: 'Helvetica-Bold', size: 8 });
    text(c.cancellation.until.short, L + barW * 0.62 - 20, y + 22, { font: 'Helvetica-Bold', size: 8 });
    text('Check-in', L + barW - 38, y + 22, { font: 'Helvetica-Bold', size: 8 });
    y += 40;
  }

  // ── price break-up ──
  const rowsH = c.breakup.length * 22 + 66;
  ensure(rowsH + 30);
  y += 10;
  doc.rect(L, y, W, rowsH).fillColor(GREY_BG).fill();
  text('Booking Price Break-up', L + 16, y + 14, { font: 'Helvetica-Bold', size: 12 });
  let py = y + 40;
  for (const [label, value, kind] of c.breakup) {
    text(label, L + 16, py, { size: 9, color: '#5B6478', width: 320 });
    text(value, L + 16, py, { font: 'Helvetica-Bold', size: 9, color: kind === 'neg' ? RED : NAVY, align: 'right', width: W - 32 });
    py += 22;
  }
  rule(py - 4, '#D5D8DF', 0.8);
  text('TOTAL', L + 16, py + 6, { font: 'Helvetica-Bold', size: 11 });
  text(c.total, L + 16, py + 6, { font: 'Helvetica-Bold', size: 11, align: 'right', width: W - 32 });
  y += rowsH + 6;

  // ── hotel's own earnings ──
  if (c.earnings?.length) {
    section('Your earnings');
    for (const [label, value, bold] of c.earnings) {
      ensure(20);
      text(label, L + 16, y, { font: bold ? 'Helvetica-Bold' : 'Helvetica', size: 9, color: bold ? NAVY : '#5B6478', width: 320 });
      text(value, L + 16, y, { font: 'Helvetica-Bold', size: 9, align: 'right', width: W - 32 });
      y += 20;
    }
  }

  // ── amenities ──
  if (c.amenities.length) {
    section('Hotel Amenities');
    for (const [heading, items] of c.amenities) {
      const h = heightOf(items, W - 32, 8.5);
      ensure(h + 30);
      text(heading, L + 16, y, { font: 'Helvetica-Bold', size: 9.5 });
      text(items, L + 16, y + 14, { size: 8.5, color: '#5B6478', width: W - 32 });
      y += h + 28;
    }
  }

  // ── rules and policies ──
  section('Rules and policies');
  for (const [heading, lines] of c.ruleGroups) {
    ensure(40);
    text(heading, L + 4, y, { font: 'Helvetica-Bold', size: 9.5 });
    y += 16;
    bullets(lines);
    y += 6;
  }
  for (const [heading, body] of c.policies) {
    const h = heightOf(body, W - 8, 8.5, 'Helvetica', 2);
    ensure(h + 34);
    text(heading, L + 4, y, { font: 'Helvetica-Bold', size: 9.5 });
    text(body, L + 4, y + 15, { size: 8.5, color: '#5B6478', width: W - 8, lineGap: 2 });
    y += h + 30;
  }
  if (c.notes?.length) {
    ensure(30);
    for (const n of c.notes) { text(n, L, y, { size: 8, color: FADE, width: W }); y += 14; }
  }
  footer();
  doc.end();
  return done;
}
