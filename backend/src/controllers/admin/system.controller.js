import { notify } from '../../services/notification/notification.service.js';
import Booking from '../../models/Booking.js';
import Property from '../../models/Property.js';
import { Review, SupportTicket, AuditLog, Notification, AiConversation } from '../../models/Misc.js';
import { pushTicket } from '../../services/support.service.js';
import { getSettings, updateSettingsSection, SETTINGS_SECTIONS } from '../../services/settings.service.js';
import { isAiConfigured } from '../../services/ai/gemini.js';
import { storageStatus, cloudinaryConfigured, SERVER_MODE, STORAGE_PROVIDERS } from '../../services/storage.service.js';
import { saveFeaturedStays } from '../../services/featured.service.js';
import { pushConfigured } from '../../services/push.service.js';
import { cleanPopularSettings } from '../../services/destination.service.js';
import { gscConfigured } from '../../services/seo/gsc.service.js';
import { cleanMessaging } from '../../services/messaging/settings.js';
import { MARKUP_SERVICES } from '../../services/markup.service.js';
import { applyMarkupToListings, applyVisibility, syncHotels } from '../../services/supplierHotels.service.js';
import { hotelProvider } from '../../services/providers/hotel/index.js';
import { cleanCompany, cleanSupport } from '../../services/company.service.js';
import { removePrivateFile } from '../../services/privateStorage.service.js';
import { audit } from '../../services/audit.service.js';
import { env } from '../../config/env.js';
import { describeEnvSettings, saveEnvSettings, resetEnvSetting, onSettingsApplied } from '../../services/envSettings.service.js';
import { publish } from '../../services/live.service.js';
import { ok } from '../../utils/response.js';
import { isValidTimezone } from '../../utils/clock.js';
import { ApiError } from '../../utils/ApiError.js';
import { buildListQuery, pageMeta } from '../../utils/queryBuilder.js';

/** Which permission is needed to edit each settings section */
export const SECTION_PERMISSION = {
  brand: 'appearance', theme: 'appearance', features: 'appearance', homeSections: 'appearance', home: 'appearance', app: 'appearance', auth: 'appearance', social: 'content',
  popularDestinations: 'catalog',
  featuredStays: 'properties',
  booking: 'integrations', company: 'integrations', regional: 'integrations', storage: 'integrations', integrations: 'integrations', seo: 'seo', tax: 'finance', commission: 'commission',
  messaging: 'integrations',
  markup: 'commission',
};

export async function getAllSettings(req, res) {
  const s = await getSettings({ fresh: true });
  // the storage key of the terms file stays on the server
  const out = { ...s, partnerTerms: { available: Boolean(s.partnerTerms.file), name: s.partnerTerms.name, uploadedAt: s.partnerTerms.uploadedAt } };
  if (req.admin.role !== 'master') {
    delete out.commission;
    delete out.tax;
    delete out.storage;
    delete out.messaging; // holds the team's phone numbers and addresses
    delete out.markup;
  } else {
    out.storageStatus = await storageStatus();
  }
  // Integration *status* (keys come from .env or Env management and are never returned)
  out.integrationStatus = {
    payment: { provider: env.payment.provider, configured: env.payment.provider === 'mock' || Boolean(env.payment.razorpayKeyId) },
    ai: { provider: env.ai.provider, configured: await isAiConfigured() },
    sms: { provider: env.otpProvider, configured: env.otpProvider !== 'console' },
    email: { configured: Boolean(env.smtp.host) },
    bus: { provider: env.busProvider, sandbox: env.busProvider === 'mock' },
    flight: { provider: env.flightProvider, sandbox: env.flightProvider === 'mock' },
    channelManager: { provider: env.channelManagerProvider, sandbox: env.channelManagerProvider === 'mock' },
    searchConsole: { configured: gscConfigured() },
    push: { configured: pushConfigured() },
    storage: { configured: cloudinaryConfigured() },
  };
  ok(res, out);
}

