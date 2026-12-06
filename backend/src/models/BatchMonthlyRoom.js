import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  cinemaId: { type: mongoose.Schema.Types.ObjectId, required: true },
  month: { type: String, required: true },
  movieId: { type: mongoose.Schema.Types.ObjectId, required: true },
  roomId: { type: mongoose.Schema.Types.ObjectId, required: true },
  historicalCutoff: Date,
  migrationId: String,
  roomType: { type: String, required: true },
}, { timestamps: true });

schema.index({ cinemaId: 1, month: 1, roomId: 1 }, { unique: true });
schema.index({ cinemaId: 1, month: 1, movieId: 1, roomType: 1 }, { unique: true });

export default mongoose.model('BatchMonthlyRoom', schema);
