import mongoose from 'mongoose';

/** Agreement to reminders and offers on one channel (booking messages do not need it) */
const consentSchema = new mongoose.Schema(
  { granted: { type: Boolean, default: false }, at: Date, source: { type: String, enum: ['signup', 'checkout', 'preferences', 'email_link'] } },
  { _id: false },
);

const travellerSchema = new mongoose.Schema(
  {
    fullName: { type: String, required: true, trim: true },
    gender: { type: String, enum: ['male', 'female', 'other', ''], default: '' },
    dob: Date,
    phone: String,
    email: String,
    idType: { type: String, enum: ['aadhaar', 'passport', 'pan', 'driving_licence', 'voter_id', ''], default: '' },
    idNumber: String,
    nationality: { type: String, default: 'Indian' },
  },
  { _id: true },
);

/** Customer of the guest app / website. Auth = mobile + OTP. */
const userSchema = new mongoose.Schema(
  {
    name: { type: String, trim: true, default: '' },
    email: { type: String, trim: true, lowercase: true },
    phone: { type: String, required: true, unique: true, trim: true },
    avatar: String,
    googleId: String, // set when the guest signs in with Google (same account as the mobile number)
    dob: Date,
    gender: { type: String, enum: ['male', 'female', 'other', 'prefer_not', ''], default: '' },
    savedTravellers: [travellerSchema],
    wishlist: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Property' }],
    favouriteCities: [{ type: mongoose.Schema.Types.ObjectId, ref: 'City' }],
    status: { type: String, enum: ['active', 'blocked'], default: 'active' },
    consent: { whatsapp: consentSchema, email: consentSchema },
    lastLoginAt: Date,
  },
  { timestamps: true },
);

userSchema.index({ name: 'text', email: 'text', phone: 'text' });

userSchema.index({ status: 1, createdAt: -1 });
userSchema.index({ googleId: 1 }, { unique: true, sparse: true });
userSchema.index({ email: 1 }, { sparse: true });

export default mongoose.model('User', userSchema);
