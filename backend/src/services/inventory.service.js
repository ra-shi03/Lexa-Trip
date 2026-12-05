import ExcelJS from 'exceljs';
import { Inventory, InventoryLog, PricingRule } from '../models/Inventory.js';
import RoomType from '../models/RoomType.js';
import PropertyChange from '../models/PropertyChange.js';
import { ApiError } from '../utils/ApiError.js';
import { dayRange, toDay, isoDay, addDays, round2 } from '../utils/helpers.js';
import { today } from '../utils/clock.js';
import { channelManager } from './channelManager/index.js';

const WEEKEND = [0, 6]; // Saturday & Sunday nights

// updateMany skips schema validators, so stock and stay limits are checked here
const wholeFrom = (min, message) => (v) => {
  const n = v === null || v === '' || typeof v === 'boolean' ? NaN : Number(v);
  if (!Number.isInteger(n) || n < min) throw ApiError.badRequest(message);
  return n;
};
const STOCK_CHECKS = {
  totalRooms: wholeFrom(0, 'Total rooms must be a whole number, 0 or more'),
  blocked: wholeFrom(0, 'Blocked rooms must be a whole number, 0 or more'),
  minStay: wholeFrom(1, 'Minimum stay must be at least 1 night'),
  maxStay: wholeFrom(1, 'Maximum stay must be at least 1 night (leave empty for no limit)'),
};
/** Plans sold at the base rate itself — their date price and the base date price are the same thing */
const isBasePlan = (p) => (p.mealPlan || 'EP') === 'EP' && !p.priceAdjustment;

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
        extraPersonCharge: r.extraPersonCharge ?? null,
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
  const firstDay = today();
  const dates = dayRange(from, addDays(to, 1)).filter(
    (d) => d >= firstDay && (!daysOfWeek?.length || daysOfWeek.includes(d.getUTCDay())),
  );
  if (!dates.length) throw ApiError.badRequest(toDay(to) < firstDay ? 'Past dates can’t be edited' : 'No matching dates in the selected range');
  if (dates.length > 400) throw ApiError.badRequest('Please update at most 400 days at a time');

  const $set = { source: actorType === 'channel' ? 'channel' : actorType };
  const $unset = {};
  for (const k of ['totalRooms', 'blocked', 'price', 'extraPersonCharge', 'closed', 'minStay', 'maxStay', 'cta', 'ctd']) {
    if (set[k] !== undefined) {
      if (k === 'price' && set[k] !== null && !(Number(set[k]) >= 1)) {
        throw ApiError.badRequest('Nightly price override must be greater than ₹0 (leave empty to reset)');
      }
      if (k === 'extraPersonCharge') {
        if (set[k] === null || set[k] === '') $set[k] = null;
        else if (Number.isFinite(Number(set[k])) && Number(set[k]) >= 0) $set[k] = round2(Number(set[k]));
        else throw ApiError.badRequest('Extra person charge must be ₹0 or more');
        continue;
      }
      $set[k] = STOCK_CHECKS[k] && !(k === 'maxStay' && (set[k] === null || set[k] === '')) ? STOCK_CHECKS[k](set[k]) : k === 'maxStay' ? null : set[k];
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

  for (const rt of roomTypes) {
    // A new base rate must win: drop older date prices on base plans, which would otherwise take precedence over it
    const unset = { ...$unset };
    if ($set.price !== undefined && $set.price !== null && !clearPlanPrices) {
      for (const code of ['EP', ...(rt.ratePlans || []).filter(isBasePlan).map((p) => p.code)]) {
        const path = `planPrices.${code}`;
        if (/^[A-Za-z0-9_ -]{1,40}$/.test(code) && $set[path] === undefined) unset[path] = '';
      }
    }
    await ensureInventory(rt, dates[0], addDays(dates[dates.length - 1], 1));
    await Inventory.updateMany({ roomType: rt._id, date: { $in: dates } }, Object.keys(unset).length ? { $set, $unset: unset } : { $set });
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
    channelManager.pushAvailability(propertyId, rt._id, dates[0], dates[dates.length - 1]).catch(() => {});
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
  if (tgtStart < today()) throw ApiError.badRequest('Past dates can’t be edited — paste starting today or later');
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
        $set.extraPersonCharge = src.extraPersonCharge ?? null;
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
    const rawPlans = rt.ratePlans || [];
    const mappedPlans = rawPlans.length
      ? rawPlans.map((p) => ({
          code: p.code,
          name: p.name,
          mealPlan: p.mealPlan || 'EP',
          refundable: p.refundable !== false,
          priceAdjustment: p.priceAdjustment || 0,
          extraPersonCharge: p.extraPersonCharge ?? null,
          isActive: p.isActive !== false,
          channelRatePlanId: p.channelRatePlanId || '',
        }))
      : [{
          code: 'EP',
          name: 'Room only',
          mealPlan: 'EP',
          refundable: true,
          priceAdjustment: 0,
          extraPersonCharge: null,
          isActive: true,
          channelRatePlanId: '',
        }];

    return {
      roomType: {
        _id: rt._id,
        name: rt.name,
        totalRooms: rt.totalRooms,
        basePrice: rt.basePrice,
        weekendPrice: rt.weekendPrice,
        extraAdultCharge: rt.extraAdultCharge ?? 0,
        extraChildCharge: rt.extraChildCharge ?? 0,
        image: rt.images?.[0]?.url || '',
        baseOccupancy: rt.baseOccupancy ?? 2,
        maxAdults: rt.maxAdults ?? 2,
        maxChildren: rt.maxChildren ?? 0,
        maxOccupancy: rt.maxOccupancy ?? 2,
        channelRoomId: rt.channelRoomId || '',
        ratePlans: mappedPlans,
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
          extraPersonCharge: r.extraPersonCharge ?? null,
          closed: Boolean(r.closed),
          minStay: r.minStay || 1,
          maxStay: r.maxStay || null,
          cta: Boolean(r.cta),
          ctd: Boolean(r.ctd),
          source: r.source || 'system',
        })),
      minAvailable: avail[String(rt._id)]?.minAvailable ?? 0,
    };
  });
}