// [min, max, name]
const BOOKING_LIMITS = { holdMinutes: [5, 60, 'Payment hold'], maxRoomsPerBooking: [1, 20, 'Max rooms'], maxNights: [1, 90, 'Max nights'], convenienceFee: [0, 10000, 'Convenience fee'], maxCashAmount: [0, 1000000, 'Max pay-at-property amount'] };

export async function updateSettings(req, res) {
  const { section } = req.params;
  // partnerTerms holds a private storage key, so it changes only through its upload / remove endpoints
  if (!SETTINGS_SECTIONS.includes(section) || section === 'partnerTerms') throw ApiError.badRequest('Unknown settings section');
  const perm = SECTION_PERMISSION[section];
  if (req.admin.role !== 'master' && !req.admin.permissions.includes(perm)) throw ApiError.forbidden();
  if (req.admin.role !== 'master' && ['finance', 'commission'].includes(perm)) throw ApiError.forbidden('Restricted to the master admin');
  // Platform timezone changes what "today" means for every booking and deal → master admin only, valid IANA zone only
  if (section === 'regional') {
    if (req.admin.role !== 'master') throw ApiError.forbidden('Only the master admin can change the platform timezone');
    if (!isValidTimezone(req.body?.timezone)) throw ApiError.badRequest('Choose a valid timezone, e.g. Asia/Kolkata or UTC');
    req.body = { timezone: req.body.timezone };
  }
  // File storage → master admin only; the choice applies to the server mode handling this request
  if (section === 'storage') {
    if (req.admin.role !== 'master') throw ApiError.forbidden('Only the master admin can change file storage');
    if (!STORAGE_PROVIDERS.includes(req.body?.provider)) throw ApiError.badRequest('Choose Local storage or Cloudinary');
    req.body = { ...(await getSettings({ fresh: true })).storage, [SERVER_MODE]: req.body.provider };
  }
  // Toggle management → master admin only (maintenance and registration switches affect everyone)
  if (section === 'features' || section === 'booking') {
    if (req.admin.role !== 'master') throw ApiError.forbidden('Only the master admin can change toggles and booking limits');
    const current = (await getSettings({ fresh: true }))[section];
    const next = {};
    for (const [key, value] of Object.entries(req.body || {})) {
      if (section === 'features') {
        if (typeof value !== 'boolean') throw ApiError.badRequest('A switch can only be on or off');
        next[key] = value;
      } else if (BOOKING_LIMITS[key]) {
        const [min, max, label] = BOOKING_LIMITS[key];
        if (!Number.isInteger(Number(value)) || value === '' || Number(value) < min || Number(value) > max) throw ApiError.badRequest(`${label} must be from ${min} to ${max}`);
        next[key] = Number(value);
      }
    }
    req.body = { ...current, ...next };
    if (section === 'features' && req.body.onlinePayment === false && req.body.cashPayment !== true) throw ApiError.badRequest('Keep at least one way to pay: online or pay at property');
  }
  // Business setup: legal details are master admin only; support contacts are checked wherever the brand is saved
  if (section === 'company') {
    if (req.admin.role !== 'master') throw ApiError.forbidden('Only the master admin can change business details');
    req.body = cleanCompany(req.body);
  }
  if (section === 'brand') req.body = cleanSupport(req.body);
  if (section === 'messaging') {
    if (req.admin.role !== 'master') throw ApiError.forbidden('Only the master admin can change message settings');
    req.body = cleanMessaging(req.body);
  }
  if (section === 'markup') {
    if (req.admin.role !== 'master') throw ApiError.forbidden('Only the master admin can change the markup');
    const current = (await getSettings({ fresh: true })).markup;
    const next = {};
    for (const service of MARKUP_SERVICES) {
      const rule = req.body?.[service] ?? current[service];
      const value = Number(rule?.value);
      const max = rule?.type === 'flat' ? 100000 : 200;
      if (!['percent', 'flat'].includes(rule?.type) || rule.value === '' || !(value >= 0 && value <= max)) throw ApiError.badRequest(`${service} markup: choose percent (0–200) or a flat amount (0–1,00,000)`);
      next[service] = { type: rule.type, value };
    }
    req.body = next;
  }
  if (section === 'commission') {
    const rates = {};
    for (const key of ['defaultRate', 'hotel', 'bus', 'flight']) {
      const value = req.body?.[key];
      if (value === undefined && key === 'defaultRate') continue;
      if (value === '' || value === null || value === undefined || !(Number(value) >= 0 && Number(value) <= 100)) throw ApiError.badRequest('Enter a commission between 0 and 100% for hotels, buses and flights');
      rates[key] = Number(value);
    }
    req.body = { ...(await getSettings({ fresh: true })).commission, ...rates };
  }
  if (section === 'featuredStays') req.body = await saveFeaturedStays(req.body);
  if (section === 'popularDestinations') req.body = cleanPopularSettings(req.body);
  const { partnerTerms, ...s } = await updateSettingsSection(section, req.body, req.admin._id);
  if (section === 'markup') await applyMarkupToListings();
  if (section === 'features') await applyVisibility();
  audit(req, `settings.${section}`, 'Setting', null);
  ok(res, section === 'storage' ? { ...s, storageStatus: await storageStatus() } : s, undefined, 'Settings saved');
}

