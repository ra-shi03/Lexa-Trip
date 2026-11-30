import { Country, State } from '../models/Location.js';
import { ApiError } from '../utils/ApiError.js';
import { ok, created } from '../utils/response.js';
import { escapeRegex } from '../utils/helpers.js';
import { invalidateSitemap } from './seo/sitemap.service.js';

/**
 * Country → State → City. A state stores its country by name (`State.country`); states saved before
 * countries existed have none and belong to the default country. Public SEO URLs stay /<state>/<city>/.
 */
export const DEFAULT_COUNTRY = 'India';

/** Mongo match for the states of one country */
export const statesIn = (name) => ({ country: name === DEFAULT_COUNTRY ? { $in: [null, '', name] } : name });

export async function ensureCountries() {
  if (await Country.exists({ name: DEFAULT_COUNTRY })) return;
  const used = (await State.distinct('country')).filter(Boolean);
  const names = [...new Set([DEFAULT_COUNTRY, ...used])];
  await Country.insertMany(names.map((name) => ({ name, code: name === DEFAULT_COUNTRY ? 'IN' : undefined })), { ordered: false })
    .catch((e) => { if (e.code !== 11000) throw e; });
}

export async function listCountries(filter = {}) {
  await ensureCountries();
  const rows = await Country.find(filter).sort({ sortOrder: 1, name: 1 }).lean();
  // the home country first
  return rows.sort((a, b) => (b.name === DEFAULT_COUNTRY) - (a.name === DEFAULT_COUNTRY));
}

async function clean(body, current) {
  const name = String(body.name || '').replace(/\s+/g, ' ').trim();
  if (name.length < 2 || name.length > 60) throw ApiError.badRequest('Enter the country name');
  const code = String(body.code || '').trim().toUpperCase();
  if (code && !/^[A-Z]{2}$/.test(code)) throw ApiError.badRequest('Country code is two letters, e.g. IN or AE');
  const clash = await Country.findOne({ name: new RegExp(`^${escapeRegex(name)}$`, 'i'), _id: { $ne: current?._id } }).lean();
  if (clash) throw ApiError.conflict(`${clash.name} is already added`);
  return { name, code: code || undefined, isActive: body.isActive !== false };
}

export const countryAdmin = {
  async list(_req, res) { ok(res, await listCountries()); },
  async create(req, res) {
    await ensureCountries();
    created(res, await Country.create(await clean(req.body)));
  },
  async update(req, res) {
    const country = await Country.findById(req.params.id);
    if (!country) throw ApiError.notFound('Country not found');
    const next = await clean(req.body, country);
    if (country.name === DEFAULT_COUNTRY && (next.name !== DEFAULT_COUNTRY || !next.isActive)) throw ApiError.badRequest(`${DEFAULT_COUNTRY} is the home country — it can’t be renamed or switched off`);
    const before = country.name;
    await country.set(next).save();
    if (before !== next.name) await State.updateMany({ country: before }, { country: next.name });
    invalidateSitemap();
    ok(res, country, undefined, 'Saved');
  },
  async remove(req, res) {
    const country = await Country.findById(req.params.id);
    if (!country) throw ApiError.notFound('Country not found');
    if (country.name === DEFAULT_COUNTRY) throw ApiError.badRequest(`${DEFAULT_COUNTRY} is the home country and can’t be deleted`);
    if (await State.exists({ country: country.name })) throw ApiError.conflict('Delete or move the states of this country first');
    await country.deleteOne();
    ok(res, null, undefined, 'Deleted');
  },
};
