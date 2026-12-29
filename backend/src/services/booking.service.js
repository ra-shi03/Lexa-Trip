import { env } from '../config/env.js';
import Booking from '../models/Booking.js';
import Property from '../models/Property.js';
import RoomType from '../models/RoomType.js';
import Vendor from '../models/Vendor.js';
import { Coupon } from '../models/Catalog.js';
import { Payment } from '../models/Finance.js';
import { quoteHotel, resolveCommission, commissionAmount, validateCoupon, gstRateFor } from './pricing.service.js';
import { reserve, release } from './inventory.service.js';
import { getSettings } from './settings.service.js';
import { gatewayByName } from './payment/gateway.js';
import { busProvider, busProviderNamed } from './providers/bus/index.js';
import { flightProvider, flightProviderNamed } from './providers/flight/index.js';
import { hotelProvider } from './providers/hotel/index.js';
import { busFare, markFare, markTrip, markupRule, journeysOf } from './markup.service.js';
import { notify, sendEmail, bookingEmailHtml } from './notification/notification.service.js';
import { sellerLine } from './company.service.js';
import { emitBookingEvent, emailsGuest } from './messaging/booking.events.js';
import { snapshotFinancials } from './documents/snapshot.js';
import { chargeFor, hoursToCheckIn } from './cancellationCharge.service.js';
import { WalletShort } from './providers/hotel/flyshop.js';
import { alertBookingWaiting } from './supplierWallet.service.js';
import { ApiError } from '../utils/ApiError.js';
import { randomCode, round2, toDay } from '../utils/helpers.js';

const CODE_PREFIX = { hotel: 'LTH', bus: 'LTB', flight: 'LTF' };
/** API hotels, buses and flights: the platform earns its markup only (less any coupon), never a commission */
const apiEarning = (rate, markup, discount) => ({ type: 'markup', rate, markup, amount: round2(markup - discount) });

/**
 * Who earns what on a stay. Vendor stays: commission to the platform, the rest to the vendor. API stays: the
 * platform pays the supplier and keeps its markup (less any coupon); there is no vendor to pay.
 */
async function hotelMoney(quote) {
  const { taxes, fees, totalAmount, discount } = quote.pricing;
  if (quote.supplier) {
    const { markup, net, rule } = quote.supplier;
    return { commission: apiEarning(rule.value, markup, discount), vendorPayoutAmount: 0, supplierCost: net };
  }
  const commission = await resolveCommission({ service: 'hotel', vendorId: quote.property.vendor, categoryId: quote.property.category });
  const base = round2(totalAmount - taxes - fees);
  const amount = commissionAmount(commission, base);
  return { commission: { ...commission, amount }, vendorPayoutAmount: round2(base - amount) };
}

/** Business setup details under booking emails */
async function emailFooter() {
  const { brand, company } = await getSettings();
  return { seller: sellerLine(company), support: [brand.supportEmail, brand.supportPhone].filter(Boolean).join(' · ') };
}

/** The supplier that sold this stay; a booking can't be changed through a different one */
function supplierOf(booking) {
  const provider = hotelProvider();
  if (!provider || provider.name !== booking.provider) throw new ApiError(503, 'The hotel supplier for this booking is not connected');
  return provider;
}

const holdUntil = async () => new Date(Date.now() + (await getSettings()).booking.holdMinutes * 60000);

// ─────────────────────────────── HOTEL ───────────────────────────────
export async function createHotelBooking({ user, input, source = 'web' }) {
  if (input.idempotencyKey) {
    const existing = await Booking.findOne({ idempotencyKey: input.idempotencyKey, user: user._id });
    if (existing) return existing;
  }
  const quote = await quoteHotel({ ...input, userId: user._id });
  if (!quote.available) throw ApiError.conflict(quote.reason || 'Not available for the selected dates');
  if (input.couponCode && quote.pricing.couponError) throw ApiError.badRequest(quote.pricing.couponError);

  const api = quote.supplier; // stock of an API stay is the supplier's
  if (api?.needsGuestTitle) {
    if (!input.primaryGuest.title) throw ApiError.badRequest('Choose Mr, Mrs or Ms for the primary guest');
    const others = (input.otherGuests || []).slice(0, quote.guests.adults - 1);
    if (others.length < quote.guests.adults - 1) throw ApiError.badRequest('Enter the title and name of every adult');
    if ([input.primaryGuest, ...others].some((g) => g.name.trim().split(/\s+/).length < 2)) throw ApiError.badRequest('Enter the first and last name of every adult, as on the photo ID');
  }
  if (!api) await reserve(quote.roomType._id, quote.checkIn, quote.checkOut, quote.rooms);

  let booking;
  try {
    booking = await Booking.create({
      bookingCode: randomCode(`${CODE_PREFIX.hotel}-`),
      type: 'hotel',
      user: user._id,
      source,
      idempotencyKey: input.idempotencyKey,
      vendor: quote.property.vendor,
      property: quote.property._id,
      roomType: quote.roomType._id,
      ratePlan: quote.ratePlan,
      checkIn: quote.checkIn,
      checkOut: quote.checkOut,
      nights: quote.nights,
      rooms: quote.rooms,
      guests: quote.guests,
      snapshot: { propertyName: quote.property.name, roomName: quote.roomType.name, city: quote.property.city, image: quote.property.image },
      primaryGuest: input.primaryGuest,
      otherGuests: api?.needsGuestTitle ? (input.otherGuests || []).slice(0, quote.guests.adults - 1) : undefined,
      specialRequests: input.specialRequests,
      pricing: { ...quote.pricing, dealTitle: quote.pricing.deal?.title }, // deal savings are recorded on the booking
      ...(await hotelMoney(quote)),
      ...(api ? { provider: api.provider, providerRef: api.rateKey, ...(api.cancellation ? { supplierTrail: { ...api.cancellation, terms: api.cancellationText } } : {}) } : {}),
      status: 'pending_payment',
      holdExpiresAt: await holdUntil(),
      inventoryReserved: !api,
      statusHistory: [{ status: 'pending_payment', by: 'user' }],
    });
  } catch (e) {
    if (!api) await release(quote.roomType._id, quote.checkIn, quote.checkOut, quote.rooms, 'booking_failed');
    throw e;
  }
  if (api && supplierOf(booking).hold) {
    try {
      await holdWithSupplier(booking);
    } catch (e) {
      console.error('[hotel-api] hold', booking.bookingCode, e.detail || e.message);
      await Booking.deleteOne({ _id: booking._id }); // nothing was paid or held
      throw e.detail ? new ApiError(502, 'This hotel could not hold the room just now. You have not been charged. Please try another room or hotel.', env.isProd ? undefined : { supplierReason: e.detail }) : e; // the reason is for developers only
    }
  }
  return booking;
}

