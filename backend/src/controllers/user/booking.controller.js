import { z } from 'zod';
import Booking from '../../models/Booking.js';
import { createHotelBooking, createBusBooking, createFlightBooking, cancelBooking, computeHotelRefund, updatePendingBookingOffer } from '../../services/booking.service.js';
import { ok, created } from '../../utils/response.js';
import { ApiError } from '../../utils/ApiError.js';
import { pageMeta } from '../../utils/queryBuilder.js';
import { withReviewState } from '../../services/review.service.js';
import { today } from '../../utils/clock.js';
import { validGstin } from '../../utils/gstin.js';

const guest = z.object({
  title: z.enum(['Mr', 'Mrs', 'Ms']).optional(), // asked only for API hotels that need it
  name: z.string().trim().min(2, 'Guest name is required'),
  email: z.string().trim().email('Valid email is required'),
  phone: z.string().trim().regex(/^[6-9]\d{9}$/, 'Valid mobile number is required'),
});

export const schemas = {
  hotel: z.object({
    propertyId: z.string(),
    roomTypeId: z.string(),
    ratePlanCode: z.string().optional(),
    checkIn: z.string(),
    checkOut: z.string(),
    rooms: z.coerce.number().int().min(1),
    adults: z.coerce.number().int().min(1),
    children: z.coerce.number().int().min(0).default(0),
    childAges: z.array(z.coerce.number().int().min(0).max(17)).max(30).optional(),
    couponCode: z.string().trim().optional(),
    applyDeal: z.boolean().optional(),
    primaryGuest: guest,
    otherGuests: z.array(z.object({ title: z.enum(['Mr', 'Mrs', 'Ms']), name: z.string().trim().min(2).max(60) })).max(20).optional(),
    specialRequests: z.string().max(500).optional(),
    idempotencyKey: z.string().max(64).optional(),
  }),
  bus: z.object({
    tripId: z.string(),
    seats: z.array(z.string()).min(1).max(6),
    boardingPoint: z.string().optional(),
    droppingPoint: z.string().optional(),
    passengers: z.array(z.object({ fullName: z.string().min(2), age: z.coerce.number().int().min(1).max(120), gender: z.string() })).min(1),
    primaryGuest: guest,
    couponCode: z.string().optional(),
  }).refine((d) => d.passengers.length === d.seats.length, { message: 'One passenger per seat is required', path: ['passengers'] }),
  flight: z.object({
    flightId: z.string(),
    fareCode: z.string(),
    // round trip: the return flight and its fare, booked together with the onward one
    returnId: z.string().optional(),
    returnFareCode: z.string().optional(),
    passengers: z.array(z.object({
      fullName: z.string().min(2),
      title: z.enum(['Mr', 'Mrs', 'Ms', 'Miss', 'Mstr']).optional(), // flights: shown above the name
      gender: z.string(),
      // with gender 'other': which of the two the airline ticket shows
      ticketGender: z.enum(['male', 'female']).optional(),
      age: z.coerce.number().int().min(0).max(120).optional(),
      type: z.enum(['adult', 'child', 'infant']).default('adult'),
      idType: z.string().optional(),
      idNumber: z.string().optional(),
      dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter the date of birth').optional(),
      passportNumber: z.string().trim().max(20).optional(),
      passportExpiry: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      nationality: z.string().trim().max(40).optional(),
    }).refine((p) => p.gender !== 'other' || p.ticketGender, { message: 'Choose Male or Female for the ticket', path: ['ticketGender'] })).min(1).max(9),
    // the e-ticket and invoice are emailed, so a flight needs one
    primaryGuest: guest.extend({ email: z.string().trim().email('Enter your email address: your e-ticket and invoice are sent there') }),
    couponCode: z.string().optional(),
    // seats, meals and baggage: which passenger (by position), and ids from /public/flights/extras
    extras: z.array(z.object({ passenger: z.number().int().min(0).max(8), group: z.string().max(40), option: z.string().max(200) })).max(120).optional(),
    gst: z.object({
      number: z.string().trim().refine(validGstin, 'This GSTIN is not valid. Please check it.'),
      name: z.string().trim().min(2).max(100),
      address: z.string().trim().min(5).max(200),
      email: z.string().trim().email(),
    }).optional(),
  }).refine((d) => Boolean(d.returnId) === Boolean(d.returnFareCode), { message: 'Choose a fare for the return flight', path: ['returnFareCode'] }),
  cancel: z.object({ reason: z.string().trim().min(3).max(300) }),
  changeOffer: z.object({ couponCode: z.string().trim().optional(), applyDeal: z.boolean().optional() }),
};

