import { getCancellationRefundUpdate } from '../services/bookingRefundService.js';
import { cancelSandboxPayment } from '../services/payment/sandboxBooking.js';
import mongoose from 'mongoose';
import Showtime from '../models/Showtime.js';
import ShowtimeSeat from '../models/ShowtimeSeat.js';
import Booking from '../models/Booking.js';
import PaymentIntent from '../models/PaymentIntent.js';
import Room from '../models/Room.js';
import Movie from '../models/Movie.js';
import AuditLog from '../models/AuditLog.js';
import { businessDate } from '../services/bookingPolicy.js';
import { computeShowtimeLifecycle } from '../services/showtimeLifecycleService.js';

// Cache in-memory cho Preview token (15 phút TTL)
const _bulkPreviewCache = new Map();

// Helper khóa phòng ghi nhận revision
async function lockRoomForDelete(roomId, session) {
  if (!roomId || !mongoose.Types.ObjectId.isValid(roomId)) return null;
  const room = await Room.findOneAndUpdate(
    { _id: roomId, status: 'ACTIVE' },
    { $inc: { scheduleRevision: 1 } },
    { new: true, session }
  );
  return room;
}

/**
 * 1. PREVIEW XÓA HÀNG LOẠT (READ-ONLY)
 * POST /api/admin/showtimes/bulk-delete/preview
 */
