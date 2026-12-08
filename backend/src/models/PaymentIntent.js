import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  reference: { type: String, required: true, unique: true },
  userId: { type: mongoose.Schema.Types.ObjectId, required: true },
  requestKey: { type: String, required: true },
  signature: { type: String, required: true },
  mode: { type: String, enum: ['SANDBOX'], default: 'SANDBOX' },
  merchant: String,
  amount: { type: Number, required: true },
  gatewayDate: String,
  expiresAt: Date,
  status: { type: String, default: 'PENDING', enum: ['PENDING', 'FAILED', 'CANCELLED', 'PAID', 'ISSUED', 'REFUND_REQUIRED'] },
  ticket: { type: mongoose.Schema.Types.Mixed, required: true },
  seatNumbers: [String],
  bookingId: mongoose.Schema.Types.ObjectId,
  transactionNo: String,
  nextCheckAt: Date,
  fulfillmentDeadline: Date,
  voucherFailureMessage: String,
}, { timestamps: true, autoCreate: false, autoIndex: false });
schema.index({ userId: 1, requestKey: 1 }, { unique: true });
schema.index({ status: 1, nextCheckAt: 1 });
schema.index({ merchant: 1, transactionNo: 1 }, { unique: true, partialFilterExpression: { transactionNo: { $type: 'string' } } });
export default mongoose.model('PaymentIntent', schema);