/** What a supplier needs to know about the stay, and where it writes down how far it got */
async function supplierStay(booking) {
  const { company } = await getSettings();
  return {
    rateKey: booking.providerRef, reference: booking.bookingCode, checkIn: booking.checkIn, checkOut: booking.checkOut,
    rooms: booking.rooms, guests: booking.guests, guest: booking.primaryGuest, otherGuests: booking.toObject().otherGuests,
    expectedNet: booking.supplierCost, agency: { address: company?.address, pincode: company?.pincode },
    save: (patch) => Booking.updateOne({ _id: booking._id }, { $set: Object.fromEntries(Object.entries(patch).map(([k, v]) => [`supplierTrail.${k}`, v])) }),
  };
}

/** The supplier's trace id of a booking: its cancellation carries the same one as its search and ticket */
async function supplierRequestId(booking) {
  const found = await Booking.findById(booking._id).select('+supplierTrail').lean();
  return found?.supplierTrail?.requestId;
}

const holdWithSupplier = async (booking) => supplierOf(booking).hold(await supplierStay(booking));

/**
 * Updates the customer's chosen single offer (deal, coupon, or none) on an incomplete
 * (pending_payment) hotel booking before payment or cash-at-property confirmation.
 */
export async function updatePendingBookingOffer({ bookingId, userId, couponCode, applyDeal = true }) {
  const b = await Booking.findOne({ _id: bookingId, user: userId });
  if (!b) throw ApiError.notFound('Booking not found');
  if (b.type !== 'hotel') throw ApiError.badRequest('Only hotel bookings support deal/coupon switching');
  if (b.status !== 'pending_payment' || b.paymentStatus !== 'pending' || b.paymentMethod === 'at_property') {
    throw ApiError.conflict(`Cannot change offer when booking is ${b.status.replace('_', ' ')}`);
  }
  if (b.holdExpiresAt && b.holdExpiresAt < new Date()) throw ApiError.conflict('Hold expired — please start a new booking');

  const quote = await quoteHotel({
    propertyId: b.property,
    roomTypeId: b.roomType,
    ratePlanCode: b.ratePlan?.code,
    checkIn: b.checkIn,
    checkOut: b.checkOut,
    rooms: b.rooms,
    adults: b.guests?.adults || 2,
    children: b.guests?.children || 0,
    couponCode,
    applyDeal,
    userId,
  }, { heldPlan: true });
  if (couponCode && quote.pricing.couponError) throw ApiError.badRequest(quote.pricing.couponError);

  b.pricing = { ...quote.pricing, dealTitle: quote.pricing.deal?.title };
  b.set(await hotelMoney(quote));
  if (quote.supplier) b.providerRef = quote.supplier.rateKey;
  await b.save();

  await Payment.updateMany({ booking: b._id, status: 'created' }, { status: 'failed', failureReason: 'Offer updated by guest' });
  return b;
}

/**
 * Guard for legacy incomplete (pending_payment) bookings that stacked both a hotel deal and a coupon:
 * keeps the customer-chosen coupon (discount) and drops the stacked deal before payment/confirmation.
 */
export async function enforceSingleOfferOnPending(booking) {
  if (!booking || booking.type !== 'hotel' || booking.status !== 'pending_payment') return booking;
  const deal = Number(booking.pricing?.dealSavings || 0);
  const coupon = Number(booking.pricing?.discount || 0);
  if (deal > 0 && coupon > 0) {
    try {
      return await updatePendingBookingOffer({
        bookingId: booking._id,
        userId: booking.user,
        couponCode: booking.pricing?.couponCode || undefined,
        applyDeal: !booking.pricing?.couponCode,
      });
    } catch {
      // Fallback deterministic normalization if the property/deal/coupon window expired while held
      const settings = await getSettings();
      const restoredBase = round2((booking.pricing.baseAmount || 0) + deal);
      const subTotal = round2(restoredBase + (booking.pricing.extraGuestAmount || 0) + (booking.pricing.mealPlanAmount || 0));
      const taxable = round2(subTotal - coupon);
      const perNight = taxable / Math.max(1, (booking.rooms || 1) * (booking.nights || 1));
      const taxRate = gstRateFor(perNight, settings.tax);
      const taxes = settings.tax.pricesIncludeTax ? 0 : round2((taxable * taxRate) / 100);
      const fees = round2(booking.pricing.fees ?? (settings.booking.convenienceFee || 0));
      const totalAmount = round2(taxable + taxes + fees);
      booking.pricing.nightly = (booking.pricing.nightly || []).map((n) => ({
        date: n.date,
        amount: n.original ?? n.amount,
      }));
      booking.pricing.baseAmount = restoredBase;
      booking.pricing.dealSavings = 0;
      booking.pricing.dealTitle = undefined;
      booking.pricing.offerType = coupon > 0 ? 'coupon' : 'none';
      booking.pricing.taxRate = taxRate;
      booking.pricing.taxes = taxes;
      booking.pricing.totalAmount = totalAmount;
      const commBase = round2(totalAmount - taxes - fees);
      const commRate = booking.commission || { type: 'percent', rate: 15 };
      const commAmt = commissionAmount(commRate, commBase);
      booking.commission = { ...commRate, amount: commAmt };
      booking.vendorPayoutAmount = booking.paymentMethod === 'at_property' ? -round2(commAmt + taxes + fees) : round2(commBase - commAmt);
      await booking.save();
      await Payment.updateMany({ booking: booking._id, status: 'created' }, { status: 'failed', failureReason: 'Single-offer rule applied' });
    }
  }
  return booking;
}