export const previewBulkDeleteShowtimes = async (req, res) => {
  try {
    const { showtimeIds, queryCondition } = req.body;

    let targetIds = [];
    if (Array.isArray(showtimeIds) && showtimeIds.length > 0) {
      targetIds = [...new Set(showtimeIds.filter(id => mongoose.Types.ObjectId.isValid(id)))];
    } else if (queryCondition && typeof queryCondition === 'object') {
      const match = {};
      if (queryCondition.startDate && queryCondition.endDate) {
        match.startTime = {
          $gte: new Date(`${queryCondition.startDate}T00:00:00+07:00`),
          $lte: new Date(`${queryCondition.endDate}T23:59:59.999+07:00`),
        };
      }
      if (queryCondition.movieId && mongoose.Types.ObjectId.isValid(queryCondition.movieId)) {
        match.movieId = new mongoose.Types.ObjectId(queryCondition.movieId);
      }
      if (queryCondition.roomId && mongoose.Types.ObjectId.isValid(queryCondition.roomId)) {
        match.roomId = new mongoose.Types.ObjectId(queryCondition.roomId);
      }
      if (queryCondition.batchId) {
        match.batchId = queryCondition.batchId;
      }
      const matched = await Showtime.find(match).select('_id').limit(500).lean();
      targetIds = matched.map(s => s._id.toString());
    }

    if (targetIds.length === 0) {
      return res.status(400).json({ message: 'Danh sách suất chiếu cần kiểm tra trống hoặc không hợp lệ.' });
    }

    if (targetIds.length > 300) {
      return res.status(400).json({ message: 'Tối đa kiểm tra 300 suất chiếu mỗi lần thao tác.' });
    }

    const objectIds = targetIds.map(id => new mongoose.Types.ObjectId(id));

    // Truy vấn song song dữ liệu suất chiếu, bookings và ghế liên quan
    const [showtimes, bookings, activeSeats, paymentShowtimeIds] = await Promise.all([
      Showtime.find({ _id: { $in: objectIds } })
        .populate('movieId', 'title duration poster posterUrl')
        .populate('roomId', 'name roomType formatFeature totalSeats')
        .lean(),
      Booking.find({ showtimeId: { $in: objectIds } })
        .select('showtimeId bookingCode status paymentStatus isCheckedIn createdAt')
        .lean(),
      ShowtimeSeat.find({
        showtimeId: { $in: objectIds },
        status: { $in: ['BOOKED', 'HOLDING'] },
      }).select('showtimeId status holdExpiresAt').lean(),
      PaymentIntent.distinct('ticket.showtimeId', {
        'ticket.showtimeId': { $in: [...objectIds, ...targetIds] }, status: { $in: ['PENDING', 'PAID', 'ISSUED', 'REFUND_REQUIRED'] },
      }),
    ]);

    const bookingsBySt = new Map();
    for (const b of bookings) {
      const stId = b.showtimeId.toString();
      if (!bookingsBySt.has(stId)) bookingsBySt.set(stId, []);
      bookingsBySt.get(stId).push(b);
    }

    const activeSeatsBySt = new Map();
    for (const s of activeSeats) {
      const stId = s.showtimeId.toString();
      if (!activeSeatsBySt.has(stId)) activeSeatsBySt.set(stId, []);
      activeSeatsBySt.get(stId).push(s);
    }

    const paymentShowtimes = new Set(paymentShowtimeIds.map(String));
    const eligibleSlots = [];
    const blockedSlots = [];
    const now = new Date();

    for (const st of showtimes) {
      const stId = st._id.toString();
      const stStart = new Date(st.startTime);
      const movieTitle = st.movieId?.title || 'Phim đã chọn';
      const roomName = st.roomId?.name || st.roomName || 'Phòng chiếu';
      const roomType = st.roomId?.roomType || 'Tiêu chuẩn';
      const bks = bookingsBySt.get(stId) || [];
      const seats = activeSeatsBySt.get(stId) || [];
      const lifecycle = computeShowtimeLifecycle(st, now);

      // Kiểm tra các điều kiện an toàn nghiêm ngặt
      let blockReason = null;

      if (st.cancelledAt) {
        blockReason = 'Suất chiếu đã bị hủy trước đó.';
      } else if (bks.some(b => b.isCheckedIn)) {
        blockReason = 'Đã có vé check-in vào phòng chiếu.';
      } else if (bks.some(b => ['PAID', 'PENDING', 'EXCHANGED'].includes(b.status))) {
        const paidCount = bks.filter(b => b.status === 'PAID').length;
        blockReason = `Đã có ${bks.length} đơn đặt vé (${paidCount} đơn đã thanh toán).`;
      } else if (bks.some(b => b.status === 'CANCELLED')) {
        blockReason = `Có ${bks.length} đơn đặt vé đã hủy, cần bảo tồn dữ liệu kế toán và đối soát.`;
      } else if (bks.length || paymentShowtimes.has(stId)) {
        blockReason = 'Suất chiếu có đơn đặt vé hoặc giao dịch thanh toán cần bảo tồn.';
      } else if (seats.some(s => s.status === 'BOOKED')) {
        blockReason = 'Dữ liệu ghế ghi nhận trạng thái đã đặt.';
      } else if (seats.some(s => s.status === 'HOLDING' && (!s.holdExpiresAt || new Date(s.holdExpiresAt) > now))) {
        blockReason = 'Có ghế đang được khách hàng giữ chỗ trong phiên đặt vé.';
      } else if (lifecycle.lifecycleStatus === 'NOW_SHOWING') {
        blockReason = 'Suất chiếu đang diễn ra trong phòng chiếu.';
      } else if (lifecycle.lifecycleStatus === 'CLEANING') {
        blockReason = 'Phòng chiếu đang trong thời gian vệ sinh sau suất chiếu.';
      }

      const slotItem = {
        id: stId,
        showtimeId: stId,
        movieId: st.movieId?._id || st.movieId,
        movieTitle,
        poster: st.movieId?.poster || st.movieId?.posterUrl || '',
        roomId: st.roomId?._id || st.roomId,
        roomName,
        roomType,
        formatFeature: st.formatFeature || '',
        startTime: st.startTime,
        endTime: lifecycle.endTime,
        cleaningEndTime: lifecycle.cleaningEndTime,
        lifecycleStatus: lifecycle.lifecycleStatus,
        price: st.price,
        totalSeats: st.roomId?.totalSeats || 88,
        batchId: st.batchId || null,
        creationSource: st.creationSource || 'MANUAL',
      };

      if (blockReason) {
        blockedSlots.push({
          ...slotItem,
          reason: blockReason,
          bookingCount: bks.length,
          status: 'BLOCKED',
        });
      } else {
        eligibleSlots.push({
          ...slotItem,
          status: 'ELIGIBLE',
        });
      }
    }

    const previewId = 'PREV-' + Date.now().toString(36).toUpperCase() + '-' + Math.random().toString(36).slice(2, 8).toUpperCase();
    const expiresAt = Date.now() + 15 * 60 * 1000; // 15 phút hiệu lực

    _bulkPreviewCache.set(previewId, {
      adminId: (req.admin?._id || req.user?._id)?.toString() || 'ADMIN',
      eligibleIds: eligibleSlots.map(s => s.id),
      blockedIds: blockedSlots.map(s => s.id),
      createdAt: Date.now(),
      expiresAt,
    });

    const totalSeatsToRelease = eligibleSlots.reduce((sum, s) => sum + (s.totalSeats || 88), 0);

    return res.json({
      success: true,
      previewId,
      createdAt: new Date(),
      expiresAt: new Date(expiresAt),
      totalSelected: targetIds.length,
      eligibleCount: eligibleSlots.length,
      blockedCount: blockedSlots.length,
      totalSeatsToRelease,
      eligibleSlots,
      blockedSlots,
      summary: {
        total: targetIds.length,
        eligible: eligibleSlots.length,
        blocked: blockedSlots.length,
        totalSeats: totalSeatsToRelease,
      },
    });
  } catch (error) {
    console.error('Lỗi khi preview xóa hàng loạt:', error);
    return res.status(500).json({ message: 'Lỗi máy chủ khi kiểm tra danh sách xóa: ' + error.message });
  }
};

