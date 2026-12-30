import { getSettings } from '../../services/settings.service.js';
import PropertyChange from '../../models/PropertyChange.js';
import * as review from '../../services/propertyReview.service.js';
import mongoose from 'mongoose';
import Property from '../../models/Property.js';
import RoomType from '../../models/RoomType.js';
import Booking from '../../models/Booking.js';
import { Inventory, PricingRule } from '../../models/Inventory.js';
import { SyncLog } from '../../models/Misc.js';
import { inventoryGrid, bulkUpdate, cloneInventory, updateRatePlanFromInventory, exportInventoryWorkbook } from '../../services/inventory.service.js';
import { channelManager } from '../../services/channelManager/index.js';
import { cancelBooking, supplierRequestId } from '../../services/booking.service.js';
import { emitBookingEvent } from '../../services/messaging/booking.events.js';
import { snapshotFinancials } from '../../services/documents/snapshot.js';
import { notify } from '../../services/notification/notification.service.js';
import { audit } from '../../services/audit.service.js';
import { ok, created } from '../../utils/response.js';
import { ApiError } from '../../utils/ApiError.js';
import { buildListQuery, pageMeta } from '../../utils/queryBuilder.js';
import { slugify, toDay, addDays, randomCode, toCsv } from '../../utils/helpers.js';
import Deal from '../../models/Deal.js';
import { Category } from '../../models/Catalog.js';
import { prepareDeal, dealRows, dealStatus, DEAL_LIMITS } from '../../services/deal.service.js';
import { publish } from '../../services/live.service.js';
import { emitTo, ROOMS } from '../../services/socket.service.js';
import { bookingFilters, propertyFilters, propertyFilterOptions } from '../../services/listFilters.service.js';
import { editorOptions, keepApproved, createRequest, vendorRequests, adminRequests, decideRequest } from '../../services/catalogRequest.service.js';

import { today, daysFromToday, dayStart, platformTimezone } from '../../utils/clock.js';
/**
 * Property / room / inventory / booking management shared by the Vendor panel
 * (scoped to the logged-in vendor) and the Admin panel (all vendors).
 */
// not awaited: a slow or failing channel manager must never block saving here
const syncPrices = (propertyId) => { channelManager.pushProperty(propertyId).catch((e) => console.warn('[channel] price sync failed:', e.message)); };

function assertValidRoomPrices(body = {}) {
  const base = Number(body.basePrice);
  if (!(base >= 1)) throw ApiError.badRequest('Weekday price / night must be greater than ₹0');
  if (body.weekendPrice !== undefined && body.weekendPrice !== null && body.weekendPrice !== '') {
    if (!(Number(body.weekendPrice) >= 1)) {
      throw ApiError.badRequest('Weekend price (Sat/Sun) cannot be ₹0 — enter a positive amount or leave blank');
    }
  }
  const wknd = body.weekendPrice ? Number(body.weekendPrice) : base;
  for (const rp of body.ratePlans || []) {
    const adj = Number(rp.priceAdjustment || 0);
    if (base + adj < 1 || wknd + adj < 1) {
      throw ApiError.badRequest(`Rate plan “${rp.name || rp.code}” brings the nightly price to ₹0 or below`);
    }
  }
}

