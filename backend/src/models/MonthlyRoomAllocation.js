import mongoose from 'mongoose';

const assignment = new mongoose.Schema({
  roomId: { type: mongoose.Schema.Types.ObjectId, required: true },
  movieId: { type: mongoose.Schema.Types.ObjectId, required: true },
  roomType: { type: String, required: true },
}, { _id: false });

const transfer = new mongoose.Schema({
  fromRoomId: { type: mongoose.Schema.Types.ObjectId, required: true },
  toRoomId: { type: mongoose.Schema.Types.ObjectId, required: true },
  movieId: { type: mongoose.Schema.Types.ObjectId, required: true },
  from: { type: Date, required: true },
  until: { type: Date, required: true },
  reason: { type: String, required: true },
  confirmedAt: Date,
  confirmedBy: mongoose.Schema.Types.ObjectId,
  restoredAt: Date,
  restoredBy: mongoose.Schema.Types.ObjectId,
  restoredFrom: Date,
});

const schema = new mongoose.Schema({
  cinemaId: { type: mongoose.Schema.Types.ObjectId, required: true },
  month: { type: String, required: true },
  revision: { type: Number, required: true },
  draft: { type: [assignment], default: undefined },
  assignments: { type: [assignment], default: undefined },
  publishedAt: Date,
  publishedBy: mongoose.Schema.Types.ObjectId,
  transfers: { type: [transfer], default: [] },
}, { timestamps: true });

schema.index({ cinemaId: 1, month: 1 }, { unique: true });

export default mongoose.model('MonthlyRoomAllocation', schema);
