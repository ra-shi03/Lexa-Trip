import { isDeepStrictEqual } from 'node:util';
import mongoose from 'mongoose';
import Property from '../models/Property.js';
import RoomType from '../models/RoomType.js';
import PropertyChange from '../models/PropertyChange.js';
import Booking from '../models/Booking.js';
import { Inventory } from '../models/Inventory.js';
import { Category, Amenity } from '../models/Catalog.js';
import { City, State } from '../models/Location.js';
import { ApiError } from '../utils/ApiError.js';
import { today } from '../utils/clock.js';

/**
 * Approval rules for a vendor's listing:
 *  - waiting for approval → read-only
 *  - live → edits are collected in PropertyChange, submitted, and applied only when an admin approves
 * Calendar availability / prices, pricing rules, deals and the channel manager are daily operations and stay instant.
 */
const PROPERTY_FIELDS = {
  name: 'Name', category: 'Property type', shortDescription: 'Short summary', description: 'Description', address: 'Address', geo: 'Map location',
  images: 'Photos', amenities: 'Amenities', tags: 'Search tags', checkInTime: 'Check-in time', checkOutTime: 'Check-out time', houseRules: 'House rules',
  childPolicy: 'Child policy', petPolicy: 'Pet policy', maxGuests: 'Max guests', cancellationPolicy: 'Cancellation policy', contact: 'Contact',
};
const ROOM_FIELDS = {
  name: 'Name', description: 'Description', images: 'Photos', amenities: 'Features', bedType: 'Bed', sizeSqft: 'Size (sq ft)', view: 'View',
  baseOccupancy: 'Guests included', maxAdults: 'Max adults', maxChildren: 'Max children', maxOccupancy: 'Max guests', totalRooms: 'Number of rooms',
  basePrice: 'Weekday price', weekendPrice: 'Weekend price', extraAdultCharge: 'Extra adult', extraChildCharge: 'Extra child', ratePlans: 'Rate plans', isActive: 'Selling',
};
const ACTIVE_BOOKING = ['confirmed', 'pending_approval', 'checked_in'];

const json = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
/** Drops blanks and sub-document ids so only real differences count */
function clean(v) {
  if (Array.isArray(v)) { const list = v.map(clean).filter((x) => x !== undefined); return list.length ? list : undefined; }
  if (v && typeof v === 'object') {
    const entries = Object.entries(v).filter(([k]) => k !== '_id').map(([k, x]) => [k, clean(x)]).filter(([, x]) => x !== undefined);
    return entries.length ? Object.fromEntries(entries) : undefined;
  }
  return v === null || v === '' ? undefined : v;
}
const same = (a, b) => isDeepStrictEqual(clean(a), clean(b));

