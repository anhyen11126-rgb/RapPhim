import { roomAllowsSale } from '../services/roomMaintenance.js';
import PaymentIntent from '../models/PaymentIntent.js';
import { cancelSandboxPayment, createIntent, queueRefund, replayPendingIntent } from '../services/payment/sandboxBooking.js';
import { sandboxAvailable } from '../services/payment/vnpay.js';
import { checkoutMode, simulatePayment } from '../services/payment/paymentMode.js';
import { getCancellationRefundUpdate } from '../services/bookingRefundService.js';
import Room from '../models/Room.js';
import Concession from '../models/Concession.js';
import { claimConcessions, ConcessionUnavailable, releaseConcessions } from '../services/concessionInventory.js';
import { calculatePricesFromConfig, ensurePricingConfig } from '../services/pricingConfigService.js';
import { resolveVoucher, redeemVoucher, VoucherError } from '../services/voucherUsage.js';
import { bookingPolicySnapshot, businessDate, canChangeTicket, DEFAULT_BOOKING_POLICY, getBookingPolicy, isBeforeSalesWindow, isMovieInReleaseWindow, ticketChangeDeadline } from '../services/bookingPolicy.js';
import Movie from '../models/Movie.js';
import mongoose from 'mongoose';
import { createHash, randomBytes } from 'node:crypto';
import Booking from '../models/Booking.js';
import ShowtimeSeat from '../models/ShowtimeSeat.js';
import Showtime from '../models/Showtime.js';
import { normalizeSeatCode } from './showtimeController.js';


/**
 * Xử lý yêu cầu chọn ghế:
 * Theo nguyên tắc mới: KHÔNG khóa ghế tạm thời trong DB khi khách chỉ chọn ghế.
 * Ghế chỉ mang tính chất chọn hiển thị trên client.
 */
class BookingConflict extends Error {}

function ticketChangePolicy(booking, start, currentPolicy = DEFAULT_BOOKING_POLICY) {
  const { cancelCutoffHours, exchangeCutoffHours } = booking.policySnapshot ?? DEFAULT_BOOKING_POLICY;
  return {
    cancelCutoffHours, exchangeCutoffHours, salesLeadHours: currentPolicy.salesLeadHours,
    cancelDeadline: start ? ticketChangeDeadline(start, cancelCutoffHours) : null,
    exchangeDeadline: start ? ticketChangeDeadline(start, exchangeCutoffHours) : null,
  };
}

async function assertChangeDeadline(booking, cutoffHours, session) {
  const showtimeId = booking.showtimeId._id ?? booking.showtimeId;
  const now = new Date();
  const result = await Showtime.updateOne(
    { _id: showtimeId, startTime: { $gte: new Date(+now + cutoffHours * 3600000), $gt: now } },
    { $inc: { bookingRevision: 1 } }, { session },
  );
  if (result.modifiedCount !== 1) throw new BookingConflict('Đã quá hạn hoặc suất chiếu vừa thay đổi.');
}

async function assertSellableShowtime(showtime, session) {
  if (!(await roomAllowsSale(showtime, session))) throw new BookingConflict('Phòng bảo trì trong khung giờ chiếu.');
  const result = await Showtime.updateOne({
    _id: showtime._id,
    startTime: { $eq: showtime.startTime, $gt: new Date() },
    roomId: showtime.roomId,
    price: showtime.price,
    isLocked: { $ne: true },
    cancelledAt: null,
  }, { $inc: { bookingRevision: 1 } }, { session });
  if (result.modifiedCount !== 1) throw new BookingConflict('Suất chiếu vừa thay đổi. Vui lòng tải lại.');
}

async function claimSeats(showtimeId, roomId, seatNumbers, bookingId, session) {
  const now = new Date();
  const result = await ShowtimeSeat.updateMany(
    {
      showtimeId,
      roomId,
      seatNumber: { $in: seatNumbers },
      $or: [
        { status: 'AVAILABLE' },
        { status: 'HOLDING', holdExpiresAt: { $lte: now } },
      ],
    },
    {
      $set: {
        status: 'BOOKED',
        bookingId,
        holdId: null,
        holdOwnerId: null,
        holdCreatedAt: null,
        holdExpiresAt: null,
      },
    },
    { session }
  );
  if (result.modifiedCount !== seatNumbers.length) {
    throw new BookingConflict('Một số ghế không còn khả dụng. Vui lòng chọn lại.');
  }
}

