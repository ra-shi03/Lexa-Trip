import { notify } from '../../services/notification/notification.service.js';
import Booking from '../../models/Booking.js';
import Property from '../../models/Property.js';
import { Review, SupportTicket, AuditLog, Notification, AiConversation } from '../../models/Misc.js';
import { pushTicket } from '../../services/support.service.js';
import { getSettings, updateSettingsSection, SETTINGS_SECTIONS } from '../../services/settings.service.js';
import { isAiConfigured, generate, aiProvider, AI_PROVIDERS } from '../../services/ai/llm.js';
import { storageStatus, cloudinaryConfigured, SERVER_MODE, STORAGE_PROVIDERS } from '../../services/storage.service.js';
import { saveFeaturedStays } from '../../services/featured.service.js';
import { pushConfigured } from '../../services/push.service.js';
import { cleanPopularSettings } from '../../services/destination.service.js';
import { gscConfigured } from '../../services/seo/gsc.service.js';
import { cleanMessaging } from '../../services/messaging/settings.js';
import { MARKUP_SERVICES } from '../../services/markup.service.js';
import { applyMarkupToListings, applyVisibility, syncHotels } from '../../services/supplierHotels.service.js';
import { busProvider } from '../../services/providers/bus/index.js';
import { flightProvider } from '../../services/providers/flight/index.js';
import { hotelProvider } from '../../services/providers/hotel/index.js';
import { cleanCompany, cleanSupport } from '../../services/company.service.js';
import { removePrivateFile } from '../../services/privateStorage.service.js';
import { availableFrom, gatewayByName, REAL_GATEWAYS } from '../../services/payment/gateway.js';
import { audit } from '../../services/audit.service.js';
import { cleanCharges, withLabels } from '../../services/cancellationCharge.service.js';
import { walletOverview } from '../../services/supplierWallet.service.js';
import { retrySupplierHolds } from '../../services/booking.service.js';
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
    payment: { provider: env.payment.provider, configured: env.payment.provider === 'mock' || Boolean(env.payment.razorpayKeyId || env.payment.phonepeClientId) },
    ai: { configured: await isAiConfigured() },
    sms: { provider: env.otpProvider, configured: env.otpProvider !== 'console' },
    email: { configured: Boolean(env.smtp.host) },
    bus: { provider: busProvider().name, sandbox: busProvider().sandbox },
    flight: { provider: flightProvider().name, sandbox: flightProvider().sandbox },
    channelManager: { provider: 'mock', sandbox: true }, // no live adapter yet (services/channelManager)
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
  // who may publish is the master admin's choice: a sub-admin's save keeps it as it is
  if (section === 'seo' && req.admin.role !== 'master') req.body = { ...req.body, publishing: (await getSettings()).seo.publishing };
  // the cancellation charges change only on their own page (master admin)
  if (section === 'booking') req.body = { ...req.body, cancellationCharges: (await getSettings({ fresh: true })).booking.cancellationCharges };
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
  // Which AI company and model is paid for is chosen on the AI model page (master only)
  if (section === 'integrations' && req.admin.role !== 'master') {
    const kept = (await getSettings({ fresh: true })).integrations;
    // the payment gateway switches are the master admin's (Payment gateways page)
    req.body = { ...req.body, ai: kept.ai, wallet: kept.wallet, payment: { ...req.body.payment, gateways: kept.payment?.gateways } };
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
  // Not awaited: the save answers at once and list prices follow a moment later
  if (section === 'markup') applyMarkupToListings().catch((err) => console.error('[markup] list prices not updated:', err.message));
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
    bus: { provider: busProvider().name, sandbox: busProvider().sandbox },
    flight: { provider: flightProvider().name, sandbox: flightProvider().sandbox },
  });
}
let syncing = null;
export async function hotelApiSync(req, res) {
  // a real supplier can take minutes for many destinations: answer early and let it finish
  syncing ||= syncHotels()
    .then((result) => { audit(req, 'hotelApi.sync', 'Property', null, result); return result; })
    .finally(() => { syncing = null; });
  const result = await Promise.race([syncing, new Promise((resolve) => { setTimeout(resolve, 20000).unref(); })]);
  if (!result) {
    syncing.catch((e) => console.error('[hotel-api] sync', e.message));
    return ok(res, { running: true }, undefined, 'Still fetching hotels. Check the count here in a few minutes.');
  }
  return ok(res, result, undefined, `${result.hotels} hotels updated${result.failedCities ? `, ${result.failedCities} destination(s) could not be read` : ''}`);
}
export async function hotelApiTest(_req, res) {
  const provider = hotelProvider();
  if (!provider) throw ApiError.badRequest('Choose a hotel API in Env management first');
  try {
    const result = provider.check ? await provider.check() : { ok: true, message: 'Sandbox hotels: nothing to connect to' };
    ok(res, result, undefined, result.message);
  } catch (e) {
    throw ApiError.badRequest(e.detail ? `FlyShop: ${e.detail}` : e.message);
  }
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
export async function notifications(req, res) {
  const items = await Notification.find({ recipientType: 'admin', ...(req.admin.role !== 'master' && { masterOnly: { $ne: true } }) }).sort({ createdAt: -1 }).limit(50).lean();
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

// ── Developer → AI model (master only) ──
async function aiOverview() {
  const [settings, groups] = await Promise.all([getSettings({ fresh: true }), describeEnvSettings()]);
  const keys = new Map(groups.flatMap((g) => g.fields).map((f) => [f.key, f.source]));
  const chosen = settings.integrations.ai || {};
  return {
    provider: chosen.provider || 'gemini',
    model: chosen.model || '',
    assistantName: chosen.assistantName || 'Lexa AI',
    working: await isAiConfigured(),
    providers: AI_PROVIDERS.map((p) => ({ id: p.id, label: p.label, keyName: p.keyName, keySet: Boolean(p.key()), keySource: keys.get(p.keyName), defaultModel: p.defaultModel() })),
  };
}

/** The provider, model and key to try: what was typed, else what is saved. The key is never sent back. */
function aiChoice({ provider: id, model, key }) {
  const provider = aiProvider(id);
  if (!provider) throw ApiError.badRequest('Choose an AI company');
  const use = String(key || '').trim() || provider.key();
  if (!use) throw ApiError.badRequest(`Enter the ${provider.label} API key first`);
  return { provider, model: String(model || '').trim(), key: use };
}
const aiError = (e, key) => ApiError.badRequest(String(e.name === 'TimeoutError' ? 'The AI service took too long to answer' : e.message).replaceAll(key, '<key>').slice(0, 300));

export async function aiGet(_req, res) {
  ok(res, await aiOverview());
}

export async function aiModels(req, res) {
  const choice = aiChoice(req.body);
  try {
    ok(res, await choice.provider.models(choice.key));
  } catch (e) {
    throw aiError(e, choice.key);
  }
}

export async function aiTest(req, res) {
  const choice = aiChoice(req.body);
  if (!choice.model) throw ApiError.badRequest('Choose a model');
  const started = Date.now();
  try {
    // the same JSON style the app asks for, so a model that can't do it is caught here
    const out = await generate({ system: 'You are a test. Return ONLY JSON: {"reply": string}', messages: [{ role: 'user', content: 'Say hello from LexaTrip in under 10 words.' }], json: true, maxTokens: 200 }, choice);
    ok(res, { reply: String(out.reply || '').slice(0, 200), ms: Date.now() - started });
  } catch (e) {
    throw aiError(e, choice.key);
  }
}

export async function aiSave(req, res) {
  const provider = String(req.body.provider || '');
  const model = String(req.body.model || '').trim();
  const assistantName = String(req.body.assistantName || '').trim().slice(0, 40) || 'Lexa AI';
  const adapter = aiProvider(provider);
  if (!adapter && provider !== 'none') throw ApiError.badRequest('Choose an AI company, or switch AI off');
  if (adapter && !/^[\w.:-]{2,100}$/.test(model)) throw ApiError.badRequest('Choose a model');
  const key = String(req.body.key || '').trim();
  if (adapter && key) await saveEnvSettings({ [adapter.keyName]: key }, req.admin._id);
  const current = (await getSettings({ fresh: true })).integrations;
  await updateSettingsSection('integrations', { ...current, ai: { ...current.ai, provider, model: adapter ? model : current.ai?.model, assistantName } }, req.admin._id);
  audit(req, 'ai.update', 'Setting', null, { provider, model, keyChanged: Boolean(key) });
  ok(res, await aiOverview(), undefined, 'Saved');
}


// ── Developer → Payment gateways (master only) ──
// the keys, help text and webhook address of each gateway come from its adapter (services/payment/gateway.js)
const GATEWAY_KEYS = Object.fromEntries(REAL_GATEWAYS.map((id) => [id, gatewayByName(id).fields]));

async function gatewaysOverview() {
  const [settings, groups] = await Promise.all([getSettings({ fresh: true }), describeEnvSettings()]);
  const fields = new Map(groups.flatMap((g) => g.fields).map((f) => [f.key, f]));
  const on = settings.integrations.payment?.gateways || {};
  const open = availableFrom(settings).map((g) => g.name);
  return {
    gateways: REAL_GATEWAYS.map((id) => ({
      id,
      label: gatewayByName(id).label,
      help: gatewayByName(id).help,
      redirect: Boolean(gatewayByName(id).redirect),
      enabled: on[id] === true,
      configured: gatewayByName(id).configured(),
      showing: open.includes(id), // switched on AND keys present: guests can pay with it
      fields: GATEWAY_KEYS[id].map((key) => {
        const { check, current, ...f } = fields.get(key) || { key };
        return f;
      }),
    })),
    sandbox: open.includes('mock'),
    webhooks: Object.fromEntries(REAL_GATEWAYS.map((id) => [id, `${env.publicUrl}/api/v1${gatewayByName(id).webhook}`])),
  };
}

export async function gatewaysGet(_req, res) {
  ok(res, await gatewaysOverview());
}

/** { enabled: { razorpay: bool, phonepe: bool }, values: { KEY: 'new value' } } — empty values are left as they are */
export async function gatewaysSave(req, res) {
  const enabled = req.body.enabled || {};
  const values = Object.fromEntries(Object.entries(req.body.values || {}).filter(([k]) => Object.values(GATEWAY_KEYS).flat().includes(k)));
  if (Object.values(req.body.values || {}).some((v) => String(v ?? '').trim()) && !Object.keys(values).length) throw ApiError.badRequest('Those values cannot be changed here');
  if (Object.values(values).some((v) => String(v ?? '').trim())) await saveEnvSettings(values, req.admin._id);

  const current = (await getSettings({ fresh: true })).integrations;
  const gateways = { ...current.payment?.gateways };
  for (const id of REAL_GATEWAYS) if (typeof enabled[id] === 'boolean') gateways[id] = enabled[id];
  // a switch that cannot work is refused, so the guest never meets an empty payment step
  for (const id of REAL_GATEWAYS) if (gateways[id] && !gatewayByName(id).configured()) throw ApiError.badRequest(`Save the ${gatewayByName(id).label} keys before switching it on`);
  await updateSettingsSection('integrations', { ...current, payment: { ...current.payment, gateways } }, req.admin._id);
  audit(req, 'payment.gateways', 'Setting', null, { gateways, keys: Object.keys(values).filter((k) => String(values[k] ?? '').trim()) });
  ok(res, await gatewaysOverview(), undefined, 'Saved');
}

// ── Supplier wallet (FlyShop prepaid balance; master only: it is money) ──
async function walletPage(fresh) {
  const overview = await walletOverview({ fresh });
  const waiting = await Booking.find({ status: 'pending_approval', 'supplierHold.reason': { $exists: true } })
    .select('+supplierHold bookingCode type snapshot trip pricing.totalAmount primaryGuest createdAt').sort({ createdAt: 1 }).limit(100).lean();
  return {
    ...overview,
    portal: { phone: '9218501850', where: 'FlyShop partner portal → My Partner → add a top-up request' },
    bookings: waiting.map((b) => ({
      id: b._id, code: b.bookingCode, type: b.type, guest: b.primaryGuest?.name,
      what: b.type === 'hotel' ? b.snapshot?.propertyName : `${b.trip?.from || ''} → ${b.trip?.to || ''}`,
      total: b.pricing?.totalAmount, since: b.supplierHold?.since, attempts: b.supplierHold?.attempts || 0,
      reason: b.supplierHold?.reason, error: b.supplierHold?.error,
    })),
  };
}

export async function walletGet(req, res) {
  ok(res, await walletPage(req.query.fresh === '1'));
}

export async function walletSave(req, res) {
  const level = Number(req.body.lowBalance);
  if (!Number.isFinite(level) || level < 0 || level > 100_000_000) throw ApiError.badRequest('Enter the warning amount in rupees');
  const current = (await getSettings({ fresh: true })).integrations;
  await updateSettingsSection('integrations', { ...current, wallet: { ...current.wallet, lowBalance: Math.round(level) } }, req.admin._id);
  audit(req, 'wallet.threshold', 'Setting', null, { lowBalance: Math.round(level) });
  ok(res, await walletPage(false), undefined, 'Saved');
}

/** After a top-up: try the waiting bookings now (one, or all) instead of waiting for the next check */
export async function walletRetry(req, res) {
  const done = await retrySupplierHolds({ id: req.body?.id });
  audit(req, 'wallet.retry', 'Booking', req.body?.id || null, { confirmed: done });
  ok(res, { confirmed: done, ...(await walletPage(true)) }, undefined, done ? `${done} booking(s) confirmed` : 'Tried again: nothing could be confirmed yet');
}

// ── Settings → Cancellation charges (master only) ──
export async function cancellationChargesGet(_req, res) {
  ok(res, withLabels((await getSettings({ fresh: true })).booking.cancellationCharges));
}

export async function cancellationChargesSave(req, res) {
  const booking = (await getSettings({ fresh: true })).booking;
  const rules = cleanCharges(req.body, booking.cancellationCharges);
  await updateSettingsSection('booking', { ...booking, cancellationCharges: rules }, req.admin._id);
  audit(req, 'cancellation.charges', 'Setting', null, { enabled: rules.enabled, basis: rules.basis, tiers: rules.tiers.filter((t) => t.enabled).map((t) => `${t.key}:${t.percent}%`) });
  ok(res, withLabels(rules), undefined, 'Saved');
}