const text = (html) => String(html || '').replace(/<\/(p|li)>/g, ' ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
/** Casts + validates `values` on a copy of `doc` and returns only the allowed fields that differ from `doc` */
async function difference(Model, doc, values, fields) {
  const copy = Model.hydrate(doc.toObject());
  const keys = Object.keys(fields).filter((k) => values[k] !== undefined);
  for (const k of keys) copy.set(k, values[k]);
  await copy.validate(keys);
  const before = json(doc.toObject());
  const after = json(copy.toObject());
  // the editor works in plain text, so re-saved HTML with the same words is not a change
  const changed = (k) => (k === 'description' && doc.schema === Property.schema ? text(before[k]) !== text(after[k]) : !same(before[k], after[k]));
  return Object.fromEntries(keys.filter(changed).map((k) => [k, after[k] ?? null]));
}

export const changeFor = (propertyId) => PropertyChange.findOne({ property: propertyId });

/** Throws while something is waiting for the admin */
export async function assertEditable(property) {
  const locked = property.status === 'pending' || Boolean(await PropertyChange.exists({ property: property._id, status: 'pending' }));
  if (locked) throw ApiError.forbidden('This property is waiting for admin approval, so it can’t be edited right now');
}

async function save(property, change) {
  if (!Object.keys(change.data).length && !change.rooms.length) {
    if (!change.isNew) await change.deleteOne(); // everything was put back as it was
    return null;
  }
  change.status = 'draft';
  change.note = undefined;
  change.markModified('data');
  change.markModified('rooms');
  return change.save();
}

const openChange = async (property) => (await changeFor(property._id)) || new PropertyChange({ property: property._id, vendor: property.vendor });

export async function stageProperty(property, body) {
  const change = await openChange(property);
  const merged = { ...change.data, ...body };
  change.data = await difference(Property, property, merged, PROPERTY_FIELDS);
  return save(property, change);
}

export async function stageRoomCreate(property, body) {
  const change = await openChange(property);
  const room = new RoomType({ ...body, property: property._id });
  await room.validate();
  const data = json(room.toObject());
  change.rooms.push({ room: String(room._id), op: 'create', name: room.name, data });
  await save(property, change);
  return data;
}

export async function stageRoomUpdate(property, roomId, body) {
  const change = await openChange(property);
  const entry = change.rooms.find((r) => r.room === roomId);
  if (entry?.op === 'create') {
    const room = new RoomType({ ...entry.data, ...body, _id: roomId, property: property._id });
    await room.validate();
    Object.assign(entry, { name: room.name, data: json(room.toObject()) });
    await save(property, change);
    return entry.data;
  }
  const live = await RoomType.findOne({ _id: roomId, property: property._id });
  if (!live) throw ApiError.notFound('Room not found');
  const data = await difference(RoomType, live, { ...entry?.data, ...body }, ROOM_FIELDS);
  change.rooms = change.rooms.filter((r) => r.room !== roomId);
  if (Object.keys(data).length) change.rooms.push({ room: roomId, op: 'update', name: live.name, data });
  await save(property, change);
  return { ...json(live.toObject()), ...data };
}

const upcomingBooking = (roomId) => Booking.exists({ roomType: roomId, status: { $in: ACTIVE_BOOKING }, checkOut: { $gte: new Date() } });

export async function stageRoomRemove(property, roomId) {
  const change = await openChange(property);
  const entry = change.rooms.find((r) => r.room === roomId);
  change.rooms = change.rooms.filter((r) => r.room !== roomId);
  if (entry?.op !== 'create') {
    const live = await RoomType.findOne({ _id: roomId, property: property._id }).lean();
    if (!live) throw ApiError.notFound('Room not found');
    if (await upcomingBooking(roomId)) throw ApiError.conflict('This room has upcoming bookings. Deactivate it instead.');
    change.rooms.push({ room: roomId, op: 'delete', name: live.name, data: {} });
  }
  await save(property, change);
}

/** Rooms as the owner is editing them; `pending` says what will happen on approval */
export function withRoomChanges(liveRooms, change) {
  if (!change) return liveRooms;
  const byRoom = new Map(change.rooms.map((r) => [r.room, r]));
  const rooms = liveRooms.map((room) => {
    const entry = byRoom.get(String(room._id));
    return entry ? { ...room, ...entry.data, pending: entry.op } : room;
  });
  return [...rooms, ...change.rooms.filter((r) => r.op === 'create').map((r) => ({ ...r.data, pending: 'create' }))];
}

export async function submitChange(property) {
  const change = await changeFor(property._id);
  if (!change) throw ApiError.badRequest('There are no changes to send');
  if (change.status === 'pending') throw ApiError.conflict('Already waiting for approval');
  const rooms = withRoomChanges(await RoomType.find({ property: property._id }).lean(), change);
  if (!rooms.some((r) => r.pending !== 'delete' && r.isActive !== false)) throw ApiError.badRequest('Keep at least one active room type');
  if (!(change.data.images ?? property.images)?.length) throw ApiError.badRequest('Keep at least one photo');
  change.set({ status: 'pending', submittedAt: new Date(), note: undefined });
  await change.save();
  return change;
}

/** Applies approved changes to the live listing */
export async function applyChange(property, change) {
  for (const r of change.rooms.filter((x) => x.op === 'delete')) {
    if (await upcomingBooking(r.room)) throw ApiError.conflict(`“${r.name}” now has upcoming bookings, so it can’t be removed. Reject the changes with a note.`);
  }
  // validate everything first so a bad value can't leave the listing half-updated
  property.set(change.data);
  await property.validate();
  const updates = [];
  for (const r of change.rooms) {
    if (r.op === 'delete') continue;
    const room = r.op === 'create' ? new RoomType(r.data) : await RoomType.findOne({ _id: r.room, property: property._id });
    if (!room) continue;
    const totalBefore = room.totalRooms;
    if (r.op === 'update') room.set(r.data);
    await room.validate();
    updates.push({ room, totalChanged: r.op === 'update' && room.totalRooms !== totalBefore });
  }
  await property.save();
  for (const { room, totalChanged } of updates) {
    await room.save();
    if (totalChanged) await Inventory.updateMany({ roomType: room._id, date: { $gte: today() }, source: { $ne: 'channel' } }, { totalRooms: room.totalRooms });
  }
  for (const r of change.rooms.filter((x) => x.op === 'delete')) {
    await RoomType.deleteOne({ _id: r.room, property: property._id });
    await Inventory.deleteMany({ roomType: r.room });
  }
  await change.deleteOne();
}

// ── Readable "before → after" for the review screen ──
const isId = (v) => mongoose.isValidObjectId(v) && String(v).length === 24;

async function names(change, property) {
  const ids = new Set();
  JSON.stringify([change.data, change.rooms, json(property.toObject())], (_k, v) => { if (typeof v === 'string' && isId(v)) ids.add(v); return v; });
  const found = await Promise.all([Category, City, State, Amenity].map((M) => M.find({ _id: { $in: [...ids] } }).select('name').lean()));
  return new Map(found.flat().map((d) => [String(d._id), d.name]));
}

function describe(key, value, lookup) {
  if (value === undefined || value === null || value === '') return '—';
  if (key === 'images') return `${value.length} photo${value.length === 1 ? '' : 's'}`;
  if (key === 'description') return text(value) || '—';
  if (key === 'ratePlans') return value.map((p) => `${p.name} (${p.priceAdjustment >= 0 ? '+' : ''}${p.priceAdjustment || 0}${p.extraPersonCharge !== null && p.extraPersonCharge !== undefined ? `, extra ₹${p.extraPersonCharge}` : ''}${p.isActive === false ? ', stopped' : ''})`).join('; ') || '—';
  if (key === 'isActive') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) return value.map((v) => lookup.get(String(v)) || v).join(', ') || '—';
  if (typeof value === 'object') return Object.entries(value).filter(([k, v]) => k !== '_id' && v !== '' && v !== null).map(([, v]) => lookup.get(String(v)) || v).join(', ') || '—';
  return String(lookup.get(String(value)) || value);
}

