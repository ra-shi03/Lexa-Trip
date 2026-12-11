import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';
import { Media } from '../../models/Misc.js';
import { storeFile } from '../storage.service.js';
import { storePrivate } from '../privateStorage.service.js';
import { download, MAX_FILE } from './api.js';
import { slugify } from '../../utils/helpers.js';

const STAGING = path.join(os.tmpdir(), 'lexatrip-uploads');
const WIDTHS = [480, 960];
const VIDEO_EXT = { 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm' };

async function stage(buffer, name, mimetype) {
  await fs.promises.mkdir(STAGING, { recursive: true });
  const file = { path: path.join(STAGING, name), filename: name, mimetype };
  await fs.promises.writeFile(file.path, buffer);
  return file;
}

/** The untouched original is kept privately (it may carry camera and location data); the public copies are WebP */
async function storeImage(buffer, base, originalExt) {
  const original = await stage(buffer, `${base}-original.${originalExt}`, `image/${originalExt === 'jpg' ? 'jpeg' : originalExt}`);
  const render = async (width) => {
    const out = await sharp(buffer, { failOn: 'error' }).rotate().resize({ width, height: width, fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toBuffer({ resolveWithObject: true });
    return { buffer: out.data, width: out.info.width };
  };
  try {
    const full = await render(2000);
    const smaller = [];
    for (const w of WIDTHS) if (w < full.width) smaller.push(await render(w));
    const originalKey = await storePrivate(original);
    const put = async (img, suffix) => storeFile(await stage(img.buffer, `${base}${suffix}.webp`, 'image/webp'));
    const url = await put(full, '');
    const set = [];
    const variants = [];
    for (const img of smaller) {
      const variant = await put(img, `-${img.width}`);
      variants.push(variant);
      set.push(`${variant} ${img.width}w`);
    }
    return { url, originalKey, variants, srcset: set.length ? [...set, `${url} ${full.width}w`].join(', ') : undefined, mime: 'image/webp', size: full.buffer.length };
  } finally {
    await fs.promises.rm(original.path, { force: true });
  }
}

/**
 * Downloads one file of a pack and puts it in the media library. Sets `url` (or `skipped` when the file can never
 * be used); a network or storage problem throws, to be retried.
 */
export async function takeFile(file, { folder, title }) {
  if (file.size > MAX_FILE) { file.skipped = 'larger than 20 MB, which Telegram does not let a bot download'; return; }
  const base = `${slugify(title).slice(0, 50) || 'telegram'}-${crypto.randomBytes(4).toString('hex')}`;
  const { buffer, path: remote } = await download(file.fileId);

  if (file.kind === 'video') {
    const ext = VIDEO_EXT[file.mime];
    if (!ext) { file.skipped = 'this video format can’t be played on a web page (send MP4)'; return; }
    file.url = await storeFile(await stage(buffer, `${base}.${ext}`, file.mime));
    if (file.thumbId) {
      const thumb = await download(file.thumbId).catch(() => null);
      const poster = thumb && (await storeImage(thumb.buffer, `${base}-poster`, 'jpg').catch(() => null));
      if (poster) Object.assign(file, { poster: poster.url, originalKey: undefined, variants: [poster.url, ...poster.variants] });
    }
  } else {
    const meta = await sharp(buffer).metadata().catch(() => null);
    if (!meta?.width) { file.skipped = 'not a readable image'; return; }
    const ext = (path.extname(remote || file.name || '').slice(1) || meta.format).toLowerCase().replace('jpeg', 'jpg').replace(/[^a-z0-9]/g, '') || 'jpg';
    Object.assign(file, await storeImage(buffer, base, ext));
  }
  await Media.create({ url: file.url, originalKey: file.originalKey, variants: file.variants, filename: file.name || base, mimeType: file.mime, size: file.size, alt: '', title, folder });
}
