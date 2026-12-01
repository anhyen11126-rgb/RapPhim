import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  digest: { type: String, required: true, unique: true },
  browserChallenge: { type: String, required: true },
  provider: { type: String, required: true, enum: ['google', 'facebook'] },
  subject: { type: String, required: true },
  email: String,
  name: String,
  proofAttempts: { type: Number, default: 0 },
  expiresAt: { type: Date, required: true, expires: 0 },
});

export default mongoose.model('SocialLoginGrant', schema);