// ─────────────────────────────── BUS ───────────────────────────────
export async function createBusBooking({ user, input, source = 'web' }) {
  const provider = busProvider();
  const bookingCode = randomCode(`${CODE_PREFIX.bus}-`);
  let block;
  try {
    block = await provider.block({
      tripId: input.tripId, seats: input.seats, passengers: input.passengers, contact: input.primaryGuest,
      reference: bookingCode, boardingPoint: input.boardingPoint, droppingPoint: input.droppingPoint,
    });
  } catch (e) {
    if (!e.detail) throw e;
    console.error('[bus-api] hold', bookingCode, e.detail);
    throw new ApiError(502, 'The operator could not hold these seats just now. You have not been charged. Please try other seats or another bus.');
  }
  const settings = await getSettings();
  let discount = 0;
  const { fare, markup } = await busFare(provider, { tripId: input.tripId, seats: input.seats, supplierFare: block.fare });
  if (input.couponCode) discount = (await validateCoupon(input.couponCode, { service: 'bus', amount: fare, userId: user._id })).discount;
  const taxable = round2(fare - discount);
  const taxes = round2((taxable * (settings.tax.busRate || 0)) / 100);
  const fees = round2(settings.booking.convenienceFee || 0);
  return Booking.create({
    bookingCode,
    type: 'bus',
    user: user._id,
    source,
    provider: provider.name,
    providerRef: block.blockKey,
    ...(block.requestId && { supplierTrail: { requestId: block.requestId } }),
    trip: { ...block.trip, fare: markTrip(await markupRule('bus'), block.trip).fare, boardingPoint: input.boardingPoint, droppingPoint: input.droppingPoint, seats: input.seats },
    passengers: input.passengers.map((p, i) => ({ ...p, seatNo: input.seats[i] })),
    primaryGuest: input.primaryGuest,
    pricing: { currency: 'INR', baseAmount: fare, discount, couponCode: discount ? input.couponCode.toUpperCase() : undefined, taxes, fees, totalAmount: round2(taxable + taxes + fees) },
    commission: apiEarning((await markupRule('bus')).value, markup, discount),
    supplierCost: block.fare,
    status: 'pending_payment',
    holdExpiresAt: await holdUntil(),
    statusHistory: [{ status: 'pending_payment', by: 'user' }],
  });
}

// ─────────────────────────────── FLIGHT ───────────────────────────────
/**
 * The live quote of a fare, and of the return fare on a round trip, with markup as the guest sees it.
 * `supplierTotal` is what the airline supplier charges for both.
 */
export async function quoteFlight({ flightId, fareCode, returnId, returnFareCode, pax, mobile }) {
  const q = await flightProvider().fareQuote(flightId, fareCode, pax, { mobile, returnId, returnCode: returnFareCode });
  const rule = await markupRule('flight');
  const seated = pax.adults + pax.children;
  const fare = markFare(rule, q.fare, seated, journeysOf(q.flight));
  const ret = q.ret && { flight: { ...q.ret.flight, fares: undefined }, fare: markFare(rule, q.ret.fare, seated) };
  return { q, fare, ret, total: round2(fare.total + (ret?.fare.total || 0)), supplierTotal: round2(q.fare.total + (q.ret?.fare.total || 0)) };
}

const optionsOf = (g) => g.options || g.rows.flat();

/** Extras as a client may see them: never the supplier's keys */
export function publicExtras(groups) {
  const item = ({ id, name, price, paxTypes, available, aisle }) => ({ id, name, price, paxTypes, available, aisle });
  return groups.map(({ id, kind, route, options, rows }) => ({ id, kind, route, ...(options ? { options: options.map(item) } : { rows: rows.map((r) => r.map(item)) }) }));
}

/** What the supplier sells with this quote; none when it sells no extras */
export async function flightExtrasFor(quoted, pax) {
  const provider = flightProvider();
  return provider.extras ? provider.extras(quoted, pax) : [];
}

/**
 * The passengers' chosen extras against what the supplier sells now: names and prices are the supplier's, never
 * the client's. One of each per passenger and journey, none for infants, one passenger per seat.
 */
export function pickExtras(groups, chosen, passengers) {
  const taken = new Set();
  return chosen.map(({ passenger, group: groupId, option: optionId }) => {
    const group = groups.find((g) => g.id === groupId);
    const option = group && optionsOf(group).find((o) => o.id === optionId);
    const type = passengers[passenger]?.type;
    if (!option || option.available === false) throw ApiError.conflict('A seat, meal or baggage you chose is no longer available. Please choose again.');
    if (!type || type === 'infant' || !option.paxTypes.includes(type === 'child' ? 1 : 0)) throw ApiError.badRequest(`${option.name} can't be added for this passenger`);
    const once = [`p|${passenger}|${groupId}`, ...(group.kind === 'seat' ? [`s|${groupId}|${optionId}`] : [])];
    if (once.some((k) => taken.has(k))) throw ApiError.badRequest('Choose one of each per passenger, and a different seat for everyone');
    once.forEach((k) => taken.add(k));
    return { pax: passenger, flight: group.flight, kind: group.kind, route: group.route, name: option.name, price: option.price, key: option.key };
  });
}

