import { reverseGeocode } from '../../services/places.service.js';
import { ok } from '../../utils/response.js';
import { ApiError } from '../../utils/ApiError.js';

/** POST /me/location { lat, lng } → { city, state } — only the place name, never the street address */
export async function reverseCity(req, res) {
  const lat = Number(req.body?.lat);
  const lng = Number(req.body?.lng);
  if (!(Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) throw ApiError.badRequest('Invalid location');
  const place = await reverseGeocode(lat, lng);
  ok(res, { city: place.city, state: place.state });
}
