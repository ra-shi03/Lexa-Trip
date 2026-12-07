import mongoose from 'mongoose';

/** One value saved in Admin → Developer → Env management. `value` is encrypted; it wins over .env. */
const schema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true },
    value: { type: String, required: true },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin' },
  },
  { timestamps: true },
);

export default mongoose.model('EnvSetting', schema);
