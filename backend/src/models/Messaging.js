import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;

/** One outgoing WhatsApp or email message, from "waiting" to its final result. Written only by services/messaging. */
const queueSchema = new mongoose.Schema(
  {
    dedupeKey: { type: String, required: true }, // the same event to the same person on the same channel is stored once
    event: { type: String, required: true }, // booking.confirmed … or admin.test
    channel: { type: String, enum: ['whatsapp', 'email'], required: true },
    recipientType: { type: String, enum: ['customer', 'vendor', 'admin'], required: true },
    to: { type: String, required: true }, // E.164 phone or email address
    booking: { type: ObjectId, ref: 'Booking' },
    // WhatsApp: { templateCode, templateName, values: [], document? }   Email: { subject, html }
    payload: { type: Object, required: true },
    status: { type: String, enum: ['queued', 'sending', 'sent', 'failed', 'skipped'], default: 'queued' },
    mode: { type: String, enum: ['test', 'live'] }, // test = nothing left the server
    queuedLive: { type: Boolean, default: false }, // only these may ever be sent for real
    attempts: { type: Number, default: 0 },
    runAt: { type: Date, default: Date.now },
    lockedAt: Date,
    sentAt: Date,
    providerRef: String, // the provider's request / message id
    providerStatus: String,
    statusChecks: { type: Number, default: 0 },
    nextCheckAt: Date, // set while the provider should still be asked what happened
    // email to send instead if this WhatsApp message fails: { to: [], payload }
    fallback: Object,
    resendOf: { type: ObjectId, ref: 'MessageJob' },
    error: String,
    expireAt: Date, // personal data is deleted after the retention period
  },
  { timestamps: true, minimize: false },
);
queueSchema.index({ dedupeKey: 1 }, { unique: true });
queueSchema.index({ status: 1, runAt: 1 }); // the worker
queueSchema.index({ channel: 1, createdAt: -1 });
queueSchema.index({ createdAt: -1 });
queueSchema.index({ booking: 1, createdAt: -1 });
queueSchema.index({ nextCheckAt: 1 }, { sparse: true }); // the status checker
queueSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

/** One line per send attempt. Holds no message body and only a masked recipient. */
const logSchema = new mongoose.Schema(
  {
    job: { type: ObjectId, ref: 'MessageJob', required: true },
    event: String,
    channel: String,
    to: String, // masked
    attempt: Number,
    outcome: { type: String, enum: ['sent', 'retry', 'failed'] },
    mode: String,
    providerRef: String,
    error: String,
    expireAt: Date,
  },
  { timestamps: true },
);
logSchema.index({ job: 1, createdAt: 1 });
logSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

export const MessageJob = mongoose.model('MessageJob', queueSchema);
export const MessageLog = mongoose.model('MessageLog', logSchema);
