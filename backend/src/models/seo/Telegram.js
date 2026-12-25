import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;
export const INTAKE_TYPES = ['SeoHotel', 'SeoAttraction', 'Itinerary', 'SeoArticle'];

/** A chat the bot has seen. Only an `authorised` channel is read; `alerts` chats are told about problems. */
const chatSchema = new mongoose.Schema(
  {
    chatId: { type: String, required: true, unique: true },
    title: String, // Telegram's own name: refreshed whenever the bot sees the chat
    label: String, // the name the team chose here: shown instead of `title` and never overwritten
    kind: String, // channel | group | supergroup | private
    authorised: { type: Boolean, default: false },
    city: { type: ObjectId, ref: 'City' }, // older single destination: read through `destinationsOf`, kept in step with cities[0]
    cities: [{ type: ObjectId, ref: 'City' }], // the destinations this channel publishes for
    autoPublish: [{ type: String, enum: INTAKE_TYPES }], // other types wait for approval
    alerts: { type: Boolean, default: false },
    lastSeenAt: Date,
  },
  { timestamps: true },
);

const fileSchema = new mongoose.Schema(
  {
    messageId: Number,
    fileId: String,
    uniqueId: String,
    kind: { type: String, enum: ['image', 'video'] },
    name: String,
    mime: String,
    size: Number,
    thumbId: String, // a video's preview picture
    // filled in once downloaded and stored
    url: String,
    srcset: String,
    poster: String,
    skipped: String, // why it could not be used
  },
  { _id: false },
);

/** One content pack posted to a channel: the original text and files, and what became of them */
const intakeSchema = new mongoose.Schema(
  {
    chatId: { type: String, required: true },
    keys: [{ type: String }], // "<chat>:<message>" of every message in the pack, so none is taken twice
    groupKey: String, // an album
    texts: [{ _id: false, messageId: Number, text: String }],
    files: [fileSchema],
    status: { type: String, enum: ['received', 'processing', 'published', 'approval', 'stored', 'retrying', 'failed'], default: 'received' },
    nextRunAt: Date,
    claimedAt: Date,
    changes: { type: Number, default: 0 }, // raised by every new part, so one that arrives mid-processing is not lost
    attempts: { type: Number, default: 0 },
    error: String,
    warnings: [String],
    title: String,
    contentType: { type: String, enum: INTAKE_TYPES },
    contentId: ObjectId,
    contentVersion: Number, // the page's version after our last write; higher = edited in the CMS since
    usedAi: Boolean,
  },
  { timestamps: true },
);

intakeSchema.index({ keys: 1 }, { unique: true });
intakeSchema.index({ status: 1, nextRunAt: 1 });
intakeSchema.index({ status: 1, createdAt: -1 });
intakeSchema.index({ createdAt: -1 });
intakeSchema.index({ chatId: 1, groupKey: 1 }, { partialFilterExpression: { groupKey: { $type: 'string' } } });

/** Single record: where reading has got to, and which server is doing it */
const botSchema = new mongoose.Schema(
  {
    _id: { type: String, default: 'bot' },
    botId: String,
    username: String,
    offset: { type: Number, default: 0 },
    owner: String,
    ownerLive: Boolean,
    leaseUntil: Date,
    lastPollAt: Date,
    lastError: String,
    useAi: { type: Boolean, default: true },
  },
  { versionKey: false },
);

export const TelegramChat = mongoose.model('TelegramChat', chatSchema);
export const ContentIntake = mongoose.model('ContentIntake', intakeSchema);
export const TelegramBot = mongoose.model('TelegramBot', botSchema);