// ─── Hotel API (master only) ───
export async function hotelApiStatus(_req, res) {
  const provider = hotelProvider();
  const [total, visible, last] = await Promise.all([
    Property.countDocuments({ source: 'api' }),
    Property.countDocuments({ source: 'api', isVisible: true }),
    Property.findOne({ source: 'api' }).sort({ updatedAt: -1 }).select('updatedAt').lean(),
  ]);
  ok(res, {
    provider: provider?.name || null,
    sandbox: Boolean(provider?.sandbox),
    enabled: (await getSettings({ fresh: true })).features.apiHotels === true,
    hotels: total, visible, updatedAt: last?.updatedAt || null,
    bus: { provider: env.busProvider, sandbox: env.busProvider === 'mock' },
    flight: { provider: env.flightProvider, sandbox: env.flightProvider === 'mock' },
  });
}
export async function hotelApiSync(req, res) {
  const result = await syncHotels();
  audit(req, 'hotelApi.sync', 'Property', null, result);
  ok(res, result, undefined, `${result.hotels} hotels updated${result.failedCities ? `, ${result.failedCities} destination(s) could not be read` : ''}`);
}

// ─── Partner terms PDF (Business setup, master only) ───
async function savePartnerTerms(req, value) {
  const previous = (await getSettings({ fresh: true })).partnerTerms.file;
  await updateSettingsSection('partnerTerms', value, req.admin._id);
  if (previous) await removePrivateFile(previous);
  audit(req, 'settings.partnerTerms', 'Setting', null);
}
export async function uploadPartnerTerms(req, res) {
  if (!req.file) throw ApiError.badRequest('Choose a PDF file');
  if (req.file.mimetype !== 'application/pdf') {
    await removePrivateFile(req.file.key);
    throw ApiError.badRequest('The partner terms must be a PDF file');
  }
  const value = { file: req.file.key, name: String(req.file.originalname).slice(0, 120), uploadedAt: new Date() };
  await savePartnerTerms(req, value);
  ok(res, { available: true, name: value.name, uploadedAt: value.uploadedAt }, undefined, 'Partner terms uploaded');
}
export async function removePartnerTerms(req, res) {
  await savePartnerTerms(req, { file: '', name: '', uploadedAt: null });
  ok(res, { available: false }, undefined, 'Partner terms removed');
}

export async function uploadAsset(req, res) {
  if (!req.file) throw ApiError.badRequest('Choose a file');
  ok(res, { url: req.file.url });
}

