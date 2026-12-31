import { getSettings } from './settings.service.js';

/**
 * Which stays guests can see. Every guest-facing property query starts from `guestStays()`, so switching vendor stays off
 * (`settings.features.vendorHotels`) hides them everywhere at once. Nothing is deleted: vendors keep their panel, and
 * bookings already made on those stays go on as usual.
 */
export const vendorHotelsOn = async () => (await getSettings()).features?.vendorHotels !== false;

/** Mongo filter for the kinds of stays that are switched on */
export const shownSources = async () => ((await vendorHotelsOn()) ? {} : { source: 'api' });

export const guestStays = async () => ({ status: 'approved', isVisible: true, ...(await shownSources()) });