export async function createFlightBooking({ user, input, source = 'web' }) {
  const provider = flightProvider();
  const pax = {
    adults: input.passengers.filter((p) => p.type === 'adult').length,
    children: input.passengers.filter((p) => p.type === 'child').length,
    infants: input.passengers.filter((p) => p.type === 'infant').length,
  };
  if (!pax.adults) throw ApiError.badRequest('At least one adult passenger is required');
  const { company, brand } = await getSettings();
  const agencyMobile = String(company?.phone || '').replace(/\D/g, '').slice(-10);
  let priced;
  try {
    priced = await quoteFlight({ ...input, pax, mobile: agencyMobile });
  } catch (e) {
    if (!e.detail) throw e;
    console.error('[flight-api] quote', e.detail);
    throw new ApiError(502, 'Live fares are not available just now. Please try again.');
  }
  const quoted = priced.q;
  const bookingCode = randomCode(`${CODE_PREFIX.flight}-`);
  let extras = [];
  if (input.extras?.length) {
    const groups = await flightExtrasFor(quoted, pax);
    extras = pickExtras(groups, input.extras, input.passengers);
  }
  const extrasTotal = round2(extras.reduce((sum, x) => sum + x.price, 0));
  // extras are sold at the supplier's price: no markup, no coupon
  const passengers = input.passengers.map((p, i) => {
    const own = extras.filter((x) => x.pax === i).map(({ kind, route, name, price }) => ({ kind, route, name, price }));
    const seatNo = own.filter((x) => x.kind === 'seat').map((x) => x.name).join(', ');
    return { ...p, ...(own.length && { extras: own }), ...(seatNo && { seatNo }) };
  });
  let providerRef;
  let requestId;
  if (provider.hold) {
    try {
      ({ refNo: providerRef, requestId } = await provider.hold({
        quote: quoted, reference: bookingCode, passengers: input.passengers, gst: input.gst, extras,
        // the supplier asks for an email; when the guest gives none, its copy comes to the company
        contact: { ...input.primaryGuest, email: input.primaryGuest.email || company?.email || brand?.supportEmail || '' },
        agencyMobile,
      }));
    } catch (e) {
      if (!e.detail) throw e;
      console.error('[flight-api] hold', bookingCode, e.detail);
      throw new ApiError(502, 'The airline could not hold this fare just now. You have not been charged. Please try another fare or flight.');
    }
  }
  const rule = await markupRule('flight');
  const { flight } = quoted;
  const { fare, ret, total, supplierTotal } = priced;
  const markup = round2(total - supplierTotal);
  const settings = await getSettings();
  let discount = 0;
  if (input.couponCode) discount = (await validateCoupon(input.couponCode, { service: 'flight', amount: total, userId: user._id })).discount;
  const taxable = round2(total + extrasTotal - discount);
  const taxes = round2((taxable * (settings.tax.flightRate || 0)) / 100);
  const fees = round2(settings.booking.convenienceFee || 0);
  // a round trip is one booking: `trip` is the onward flight, `trip.return` the way back (its own fare when it is a
  // separate flight; none when a special return fare covers both)
  const back = ret ? { ...ret.flight, fare: ret.fare } : flight.return;
  return Booking.create({
    bookingCode,
    type: 'flight',
    user: user._id,
    source,
    provider: provider.name,
    providerRef,
    ...(requestId && { supplierTrail: { requestId } }),
    trip: {
      ...flight,
      fares: undefined,
      fare: { ...fare, refundable: Boolean(fare.refundable && (ret ? ret.fare.refundable : true)) },
      ...(back && { return: back, roundTrip: true }),
      gst: input.gst && { number: input.gst.number, name: input.gst.name },
    },
    passengers,
    primaryGuest: input.primaryGuest,
    pricing: { currency: 'INR', baseAmount: round2(total + extrasTotal), ...(extrasTotal && { extrasAmount: extrasTotal }), discount, couponCode: discount ? input.couponCode.toUpperCase() : undefined, taxes, fees, totalAmount: round2(taxable + taxes + fees) },
    commission: apiEarning(rule.value, markup, discount),
    supplierCost: round2(supplierTotal + extrasTotal),
    status: 'pending_payment',
    holdExpiresAt: await holdUntil(),
    statusHistory: [{ status: 'pending_payment', by: 'user' }],
  });
}

// ─────────────────────────────── LIFECYCLE ───────────────────────────────
/**
 * Books the stay with the supplier, one attempt at a time. Every step it reaches is written down at once, so a
 * second call (webhook, retry, reconciliation) carries on from there instead of booking or paying again.
 */
async function bookWithSupplier(booking) {
  const bus = booking.type === 'bus';
  const travel = booking.type === 'bus' || booking.type === 'flight';
  const providers = { bus: busProviderNamed, flight: flightProviderNamed };
  const provider = travel ? providers[booking.type](booking.provider) : supplierOf(booking);
  const seller = { bus: 'operator', flight: 'airline' }[booking.type] || 'hotel';
  const stale = new Date(Date.now() - 5 * 60000);
  const lock = await Booking.updateOne(
    { _id: booking._id, $or: [{ 'supplierTrail.lockedAt': null }, { 'supplierTrail.lockedAt': { $lt: stale } }] },
    { $set: { 'supplierTrail.lockedAt': new Date() } },
  );
  if (!lock.modifiedCount) throw ApiError.conflict(`This booking is being confirmed with the ${seller}. Please wait a moment.`);
  const stay = await supplierStay(booking);
  const { save } = stay;
  if (travel) stay.providerRef = booking.providerRef;
  try {
    const { supplierTrail: trail } = await Booking.findById(booking._id).select('+supplierTrail').lean();
    return await provider.book({ ...stay, trail });
  } catch (e) {
    await save({ error: String(e.detail || e.message).slice(0, 300), failedAt: new Date() });
    console.error(`[${booking.type}-api] booking`, booking.bookingCode, e.detail || e.message);
    if (e instanceof WalletShort || !e.detail) throw e;
    throw new ApiError(502, `Your payment was received, but the ${seller} has not confirmed yet. We will confirm your ${travel ? 'ticket' : 'stay'} or refund you.`);
  } finally {
    await save({ lockedAt: null });
  }
}

/** Called once the gateway confirms payment. Idempotent. */
export async function confirmBooking(booking, { paid = true } = {}) {
  if (['confirmed', 'pending_approval', 'checked_in', 'completed'].includes(booking.status)) return booking;
  if (booking.status !== 'pending_payment') throw ApiError.conflict(`Booking is ${booking.status}`);

  booking.paymentStatus = paid ? 'paid' : 'pending';
  booking.holdExpiresAt = undefined;

  if (booking.type === 'hotel' && booking.provider) {
    // the supplier is booked only after the money is in; if it refuses, payment reconciliation refunds the guest
    if (!(await ticketOrWait(booking))) return booking;
  } else if (booking.type === 'hotel') {
    const settings = await getSettings();
    const vendor = await Vendor.findById(booking.vendor).lean();
    const needsApproval = settings.features.requestToBook || vendor?.permissions?.instantBooking === false;
    booking.pushStatus(needsApproval ? 'pending_approval' : 'confirmed', 'system', paid ? 'Payment received' : 'To be paid at the property');
  } else {
    if (!(await ticketOrWait(booking))) return booking;
  }
  await booking.save();
  return afterConfirmed(booking, { paid });
}

