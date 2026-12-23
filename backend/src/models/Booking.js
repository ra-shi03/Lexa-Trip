import mongoose from 'mongoose';
import { BOOKING_STATUS, BOOKING_TYPES, PAYMENT_STATUS } from '../constants/enums.js';
import { publish } from '../services/live.service.js';

const passengerSchema = new mongoose.Schema(
  {
    fullName: String,
    title: String, // flights: Mr, Mrs, Miss or Mstr
    age: Number,
    gender: String,
    ticketGender: String, // flights, when gender is 'other': what the airline ticket shows
    seatNo: String,
    idType: String,
    idNumber: String,
    type: { type: String, enum: ['adult', 'child', 'infant'], default: 'adult' },
    dob: String, // YYYY-MM-DD, flights
    passportNumber: String,
    passportExpiry: String,
    nationality: String,
    // flights: paid seat, meal and baggage of this passenger
    extras: { type: [{ _id: false, kind: String, route: String, name: String, price: Number }], default: undefined },
  },
  { _id: false },
);

const bookingSchema = new mongoose.Schema(
  {
    bookingCode: { type: String, required: true, unique: true }, // LT-H-XXXXXXXX
    type: { type: String, enum: BOOKING_TYPES, required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    source: { type: String, enum: ['web', 'app', 'channel', 'admin'], default: 'web' },
    idempotencyKey: { type: String, unique: true, sparse: true },

    // ── Hotel ──
    vendor: { type: mongoose.Schema.Types.ObjectId, ref: 'Vendor' },
    property: { type: mongoose.Schema.Types.ObjectId, ref: 'Property' },
    roomType: { type: mongoose.Schema.Types.ObjectId, ref: 'RoomType' },
    ratePlan: { code: String, name: String, mealPlan: String, refundable: Boolean },
    checkIn: Date,
    checkOut: Date,
    nights: Number,
    rooms: Number,
    guests: { adults: Number, children: Number, childAges: [Number] },
    snapshot: { propertyName: String, roomName: String, city: String, address: String, image: String },

    // ── Supplier-backed: every bus / flight, and API hotels ──
    provider: String,
    providerRef: String, // provider booking id
    pnr: String,
    ticketNo: String,
    trip: Object, // normalised bus/flight itinerary returned by the provider
    passengers: [passengerSchema],

    primaryGuest: { title: String, name: String, email: String, phone: String },
    otherGuests: { type: [{ _id: false, title: String, name: String }], default: undefined }, // other adults, API hotels only
    /** API stays: how far the supplier booking got, and the rate's cancellation terms. Never sent to clients. */
    supplierTrail: { type: Object, select: false },
    // paid, but the supplier could not be paid yet (FlyShop wallet too low): { reason, since, attempts, lastTriedAt, lastAlertAt, error }. Team only: never sent to a guest.
    supplierHold: { type: Object, select: false },
    specialRequests: String,

    pricing: {
      currency: { type: String, default: 'INR' },
      nightly: [{ date: Date, amount: Number, original: Number }],
      baseAmount: Number,
      dealSavings: Number, // vendor deal discount already inside baseAmount (mutually exclusive with coupon)
      dealTitle: String,
      extraGuestAmount: Number,
      mealPlanAmount: Number,
      extrasAmount: Number, // flight seats, meals and baggage, already inside baseAmount
      discount: Number,
      couponCode: String,
      offerType: { type: String, enum: ['deal', 'coupon', 'none'] },
      taxes: Number,
      fees: Number,
      totalAmount: { type: Number, required: true },
    },
    commission: { rate: Number, type: { type: String }, amount: Number, markup: Number }, // revenue field; `amount` includes any markup
    supplierCost: Number, // revenue field: what the API supplier charges, without markup
    vendorPayoutAmount: Number, // revenue field
    payout: { type: mongoose.Schema.Types.ObjectId, ref: 'Payout' }, // revenue field
    /** Commission and tax as agreed at confirmation (services/documents/snapshot.js). Loaded only with select('+financials') */
    financials: {
      type: new mongoose.Schema({ commissionPercent: Number, commissionType: String, commissionAmount: Number, vendorNetAmount: Number, taxAmount: Number, resolvedAt: Date }, { _id: false }),
      select: false, // revenue field
    },

    status: { type: String, enum: BOOKING_STATUS, default: 'pending_payment' },
    paymentStatus: { type: String, enum: PAYMENT_STATUS, default: 'pending' },
    /** at_property: the vendor collects the money at the stay, and owes the platform its commission and tax */
    paymentMethod: { type: String, enum: ['online', 'at_property'], default: 'online' },
    holdExpiresAt: Date,
    inventoryReserved: { type: Boolean, default: false },

    cancellation: {
      requestedAt: Date,
      requestedBy: String, // user | vendor | admin | channel
      reason: String,
      refundAmount: Number,
      penaltyAmount: Number,
      refundStatus: { type: String, enum: ['none', 'requested', 'approved', 'processed', 'rejected'], default: 'none' },
      processedAt: Date,
      note: String,
      chargeRule: String, // which of the admin's cancellation conditions applied (shown to the guest)
      chargePercent: Number,
      supplierPending: Boolean, // the supplier has not told its cancellation charge yet; refundAmount is filled in later
    },
    channelBookingRef: String,
    statusHistory: [{ status: String, at: { type: Date, default: Date.now }, by: String, note: String }],
  },
  { timestamps: true },
);

// Query-driven indexes (ESR: equality → sort → range)
bookingSchema.index({ user: 1, createdAt: -1 }); // guest "my trips"
bookingSchema.index({ vendor: 1, status: 1, checkIn: 1 }); // vendor lists / arrivals / departures
bookingSchema.index({ vendor: 1, createdAt: -1 }); // vendor dashboard & reports
bookingSchema.index({ property: 1, checkIn: 1 }); // property calendar, delete-guard checks
bookingSchema.index({ roomType: 1, status: 1, checkOut: 1 }); // room delete-guard
bookingSchema.index({ type: 1, status: 1, createdAt: -1 }); // admin list filters
bookingSchema.index({ createdAt: -1 }); // default admin sort / date ranges
bookingSchema.index({ status: 1, holdExpiresAt: 1 }); // scheduler: expire unpaid holds (also covers status filter)
bookingSchema.index({ status: 1, checkOut: 1 }); // scheduler: auto-complete stays
bookingSchema.index({ status: 1, checkIn: 1 }); // scheduler: check-in reminders
bookingSchema.index({ paymentStatus: 1, createdAt: -1 }); // finance reports
bookingSchema.index({ channelBookingRef: 1 }, { sparse: true }); // OTA reservation lookup
bookingSchema.index({ payout: 1 }, { sparse: true });

bookingSchema.methods.pushStatus = function pushStatus(status, by = 'system', note = '') {
  this.status = status;
  this.statusHistory.push({ status, by, note });
};

// Open booking lists (vendor, admin, guest) re-fetch by themselves: every write says "a booking changed".
// The event carries no booking data; each screen re-reads through its own permission-checked API.
const changed = () => publish('booking');
bookingSchema.post('save', changed);
bookingSchema.post(['updateOne', 'updateMany', 'findOneAndUpdate'], (result) => {
  if (result && (result.modifiedCount === undefined || result.modifiedCount > 0)) changed();
});

export default mongoose.model('Booking', bookingSchema);