const deleteActionTypes = ['BULK_DELETE', 'UNDO_BATCH'];
const deletionStatusFilter = (req, requestId) => ({
  requestId, actionType: { $in: deleteActionTypes },
  adminId: req.admin?._id || req.user?._id || null,
});

const deletionResponse = (log, replay = false) => ({
  success: true, isIdempotentReplay: replay, auditLogId: log._id,
  ...log.details,
  message: `Đã xóa ${log.details.deletedCount}/${log.details.requestedCount} suất chiếu an toàn.`,
});

export const getBulkDeleteShowtimesStatus = async (req, res, next) => {
  try {
    const log = await AuditLog.findOne(deletionStatusFilter(req, req.params.requestId)).lean();
    res.set('Cache-Control', 'no-store');
    return log ? res.json(deletionResponse(log, true)) :
      res.status(404).json({ message: 'Chưa ghi nhận kết quả đã hoàn tất cho yêu cầu này.' });
  } catch (error) { return next(error); }
};

export const commitBulkDeleteShowtimes = async (req, res) => {
  const { previewId, confirmedIds, requestId: rawRequestId, reason, batchId } = req.body;
  const requestId = typeof rawRequestId === 'string' ? rawRequestId.trim() : '';
  if (!requestId || requestId.length > 128) return res.status(400).json({ message: 'Mã yêu cầu không hợp lệ.' });
  const auditFilter = deletionStatusFilter(req, requestId);
  try {
    const existingLog = await AuditLog.findOne(auditFilter).lean();
    if (existingLog) return res.json(deletionResponse(existingLog, true));
    if (!Array.isArray(confirmedIds) || !confirmedIds.length || confirmedIds.length > 300)
      return res.status(400).json({ message: 'Danh sách xác nhận phải có từ 1 đến 300 suất.' });
    const preview = _bulkPreviewCache.get(previewId);
    const actor = String(req.admin?._id || req.user?._id || 'ADMIN');
    if (!preview || preview.adminId !== actor || Date.now() > preview.expiresAt)
      return res.status(410).json({ message: 'Phiên xem trước đã hết hạn hoặc không tồn tại. Vui lòng kiểm tra lại.' });
    const approved = new Set(preview.eligibleIds);
    const ids = [...new Set(confirmedIds)];
    if (ids.some(id => !approved.has(id))) {
      return res.status(400).json({ message: 'Phát hiện suất chiếu chưa qua kiểm tra an toàn trong Preview. Không được phép xóa.' });
    }
    const objectIds = ids.map(id => new mongoose.Types.ObjectId(id));
    const outcome = await mongoose.connection.transaction(async session => {
      const replay = await AuditLog.findOne(auditFilter).session(session).lean();
      if (replay) return deletionResponse(replay, true);
      const now = new Date();
      const slots = await Showtime.find({ _id: { $in: objectIds } }).populate('movieId', 'title duration').session(session).lean();
      const orders = await Booking.distinct('showtimeId', { showtimeId: { $in: objectIds } }).session(session);
      const busySeats = await ShowtimeSeat.distinct('showtimeId', { showtimeId: { $in: objectIds }, $or: [
        { status: 'BOOKED' }, { status: 'HOLDING', $or: [{ holdExpiresAt: null }, { holdExpiresAt: { $gt: now } }] },
      ] }).session(session);
      const intents = await PaymentIntent.distinct('ticket.showtimeId', {
        'ticket.showtimeId': { $in: [...objectIds, ...ids] }, status: { $in: ['PENDING', 'PAID', 'ISSUED', 'REFUND_REQUIRED'] },
      }).session(session);
      const protectedOrders = new Set([...orders, ...intents].map(String));
      const protectedSeats = new Set(busySeats.map(String));
      const byId = new Map(slots.map(slot => [String(slot._id), slot]));
      const deletedIds = [], skippedItems = [];
      for (const id of ids) {
        const slot = byId.get(id);
        const phase = slot && computeShowtimeLifecycle(slot, now).lifecycleStatus;
        const reason = !slot ? 'Suất chiếu không còn tồn tại hoặc đã được xóa.' :
          phase === 'CANCELLED' || slot.cancelledAt ? 'Suất chiếu đã bị hủy trước đó.' :
          phase === 'NOW_SHOWING' ? 'Suất chiếu đang diễn ra trong phòng chiếu.' :
          phase === 'CLEANING' ? 'Phòng chiếu đang trong thời gian vệ sinh sau suất chiếu.' :
          protectedOrders.has(id) ? 'Suất chiếu đã có đơn đặt vé hoặc giao dịch thanh toán.' :
          protectedSeats.has(id) ? 'Ghế đã đặt hoặc đang giữ chỗ.' : null;
        if (reason) skippedItems.push({ id, reason });
        else deletedIds.push(id);
      }
      const deletedSlots = deletedIds.map(id => byId.get(id));
      const deleteFilter = { $in: deletedSlots.map(slot => slot._id) };
      const seatCounts = new Map();
      if (deletedSlots.length) {
        const rooms = [...new Set(deletedSlots.map(slot => String(slot.roomId || '')).filter(Boolean))];
        await Room.updateMany({ _id: { $in: rooms }, status: 'ACTIVE' }, { $inc: { scheduleRevision: 1 } }, { session });
        // Checkout and settlement write the same Showtime and seat records. A competing
        // purchase causes a transaction conflict, so the driver repeats all safety reads.
        const counts = await ShowtimeSeat.aggregate([
          { $match: { showtimeId: deleteFilter } }, { $group: { _id: '$showtimeId', seats: { $sum: 1 } } },
        ]).session(session);
        for (const count of counts) seatCounts.set(String(count._id), count.seats);
        const removed = await Showtime.deleteMany({ _id: deleteFilter }, { session });
        if (removed.deletedCount !== deletedIds.length) throw new Error('Showtime set changed during deletion.');
        await ShowtimeSeat.deleteMany({ showtimeId: deleteFilter }, { session });
      }
      const resultSummary = { requestedCount: ids.length, deletedCount: deletedIds.length, skippedCount: skippedItems.length, failedCount: 0 };
      const [log] = await AuditLog.create([{
        ...auditFilter, actionType: batchId ? 'UNDO_BATCH' : 'BULK_DELETE',
        adminEmail: req.admin?.email || req.user?.email || '', batchId: batchId || null,
        showtimeIds: objectIds, reason: reason || 'Xóa hàng loạt lịch thiết lập sai', resultSummary,
        deletedShowtimesInfo: deletedSlots.map(slot => ({
          showtimeId: String(slot._id), movieTitle: slot.movieId?.title || slot.roomName || 'Phim',
          roomName: slot.roomName, startTime: slot.startTime, totalSeats: seatCounts.get(String(slot._id)) ?? 0,
        })),
        details: { ...resultSummary, deletedIds, skippedItems, failedItems: [], requestId },
      }], { session });
      return deletionResponse(log);
    });
    _bulkPreviewCache.delete(previewId);
    return res.json(outcome);
  } catch (error) {
    // The unique audit request ID links repeat requests to the original atomic result.
    if (error.code === 11000) {
      const log = await AuditLog.findOne(auditFilter).lean();
      if (log) return res.json(deletionResponse(log, true));
      return res.status(409).json({ message: 'Mã yêu cầu đã được sử dụng.' });
    }
    console.error('Lỗi khi commit xóa hàng loạt:', error);
    return res.status(500).json({ message: 'Chưa xác nhận được kết quả. Kiểm tra theo mã yêu cầu trước khi thử lại.' });
  }
};