async function releaseSeats(booking, session) {
  const seatNumbers = booking.seats.split(',').map(normalizeSeatCode).filter(Boolean);
  const released = await ShowtimeSeat.updateMany(
    { showtimeId: booking.showtimeId._id, seatNumber: { $in: seatNumbers }, bookingId: booking._id, status: 'BOOKED' },
    { $set: { status: 'AVAILABLE', bookingId: null, holdExpiresAt: null } },
    { session }
  );
  if (released.modifiedCount !== seatNumbers.length) {
    throw new BookingConflict('Cần đối chiếu lại ghế thuộc đơn trước khi tiếp tục.');
  }
}

function bookingWriteError(res, error) {
  if (error.code === 'PAYMENT_INTENT_CONFLICT') return res.status(409).json({ success: false, code: error.code, message: error.message });
  if (error instanceof VoucherError) return res.status(error.status).json({ success: false, code: error.code, message: error.message });
  if (error instanceof ConcessionUnavailable) {
    return res.status(409).json({ success: false, code: 'CONCESSION_UNAVAILABLE',
      message: 'Combo đã hết hàng hoặc ngừng bán. Vui lòng cập nhật lựa chọn.' });
  }
  if (error.code === 'SIMULATED_PAYMENT_DECLINED') {
    return res.status(402).json({ success: false, code: error.code, message: error.message });
  }
  if (error instanceof BookingConflict || error.code === 'SHOWTIME_CLOSED') {
    return res.status(409).json({ success: false, message: error.message });
  }
  console.error('Booking write failed:', error.name);
  return res.status(503).json({ success: false, message: 'Chưa thể cập nhật vé. Vui lòng kiểm tra Vé của tôi trước khi thử lại.' });
}

async function sendCheckoutBooking(res, newBooking) {
  // Truy vấn đầy đủ thông tin vé kèm phim và suất chiếu để trả về client
  const showtime = await Showtime.findById(newBooking.showtimeId)
    .populate('movieId')
    .populate('cinemaId')
    .lean();

  const formattedBooking = {
    ...newBooking.toObject({ transform: (_doc, ret) => { delete ret.requestSignature; return ret; } }),
    id: newBooking._id.toString(),
    showtime: showtime
      ? {
          ...showtime,
          id: showtime._id.toString(),
          movie: showtime.movieId
            ? { ...showtime.movieId, id: showtime.movieId._id.toString() }
            : null,
          cinema: showtime.cinemaId
            ? { ...showtime.cinemaId, id: showtime.cinemaId._id.toString() }
            : null,
        }
      : null,
  };

  return res.status(201).json({
    success: true,
    message: 'Đặt vé thành công!',
    booking: formattedBooking,
  });
}

