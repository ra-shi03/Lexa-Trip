import Property from '../models/Property.js';
import RoomType from '../models/RoomType.js';
import Booking from '../models/Booking.js';
import { PricingRule } from '../models/Inventory.js';
import { Coupon, CommissionRule } from '../models/Catalog.js';
import Vendor from '../models/Vendor.js';
import { getSettings } from './settings.service.js';
import { getAvailability } from './inventory.service.js';
import { dealsFor, applyDealsToNights, publicDeal } from './deal.service.js';
import { liveRate } from './supplierHotels.service.js';
import { vendorHotelsOn } from './guestStays.service.js';
import { ApiError } from '../utils/ApiError.js';
import { dayRange, nightsBetween, round2, toDay } from '../utils/helpers.js';

import { today } from '../utils/clock.js';
const WEEKEND = [0, 6]; // Saturday & Sunday nights

function ruleMatches(rule, date) {
  if (rule.startDate && date < toDay(rule.startDate)) return false;
  if (rule.endDate && date > toDay(rule.endDate)) return false;
  if (rule.daysOfWeek?.length && !rule.daysOfWeek.includes(date.getUTCDay())) return false;
  return true;
}

function applyRule(price, rule) {
  if (rule.adjustmentType === 'fixed_price') return rule.value;
  if (rule.adjustmentType === 'amount') return price + rule.value;
  return price * (1 + rule.value / 100);
}

/**
 * Price per room for each night. Precedence: per-date override → pricing rule → weekend → base,
 * then a live vendor deal (if any) discounts that price — the night keeps `original` + `dealId`.
 * Pass `deals` when pricing many room types of one property, to avoid one query per room type.
 */
export async function nightlyRates(roomType, from, to, availabilityNights, deals, preloadedRules, skipDeals = false) {
  const dates = dayRange(from, to);
  // `preloadedRules` (active rules, priority desc) lets list pages fetch all rules in one query
  const rules = preloadedRules
    ? preloadedRules.filter((r) => String(r.property) === String(roomType.property) && (!r.roomType || String(r.roomType) === String(roomType._id)))
    : await PricingRule.find({
        property: roomType.property,
        isActive: true,
        $or: [{ roomType: roomType._id }, { roomType: null }, { roomType: { $exists: false } }],
      })
        .sort({ priority: -1 })
        .lean();

  const base = dates.map((date) => {
    const override = availabilityNights?.find((n) => +toDay(n.date) === +date)?.price;
    if (override !== null && override !== undefined) return { date, amount: round2(override) };
    let price = WEEKEND.includes(date.getUTCDay()) && roomType.weekendPrice ? roomType.weekendPrice : roomType.basePrice;
    const rule = rules.find((r) => ruleMatches(r, date));
    if (rule) price = applyRule(price, rule);
    return { date, amount: round2(Math.max(0, price)) };
  });
  if (skipDeals) return base;
  const live = deals ?? (await dealsFor(roomType.property, from, to));
  return applyDealsToNights(base, roomType._id, live);
}

export function gstRateFor(perRoomNightTariff, taxSettings) {
  const slab = (taxSettings.hotelSlabs || []).find((s) => s.upTo === null || perRoomNightTariff <= s.upTo);
  return slab ? slab.rate : 0;
}

export async function validateCoupon(code, { service, amount, userId }) {
  if (!code) return { discount: 0 };
  if ((await getSettings()).features?.coupons === false) throw ApiError.badRequest('Coupons are not available right now');
  const day = today();
  const coupon = await Coupon.findOne({ code: String(code).toUpperCase(), isActive: true }).lean();
  if (!coupon) throw ApiError.badRequest('Invalid coupon code');
  if (coupon.validFrom && coupon.validFrom > day) throw ApiError.badRequest('This coupon is not active yet');
  if (coupon.validTo && coupon.validTo < day) throw ApiError.badRequest('This coupon has expired');
  if (!coupon.services.includes(service)) throw ApiError.badRequest(`This coupon is not valid for ${service} bookings`);
  if (amount < (coupon.minAmount || 0)) throw ApiError.badRequest(`Minimum booking amount for this coupon is ₹${coupon.minAmount}`);
  if (coupon.usageLimit && coupon.usedCount >= coupon.usageLimit) throw ApiError.badRequest('This coupon has been fully redeemed');
  if (userId && coupon.perUserLimit) {
    const used = await Booking.countDocuments({
      user: userId,
      'pricing.couponCode': coupon.code,
      status: { $in: ['confirmed', 'checked_in', 'checked_out', 'completed'] },
    });
    if (used >= coupon.perUserLimit) throw ApiError.badRequest('You have already used this coupon');
  }
  let discount = coupon.discountType === 'percent' ? (amount * coupon.value) / 100 : coupon.value;
  if (coupon.maxDiscount) discount = Math.min(discount, coupon.maxDiscount);
  return { discount: round2(Math.min(discount, amount)), coupon };
}