/**
 * 3. TRUY VẤN SUẤT CHIẾU THEO ĐIỀU KIỆN NÂNG CAO (CHO MODAL CHỌN NHANH)
 * POST /api/admin/showtimes/query-condition
 */
export const queryShowtimesByCondition = async (req, res) => {
  try {
    const {
      startDate,
      endDate,
      movieIds,
      roomIds,
      roomType,
      timeFrom,
      timeTo,
      batchId,
      status,
    } = req.body;

    const filter = {
      cancelledAt: null,
    };

    if (startDate && endDate) {
      filter.startTime = {
        $gte: new Date(`${startDate}T00:00:00+07:00`),
        $lte: new Date(`${endDate}T23:59:59.999+07:00`),
      };
    }

    if (Array.isArray(movieIds) && movieIds.length > 0) {
      filter.movieId = { $in: movieIds.filter(id => mongoose.Types.ObjectId.isValid(id)) };
    }

    if (Array.isArray(roomIds) && roomIds.length > 0) {
      filter.roomId = { $in: roomIds.filter(id => mongoose.Types.ObjectId.isValid(id)) };
    }

    if (batchId && typeof batchId === 'string' && batchId.trim()) {
      filter.batchId = batchId.trim();
    }

    if (status === 'LOCKED') {
      filter.isLocked = true;
    } else if (status === 'UNLOCKED') {
      filter.isLocked = { $ne: true };
    }

    const showtimes = await Showtime.find(filter)
      .populate('movieId', 'title duration poster posterUrl')
      .populate('roomId', 'name roomType formatFeature totalSeats')
      .sort({ startTime: 1 })
      .lean();

    // Lọc phụ theo roomType và giờ chiếu (timeFrom, timeTo) nếu có
    const filtered = showtimes.filter((st) => {
      if (roomType && roomType !== 'ALL') {
        const rType = st.roomId?.roomType || '';
        if (!rType.includes(roomType)) return false;
      }

      if (timeFrom || timeTo) {
        const stDate = new Date(st.startTime);
        const timeStr = stDate.toLocaleTimeString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit' });
        if (timeFrom && timeStr < timeFrom) return false;
        if (timeTo && timeStr > timeTo) return false;
      }

      return true;
    });

    const showtimeIds = filtered.map(s => s._id.toString());

    return res.json({
      success: true,
      count: filtered.length,
      showtimeIds,
      showtimes: filtered.map(s => ({
        id: s._id.toString(),
        movieTitle: s.movieId?.title || 'Phim',
        roomName: s.roomId?.name || s.roomName,
        roomType: s.roomId?.roomType || 'Tiêu chuẩn',
        startTime: s.startTime,
        endTime: s.endTime,
        batchId: s.batchId || null,
        isLocked: s.isLocked,
      })),
    });
  } catch (error) {
    console.error('Lỗi khi truy vấn suất chiếu theo điều kiện:', error);
    return res.status(500).json({ message: 'Lỗi truy vấn điều kiện: ' + error.message });
  }
};