export const checkoutBooking = async (req, res) => {
  try {
    const {
      showtimeId,
      seatNumbers,
      customerName,
      customerPhone,
      customerEmail,
      combos = [],
      popcornFlavor = 'cheese',
      voucherCode,
      paymentMethod = 'MOMO',
    } = req.body;

    if (
      !mongoose.isObjectIdOrHexString(showtimeId) ||
      !Array.isArray(seatNumbers) ||
      seatNumbers.length === 0 ||
      !seatNumbers.every(seat => typeof seat === 'string' && seat.trim()) ||
      typeof customerName !== 'string' || !customerName.trim() ||
      typeof customerPhone !== 'string' || !customerPhone.trim() ||
      (customerEmail != null && typeof customerEmail !== 'string') ||
      !['MOMO', 'VNPAY', 'CASH', 'ATM', 'VISA'].includes(paymentMethod) ||
      !['sweet', 'cheese', 'caramel', 'seaweed'].includes(popcornFlavor) ||
      !Array.isArray(combos) ||
      !combos.every(combo => mongoose.isObjectIdOrHexString(combo?.id) &&
        Number.isSafeInteger(combo.quantity) && combo.quantity > 0) ||
      new Set(combos.map(combo => String(combo.id).toLowerCase())).size !== combos.length
    ) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng cung cấp đầy đủ thông tin đặt vé và danh sách ghế.',
      });
    }

    // 1. Chuẩn hóa danh sách ghế: ["A1", "A2", ...]
    const normalizedSeats = [...new Set(seatNumbers.map((s) => normalizeSeatCode(s)))];

    const requestKey = req.get('Idempotency-Key');
    if (requestKey && !/^[a-f\d-]{36}$/i.test(requestKey)) {
      return res.status(400).json({ success: false, message: 'Mã yêu cầu đặt vé không hợp lệ.' });
    }
    const bookingCode = requestKey
      ? 'MTX-' + createHash('sha256').update(req.user.id + ':' + requestKey).digest('hex').slice(0, 32).toUpperCase()
      : 'MTX-' + randomBytes(16).toString('hex').toUpperCase();
    const requestSignature = createHash('sha256').update(JSON.stringify([
      showtimeId, [...normalizedSeats].sort(), combos, popcornFlavor, voucherCode ?? null, paymentMethod,
    ])).digest('hex');
    const sandbox = sandboxAvailable();
    if (requestKey && !sandbox && checkoutMode() === 'SIMULATED') {
      const existing = await Booking.findOne({ bookingCode, userId: req.user._id }).select('+requestSignature');
      if (existing) {
        if (existing.requestSignature !== requestSignature) throw new BookingConflict('Mã yêu cầu đã dùng cho lựa chọn khác.');
        return await sendCheckoutBooking(res, existing);
      }
    }
    if (requestKey && sandbox) {
      const payment = await replayPendingIntent({ userId: req.user._id, key: requestKey, signature: requestSignature, ip: req.ip });
      if (payment) return res.status(202).json({ success: true, payment });
    }

    // 2. Tìm suất chiếu trong Database
    const targetShowtime = await Showtime.findById(showtimeId);

    if (!targetShowtime) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy suất chiếu yêu cầu.',
      });
    }

    if (targetShowtime.isLocked) {
      return res.status(403).json({
        success: false,
        message: 'Suất chiếu này hiện đang tạm khóa hoặc điều chỉnh lịch chiếu bởi ban quản trị. Không thể thanh toán.',
      });
    }

    const policy = await getBookingPolicy();
    const now = new Date();
    const showtimeStart = new Date(targetShowtime.startTime);
    const saleMovie = await Movie.findById(targetShowtime.movieId).select('releaseMonths releaseDate releaseEndDate status').lean();
    if (saleMovie && !isMovieInReleaseWindow(saleMovie, businessDate(showtimeStart))) {
      return res.status(409).json({ success: false, message: 'Suất chiếu nằm ngoài đợt phát hành.' });
    }

    if (isBeforeSalesWindow(showtimeStart, now, policy)) {
      return res.status(400).json({
        success: false,
        message: 'Suất chiếu này chưa mở bán vé.',
      });
    }

    if (showtimeStart.getTime() <= now.getTime()) {
      return res.status(400).json({
        success: false,
        message: 'Suất chiếu này đã bắt đầu hoặc đã qua. Không thể đặt vé mới!',
      });
    }

    const activeRoom = targetShowtime.roomId
      ? await Room.findOne({ _id: targetShowtime.roomId, status: 'ACTIVE' })
          .select('name roomType formatFeature')
          .lean()
      : null;
    if (!activeRoom || !(await roomAllowsSale(targetShowtime))) {
      return res.status(409).json({ success: false, message: 'Suất chiếu chưa có phòng được xác nhận.' });
    }
    const stId = targetShowtime._id;
    if (!checkoutMode()) {
      return res.status(503).json({
        success: false,
        code: 'PAYMENT_PROVIDER_UNAVAILABLE',
        message: 'Thanh toán trực tuyến chưa khả dụng. Ghế chưa được đặt.',
      });
    }


    const [seatDocs, comboDocs, pricingConfig] = await Promise.all([
      ShowtimeSeat.find({ showtimeId: stId, seatNumber: { $in: normalizedSeats } }).lean(),
      Concession.find({ _id: { $in: combos.map(combo => combo.id) } }).lean(),
      ensurePricingConfig(),
    ]);
    if (seatDocs.length !== normalizedSeats.length) {
      return res.status(400).json({ success: false, message: 'Ghế không hợp lệ.' });
    }
    if (comboDocs.length !== combos.length) throw new ConcessionUnavailable();
    const quantities = new Map(combos.map(combo => [String(combo.id).toLowerCase(), combo.quantity]));
    const prices = calculatePricesFromConfig(
      { ...targetShowtime.toObject(), room: activeRoom, roomType: activeRoom.roomType },
      pricingConfig
    );
    const ticketPrices = { STANDARD: prices.priceStandard, VIP: prices.priceVip };
    const ticketLines = seatDocs.map(seat => ({ seatNumber: seat.seatNumber, price: ticketPrices[seat.type] }));
    const comboLines = comboDocs.map(combo => {
      const flavor = ['COMBO', 'POPCORN'].includes(combo.category) ? popcornFlavor : undefined;
      return {
        concessionId: combo._id, name: combo.name, flavor,
        price: combo.price + (flavor === 'caramel' ? 5000 : 0),
        quantity: quantities.get(String(combo._id)),
      };
    });
    const subtotal = ticketLines.reduce((sum, ticket) => sum + ticket.price, 0)
      + comboLines.reduce((sum, combo) => sum + combo.price * combo.quantity, 0);
    if (!Number.isSafeInteger(subtotal) || subtotal < 0) {
      return res.status(409).json({ success: false, message: 'Chưa xác định được giá của đơn.' });
    }
    const voucher = voucherCode ? await resolveVoucher(voucherCode, subtotal, now, { userId: req.user._id, checkLimits: sandbox }) : null;
    if (voucherCode && !voucher) {
      return res.status(400).json({ success: false, code: 'VOUCHER_INVALID', message: 'Mã voucher không hợp lệ hoặc đã hết hạn.' });
    }
    const discount = voucher?.discountAmount ?? 0;

    // 4. BƯỚC NGUYÊN TỬ (ATOMIC CONCURRENCY CHECK):
    // Sinh ID, mã vé và mã QR token duy nhất cho giao dịch này
    const tempBookingId = new mongoose.Types.ObjectId();
    const qrToken = 'SIM-' + randomBytes(24).toString('hex');

    const ticket = {
      showtimeId: stId,
      userId: req.user._id,
      roomId: targetShowtime.roomId,
      movieId: targetShowtime.movieId,
      customerName: customerName.trim(),
      customerPhone: customerPhone.toString().trim(),
      customerEmail: customerEmail ? customerEmail.trim().toLowerCase() : '',
      seats: normalizedSeats.join(', '),
      concessions: comboLines.map(combo => `${combo.quantity}x ${combo.name}`).join(', '),
      totalAmount: subtotal - discount,
      priceSnapshot: { tickets: ticketLines, combos: comboLines, voucherCode: voucher?.voucher.code, voucherId: voucher?.voucher._id, discount },
      status: 'PAID',
      paymentMethod,
      isCheckedIn: false,
    };
    if (sandbox) {
      if (comboDocs.some(combo => combo.isActive === false
        || (combo.stock != null && combo.stock < quantities.get(String(combo._id))))) throw new ConcessionUnavailable();
      if (paymentMethod !== 'VNPAY' || !requestKey || ticket.totalAmount <= 0) return res.sendStatus(400);
      if (targetShowtime.cancelledAt || seatDocs.some(seat => String(seat.roomId) !== String(targetShowtime.roomId) || (seat.status !== 'AVAILABLE' && !(seat.status === 'HOLDING' && seat.holdExpiresAt && seat.holdExpiresAt <= now)))) return res.sendStatus(409);
      const payment = await createIntent({
        userId: req.user._id, key: requestKey, signature: requestSignature,
        ticket: { ...ticket, showtimeStart, policySnapshot: bookingPolicySnapshot(policy, now) }, seatNumbers: normalizedSeats, ip: req.ip,
      });
      return res.status(202).json({ success: true, payment });
    }

    const newBooking = await mongoose.connection.transaction(async session => {
      if (requestKey) {
        const existing = await Booking.findOne({ bookingCode, userId: req.user._id }).select('+requestSignature').session(session);
        if (existing) {
          if (existing.requestSignature !== requestSignature) throw new BookingConflict('Mã yêu cầu đã dùng cho lựa chọn khác.');
          return existing;
        }
      }
      const currentPolicy = await getBookingPolicy(session);
      const capturedAt = new Date();
      if (isBeforeSalesWindow(showtimeStart, capturedAt, currentPolicy)) throw new BookingConflict('Suất chiếu này chưa mở bán vé.');
      await assertSellableShowtime(targetShowtime, session);
      const payment = simulatePayment(ticket.totalAmount);
      await redeemVoucher(ticket, session);
      const claimedCombos = await claimConcessions(comboLines, session);
      await claimSeats(stId, targetShowtime.roomId, normalizedSeats, tempBookingId, session);
      const priceSnapshot = { ...ticket.priceSnapshot, combos: claimedCombos };
      const [created] = await Booking.create([{ ...ticket, priceSnapshot, policySnapshot: bookingPolicySnapshot(currentPolicy, capturedAt), _id: tempBookingId, bookingCode, requestSignature, qrToken, ...payment }], { session });
      return created;
    });

    return await sendCheckoutBooking(res, newBooking);
  } catch (error) {
    return bookingWriteError(res, error);
  }
};