const sourceOf = (req) => (req.get('x-client') === 'app' ? 'app' : 'web');

export async function createHotel(req, res) {
  created(res, await createHotelBooking({ user: req.user, input: req.body, source: sourceOf(req) }), 'Rooms held — complete payment to confirm');
}
export async function createBus(req, res) {
  created(res, await createBusBooking({ user: req.user, input: req.body, source: sourceOf(req) }), 'Seats held — complete payment to confirm');
}
export async function createFlight(req, res) {
  created(res, await createFlightBooking({ user: req.user, input: req.body, source: sourceOf(req) }), 'Fare held — complete payment to confirm');
}

/** ?tab=upcoming|completed|cancelled &type=hotel|bus|flight */
export async function myBookings(req, res) {
  const { tab = 'upcoming', type, page = 1, limit = 20 } = req.query;
  // A stay ends on its checkout day (calendar days are UTC midnight); a bus/flight trip at departure (ISO string),
  // a round trip when its return flight leaves.
  const day = today();
  const nowIso = new Date().toISOString();
  const past = { $or: [{ checkOut: { $lt: day } }, { 'trip.departure': { $lt: nowIso }, 'trip.return.departure': { $not: { $gte: nowIso } } }] };
  const ahead = { $or: [{ checkOut: { $gte: day } }, { 'trip.departure': { $gte: nowIso } }, { 'trip.return.departure': { $gte: nowIso } }] };
  const filter = { user: req.user._id };
  if (type) filter.type = type;
  if (tab === 'cancelled') filter.status = 'cancelled';
  else if (tab === 'completed') {
    // Checked out / completed is final whatever the date (early checkout); otherwise the trip date has passed.
    filter.$or = [{ status: { $in: ['checked_out', 'completed'] } }, { status: { $in: ['confirmed', 'checked_in'] }, ...past }];
  } else {
    filter.status = { $in: ['confirmed', 'pending_approval', 'checked_in'] };
    Object.assign(filter, ahead);
  }
  const [items, total] = await Promise.all([
    Booking.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(+limit).select('-commission -vendorPayoutAmount -payout').lean(),
    Booking.countDocuments(filter),
  ]);
  ok(res, await withReviewState(items, req.user._id), pageMeta(total, +page, +limit));
}

export async function bookingDetail(req, res) {
  const b = await Booking.findOne({ _id: req.params.id, user: req.user._id })
    .select('-commission -vendorPayoutAmount -payout')
    .populate('property', 'name slug address contact checkInTime checkOutTime images cancellationPolicy geo')
    .lean();
  if (!b) throw ApiError.notFound('Booking not found');
  ok(res, (await withReviewState([b], req.user._id))[0]);
}

/** Shows the refund the guest would get before they confirm cancellation */
export async function cancellationPreview(req, res) {
  const b = await Booking.findOne({ _id: req.params.id, user: req.user._id });
  if (!b) throw ApiError.notFound();
  if (b.type !== 'hotel') return ok(res, { note: 'Refund is calculated by the operator/airline at cancellation time as per fare rules.' });
  const refund = await computeHotelRefund(b);
  ok(res, refund.unknown ? { note: 'The hotel’s cancellation charge, if any, is known only when you cancel. The rest of your payment is refunded.' } : refund);
}

export async function cancel(req, res) {
  const b = await Booking.findOne({ _id: req.params.id, user: req.user._id });
  if (!b) throw ApiError.notFound();
  const out = await cancelBooking(b, { by: 'user', reason: req.body.reason });
  ok(res, out, undefined, 'Booking cancelled');
}

export async function changeOffer(req, res) {
  const out = await updatePendingBookingOffer({ bookingId: req.params.id, userId: req.user._id, couponCode: req.body.couponCode, applyDeal: req.body.applyDeal });
  ok(res, out, undefined, 'Booking offer updated');
}
