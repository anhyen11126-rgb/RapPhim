import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  _id: String,
  sentAt: { type: [Date], required: true },
  expiresAt: { type: Date, required: true },
});

schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model('OtpSendLimit', schema);