// Lấy danh sách vé & lịch sử đặt vé của người dùng hiện tại
export const getMyBookings = async (req, res) => {
  try {
    const policy = await getBookingPolicy();
    const bookings = await Booking.find({ userId: req.user._id })
      .sort({ createdAt: -1 })
      .populate({
        path: 'showtimeId',
        populate: [
          { path: 'movieId' },
          { path: 'cinemaId' },
          { path: 'roomId', select: 'name roomType' },
        ],
      })
      .select('-requestSignature')
      .lean();

    const formatted = bookings.map((b) => ({
      ...b,
      id: b._id.toString(),
      ticketChangePolicy: ticketChangePolicy(b, b.showtimeId?.startTime, policy),
      showtime: b.showtimeId
        ? {
            ...b.showtimeId,
            id: b.showtimeId._id.toString(),
            movie: b.showtimeId.movieId
              ? { ...b.showtimeId.movieId, id: b.showtimeId.movieId._id.toString() }
              : null,
            cinema: b.showtimeId.cinemaId
              ? { ...b.showtimeId.cinemaId, id: b.showtimeId.cinemaId._id.toString() }
              : null,
          }
        : null,
    }));

    res.json(formatted);
  } catch (error) {
    res.status(500).json({ message: 'Lỗi khi lấy danh sách vé của người dùng', error: error.message });
  }
};

