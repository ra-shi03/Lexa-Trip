import mongoose from 'mongoose';

/** One payment reconciliation pass (services/reconciliation.service.js). Kept for 60 days. */
const schema = new mongoose.Schema(
  {
    type: { type: String, enum: ['check', 'repair', 'full', 'selfheal'], required: true }, // check/repair = by a person
    askedGateway: Boolean,
    by: String,
    startedAt: { type: Date, default: Date.now },
    finishedAt: Date,
    critical: { type: Number, default: 0 },
    warnings: { type: Number, default: 0 },
    repaired: { type: Number, default: 0 },
    issues: { type: [mongoose.Schema.Types.Mixed], default: [] },
    error: String,
  },
  { minimize: false },
);

schema.index({ type: 1, startedAt: -1 });
schema.index({ startedAt: 1 }, { expireAfterSeconds: 60 * 86400 });

export default mongoose.model('ReconciliationRun', schema);