/**
 * Operational rate-plan update directly from the Inventory Calendar (Edit Plan modal):
 * toggles plan active status (Start / Stopped) and sets Extra Person Charge without
 * triggering a full listing-content review, and syncs to the connected channel manager.
 */
export async function updateRatePlanFromInventory({
  propertyId,
  roomTypeId,
  planCode,
  isActive,
  extraPersonCharge,
  name,
  refundable,
  priceAdjustment,
  actorType,
  actor,
}) {
  const rt = await RoomType.findOne({ _id: roomTypeId, property: propertyId });
  if (!rt) throw ApiError.notFound('Room type not found');

  if (!rt.ratePlans?.length && planCode === 'EP') {
    rt.ratePlans = [{ name: 'Room only', code: 'EP', mealPlan: 'EP', refundable: true, priceAdjustment: 0, isActive: true }];
  }

  const plan = (rt.ratePlans || []).find((p) => p.code === planCode);
  if (!plan) throw ApiError.notFound(`Rate plan ${planCode} not found on ${rt.name}`);

  const change = { planCode };
  if (typeof isActive === 'boolean') {
    plan.isActive = isActive;
    change.isActive = isActive;
  }
  if (extraPersonCharge !== undefined) {
    if (extraPersonCharge === null || extraPersonCharge === '') {
      plan.extraPersonCharge = null;
      change.extraPersonCharge = null;
    } else {
      const val = Number(extraPersonCharge);
      if (!Number.isFinite(val) || val < 0) throw ApiError.badRequest('Extra person charge must be ₹0 or more');
      plan.extraPersonCharge = round2(val);
      change.extraPersonCharge = plan.extraPersonCharge;
    }
  }
  if (typeof name === 'string' && name.trim()) {
    plan.name = name.trim();
    change.name = plan.name;
  }
  if (typeof refundable === 'boolean') {
    plan.refundable = refundable;
    change.refundable = refundable;
  }
  if (priceAdjustment !== undefined && priceAdjustment !== '') {
    const adj = Number(priceAdjustment);
    if (!Number.isFinite(adj)) throw ApiError.badRequest('Invalid meal adjustment');
    if (rt.basePrice + adj < 1) throw ApiError.badRequest('Rate plan adjustment makes nightly rate ₹0 or below');
    plan.priceAdjustment = round2(adj);
    change.priceAdjustment = plan.priceAdjustment;
  }

  await rt.save();
  await syncStagedPlan(propertyId, rt._id, plan, change);

  await InventoryLog.create({
    property: propertyId,
    roomType: rt._id,
    from: toDay(new Date()),
    to: toDay(new Date()),
    change,
    reason: `${actorType}_plan_update`,
    actorType,
    actor,
  });

  channelManager.pushProperty(propertyId).catch(() => {});
  return rt.toObject();
}

/**
 * Calendar plan changes go live at once. A listing edit still waiting for approval holds its own copy of the room's
 * plans, so the same change is written there too — otherwise approving it would undo what the vendor just did.
 */
