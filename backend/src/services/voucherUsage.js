import Booking from '../models/Booking.js';
import Promotion from '../models/Promotion.js';
import { businessDate } from './bookingPolicy.js';

export class VoucherError extends Error {
  constructor(code, message, status = 409) {
    super(message);
    Object.assign(this, { code, status });
  }
}

export function voucherLimits(input) {
  for (const field of ['usedCount', 'remainingUses']) {
    if (Object.hasOwn(input, field)) throw new VoucherError('VOUCHER_READ_ONLY', 'Bộ đếm do hệ thống quản lý.', 400);
  }
  const limits = {};
  for (const field of ['usageLimit', 'perUserLimit']) {
    if (!Object.hasOwn(input, field)) continue;
    const value = input[field];
    if (value !== null && (!Number.isSafeInteger(value) || value < 0)) {
      throw new VoucherError('VOUCHER_INVALID_LIMIT', 'Hạn mức phải là số nguyên không âm hoặc không giới hạn.', 400);
    }
    limits[field] = value;
  }
  return limits;
}

export function usageSummary(promo) {
  const usedCount = promo.usedCount ?? null;
  const usageLimit = promo.usageLimit ?? null;
  return { usedCount, usageLimit, perUserLimit: promo.perUserLimit ?? null,
    remainingUses: usedCount == null || usageLimit == null ? null : usageLimit - usedCount };
}

export function accountUses(voucherId, userId, session = null) {
  return Booking.countDocuments({ 'priceSnapshot.voucherId': voucherId, userId }).session(session);
}

export async function resolveVoucher(code, subtotal, now = new Date(), { userId, session = null, voucherId, checkLimits = true } = {}) {
  if (typeof code !== 'string' || !code.trim() || !Number.isFinite(subtotal) || subtotal < 0) return null;
  const voucher = await Promotion.findOne({
    code: code.trim().toUpperCase(), type: 'VOUCHER', isActive: true, ...(voucherId && { _id: voucherId }),
  }).session(session).lean();
  if (!voucher) return null;
  if (voucher.expiryDate?.trim()) {
    const date = voucher.expiryDate.trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (!date || businessDate(now) > date[3] + '-' + date[2] + '-' + date[1]) return null;
  }
  const value = (voucher.discountValue || '').toUpperCase();
  const percentage = value.match(/(\d+)\s*%/);
  const thousands = value.match(/(\d+)\s*K\b/);
  const currency = value.match(/\d{1,3}(?:[.,]\d{3})+/);
  const amount = percentage ? Math.round(subtotal * Number(percentage[1]) / 100)
    : thousands ? Number(thousands[1]) * 1000
    : currency ? Number(currency[0].replace(/[.,]/g, '')) : 0;
  if (amount <= 0) return null;
  if (checkLimits && voucher.usageLimit != null && !(voucher.usedCount != null && voucher.usedCount < voucher.usageLimit)) {
    throw new VoucherError('VOUCHER_EXHAUSTED', 'Voucher đã hết lượt. Vui lòng chọn mã khác hoặc xác nhận lại đơn.');
  }
  if (checkLimits && voucher.perUserLimit != null) {
    if (!userId) throw new VoucherError('VOUCHER_LOGIN_REQUIRED', 'Đăng nhập để kiểm tra hạn mức voucher của bạn.', 403);
    const used = await accountUses(voucher._id, userId, session);
    if (used >= voucher.perUserLimit) throw new VoucherError('VOUCHER_USER_LIMIT', 'Tài khoản đã hết lượt sử dụng voucher này.');
  }
  return { voucher, discountAmount: Math.min(subtotal, amount) };
}

// Called inside the transaction that inserts the booking. The promotion write serializes
// concurrent redemptions and limit edits, including redemptions by the same account.
export async function redeemVoucher(ticket, session) {
  const { voucherCode, voucherId, discount } = ticket.priceSnapshot || {};
  if (!voucherCode) return;
  const applied = await resolveVoucher(voucherCode, ticket.totalAmount + discount, new Date(),
    { userId: ticket.userId, session, voucherId });
  if (!applied || applied.discountAmount !== discount || (!voucherId && applied.voucher.usedCount != null)) {
    throw new VoucherError('VOUCHER_CHANGED', 'Voucher đã thay đổi. Vui lòng kiểm tra và xác nhận lại.');
  }
  const field = applied.voucher.usedCount == null ? '__v' : 'usedCount';
  await Promotion.updateOne({ _id: applied.voucher._id }, { $inc: { [field]: 1 } }, { session });
}

export async function editVoucherLimits(id, limits, session) {
  const promo = await Promotion.findOne({ _id: id, type: 'VOUCHER' }).session(session);
  if (!promo) throw new VoucherError('VOUCHER_NOT_FOUND', 'Không tìm thấy voucher.', 404);
  if (promo.usedCount == null && Object.values(limits).some(value => value != null)) {
    throw new VoucherError('VOUCHER_LEGACY', 'Lịch sử sử dụng chưa được đối soát để đặt hạn mức.');
  }
  if (limits.usageLimit != null && limits.usageLimit < promo.usedCount) {
    throw new VoucherError('VOUCHER_INVALID_LIMIT', 'Tổng hạn mức thấp hơn số lượt đã sử dụng.');
  }
  if (limits.perUserLimit != null && limits.perUserLimit < promo.usedCount) {
    const [over] = await Booking.aggregate([
      { $match: { 'priceSnapshot.voucherId': promo._id } },
      { $group: { _id: '$userId', uses: { $sum: 1 } } },
      { $match: { uses: { $gt: limits.perUserLimit } } }, { $limit: 1 },
    ]).session(session);
    if (over) throw new VoucherError('VOUCHER_INVALID_LIMIT', 'Hạn mức thấp hơn số lượt một tài khoản đã dùng.');
  }
  promo.set(limits);
  await promo.save({ session });
  return usageSummary(promo);
}
