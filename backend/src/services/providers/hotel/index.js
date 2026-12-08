import crypto from 'node:crypto';
import { env } from '../../../config/env.js';
import { ApiError } from '../../../utils/ApiError.js';
import { flyshop } from './flyshop.js';
import { seeded, encodeId, decodeId } from '../seeded.js';
import { dayRange, toDay } from '../../../utils/helpers.js';

/**
 * Hotel supplier adapter (subject to the client's contract — e.g. TBO, Tripjack, Hotelbeds).
 * Prices a supplier returns are NET (what the platform pays); markup is added by the caller, never here.
 * Contract every real adapter must implement:
 *   hotels({ city: { name, slug } })        → Hotel[]  { code, name, starRating, area, address, geo, description, images[], amenities[names],
 *                                              checkInTime, checkOutTime, freeCancellationHours, fromNet,
 *                                              rooms: [{ code, name, bedType, maxAdults, maxChildren, maxOccupancy, fromNet, ratePlans: [{ code, name, mealPlan, refundable }] }] }
 *   rates({ hotelCodes, checkIn, checkOut, rooms, adults, children })
 *                                           → [{ hotelCode, roomCode, planCode, nightly: [net per room], roomsLeft, rateKey }]
 *   book({ rateKey, reference, checkIn, checkOut, rooms, guests, guest })  → { confirmationNo, providerRef }
 *   cancel({ providerRef, confirmationNo }) → { ok, penalty? }   penalty = what the supplier keeps; refunds follow it
 * Optional, for suppliers that need them (see flyshop.js): hold() before payment, offers() for search pages, unsupported(), check(),
 * cancellationBands(), and the flags taxIncluded, partialCatalog, needsGuestTitle.
 */

const U = (id, w = 1200) => `https://images.unsplash.com/${id}?auto=format&fit=crop&w=${w}&q=70`;
const PHOTOS = ['photo-1542314831-068cd1dbfeeb', 'photo-1551882547-ff40c63fe5fa', 'photo-1566073771259-6a8506099945', 'photo-1520250497591-112f2f40a3f4'];
const ROOM_PHOTOS = ['photo-1582719478250-c89cae4dc85b', 'photo-1611892440504-42a792e24d32'];
const NAMES = ['Grand Orchid', 'Silver Palm', 'Blue Lantern'];
const ROOMS = [
  { code: 'STD', name: 'Standard Room', bedType: 'Queen', maxAdults: 2, maxChildren: 1, maxOccupancy: 3, extra: 0 },
  { code: 'DLX', name: 'Deluxe Room', bedType: 'King', maxAdults: 3, maxChildren: 2, maxOccupancy: 4, extra: 1400 },
];
const PLANS = [
  { code: 'EP', name: 'Room only', mealPlan: 'EP', refundable: true, add: 0 },
  { code: 'CP', name: 'Breakfast included', mealPlan: 'CP', refundable: true, add: 450 },
];

const baseNet = (code) => 1800 + Math.floor(seeded(`net|${code}`)() * 3200);

function mockHotel(citySlug, cityName, i) {
  const code = `SBX-${citySlug}-${i + 1}`;
  const r = seeded(code);
  const net = baseNet(code);
  return {
    code,
    name: `${NAMES[i]} ${cityName} (Sandbox)`,
    starRating: 3 + Math.floor(r() * 3),
    area: 'City centre',
    address: `${12 + i} Station Road`,
    geo: null,
    description: `Sample hotel from the sandbox hotel API in ${cityName}. It is not a real property.`,
    images: PHOTOS.map((_, n) => U(PHOTOS[(i + n) % PHOTOS.length])),
    amenities: ['Free Wi-Fi', 'Air conditioning', 'Parking', 'Restaurant', 'Swimming pool'].filter((_, n) => n < 2 || r() > 0.4),
    checkInTime: '14:00',
    checkOutTime: '11:00',
    freeCancellationHours: 24,
    fromNet: net,
    rooms: ROOMS.map((room, n) => ({ ...room, fromNet: net + room.extra, images: [U(ROOM_PHOTOS[n], 900)], ratePlans: PLANS.map(({ add, ...p }) => p) })),
  };
}

const mock = {
  name: 'sandbox',
  sandbox: true,
  async hotels({ city }) {
    return [0, 1, 2].map((i) => mockHotel(city.slug, city.name, i));
  },
  async rates({ hotelCodes, checkIn, checkOut }) {
    const dates = dayRange(checkIn, checkOut);
    return hotelCodes.flatMap((hotelCode) => ROOMS.flatMap((room) => PLANS.map((plan) => {
      const nightly = dates.map((d) => {
        const swing = seeded(`${hotelCode}|${toDay(d).toISOString().slice(0, 10)}`)();
        const weekend = [0, 6].includes(d.getUTCDay()) ? 1.15 : 1;
        return Math.round((baseNet(hotelCode) + room.extra) * weekend * (0.95 + swing * 0.1) + plan.add);
      });
      return { hotelCode, roomCode: room.code, planCode: plan.code, nightly, roomsLeft: 5, rateKey: encodeId({ hotelCode, room: room.code, plan: plan.code }) };
    })));
  },
  async book({ rateKey }) {
    if (!decodeId(rateKey)) throw ApiError.badRequest('This rate is no longer available');
    return { confirmationNo: `SBX${crypto.randomBytes(4).toString('hex').toUpperCase()}`, providerRef: crypto.randomUUID() };
  },
  async cancel() {
    return { ok: true };
  },
};

const PROVIDERS = { mock, flyshop };
/** null while no hotel supplier is configured (HOTEL_PROVIDER empty): the platform then sells vendor stays only */
export const hotelProvider = () => PROVIDERS[env.hotelProvider] || null;
