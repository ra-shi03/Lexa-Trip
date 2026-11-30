import mongoose from 'mongoose';

/** One message the master admin sent to many accounts (services/broadcast.service.js) */
export const AUDIENCES = ['all', 'users', 'vendors'];

const schema = new mongoose.Schema(
  {
    title: { type: String, required: true },
    message: { type: String, required: true },
    audience: { type: String, enum: AUDIENCES, required: true },
    status: { type: String, enum: ['sending', 'sent', 'failed'], default: 'sending' },
    users: { type: Number, default: 0 }, // accounts that got it in their notification list
    vendors: { type: Number, default: 0 },
    pushed: { type: Number, default: 0 }, // devices that accepted the push
    pushFailed: { type: Number, default: 0 },
    error: String,
    sentBy: String,
  },
  { timestamps: true },
);

schema.index({ createdAt: -1 });

export default mongoose.model('Broadcast', schema);
