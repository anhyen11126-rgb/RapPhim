import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  intentId: { type: mongoose.Schema.Types.ObjectId, required: true },
  bookingId: mongoose.Schema.Types.ObjectId,
  operation: { type: String, required: true, unique: true },
  requestId: { type: String, required: true, unique: true },
  amount: { type: Number, required: true },
  status: { type: String, enum: ['REFUND_PENDING', 'REFUND_PROCESSING', 'REFUNDED', 'REFUND_FAILED'], default: 'REFUND_PENDING' },
  transactionNo: String,
  responseCode: String,
}, { timestamps: true, autoCreate: false, autoIndex: false });
schema.index({ status: 1, createdAt: 1 });
schema.index({ intentId: 1, status: 1 });
export default mongoose.model('PaymentRefund', schema);