async function syncStagedPlan(propertyId, roomTypeId, plan, change) {
  const pending = await PropertyChange.findOne({ property: propertyId });
  const entry = pending?.rooms.find((r) => r.room === String(roomTypeId) && r.op === 'update');
  if (!entry?.data) return;
  const staged = entry.data.ratePlans?.find((p) => p.code === plan.code);
  if (staged) for (const key of Object.keys(change)) if (key !== 'planCode') staged[key] = plan[key];
  pending.markModified('rooms');
  await pending.save();
}

/**
 * Generates a formatted Excel (.xlsx) workbook of the property's Availability & Rates Calendar.
 */
export async function exportInventoryWorkbook({ property, from, days = 14, roomTypeId, mealPlan }) {
  const start = toDay(from || new Date());
  const span = Math.max(1, Math.min(62, Number(days) || 14));
  const end = addDays(start, span);
  const grid = await inventoryGrid(property._id, start, end);
  const dates = dayRange(start, end).map((d) => isoDay(d));

  const filtered = grid.filter((r) => !roomTypeId || roomTypeId === 'all' || String(r.roomType._id) === String(roomTypeId));

  const wb = new ExcelJS.Workbook();
  wb.creator = 'LexaTrip';
  wb.created = new Date();

  const sheet = wb.addWorksheet('Availability & Rates', { views: [{ state: 'frozen', xSplit: 2, ySplit: 4 }] });

  sheet.addRow([`${property.name} — Availability & Rates Calendar`]);
  sheet.getRow(1).font = { bold: true, size: 14 };
  sheet.addRow([
    `Hotel Code: ${property.channelManager?.hotelCode || property._id}`,
    `Provider: ${property.channelManager?.enabled ? (property.channelManager?.provider || 'mock').toUpperCase() : 'Direct Extranet'}`,
    `Range: ${dates[0]} to ${dates[dates.length - 1]}`,
  ]);
  sheet.addRow([]);

  const headerRow = sheet.addRow(['Room Category', 'Plan / Metric', ...dates]);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF14213D' } };
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
  });
  sheet.getColumn(1).width = 28;
  sheet.getColumn(2).width = 26;
  for (let i = 3; i <= dates.length + 2; i += 1) sheet.getColumn(i).width = 13;

  for (const row of filtered) {
    const rt = row.roomType;
    const byDate = new Map(row.cells.map((c) => [c.date, c]));
    const plans = (rt.ratePlans || []).filter((p) => !mealPlan || mealPlan === 'all' || p.mealPlan === mealPlan);

    const availRow = sheet.addRow([
      `${rt.name} (Total: ${rt.totalRooms})`,
      'Available Rooms',
      ...dates.map((d) => {
        const c = byDate.get(d);
        if (!c) return rt.totalRooms;
        return c.closed ? 'STOP SELL' : c.available;
      }),
    ]);
    availRow.font = { bold: true };

    for (const plan of plans) {
      const statusTag = plan.isActive === false ? ' [Stopped]' : '';
      sheet.addRow([
        rt.name,
        `${plan.mealPlan} - ${plan.code}${statusTag}`,
        ...dates.map((d) => {
          const c = byDate.get(d);
          const hasOverride = c?.planPrices?.[plan.code] !== undefined && c?.planPrices?.[plan.code] !== null;
          const base = c?.effectiveBasePrice ?? rt.basePrice ?? 0;
          return hasOverride ? Number(c.planPrices[plan.code]) : Math.max(0, base + (plan.priceAdjustment || 0));
        }),
      ]);
    }

    sheet.addRow([
      rt.name,
      'Extra Person Charge',
      ...dates.map((d) => {
        const c = byDate.get(d);
        return c?.extraPersonCharge ?? rt.extraAdultCharge ?? 0;
      }),
    ]);

    sheet.addRow([
      rt.name,
      'Restrictions (Min/Max/CTA/CTD)',
      ...dates.map((d) => {
        const c = byDate.get(d);
        if (!c) return '—';
        const parts = [
          c.closed && 'STOP',
          c.blocked > 0 && `BLK:${c.blocked}`,
          c.minStay > 1 && `Min:${c.minStay}`,
          c.maxStay > 0 && `Max:${c.maxStay}`,
          c.cta && 'CTA',
          c.ctd && 'CTD',
        ].filter(Boolean);
        return parts.length ? parts.join(' ') : 'Open';
      }),
    ]);
  }

  return wb.xlsx.writeBuffer();
}