// Tra cứu vé theo mã vé (dành cho xuất vé QR code hoặc tìm kiếm)
export const getBookingByCode = async (req, res) => {
  try {
    const { code } = req.params;

    const booking = await Booking.findOne({ bookingCode: code, userId: req.user._id }).select('-requestSignature').populate({
      path: 'showtimeId',
      populate: [
        { path: 'movieId' },
        { path: 'cinemaId' },
      ],
    });

    if (!booking) {
      return res.status(404).json({ message: 'Không tìm thấy vé với mã này' });
    }

    const showtime = booking.showtimeId;
    const formattedBooking = {
      ...booking.toObject(),
      ticketChangePolicy: ticketChangePolicy(booking, showtime?.startTime, await getBookingPolicy()),
      id: booking._id.toString(),
      showtime: showtime
        ? {
            ...showtime.toObject(),
            id: showtime._id.toString(),
            movie: showtime.movieId ? { ...showtime.movieId.toObject(), id: showtime.movieId._id.toString() } : null,
            cinema: showtime.cinemaId ? { ...showtime.cinemaId.toObject(), id: showtime.cinemaId._id.toString() } : null,
          }
        : null,
    };

    res.json(formattedBooking);
  } catch (error) {
    res.status(500).json({ message: 'Lỗi khi tra cứu mã vé', error: error.message });
  }
};

/**
 * Hủy vé tự nguyện theo chính sách của đơn
 */
