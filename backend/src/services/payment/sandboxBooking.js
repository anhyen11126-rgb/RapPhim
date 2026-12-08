import { roomAllowsSale } from '../roomMaintenance.js';
import Movie from '../../models/Movie.js';
import mongoose from 'mongoose';
import { randomBytes } from 'node:crypto';
import Booking from '../../models/Booking.js';
import Showtime from '../../models/Showtime.js';
import Room from '../../models/Room.js';
import ShowtimeSeat from '../../models/ShowtimeSeat.js';
import PaymentIntent from '../../models/PaymentIntent.js';
import { redeemVoucher, VoucherError } from '../voucherUsage.js';
import PaymentRefund from '../../models/PaymentRefund.js';
import { businessDate, isBeforeSalesWindow, isMovieInReleaseWindow } from '../bookingPolicy.js';
import { claimConcessions, ConcessionUnavailable } from '../concessionInventory.js';
import { gatewayDate, merchantRequest, paymentUrl, reference, requireSandbox, sandboxAvailable } from './vnpay.js';

class InventoryConflict extends Error {}
let indexes;
export async function ensureSandboxIndexes() {
  requireSandbox();
  indexes ??= Promise.all([
    PaymentIntent.createIndexes(), PaymentRefund.createIndexes(),
    Booking.collection.createIndex({ paymentIntentId: 1 }, { unique: true, sparse: true }),
  ]).catch(error => { indexes = undefined; throw error; });
  await indexes;
}

export async function createIntent({ userId, key, signature, ticket, seatNumbers, ip }) {
  await ensureSandboxIndexes();
  if (!Number.isSafeInteger(ticket.totalAmount * 100) || ticket.totalAmount <= 0) throw new Error('Invalid amount');
  const now = Date.now();
  const intent = await mongoose.connection.transaction(async session => {
    // Serialize intent creation with checkout and with any replacement of this screening.
    const showtime = await Showtime.findById(ticket.showtimeId).session(session).lean();
    if (!showtime || !(await roomAllowsSale(showtime, session))) {
      throw Object.assign(new InventoryConflict('Phòng không mở bán.'), { code: 'SHOWTIME_CLOSED' });
    }
    const locked = await Showtime.updateOne({
      _id: ticket.showtimeId, movieId: ticket.movieId, roomId: ticket.roomId,
      startTime: { $gt: new Date() }, cancelledAt: null,
      lifecycleStatus: { $ne: 'CANCELLED' }, isLocked: { $ne: true },
    }, { $inc: { bookingRevision: 1 } }, { session });
    if (!locked.matchedCount) throw Object.assign(new InventoryConflict('Suất chiếu không còn mở bán.'), { code: 'SHOWTIME_CLOSED' });
    return PaymentIntent.findOneAndUpdate(
      { userId, requestKey: key },
      { $setOnInsert: {
        reference: reference(), userId, requestKey: key, signature, ticket, seatNumbers,
        merchant: process.env.VNP_TMN_CODE, amount: ticket.totalAmount, gatewayDate: gatewayDate(now),
        expiresAt: new Date(now + 15 * 60000), nextCheckAt: new Date(now + 60000),
      } }, { upsert: true, returnDocument: 'after', session }
    );
  });
  return pendingPaymentResponse(intent, signature, ip);
}

export async function replayPendingIntent({ userId, key, signature, ip }) {
  requireSandbox();
  const intent = await PaymentIntent.findOne({ userId, requestKey: key });
  return intent?.status === 'PENDING' ? pendingPaymentResponse(intent, signature, ip) : null;
}

function pendingPaymentResponse(intent, signature, ip) {
  if (intent.signature !== signature || intent.status !== 'PENDING' || intent.expiresAt <= new Date()) {
    throw Object.assign(new InventoryConflict('Yêu cầu thanh toán đã thay đổi hoặc đã hết hiệu lực.'), { code: 'PAYMENT_INTENT_CONFLICT' });
  }
  return { reference: intent.reference, paymentMode: 'SANDBOX', paymentUrl: paymentUrl(intent, ip) };
}

export async function queueRefund(intent, amount, operation, session) {
  requireSandbox();
  if (!amount) return;
  const existing = await PaymentRefund.findOne({ operation }).session(session);
  if (existing) return existing;
  const refunds = await PaymentRefund.find({ intentId: intent._id }).session(session);
  if (amount + refunds.reduce((total, refund) => total + refund.amount, 0) > intent.amount) {
    throw new Error('Refund exceeds captured payment');
  }
  return new PaymentRefund({ intentId: intent._id, bookingId: intent.bookingId, amount, operation, requestId: reference() }).save({ session });
}

