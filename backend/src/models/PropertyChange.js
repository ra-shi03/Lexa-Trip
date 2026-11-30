import mongoose from 'mongoose';

/**
 * A vendor's unapproved edits to a live property. The live Property / RoomType documents stay as guests see
 * them until an admin approves; then these are applied and this document is deleted.
 */
const propertyChangeSchema = new mongoose.Schema(
  {
    property: { type: mongoose.Schema.Types.ObjectId, ref: 'Property', required: true, unique: true },
    vendor: { type: mongoose.Schema.Types.ObjectId, ref: 'Vendor', required: true },
    status: { type: String, enum: ['draft', 'pending', 'rejected'], default: 'draft' },
    data: { type: mongoose.Schema.Types.Mixed, default: {} }, // only the property fields that differ
    rooms: { type: [mongoose.Schema.Types.Mixed], default: [] }, // { room, op: create|update|delete, name, data }
    note: String,
    submittedAt: Date,
  },
  { timestamps: true, minimize: false },
);

propertyChangeSchema.index({ status: 1, submittedAt: -1 });
propertyChangeSchema.index({ vendor: 1 });

export default mongoose.model('PropertyChange', propertyChangeSchema);
