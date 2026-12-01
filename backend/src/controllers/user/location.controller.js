import { currentPlace } from '../../services/places.service.js';
import { ok } from '../../utils/response.js';
import { ApiError } from '../../utils/ApiError.js';

/** POST /me/location { lat, lng } → { address, area, city, state } — the guest's own current address, shown only to them */
export async function reverseCity(req, res) {
  const lat = Number(req.body?.lat);
  const lng = Number(req.body?.lng);
  if (!(Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) throw ApiError.badRequest('Invalid location');
  ok(res, await currentPlace(lat, lng));
}
