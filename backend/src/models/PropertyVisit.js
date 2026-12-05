import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;

/**
 * A guest who agreed to reminders looked at a stay (or its checkout). One per guest × property × day, which is also
 * the limit on reminders. Written only by services/messaging/abandoned.js; deleted after a short while.
 */
const visitSchema = new mongoose.Schema(
  {
    user: { type: ObjectId, ref: 'User', required: true },
    property: { type: ObjectId, ref: 'Property', required: true },
    day: { type: String, required: true }, // platform date YYYY-MM-DD
    stage: { type: String, enum: ['viewed', 'checkout'], default: 'viewed' },
    checkIn: String,
    checkOut: String,
    firstSeenAt: { type: Date, required: true },
    lastSeenAt: { type: Date, required: true }, // the delay counts from here
    status: { type: String, enum: ['waiting', 'reminded', 'booked', 'skipped'], default: 'waiting' },
    note: String, // why nothing was sent
    remindedAt: Date,
    expireAt: Date,
  },
  { timestamps: true },
);
visitSchema.index({ user: 1, property: 1, day: 1 }, { unique: true });
visitSchema.index({ status: 1, lastSeenAt: 1 }); // the job
visitSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model('PropertyVisit', visitSchema);
