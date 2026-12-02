import { Inventory, InventoryLog, PricingRule } from '../models/Inventory.js';
import RoomType from '../models/RoomType.js';
import { ApiError } from '../utils/ApiError.js';
import { dayRange, toDay, isoDay, addDays, round2 } from '../utils/helpers.js';
import { channelManager } from './channelManager/index.js';

const WEEKEND = [0, 6]; // Saturday & Sunday nights

export function ruleMatches(rule, date) {
  if (rule.startDate && date < toDay(rule.startDate)) return false;
  if (rule.endDate && date > toDay(rule.endDate)) return false;
  if (rule.daysOfWeek?.length && !rule.daysOfWeek.includes(date.getUTCDay())) return false;
  return true;
}

export function applyRule(price, rule) {
  if (rule.adjustmentType === 'fixed_price') return rule.value;
  if (rule.adjustmentType === 'amount') return price + rule.value;
  return price * (1 + rule.value / 100);
}

/** Effective base nightly rate for a room type on a calendar date (override → rule → weekend → base) */
export function baseNightPrice(roomType, date, overridePrice, rules = []) {
  if (overridePrice !== null && overridePrice !== undefined) return round2(Math.max(0, overridePrice));
  const d = toDay(date);
  let price = WEEKEND.includes(d.getUTCDay()) && roomType.weekendPrice ? roomType.weekendPrice : roomType.basePrice;
  const rule = rules.find((r) => (!r.roomType || String(r.roomType) === String(roomType._id)) && ruleMatches(r, d));
  if (rule) price = applyRule(price, rule);
  return round2(Math.max(0, price));
}

/** Lazily creates missing per-night inventory rows from the room type defaults. */
export async function ensureInventory(roomType, from, to) {
  const dates = dayRange(from, to);
  if (!dates.length) return;
  await Inventory.bulkWrite(
    dates.map((date) => ({
      updateOne: {
        filter: { roomType: roomType._id, date },
        update: { $setOnInsert: { property: roomType.property, roomType: roomType._id, date, totalRooms: roomType.totalRooms } },
        upsert: true,
      },
    })),
    { ordered: false },
  );
}

/** Availability and restrictions for several room types over [from, to). */
export async function getAvailability(roomTypes, from, to) {
  const fromDay = toDay(from);
  const toDayVal = toDay(to);
  const query = { roomType: { $in: roomTypes.map((r) => r._id) }, date: { $gte: fromDay, $lte: toDayVal } };
  let rows = await Inventory.find(query).lean();
  // Read first, write only when stay-night rows are missing — searches and page views must not write on every request
  const expectedNights = dayRange(fromDay, toDayVal).length;
  const have = new Map();
  for (const r of rows) {
    if (+toDay(r.date) < +toDayVal) have.set(String(r.roomType), (have.get(String(r.roomType)) || 0) + 1);
  }
  const missing = roomTypes.filter((rt) => (have.get(String(rt._id)) || 0) < expectedNights);
  if (missing.length) {
    await Promise.all(missing.map((rt) => ensureInventory(rt, fromDay, toDayVal)));
    rows = await Inventory.find(query).lean();
  }

  const result = {};
  for (const rt of roomTypes) {
    const rtRows = rows.filter((r) => String(r.roomType) === String(rt._id));
    const nights = rtRows
      .filter((r) => +toDay(r.date) < +toDayVal)
      .sort((a, b) => a.date - b.date)
      .map((r) => ({
        date: r.date,
        available: r.closed ? 0 : Math.max(0, r.totalRooms - r.booked - r.blocked),
        price: r.price,
        planPrices: r.planPrices || {},
        closed: Boolean(r.closed),
        minStay: r.minStay || 1,
        maxStay: r.maxStay || null,
        cta: Boolean(r.cta),
        ctd: Boolean(r.ctd),
      }));
    const checkoutRow = rtRows.find((r) => +toDay(r.date) === +toDayVal);
    const minAvailable = nights.length ? Math.min(...nights.map((n) => n.available)) : 0;
    const minStay = nights.length ? Math.max(...nights.map((n) => n.minStay)) : 1;
    const maxCands = nights.map((n) => n.maxStay).filter((v) => v > 0);
    const maxStay = maxCands.length ? Math.min(...maxCands) : null;
    const cta = Boolean(nights[0]?.cta);
    const ctd = Boolean(checkoutRow?.ctd);
    result[String(rt._id)] = { nights, minAvailable, minStay, maxStay, cta, ctd };
  }
  return result;
}