export const cancelBooking = async (req, res) => {
  try {
    const { id } = req.params;
    let booking = null;

    if (mongoose.Types.ObjectId.isValid(id)) {
      booking = await Booking.findOne({ _id: id, userId: req.user._id }).populate('showtimeId');
    } else {
      booking = await Booking.findOne({ bookingCode: id, userId: req.user._id }).populate('showtimeId');
    }

    if (!booking) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy đơn đặt vé yêu cầu.' });
    }

    if (booking.status === 'CANCELLED') {
      return res.status(400).json({ success: false, message: 'Đơn đặt vé này đã được hủy trước đó.' });
    }

    if (booking.status !== 'PAID' || !(booking.paymentStatus === 'SIMULATED' || (booking.paymentMode === 'SANDBOX' && sandboxAvailable()))) {
      return res.status(400).json({ success: false, message: 'Chỉ có thể hủy đơn đặt vé hợp lệ đã thanh toán.' });
    }

    if (booking.isCheckedIn) {
      return res.status(400).json({ success: false, message: 'Vé đã được check-in tại quầy soát vé. Không thể hủy!' });
    }

    const showtime = booking.showtimeId;
    if (!showtime || !showtime.startTime) {
      return res.status(400).json({ success: false, message: 'Không xác định được thời gian suất chiếu của vé.' });
    }

    const { cancelCutoffHours } = ticketChangePolicy(booking, showtime.startTime);
    if (!canChangeTicket(showtime.startTime, new Date(), cancelCutoffHours)) {
      return res.status(400).json({
        success: false, message: 'Đơn này chỉ được hủy trước giờ chiếu ít nhất ' + cancelCutoffHours + ' giờ.',
      });
    }

    const refund = await mongoose.connection.transaction(async (session) => {
      const match = {
        _id: booking._id, status: 'PAID', paymentStatus: booking.paymentStatus,
        qrToken: booking.qrToken, isCheckedIn: { $ne: true },
      };
      const current = await Booking.findOne(match).session(session).lean();
      if (!current) throw new BookingConflict('Đơn vừa thay đổi. Vui lòng tải lại.');
      await assertChangeDeadline(current, cancelCutoffHours, session);
      const refund = current.paymentMode === 'SANDBOX'
        ? await cancelSandboxPayment(current, session)
        : getCancellationRefundUpdate(current);
      await Booking.updateOne(match, { $set: {
        status: 'CANCELLED', qrToken: null, ...refund, cancelledAt: new Date(),
        cancelledBy: req.user._id, cancelledByRole: 'CUSTOMER',
      } }, { session });
      await releaseSeats(current, session);
      await releaseConcessions(current.priceSnapshot?.combos ?? [], session);
      return {
        refundAmount: Object.hasOwn(refund, 'refundAmount') ? refund.refundAmount : current.refundAmount ?? null,
        refundStatus: refund.refundStatus ?? current.refundStatus,
      };
    });

    return res.json({
      success: true,
      message: refund.refundStatus === 'SIMULATED'
        ? 'Vé đã hủy. Khoản hoàn tiền ghi nhận chỉ là mô phỏng.'
        : 'Vé đã hủy. Trạng thái hoàn tiền được ghi nhận bên dưới.',
      ...refund,
      bookingCode: booking.bookingCode,
    });
  } catch (error) {
    return bookingWriteError(res, error);
  }
};

/**
 * Đổi vé tự nguyện theo chính sách của đơn
 */
