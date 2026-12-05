import Property from '../../models/Property.js';
import RoomType from '../../models/RoomType.js';
import { SyncLog } from '../../models/Misc.js';
import { emitSyncFailure } from '../messaging/booking.events.js';
import { toDay, isoDay, addDays } from '../../utils/helpers.js';
import { today } from '../../utils/clock.js';

/**
 * Channel manager integration (STAAH / AxisRooms / …).
 *
 * Every provider adapter implements the same contract so the rest of the
 * platform never depends on a specific vendor:
 *   testConnection(property)                     → { ok, message }
 *   pushAvailability(property, payload)          → { ok, message }
 *   pushRates(property, payload)                 → { ok, message }
 *   parseWebhook(body, headers)                  → { kind: 'booking'|'modification'|'cancellation', hotelCode, booking }
 *
 * Real adapters are added once the client obtains API credentials + docs from the provider.
 */
const mockAdapter = {
  name: 'mock',
  async testConnection(p) {
    return { ok: Boolean(p.channelManager?.hotelCode), message: p.channelManager?.hotelCode ? 'Sandbox connection OK' : 'Hotel code missing' };
  },
  async pushAvailability(_p, payload) {
    const restricted = payload.nights.filter((n) => n.closed || n.cta || n.ctd || n.minStay > 1 || n.maxStay).length;
    return {
      ok: true,
      message: `Pushed ${payload.nights.length} night(s) for room ${payload.roomCode} (${restricted} with restrictions/stop-sale, sandbox)`,
    };
  },
  async pushRates(_p, payload) {
    return { ok: true, message: `Pushed ${payload.nights.length} night(s) rates (sandbox)` };
  },
  parseWebhook(body) {
    // Sandbox format: { kind, hotelCode, booking: { ref, roomCode, checkIn, checkOut, rooms, guest:{name,email,phone}, amount } }
    return body;
  },
};

const pending = (name) => ({
  name,
  async testConnection() { return { ok: false, message: `${name} adapter pending API credentials & documentation` }; },
  async pushAvailability() { return { ok: false, message: `${name} adapter not configured` }; },
  async pushRates() { return { ok: false, message: `${name} adapter not configured` }; },
  parseWebhook() { throw new Error(`${name} webhook parser not implemented`); },
});

export const ADAPTERS = { mock: mockAdapter, staah: pending('STAAH'), axisrooms: pending('AxisRooms') };
const adapterFor = (p) => ADAPTERS[p?.channelManager?.provider] || mockAdapter;

async function log(property, provider, direction, kind, res, payload) {
  await SyncLog.create({ property, provider, direction, kind, status: res.ok ? 'success' : 'failed', message: res.message, payload });
  // a failed connection test is already on the admin's screen
  if (!res.ok && kind !== 'mapping') emitSyncFailure(property, res.message);
  await Property.updateOne({ _id: property }, { 'channelManager.lastSyncAt': new Date(), 'channelManager.lastSyncStatus': res.ok ? 'ok' : res.message });
}