/**
 * Atomically reserves `qty` rooms for every night in [from, to).
 * Each night is decremented with a conditional update, so two concurrent
 * bookings can never oversell the last room. Partial reservations are rolled back.
 */
export async function reserve(roomTypeId, from, to, qty) {
  const rt = await RoomType.findById(roomTypeId);
  await ensureInventory(rt, from, to);
  const dates = dayRange(from, to);
  const done = [];
  for (const date of dates) {
    const updated = await Inventory.findOneAndUpdate(
      {
        roomType: roomTypeId,
        date,
        closed: false,
        $expr: { $lte: [{ $add: ['$booked', '$blocked', qty] }, '$totalRooms'] },
      },
      { $inc: { booked: qty } },
      { new: true },
    );
    if (!updated) {
      if (done.length) await Inventory.updateMany({ roomType: roomTypeId, date: { $in: done } }, { $inc: { booked: -qty } });
      throw ApiError.conflict(`Sorry, this room just sold out for ${isoDay(date)}. Please choose another room or date.`);
    }
    done.push(date);
  }
  await InventoryLog.create({ property: rt.property, roomType: roomTypeId, from, to, change: { booked: qty }, reason: 'booking' });
  channelManager.pushAvailability(rt.property, roomTypeId, from, to).catch(() => {});
}

export async function release(roomTypeId, from, to, qty, reason = 'cancellation') {
  const dates = dayRange(from, to);
  await Inventory.updateMany({ roomType: roomTypeId, date: { $in: dates }, booked: { $gte: qty } }, { $inc: { booked: -qty } });
  const rt = await RoomType.findById(roomTypeId).lean();
  await InventoryLog.create({ property: rt?.property, roomType: roomTypeId, from, to, change: { booked: -qty }, reason });
  if (rt) channelManager.pushAvailability(rt.property, roomTypeId, from, to).catch(() => {});
}

/**
 * Bulk calendar update used by the vendor & admin inventory pages.
 * `set` may contain: totalRooms, blocked, price (null clears override), closed, minStay, maxStay (null clears), cta, ctd.
 * `planPrices` may contain `{ [planCode]: number | null }` (null clears that plan's date override).
 */
