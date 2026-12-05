import mongoose from 'mongoose';

/** What a provider sent to our webhook, kept as received. Holds personal data, so it expires. */
const schema = new mongoose.Schema(
  {
    provider: { type: String, required: true },
    method: String,
    contentType: String,
    query: String, // without our own key
    body: String,
    headerNames: [String], // names only: enough to see whether the provider signs its calls
    expireAt: Date,
  },
  { timestamps: true },
);
schema.index({ provider: 1, createdAt: -1 });
schema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model('WebhookEvent', schema);