/** Commission precedence: vendor override → vendor rule → category rule → service rule → global rule → settings default */
export async function resolveCommission({ service, vendorId, categoryId }) {
  const settings = await getSettings();
  if (vendorId) {
    const v = await Vendor.findById(vendorId).select('commissionRate').lean();
    if (v?.commissionRate !== undefined && v?.commissionRate !== null) return { type: 'percent', rate: v.commissionRate };
  }
  const rules = await CommissionRule.find({ isActive: true }).lean();
  const pickRule =
    rules.find((r) => r.scope === 'vendor' && String(r.vendor) === String(vendorId)) ||
    rules.find((r) => r.scope === 'category' && String(r.category) === String(categoryId)) ||
    rules.find((r) => r.scope === 'service' && r.service === service) ||
    rules.find((r) => r.scope === 'global');
  if (pickRule) return { type: pickRule.type, rate: pickRule.value };
  // Admin → Tax & commission: one default per service (hotel · bus · flight); `defaultRate` covers any not set yet
  return { type: 'percent', rate: settings.commission[service] ?? settings.commission.defaultRate ?? 15 };
}

export const commissionAmount = (c, base) => round2(c.type === 'flat' ? c.rate : (base * c.rate) / 100);

/**
 * Full hotel quote — used by the property page, checkout and booking creation.
 * Never trusts client prices: everything is recomputed server-side.
 */