/** { status, note, submittedAt, summary: [{ label, before, after, images? }] } or null */
export async function changeSummary(property, change) {
  if (!change) return null;
  const lookup = await names(change, property);
  const live = json(property.toObject());
  const rows = Object.entries(change.data).map(([key, value]) => ({
    label: PROPERTY_FIELDS[key], before: describe(key, live[key], lookup), after: describe(key, value, lookup), ...(key === 'images' && { images: (value || []).map((i) => i.url) }),
  }));
  const rooms = new Map((await RoomType.find({ property: property._id }).lean()).map((r) => [String(r._id), json(r)]));
  for (const r of change.rooms) {
    if (r.op === 'create') rows.push({ label: `New room: ${r.name}`, before: '—', after: `₹${r.data.basePrice} weekday · ${r.data.totalRooms} room(s)`, images: (r.data.images || []).map((i) => i.url) });
    else if (r.op === 'delete') rows.push({ label: `Remove room: ${r.name}`, before: r.name, after: 'Removed' });
    else for (const [key, value] of Object.entries(r.data)) {
      rows.push({ label: `${r.name} · ${ROOM_FIELDS[key]}`, before: describe(key, rooms.get(r.room)?.[key], lookup), after: describe(key, value, lookup), ...(key === 'images' && { images: (value || []).map((i) => i.url) }) });
    }
  }
  return { status: change.status, note: change.note, submittedAt: change.submittedAt, summary: rows };
}
