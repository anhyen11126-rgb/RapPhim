import mongoose from 'mongoose';

export const SALES_HOURS = Object.freeze([24, 48, 72, 120, 168, 336]);
export const CHANGE_HOURS = Object.freeze([6, 12, 24, 48]);
export const POLICY_ID = 'MAIN_BOOKING_POLICY';

const fields = {
  salesLeadHours: { type: Number, enum: SALES_HOURS, required: true },
  cancelCutoffHours: { type: Number, enum: CHANGE_HOURS, required: true },
  exchangeCutoffHours: { type: Number, enum: CHANGE_HOURS, required: true },
  version: { type: Number, required: true },
};

const configSchema = new mongoose.Schema({
  _id: String,
  ...fields,
  updatedBy: mongoose.Schema.Types.ObjectId,
}, { timestamps: true });

const policyValues = new mongoose.Schema(fields, { _id: false });
const auditSchema = new mongoose.Schema({
  before: { type: policyValues, required: true },
  after: { type: policyValues, required: true },
  adminId: { type: mongoose.Schema.Types.ObjectId, required: true },
  adminName: String,
  changedAt: { type: Date, required: true },
});

auditSchema.index({ 'after.version': -1 });

export const BookingPolicyAudit = mongoose.model('BookingPolicyAudit', auditSchema);
export default mongoose.model('BookingPolicyConfig', configSchema);
