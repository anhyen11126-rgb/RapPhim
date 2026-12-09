import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  _id: { type: String },
  owner: { type: String, required: true },
  expiresAt: { type: Date, required: true, expires: 0 },
  snapshot: { type: mongoose.Schema.Types.Mixed, required: true },
}, { versionKey: false });

export default mongoose.model('AvenContinuation', schema);