export async function cancelSandboxPayment(booking, session) {
  requireSandbox();
  const intent = await PaymentIntent.findById(booking.paymentIntentId).session(session);
  if (!intent) throw new Error('Missing sandbox payment');
  await queueRefund(intent, booking.totalAmount, 'cancel:' + booking._id, session);
  return { refundAmount: booking.totalAmount, refundStatus: booking.totalAmount ? 'PENDING' : booking.refundStatus };
}

export async function finalizePayment(id) {
  requireSandbox();
  try {
    await mongoose.connection.transaction(async session => {
      const intent = await PaymentIntent.findOne({ _id: id, status: 'PAID' }).session(session);
      if (!intent) return;
      const ticket = intent.ticket;
      const now = new Date();
      const slot = await Showtime.findOneAndUpdate({
        _id: ticket.showtimeId, roomId: ticket.roomId, movieId: ticket.movieId, isLocked: { $ne: true },
        cancelledAt: null, startTime: { $eq: ticket.showtimeStart, $gt: now },
      }, { $inc: { bookingRevision: 1 } }, { session });
      if (!slot) throw new InventoryConflict();
      const movie = await Movie.findById(ticket.movieId).session(session).lean();
      const outsideSalesWindow = ticket.policySnapshot
        ? isBeforeSalesWindow(slot.startTime, now, ticket.policySnapshot)
        : businessDate(slot.startTime).slice(0, 7) > businessDate(now).slice(0, 7);
      if (outsideSalesWindow || (movie && !isMovieInReleaseWindow(movie, businessDate(slot.startTime)))
        || !(await Room.exists({ _id: ticket.roomId, status: 'ACTIVE' }).session(session))) throw new InventoryConflict();
      const combos = await claimConcessions(ticket.priceSnapshot?.combos ?? [], session);
      await redeemVoucher(ticket, session);
      const bookingId = new mongoose.Types.ObjectId();
      const changed = await ShowtimeSeat.updateMany({
        showtimeId: ticket.showtimeId, roomId: ticket.roomId, seatNumber: { $in: intent.seatNumbers },
        $or: [{ status: 'AVAILABLE' }, { status: 'HOLDING', holdExpiresAt: { $lte: now } }],
      }, { $set: {
        status: 'BOOKED', bookingId, holdId: null, holdOwnerId: null, holdCreatedAt: null, holdExpiresAt: null,
      } }, { session });
      if (changed.modifiedCount !== intent.seatNumbers.length) throw new InventoryConflict();
      await Booking.create([{
        ...ticket, priceSnapshot: { ...ticket.priceSnapshot, combos },
        _id: bookingId, bookingCode: 'SBX-' + intent.reference, qrToken: 'SBX-' + randomBytes(24).toString('hex'),
        paymentIntentId: intent._id, paymentMode: 'SANDBOX', paymentStatus: 'SANDBOX', status: 'PAID',
      }], { session });
      intent.status = 'ISSUED';
      intent.bookingId = bookingId;
      await intent.save({ session });
    });
  } catch (error) {
    await mongoose.connection.transaction(async session => {
      const filter = { _id: id, status: 'PAID' };
      if (!(error instanceof InventoryConflict || error instanceof ConcessionUnavailable || error instanceof VoucherError)) filter.fulfillmentDeadline = { $lte: new Date() };
      const intent = await PaymentIntent.findOne(filter).session(session);
      if (!intent) return;
      intent.status = 'REFUND_REQUIRED';
      if (error instanceof VoucherError) intent.voucherFailureMessage = error.message;
      await intent.save({ session });
      await queueRefund(intent, intent.amount, 'unissued:' + intent.reference, session);
    });
  }
}

export async function recordGatewayResult(intent, data) {
  requireSandbox();
  if (data.vnp_TmnCode !== intent.merchant || data.vnp_TxnRef !== intent.reference
    || !/^\d+$/.test(String(data.vnp_Amount)) || Number(data.vnp_Amount) !== intent.amount * 100) return '04';
  if (data.vnp_ResponseCode === '00' && data.vnp_TransactionStatus === '00') {
    const transactionNo = String(data.vnp_TransactionNo || '');
    if (!/^\d{1,15}$/.test(transactionNo) || Number(transactionNo) === 0) return '99';
    await PaymentIntent.updateOne({ _id: intent._id, status: { $in: ['PENDING', 'FAILED', 'CANCELLED'] } }, {
      $set: { status: 'PAID', transactionNo, fulfillmentDeadline: new Date(Date.now() + 5 * 60000) },
    });
    await finalizePayment(intent._id);
  } else if (!['01', '04'].includes(data.vnp_TransactionStatus)) {
    await PaymentIntent.updateOne({ _id: intent._id, status: 'PENDING' }, {
      $set: { status: data.vnp_ResponseCode === '24' ? 'CANCELLED' : 'FAILED' },
    });
  }
  return '00';
}