/** Writes the supplier's answer onto the booking (hotel API, bus or flight) and marks it confirmed. Does not save. */
async function ticketWithSupplier(booking) {
  if (booking.type === 'hotel') {
    const ticket = await bookWithSupplier(booking);
    booking.pnr = ticket.confirmationNo;
    booking.providerRef = ticket.providerRef;
    booking.pushStatus('confirmed', 'system', 'Confirmed with the hotel supplier');
    return;
  }
  // Provider ticketing happens after payment capture
  const provider = booking.type === 'bus' ? busProviderNamed(booking.provider) : flightProviderNamed(booking.provider);
  let ticket;
  if (provider.hold || (booking.type === 'bus' && provider.book)) ticket = await bookWithSupplier(booking);
  else if (booking.type === 'bus') ticket = await provider.confirm(booking.providerRef);
  else ticket = await provider.book({ flightId: booking.trip.id, passengers: booking.passengers });
  booking.pnr = ticket.pnr;
  booking.ticketNo = ticket.ticketNo;
  booking.providerRef = ticket.providerRef;
  booking.pushStatus('confirmed', 'system', 'Ticket issued');
}

/**
 * Tickets with the supplier. When the FlyShop wallet is too low the guest has still paid, so the booking is kept
 * (pending, retried by the scheduler after a top-up) instead of failing. Returns false in that case.
 */
async function ticketOrWait(booking) {
  try {
    await ticketWithSupplier(booking);
    return true;
  } catch (e) {
    if (!(e instanceof WalletShort)) throw e;
    const now = new Date();
    booking.paymentStatus = 'paid';
    booking.holdExpiresAt = undefined;
    booking.supplierHold = { reason: 'wallet', since: now, attempts: 0, lastTriedAt: now, lastAlertAt: now };
    booking.pushStatus('pending_approval', 'system', 'Paid. Waiting for the supplier to confirm');
    await booking.save();
    // the guest: a plain note (no wallet, no amounts). The team: the details, in the admin panel + WhatsApp + email.
    await notify({ recipientType: 'user', recipient: booking.user, title: `Payment received · ${booking.bookingCode}`, body: "We are confirming your booking. You will be notified as soon as it is confirmed. You don't need to pay again.", type: 'booking_pending', data: { bookingId: booking._id } });
    await alertBookingWaiting(booking, { needed: e.needed, balance: e.balance }).catch((err) => console.error('[wallet] alert', err.message));
    return false;
  }
}

/** Everything after a booking is confirmed: coupon, guest notice, WhatsApp/email, vendor notice */
async function afterConfirmed(booking, { paid = true } = {}) {
  if (booking.pricing.couponCode) await Coupon.updateOne({ code: booking.pricing.couponCode }, { $inc: { usedCount: 1 } });

  const email = booking.primaryGuest?.email;
  await notify({ recipientType: 'user', recipient: booking.user, title: `Booking ${booking.status === 'confirmed' ? 'confirmed' : 'received'} · ${booking.bookingCode}`, body: booking.type === 'hotel' ? `${booking.snapshot.propertyName}, ${booking.snapshot.city}` : `${booking.trip.from} → ${booking.trip.to}${booking.trip.return ? ` → ${booking.trip.from}` : ''}`, type: 'booking_confirmed', data: { bookingId: booking._id } });
  const event = booking.status === 'pending_approval' ? 'booking.pending' : 'booking.confirmed';
  if (event === 'booking.confirmed') await snapshotFinancials(booking._id);
  emitBookingEvent(event, booking); // WhatsApp + email queue; not awaited on purpose
  if (email && !(await emailsGuest(event))) await sendEmail({ to: email, subject: `Your LexaTrip booking ${booking.bookingCode}`, html: bookingEmailHtml(booking, await emailFooter()) });
  if (booking.vendor) await notify({ recipientType: 'vendor', recipient: booking.vendor, title: `New booking ${booking.bookingCode}`, body: `${booking.snapshot.roomName} · ${booking.nights} night(s)${paid ? '' : ` · collect ₹${booking.pricing.totalAmount.toLocaleString('en-IN')} from the guest`}`, type: 'new_booking', data: { bookingId: booking._id } });
  return booking;
}

const MAX_UNPAID_STAYS = 3; // rooms are held without money, so one guest can't hoard them

/** Guest chooses "pay at property": the stay is booked now and the vendor collects the money. */
export async function payAtProperty(booking) {
  const { features, booking: rules } = await getSettings();
  if (features.cashPayment !== true) throw ApiError.forbidden('Pay at property is not available');
  if (booking.type !== 'hotel') throw ApiError.badRequest('Only stays can be paid at the property');
  if (booking.provider) throw ApiError.badRequest('This stay must be paid online');
  if (booking.status !== 'pending_payment') throw ApiError.conflict(`This booking is ${booking.status.replace('_', ' ')}`);
  if (booking.holdExpiresAt && booking.holdExpiresAt < new Date()) throw ApiError.conflict('The hold expired — please book again');
  const total = booking.pricing.totalAmount;
  if (rules.maxCashAmount > 0 && total > rules.maxCashAmount) throw ApiError.badRequest(`Pay at property is available up to ₹${rules.maxCashAmount.toLocaleString('en-IN')}. Please pay online.`);
  const unpaid = await Booking.countDocuments({ user: booking.user, paymentMethod: 'at_property', paymentStatus: 'pending', status: { $in: ['confirmed', 'pending_approval', 'checked_in'] } });
  if (unpaid >= MAX_UNPAID_STAYS) throw ApiError.conflict(`You already have ${unpaid} stays to be paid at the property. Please pay for this one online.`);
  if (await Payment.exists({ booking: booking._id, status: 'success' })) throw ApiError.conflict('This booking has already been paid online');
  // claim it so a double tap can't confirm twice
  const claimed = await Booking.updateOne({ _id: booking._id, status: 'pending_payment', paymentMethod: { $ne: 'at_property' } }, { paymentMethod: 'at_property' });
  if (!claimed.modifiedCount) throw ApiError.conflict('This booking is already being confirmed');
  await Payment.updateMany({ booking: booking._id, status: 'created' }, { status: 'failed', failureReason: 'Guest chose to pay at the property' });

  booking.paymentMethod = 'at_property';
  // the vendor receives the full amount, so their balance with the platform is what they owe it
  booking.vendorPayoutAmount = -round2((booking.commission?.amount || 0) + (booking.pricing.taxes || 0) + (booking.pricing.fees || 0));
  return confirmBooking(booking, { paid: false });
}

export async function failBooking(booking, reason = 'Payment failed') {
  if (booking.status !== 'pending_payment') return booking;
  if (booking.type === 'hotel' && booking.inventoryReserved) {
    await release(booking.roomType, booking.checkIn, booking.checkOut, booking.rooms, 'payment_failed');
    booking.inventoryReserved = false;
  }
  booking.paymentStatus = 'failed';
  booking.pushStatus('failed', 'system', reason);
  await booking.save();
  emitBookingEvent('booking.payment_failed', booking);
  return booking;
}