export const exchangeBooking = async (req, res) => {
  try {
    const { id } = req.params;
    const { targetShowtimeId, newSeatNumbers, quote, confirmedAmount } = req.body;

    if (!mongoose.isObjectIdOrHexString(targetShowtimeId) || !Array.isArray(newSeatNumbers) || !newSeatNumbers.length || !newSeatNumbers.every(seat => typeof seat === 'string' && seat.trim())) {
      return res.status(400).json({ success: false, message: 'Vui lòng cung cấp suất chiếu mới và danh sách ghế muốn đổi.' });
    }

    let booking = null;
    if (mongoose.Types.ObjectId.isValid(id)) {
      booking = await Booking.findOne({ _id: id, userId: req.user._id }).populate('showtimeId');
    } else {
      booking = await Booking.findOne({ bookingCode: id, userId: req.user._id }).populate('showtimeId');
    }

    if (!booking) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy đơn đặt vé yêu cầu đổi.' });
    }

    if (booking.status !== 'PAID' || !(booking.paymentStatus === 'SIMULATED' || (booking.paymentMode === 'SANDBOX' && sandboxAvailable())) || !booking.showtimeId) {
      return res.status(400).json({ success: false, message: 'Chỉ có thể đổi vé cho đơn đặt vé hợp lệ đang hoạt động.' });
    }

    if (booking.isCheckedIn) {
      return res.status(400).json({ success: false, message: 'Vé đã được check-in tại quầy soát vé. Không thể đổi!' });
    }

    const policy = await getBookingPolicy();
    const now = new Date();
    const { exchangeCutoffHours } = ticketChangePolicy(booking, booking.showtimeId.startTime);
    if (!canChangeTicket(booking.showtimeId.startTime, now, exchangeCutoffHours)) {
      return res.status(400).json({
        success: false, message: 'Đơn này chỉ được đổi trước giờ chiếu ít nhất ' + exchangeCutoffHours + ' giờ.',
      });
    }

    const targetShowtime = await Showtime.findById(targetShowtimeId).populate('movieId').populate('cinemaId');
    if (!targetShowtime) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy suất chiếu mới yêu cầu.' });
    }

    const activeTargetRoom = targetShowtime.roomId
      ? await Room.findOne({ _id: targetShowtime.roomId, status: 'ACTIVE' })
          .select('name roomType formatFeature')
          .lean()
      : null;
    if (targetShowtime.isLocked || !activeTargetRoom || !(await roomAllowsSale(targetShowtime))) {
      return res.status(409).json({ success: false, message: 'Suất mới chưa đủ điều kiện mở bán.' });
    }

    const newStart = new Date(targetShowtime.startTime);
    const saleMovie = targetShowtime.movieId;
    if (saleMovie && !isMovieInReleaseWindow(saleMovie, businessDate(newStart))) {
      return res.status(409).json({ success: false, message: 'Suất chiếu mới nằm ngoài đợt phát hành.' });
    }
    if (newStart.getTime() <= now.getTime()) {
      return res.status(400).json({ success: false, message: 'Suất chiếu mới đã bắt đầu hoặc đã qua.' });
    }
    if (isBeforeSalesWindow(newStart, now, policy)) {
      return res.status(400).json({ success: false, message: 'Suất chiếu này chưa mở bán vé.' });
    }

    // Chuẩn hóa danh sách ghế mới
    const normalizedNewSeats = [...new Set(newSeatNumbers.map((s) => normalizeSeatCode(s)))];

    const prices = calculatePricesFromConfig(
      { ...targetShowtime.toObject(), room: activeTargetRoom, roomType: activeTargetRoom.roomType },
      await ensurePricingConfig()
    );
    const ticketPrices = { STANDARD: prices.priceStandard, VIP: prices.priceVip };
    const newSeats = await ShowtimeSeat.find({
      showtimeId: targetShowtime._id, seatNumber: { $in: normalizedNewSeats },
    }).lean();
    const tickets = newSeats.map(seat => ({ seatNumber: seat.seatNumber, price: ticketPrices[seat.type] }));
    const priceSnapshot = booking.priceSnapshot.toObject();
    const oldTickets = priceSnapshot.tickets.reduce((sum, ticket) => sum + ticket.price, 0);
    const newTickets = tickets.reduce((sum, ticket) => sum + ticket.price, 0);
    if (newSeats.length !== normalizedNewSeats.length || !Number.isSafeInteger(newTickets)) {
      return res.status(400).json({ success: false, message: 'Ghế mới hoặc giá vé không hợp lệ.' });
    }
    const newTotal = Math.max(0, booking.totalAmount + newTickets - oldTickets);
    const priceDiff = newTotal - booking.totalAmount;
    const sandboxTicket = booking.paymentMode === 'SANDBOX';
    if (sandboxTicket && priceDiff > 0) return res.status(409).json({ message: 'Vé Sandbox chưa hỗ trợ đổi sang suất cần thanh toán thêm.' });
    if (!sandboxTicket && checkoutMode() !== 'SIMULATED') return res.sendStatus(503);
    if (quote === true) return res.json({ success: true, priceDiff });
    if ((priceDiff > 0 || confirmedAmount !== undefined) && confirmedAmount !== priceDiff) {
      return res.status(409).json({ message: 'Vui lòng xác nhận khoản chênh lệch mới.', priceDiff });
    }
    const newQrToken = (sandboxTicket ? 'SBX-' : 'SIM-') + randomBytes(24).toString('hex');

    const exchanged = await mongoose.connection.transaction(async session => {
      await assertChangeDeadline(booking, exchangeCutoffHours, session);
      if (isBeforeSalesWindow(newStart, new Date(), await getBookingPolicy(session))) {
        throw new BookingConflict('Suất chiếu này chưa mở bán vé.');
      }
      const updated = await Booking.findOneAndUpdate(
        { _id: booking._id, status: 'PAID', qrToken: booking.qrToken, isCheckedIn: { $ne: true } },
        {
          $set: {
            showtimeId: targetShowtime._id, roomId: targetShowtime.roomId, movieId: targetShowtime.movieId,
            seats: normalizedNewSeats.join(', '), totalAmount: newTotal, qrToken: newQrToken,
            priceSnapshot: { ...priceSnapshot, tickets },
            ...(sandboxTicket && priceDiff < 0 ? { refundStatus: 'PENDING', refundAmount: -priceDiff } : {}),
          },
          $push: { exchangeHistory: {
            fromShowtimeId: booking.showtimeId._id, fromShowtimeDate: booking.showtimeId.startTime,
            fromRoomName: booking.showtimeId.roomName, oldSeats: booking.seats,
            exchangedAt: new Date(), priceDiff, paymentStatus: sandboxTicket ? 'SANDBOX' : 'SIMULATED',
            ...(!sandboxTicket && priceDiff > 0 ? { paymentAmount: priceDiff } : {}),
            ...(!sandboxTicket && priceDiff < 0 ? { refundAmount: -priceDiff, refundStatus: 'SIMULATED' } : {}),
          } },
        },
        { new: true, session }
      );
      if (!updated) throw new BookingConflict('Đơn vừa thay đổi. Vui lòng tải lại.');
      if (!sandboxTicket && priceDiff > 0) simulatePayment(priceDiff);
      await assertSellableShowtime(targetShowtime, session);
      await claimSeats(targetShowtime._id, targetShowtime.roomId, normalizedNewSeats, booking._id, session);
      await releaseSeats(booking, session);
      if (sandboxTicket && priceDiff < 0) {
        const intent = await PaymentIntent.findById(booking.paymentIntentId).session(session);
        if (!intent) throw new BookingConflict('Không tìm thấy thanh toán Sandbox.');
        await queueRefund(intent, -priceDiff, 'exchange:' + booking.qrToken, session);
      }
      return updated;
    });

    return res.json({
      success: true,
      message: 'Đổi vé thành công! Mã QR mới đã được phát hành.',
      booking: {
        ...exchanged.toObject({ transform: (_doc, ret) => { delete ret.requestSignature; return ret; } }),
        id: booking._id.toString(),
        qrToken: newQrToken,
        showtime: targetShowtime,
      },
      priceDiff,
    });
  } catch (error) {
    return bookingWriteError(res, error);
  }
};