export async function reconcileOne(intent) {
  requireSandbox();
  if (intent.status === 'PAID') return finalizePayment(intent._id);
  const data = await merchantRequest(intent);
  if (data.vnp_ResponseCode === '00' && data.vnp_TransactionType === '01') await recordGatewayResult(intent, data);
  if (['02', '03'].includes(data.vnp_TransactionType)) {
    const candidates = await PaymentRefund.find({ intentId: intent._id, status: 'REFUND_PROCESSING' });
    const refund = candidates.find(item => item.transactionNo && item.transactionNo === String(data.vnp_TransactionNo))
      || (data.vnp_TransactionType === '02' && candidates.find(item => item.amount === intent.amount));
    if (refund) await storeRefundResult(intent, refund, data);
  }
  return data;
}

export async function settleRefund(refund) {
  requireSandbox();
  // The atomic claim prevents a second send even if a worker loses its network response.
  const claimed = await PaymentRefund.findOneAndUpdate({ _id: refund._id, status: 'REFUND_PENDING' },
    { $set: { status: 'REFUND_PROCESSING' } }, { returnDocument: 'after' });
  if (!claimed) return;
  const intent = await PaymentIntent.findById(claimed.intentId);
  const data = await merchantRequest(intent, claimed);
  await storeRefundResult(intent, claimed, data);
}

async function storeRefundResult(intent, claimed, data) {
  const expectedType = claimed.amount === intent.amount ? '02' : '03';
  const confirmed = data.vnp_ResponseCode === '00' && data.vnp_TransactionStatus === '00'
    && data.vnp_TransactionType === expectedType && Number(data.vnp_Amount) === claimed.amount * 100
    && /^\d{1,15}$/.test(String(data.vnp_TransactionNo || '')) && Number(data.vnp_TransactionNo) > 0;
  const failed = data.vnp_ResponseCode === '95' || data.vnp_TransactionStatus === '09';
  const status = confirmed ? 'REFUNDED' : failed ? 'REFUND_FAILED' : 'REFUND_PROCESSING';
  await mongoose.connection.transaction(async session => {
    await PaymentRefund.updateOne({ _id: claimed._id, status: 'REFUND_PROCESSING' }, {
      $set: { status, transactionNo: String(data.vnp_TransactionNo || claimed.transactionNo || ''), responseCode: data.vnp_ResponseCode },
    }, { session });
    if (claimed.bookingId && status !== 'REFUND_PROCESSING') {
      const refunds = await PaymentRefund.find({ bookingId: claimed.bookingId }).session(session);
      const bookingStatus = refunds.some(item => ['REFUND_PENDING', 'REFUND_PROCESSING'].includes(item.status))
        ? 'PENDING' : refunds.some(item => item.status === 'REFUND_FAILED') ? 'FAILED' : 'REFUNDED';
      await Booking.updateOne({ _id: claimed.bookingId, paymentMode: 'SANDBOX' }, { $set: { refundStatus: bookingStatus } }, { session });
    }
  });
}

export async function processSandboxPayments() {
  if (!sandboxAvailable()) return;
  const now = new Date();
  const pending = await PaymentIntent.find({
    status: { $in: ['PAID', 'PENDING'] }, nextCheckAt: { $lte: now },
  }).sort({ nextCheckAt: 1 }).limit(20);
  for (const intent of pending) {
    const lease = await PaymentIntent.updateOne({ _id: intent._id, nextCheckAt: intent.nextCheckAt }, {
      $set: { nextCheckAt: new Date(+now + (intent.expiresAt < now ? 10 : 1) * 60000) },
    });
    if (!lease.modifiedCount) continue;
    try { await reconcileOne(intent); } catch { /* retry with QueryDR, never trust a browser result */ }
  }
  const refunds = await PaymentRefund.find({ status: 'REFUND_PENDING' }).limit(20);
  for (const refund of refunds) {
    try { await settleRefund(refund); } catch { /* ambiguous responses stay processing for reconciliation */ }
  }
  const processing = await PaymentRefund.find({
    status: 'REFUND_PROCESSING', updatedAt: { $lte: new Date(+now - 5 * 60000) },
  }).sort({ updatedAt: 1 }).limit(10);
  for (const refund of processing) {
    const lease = await PaymentRefund.updateOne({ _id: refund._id, status: refund.status, updatedAt: refund.updatedAt },
      { $set: { updatedAt: now } });
    if (!lease.modifiedCount) continue;
    try { await reconcileOne(await PaymentIntent.findById(refund.intentId)); } catch { /* retry QueryDR only */ }
  }
}
