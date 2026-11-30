import { getSettings } from '../services/settings.service.js';
import { ApiError } from '../utils/ApiError.js';

/**
 * Admin → Toggle management, enforced on the server (hiding a button is not enough).
 * `requireFeature('buses')`, or several keys when any one of them is enough.
 */
export const requireFeature = (...keys) => async (_req, _res, next) => {
  const { features } = await getSettings();
  if (!keys.some((k) => features?.[k] !== false)) throw ApiError.forbidden('This feature is currently unavailable');
  next();
};

/** Maintenance mode: no new bookings or payment orders. Payments already started can still be completed. */
export const notInMaintenance = async (_req, _res, next) => {
  const { features } = await getSettings();
  if (features?.maintenanceMode === true) throw new ApiError(503, 'We’re under maintenance — please try again shortly');
  next();
};