/** Scheduler: release inventory held by unpaid bookings. */
export async function expireHolds() {
  const stale = await Booking.find({ status: 'pending_payment', holdExpiresAt: { $lt: new Date() } }).limit(200);
  for (const b of stale) {
    if (b.type === 'hotel' && b.inventoryReserved) {
      await release(b.roomType, b.checkIn, b.checkOut, b.rooms, 'hold_expired');
      b.inventoryReserved = false;
    }
    b.pushStatus('expired', 'system', 'Payment window elapsed');
    await b.save();
  }
  return stale.length;
}

/** Refund calculation per property cancellation policy + rate plan */
/** The guest gets back the same share of what they paid as the supplier gives back of its price */
function supplierRefund(booking, penalty, cost = booking.supplierCost) {
  const paid = booking.pricing.totalAmount;
  const refundAmount = round2(paid * (cost ? Math.max(0, cost - penalty) / cost : 0));
  return { refundAmount, penaltyAmount: round2(paid - refundAmount) };
}

export async function computeHotelRefund(booking) {
  const paid = booking.pricing.totalAmount;
  if (booking.paymentStatus !== 'paid') return { refundAmount: 0, penaltyAmount: 0 };
  if (booking.provider) {
    // the supplier's own terms decide, when it gave them with the rate
    const { supplierTrail } = (await Booking.findById(booking._id).select('+supplierTrail').lean()) || {};
    const bands = hotelProvider()?.cancellationBands?.(supplierTrail?.policy) || [];
    if (bands.length && supplierTrail.base) {
      const band = bands.find((b) => Date.now() <= b.until);
      return supplierRefund(booking, band ? band.penalty : supplierTrail.base, supplierTrail.base);
    }
    // no terms came with the rate: only the supplier knows the charge, and tells it on cancelling
    if (hotelProvider()?.cancellationBands && booking.ratePlan?.refundable !== false) return { refundAmount: paid, penaltyAmount: 0, unknown: true };
  }
  if (booking.ratePlan?.refundable === false) return { refundAmount: round2(booking.pricing.taxes), penaltyAmount: round2(paid - booking.pricing.taxes) };
  const property = await Property.findById(booking.property).lean();
  // the admin's own cancellation charges (when switched on) replace the property's policy for vendor stays
  const custom = booking.provider ? null : await chargeFor(booking, property);
  if (custom) return { refundAmount: round2(paid - custom.amount), penaltyAmount: custom.amount, chargePercent: custom.percent, rule: custom.rule };
  const policy = property?.cancellationPolicy || { type: 'free', freeCancellationHours: 24, penaltyPercent: 0 };
  const hoursLeft = hoursToCheckIn(booking, property); // the property's check-in time, in the platform timezone
  if (policy.type === 'non_refundable') return { refundAmount: 0, penaltyAmount: paid };
  if (hoursLeft >= (policy.freeCancellationHours ?? 24)) return { refundAmount: paid, penaltyAmount: 0 };
  const firstNight = booking.pricing.nightly?.[0]?.amount * booking.rooms || 0;
  const penalty = policy.type === 'partial' ? round2((paid * (policy.penaltyPercent || 0)) / 100) : round2(Math.min(paid, firstNight));
  return { refundAmount: round2(paid - penalty), penaltyAmount: penalty };
}

/**
 * Cancels a booking (user / vendor / admin / channel), releases inventory
 * and triggers the gateway refund.
 */
