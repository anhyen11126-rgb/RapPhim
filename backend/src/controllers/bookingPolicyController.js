import mongoose from 'mongoose';
import BookingPolicyConfig, {
  BookingPolicyAudit, CHANGE_HOURS, POLICY_ID, SALES_HOURS,
} from '../models/BookingPolicyConfig.js';
import { getBookingPolicy, policyValues } from '../services/bookingPolicy.js';

async function responsePolicy(policy, session = null) {
  const history = await BookingPolicyAudit.find({ 'after.version': { $lte: policy.version } })
    .sort({ 'after.version': -1 }).limit(10).session(session).lean();
  return {
    ...policyValues(policy),
    history,
    updatedAt: policy.updatedAt ?? null,
    updatedBy: policy.updatedBy ?? null,
    options: { salesLeadHours: SALES_HOURS, changeHours: CHANGE_HOURS },
  };
}

export async function getAdminBookingPolicy(_req, res) {
  try {
    return res.json(await responsePolicy(await getBookingPolicy()));
  } catch {
    return res.sendStatus(503);
  }
}

export async function updateAdminBookingPolicy(req, res) {
  const { salesLeadHours, cancelCutoffHours, exchangeCutoffHours, version } = req.body ?? {};
  if (!SALES_HOURS.includes(salesLeadHours) || !CHANGE_HOURS.includes(cancelCutoffHours)
    || !CHANGE_HOURS.includes(exchangeCutoffHours) || !Number.isSafeInteger(version) || version < 0
    || salesLeadHours <= Math.max(cancelCutoffHours, exchangeCutoffHours)) {
    return res.status(400).json({ message: 'Chọn các mốc hợp lệ. Giờ mở bán phải lớn hơn cả hạn hủy và hạn đổi.' });
  }
  const updatedBy = req.admin._id;
  try {
    const saved = await mongoose.connection.transaction(async session => {
      const before = await getBookingPolicy(session);
      if (before.version !== version) return null;
      const changedAt = new Date();
      const after = { salesLeadHours, cancelCutoffHours, exchangeCutoffHours, version: version + 1 };
      const updated = await BookingPolicyConfig.findOneAndUpdate(
        { _id: POLICY_ID, version }, { $set: { ...after, updatedBy } },
        { upsert: version === 0, returnDocument: 'after', runValidators: true, session },
      ).lean();
      if (!updated) return null;
      await BookingPolicyAudit.create([{ before: policyValues(before), after, adminId: updatedBy, adminName: req.admin.name, changedAt }], { session });
      return responsePolicy(updated, session);
    });
    if (saved) return res.json(saved);
  } catch (error) {
    if (error.code !== 11000) return res.sendStatus(503);
  }
  return res.status(409).json({ message: 'Chính sách đã thay đổi. Hãy tải lại trước khi lưu.' });
}