/**
 * 4. XÓA ĐƠN LẺ AN TOÀN CÓ TRANSACTION (SỬA LỖI ĐƠN LẺ)
 * DELETE /api/admin/showtimes/:id
 */
export const deleteShowtimeSafe = async (req, res) => {
  const { id } = req.params;
  const { action, reason } = req.body || {};

  if (!mongoose.isObjectIdOrHexString(id)) return res.sendStatus(400);

  try {
    const outcome = await mongoose.connection.transaction(async (session) => {
      const slot = await Showtime.findById(id).populate('movieId', 'title').session(session);
      if (!slot) return { status: 404, message: 'Không tìm thấy suất chiếu cần xóa.' };
      if (slot.cancelledAt || slot.lifecycleStatus === 'CANCELLED') {
        return {
          success: true, alreadyCancelled: true, deletedCompletely: false, affectedOrdersCount: 0,
          message: 'Suất chiếu này đã được hủy trước đó.',
        };
      }

      const orders = await Booking.find({
        showtimeId: slot._id,
        status: { $in: ['PAID', 'EXCHANGED', 'PENDING'] },
      }).session(session).lean();
      const actor = {
        adminId: req.admin?._id || null,
        adminEmail: req.admin?.email || '',
        showtimeIds: [slot._id],
      };

      if (!orders.length) {
        const holdingCount = await ShowtimeSeat.countDocuments({
          showtimeId: slot._id,
          status: 'HOLDING',
          holdExpiresAt: { $gt: new Date() },
        }).session(session);
        if (holdingCount > 0) {
          return {
            status: 409, hasActiveHolds: true, holdingCount,
            message: 'Không thể xóa hoàn toàn: Suất chiếu đang có ghế được khách giữ tạm thời.',
          };
        }

        if (slot.roomId) await lockRoomForDelete(slot.roomId, session);
        await Showtime.deleteOne({ _id: slot._id }, { session });
        await ShowtimeSeat.deleteMany({ showtimeId: slot._id }, { session });
        await AuditLog.create([{
          ...actor,
          actionType: 'SINGLE_DELETE',
          deletedShowtimesInfo: [{
            showtimeId: String(slot._id),
            movieTitle: slot.movieId?.title || slot.roomName,
            roomName: slot.roomName,
            startTime: slot.startTime,
          }],
          reason: reason || 'Xóa suất chiếu chưa có giao dịch',
          resultSummary: { requestedCount: 1, deletedCount: 1, skippedCount: 0, failedCount: 0 },
        }], { session });
        return { success: true, deletedCompletely: true, message: 'Đã xóa suất chiếu và giải phóng ghế.' };
      }

      if (action !== 'CANCEL_WITH_REFUND') {
        return {
          status: 409, hasBookings: true, ordersCount: orders.length,
          message: 'Suất chiếu đã có đơn đặt vé. Vui lòng sử dụng chức năng Hủy suất chiếu.',
        };
      }
      if (orders.some((order) => order.isCheckedIn)) {
        return { status: 409, message: 'Không thể hủy suất chiếu: Đã có vé được check-in.' };
      }

      const cancelledAt = new Date();
      const cancelReason = reason || 'Hủy bởi Admin quản lý rạp';
      await Showtime.updateOne({ _id: slot._id }, {
        $set: {
          isLocked: true,
          cancelledAt,
          lifecycleStatus: 'CANCELLED',
          cancelReason,
        },
      }, { session });

      for (const order of orders) {
        const newRefund = order.paymentMode === 'SANDBOX'
          ? await cancelSandboxPayment(order, session)
          : getCancellationRefundUpdate(order);
        await Booking.updateOne({ _id: order._id }, {
          $set: { status: 'CANCELLED', qrToken: null, ...newRefund, cancelledAt,
            cancelledBy: actor.adminId, cancelledByRole: 'ADMIN', cancelReason },
        }, { session });
      }

      await ShowtimeSeat.updateMany({ showtimeId: slot._id }, {
        $set: {
          status: 'AVAILABLE',
          bookingId: null,
          holdId: null,
          holdOwnerId: null,
          holdCreatedAt: null,
          holdExpiresAt: null,
        },
      }, { session });

      await AuditLog.create([{
        ...actor,
        actionType: 'CANCEL_SHOWTIME',
        reason: reason || 'Hủy suất chiếu đã bán vé',
        resultSummary: { requestedCount: 1, deletedCount: 0, skippedCount: 0, failedCount: 0 },
        details: { affectedOrdersCount: orders.length },
      }], { session });

      return {
        success: true,
        deletedCompletely: false,
        affectedOrdersCount: orders.length,
        affectedOrders: orders.map((order) => order.bookingCode),
        message: 'Đã hủy suất chiếu và ghi nhận trạng thái hoàn tiền của các đơn bị ảnh hưởng.',
      };
    });

    const { status = 200, ...payload } = outcome;
    return res.status(status).json(payload);
  } catch (error) {
    console.error('Lỗi khi xóa suất chiếu:', error);
    return res.status(500).json({ message: 'Lỗi máy chủ khi xóa suất chiếu: ' + error.message });
  }
};