export async function cancelBooking(booking, { by, reason, forceFullRefund = false, rejected = false, replaced = false }) {
  if (['cancelled', 'failed', 'expired', 'checked_out', 'completed'].includes(booking.status)) {
    throw ApiError.conflict(`Booking is already ${booking.status}`);
  }
  if (booking.status === 'checked_in') throw ApiError.conflict('Guest has already checked in');

  let refund = { refundAmount: 0, penaltyAmount: 0 };
  // paid, but the supplier was never booked (wallet too low): nothing to cancel with it, the guest gets everything back
  const unticketed = booking.status === 'pending_approval' && (await Booking.exists({ _id: booking._id, 'supplierHold.reason': { $exists: true } }));
  if (unticketed) {
    forceFullRefund = true;
    refund = booking.paymentStatus === 'paid' && booking.paymentMethod !== 'at_property' ? { refundAmount: booking.pricing.totalAmount, penaltyAmount: 0 } : refund;
  } else if (booking.type === 'hotel') {
    // nothing can be refunded that was never collected (unpaid, or to be paid at the property)
    refund = forceFullRefund && booking.paymentStatus === 'paid' && booking.paymentMethod !== 'at_property' ? { refundAmount: booking.pricing.totalAmount, penaltyAmount: 0 } : await computeHotelRefund(booking);
    if (booking.paymentMethod === 'at_property') refund = { refundAmount: 0, penaltyAmount: 0 };
    // tell the supplier first: if it can't cancel, the booking stays as it is
    if (booking.provider && booking.pnr) {
      const done = await supplierOf(booking).cancel({ providerRef: booking.providerRef, confirmationNo: booking.pnr, requestId: await supplierRequestId(booking) });
      if (done?.penalty !== undefined && !forceFullRefund && booking.paymentStatus === 'paid') {
        const { supplierTrail } = await Booking.findById(booking._id).select('+supplierTrail').lean();
        refund = supplierRefund(booking, done.penalty, supplierTrail?.base || booking.supplierCost);
      }
    }
    if (booking.inventoryReserved) {
      await release(booking.roomType, booking.checkIn, booking.checkOut, booking.rooms, 'cancellation');
      booking.inventoryReserved = false;
    }
  } else if (booking.paymentStatus === 'paid') {
    const provider = booking.type === 'bus' ? busProviderNamed(booking.provider) : flightProviderNamed(booking.provider);
    // the operator works on its own fare; the markup is returned in the same proportion
    const cost = booking.supplierCost ?? booking.pricing.baseAmount;
    const r = await provider.cancel({ requestId: await supplierRequestId(booking), pnr: booking.pnr, ticketNo: booking.ticketNo, providerRef: booking.providerRef, fare: cost, total: cost, refundable: booking.trip?.fare?.refundable, departure: booking.trip?.departure });
    const markup = round2((booking.pricing.baseAmount || 0) - cost);
    const markupBack = cost ? round2((markup * r.refundAmount) / cost) : 0;
    refund = { refundAmount: forceFullRefund ? booking.pricing.totalAmount : round2(r.refundAmount + markupBack), penaltyAmount: round2(r.cancellationCharge + markup - markupBack) };
    if (r.pending && !forceFullRefund) refund = { refundAmount: 0, penaltyAmount: 0, pending: true };
  }

  booking.cancellation = {
    requestedAt: new Date(),
    requestedBy: by,
    reason,
    refundAmount: refund.refundAmount,
    penaltyAmount: refund.penaltyAmount,
    ...(refund.rule && { chargeRule: refund.rule, chargePercent: refund.chargePercent }),
    refundStatus: refund.pending ? 'requested' : refund.refundAmount > 0 ? 'approved' : 'none',
    ...(refund.pending && { supplierPending: true, note: 'Waiting for the airline to confirm its cancellation charge. The refund follows.' }),
  };
  const unpaid = booking.status === 'pending_payment'; // nobody was told about it, so nobody is told it ended
  booking.pushStatus('cancelled', by, reason);

  let refunded = false;
  if (refund.refundAmount > 0) {
    const payment = await Payment.findOne({ booking: booking._id, status: 'success' });
    if (payment) {
      try {
        const r = await gatewayByName(payment.gateway).refund({ paymentId: payment.gatewayPaymentId, orderId: payment.gatewayOrderId, amount: refund.refundAmount });
        payment.refunds.push({ amount: refund.refundAmount, gatewayRefundId: r.refundId, status: r.status, at: new Date() });
        payment.status = refund.refundAmount >= payment.amount ? 'refunded' : 'partially_refunded';
        await payment.save();
        booking.cancellation.refundStatus = 'processed';
        booking.cancellation.processedAt = new Date();
        booking.paymentStatus = payment.status;
        refunded = true;
      } catch (e) {
        booking.cancellation.note = `Refund pending: ${e.message}`; // admin can retry from Refunds page
      }
    }
  }
  // Commission is not earned on refunded amounts
  if (booking.commission && !refund.pending) booking.commission.amount = round2(((booking.commission.amount || 0) * (refund.penaltyAmount || 0)) / (booking.pricing.totalAmount || 1));
  booking.vendorPayoutAmount = booking.type !== 'hotel' ? undefined : booking.provider ? 0 : round2((refund.penaltyAmount || 0) - (booking.commission?.amount || 0));
  await booking.save();
  if (by !== 'channel') {
    if (!unpaid) emitBookingEvent(rejected ? 'booking.rejected' : 'booking.cancelled', booking);
  } else if (!replaced) emitBookingEvent('channel.cancelled', booking); // a changed channel booking is announced as the new one
  if (refunded) emitBookingEvent('booking.refund', booking);

  await notify({ recipientType: 'user', recipient: booking.user, title: `Booking cancelled · ${booking.bookingCode}`, body: refund.refundAmount ? `Refund of ₹${refund.refundAmount} initiated` : 'No refund applicable as per policy', type: 'booking_cancelled', data: { bookingId: booking._id } });
  // the guest's cancellation reaches the admin: the bell, and the booking waits in Refunds if the money could not go back yet
  if (by === 'user' && !unpaid) await notify({ recipientType: 'admin', title: `Guest cancelled · ${booking.bookingCode}`, body: `${booking.type === 'hotel' ? booking.snapshot?.propertyName : `${booking.trip?.from} → ${booking.trip?.to}`}.${booking.cancellation.chargeRule ? ` ${booking.cancellation.chargeRule}.` : ''} ${booking.cancellation.refundStatus === 'processed' ? 'Refund sent.' : booking.cancellation.refundStatus === 'requested' ? 'Waiting for the supplier’s charge.' : booking.cancellation.refundAmount ? 'Refund needs attention in Refunds.' : 'No refund due.'}`, type: 'booking_cancelled', data: { bookingId: booking._id } }).catch(() => {});
  if (booking.vendor) await notify({ recipientType: 'vendor', recipient: booking.vendor, title: `Booking cancelled · ${booking.bookingCode}`, body: reason || '', type: 'booking_cancelled', data: { bookingId: booking._id } });
  return booking;
}

/** Channel manager inbound reservations (OTA bookings) → our inventory stays in sync. */
export async function applyChannelEvent(property, evt) {
  const b = evt.booking || {};
  // Channel managers resend messages, so every kind must be safe to receive twice
  if (!b.ref) return { ok: false, message: 'Booking reference missing' };
  const byRef = { channelBookingRef: b.ref, property: property._id };
  const findActive = () => Booking.findOne({ ...byRef, status: { $nin: ['cancelled', 'failed', 'expired'] } }).sort({ createdAt: -1 });
  if (evt.kind === 'cancellation') {
    const existing = await findActive();
    if (!existing) return (await Booking.exists(byRef)) ? { ok: true, message: `${b.ref} was already cancelled` } : { ok: false, message: 'Booking not found' };
    await cancelBooking(existing, { by: 'channel', reason: 'Cancelled on OTA' });
    return { ok: true, message: `Cancelled ${existing.bookingCode}` };
  }
  // a new booking we have seen before (even if since cancelled) is a repeat, not a second reservation
  if (evt.kind !== 'modification' && (await Booking.exists(byRef))) return { ok: true, message: `${b.ref} was already received` };
  const rt = await RoomType.findOne({ property: property._id, $or: [{ channelRoomId: b.roomCode }, { _id: b.roomCode?.match(/^[a-f0-9]{24}$/) ? b.roomCode : undefined }] });
  if (!rt) return { ok: false, message: `Room code ${b.roomCode} is not mapped` };
  const rooms = b.rooms || 1;
  const previous = evt.kind === 'modification' ? await findActive() : null;
  if (previous && String(previous.roomType) === String(rt._id) && +previous.checkIn === +toDay(b.checkIn) && +previous.checkOut === +toDay(b.checkOut) && previous.rooms === rooms) {
    return { ok: true, message: `${previous.bookingCode} is already up to date` };
  }
  if (previous && ['checked_in', 'checked_out', 'completed'].includes(previous.status)) return { ok: false, message: `${previous.bookingCode} is ${previous.status.replace('_', ' ')} — it can’t be changed` };
  // free the old nights first (the new stay may overlap them); if the new one doesn't fit, take them back
  if (previous?.inventoryReserved) await release(previous.roomType, previous.checkIn, previous.checkOut, previous.rooms, 'modification');
  try {
    await reserve(rt._id, b.checkIn, b.checkOut, rooms);
  } catch (e) {
    if (previous?.inventoryReserved) await reserve(previous.roomType, previous.checkIn, previous.checkOut, previous.rooms);
    throw e;
  }
  if (previous) {
    previous.inventoryReserved = false; // released above
    await cancelBooking(previous, { by: 'channel', reason: 'Modified on OTA', replaced: true });
  }
  if (evt.kind === 'modification') await Booking.updateMany(byRef, { $unset: { idempotencyKey: 1 } }); // the key moves to the new version
  const record = {
    bookingCode: randomCode('LTC-'),
    type: 'hotel',
    source: 'channel',
    channelBookingRef: b.ref,
    vendor: property.vendor,
    property: property._id,
    roomType: rt._id,
    checkIn: toDay(b.checkIn),
    checkOut: toDay(b.checkOut),
    nights: Math.round((toDay(b.checkOut) - toDay(b.checkIn)) / 86400000),
    rooms,
    guests: { adults: b.adults || 2, children: b.children || 0 },
    snapshot: { propertyName: property.name, roomName: rt.name },
    primaryGuest: b.guest,
    pricing: { totalAmount: b.amount || 0, currency: 'INR' },
    status: 'confirmed',
    paymentStatus: 'paid',
    inventoryReserved: true,
    statusHistory: [{ status: 'confirmed', by: 'channel', note: `OTA ref ${b.ref}` }],
  };
  let booking;
  try {
    // unique key: two copies of one message arriving together can't both be saved
    booking = await Booking.create({ ...record, idempotencyKey: `channel:${property._id}:${b.ref}` });
  } catch (e) {
    await release(rt._id, b.checkIn, b.checkOut, rooms, 'duplicate_channel_message');
    if (e.code === 11000) return { ok: true, message: `${b.ref} was already received` };
    throw e;
  }
  emitBookingEvent('channel.booking', booking);
  return { ok: true, message: `Created ${booking.bookingCode}` };
}

