import mongoose from 'mongoose';

export default mongoose.model('MovieLicense', new mongoose.Schema({
  _id: { type: String, required: true },
  movieId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  month: { type: String, required: true, index: true },
  amount: { type: Number, required: true, min: 0 },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, required: true },
}, { timestamps: true }));