/**
 * Quét QR Check-in vé điện tử tại rạp (Phần 13)
 */
export const checkInBooking = async (req, res) => {
  try {
    const { qrToken } = req.body;

    if (typeof qrToken !== 'string' || !qrToken.trim()) {
      return res.status(400).json({ success: false, message: 'Vui lòng cung cấp mã QR vé điện tử.' });
    }

    if (qrToken.trim().startsWith('SBX-') && !sandboxAvailable()) return res.sendStatus(403);
    if (qrToken.trim().startsWith('SIM-') && checkoutMode() !== 'SIMULATED') return res.sendStatus(403);
    const query = { qrToken: qrToken.trim() };
    const booking = await Booking.findOne(query)
      .populate({
        path: 'showtimeId',
        populate: [{ path: 'movieId' }, { path: 'cinemaId' }, { path: 'roomId' }],
      });

    if (!booking) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy vé hợp lệ hoặc mã QR không tồn tại trong hệ thống.' });
    }

    if (booking.status === 'CANCELLED') {
      return res.status(400).json({ success: false, message: 'Vé này ĐÃ BỊ HỦY trước đó. Không thể check-in vào rạp!' });
    }

    if (booking.paymentMode === 'SANDBOX' && !sandboxAvailable()) return res.sendStatus(403);
    if (booking.status !== 'PAID' || (!['SIMULATED', 'VERIFIED'].includes(booking.paymentStatus) && !(booking.paymentStatus === 'SANDBOX' && sandboxAvailable()))) {
      return res.status(400).json({ success: false, message: 'Vé chưa đủ điều kiện soát.' });
    }

    if (booking.isCheckedIn) {
      return res.status(400).json({
        success: false,
        alreadyCheckedIn: true,
        message: `Vé này ĐÃ CHECK-IN vào lúc ${new Date(booking.checkedInAt).toLocaleString('vi-VN')}! Mỗi vé chỉ được check-in 1 lần duy nhất.`,
        checkedInAt: booking.checkedInAt,
      });
    }

    // Đánh dấu check-in hợp lệ
    const checkedInAt = new Date();
    const updated = await Booking.updateOne(
      { ...query, _id: booking._id, status: 'PAID', paymentStatus: booking.paymentStatus, isCheckedIn: { $ne: true } },
      { $set: { isCheckedIn: true, checkedInAt } }
    );
    if (updated.modifiedCount !== 1) {
      return res.status(409).json({ success: false, message: 'V? ?? ???c so?t ho?c v?a thay ??i.' });
    }

    return res.json({
      success: true,
      message: 'Check-in vé thành công! Chúc quý khách xem phim vui vẻ tại D\'AVENOR CINEMA.',
      checkedInAt,
      booking: {
        id: booking._id.toString(),
        bookingCode: booking.bookingCode,
        customerName: booking.customerName,
        seats: booking.seats,
        showtime: booking.showtimeId,
      },
    });
  } catch (error) {
    console.error('Lỗi check-in:', error);
    res.status(500).json({ success: false, message: 'Lỗi khi soát vé: ' + error.message });
  }
};