export async function bulkUpdate({ propertyId, roomTypeIds, from, to, daysOfWeek, set = {}, planPrices, clearPlanPrices, actorType, actor }) {
  const roomTypes = await RoomType.find({ _id: { $in: roomTypeIds }, property: propertyId });
  if (!roomTypes.length) throw ApiError.badRequest('Select at least one room type');
  if (!from || !to || toDay(from) > toDay(to)) throw ApiError.badRequest('End date must be on or after start date');
  const dates = dayRange(from, addDays(to, 1)).filter(
    (d) => !daysOfWeek?.length || daysOfWeek.includes(d.getUTCDay()),
  );
  if (!dates.length) throw ApiError.badRequest('No matching dates in the selected range');
  if (dates.length > 400) throw ApiError.badRequest('Please update at most 400 days at a time');

  const $set = { source: actorType === 'channel' ? 'channel' : actorType };
  const $unset = {};
  for (const k of ['totalRooms', 'blocked', 'price', 'closed', 'minStay', 'maxStay', 'cta', 'ctd']) {
    if (set[k] !== undefined) {
      if (k === 'price' && set[k] !== null && !(Number(set[k]) >= 1)) {
        throw ApiError.badRequest('Nightly price override must be greater than ₹0 (leave empty to reset)');
      }
      $set[k] = set[k];
    }
  }
  if (clearPlanPrices) {
    $unset.planPrices = '';
  } else if (planPrices && typeof planPrices === 'object') {
    for (const [code, val] of Object.entries(planPrices)) {
      if (!code || !/^[A-Za-z0-9_ -]{1,40}$/.test(code) || code.startsWith('$')) {
        throw ApiError.badRequest(`Invalid rate plan code: ${code}`);
      }
      if (val === null || val === '') $unset[`planPrices.${code}`] = '';
      else if (Number.isFinite(Number(val)) && Number(val) >= 1) $set[`planPrices.${code}`] = round2(Number(val));
      else throw ApiError.badRequest(`Rate plan price for ${code} must be greater than ₹0`);
    }
  }
  const updateOp = Object.keys($unset).length ? { $set, $unset } : { $set };

  for (const rt of roomTypes) {
    await ensureInventory(rt, dates[0], addDays(dates[dates.length - 1], 1));
    await Inventory.updateMany({ roomType: rt._id, date: { $in: dates } }, updateOp);
    await InventoryLog.create({
      property: propertyId,
      roomType: rt._id,
      from,
      to,
      change: { ...set, ...(planPrices ? { planPrices } : {}), ...(clearPlanPrices ? { clearPlanPrices: true } : {}) },
      reason: `${actorType}_update`,
      actorType,
      actor,
    });
    channelManager.pushAvailability(propertyId, rt._id, from, to).catch(() => {});
  }
  return { updatedNights: dates.length * roomTypes.length };
}

/**
 * Copy / clone rates, availability, or restrictions from a source date window forward to target dates.
 */
export async function cloneInventory({
  propertyId,
  roomTypeIds,
  sourceFrom,
  sourceTo,
  targetFrom,
  targetTo,
  repeatWeeks = 1,
  include = { rates: true, availability: false, restrictions: true },
  actorType,
  actor,
}) {
  const roomTypes = await RoomType.find({ _id: { $in: roomTypeIds }, property: propertyId });
  if (!roomTypes.length) throw ApiError.badRequest('Select at least one room type');
  if (!sourceFrom || !sourceTo || toDay(sourceFrom) > toDay(sourceTo)) throw ApiError.badRequest('Source end date must be on or after source start date');
  const srcDates = dayRange(sourceFrom, addDays(sourceTo, 1));
  if (!srcDates.length) throw ApiError.badRequest('Choose a valid source date range');

  const tgtStart = toDay(targetFrom);
  const tgtEnd = targetTo ? addDays(targetTo, 1) : addDays(tgtStart, srcDates.length * Math.max(1, Math.min(12, Number(repeatWeeks) || 1)));
  const tgtDates = dayRange(tgtStart, tgtEnd);
  if (!tgtDates.length) throw ApiError.badRequest('Choose a valid target date range');
  if (tgtDates.length > 400) throw ApiError.badRequest('Please clone at most 400 days at a time');
  if (!include?.rates && !include?.availability && !include?.restrictions) {
    throw ApiError.badRequest('Select at least one detail to copy (rates, availability, or restrictions)');
  }

  for (const rt of roomTypes) {
    await ensureInventory(rt, srcDates[0], addDays(srcDates[srcDates.length - 1], 1));
    await ensureInventory(rt, tgtDates[0], addDays(tgtDates[tgtDates.length - 1], 1));
    const srcRows = await Inventory.find({ roomType: rt._id, date: { $in: srcDates } }).lean();
    const byIso = new Map(srcRows.map((r) => [isoDay(r.date), r]));

    const ops = tgtDates.map((d, i) => {
      const src = byIso.get(isoDay(srcDates[i % srcDates.length])) || {};
      const $set = { source: actorType === 'channel' ? 'channel' : actorType };
      const $unset = {};
      if (include.rates) {
        $set.price = src.price ?? null;
        if (src.planPrices && Object.keys(src.planPrices).length) $set.planPrices = src.planPrices;
        else $unset.planPrices = '';
      }
      if (include.availability) {
        $set.totalRooms = src.totalRooms ?? rt.totalRooms;
        $set.blocked = src.blocked ?? 0;
      }
      if (include.restrictions) {
        $set.closed = Boolean(src.closed);
        $set.minStay = src.minStay || 1;
        $set.maxStay = src.maxStay ?? null;
        $set.cta = Boolean(src.cta);
        $set.ctd = Boolean(src.ctd);
      }
      return {
        updateOne: {
          filter: { roomType: rt._id, date: d },
          update: Object.keys($unset).length ? { $set, $unset } : { $set },
        },
      };
    });

    if (ops.length) await Inventory.bulkWrite(ops);
    await InventoryLog.create({
      property: propertyId,
      roomType: rt._id,
      from: tgtDates[0],
      to: tgtDates[tgtDates.length - 1],
      change: { clonedFrom: { sourceFrom, sourceTo }, include },
      reason: `${actorType}_update`,
      actorType,
      actor,
    });
    channelManager.pushAvailability(propertyId, rt._id, tgtDates[0], tgtDates[tgtDates.length - 1]).catch(() => {});
  }
  return { updatedNights: tgtDates.length * roomTypes.length };
}