// ─── Reviews ───
export async function reviews(req, res) {
  const { filter, skip, limit, page, sort } = buildListQuery(req.query, { searchFields: ['comment', 'title'], filterFields: ['rating', 'property'] });
  if (req.query.rating) filter.rating = Number(req.query.rating);
  if (!req.query.status) filter.status = { $ne: 'rejected' };
  const [items, total] = await Promise.all([
    Review.find(filter).sort(sort).skip(skip).limit(limit).populate('user', 'name phone').populate('property', 'name').lean(),
    Review.countDocuments(filter),
  ]);
  ok(res, items, pageMeta(total, page, limit));
}

// ─── Support ───
export async function tickets(req, res) {
  const { filter, skip, limit, page, sort } = buildListQuery(req.query, { searchFields: ['subject'], filterFields: ['status', 'category'] });
  const [items, total] = await Promise.all([
    SupportTicket.find(filter).sort(sort).skip(skip).limit(limit).populate('user', 'name phone').populate('booking', 'bookingCode type').lean(),
    SupportTicket.countDocuments(filter),
  ]);
  ok(res, items, pageMeta(total, page, limit));
}
export async function replyTicket(req, res) {
  const t = await SupportTicket.findById(req.params.id);
  if (!t) throw ApiError.notFound();
  if (req.body.message) t.messages.push({ from: 'admin', text: req.body.message });
  if (req.body.status) t.status = req.body.status;
  await t.save();
  // tell the guest, so they don't have to keep checking
  if (req.body.message && t.user) await notify({ recipientType: 'user', recipient: t.user, title: 'Support replied', body: `${t.subject}: ${String(req.body.message).slice(0, 120)}`, type: 'support_reply', data: { ticketId: t._id } });
  ok(res, t);
  pushTicket(t._id);
}

// ─── Bookings (all services) — admin specific extras ───
export async function bookingStats(_req, res) {
  const stats = await Booking.aggregate([{ $group: { _id: { type: '$type', status: '$status' }, count: { $sum: 1 } } }]);
  ok(res, stats);
}

// ─── Audit / notifications / AI logs ───
export async function auditLogs(req, res) {
  const { filter, skip, limit, page } = buildListQuery(req.query, { searchFields: ['action', 'actorName'], filterFields: ['entity', 'actorType'] });
  const [items, total] = await Promise.all([AuditLog.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(), AuditLog.countDocuments(filter)]);
  ok(res, items, pageMeta(total, page, limit));
}
export async function notifications(_req, res) {
  const items = await Notification.find({ recipientType: 'admin' }).sort({ createdAt: -1 }).limit(50).lean();
  ok(res, items, { unread: items.filter((n) => !n.read).length });
}
export async function markNotificationsRead(_req, res) {
  await Notification.updateMany({ recipientType: 'admin', read: false }, { read: true });
  ok(res, null);
}
export async function aiConversations(_req, res) {
  ok(res, await AiConversation.find().sort({ updatedAt: -1 }).limit(100).populate('user', 'name phone').lean());
}

// ── Developer → Env management (master only). Audit entries name the keys, never the values. ──
onSettingsApplied(async () => {
  await applyVisibility(); // the hotel API may have been switched on or off
  publish('settings'); // push config and feature status for open screens
});

export async function envList(_req, res) {
  ok(res, await describeEnvSettings());
}

export async function envSave(req, res) {
  const keys = await saveEnvSettings(req.body.values, req.admin._id);
  audit(req, 'env.update', 'EnvSetting', null, { keys });
  ok(res, await describeEnvSettings(), undefined, 'Saved');
}

export async function envReset(req, res) {
  await resetEnvSetting(req.params.key);
  audit(req, 'env.reset', 'EnvSetting', null, { key: req.params.key });
  ok(res, await describeEnvSettings(), undefined, 'Now using the server’s .env value');
}
