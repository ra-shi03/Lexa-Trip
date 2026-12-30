import mongoose from 'mongoose';

/** Cache of Google translations (services/translate.service.js), so a sentence is paid for once. */
const translationSchema = new mongoose.Schema(
  {
    lang: { type: String, required: true },
    hash: { type: String, required: true },
    text: { type: String, required: true },
  },
  { timestamps: true },
);

translationSchema.index({ lang: 1, hash: 1 }, { unique: true });
// screen text can hold names, so nothing is kept for good
translationSchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60 });

export default mongoose.model('Translation', translationSchema);