export function propertyManager(mode) {
  const isVendor = mode === 'vendor';
  const scope = (req) => (isVendor ? { vendor: req.vendor._id } : {});
  const actor = (req) => (isVendor ? 'vendor' : 'admin');

  async function ownProperty(req, id = req.params.id) {
    const p = await Property.findOne({ _id: id, ...scope(req) });
    if (!p) throw ApiError.notFound('Property not found');
    // API hotels are managed by the supplier (a sync overwrites them): only show/hide and featured can be changed
    if (p.source === 'api' && req.method !== 'GET' && !Object.keys(req.body || {}).every((k) => ['isVisible', 'isFeatured'].includes(k))) {
      throw ApiError.badRequest('This hotel comes from the hotel API and can’t be edited here');
    }
    return p;
  }

  /** Collections like "Deals of the day" are filled automatically — they can't be a property's type. */
  async function assertPropertyType(categoryId) {
    if (!categoryId) return;
    const c = await Category.findById(categoryId).select('kind name').lean();
    if (!c) throw ApiError.badRequest('Unknown property type');
    if (c.kind === 'deals') throw ApiError.badRequest(`“${c.name}” is filled automatically from live deals — choose a property type like Hotel or Villa`);
  }

  /**
   * Vendor listing edits: refused while waiting for approval; on a live property they are staged.
   * Returns true when the edit must be staged instead of saved. Admin edits are always direct.
   */
  async function needsReview(property) {
    if (!isVendor) return false;
    await review.assertEditable(property);
    return property.status === 'approved';
  }
  const STAGED = 'Saved. Send the changes for approval — guests see the current version until then';

  async function refreshMinPrice(propertyId) {
    const r = await RoomType.find({ property: propertyId, isActive: true }).select('basePrice').lean();
    await Property.updateOne({ _id: propertyId }, { minPrice: r.length ? Math.min(...r.map((x) => x.basePrice)) : 0 });
  }

  return {
    // ─── Properties ───
    async list(req, res) {
      const { skip, limit, page, sort } = buildListQuery(req.query);
      const { filter, counts } = await propertyFilters(req.query, isVendor ? req.vendor._id : null);
      const [items, total] = await Promise.all([
        Property.find(filter).sort(sort).skip(skip).limit(limit).populate('category', 'name').populate('address.city', 'name').populate('vendor', 'businessName email').lean(),
        Property.countDocuments(filter),
      ]);
      const changes = await PropertyChange.find({ property: { $in: items.map((i) => i._id) } }).select('property status').lean();
      const changeOf = new Map(changes.map((c) => [String(c.property), c.status]));
      ok(res, items.map((i) => ({ ...i, changeStatus: changeOf.get(String(i._id)) })), { ...pageMeta(total, page, limit), counts });
    },
    async filterOptions(_req, res) {
      ok(res, await propertyFilterOptions());
    },
    async get(req, res) {
      const p = await Property.findOne({ _id: req.params.id, ...scope(req) }).populate('vendor', 'businessName email phone status').lean();
      if (!p) throw ApiError.notFound();
      const rooms = await RoomType.find({ property: p._id }).lean();
      const change = await review.changeFor(p._id);
      const summary = change && await review.changeSummary(await Property.findById(p._id), change);
      // the owner keeps editing their proposed version; the admin sees the live one plus the list of changes
      if (isVendor && change) return ok(res, { ...p, ...change.data, rooms: review.withRoomChanges(rooms, change), change: summary });
      // read-only review screen: ids replaced by names (the editor needs the raw ids, so only on ?view)
      if (!isVendor && req.query.view) {
        await Property.populate(p, [{ path: 'category', select: 'name' }, { path: 'address.city', select: 'name' }, { path: 'address.state', select: 'name country' }, { path: 'amenities', select: 'name' }]);
        await RoomType.populate(rooms, { path: 'amenities', select: 'name' });
      }
      return ok(res, { ...p, rooms, change: summary });
    },
    async create(req, res) {
      if (isVendor) {
        if ((await getSettings()).features?.propertyListing === false) throw ApiError.forbidden('Adding new properties is paused at the moment');
        const count = await Property.countDocuments({ vendor: req.vendor._id });
        if (count >= (req.vendor.permissions?.maxProperties ?? 10)) throw ApiError.forbidden('Property limit reached — contact admin to increase it');
      }
      const body = { ...req.body };
      await assertPropertyType(body.category);
      if (isVendor) await keepApproved(body);
      delete body.starRating; // ratings come only from guest reviews
      delete body.rating;
      body.vendor = isVendor ? req.vendor._id : body.vendor;
      if (!body.vendor) throw ApiError.badRequest('Vendor is required');
      body.slug = slugify(body.slug || `${body.name}-${randomCode('', 4).toLowerCase()}`);
      body.status = isVendor ? 'draft' : body.status || 'approved';
      delete body.isFeatured;
      if (isVendor) { delete body.isVisible; delete body.statusNote; }
      const p = await Property.create(body);
      audit(req, 'property.create', 'Property', p._id);
      created(res, p);
    },
    async update(req, res) {
      const p = await ownProperty(req);
      const body = { ...req.body };
      if (body.category) await assertPropertyType(body.category?._id || body.category);
      delete body.vendor;
      delete body.rating;
      delete body.starRating; // ratings come only from guest reviews
      delete body.minPrice;
      if (isVendor) await keepApproved(body, p);
      if (isVendor) {
        delete body.status;
        delete body.isFeatured;
        delete body.statusNote;
        delete body.isVisible;
      }
      if (body.slug) body.slug = slugify(body.slug);
      if (p.source === 'api' && body.isVisible !== undefined) await Property.updateOne({ _id: p._id }, { 'supplier.hidden': body.isVisible === false });
      if (await needsReview(p)) {
        const change = await review.stageProperty(p, body);
        return ok(res, p, undefined, change ? STAGED : 'No changes');
      }
      p.set(body);
      await p.save();
      audit(req, 'property.update', 'Property', p._id);
      ok(res, p, undefined, 'Property saved');
    },
    async remove(req, res) {
      const p = await ownProperty(req);
      if (p.source === 'api') throw ApiError.badRequest('This hotel comes from the hotel API. Hide it instead.');
      if (isVendor) await review.assertEditable(p);
      const active = await Booking.exists({ property: p._id, status: { $in: ['confirmed', 'pending_approval', 'checked_in'] } });
      if (active) throw ApiError.conflict('This property has active bookings. Hide it instead of deleting.');
      await Promise.all([RoomType.deleteMany({ property: p._id }), Inventory.deleteMany({ property: p._id }), PricingRule.deleteMany({ property: p._id }), PropertyChange.deleteOne({ property: p._id }), p.deleteOne()]);
      audit(req, 'property.delete', 'Property', p._id);
      ok(res, { id: p._id }, undefined, 'Property deleted');
    },
    /** Vendor → admin approval queue */
    async submit(req, res) {
      const p = await ownProperty(req);
      if (p.status === 'approved') {
        await review.submitChange(p);
        await notify({ recipientType: 'admin', title: 'Property changes awaiting approval', body: p.name, type: 'property_pending', data: { propertyId: p._id } });
        return ok(res, p, undefined, 'Changes sent for approval');
      }
      if (p.status === 'pending') throw ApiError.conflict('Already waiting for approval');
      if (!['draft', 'rejected'].includes(p.status)) throw ApiError.conflict(`This property is ${p.status}, so it can’t be submitted`);
      const rooms = await RoomType.countDocuments({ property: p._id, isActive: true });
      if (!rooms) throw ApiError.badRequest('Add at least one room type before submitting');
      if (!p.images?.length) throw ApiError.badRequest('Add at least one photo before submitting');
      p.status = 'pending';
      p.statusNote = undefined;
      await p.save();
      await notify({ recipientType: 'admin', title: 'Property awaiting approval', body: p.name, type: 'property_pending', data: { propertyId: p._id } });
      ok(res, p, undefined, 'Submitted for approval');
    },
    /** Vendor drops edits they haven't had approved */
    async discardChanges(req, res) {
      const p = await ownProperty(req);
      await review.assertEditable(p);
      await PropertyChange.deleteOne({ property: p._id });
      ok(res, null, undefined, 'Changes discarded');
    },
    /** Admin: { action: 'approve' | 'reject', note } */
    async decideChanges(req, res) {
      const p = await ownProperty(req);
      const change = await review.changeFor(p._id);
      if (change?.status !== 'pending') throw ApiError.conflict('There are no changes waiting for approval');
      const { action, note } = req.body;
      if (action === 'approve') {
        await review.applyChange(p, change);
        await refreshMinPrice(p._id);
        syncPrices(p._id);
        publish('inventory');
        publish('property');
      } else if (action === 'reject') {
        change.set({ status: 'rejected', note });
        await change.save();
      } else throw ApiError.badRequest('Unknown action');
      const word = action === 'approve' ? 'approved' : 'rejected';
      await notify({ recipientType: 'vendor', recipient: p.vendor, title: `Changes ${word}: ${p.name}`, body: note || '', type: 'property_status', data: { propertyId: p._id } });
      audit(req, `property.changes.${action}`, 'Property', p._id, { note });
      ok(res, null, undefined, `Changes ${word}`);
    },
    async uploadImages(req, res) {
      const files = req.files || [];
      ok(res, files.map((f) => ({ url: f.url, alt: '' })));
    },

    // ─── Room types ───
    async rooms(req, res) {
      const p = await ownProperty(req);
      const rooms = await RoomType.find({ property: req.params.id }).populate('amenities', 'name').lean();
      ok(res, isVendor ? review.withRoomChanges(rooms, await review.changeFor(p._id)) : rooms);
    },
    async createRoom(req, res) {
      const p = await ownProperty(req);
      assertValidRoomPrices(req.body);
      if (await needsReview(p)) return created(res, await review.stageRoomCreate(p, req.body), STAGED);
      const rt = await RoomType.create({ ...req.body, property: req.params.id });
      await refreshMinPrice(req.params.id);
      publish('inventory');
      publish('property');
      created(res, rt);
    },
    async updateRoom(req, res) {
      const p = await ownProperty(req);
      const rt = await RoomType.findOne({ _id: req.params.roomId, property: req.params.id });
      if (!rt) throw ApiError.notFound();
      assertValidRoomPrices({ ...rt.toObject(), ...req.body });
      if (await needsReview(p)) return ok(res, await review.stageRoomUpdate(p, req.params.roomId, req.body), undefined, STAGED);
      const totalChanged = req.body.totalRooms !== undefined && Number(req.body.totalRooms) !== rt.totalRooms;
      rt.set(req.body);
      await rt.save();
      if (totalChanged) {
        await Inventory.updateMany({ roomType: rt._id, date: { $gte: today() }, source: { $ne: 'channel' } }, { totalRooms: rt.totalRooms });
      }
      await refreshMinPrice(req.params.id);
      syncPrices(req.params.id);
      publish('inventory');
      publish('property');
      ok(res, rt, undefined, 'Room saved');
    },
    async removeRoom(req, res) {
      const p = await ownProperty(req);
      if (await needsReview(p)) {
        await review.stageRoomRemove(p, req.params.roomId);
        return ok(res, null, undefined, STAGED);
      }
      const active = await Booking.exists({ roomType: req.params.roomId, status: { $in: ['confirmed', 'pending_approval', 'checked_in'] }, checkOut: { $gte: new Date() } });
      if (active) throw ApiError.conflict('This room has upcoming bookings. Deactivate it instead.');
      await RoomType.deleteOne({ _id: req.params.roomId, property: req.params.id });
      await Inventory.deleteMany({ roomType: req.params.roomId });
      await refreshMinPrice(req.params.id);
      publish('inventory');
      publish('property');
      ok(res, null, undefined, 'Room deleted');
    },

    // ─── Pricing rules (weekday / weekend / seasonal / special dates) ───
    // ─── Deals ("Deals of the day") ───
    async deals(req, res) {
      const filter = { ...scope(req) };
      if (req.query.property) filter.property = String(req.query.property);
      const rows = await dealRows(filter);
      const counts = rows.reduce((m, d) => ({ ...m, [d.status]: (m[d.status] || 0) + 1 }), {});
      const status = String(req.query.status || '');
      ok(res, status ? rows.filter((d) => (status === 'upcoming' ? ['scheduled', 'paused'].includes(d.status) && d.endDate >= today() : d.status === status)) : rows, { counts, limits: DEAL_LIMITS });
    },
    async createDeal(req, res) {
      if (isVendor && req.vendor.permissions?.canEditPricing === false) throw ApiError.forbidden('Pricing edits are disabled for your account');
      const p = await ownProperty(req, req.body.property);
      const deal = await Deal.create({ ...(await prepareDeal(req.body, p)), createdByType: actor(req), createdBy: (req.vendor || req.admin)._id });
      audit(req, 'deal.create', 'Deal', deal._id, { property: p._id, value: deal.value, discountType: deal.discountType });
      publish('content', { scope: 'deals' });
      syncPrices(p._id);
      created(res, { ...deal.toObject(), status: dealStatus(deal) }, dealStatus(deal) === 'live' ? 'Deal is live — guests see it now' : 'Deal scheduled');
    },
    async updateDeal(req, res) {
      if (isVendor && req.vendor.permissions?.canEditPricing === false) throw ApiError.forbidden('Pricing edits are disabled for your account');
      const deal = await Deal.findOne({ _id: req.params.dealId, ...scope(req) });
      if (!deal) throw ApiError.notFound('Deal not found');
      if (dealStatus(deal) === 'ended') throw ApiError.badRequest('This deal has ended — create a new one instead');
      const p = await ownProperty(req, deal.property);
      const merged = { ...deal.toObject(), ...req.body, property: deal.property };
      Object.assign(deal, await prepareDeal(merged, p, { existingId: deal._id }));
      await deal.save();
      audit(req, 'deal.update', 'Deal', deal._id, { isActive: deal.isActive, value: deal.value });
      publish('content', { scope: 'deals' });
      syncPrices(p._id);
      ok(res, { ...deal.toObject(), status: dealStatus(deal) }, deal.isActive ? 'Deal updated' : 'Deal paused');
    },
    /** Ends a running deal today (keeps history); deletes one that never ran. */
    async removeDeal(req, res) {
      if (isVendor && req.vendor.permissions?.canEditPricing === false) throw ApiError.forbidden('Pricing edits are disabled for your account');
      const deal = await Deal.findOne({ _id: req.params.dealId, ...scope(req) });
      if (!deal) throw ApiError.notFound('Deal not found');
      const s = dealStatus(deal);
      if (s === 'scheduled' || (s === 'paused' && toDay(deal.startDate) > today())) {
        await deal.deleteOne();
        audit(req, 'deal.delete', 'Deal', deal._id);
      } else if (s !== 'ended') {
        // stop it right now: yesterday as end date → not live any more, history stays for reports
        deal.endDate = daysFromToday(-1);
        if (deal.endDate < toDay(deal.startDate)) deal.startDate = deal.endDate;
        deal.isActive = false;
        await deal.save();
        audit(req, 'deal.end', 'Deal', deal._id);
      }
      publish('content', { scope: 'deals' });
      syncPrices(deal.property);
      ok(res, null, undefined, s === 'scheduled' ? 'Deal deleted' : 'Deal ended');
    },

    // ─── Vendor requests (new tags, house rules, amenities, room features) ───
    async options(_req, res) { ok(res, await editorOptions()); },
    async requests(req, res) {
      if (isVendor) return ok(res, await vendorRequests(req.vendor._id));
      const { items, meta } = await adminRequests(req.query);
      return ok(res, items, meta);
    },
    async createRequest(req, res) { created(res, await createRequest(req.vendor, req.body), 'Sent for approval'); },
    async decideRequest(req, res) {
      const doc = await decideRequest(req.params.id, req.body, req.admin._id);
      audit(req, `catalogRequest.${doc.status}`, 'CatalogRequest', doc._id, { name: doc.name, kind: doc.kind });
      ok(res, doc, undefined, `Request ${doc.status}`);
    },

    async pricingRules(req, res) {
      await ownProperty(req);
      ok(res, await PricingRule.find({ property: req.params.id }).populate('roomType', 'name').sort({ priority: -1 }).lean());
    },
    async createPricingRule(req, res) {
      await ownProperty(req);
      if (isVendor && req.vendor.permissions?.canEditPricing === false) throw ApiError.forbidden('Pricing edits are disabled for your account');
      const rule = await PricingRule.create({ ...req.body, property: req.params.id, roomType: req.body.roomType || undefined });
      syncPrices(req.params.id);
      created(res, rule);
    },
    async updatePricingRule(req, res) {
      await ownProperty(req);
      const r = await PricingRule.findOneAndUpdate({ _id: req.params.ruleId, property: req.params.id }, { ...req.body, roomType: req.body.roomType || null }, { new: true });
      syncPrices(req.params.id);
      ok(res, r);
    },
    async removePricingRule(req, res) {
      await ownProperty(req);
      await PricingRule.deleteOne({ _id: req.params.ruleId, property: req.params.id });
      syncPrices(req.params.id);
      ok(res, null);
    },

    // ─── Inventory calendar ───
    async inventory(req, res) {
      await ownProperty(req);
      const from = req.query.from ? toDay(req.query.from) : today();
      const days = Math.min(62, Number(req.query.days) || 14);
      ok(res, await inventoryGrid(req.params.id, from, addDays(from, days)), { from, days });
    },
    async updateInventory(req, res) {
      await ownProperty(req);
      if (isVendor && req.vendor.permissions?.canManageInventory === false) throw ApiError.forbidden('Inventory edits are disabled for your account');
      const { roomTypeIds, from, to, daysOfWeek, set, planPrices, clearPlanPrices } = req.body;
      const changesPrice = set?.price !== undefined || set?.extraPersonCharge !== undefined || clearPlanPrices || Object.keys(planPrices || {}).length > 0;
      if (isVendor && changesPrice && req.vendor.permissions?.canEditPricing === false) throw ApiError.forbidden('Pricing edits are disabled for your account');
      const out = await bulkUpdate({ propertyId: req.params.id, roomTypeIds, from, to, daysOfWeek, set: set || {}, planPrices, clearPlanPrices, actorType: actor(req), actor: (req.vendor || req.admin)._id });
      publish('inventory');
      ok(res, out, undefined, 'Inventory updated');
    },
    async cloneInventory(req, res) {
      // copying rates is a price change; `include` defaults to copying them
      if (isVendor && (!req.body.include || req.body.include.rates) && req.vendor.permissions?.canEditPricing === false) {
        throw ApiError.forbidden('Pricing edits are disabled for your account');
      }
      await ownProperty(req);
      if (isVendor && req.vendor.permissions?.canManageInventory === false) throw ApiError.forbidden('Inventory edits are disabled for your account');
      const { roomTypeIds, sourceFrom, sourceTo, targetFrom, targetTo, repeatWeeks, include } = req.body;
      const out = await cloneInventory({
        propertyId: req.params.id,
        roomTypeIds,
        sourceFrom,
        sourceTo,
        targetFrom,
        targetTo,
        repeatWeeks,
        include,
        actorType: actor(req),
        actor: (req.vendor || req.admin)._id,
      });
      publish('inventory');
      ok(res, out, undefined, 'Rates & inventory copied');
    },
    async updateRatePlan(req, res) {
      await ownProperty(req);
      if (isVendor && req.vendor.permissions?.canManageInventory === false) throw ApiError.forbidden('Inventory edits are disabled for your account');
      const touchesPrice = req.body.extraPersonCharge !== undefined || req.body.priceAdjustment !== undefined;
      if (isVendor && touchesPrice && req.vendor.permissions?.canEditPricing === false) {
        throw ApiError.forbidden('Pricing edits are disabled for your account');
      }
      const rt = await updateRatePlanFromInventory({
        propertyId: req.params.id,
        roomTypeId: req.params.roomId,
        planCode: req.params.planCode,
        isActive: req.body.isActive,
        extraPersonCharge: req.body.extraPersonCharge,
        name: req.body.name,
        refundable: req.body.refundable,
        priceAdjustment: req.body.priceAdjustment,
        actorType: actor(req),
        actor: (req.vendor || req.admin)._id,
      });
      audit(req, 'inventory.rate_plan.update', 'RoomType', rt._id, { planCode: req.params.planCode, isActive: req.body.isActive, extraPersonCharge: req.body.extraPersonCharge, priceAdjustment: req.body.priceAdjustment, name: req.body.name, refundable: req.body.refundable });
      publish('inventory');
      publish('property');
      ok(res, rt, undefined, 'Rate plan updated');
    },
    async exportInventory(req, res) {
      const p = await ownProperty(req);
      const from = req.query.from ? toDay(req.query.from) : today();
      const days = Math.min(62, Number(req.query.days) || 14);
      const buf = await exportInventoryWorkbook({
        property: p,
        from,
        days,
        roomTypeId: req.query.roomTypeId,
        mealPlan: req.query.mealPlan,
      });
      const safeName = slugify(p.name || 'inventory');
      const dateStr = from.toISOString().slice(0, 10);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="lexatrip-inventory-${safeName}-${dateStr}.xlsx"`);
      res.send(Buffer.from(buf));
    },

    // ─── Channel manager ───
    async channel(req, res) {
      const p = await ownProperty(req);
      const [logs, rooms] = await Promise.all([
        SyncLog.find({ property: p._id }).sort({ createdAt: -1 }).limit(50).lean(),
        RoomType.find({ property: p._id }).select('name channelRoomId ratePlans').lean(),
      ]);
      ok(res, { config: p.channelManager, providers: channelManager.providers, rooms, logs });
    },
    async updateChannel(req, res) {
      const p = await ownProperty(req);
      const { enabled, provider, hotelCode, roomMappings = [] } = req.body;
      p.channelManager = { ...(p.channelManager?.toObject?.() || {}), enabled: Boolean(enabled), provider, hotelCode };
      await p.save();
      for (const m of roomMappings) {
        const rt = await RoomType.findOne({ _id: m.roomTypeId, property: p._id });
        if (!rt) continue;
        rt.channelRoomId = m.channelRoomId || '';
        if (Array.isArray(m.ratePlans)) {
          const byCode = new Map(m.ratePlans.map((rp) => [rp.code, rp.channelRatePlanId || '']));
          rt.ratePlans.forEach((rp) => {
            if (byCode.has(rp.code)) rp.channelRatePlanId = byCode.get(rp.code);
          });
        }
        await rt.save();
      }
      ok(res, p.channelManager, undefined, 'Channel manager settings saved');
    },
    async testChannel(req, res) {
      const p = await ownProperty(req);
      ok(res, await channelManager.testConnection(p._id));
    },
    async syncChannel(req, res) {
      const p = await ownProperty(req);
      const count = await channelManager.pushProperty(p._id);
      if (!count) throw ApiError.badRequest('Turn channel sync on and save before running a full sync');
      ok(res, null, undefined, `Full sync done for ${count} room type(s)`);
    },

    // ─── Bookings ───
    async bookings(req, res) {
      const { skip, limit, page, sort } = buildListQuery(req.query);
      const { filter, counts } = await bookingFilters(req.query, isVendor ? req.vendor._id : null);
      const [items, total] = await Promise.all([
        Booking.find(filter).sort(sort).skip(skip).limit(limit).populate('user', 'name phone email').populate('property', 'name').lean(),
        Booking.countDocuments(filter),
      ]);
      ok(res, items, { ...pageMeta(total, page, limit), counts });
    },
    async booking(req, res) {
      const b = await Booking.findOne({ _id: req.params.bookingId, ...scope(req) }).populate('user', 'name phone email').populate('property', 'name address contact').populate('roomType', 'name').lean();
      if (!b) throw ApiError.notFound();
      // only the id: the rest of the supplier trail holds supplier amounts
      if (!isVendor && req.admin.role === 'master' && b.type === 'hotel') b.supplierRequestId = await supplierRequestId(b);
      ok(res, b);
    },
    /** action: approve | reject | check_in | mark_paid | check_out | no_show | cancel */
    async bookingAction(req, res) {
      const b = await Booking.findOne({ _id: req.params.bookingId, ...scope(req) });
      if (!b) throw ApiError.notFound();
      const { action, note, collectCash } = req.body;
      const by = actor(req);
      const need = (states) => {
        if (!states.includes(b.status)) throw ApiError.conflict(`Cannot ${action.replace('_', ' ')} a booking that is ${b.status.replace('_', ' ')}`);
      };
      const broadcast = () => {
        publish('booking');
        publish('payouts');
        if (b.user) emitTo(ROOMS.user(String(b.user)), 'booking:updated', { bookingId: String(b._id), status: b.status, paymentStatus: b.paymentStatus });
      };

      switch (action) {
        case 'approve': need(['pending_approval']); b.pushStatus('confirmed', by, note); break;
        case 'reject':
          need(['pending_approval']);
          await cancelBooking(b, { by, reason: note || 'Declined by property', forceFullRefund: true, rejected: true });
          broadcast();
          return ok(res, b, undefined, 'Booking declined & refunded');
        case 'check_in': {
          need(['confirmed']);
          const paidNow = Boolean(collectCash) && b.paymentMethod === 'at_property' && b.paymentStatus !== 'paid';
          b.pushStatus('checked_in', by, paidNow ? (note || `Checked in & cash collected (₹${Number(b.pricing?.totalAmount || 0).toLocaleString('en-IN')})`) : note);
          if (paidNow) b.paymentStatus = 'paid';
          break;
        }
        case 'mark_paid':
          if (b.paymentMethod !== 'at_property') throw ApiError.badRequest('Only pay-at-property bookings can be marked as cash paid');
          if (['cancelled', 'failed', 'expired', 'pending_payment'].includes(b.status)) throw ApiError.conflict(`Cannot mark payment on a ${b.status.replace('_', ' ')} booking`);
          if (b.paymentStatus === 'paid') throw ApiError.conflict('Booking is already marked as paid');
          b.paymentStatus = 'paid';
          b.statusHistory.push({ status: b.status, at: new Date(), by, note: note || `Cash collected at property (₹${Number(b.pricing?.totalAmount || 0).toLocaleString('en-IN')})` });
          break;
        case 'check_out':
          need(['checked_in']);
          b.pushStatus('checked_out', by, note);
          if (b.paymentMethod === 'at_property') b.paymentStatus = 'paid';
          break;
        case 'no_show':
          need(['confirmed']);
          b.pushStatus('completed', by, note || 'No-show');
          // pay-at-property no-show: nothing was collected, so nothing is owed either way
          if (b.paymentMethod === 'at_property') { b.vendorPayoutAmount = 0; if (b.commission) b.commission.amount = 0; }
          break;
        case 'cancel':
          await cancelBooking(b, { by, reason: note || `Cancelled by ${by}`, forceFullRefund: by === 'vendor' });
          broadcast();
          return ok(res, b, undefined, 'Booking cancelled');
        default: throw ApiError.badRequest('Unknown action');
      }
      await b.save();
      // channel guests hear from the channel that sold the stay (same rule as the auto-complete job)
      if (action === 'check_out' && b.source !== 'channel') emitBookingEvent('booking.completed', b);
      if (action === 'approve') {
        await snapshotFinancials(b._id);
        emitBookingEvent('booking.confirmed', b);
      }
      if (['approve', 'check_in', 'check_out', 'mark_paid'].includes(action)) {
        const title = action === 'mark_paid'
          ? `Payment received · ${b.bookingCode}`
          : `Booking ${b.status.replace('_', ' ')} · ${b.bookingCode}`;
        const body = action === 'mark_paid'
          ? `Your cash payment of ₹${Number(b.pricing?.totalAmount || 0).toLocaleString('en-IN')} at ${b.snapshot?.propertyName} is confirmed.`
          : b.snapshot?.propertyName;
        await notify({ recipientType: 'user', recipient: b.user, title, body, type: action === 'mark_paid' ? 'booking_paid' : `booking_${b.status}`, data: { bookingId: b._id } });
      }
      broadcast();
      ok(res, b, undefined, action === 'mark_paid' ? 'Marked as paid' : 'Booking updated');
    },

    // ─── Reports ───
    async reports(req, res) {
      const from = dayStart(req.query.from ? toDay(req.query.from) : daysFromToday(-30)); // createdAt is a timestamp
      const to = dayStart(req.query.to ? addDays(req.query.to, 1) : daysFromToday(1));
      const match = { ...scope(req), type: 'hotel', createdAt: { $gte: from, $lt: to }, status: { $nin: ['pending_payment', 'failed', 'expired'] } };
      if (req.query.property) match.property = new mongoose.Types.ObjectId(String(req.query.property));
      const [byProperty, byRoom, byStatus, daily] = await Promise.all([
        Booking.aggregate([{ $match: match }, { $group: { _id: '$property', name: { $first: '$snapshot.propertyName' }, bookings: { $sum: 1 }, roomNights: { $sum: { $multiply: ['$nights', '$rooms'] } }, revenue: { $sum: '$pricing.totalAmount' }, commission: { $sum: '$commission.amount' }, payout: { $sum: '$vendorPayoutAmount' }, cancelled: { $sum: { $cond: [{ $eq: ['$status', 'cancelled'] }, 1, 0] } } } }, { $sort: { revenue: -1 } }]),
        Booking.aggregate([{ $match: match }, { $group: { _id: '$roomType', property: { $first: '$snapshot.propertyName' }, name: { $first: '$snapshot.roomName' }, bookings: { $sum: 1 }, roomNights: { $sum: { $multiply: ['$nights', '$rooms'] } }, revenue: { $sum: '$pricing.totalAmount' } } }, { $sort: { revenue: -1 } }]),
        Booking.aggregate([{ $match: match }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
        Booking.aggregate([{ $match: match }, { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: platformTimezone() } }, bookings: { $sum: 1 }, revenue: { $sum: '$pricing.totalAmount' } } }, { $sort: { _id: 1 } }]),
      ]);
      // Occupancy = booked room-nights / available room-nights for the period
      const props = await Property.find(scope(req)).select('_id').lean();
      const inv = await Inventory.aggregate([{ $match: { property: { $in: props.map((p) => p._id) }, date: { $gte: from, $lt: to } } }, { $group: { _id: null, total: { $sum: '$totalRooms' }, booked: { $sum: '$booked' } } }]);
      const occupancy = inv[0]?.total ? Math.round((inv[0].booked / inv[0].total) * 1000) / 10 : 0;

      if (req.query.format === 'csv') {
        const csv = toCsv(byProperty, [
          { label: 'Property', value: 'name' }, { label: 'Bookings', value: 'bookings' }, { label: 'Room nights', value: 'roomNights' },
          { label: 'Gross revenue', value: 'revenue' }, { label: 'Commission', value: 'commission' }, { label: 'Net payout', value: 'payout' }, { label: 'Cancelled', value: 'cancelled' },
        ]);
        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', `attachment; filename="lexatrip-report-${from.toISOString().slice(0, 10)}.csv"`);
        return res.send(csv);
      }
      ok(res, { from, to, byProperty, byRoom, byStatus, daily, occupancy });
    },
  };
}
