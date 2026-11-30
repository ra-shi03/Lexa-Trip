import mongoose from 'mongoose';

/** The house rules and search tags vendors can tick in the property editor (amenities have their own model). */
export const OPTION_KINDS = ['tag', 'house_rule'];

const schema = new mongoose.Schema(
  {
    kind: { type: String, enum: OPTION_KINDS, required: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    isActive: { type: Boolean, default: true }, // switched off = no longer offered; properties that have it keep it
  },
  { timestamps: true },
);

schema.index({ kind: 1, name: 1 }, { unique: true });

export default mongoose.model('CatalogOption', schema);
