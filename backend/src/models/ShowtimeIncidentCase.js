import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  _id: { type: mongoose.Schema.Types.ObjectId, ref: 'Showtime' },
  roomId: { type: mongoose.Schema.Types.ObjectId, ref: 'Room', required: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, required: true },
  reason: { type: String, required: true },
  kind: { type: String, enum: ['OPERATIONS', 'CUSTOMER'] },
  bookingIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Booking' }],
  status: { type: String, enum: ['NEEDS_REVIEW'], default: 'NEEDS_REVIEW' },
}, { timestamps: true });

export default mongoose.model('ShowtimeIncidentCase', schema);