/** Calendar grid for the inventory page: room types × dates */
export async function inventoryGrid(propertyId, from, to) {
  const [roomTypes, rules, rows] = await Promise.all([
    RoomType.find({ property: propertyId, isActive: true }).lean(),
    PricingRule.find({ property: propertyId, isActive: true }).sort({ priority: -1 }).lean(),
    Inventory.find({ property: propertyId, date: { $gte: toDay(from), $lt: toDay(to) } }).lean(),
  ]);
  const avail = await getAvailability(roomTypes, from, to);
  const refreshed = rows.length < roomTypes.length * dayRange(from, to).length
    ? await Inventory.find({ property: propertyId, date: { $gte: toDay(from), $lt: toDay(to) } }).lean()
    : rows;

  return roomTypes.map((rt) => {
    const plans = (rt.ratePlans || []).filter((p) => p.isActive !== false);
    const activePlans = plans.length
      ? plans.map((p) => ({ code: p.code, name: p.name, mealPlan: p.mealPlan || 'EP', refundable: p.refundable !== false, priceAdjustment: p.priceAdjustment || 0 }))
      : [{ code: 'EP', name: 'Room only', mealPlan: 'EP', refundable: true, priceAdjustment: 0 }];

    return {
      roomType: {
        _id: rt._id,
        name: rt.name,
        totalRooms: rt.totalRooms,
        basePrice: rt.basePrice,
        weekendPrice: rt.weekendPrice,
        image: rt.images?.[0]?.url || '',
        baseOccupancy: rt.baseOccupancy ?? 2,
        maxAdults: rt.maxAdults ?? 2,
        maxChildren: rt.maxChildren ?? 0,
        maxOccupancy: rt.maxOccupancy ?? 2,
        ratePlans: activePlans,
      },
      cells: refreshed
        .filter((r) => String(r.roomType) === String(rt._id))
        .sort((a, b) => a.date - b.date)
        .map((r) => ({
          date: isoDay(r.date),
          total: r.totalRooms,
          booked: r.booked,
          blocked: r.blocked,
          available: r.closed ? 0 : Math.max(0, r.totalRooms - r.booked - r.blocked),
          price: r.price,
          effectiveBasePrice: baseNightPrice(rt, r.date, r.price, rules),
          planPrices: r.planPrices || {},
          closed: Boolean(r.closed),
          minStay: r.minStay || 1,
          maxStay: r.maxStay || null,
          cta: Boolean(r.cta),
          ctd: Boolean(r.ctd),
        })),
      minAvailable: avail[String(rt._id)]?.minAvailable ?? 0,
    };
  });
}
