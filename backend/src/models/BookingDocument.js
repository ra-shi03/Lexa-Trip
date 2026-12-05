import mongoose from 'mongoose';

/** A generated voucher / invoice. A new version is stored whenever what it says changes; old ones are kept. */
const schema = new mongoose.Schema(
  {
    booking: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking', required: true },
    kind: { type: String, enum: ['customer_voucher', 'vendor_voucher', 'invoice'], required: true },
    version: { type: Number, required: true },
    file: { type: String, required: true }, // private storage key, never sent to clients
    fingerprint: { type: String, required: true }, // of the content, to know when a new version is due
  },
  { timestamps: true },
);
schema.index({ booking: 1, kind: 1, version: 1 }, { unique: true });

export default mongoose.model('BookingDocument', schema);