/**
 * Scheduler: flight cancellations whose airline charge FlyShop had not told yet. Once it is known, the refund amount is
 * written down (approved) for the admin's Refunds page. Moves no money and is safe to run again.
 */
export async function settleSupplierCharges() {
  // a refund the admin already rejected or processed is no longer waiting for the airline
  const waiting = await Booking.find({ type: 'flight', status: 'cancelled', 'cancellation.supplierPending': true, 'cancellation.refundStatus': 'requested' }).limit(20);
  let settled = 0;
  for (const b of waiting) {
    const provider = flightProviderNamed(b.provider);
    if (!provider.cancellationCharge) continue;
    const penalty = await provider.cancellationCharge({ providerRef: b.providerRef, requestId: await supplierRequestId(b) }).catch(() => null);
    if (penalty === null || penalty === undefined) continue;
    const cost = b.supplierCost ?? b.pricing.baseAmount;
    const back = Math.max(0, round2(cost - penalty));
    const markup = round2((b.pricing.baseAmount || 0) - cost);
    const markupBack = cost ? round2((markup * back) / cost) : 0;
    const refundAmount = Math.min(b.pricing.totalAmount, round2(back + markupBack));
    const penaltyAmount = round2(b.pricing.totalAmount - refundAmount);
    const claimed = await Booking.updateOne(
      { _id: b._id, 'cancellation.supplierPending': true },
      {
        $set: {
          'cancellation.refundAmount': refundAmount,
          'cancellation.penaltyAmount': penaltyAmount,
          'cancellation.refundStatus': refundAmount > 0 ? 'approved' : 'none',
          'cancellation.supplierPending': false,
          'cancellation.note': refundAmount > 0 ? 'The airline confirmed its cancellation charge. Your refund is being processed.' : 'The airline gives no refund on this ticket.',
          'commission.amount': round2(((b.commission?.amount || 0) * penaltyAmount) / (b.pricing.totalAmount || 1)),
        },
      },
    );
    settled += claimed.modifiedCount;
  }
  return settled;
}

const HOLD_ALERT_EVERY = 2 * 3600_000; // a booking that is still waiting is mentioned to the team again after this long

/**
 * Paid bookings waiting for the supplier (FlyShop wallet too low). Tries each again; after a top-up it goes through.
 * Never refunds: the admin decides (cancel the booking from the admin panel). Safe to run twice: the supplier trail
 * stops a repeated payment, and a booking is claimed before it is tried.
 */
export async function retrySupplierHolds({ id } = {}) {
  const filter = { status: 'pending_approval', 'supplierHold.reason': { $exists: true }, ...(id && { _id: id }) };
  const waiting = await Booking.find(filter).select('+supplierHold +supplierTrail').limit(25);
  let done = 0;
  for (const booking of waiting) {
    const hold = booking.supplierHold || {};
    // claim it so two servers do not ticket it together
    const claim = await Booking.updateOne({ _id: booking._id, status: 'pending_approval', 'supplierHold.reason': { $exists: true }, $or: [{ 'supplierHold.busyUntil': { $exists: false } }, { 'supplierHold.busyUntil': { $lt: new Date() } }] }, { $set: { 'supplierHold.busyUntil': new Date(Date.now() + 120_000) } });
    if (!claim.modifiedCount) continue;
    const now = new Date();
    try {
      await ticketWithSupplier(booking);
      booking.supplierHold = undefined;
      await booking.save();
      await afterConfirmed(booking, { paid: true });
      done += 1;
    } catch (e) {
      const wallet = e instanceof WalletShort;
      const again = !hold.lastAlertAt || now - new Date(hold.lastAlertAt) >= HOLD_ALERT_EVERY;
      booking.supplierHold = { ...hold, reason: wallet ? 'wallet' : 'supplier', attempts: (hold.attempts || 0) + 1, lastTriedAt: now, lastAlertAt: again ? now : hold.lastAlertAt, error: wallet ? undefined : String(e.message).slice(0, 300), busyUntil: undefined };
      await booking.save();
      if (again) await alertBookingWaiting(booking, { needed: e.needed, balance: e.balance, again: true, error: wallet ? undefined : e.message }).catch((err) => console.error('[wallet] alert', err.message));
    }
  }
  return done;
}