export async function quoteHotel({ propertyId, roomTypeId, ratePlanCode, checkIn, checkOut, rooms = 1, adults = 2, children = 0, childAges = [], couponCode, applyDeal = true, userId }, { heldPlan = false } = {}) {
  const settings = await getSettings();
  const nights = nightsBetween(checkIn, checkOut);
  if (!(nights >= 1)) throw ApiError.badRequest('Check-out must be after check-in');
  if (toDay(checkIn) < today()) throw ApiError.badRequest('Check-in date cannot be in the past');
  if (nights > settings.booking.maxNights) throw ApiError.badRequest(`Maximum stay is ${settings.booking.maxNights} nights`);
  if (rooms < 1 || rooms > settings.booking.maxRoomsPerBooking) throw ApiError.badRequest(`You can book 1–${settings.booking.maxRoomsPerBooking} rooms`);

  const property = await Property.findById(propertyId).populate('address.city', 'name').lean();
  if (!property || property.status !== 'approved' || !property.isVisible) throw ApiError.notFound('Property not available');
  // switched off for new bookings; a guest who is already paying can finish
  if (property.source !== 'api' && !heldPlan && !(await vendorHotelsOn())) throw ApiError.notFound('Property not available');
  const roomType = await RoomType.findOne({ _id: roomTypeId, property: propertyId, isActive: true }).lean();
  if (!roomType) throw ApiError.notFound('Room type not found');
  // A stopped plan is never sold or silently swapped for another. `heldPlan` is server-only (second argument): a guest
  // who is already paying keeps the plan they picked even if the vendor stops it meanwhile.
  const plans = roomType.ratePlans || [];
  const openPlans = plans.filter((r) => r.isActive !== false);
  const requested = plans.find((r) => r.code === ratePlanCode);
  if (!heldPlan) {
    if (plans.length && !openPlans.length) throw ApiError.badRequest('This room is not open for booking right now');
    if (requested && requested.isActive === false) throw ApiError.badRequest('This rate plan is no longer available — please choose another');
  }
  const ratePlan = requested || openPlans[0] || { code: 'EP', name: 'Room only', mealPlan: 'EP', refundable: true, priceAdjustment: 0 };

  if (adults > rooms * roomType.maxAdults) throw ApiError.badRequest(`Max ${roomType.maxAdults} adults per room — add more rooms`);
  if (property.source !== 'api' && children > rooms * roomType.maxChildren) throw ApiError.badRequest(`Max ${roomType.maxChildren} children per room — add more rooms`);
  if (adults + children > rooms * roomType.maxOccupancy) throw ApiError.badRequest(`Max ${roomType.maxOccupancy} guests per room`);

  // API hotels: price and availability come live from the supplier (markup included); no inventory, rules or deals
  const api = property.source === 'api'
    ? await liveRate({ property, roomTypeId, planCode: ratePlan.code, checkIn, checkOut, rooms, adults, children, childAges })
    : null;
  const avail = api
    ? { minAvailable: api.roomsLeft, minStay: 1, nights: [] }
    : (await getAvailability([roomType], checkIn, checkOut))[String(roomType._id)];
  const deals = api ? [] : await dealsFor(propertyId, checkIn, checkOut);
  const nightlyNoDeal = api ? api.nightly : await nightlyRates(roomType, checkIn, checkOut, avail.nights, deals, undefined, true);
  const nightlyWithDeal = applyDealsToNights(nightlyNoDeal, roomType._id, deals);

  const preDealBaseAmount = round2(nightlyNoDeal.reduce((s, n) => s + n.amount, 0) * rooms);
  const potentialDealSavings = round2(nightlyWithDeal.reduce((s, n) => s + (n.original ? n.original - n.amount : 0), 0) * rooms);
  const potentialDeal = potentialDealSavings > 0 ? deals.find((d) => nightlyWithDeal.some((n) => String(n.dealId) === String(d._id))) : null;
  const dealNightsCount = potentialDealSavings > 0 ? nightlyWithDeal.filter((n) => n.original).length : 0;

  const extraAdults = Math.max(0, adults - rooms * roomType.baseOccupancy);
  const fallbackExtraAdult = api ? 0 // the supplier's price already covers the guests asked for
    : ratePlan.extraPersonCharge !== null && ratePlan.extraPersonCharge !== undefined
      ? Number(ratePlan.extraPersonCharge)
      : (roomType.extraAdultCharge || 0);
  // What one extra adult pays on each night (date override → plan → room). Sent to guests so screens match the bill.
  const extraAdultByNight = nightlyNoDeal.map((n) => {
    const av = avail.nights?.find((x) => +toDay(x.date) === +toDay(n.date));
    return av?.extraPersonCharge ?? fallbackExtraAdult;
  });
  const extraAdultRate = {
    min: Math.min(...extraAdultByNight),
    max: Math.max(...extraAdultByNight),
    total: round2(extraAdultByNight.reduce((s, v) => s + v, 0)), // one extra adult, whole stay
  };
  const extraGuestAmount = round2(extraAdults * extraAdultRate.total + children * (roomType.extraChildCharge || 0) * nights);
  const mealPlanAmount = round2(
    nightlyNoDeal.reduce((s, n) => {
      const av = avail.nights?.find((x) => +toDay(x.date) === +toDay(n.date));
      const override = av?.planPrices?.[ratePlan.code] ?? av?.planPrices?.[ratePlan.mealPlan];
      if (override !== null && override !== undefined) {
        return s + (Number(override) - n.amount);
      }
      return s + (ratePlan.priceAdjustment || 0);
    }, 0) * rooms,
  );
  const preDealSubTotal = round2(preDealBaseAmount + extraGuestAmount + mealPlanAmount);

  // Only 1 offer can apply per booking — customer's choice (either 1 Coupon OR the Hotel Deal, never both).
  const cleanCoupon = couponCode ? String(couponCode).trim().toUpperCase() : '';
  let discount = 0;
  let couponError;
  let couponApplied = false;
  if (cleanCoupon) {
    try {
      discount = (await validateCoupon(cleanCoupon, { service: 'hotel', amount: preDealSubTotal, userId })).discount;
      if (discount > 0) couponApplied = true;
    } catch (e) {
      couponError = e.message;
    }
  }

  const useDeal = !couponApplied && applyDeal !== false && potentialDealSavings > 0;
  const nightly = useDeal ? nightlyWithDeal : nightlyNoDeal;
  const baseAmount = useDeal ? round2(nightlyWithDeal.reduce((s, n) => s + n.amount, 0) * rooms) : preDealBaseAmount;
  const dealSavings = useDeal ? potentialDealSavings : 0;
  const usedDeal = useDeal ? potentialDeal : null;
  const dealNights = useDeal ? dealNightsCount : 0;
  const offerType = couponApplied ? 'coupon' : useDeal ? 'deal' : 'none';

  const subTotal = round2(baseAmount + extraGuestAmount + mealPlanAmount);
  const taxable = round2(subTotal - discount);
  const perRoomNight = taxable / (rooms * nights);
  const taxRate = api?.taxIncluded ? 0 : gstRateFor(perRoomNight, settings.tax);
  // a supplier price that already carries tax is not taxed a second time
  const taxes = settings.tax.pricesIncludeTax || api?.taxIncluded ? 0 : round2((taxable * taxRate) / 100);
  const fees = round2(settings.booking.convenienceFee || 0);
  const totalAmount = round2(taxable + taxes + fees);

  let available = avail.minAvailable >= rooms;
  let reason = available ? undefined : avail.minAvailable === 0 ? 'Sold out for the selected dates' : `Only ${avail.minAvailable} room(s) left`;
  if (available && avail.cta) {
    available = false;
    reason = 'Check-in is closed for the selected arrival date';
  }
  if (available && avail.ctd) {
    available = false;
    reason = 'Check-out is closed for the selected departure date';
  }
  if (available && nights < avail.minStay) {
    available = false;
    reason = `Minimum stay is ${avail.minStay} nights for these dates`;
  }
  if (available && avail.maxStay && nights > avail.maxStay) {
    available = false;
    reason = `Maximum stay is ${avail.maxStay} nights for these dates`;
  }

  const quote = {
    property: { _id: property._id, name: property.name, slug: property.slug, city: property.address?.city?.name, image: property.images?.[0]?.url, vendor: property.vendor, category: property.category, cancellationPolicy: property.cancellationPolicy, checkInTime: property.checkInTime, checkOutTime: property.checkOutTime },
    roomType: {
      _id: roomType._id,
      name: roomType.name,
      baseOccupancy: roomType.baseOccupancy ?? 2,
      maxAdults: roomType.maxAdults ?? 2,
      maxChildren: roomType.maxChildren ?? 0,
      maxOccupancy: roomType.maxOccupancy ?? 2,
      extraAdultCharge: roomType.extraAdultCharge || 0,
      extraChildCharge: roomType.extraChildCharge || 0,
    },
    ratePlan: { code: ratePlan.code, name: ratePlan.name, mealPlan: ratePlan.mealPlan, refundable: ratePlan.refundable },
    checkIn: toDay(checkIn),
    checkOut: toDay(checkOut),
    nights,
    rooms,
    maxRooms: settings.booking.maxRoomsPerBooking || 5,
    guests: { adults, children, ...(children && childAges.length === children ? { childAges } : {}) },
    available,
    reason,
    roomsLeft: avail.minAvailable,
    pricing: {
      currency: settings.booking.currency,
      nightly,
      baseAmount,
      dealSavings,
      deal: usedDeal ? publicDeal(usedDeal) : undefined,
      dealNights,
      availableDeal: potentialDeal ? { ...publicDeal(potentialDeal), savings: potentialDealSavings, nights: dealNightsCount } : undefined,
      preDealSubTotal,
      subTotal,
      offerType,
      extraGuestAmount,
      extraAdultRate,
      mealPlanAmount,
      discount,
      couponCode: discount ? cleanCoupon : undefined,
      couponError,
      taxRate,
      taxes,
      fees,
      totalAmount,
    },
  };
  if (api?.cancellationText !== undefined) {
    quote.property.cancellationPolicy = { type: 'supplier', freeCancellationHours: 0, text: api.cancellationText || property.cancellationPolicy?.text };
    // screens must not promise "free cancellation" for a rate whose terms are the supplier's
    quote.ratePlan.termsBySupplier = quote.ratePlan.refundable !== false;
  }
  if (api?.needsGuestTitle) quote.needsGuestTitle = true;
  // supplier cost and markup are for the booking record only: not enumerable, so never in an API response
  if (api) Object.defineProperty(quote, 'supplier', { value: api, enumerable: false });
  return quote;
}
