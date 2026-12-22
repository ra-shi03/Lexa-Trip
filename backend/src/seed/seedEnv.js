/**
 * Copies the values in backend/.env (and the browser push config in frontend/.env) into
 * Admin → Developer → Env management. Safe to run again: a value already saved in the panel is kept.
 *   npm run seed:env            save
 *   npm run seed:env -- --dry   only list what would be saved (nothing is written)
 * Only key names are printed, never values.
 */
import fs from 'node:fs';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import '../config/env.js'; // loads backend/.env
import { connectDB } from '../config/db.js';
import EnvSetting from '../models/EnvSetting.js';
import { ENV_GROUPS, saveEnvSettings } from '../services/envSettings.service.js';

const dry = process.argv.includes('--dry');
const web = (() => {
  try { return dotenv.parse(fs.readFileSync(new URL('../../../frontend/.env', import.meta.url))); } catch { return {}; }
})();
const WEB_NAMES = {
  FIREBASE_WEB_API_KEY: 'VITE_FIREBASE_API_KEY',
  FIREBASE_WEB_PROJECT_ID: 'VITE_FIREBASE_PROJECT_ID',
  FIREBASE_WEB_SENDER_ID: 'VITE_FIREBASE_MESSAGING_SENDER_ID',
  FIREBASE_WEB_APP_ID: 'VITE_FIREBASE_APP_ID',
  FIREBASE_WEB_VAPID_KEY: 'VITE_FIREBASE_VAPID_KEY',
  FIREBASE_WEB_AUTH_DOMAIN: 'VITE_FIREBASE_AUTH_DOMAIN',
  FIREBASE_WEB_STORAGE_BUCKET: 'VITE_FIREBASE_STORAGE_BUCKET',
  FIREBASE_WEB_MEASUREMENT_ID: 'VITE_FIREBASE_MEASUREMENT_ID',
  FIREBASE_WEB_DATABASE_URL: 'VITE_FIREBASE_DATABASE_URL',
};

/** Key files may be given as a path or base64; the panel stores the JSON itself */
function keyJson(raw) {
  if (!raw || raw.startsWith('{')) return raw;
  return fs.existsSync(raw) ? fs.readFileSync(raw, 'utf8') : Buffer.from(raw, 'base64').toString('utf8');
}

function valueOf(key) {
  if (WEB_NAMES[key]) return process.env[key] || web[WEB_NAMES[key]];
  if (key === 'FIREBASE_SERVICE_ACCOUNT') return keyJson(process.env[key]?.trim());
  if (key === 'GSC_SERVICE_ACCOUNT') return keyJson((process.env[key] || process.env.GSC_SERVICE_ACCOUNT_FILE)?.trim());
  return process.env[key];
}

await connectDB();
const already = new Set((await EnvSetting.find().select('key').lean()).map((r) => r.key));
const saved = [];
const kept = [];
const skipped = [];
const empty = [];

for (const field of ENV_GROUPS.flatMap((g) => g.fields)) {
  const { key } = field;
  const value = String(valueOf(key) ?? '').trim();
  if (already.has(key)) kept.push(key);
  else if (!value) empty.push(key);
  // an address of this computer must never reach another server that shares the database
  else if (/localhost|127\.0\.0\.1/.test(value)) skipped.push(`${key} (address of this computer)`);
  else {
    try {
      field.check(value);
      if (!dry) await saveEnvSettings({ [key]: value });
      saved.push(key);
    } catch (e) {
      skipped.push(`${key} (${e.message})`);
    }
  }
}

console.log(`${dry ? 'Would save' : 'Saved'} (${saved.length}): ${saved.join(', ') || 'none'}`);
console.log(`Already in the panel, kept (${kept.length}): ${kept.join(', ') || 'none'}`);
console.log(`Skipped (${skipped.length}): ${skipped.join(', ') || 'none'}`);
console.log(`Empty in .env (${empty.length}): ${empty.join(', ') || 'none'}`);
await mongoose.disconnect();
