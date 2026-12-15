import mongoose from 'mongoose';

const scheduleSnapshot = new mongoose.Schema({
  roomId: mongoose.Schema.Types.ObjectId,
  room: String,
  roomNumber: Number,
  start: Date,
  end: Date,
}, { _id: false });

const schema = new mongoose.Schema({
  cinemaId: { type: mongoose.Schema.Types.ObjectId, required: true },
  fromRoomId: { type: mongoose.Schema.Types.ObjectId, ref: 'Room', required: true },
  toRoomId: { type: mongoose.Schema.Types.ObjectId, ref: 'Room', required: true },
  mode: { type: String, enum: ['SINGLE', 'RANGE', 'FUTURE'], required: true },
  reason: { type: String, required: true },
  createdBy: mongoose.Schema.Types.ObjectId,
  replacements: [{ _id: false, previousId: mongoose.Schema.Types.ObjectId, showtimeId: mongoose.Schema.Types.ObjectId,
    before: scheduleSnapshot, after: scheduleSnapshot }],
}, { timestamps: true });

schema.index({ cinemaId: 1, createdAt: -1 });

export default mongoose.model('ShowtimeRoomTransfer', schema);