export const channelManager = {
  providers: Object.keys(ADAPTERS),

  async testConnection(propertyId) {
    const p = await Property.findById(propertyId).lean();
    const res = await adapterFor(p).testConnection(p);
    await log(propertyId, p.channelManager?.provider, 'push', 'mapping', res);
    return res;
  },

  /** Called after every inventory change (booking, cancellation, vendor edit). No-op if not connected. */
  async pushAvailability(propertyId, roomTypeId, from, to) {
    const p = await Property.findById(propertyId).lean();
    if (!p?.channelManager?.enabled) return;
    const rt = await RoomType.findById(roomTypeId).lean();
    if (!rt) return;
    // Same price guests see here (calendar price → pricing rule → weekend → base, then live deal).
    // Imported lazily: inventory → channel manager → pricing → inventory would be a cycle.
    const [{ getAvailability }, { nightlyRates }] = await Promise.all([import('../inventory.service.js'), import('../pricing.service.js')]);
    const end = addDays(toDay(to), 1); // `to` is included
    const { nights } = (await getAvailability([rt], from, end))[String(rt._id)];
    const rates = await nightlyRates(rt, from, end, nights);
    const rateOn = new Map(rates.map((r) => [isoDay(r.date), r]));
    const activePlans = (rt.ratePlans || []).filter((rp) => rp.isActive !== false);
    const stopped = Boolean(rt.ratePlans?.length) && !activePlans.length; // every plan stopped = stop sell on the OTAs too
    const payload = {
      hotelCode: p.channelManager.hotelCode,
      roomCode: rt.channelRoomId || String(roomTypeId),
      nights: nights.map((n) => {
        const iso = isoDay(n.date);
        const r = rateOn.get(iso);
        const base = r?.amount ?? rt.basePrice;
        const preDealBase = r?.original ?? base;
        const plans = activePlans.map((rp) => {
          const override = n.planPrices?.[rp.code] ?? n.planPrices?.[rp.mealPlan];
          return {
            code: rp.channelRatePlanId || rp.code,
            mealPlan: rp.mealPlan,
            isActive: rp.isActive !== false,
            price: override !== null && override !== undefined ? Number(override) : Math.max(0, base + (rp.priceAdjustment || 0)),
            extraPersonCharge: n.extraPersonCharge ?? rp.extraPersonCharge ?? rt.extraAdultCharge ?? 0,
          };
        });
        return {
          date: iso,
          available: stopped ? 0 : n.available,
          price: preDealBase,
          extraPersonCharge: n.extraPersonCharge ?? rt.extraAdultCharge ?? 0,
          closed: stopped || n.closed,
          minStay: n.minStay || 1,
          maxStay: n.maxStay || null,
          cta: Boolean(n.cta),
          ctd: Boolean(n.ctd),
          plans,
        };
      }),
    };
    const adapter = adapterFor(p);
    const res = await adapter.pushAvailability(p, payload);
    await log(propertyId, adapter.name, 'push', 'availability', res, { roomCode: payload.roomCode, nights: payload.nights.length });
  },

  /** Resend the next 90 days for every active room — after a price rule, deal or room price changes. */
  async pushProperty(propertyId) {
    const p = await Property.findById(propertyId).select('channelManager').lean();
    if (!p?.channelManager?.enabled) return 0;
    const rooms = await RoomType.find({ property: propertyId, isActive: true }).select('_id').lean();
    for (const r of rooms) await this.pushAvailability(propertyId, r._id, today(), addDays(today(), 90));
    return rooms.length;
  },

  /** Inbound reservation / modification / cancellation from an OTA via the channel manager. */
  async handleWebhook(provider, body, headers) {
    const adapter = ADAPTERS[provider];
    if (!adapter) throw new Error('Unknown channel manager provider');
    const evt = adapter.parseWebhook(body, headers);
    const property = await Property.findOne({ 'channelManager.hotelCode': evt.hotelCode, 'channelManager.provider': provider, 'channelManager.enabled': true });
    if (!property) {
      await SyncLog.create({ provider, direction: 'webhook', kind: evt.kind, status: 'skipped', message: `No property mapped to hotel code ${evt.hotelCode}` });
      return { ok: false, message: 'Hotel not mapped' };
    }
    const { applyChannelEvent } = await import('../booking.service.js');
    let result;
    try {
      result = await applyChannelEvent(property, evt);
    } catch (e) {
      emitSyncFailure(property._id, `An incoming ${evt.kind} could not be applied: ${e.message}`);
      throw e;
    }
    if (!result.ok) emitSyncFailure(property._id, result.message);
    await SyncLog.create({ property: property._id, provider, direction: 'webhook', kind: evt.kind, status: result.ok ? 'success' : 'failed', message: result.message, payload: evt });
    return result;
  },
};
