import '../models/Cinema.js';
import { summarizeMovieReviews, summarizeReviews, verifyMovieReviewAttendance } from './reviewSummary.js';
import { businessDate, getMovieReleaseStatus, nextBusinessMonth, DEFAULT_BOOKING_POLICY, getBookingPolicy, isBeforeSalesWindow } from './bookingPolicy.js';
import { computeShowtimeLifecycle } from './showtimeLifecycleService.js';
import mongoose from 'mongoose';
import Booking from '../models/Booking.js';
import { attachBookingSales, bookingRevenueBreakdown, reportedBookingRevenue as recognizedRevenue } from './bookingSalesService.js';
import Showtime from '../models/Showtime.js';
import ShowtimeSeat from '../models/ShowtimeSeat.js';
import Movie from '../models/Movie.js';
import Room from '../models/Room.js';
import User from '../models/User.js';
import Expense, { EXPENSE_CATEGORY_LABELS } from '../models/Expense.js';
import PlannedExpense from '../models/PlannedExpense.js';
import {
  parseDateFilter,
  calculateGrowth,
  maskPhoneNumber,
  countSeatsFromString,
  formatCurrency,
  formatCompactCurrency,
  formatExactCurrency,
  getVietnamParts,
  makeVietnamDate,
  formatVietnamDateKey,
} from '../utils/statisticsUtils.js';

const profitStatusFor = value => value == null ? 'INSUFFICIENT_DATA'
  : value > 0 ? 'PROFIT' : value < 0 ? 'LOSS' : 'BREAKEVEN';
const profitLabel = (value, planned = false) => {
  if (value == null) return 'Chưa đủ dữ liệu chi phí';
  const result = value > 0 ? 'Có lãi' : value < 0 ? 'Thua lỗ' : 'Hòa vốn';
  return `${result} theo ${planned ? 'chi phí dự kiến' : 'chi phí đã ghi nhận'}`;
};
const profitFormatted = value => value == null ? 'Chưa đủ dữ liệu' : formatCurrency(value);

const validPayments = { $in: ['VERIFIED', 'SIMULATED'] };

async function soldOutShowtimeIds(showtimes, seatStats, rooms) {
  const candidates = new Map();
  for (const slot of showtimes) {
    const id = String(slot._id);
    const seats = seatStats.perShowtimeMap.get(id);
    const room = rooms.get(String(slot.roomId?._id || slot.roomId));
    if (seats?.hasSeatRecords && seats.lifecycle !== 'CANCELLED' && seats.totalSeats > 0
      && seats.totalSeats === (room?.totalSeats || seats.totalSeats)
      && seats.bookedSeatsFromSeatDoc === seats.totalSeats) candidates.set(id, seats.totalSeats);
  }
  if (!candidates.size) return new Set();
  const sold = await ShowtimeSeat.aggregate([
    { $match: { showtimeId: { $in: [...candidates.keys()].map(id => new mongoose.Types.ObjectId(id)) },
      status: 'BOOKED', bookingId: { $ne: null } } },
    { $lookup: { from: Booking.collection.name, localField: 'bookingId', foreignField: '_id', as: 'sale',
      pipeline: [{ $match: { status: 'PAID', paymentStatus: { $in: ['VERIFIED', 'SIMULATED', 'SANDBOX'] } } },
        { $project: { showtimeId: 1 } }] } },
    { $match: { $expr: { $eq: ['$showtimeId', { $first: '$sale.showtimeId' }] } } },
    { $group: { _id: '$showtimeId', seats: { $sum: 1 } } },
  ]);
  return new Set(sold.filter(row => row.seats === candidates.get(String(row._id))).map(row => String(row._id)));
}

function financialSummary(mode, bookings, actualExpenses, plannedExpenses) {
  if (!mode) return null;
  const summarize = (status, expenses) => {
    const revenue = bookings.reduce((sum, booking) =>
      sum + (booking.paymentStatus === status ? recognizedRevenue(booking) : 0), 0);
    const cost = expenses.length ? expenses.reduce((sum, expense) => sum + expense.amount, 0) : null;
    return { revenue, cost, expenseRecords: expenses.length, profit: cost == null ? null : revenue - cost };
  };
  return {
    mode,
    actual: summarize('VERIFIED', actualExpenses),
    simulated: summarize('SIMULATED', plannedExpenses),
  };
}

const selectedFinanceMode = ({ financeMode } = {}) => {
  if (financeMode === 'SYSTEM') return process.env.PAYMENT_MODE?.trim().toLowerCase() === 'simulated' ? 'SIMULATED' : 'VERIFIED';
  return validPayments.$in.includes(financeMode) ? financeMode : null;
};
const csvTitle = value => '"' + String(value ?? '').replaceAll('"', '""') + '"';
const expenseChartEnd = (end, expenses) => expenses.reduce((last, expense) =>
  new Date(expense.date) > last ? new Date(expense.date) : last, end);

function financialPresentation(mode) {
  const source = mode ?? 'MIXED_OPERATIONAL';
  const label = mode ?? 'vận hành: VERIFIED + SIMULATED';
  return {
    source,
    revenueLabel: `Doanh thu (${label})`,
    profitLabel: `Lợi nhuận tạm tính (${label})`,
    profitKind: 'ESTIMATE',
  };
}

function financeCsv(summary, systemOnly) {
  if (!summary) return 'Nguồn chi tiết,Tổng vận hành VERIFIED + SIMULATED\n'
    + 'Cơ sở lợi nhuận,Tạm tính từ tổng vận hành và chi phí ghi nhận; lợi nhuận ròng chưa xác định\n\n';
  const label = summary.mode === 'SIMULATED' ? 'SIMULATED · Dự kiến' : 'VERIFIED · Thực tế';
  const sources = [['VERIFIED · Thực tế', summary.actual], ['SIMULATED · Dự kiến', summary.simulated]];
  const rows = systemOnly ? [sources[summary.mode === 'SIMULATED' ? 1 : 0]] : sources;
  return `Nguồn chi tiết,${label}\n`
    + 'Nguồn,Doanh thu,Chi phí,Lợi nhuận\n'
    + rows
      .map(([source, row]) => `${source},${row.revenue},${row.cost ?? 'Chưa ghi nhận'},${row.profit ?? 'Chưa xác định'}\n`).join('')
    + 'Cơ sở,Đơn PAID theo ngày tạo đơn; hoàn tiền trình bày riêng\n'
    + 'Cơ sở lợi nhuận,Tạm tính theo chi phí của từng nguồn; lợi nhuận ròng chưa xác định\n\n';
}
const sumRefunds = (bookings, financeMode) => {
  const result = {
    verifiedRefundedAmount: 0,
    simulatedRefundedAmount: 0,
    pendingRefundAmount: 0,
    cancelledAmount: 0,
    missingRefundAmountCount: 0,
  };
  for (const booking of bookings) {
    result.cancelledAmount += Number(booking.totalAmount || 0);
    if (financeMode === 'VERIFIED' && booking.refundStatus === 'SIMULATED') continue;
    const amount = Number(booking.refundAmount ?? 0);
    if (['REFUNDED', 'SIMULATED', 'PENDING'].includes(booking.refundStatus) &&
        (!Number.isFinite(amount) || amount < 0 ||
          (amount === 0 && (booking.refundAmount == null || booking.totalAmount > 0)))) {
      result.missingRefundAmountCount += 1;
      continue;
    }
    if (booking.refundStatus === 'REFUNDED' && booking.paymentStatus === 'VERIFIED') {
      result.verifiedRefundedAmount += amount;
    }
    if (booking.refundStatus === 'SIMULATED' ||
        (booking.refundStatus === 'REFUNDED' && booking.paymentStatus === 'SIMULATED')) {
      result.simulatedRefundedAmount += amount;
    }
    if (booking.refundStatus === 'PENDING') result.pendingRefundAmount += amount;
  }
  return {
    ...result,
    totalRefundedAmount: result.verifiedRefundedAmount + result.simulatedRefundedAmount,
    refundPeriodBasis: 'CANCELLED_BOOKING_CREATED_AT',
    refundDateKnown: false,
  };
};

const seatBucket = () => ({ capacity:0,sold:0,held:0,vacant:0,closed:0,unopened:0,bookable:0,showtimes:0,missingShowtimes:0 });
const seatBreakdown = () => ({ completed:seatBucket(), ongoing:seatBucket(), upcoming:seatBucket() });

function addSeatBreakdown(breakdown, seat) {
  if(!seat||seat.lifecycle==='CANCELLED')return;
  const bucket=breakdown[seat.lifecycle==='UPCOMING'?'upcoming':seat.lifecycle==='COMPLETED'?'completed':'ongoing'];
  const vacant=Math.max(0,seat.totalSeats-seat.bookedSeatsFromSeatDoc-seat.holdingSeats);
  bucket.capacity+=seat.totalSeats;
  bucket.sold+=seat.bookedSeatsFromSeatDoc;
  bucket.held+=seat.holdingSeats;
  bucket.vacant+=vacant;
  bucket.closed+=vacant-seat.bookableAvailableSeats-(seat.unopenedSeats??0);
  bucket.unopened+=seat.unopenedSeats??0;
  bucket.bookable+=seat.bookableAvailableSeats;
  bucket.showtimes++;
  if(!seat.hasSeatRecords)bucket.missingShowtimes++;
}

class StatisticsService {
  resolvePeriodFilter(filters = {}) {
    return parseDateFilter(filters);
  }

  resolveBookingSplit(booking) {
    return bookingRevenueBreakdown(booking);
  }

  /**
   * Xác định trạng thái vòng đời thực tế của suất chiếu theo thời gian hiện tại:
   * - CANCELLED: cancelledAt != null hoặc lifecycleStatus === 'CANCELLED'
   * - COMPLETED: now >= cleaningEndTime
   * - CLEANING: endTime <= now < cleaningEndTime
   * - NOW_SHOWING: startTime <= now < endTime
   * - UPCOMING: now < startTime (chưa bắt đầu chiếu)
   */
  resolveShowtimeLifecycle(showtime, now = new Date()) {
    return showtime.lifecycleStatus === 'CANCELLED' ? 'CANCELLED' : computeShowtimeLifecycle(showtime, now).lifecycleStatus;
  }

  /**
   * Kiểm tra suất chiếu có thực sự đang được phép mở bán ghế cho khách đặt vé hay không
   * (theo điều kiện mở bán trong bookingController.checkoutBooking):
   * 1. Chưa bắt đầu chiếu (lifecycle === 'UPCOMING' && startTime > now)
   * 2. Chưa bị hủy (!cancelledAt && lifecycle !== 'CANCELLED')
   * 3. Không bị Admin khóa (!isLocked)
   * 4. Phòng chiếu đang hoạt động (room.status !== 'MAINTENANCE')
   * 5. Có bản ghi ShowtimeSeat hợp lệ (hasSeatRecords === true)
   * 6. Đang trong cửa sổ mở bán theo chính sách vé
   */
  evaluateShowtimeBookability(showtime, { lifecycle, hasSeatRecords, roomDoc, now = new Date(), policy = DEFAULT_BOOKING_POLICY }) {
    const startDate = new Date(showtime.startTime);
    const notStarted = lifecycle === 'UPCOMING' && startDate.getTime() > now.getTime();
    const notCancelled = !showtime.cancelledAt && lifecycle !== 'CANCELLED';
    const notLocked = !showtime.isLocked;
    const roomStatus = String(roomDoc?.status || showtime.roomId?.status || (roomDoc || showtime.roomId?._id ? 'ACTIVE' : '')).toUpperCase();
    const roomActive = roomStatus === 'ACTIVE';
    const withinSalesWindow = notStarted && !isBeforeSalesWindow(startDate, now, policy);

    // Ghế của suất sắp chiếu thực sự có thể đặt (chưa chiếu, không hủy, không khóa, phòng active, có ShowtimeSeat)
    const isBookableUpcoming =
      notStarted && notCancelled && notLocked && roomActive && Boolean(hasSeatRecords);

    // Ghế đang mở bán ngay tại thời điểm `now` trong cửa sổ mở bán đã cấu hình
    const isWithinImmediateSalesWindow = isBookableUpcoming && withinSalesWindow;

    return {
      isBookableUpcoming,
      isWithinImmediateSalesWindow,
      withinSalesWindow,
      isLockedUpcoming: notStarted && notCancelled && Boolean(showtime.isLocked),
      isBeyondSalesWindowUpcoming: isBookableUpcoming && !withinSalesWindow,
      isMissingSeatsUpcoming: notStarted && notCancelled && notLocked && !hasSeatRecords,
    };
  }

  /**
   * Xây dựng bộ lọc phòng/rạp/phim thống nhất cho Showtime
   */
  async buildShowtimeFilter({ cinemaId, movieId, roomId, roomType, room, showtimeId }, allRooms = null) {
    const rooms = allRooms || (await Room.find({}).sort({ roomNumber: 1 }).lean());
    const match = {};

    for (const [field, value] of [['_id', showtimeId], ['movieId', movieId], ['cinemaId', cinemaId]]) {
      if (value && value !== 'ALL') {
        match[field] = mongoose.Types.ObjectId.isValid(value)
          ? new mongoose.Types.ObjectId(value) : { $in: [] };
      }
    }

    const effectiveRoom = roomId && roomId !== 'ALL' ? roomId : room && room !== 'ALL' ? room : null;
    let filteredRoomIds = null;

    if (roomType && roomType !== 'ALL') {
      const matchedRooms = rooms.filter(
        (r) => (r.roomType || '').toLowerCase() === String(roomType).toLowerCase()
      );
      filteredRoomIds = matchedRooms.map((r) => r._id);
    }

    if (effectiveRoom) {
      if (mongoose.Types.ObjectId.isValid(effectiveRoom)) {
        const targetId = new mongoose.Types.ObjectId(effectiveRoom);
        filteredRoomIds = filteredRoomIds
          ? filteredRoomIds.filter((id) => id.equals(targetId))
          : [targetId];
      } else if (roomId && roomId !== 'ALL') {
        filteredRoomIds = [];
      } else {
        const term = String(effectiveRoom).trim().toLowerCase();
        const byTypeOrName = rooms.filter(
          (r) =>
            (r.roomType && r.roomType.toLowerCase() === term) ||
            (r.name && r.name.toLowerCase().includes(term)) ||
            (r.shortName && r.shortName.toLowerCase().includes(term)) ||
            `phòng 0${r.roomNumber}` === term ||
            `phòng ${r.roomNumber}` === term
        );
        if (byTypeOrName.length > 0) {
          const ids = byTypeOrName.map((r) => r._id);
          filteredRoomIds = filteredRoomIds
            ? filteredRoomIds.filter((id) => ids.some((mId) => mId.equals(id)))
            : ids;
        } else {
          match.roomName = { $regex: String(effectiveRoom).trim(), $options: 'i' };
        }
      }
    }

    if (filteredRoomIds !== null) {
      match.roomId = { $in: filteredRoomIds };
    }

    return { match, rooms };
  }

  /**
   * HELPER DÙNG CHUNG (MỤC IV):
   * Xác định động danh sách các bộ phim thực sự có hoạt động trong kỳ báo cáo từ:
   * - Showtime.movieId (các suất chiếu được xếp lịch trong kỳ, bao gồm cả suất đã hủy nếu có phát sinh)
   * - Booking hợp lệ (PAID + VERIFIED/SIMULATED) và các đơn hủy có hoàn tiền (CANCELLED + REFUNDED) trong kỳ
   * - Expense trực tiếp gắn với phim trong kỳ
   *
   * Tuyệt đối KHÔNG hard-code tên phim, KHÔNG dùng Movie.status làm điều kiện duy nhất,
   * KHÔNG dùng Movie.find({}) để đẩy 15 phim không có hoạt động vào bảng, và KHÔNG dùng slice(0, 3) để giấu dữ liệu.
   */
  async resolveActiveMoviesInPeriod({
    periodShowtimes = [],
    periodBookings = [],
    cancelledBookings = [],
    periodExpenses = [],
    search = '',
  }) {
    const activeMovieIdSet = new Set();
    const scheduledMoviesByMonthMap = new Map(); // Map<'YYYY-MM', Set<movieId>>

    const extractMovieId = (raw) => {
      if (!raw) return null;
      const idStr = String(raw._id || raw);
      return mongoose.Types.ObjectId.isValid(idStr) ? idStr : null;
    };

    // 1. Từ suất chiếu hoạt động trong kỳ -> đồng thời gom theo từng tháng dương lịch (YYYY-MM theo giờ Việt Nam)
    for (const st of periodShowtimes) {
      if (st.cancelledAt || st.lifecycleStatus === 'CANCELLED') continue;
      const mId = extractMovieId(st.movieId);
      if (!mId) continue;
      activeMovieIdSet.add(mId);

      if (st.startTime) {
        const { year, month } = getVietnamParts(st.startTime);
        if (year && month) {
          const monthKey = `${year}-${String(month).padStart(2, '0')}`;
          if (!scheduledMoviesByMonthMap.has(monthKey)) {
            scheduledMoviesByMonthMap.set(monthKey, new Set());
          }
          scheduledMoviesByMonthMap.get(monthKey).add(mId);
        }
      }
    }

    // 2. Từ các giao dịch đặt vé hợp lệ trong kỳ (kể cả giao dịch đặt trước cho suất chiếu tháng sau)
    for (const b of periodBookings) {
      const mId = extractMovieId(b.movieId) || extractMovieId(b.showtimeId?.movieId);
      if (mId) activeMovieIdSet.add(mId);
    }

    // 3. Từ các giao dịch hủy có hoàn tiền hợp lệ trong kỳ (để đối soát tài chính, KHÔNG tính vào giới hạn 3 phim xếp lịch/tháng)
    for (const cb of cancelledBookings) {
      if (sumRefunds([cb]).totalRefundedAmount > 0 || ['VERIFIED', 'SIMULATED'].includes(cb.paymentStatus)) {
        const mId = extractMovieId(cb.movieId) || extractMovieId(cb.showtimeId?.movieId);
        if (mId) activeMovieIdSet.add(mId);
      }
    }

    // 4. Từ các chứng từ chi phí trực tiếp gắn với phim trong kỳ (KHÔNG tính vào giới hạn 3 phim xếp lịch/tháng)
    for (const exp of periodExpenses) {
      const mId = extractMovieId(exp.movieId);
      if (mId) activeMovieIdSet.add(mId);
    }

    if (activeMovieIdSet.size === 0) {
      return {
        movies: [],
        activeMovieIds: [],
        schedulePolicyWarning: null,
        monthlyScheduledMoviesBreakdown: {},
      };
    }

    const objectIds = Array.from(activeMovieIdSet).map((id) => new mongoose.Types.ObjectId(id));
    const query = { _id: { $in: objectIds } };
    if (search && search.trim().length > 0) {
      query.title = { $regex: search.trim(), $options: 'i' };
    }

    const movies = await Movie.find(query).lean();

    // Kiểm tra quy tắc 3 phim/tháng THEO TỪNG THÁNG ĐƠN LẺ (không gộp tổng phim của cả năm/nhiều tháng)
    const monthlyScheduledMoviesBreakdown = {};
    const exceededMonths = [];
    for (const [monthKey, movieSet] of Array.from(scheduledMoviesByMonthMap.entries()).sort()) {
      const [yStr, mStr] = monthKey.split('-');
      const count = movieSet.size;
      monthlyScheduledMoviesBreakdown[monthKey] = {
        month: Number(mStr),
        year: Number(yStr),
        label: `Tháng ${Number(mStr)}/${yStr}`,
        scheduledMoviesCount: count,
        movieIds: Array.from(movieSet),
        exceedsLimit: count > 3,
      };
      if (count > 3) {
        exceededMonths.push(`Tháng ${Number(mStr)}/${yStr} (${count} phim)`);
      }
    }

    const schedulePolicyWarning =
      exceededMonths.length > 0
        ? `Cảnh báo nghiệp vụ: Phát hiện tháng vượt mức quy hoạch chuẩn 3 phim có lịch chiếu/tháng tại ${exceededMonths.join(', ')}. Hệ thống vẫn phản ánh đầy đủ toàn bộ số phim thực tế.`
        : null;

    return {
      movies,
      activeMovieIds: Array.from(activeMovieIdSet),
      schedulePolicyWarning,
      monthlyScheduledMoviesBreakdown,
    };
  }

  /**
   * API lấy danh sách phim động cho Dropdown Bộ lọc Thống kê theo đúng kỳ báo cáo và phạm vi phòng đang chọn
   */
  async getPeriodFilterMovies(filters = {}) {
    const { start, end, showtimeEnd, label } = this.resolvePeriodFilter(filters);
    const includeMovieRooms = filters.includeMovieRooms === 'true';
    const financeMode = selectedFinanceMode(filters);
    const financialEnd = new Date(Math.min(+end, Date.now()));
    const { match } = await this.buildShowtimeFilter({ cinemaId: filters.cinemaId }, []);
    const screeningPeriod = {
      startTime: { $gte: start, $lte: showtimeEnd },
      cancelledAt: null, lifecycleStatus: { $ne: 'CANCELLED' },
    };
    const expenseModel = financeMode === 'SIMULATED' ? PlannedExpense : Expense;
    const expenseMatch = { date: { $gte: start, $lte: end }, movieId: { $ne: null } };
    if (match.cinemaId) expenseMatch.cinemaId = match.cinemaId;
    const [transactionShowtimeIds, expenseMovieIds] = await Promise.all([
      Booking.distinct('showtimeId', {
        createdAt: { $gte: start, $lte: financialEnd },
        status: { $in: ['PAID', 'CANCELLED'] },
        paymentStatus: financeMode || validPayments,
      }),
      filters.financeMode === 'SYSTEM' ? expenseModel.distinct('movieId', expenseMatch) : [],
    ]);
    // A transaction can make a screening selectable without adding it to the period's screening count.
    const slots = await Showtime.find({
      ...match,
      $or: [screeningPeriod, { _id: { $in: transactionShowtimeIds } }],
    }).select('movieId roomId startTime')
      .select('cancelledAt lifecycleStatus')
      .populate('movieId', 'title')
      .populate('roomId', 'name roomNumber roomType')
      .sort({ startTime: 1, _id: 1 }).lean();
    const movies = new Map();
    const rooms = new Map();
    const showtimes = [];
    for (const slot of slots) {
      if (!slot.movieId) continue;
      const movieId = String(slot.movieId._id);
      const movie = movies.get(movieId) || { id: movieId, title: slot.movieId.title, showtimesCount: 0 };
      const scheduledInPeriod = slot.startTime >= start && slot.startTime <= showtimeEnd
        && !slot.cancelledAt && slot.lifecycleStatus !== 'CANCELLED';
      if (scheduledInPeriod) {
        movie.showtimesCount += 1;
      }
      movies.set(movieId, movie);
      if (!slot.roomId) continue;
      const roomId = String(slot.roomId._id);
      if (includeMovieRooms && scheduledInPeriod) (movie.roomIds ??= new Set()).add(roomId);
      rooms.set(roomId, { id: roomId, name: slot.roomId.name, roomNumber: slot.roomId.roomNumber, roomType: slot.roomId.roomType });
      showtimes.push({ id: String(slot._id), movieId, roomId, startTime: slot.startTime });
    }
    if (expenseMovieIds.length) {
      const costMovies = await Movie.find({ _id: { $in: expenseMovieIds } }).select('title').lean();
      for (const movie of costMovies) {
        const id = String(movie._id);
        if (!movies.has(id)) movies.set(id, { id, title: movie.title, showtimesCount: 0 });
      }
    }
    if (includeMovieRooms) {
      const releaseMovies = await Movie.find({
        $or: [
          { releaseMonths: { $elemMatch: { $gte: businessDate(start).slice(0, 7), $lte: businessDate(showtimeEnd).slice(0, 7) } } },
          { releaseMonths: { $exists: false }, releaseDate: { $lte: showtimeEnd }, $or: [
            { releaseEndDate: { $gte: start } }, { releaseEndDate: null, releaseDate: { $gte: start } },
          ] },
        ],
      }).select('title').lean();
      for (const movie of releaseMovies) {
        const id = String(movie._id);
        if (!movies.has(id)) movies.set(id, { id, title: movie.title, showtimesCount: 0 });
      }
      for (const movie of movies.values()) movie.roomIds = [...(movie.roomIds ?? [])];
    }
    const matchingSlot = slot => (!filters.roomId || filters.roomId === 'ALL' || slot.roomId === filters.roomId)
      && (!filters.roomType || filters.roomType === 'ALL' || rooms.get(slot.roomId)?.roomType === filters.roomType);
    const hasRoomScope = [filters.roomId, filters.roomType].some(value => value && value !== 'ALL');
    const matchingMovies = new Set(hasRoomScope ? showtimes.filter(matchingSlot).map(slot => slot.movieId) : movies.keys());
    const items = [...movies.values()].filter(movie => matchingMovies.has(movie.id))
      .sort((a, b) => a.title.localeCompare(b.title, 'vi'));
    return { timeRangeLabel: label, total: items.length, items, movies: [...movies.values()].sort((a, b) => a.title.localeCompare(b.title, 'vi')),
      rooms: [...rooms.values()].sort((a, b) => a.roomNumber - b.roomNumber), showtimes };
  }

  /**
   * Tính toán công suất ghế mở bán thực tế từ ShowtimeSeat & Room cho danh sách suất chiếu
   * - Tự động loại bỏ suất chiếu đã hủy (CANCELLED) khỏi công suất hoạt động.
   * - Tách biệt rõ:
   *   + bookedSeats (vé đã bán trên ShowtimeSeat)
   *   + holdingSeats (ghế đang giữ tạm còn hạn 600s)
   *   + completedUnsoldSeats (ghế trống của suất đã kết thúc / đang chiếu / đang dọn phòng - KHÔNG còn đặt được)
   *   + lockedUpcomingSeats (ghế của suất sắp chiếu nhưng bị Admin khóa isLocked=true - KHÔNG còn đặt được)
   *   + upcomingAvailableSeats (ghế thực sự còn được phép đặt của suất sắp chiếu: chưa bắt đầu, chưa hủy, không bị khóa, phòng ACTIVE, có bản ghi ShowtimeSeat hợp lệ, không BOOKED và không HOLDING còn hạn)
   *   + immediateWindowBookableSeats (ghế còn đặt được ngay trong cửa sổ mở bán đã cấu hình)
   * - Nếu suất chiếu thiếu bản ghi ShowtimeSeat: cảnh báo missingSeatShowtimesCount và KHÔNG dùng fallback 88 ghế để khẳng định suất đó có 88 ghế khả dụng thực tế.
   */
  async computeShowtimeSeatStats(showtimes, roomMap, now = new Date()) {
    const policy = await getBookingPolicy();
    const activeShowtimes = showtimes.filter(
      (st) => !st.cancelledAt && st.lifecycleStatus !== 'CANCELLED'
    );
    const activeIds = activeShowtimes.map((st) => st._id);

    let seatAgg = [];
    if (activeIds.length > 0) {
      seatAgg = await ShowtimeSeat.aggregate([
        { $match: { showtimeId: { $in: activeIds } } },
        {
          $group: {
            _id: '$showtimeId',
            totalSeats: { $sum: 1 },
            bookedSeats: {
              $sum: { $cond: [{ $eq: ['$status', 'BOOKED'] }, 1, 0] },
            },
            holdingSeats: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $eq: ['$status', 'HOLDING'] },
                      { $gt: ['$holdExpiresAt', now] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
          },
        },
      ]);
    }

    const seatMap = new Map(seatAgg.map((row) => [String(row._id), row]));
    const perShowtimeMap = new Map();
    let totalSellableSeats = 0;
    let totalVerifiedSeatDocs = 0;
    let totalHoldingSeats = 0;
    let totalCompletedSeats = 0;
    let totalUpcomingSeats = 0;
    let totalUpcomingVerifiedSeats = 0;
    let totalUpcomingHoldingSeats = 0;
    let totalCompletedHoldingSeats = 0;
    let totalLockedUpcomingSeats = 0;
    let totalLockedUpcomingUnsoldSeats = 0;
    let totalImmediateWindowBookableSeats = 0;
    let totalBeyondWindowBookableSeats = 0;
    let lockedUpcomingShowtimesCount = 0;
    let cleaningShowtimesCount = 0;
    let missingSeatShowtimesCount = 0;
    const missingSeatShowtimeIds = [];

    for (const st of showtimes) {
      const stId = String(st._id);
      const lifecycle = this.resolveShowtimeLifecycle(st, now);
      if (lifecycle === 'CANCELLED') {
        perShowtimeMap.set(stId, {
          totalSeats: 0,
          verifiedSeatDocsCount: 0,
          bookedSeatsFromSeatDoc: 0,
          holdingSeats: 0,
          hasSeatRecords: false,
          isLocked: Boolean(st.isLocked),
          isBookableUpcoming: false,
          isWithinImmediateSalesWindow: false,
          bookableAvailableSeats: 0,
          lockedUpcomingUnsoldSeats: 0,
          lifecycle,
        });
        continue;
      }

      if (lifecycle === 'CLEANING') {
        cleaningShowtimesCount += 1;
      }

      const agg = seatMap.get(stId);
      const roomDoc = roomMap.get(String(st.roomId?._id || st.roomId));
      const fallbackRoomCap = Number(roomDoc?.totalSeats || st.roomId?.totalSeats || 0);
      const hasSeatRecords = Boolean(agg && agg.totalSeats > 0);

      if (!hasSeatRecords) {
        missingSeatShowtimesCount += 1;
        missingSeatShowtimeIds.push(stId);
      }

      const totalSeats = hasSeatRecords ? agg.totalSeats : fallbackRoomCap;
      const verifiedSeatDocsCount = hasSeatRecords ? agg.totalSeats : 0;
      const bookedSeatsFromSeatDoc = hasSeatRecords ? agg.bookedSeats : 0;
      const holdingSeats = hasSeatRecords ? agg.holdingSeats : 0;

      const bookability = this.evaluateShowtimeBookability(st, {
        policy,
        lifecycle,
        hasSeatRecords,
        roomDoc,
        now,
      });

      totalSellableSeats += totalSeats;
      totalVerifiedSeatDocs += verifiedSeatDocsCount;
      totalHoldingSeats += holdingSeats;

      let bookableAvailableSeats = 0;
      let lockedUpcomingUnsoldSeats = 0;

      if (
        lifecycle === 'COMPLETED' ||
        lifecycle === 'NOW_SHOWING' ||
        lifecycle === 'CLEANING'
      ) {
        totalCompletedSeats += totalSeats;
        totalCompletedHoldingSeats += holdingSeats;
      } else {
        totalUpcomingSeats += totalSeats;
        if (bookability.isLockedUpcoming) {
          lockedUpcomingShowtimesCount += 1;
          totalLockedUpcomingSeats += totalSeats;
          lockedUpcomingUnsoldSeats = Math.max(
            0,
            totalSeats - bookedSeatsFromSeatDoc - holdingSeats
          );
          totalLockedUpcomingUnsoldSeats += lockedUpcomingUnsoldSeats;
        } else if (bookability.isBookableUpcoming) {
          totalUpcomingVerifiedSeats += verifiedSeatDocsCount;
          totalUpcomingHoldingSeats += holdingSeats;
          bookableAvailableSeats = Math.max(
            0,
            verifiedSeatDocsCount - bookedSeatsFromSeatDoc - holdingSeats
          );
          if (bookability.isWithinImmediateSalesWindow) {
            totalImmediateWindowBookableSeats += bookableAvailableSeats;
          } else {
            totalBeyondWindowBookableSeats += bookableAvailableSeats;
          }
        }
      }

      perShowtimeMap.set(stId, {
        totalSeats,
        verifiedSeatDocsCount,
        bookedSeatsFromSeatDoc,
        holdingSeats,
        hasSeatRecords,
        isLocked: Boolean(st.isLocked),
        isBookableUpcoming: bookability.isBookableUpcoming,
        isWithinImmediateSalesWindow: bookability.isWithinImmediateSalesWindow,
        withinSalesWindow: bookability.withinSalesWindow,
        bookableAvailableSeats: bookability.isWithinImmediateSalesWindow ? bookableAvailableSeats : 0,
        unopenedSeats: bookability.isBeyondSalesWindowUpcoming ? bookableAvailableSeats : 0,
        lockedUpcomingUnsoldSeats,
        lifecycle,
      });
    }

    return {
      perShowtimeMap,
      totalSellableSeats,
      totalVerifiedSeatDocs,
      totalHoldingSeats,
      totalCompletedSeats,
      totalUpcomingSeats,
      totalUpcomingVerifiedSeats,
      totalUpcomingHoldingSeats,
      totalCompletedHoldingSeats,
      totalLockedUpcomingSeats,
      totalLockedUpcomingUnsoldSeats,
      totalImmediateWindowBookableSeats,
      totalBeyondWindowBookableSeats,
      lockedUpcomingShowtimesCount,
      cleaningShowtimesCount,
      missingSeatShowtimesCount,
      missingSeatShowtimeIds,
    };
  }

  /**
   * Helper lấy danh sách chi phí khớp với kỳ báo cáo
   */
  async loadExpenseAllocation({ start, end, model = Expense } = {}) {
    const expenseQuery = start ? { date: { $gte: start, $lte: end } } : {};
    const expenses = await model.find(expenseQuery).sort({ date: -1 }).lean();
    const monthStarts = new Map();
    for (const expense of expenses) {
      const { year, month } = getVietnamParts(expense.date);
      monthStarts.set(`${year}-${month}`, {
        $gte: makeVietnamDate(year, month),
        $lt: makeVietnamDate(year, month + 1),
      });
    }
    const months = [...monthStarts.values()];
    const showtimes = months.length ? await Showtime.find({
      cancelledAt: null,
      lifecycleStatus: { $ne: 'CANCELLED' },
      $or: months.map((startTime) => ({ startTime })),
    }).select('movieId roomId cinemaId startTime').sort({ _id: 1 }).lean() : [];
    return { expenses, showtimes };
  }

  scopeExpenses({ expenses, showtimes }, match = {}) {
    const idMatches = (id, filter) => {
      if (filter == null) return true;
      return filter.$in
        ? filter.$in.some((value) => String(value) === String(id))
        : String(filter) === String(id);
    };
    const inScope = (slot) =>
      idMatches(slot.movieId, match.movieId) && idMatches(slot.roomId, match.roomId) &&
      idMatches(slot.cinemaId, match.cinemaId) && idMatches(slot._id, match._id);
    const byMonth = new Map();
    const monthKey = (date) => {
      const { year, month } = getVietnamParts(date);
      return `${year}-${month}`;
    };
    for (const slot of showtimes) {
      const key = monthKey(slot.startTime);
      if (!byMonth.has(key)) byMonth.set(key, []);
      byMonth.get(key).push(slot);
    }
    return expenses.flatMap((expense) => {
      const { movieId, roomId, cinemaId } = expense;
      if ((movieId && !idMatches(movieId, match.movieId)) ||
          (roomId && !idMatches(roomId, match.roomId)) ||
          (cinemaId && !idMatches(cinemaId, match.cinemaId))) return [];
      const kind = movieId ? 'DIRECT_MOVIE' : roomId ? 'DIRECT_ROOM' : 'SHARED';
      const originalAmount = Number(expense.amount || 0);
      const eligible = (byMonth.get(monthKey(expense.date)) || []).filter((slot) =>
        idMatches(slot.movieId, movieId) && idMatches(slot.roomId, roomId) && idMatches(slot.cinemaId, cinemaId)
      );
      const needsAllocation = (!movieId && match.movieId) || (!roomId && match.roomId) ||
        (!cinemaId && match.cinemaId) || match._id;
      if (match.roomId?.$in?.length === 0) return [];
      if (!eligible.length && needsAllocation) return [];
      let amount = originalAmount;
      if (needsAllocation) {
        const base = Math.floor(originalAmount / eligible.length);
        const remainder = originalAmount - base * eligible.length;
        amount = 0;
        let matched = 0;
        eligible.forEach((slot, index) => {
          if (!inScope(slot)) return;
          matched += 1;
          amount += base + Math.min(1, Math.max(0, remainder - index));
        });
        if (!matched) return [];
      }
      return [{ ...expense, amount, kind, unallocatedAmount: eligible.length ? 0 : originalAmount }];
    });
  }

  async findExpensesInPeriod({ start, end, match, model }) {
    return this.scopeExpenses(await this.loadExpenseAllocation({ start, end, model }), match);
  }

  /**
   * 1. TAB TỔNG HỢP (MONTHLY BUSINESS OVERVIEW DASHBOARD)
   */
  async getOverviewStats(filters = {}) {
    const financeMode = selectedFinanceMode(filters);
    const planned = financeMode === 'SIMULATED';
    const {
      timeRange = 'this_month',
    } = filters;

    const parsedDate = this.resolvePeriodFilter(filters);
    const financialEnd = new Date(Math.min(+parsedDate.end, Date.now()));
    const {
      start,
      end,
      chartEnd,
      showtimeEnd,
      prevStart,
      prevEnd,
      label,
      prevLabel,
      month: targetMonth,
      year: targetYear,
      hasValidPreviousPeriod,
      isFirstOperatingMonth,
      momComparisonNote,
    } = parsedDate;

    const allRooms = await Room.find({}).sort({ roomNumber: 1 }).lean();
    const roomMap = new Map(allRooms.map((r) => [String(r._id), r]));

    const { match: showtimeFilterMatch } = await this.buildShowtimeFilter(
      filters,
      allRooms
    );

    const hasEntityFilter = Object.keys(showtimeFilterMatch).length > 0;
    let filteredShowtimeIds = null;
    if (hasEntityFilter) {
      const matchedShowtimes = await Showtime.find(showtimeFilterMatch).select('_id').lean();
      filteredShowtimeIds = matchedShowtimes.map((s) => s._id);
    }

    const periodShowtimeQuery = {
      ...showtimeFilterMatch,
      startTime: { $gte: start, $lte: showtimeEnd || end },
    };

    const bookingMatch = {
      createdAt: { $gte: start, $lte: financialEnd },
      status: 'PAID',
      paymentStatus: validPayments,
    };
    // Hoàn tiền trình bày theo ngày tạo đơn hủy và không trừ lại khỏi doanh thu PAID.
    const cancelledBookingMatch = {
      status: 'CANCELLED',
      createdAt: { $gte: start, $lte: financialEnd },
      ...(financeMode && { paymentStatus: financeMode }),
    };

    if (filteredShowtimeIds !== null) {
      bookingMatch.showtimeId = { $in: filteredShowtimeIds };
      cancelledBookingMatch.showtimeId = { $in: filteredShowtimeIds };
    }

    const prevBookingsPromise =
      hasValidPreviousPeriod && prevStart && prevEnd
        ? Booking.find({
            createdAt: { $gte: prevStart, $lte: prevEnd },
            status: 'PAID',
            paymentStatus: financeMode || validPayments,
            ...(filteredShowtimeIds !== null ? { showtimeId: { $in: filteredShowtimeIds } } : {}),
          })
            .populate({ path: 'showtimeId', select: 'price movieId roomId' })
            .lean()
        : Promise.resolve([]);

    const prevShowtimesPromise =
      hasValidPreviousPeriod && prevStart && prevEnd
        ? Showtime.find({
            ...showtimeFilterMatch,
            startTime: { $gte: prevStart, $lte: prevEnd },
          })
            .populate('roomId', 'totalSeats')
            .lean()
        : Promise.resolve([]);

    const prevExpensesPromise =
      hasValidPreviousPeriod && prevStart && prevEnd
        ? this.findExpensesInPeriod({
            start: prevStart,
            end: prevEnd,
            match: showtimeFilterMatch,
            model: planned ? PlannedExpense : Expense,
          })
        : Promise.resolve([]);

    const [
      periodBookings,
      prevBookings,
      cancelledBookings,
      periodShowtimes,
      prevPeriodShowtimes,
      actualExpenses,
      plannedExpenses,
      prevExpenses,
    ] = await Promise.all([
      Booking.find(bookingMatch)
        .populate({
          path: 'showtimeId',
          populate: [
            { path: 'movieId', select: 'title poster posterUrl duration genre status' },
            { path: 'roomId', select: 'roomNumber name shortName roomType totalSeats' },
          ],
        })
        .sort({ createdAt: -1 })
        .lean(),
      prevBookingsPromise,
      Booking.find(cancelledBookingMatch).lean(),
      Showtime.find(periodShowtimeQuery)
        .populate('movieId', 'title poster posterUrl duration genre status')
        .populate('roomId', 'roomNumber name shortName roomType totalSeats')
        .sort({ startTime: 1 })
        .lean(),
      prevShowtimesPromise,
      this.findExpensesInPeriod({
        start,
        end,
        match: showtimeFilterMatch,
      }),
      financeMode ? this.findExpensesInPeriod({ start, end, match: showtimeFilterMatch, model: PlannedExpense }) : [],
      prevExpensesPromise,
    ]);
    const currentBookings = financeMode ? periodBookings.filter(booking => booking.paymentStatus === financeMode) : periodBookings;
    await attachBookingSales(periodBookings, prevBookings);
    const currentExpenses = planned ? plannedExpenses : actualExpenses;
    const finance = financialSummary(financeMode, periodBookings, actualExpenses, plannedExpenses);

    const now = new Date();
    const seatStats = await this.computeShowtimeSeatStats(periodShowtimes, roomMap, now);
    const activePeriodShowtimesForIds = periodShowtimes.filter(
      (st) => !st.cancelledAt && st.lifecycleStatus !== 'CANCELLED'
    );
    const periodActiveShowtimeIdSet = new Set(
      activePeriodShowtimesForIds.map((st) => String(st._id))
    );

    // Truy vấn đầy đủ tất cả đơn PAID của các suất chiếu diễn ra trong kỳ (kể cả đơn khách đặt trước từ tháng trước, VD đặt ngày 29/11 cho suất tháng 12)
    // để tính chính xác công suất ghế & doanh thu theo lịch chiếu mà không trùng hay mất vé
    const showtimeBoundBookings =
      activePeriodShowtimesForIds.length > 0
        ? await Booking.find({
            showtimeId: { $in: activePeriodShowtimesForIds.map((st) => st._id) },
            status: 'PAID',
            paymentStatus: financeMode || validPayments,
          })
            .select('showtimeId movieId seats totalAmount paymentStatus createdAt priceSnapshot concessions')
            .lean()
        : [];
    await attachBookingSales(showtimeBoundBookings);

    // Xác định động danh sách phim có hoạt động trong kỳ báo cáo (Mục IV)
    const {
      movies: activeMoviesDocsInPeriod,
      schedulePolicyWarning,
      monthlyScheduledMoviesBreakdown,
    } = await this.resolveActiveMoviesInPeriod({
      periodShowtimes,
      periodBookings: currentBookings,
      cancelledBookings,
      periodExpenses: currentExpenses,
    });

    // Phân loại suất chiếu trong kỳ theo trạng thái vòng đời
    let completedShowtimesCount = 0;
    let nowShowingShowtimesCount = 0;
    let cleaningShowtimesCount = 0;
    let upcomingShowtimesCount = 0;
    let lockedUpcomingShowtimesCount = 0;
    let cancelledShowtimesCount = 0;
    const activePeriodShowtimes = [];
    const screenedMovieIdsInPeriod = new Set();

    for (const st of periodShowtimes) {
      const seatInfo = seatStats.perShowtimeMap.get(String(st._id));
      const lifecycle = seatInfo?.lifecycle || this.resolveShowtimeLifecycle(st, now);
      if (lifecycle === 'CANCELLED') {
        cancelledShowtimesCount += 1;
        continue;
      }
      activePeriodShowtimes.push(st);
      const mId = st.movieId?._id
        ? String(st.movieId._id)
        : st.movieId
        ? String(st.movieId)
        : null;

      if (lifecycle === 'COMPLETED') {
        completedShowtimesCount += 1;
        if (mId) screenedMovieIdsInPeriod.add(mId);
      } else if (lifecycle === 'CLEANING') {
        cleaningShowtimesCount += 1;
        if (mId) screenedMovieIdsInPeriod.add(mId);
      } else if (lifecycle === 'NOW_SHOWING') {
        nowShowingShowtimesCount += 1;
        if (mId) screenedMovieIdsInPeriod.add(mId);
      } else {
        upcomingShowtimesCount += 1;
        if (st.isLocked) {
          lockedUpcomingShowtimesCount += 1;
        }
      }
    }

    const totalActiveShowtimesCount = activePeriodShowtimes.length;
    const distinctMoviesCount = new Set(activePeriodShowtimes.map(
      (slot) => slot.movieId?._id ?? slot.movieId
    ).filter(Boolean).map(String)).size;
    const screenedMoviesCount = screenedMovieIdsInPeriod.size;

    // 1. Tính toán DOANH THU & VÉ THEO THỜI ĐIỂM GHI NHẬN GIAO DỊCH (Booking.createdAt trong kỳ)
    let totalGrossRevenue = 0;
    let totalDiscountAmount = 0;
    let totalTicketRevenue = 0;
    let totalConcessionRevenue = 0;
    let verifiedRevenueTotal = 0;
    let simulatedRevenueTotal = 0;
    let validTicketsSold = 0; // Tổng vé bán theo thời điểm giao dịch trong kỳ
    let crossPeriodAdvanceTicketsCount = 0; // Vé giao dịch trong kỳ này nhưng của suất chiếu kỳ sau (VD mua 29/11 cho suất T12)
    let crossPeriodAdvanceRevenue = 0;
    const customerSet = new Set();

    currentBookings.forEach((b) => {
      const netAmt = recognizedRevenue(b);
      if (b.paymentStatus === 'VERIFIED') verifiedRevenueTotal += netAmt;
      else if (b.paymentStatus === 'SIMULATED') simulatedRevenueTotal += netAmt;

      const count = countSeatsFromString(b.seats);
      validTicketsSold += count;

      const split = this.resolveBookingSplit(b);
      totalTicketRevenue += split.ticketRev;
      totalConcessionRevenue += split.concessionRev;
      totalDiscountAmount += split.discountAmount;
      totalGrossRevenue += split.grossAmount;

      const cKey = b.customerPhone || b.customerName || String(b._id);
      customerSet.add(cKey);

      const stId = String(b.showtimeId?._id || b.showtimeId || '');
      if (stId && !periodActiveShowtimeIdSet.has(stId)) {
        crossPeriodAdvanceTicketsCount += count;
        crossPeriodAdvanceRevenue += netAmt;
      }
    });

    // 2. Gom số ghế & doanh thu THEO SUẤT CHIẾU DIỄN RA TRONG KỲ (Showtime.startTime trong kỳ)
    const showtimeRevenueMap = new Map();
    const showtimeOrderCount = new Map();
    let preBookedFromEarlierPeriodTicketsCount = 0; // Vé của suất chiếu kỳ này nhưng khách đã đặt từ kỳ trước
    let preBookedFromEarlierPeriodRevenue = 0;

    showtimeBoundBookings.forEach((b) => {
      const stId = String(b.showtimeId?._id || b.showtimeId || '');
      if (!stId) return;
      const netAmt = recognizedRevenue(b);
      const count = countSeatsFromString(b.seats);
      showtimeRevenueMap.set(stId, (showtimeRevenueMap.get(stId) || 0) + netAmt);
      showtimeOrderCount.set(stId, (showtimeOrderCount.get(stId) || 0) + 1);

      const createdMs = new Date(b.createdAt).getTime();
      if (createdMs < start.getTime() || createdMs > end.getTime()) {
        preBookedFromEarlierPeriodTicketsCount += count;
        preBookedFromEarlierPeriodRevenue += netAmt;
      }
    });

    const netRevenue = verifiedRevenueTotal + simulatedRevenueTotal;
    const cancelledOrdersCount = cancelledBookings.length;
    const cancelledTicketsCount = cancelledBookings.reduce(
      (sum, b) => sum + countSeatsFromString(b.seats),
      0
    );
    const refunds = sumRefunds(cancelledBookings, financeMode);
    const totalRefunded = planned ? refunds.simulatedRefundedAmount : refunds.verifiedRefundedAmount;

    // Doanh thu & vé kỳ trước (chỉ tính nếu hasValidPreviousPeriod === true)
    let prevNetRevenue = 0;
    let prevTicketsSold = 0;
    const prevCustomerSet = new Set();
    if (hasValidPreviousPeriod) {
      prevBookings.forEach((b) => {
        prevNetRevenue += recognizedRevenue(b);
        prevTicketsSold += countSeatsFromString(b.seats);
        const cKey = b.customerPhone || b.customerName || String(b._id);
        prevCustomerSet.add(cKey);
      });
    }

    const prevActiveShowtimes = hasValidPreviousPeriod
      ? prevPeriodShowtimes.filter((st) => !st.cancelledAt && st.lifecycleStatus !== 'CANCELLED')
      : [];
    const prevShowtimesCount = prevActiveShowtimes.length;
    const prevSeatStats = await this.computeShowtimeSeatStats(prevActiveShowtimes, roomMap, now);
    const prevBookedSeats = [...prevSeatStats.perShowtimeMap.values()].reduce((sum, info) => sum + info.bookedSeatsFromSeatDoc, 0);
    const prevSellableSeats = prevSeatStats.totalSellableSeats;
    const prevOccupancyRate =
      prevSellableSeats > 0
        ? Number(((prevBookedSeats / prevSellableSeats) * 100).toFixed(2))
        : 0;

    // Công suất ghế kỳ hiện tại (Mục VII & Final Validation Mục 1, 2, 4):
    // - Tách biệt rõ:
    //   + validTicketsSold: Số vé bán theo ngày phát sinh giao dịch trong kỳ (Booking.createdAt)
    //   + periodShowtimeBookedSeats: Số ghế đã đặt của các suất chiếu diễn ra trong kỳ (Showtime.startTime)
    //   + completedUnsoldSeats: Ghế trống của suất đã kết thúc / đang chiếu / đang dọn phòng (KHÔNG còn đặt được)
    //   + lockedUpcomingUnsoldSeats: Ghế trống của suất sắp chiếu nhưng bị Admin khóa (KHÔNG còn đặt được)
    //   + upcomingAvailableSeats: Ghế thực sự còn được phép đặt của các suất sắp chiếu hợp lệ (!isLocked, có ShowtimeSeat, chưa bắt đầu, chưa hủy, không BOOKED/HOLDING)
    const totalSellablePeriod = seatStats.totalSellableSeats;
    const totalHoldingPeriod = seatStats.totalHoldingSeats || 0;
    let completedSoldSeats = 0;
    let upcomingSoldSeats = 0;

    for (const st of activePeriodShowtimes) {
      const stId = String(st._id);
      const info = seatStats.perShowtimeMap.get(stId);
      const soldForSt = info?.bookedSeatsFromSeatDoc || 0;
      if (
        info?.lifecycle === 'COMPLETED' ||
        info?.lifecycle === 'NOW_SHOWING' ||
        info?.lifecycle === 'CLEANING'
      ) {
        completedSoldSeats += soldForSt;
      } else {
        upcomingSoldSeats += soldForSt;
      }
    }

    const periodShowtimeBookedSeats = completedSoldSeats + upcomingSoldSeats;
    const availableSeatsPeriod = Math.max(
      0,
      totalSellablePeriod - periodShowtimeBookedSeats - totalHoldingPeriod
    );
    const completedUnsoldSeats = Math.max(
      0,
      seatStats.totalCompletedSeats - completedSoldSeats - (seatStats.totalCompletedHoldingSeats || 0)
    );
    const lockedUpcomingUnsoldSeats = seatStats.totalLockedUpcomingUnsoldSeats;
    // Ghế thực sự còn được phép đặt: chỉ thuộc các suất sắp chiếu hợp lệ (!isLocked, có ShowtimeSeat, chưa bắt đầu, chưa hủy)
    const upcomingAvailableSeats = seatStats.totalImmediateWindowBookableSeats;

    // 3 Tỷ lệ công suất chuẩn hóa theo đúng mẫu số (Final Validation Mục 4):
    // (1) Tỷ lệ bán vé trên tổng ghế mở bán toàn kỳ
    const exactOccupancyRatio =
      totalSellablePeriod > 0 ? (periodShowtimeBookedSeats / totalSellablePeriod) * 100 : 0;
    const avgTicketSalesRate =
      totalSellablePeriod > 0
        ? Number(Math.min(100, exactOccupancyRatio).toFixed(2))
        : 0;
    // (2) Tỷ lệ lấp đầy của các suất đã/đang chiếu
    const completedOccupancyRate =
      seatStats.totalCompletedSeats > 0
        ? Number(
            Math.min(100, (completedSoldSeats / seatStats.totalCompletedSeats) * 100).toFixed(2)
          )
        : 0;
    // (3) Tỷ lệ đặt trước của các suất sắp chiếu
    const upcomingOccupancyRate =
      seatStats.totalUpcomingSeats > 0
        ? Number(
            Math.min(100, (upcomingSoldSeats / seatStats.totalUpcomingSeats) * 100).toFixed(2)
          )
        : 0;

    // Chi phí & Lợi nhuận kỳ hiện tại
    const hasExpenseData = currentExpenses.length > 0;
    const totalExpenses = currentExpenses.reduce((sum, expense) => sum + expense.amount, 0);

    const prevTotalExpenses = hasValidPreviousPeriod && prevExpenses.length
      ? prevExpenses.reduce((sum, e) => sum + Number(e.amount || 0), 0)
      : null;

    // Tạm tính từ chứng từ đã ghi nhận. Cờ hasExpenseData dùng để hiện cảnh báo.
    const profitKnown = hasExpenseData;
    const profit = hasExpenseData ? netRevenue - totalExpenses : null;
    const prevProfit = hasValidPreviousPeriod && prevExpenses.length ? prevNetRevenue - prevTotalExpenses : null;

    const profitMargin =
      profit !== null && netRevenue > 0
        ? Number(((profit / netRevenue) * 100).toFixed(1))
        : null;

    const profitStatus = profitStatusFor(profit);

    const profitStatusLabel = profitLabel(profit, planned);

    // So sánh với kỳ trước; giá trị tăng trưởng null khi mẫu số bằng 0.
    const revenueGrowth = calculateGrowth(netRevenue, prevNetRevenue, hasValidPreviousPeriod);
    const ticketsGrowth = calculateGrowth(validTicketsSold, prevTicketsSold, hasValidPreviousPeriod);
    const showtimesGrowth = calculateGrowth(
      totalActiveShowtimesCount,
      prevShowtimesCount,
      hasValidPreviousPeriod
    );
    const occupancyGrowth = calculateGrowth(
      avgTicketSalesRate,
      prevOccupancyRate,
      hasValidPreviousPeriod
    );
    const expensesGrowth = calculateGrowth(
      totalExpenses,
      prevTotalExpenses,
      hasValidPreviousPeriod && hasExpenseData
    );
    const profitGrowth =
      hasValidPreviousPeriod && profitKnown && prevProfit !== null && prevProfit !== 0
        ? calculateGrowth(profit, prevProfit, hasValidPreviousPeriod)
        : null;

    const bookingCustomersCount = customerSet.size;
    const prevBookingCustomersCount = prevCustomerSet.size;
    const customersGrowth = calculateGrowth(
      bookingCustomersCount,
      prevBookingCustomersCount,
      hasValidPreviousPeriod
    );

    const totalCalendarDaysInPeriod = Math.max(
      1,
      Math.round(((chartEnd || end).getTime() - start.getTime()) / (24 * 60 * 60 * 1000))
    );
    const screenedShowtimes = activePeriodShowtimes.filter(
      (slot) => seatStats.perShowtimeMap.get(String(slot._id))?.lifecycle !== 'UPCOMING'
    );
    const showtimeRevenue = (slots) => slots.reduce(
      (sum, slot) => sum + (showtimeRevenueMap.get(String(slot._id)) || 0), 0
    );
    const avgRevenuePerShowtime = totalActiveShowtimesCount
      ? Math.round(showtimeRevenue(activePeriodShowtimes) / totalActiveShowtimesCount) : 0;
    const avgRevenuePerScreenedShowtime = screenedShowtimes.length
      ? Math.round(showtimeRevenue(screenedShowtimes) / screenedShowtimes.length) : 0;
    const avgRevenuePerDay = Math.round(netRevenue / totalCalendarDaysInPeriod);

    // Cấu hình phòng lấy từ danh mục; bộ lọc phim/suất mới cần tra lịch trong kỳ.
    const relevantRoomIds = new Set(activePeriodShowtimes.map(slot => String(slot.roomId?._id || slot.roomId)));
    const { cinemaId: cinemaScope, roomId: roomScope, movieId: movieScope, _id: showtimeScope, roomName } = showtimeFilterMatch;
    const scopedRooms = allRooms.filter(room =>
      (!cinemaScope || String(room.cinemaId) === String(cinemaScope)) &&
      (!roomScope || roomScope.$in.some(id => String(id) === String(room._id))) &&
      (!(movieScope || showtimeScope || roomName) || relevantRoomIds.has(String(room._id)))
    );
    const activePhysicalRooms = scopedRooms.filter(room => room.status !== 'MAINTENANCE');
    const physicalRoomsCount = scopedRooms.length;
    const totalPhysicalSeats = scopedRooms.reduce((total, room) => total + Number(room.totalSeats || 0), 0);
    const roomBreakdownMap = new Map();
    for (const r of scopedRooms) {
      roomBreakdownMap.set(String(r._id), {
        roomId: String(r._id),
        roomNumber: r.roomNumber,
        roomName: r.name,
        shortName: r.shortName,
        roomType: r.roomType,
        physicalSeats: Number(r.totalSeats || 0),
        status: r.status,
        showtimesCount: 0,
        completedShowtimesCount: 0,
        upcomingShowtimesCount: 0,
        nowShowingShowtimesCount: 0,
        cleaningShowtimesCount: 0,
        totalSellableSeats: 0,
        soldSeats: 0,
        holdingSeats: 0,
        bookableAvailableSeats: 0,
        unsoldSeats: 0,
        occupancyRate: 0,
        revenue: 0,
        revenueFormatted: '0 đ',
      });
    }

    const roomTypeBreakdownMap = {
      'IMAX Laser': {
        roomType: 'IMAX Laser',
        roomsCount: scopedRooms.filter((r) => r.roomType === 'IMAX Laser').length,
        physicalSeats: scopedRooms
          .filter((r) => r.roomType === 'IMAX Laser')
          .reduce((s, r) => s + Number(r.totalSeats || 0), 0),
        showtimesCount: 0,
        totalSellableSeats: 0,
        soldSeats: 0,
        holdingSeats: 0,
        bookableAvailableSeats: 0,
        unsoldSeats: 0,
        occupancyRate: 0,
        revenue: 0,
      },
      'Dolby Atmos': {
        roomType: 'Dolby Atmos',
        roomsCount: scopedRooms.filter((r) => r.roomType === 'Dolby Atmos').length,
        physicalSeats: scopedRooms
          .filter((r) => r.roomType === 'Dolby Atmos')
          .reduce((s, r) => s + Number(r.totalSeats || 0), 0),
        showtimesCount: 0,
        totalSellableSeats: 0,
        soldSeats: 0,
        holdingSeats: 0,
        bookableAvailableSeats: 0,
        unsoldSeats: 0,
        occupancyRate: 0,
        revenue: 0,
      },
      'Gold Class': {
        roomType: 'Gold Class',
        roomsCount: scopedRooms.filter((r) => r.roomType === 'Gold Class').length,
        physicalSeats: scopedRooms
          .filter((r) => r.roomType === 'Gold Class')
          .reduce((s, r) => s + Number(r.totalSeats || 0), 0),
        showtimesCount: 0,
        totalSellableSeats: 0,
        soldSeats: 0,
        holdingSeats: 0,
        bookableAvailableSeats: 0,
        unsoldSeats: 0,
        occupancyRate: 0,
        revenue: 0,
      },
    };

    for (const st of activePeriodShowtimes) {
      const stId = String(st._id);
      const rId = String(st.roomId?._id || st.roomId || '');
      const seatInfo = seatStats.perShowtimeMap.get(stId);
      const stCap = seatInfo?.totalSeats || 0;
      const stSold = seatInfo?.bookedSeatsFromSeatDoc || 0;
      const stHold = seatInfo?.holdingSeats || 0;
      const stRev = showtimeRevenueMap.get(stId) || 0;

      const rEntry = roomBreakdownMap.get(rId);
      if (rEntry) {
        rEntry.showtimesCount += 1;
        const counters = {
          COMPLETED: 'completedShowtimesCount', NOW_SHOWING: 'nowShowingShowtimesCount',
          CLEANING: 'cleaningShowtimesCount', UPCOMING: 'upcomingShowtimesCount',
        };
        rEntry[counters[seatInfo.lifecycle]] += 1;
        rEntry.totalSellableSeats += stCap;
        rEntry.soldSeats += stSold;
        rEntry.holdingSeats += stHold;
        rEntry.bookableAvailableSeats += seatInfo?.bookableAvailableSeats || 0;
        rEntry.unopenedSeats = (rEntry.unopenedSeats || 0) + (seatInfo?.unopenedSeats || 0);
        rEntry.revenue += stRev;
      }

      const rType = rEntry?.roomType || st.roomId?.roomType;
      if (roomTypeBreakdownMap[rType]) {
        roomTypeBreakdownMap[rType].showtimesCount += 1;
        roomTypeBreakdownMap[rType].totalSellableSeats += stCap;
        roomTypeBreakdownMap[rType].soldSeats += stSold;
        roomTypeBreakdownMap[rType].holdingSeats += stHold;
        roomTypeBreakdownMap[rType].bookableAvailableSeats += seatInfo?.bookableAvailableSeats || 0;
        roomTypeBreakdownMap[rType].unopenedSeats = (roomTypeBreakdownMap[rType].unopenedSeats || 0) + (seatInfo?.unopenedSeats || 0);
        roomTypeBreakdownMap[rType].revenue += stRev;
      }
    }

    const roomOccupancyBreakdown = Array.from(roomBreakdownMap.values()).map((r) => {
      const unsold = Math.max(0, r.totalSellableSeats - r.soldSeats - r.holdingSeats);
      const occ =
        r.totalSellableSeats > 0
          ? Number(Math.min(100, (r.soldSeats / r.totalSellableSeats) * 100).toFixed(2))
          : 0;
      return {
        ...r,
        unsoldSeats: unsold,
        closedUnsoldSeats: Math.max(0, unsold - r.bookableAvailableSeats - (r.unopenedSeats || 0)),
        occupancyRate: occ,
        revenueFormatted: formatCurrency(r.revenue),
      };
    });

    const roomTypeBreakdown = Object.values(roomTypeBreakdownMap).map((rt) => {
      const unsold = Math.max(0, rt.totalSellableSeats - rt.soldSeats - rt.holdingSeats);
      const occ =
        rt.totalSellableSeats > 0
          ? Number(Math.min(100, (rt.soldSeats / rt.totalSellableSeats) * 100).toFixed(2))
          : 0;
      const revShare =
        netRevenue > 0 ? Number(((rt.revenue / netRevenue) * 100).toFixed(1)) : 0;
      return {
        ...rt,
        unsoldSeats: unsold,
        closedUnsoldSeats: Math.max(0, unsold - rt.bookableAvailableSeats - (rt.unopenedSeats || 0)),
        occupancyRate: occ,
        revenueSharePercent: revShare,
        revenueFormatted: formatCurrency(rt.revenue),
      };
    });

    // Chuỗi dữ liệu biểu đồ theo ngày trong kỳ (Asia/Ho_Chi_Minh)
    const revenueTrendMap = Object.create(null);
    const startParts = getVietnamParts(start);
    const endParts = getVietnamParts(financeMode ? expenseChartEnd(chartEnd || end, currentExpenses) : chartEnd || end);
    let cursorMs = makeVietnamDate(startParts.year, startParts.month, startParts.day, 0, 0, 0, 0).getTime();
    const endDayMs = makeVietnamDate(endParts.year, endParts.month, endParts.day, 0, 0, 0, 0).getTime();

    while (cursorMs <= endDayMs) {
      const cDate = new Date(cursorMs);
      const dayKey = formatVietnamDateKey(cDate, 'DD/MM');
      const fullDateKey = formatVietnamDateKey(cDate, 'DD/MM/YYYY');
      revenueTrendMap[fullDateKey] = {
        date: dayKey,
        fullDate: fullDateKey,
        rawDate: cDate,
        ticketRevenue: 0,
        concessionRevenue: 0,
        netRevenue: 0,
        verifiedRevenue: 0,
        simulatedRevenue: 0,
        tickets: 0,
        orders: 0,
        showtimesCount: 0,
        sellableSeats: 0,
        bookedSeats: 0,
        occupancyRate: 0,
        expense: 0,
        hasExpenseData: false,
        profit: null,
      };
      cursorMs += 24 * 60 * 60 * 1000;
    }

    currentBookings.forEach((b) => {
      const fullKey = formatVietnamDateKey(b.createdAt, 'DD/MM/YYYY');
      if (revenueTrendMap[fullKey]) {
        const split = this.resolveBookingSplit(b);
        revenueTrendMap[fullKey].ticketRevenue += split.ticketRev;
        revenueTrendMap[fullKey].concessionRevenue += split.concessionRev;
        revenueTrendMap[fullKey].netRevenue += recognizedRevenue(b);
        revenueTrendMap[fullKey][b.paymentStatus === 'SIMULATED' ? 'simulatedRevenue' : 'verifiedRevenue'] += recognizedRevenue(b);
        revenueTrendMap[fullKey].tickets += countSeatsFromString(b.seats);
        revenueTrendMap[fullKey].orders += 1;
      }
    });

    activePeriodShowtimes.forEach((st) => {
      const fullKey = formatVietnamDateKey(st.startTime, 'DD/MM/YYYY');
      if (revenueTrendMap[fullKey]) {
        const seatInfo = seatStats.perShowtimeMap.get(String(st._id));
        revenueTrendMap[fullKey].showtimesCount += 1;
        revenueTrendMap[fullKey].sellableSeats += seatInfo?.totalSeats || 0;
        revenueTrendMap[fullKey].bookedSeats += seatInfo?.bookedSeatsFromSeatDoc || 0;
      }
    });

    currentExpenses.forEach((e) => {
      const fullKey = formatVietnamDateKey(e.date, 'DD/MM/YYYY');
      if (revenueTrendMap[fullKey]) {
        revenueTrendMap[fullKey].expense += Number(e.amount || 0);
        revenueTrendMap[fullKey].hasExpenseData = true;
      }
    });

    Object.values(revenueTrendMap).forEach((d) => {
      d.profit = d.hasExpenseData ? d.netRevenue - d.expense : null;
      d.occupancyRate =
        d.sellableSeats > 0
          ? Number(Math.min(100, (d.bookedSeats / d.sellableSeats) * 100).toFixed(2))
          : 0;
    });

    const revenueChartData = Object.values(revenueTrendMap).map((day) => (financeMode ? businessDate(day.rawDate) > businessDate(now) : start > now)
      ? { ...day, status: 'FUTURE', netRevenue: null, ticketRevenue: null, concessionRevenue: null, verifiedRevenue: null, simulatedRevenue: null }
      : { ...day, unclassifiedRevenue: day.netRevenue - day.ticketRevenue - day.concessionRevenue });

    // Thống kê các bộ phim thực sự có hoạt động trong kỳ (KHÔNG dùng dữ liệu tĩnh m.stats từ Movie model!)
    const movieStatsMap = {};
    for (const mv of activeMoviesDocsInPeriod) {
      const mId = String(mv._id);
      movieStatsMap[mId] = {
        movieId: mId,
        id: mId,
        title: mv.title || 'Phim rạp',
        poster: mv.posterUrl || mv.poster || '',
        genre: mv.genre || '',
        status: mv.status,
        revenue: 0,
        ticketRevenue: 0,
        concessionRevenue: 0,
        tickets: 0,
        bookingsCount: 0,
        showtimesCount: 0,
        totalSellableSeats: 0,
        occupancyRate: 0,
      };
    }

    activePeriodShowtimes.forEach((st) => {
      const mv = st.movieId;
      if (!mv) return;
      const mId = String(mv._id || mv);
      if (!movieStatsMap[mId]) {
        movieStatsMap[mId] = {
          movieId: mId,
          id: mId,
          title: mv.title || 'Phim rạp',
          poster: mv.posterUrl || mv.poster || '',
          genre: mv.genre || '',
          status: mv.status,
          revenue: 0,
          ticketRevenue: 0,
          concessionRevenue: 0,
          tickets: 0,
          bookingsCount: 0,
          showtimesCount: 0,
          totalSellableSeats: 0,
          occupancyRate: 0,
        };
      }
      const seatInfo = seatStats.perShowtimeMap.get(String(st._id));
      movieStatsMap[mId].showtimesCount += 1;
      movieStatsMap[mId].totalSellableSeats += seatInfo?.totalSeats || 0;
      movieStatsMap[mId].bookedSeats = (movieStatsMap[mId].bookedSeats || 0) + (seatInfo?.bookedSeatsFromSeatDoc || 0);
    });

    currentBookings.forEach((b) => {
      const mv = b.showtimeId?.movieId;
      if (!mv) return;
      const mId = String(mv._id || mv);
      if (!movieStatsMap[mId]) {
        movieStatsMap[mId] = {
          movieId: mId,
          id: mId,
          title: mv.title || 'Phim rạp',
          poster: mv.posterUrl || mv.poster || '',
          genre: mv.genre || '',
          status: mv.status,
          revenue: 0,
          ticketRevenue: 0,
          concessionRevenue: 0,
          tickets: 0,
          bookingsCount: 0,
          showtimesCount: 0,
          totalSellableSeats: 0,
          occupancyRate: 0,
        };
      }
      const split = this.resolveBookingSplit(b);
      movieStatsMap[mId].revenue += recognizedRevenue(b);
      movieStatsMap[mId].ticketRevenue += split.ticketRev;
      movieStatsMap[mId].concessionRevenue += split.concessionRev;
      movieStatsMap[mId].tickets += countSeatsFromString(b.seats);
      movieStatsMap[mId].bookingsCount += 1;
    });

    Object.values(movieStatsMap).forEach((m) => {
      m.occupancyRate =
        m.totalSellableSeats > 0
          ? Number(Math.min(100, ((m.bookedSeats || 0) / m.totalSellableSeats) * 100).toFixed(2))
          : 0;
    });

    const allPeriodMovies = Object.values(movieStatsMap).sort(
      (a, b) =>
        b.revenue - a.revenue ||
        b.tickets - a.tickets ||
        b.showtimesCount - a.showtimesCount ||
        a.title.localeCompare(b.title)
    );

    const topRevenueMovies = allPeriodMovies.filter(movie => movie.showtimesCount > 0).slice(0, 5);
    const topTicketsMovies = allPeriodMovies.filter((movie) => movie.tickets > 0)
      .sort(
        (a, b) =>
          b.tickets - a.tickets ||
          b.occupancyRate - a.occupancyRate ||
          b.showtimesCount - a.showtimesCount
      )
      .slice(0, 5);

    // Phân tích theo khung giờ chiếu (Time Slot Performance)
    const timeSlotBuckets = [
      { key: 'EARLY_MORNING', slot: '02:00 - 08:00', minHour: 2, maxHour: 8,
        showtimesCount: 0, sellableSeats: 0, tickets: 0, bookings: 0, revenue: 0 },
      {
        key: 'MORNING',
        slot: '08:00 - 12:00 (Sáng)',
        minHour: 8,
        maxHour: 12,
        showtimesCount: 0,
        sellableSeats: 0,
        tickets: 0,
        bookings: 0,
        revenue: 0,
      },
      {
        key: 'AFTERNOON',
        slot: '12:00 - 17:00 (Chiều)',
        minHour: 12,
        maxHour: 17,
        showtimesCount: 0,
        sellableSeats: 0,
        tickets: 0,
        bookings: 0,
        revenue: 0,
      },
      {
        key: 'PRIME_EVENING',
        slot: '17:00 - 21:00 (Giờ vàng tối)',
        minHour: 17,
        maxHour: 21,
        showtimesCount: 0,
        sellableSeats: 0,
        tickets: 0,
        bookings: 0,
        revenue: 0,
      },
      {
        key: 'LATE_NIGHT',
        slot: '21:00 - 02:00 (Đêm khuya)',
        minHour: 21,
        maxHour: 26,
        showtimesCount: 0,
        sellableSeats: 0,
        tickets: 0,
        bookings: 0,
        revenue: 0,
      },
    ];

    const findBucketForDate = (dt) => {
      const { hour } = getVietnamParts(dt);
      const normHour = hour < 2 ? hour + 24 : hour;
      return (
        timeSlotBuckets.find((b) => normHour >= b.minHour && normHour < b.maxHour) ||
        timeSlotBuckets[timeSlotBuckets.length - 1]
      );
    };

    activePeriodShowtimes.forEach((st) => {
      const bucket = findBucketForDate(st.startTime);
      const seatInfo = seatStats.perShowtimeMap.get(String(st._id));
      bucket.showtimesCount += 1;
      bucket.sellableSeats += seatInfo?.totalSeats || 0;
    });

    activePeriodShowtimes.forEach((st) => {
      const bucket = findBucketForDate(st.startTime);
      const id = String(st._id);
      bucket.tickets += seatStats.perShowtimeMap.get(id)?.bookedSeatsFromSeatDoc || 0;
      bucket.revenue += showtimeRevenueMap.get(id) || 0;
      bucket.bookings += showtimeOrderCount.get(id) || 0;
    });

    const peakHours = timeSlotBuckets.map((b) => ({
      ...b,
      occupancyRate:
        b.sellableSeats > 0
          ? Number(Math.min(100, (b.tickets / b.sellableSeats) * 100).toFixed(2))
          : 0,
      revenueFormatted: formatCurrency(b.revenue),
    }));

    // Suất chiếu sắp diễn ra & Đặt vé gần đây
    const upcomingShowtimes = await Showtime.find({
      ...showtimeFilterMatch,
      cancelledAt: null,
      lifecycleStatus: { $ne: 'CANCELLED' },
      startTime: { $gte: now },
    })
      .populate('movieId', 'title poster posterUrl')
      .populate('cinemaId', 'name')
      .populate('roomId', 'roomNumber name shortName roomType totalSeats')
      .sort({ startTime: 1 })
      .limit(6)
      .lean();

    const recentBookings = currentBookings.slice(0, 6);

    const summaryRows = await Booking.aggregate([
      {
        $match: {
          createdAt: { $gte: start, $lte: financialEnd },
          status: 'PAID',
          ...(filteredShowtimeIds !== null ? { showtimeId: { $in: filteredShowtimeIds } } : {}),
        },
      },
      { $group: { _id: { $ifNull: ['$paymentStatus', 'LEGACY_UNVERIFIED'] }, count: { $sum: 1 } } },
    ]);
    const paymentCounts = Object.fromEntries(summaryRows.map((entry) => [entry._id, entry.count]));

    const hasActivityInPeriod =
      totalActiveShowtimesCount > 0 ||
      currentBookings.length > 0 ||
      cancelledBookings.length > 0 ||
      currentExpenses.length > 0;

    const dbMode = process.env.DB_MODE === 'SANDBOX' ? 'SANDBOX' : 'LIVE';
    const isSimulatedMode = financeMode ? financeMode === 'SIMULATED'
      : process.env.PAYMENT_MODE === 'simulated' ||
        (simulatedRevenueTotal > 0 && verifiedRevenueTotal === 0) ||
        (paymentCounts.SIMULATED || 0) > (paymentCounts.VERIFIED || 0);

    return {
      timeRangeLabel: label,
      finance,
      financialPresentation: financialPresentation(financeMode),
      dbMode,
      databaseName: mongoose.connection?.name || 'movietix_db',
      wasClampedToOperationStart: false,
      isFirstOperatingMonth,
      hasValidPreviousPeriod,
      momComparisonNote,
      previousPeriodHasData: Boolean(prevBookings.length || prevActiveShowtimes.length || prevExpenses.length),
      schedulePolicyWarning,
      monthlyScheduledMoviesBreakdown,
      isSimulatedMode,
      revenueSourceBadge: verifiedRevenueTotal > 0 && simulatedRevenueTotal > 0
        ? 'Doanh thu xác minh và mô phỏng'
        : verifiedRevenueTotal > 0 ? 'Doanh thu xác minh'
        : simulatedRevenueTotal > 0 ? 'Doanh thu mô phỏng' : 'Chưa phát sinh doanh thu',
      crossPeriodReconciliation: {
        recognitionBasis: {
          paymentDateKnown: false,
          revenueBasis: 'TRANSACTION_DATE (Booking.createdAt)',
          capacityBasis: 'SHOWTIME_DATE (Showtime.startTime)',
        },
        transactionTicketsSoldInPeriod: validTicketsSold,
        showtimeBookedSeatsInPeriod: periodShowtimeBookedSeats,
        advanceTicketsBookedInPeriodForFutureShowtimes: crossPeriodAdvanceTicketsCount,
        advanceRevenueBookedInPeriodForFutureShowtimes: crossPeriodAdvanceRevenue,
        preBookedTicketsFromEarlierPeriodForPeriodShowtimes: preBookedFromEarlierPeriodTicketsCount,
        preBookedRevenueFromEarlierPeriodForPeriodShowtimes: preBookedFromEarlierPeriodRevenue,
      },
      filter: {
        timeRange,
        start,
        end,
        month: targetMonth,
        year: targetYear,
        movieId: filters.movieId || 'ALL',
        roomId: filters.roomId || filters.room || 'ALL',
        roomType: filters.roomType || 'ALL',
        showtimeId: filters.showtimeId || 'ALL',
      },
      periodMovies: allPeriodMovies,
      hasActivityInPeriod,
      paymentCounts,
      revenueSplitByPaymentStatus: {
        verifiedRevenue: verifiedRevenueTotal,
        verifiedRevenueFormatted: formatExactCurrency(verifiedRevenueTotal),
        simulatedRevenue: simulatedRevenueTotal,
        simulatedRevenueFormatted: formatExactCurrency(simulatedRevenueTotal),
      },
      profitKnown,
      profitBasis: planned ? 'PLANNED_EXPENSES_ONLY' : 'RECORDED_EXPENSES_ONLY',
      unallocatedExpenses: currentExpenses.reduce((sum, expense) => sum + expense.unallocatedAmount, 0),
      hasExpenseData,
      cinemaCapacity: {
        physicalRoomsCount,
        activePhysicalRoomsCount: activePhysicalRooms.length,
        seatsPerRoom: physicalRoomsCount ? totalPhysicalSeats / physicalRoomsCount : 0,
        totalPhysicalSeats,
        periodActiveShowtimesCount: totalActiveShowtimesCount,
        periodCompletedShowtimesCount: completedShowtimesCount,
        periodNowShowingShowtimesCount: nowShowingShowtimesCount,
        periodCleaningShowtimesCount: cleaningShowtimesCount,
        periodUpcomingShowtimesCount: upcomingShowtimesCount,
        periodLockedUpcomingShowtimesCount: lockedUpcomingShowtimesCount,
        periodCancelledShowtimesCount: cancelledShowtimesCount,
        periodSellableSeats: totalSellablePeriod,
        periodSoldSeats: periodShowtimeBookedSeats,
        transactionTicketsSold: validTicketsSold,
        periodHoldingSeats: totalHoldingPeriod,
        periodUnsoldSeats: availableSeatsPeriod,
        closedUnsoldSeats: Math.max(0, availableSeatsPeriod - upcomingAvailableSeats - seatStats.totalBeyondWindowBookableSeats),
        completedSellableSeats: seatStats.totalCompletedSeats,
        completedSoldSeats,
        completedUnsoldSeats,
        completedOccupancyRate,
        upcomingSellableSeats: seatStats.totalUpcomingSeats,
        upcomingSoldSeats,
        upcomingAvailableSeats,
        upcomingOccupancyRate,
        lockedUpcomingSellableSeats: seatStats.totalLockedUpcomingSeats || 0,
        lockedUpcomingUnsoldSeats,
        immediateWindowBookableSeats: seatStats.totalImmediateWindowBookableSeats || 0,
        beyondWindowBookableSeats: seatStats.totalBeyondWindowBookableSeats || 0,
        missingSeatShowtimesCount: seatStats.missingSeatShowtimesCount,
      },
      momComparison: {
        previousPeriodLabel: prevLabel || 'Tháng đầu vận hành',
        hasValidPreviousPeriod,
        isFirstOperatingMonth,
        note: momComparisonNote,
        revenue: { current: netRevenue, previous: prevNetRevenue, growth: revenueGrowth },
        tickets: { current: validTicketsSold, previous: prevTicketsSold, growth: ticketsGrowth },
        showtimes: {
          current: totalActiveShowtimesCount,
          previous: prevShowtimesCount,
          growth: showtimesGrowth,
        },
        occupancyRate: {
          current: avgTicketSalesRate,
          previous: prevOccupancyRate,
          growth: occupancyGrowth,
        },
        expenses: { current: hasExpenseData ? totalExpenses : null, previous: prevTotalExpenses, growth: expensesGrowth },
        profit: { current: profit, previous: prevProfit, growth: profitGrowth },
      },
      kpis: {
        netRevenue: {
          value: netRevenue,
          formatted: formatCompactCurrency(netRevenue),
          exactFormatted: formatExactCurrency(netRevenue),
          ticketRevenue: totalTicketRevenue,
          ticketRevenueFormatted: formatExactCurrency(totalTicketRevenue),
          concessionRevenue: totalConcessionRevenue,
          concessionRevenueFormatted: formatExactCurrency(totalConcessionRevenue),
          verifiedRevenue: verifiedRevenueTotal,
          simulatedRevenue: simulatedRevenueTotal,
          grossRevenue: totalGrossRevenue,
          discountAmount: totalDiscountAmount,
          unclassifiedRevenue: netRevenue - totalTicketRevenue - totalConcessionRevenue,
          revenueSplitWarning: netRevenue !== totalTicketRevenue + totalConcessionRevenue ? 'INCOMPLETE_PRICE_SNAPSHOT' : null,
          ...refunds,
          refundedAmount: totalRefunded,
          growth: revenueGrowth,
          subtitle: !hasValidPreviousPeriod ? 'Tháng đầu vận hành' : undefined,
          title: financialPresentation(financeMode).revenueLabel,
          tooltip: `Vé: ${formatExactCurrency(totalTicketRevenue)} • Bắp nước: ${formatExactCurrency(totalConcessionRevenue)} • Hoàn tiền: ${formatExactCurrency(totalRefunded)}`,
        },
        // 2. Doanh thu vé
        ticketRevenue: {
          value: totalTicketRevenue,
          formatted: formatCompactCurrency(totalTicketRevenue),
          exactFormatted: formatExactCurrency(totalTicketRevenue),
          title: 'Doanh thu bán vé',
        },
        // 3. Doanh thu bắp nước
        concessionRevenue: {
          value: totalConcessionRevenue,
          formatted: formatCompactCurrency(totalConcessionRevenue),
          exactFormatted: formatExactCurrency(totalConcessionRevenue),
          title: 'Doanh thu bắp nước',
        },
        // 4. Số vé hợp lệ đã bán
        validTicketsSold: {
          value: validTicketsSold,
          formatted: `${validTicketsSold.toLocaleString('vi-VN')} vé`,
          successfulOrders: currentBookings.length,
          cancelledOrders: cancelledOrdersCount,
          cancelledTickets: cancelledTicketsCount,
          growth: ticketsGrowth,
          subtitle: !hasValidPreviousPeriod ? 'Tháng đầu vận hành' : undefined,
          title: 'Vé hợp lệ đã bán',
          tooltip: `${currentBookings.length} đơn thành công (${validTicketsSold} vé) • ${cancelledOrdersCount} đơn hủy/hoàn (${cancelledTicketsCount} vé)`,
        },
        // 5. Số bộ phim có suất chiếu thực tế trong kỳ
        distinctMovies: {
          value: distinctMoviesCount,
          financialActivityMoviesCount: allPeriodMovies.filter((movie) => movie.bookingsCount > 0).length,
          screenedMoviesCount,
          formatted: `${distinctMoviesCount} phim`,
          growth: null,
          title: 'Phim có lịch chiếu',
          tooltip: `${distinctMoviesCount} bộ phim có suất chiếu trong kỳ (${screenedMoviesCount} phim đã/đang chiếu thực tế)`,
        },
        // 6. Số suất chiếu trong kỳ
        totalShowtimes: {
          value: totalActiveShowtimesCount,
          completedCount: completedShowtimesCount,
          nowShowingCount: nowShowingShowtimesCount,
          cleaningCount: cleaningShowtimesCount,
          upcomingCount: upcomingShowtimesCount,
          cancelledCount: cancelledShowtimesCount,
          formatted: `${totalActiveShowtimesCount.toLocaleString('vi-VN')} suất`,
          growth: showtimesGrowth,
          subtitle:
            cancelledShowtimesCount > 0
              ? `Đã loại trừ ${cancelledShowtimesCount} suất hủy`
              : !hasValidPreviousPeriod
              ? 'Tháng đầu vận hành'
              : undefined,
          title: 'Suất chiếu hoạt động',
          tooltip: `Đã chiếu: ${completedShowtimesCount} • Đang chiếu: ${nowShowingShowtimesCount} • Sắp chiếu: ${upcomingShowtimesCount} • Đã hủy: ${cancelledShowtimesCount}`,
        },
        // 7. Tổng chi phí
        totalExpenses: {
          value: totalExpenses,
          formatted: formatCompactCurrency(totalExpenses),
          exactFormatted: formatExactCurrency(totalExpenses),
          hasExpenseData,
          expenseRecordsCount: currentExpenses.length,
          growth: expensesGrowth,
          title: 'Tổng chi phí',
          tooltip: hasExpenseData
            ? `Tổng hợp từ ${currentExpenses.length} khoản chi phí thực tế trong kỳ`
            : 'Chưa có chứng từ chi phí nào được ghi nhận trong kỳ này',
        },
        // 8. Lợi nhuận & Biên lợi nhuận
        profit: {
          value: profit,
          formatted: profitKnown ? formatCompactCurrency(profit) : 'Chưa đủ dữ liệu',
          exactFormatted: profitKnown
            ? formatExactCurrency(profit)
            : 'Chưa ghi nhận chi phí trong kỳ',
          growth: profitGrowth,
          margin: profitMargin,
          profitMargin,
          roi: totalExpenses > 0 ? Number(((profit / totalExpenses) * 100).toFixed(1)) : null,
          status: profitStatus,
          statusLabel: profitStatusLabel,
          title: financialPresentation(financeMode).profitLabel,
          hasExpenseData,
          tooltip: hasExpenseData
            ? `Lợi nhuận = Doanh thu thuần (${formatExactCurrency(netRevenue)}) - Chi phí (${formatExactCurrency(totalExpenses)}), theo chi phí đã ghi nhận`
            : 'Chưa ghi nhận chi phí. Chưa đủ dữ liệu để tính lợi nhuận.',
        },
        // 9. Tỷ lệ bán vé / Công suất lấp đầy (phân biệt rõ 3 tỷ lệ theo mẫu số)
        ticketRate: {
          value: avgTicketSalesRate,
          formatted: `${avgTicketSalesRate}%`,
          overallOccupancyRate: avgTicketSalesRate,
          completedOccupancyRate,
          upcomingOccupancyRate,
          sold: periodShowtimeBookedSeats,
          transactionTicketsSold: validTicketsSold,
          holding: totalHoldingPeriod,
          available: availableSeatsPeriod,
          totalSellable: totalSellablePeriod,
          growth: occupancyGrowth,
          title: 'Tỷ lệ bán vé trên tổng ghế mở bán',
          tooltip: `Đã đặt ${periodShowtimeBookedSeats.toLocaleString('vi-VN')} / ${totalSellablePeriod.toLocaleString('vi-VN')} ghế mở bán trong kỳ • Suất đã chiếu: ${completedOccupancyRate}% • Suất sắp chiếu: ${upcomingOccupancyRate}%`,
        },
        // 10. Doanh thu trung bình / suất & / ngày
        averages: {
          showtimeRevenueBasis: 'SHOWTIME_START_TIME',
          avgRevenuePerShowtime,
          avgRevenuePerShowtimeFormatted: formatExactCurrency(avgRevenuePerShowtime),
          avgRevenuePerScreenedShowtime,
          avgRevenuePerScreenedShowtimeFormatted: formatExactCurrency(
            avgRevenuePerScreenedShowtime
          ),
          avgRevenuePerDay,
          avgRevenuePerDayFormatted: formatExactCurrency(avgRevenuePerDay),
        },
        // Tương thích ngược
        bookedSeats: {
          value: periodShowtimeBookedSeats,
          formatted: `${periodShowtimeBookedSeats.toLocaleString('vi-VN')} ghế`,
          growth: calculateGrowth(periodShowtimeBookedSeats, prevBookedSeats, hasValidPreviousPeriod),
          title: 'Ghế đã đặt của suất trong kỳ',
          tooltip: `Số ghế đã đặt trên tổng ${totalSellablePeriod.toLocaleString('vi-VN')} ghế mở bán của các suất chiếu trong kỳ`,
        },
        availableSeats: {
          value: availableSeatsPeriod,
          formatted: `${availableSeatsPeriod.toLocaleString('vi-VN')} ghế`,
          growth: null,
          title: 'Ghế trống vật lý trong kỳ',
          tooltip: `Đã chiếu không bán được: ${completedUnsoldSeats.toLocaleString('vi-VN')} ghế • Sắp chiếu thực sự còn đặt được: ${upcomingAvailableSeats.toLocaleString('vi-VN')} ghế${lockedUpcomingUnsoldSeats > 0 ? ` • Suất tạm khóa: ${lockedUpcomingUnsoldSeats.toLocaleString('vi-VN')} ghế` : ''}`,
        },
        bookedCustomers: {
          value: bookingCustomersCount,
          formatted: `${bookingCustomersCount.toLocaleString('vi-VN')} khách`,
          growth: customersGrowth,
          title: 'Khách hàng đặt vé',
          tooltip: 'Tổng số khách hàng thanh toán vé thành công trong kỳ',
        },
        totalCustomers: {
          value: bookingCustomersCount,
          formatted: `${bookingCustomersCount.toLocaleString('vi-VN')} khách`,
          growth: customersGrowth,
          title: 'Khách hàng đặt vé',
        },
        nowShowingMovies: {
          value: distinctMoviesCount,
          formatted: `${distinctMoviesCount} phim`,
          growth: null,
          title: 'Phim có lịch chiếu',
        },
      },
      occupancy: {
        totalSellable: totalSellablePeriod,
        booked: periodShowtimeBookedSeats,
        transactionTicketsSold: validTicketsSold,
        holding: totalHoldingPeriod,
        available: availableSeatsPeriod,
        completedSellableSeats: seatStats.totalCompletedSeats,
        completedSoldSeats,
        completedUnsoldSeats,
        completedOccupancyRate,
        upcomingSellableSeats: seatStats.totalUpcomingSeats,
        upcomingSoldSeats,
        upcomingAvailableSeats,
        upcomingOccupancyRate,
        lockedUpcomingSellableSeats: seatStats.totalLockedUpcomingSeats || 0,
        lockedUpcomingUnsoldSeats,
        immediateWindowBookableSeats: seatStats.totalImmediateWindowBookableSeats || 0,
        beyondWindowBookableSeats: seatStats.totalBeyondWindowBookableSeats || 0,
        rate: avgTicketSalesRate,
        overallOccupancyRate: avgTicketSalesRate,
        exactRate: exactOccupancyRatio,
        roomCount: physicalRoomsCount,
        activeRoomCount: activePhysicalRooms.length,
        seatsPerRoom: physicalRoomsCount ? totalPhysicalSeats / physicalRoomsCount : 0,
        totalPhysicalSeats,
        activeShowtimesCount: totalActiveShowtimesCount,
        completedShowtimesCount,
        nowShowingShowtimesCount,
        cleaningShowtimesCount,
        upcomingShowtimesCount,
        lockedUpcomingShowtimesCount,
        cancelledShowtimesCount,
        missingSeatShowtimesCount: seatStats.missingSeatShowtimesCount,
      },
      roomOccupancyBreakdown,
      missingRoomShowtimesCount: activePeriodShowtimes.filter((slot) => !slot.roomId).length,
      roomTypeBreakdown,
      revenueChartData,
      topRevenueMovies,
      topTicketsMovies,
      peakHours,
      upcomingShowtimes: upcomingShowtimes.map((st) => ({
        id: st._id,
        movieTitle: st.movieId?.title || 'Phim rạp',
        poster: st.movieId?.posterUrl || st.movieId?.poster || '',
        cinemaName: st.cinemaId?.name || "D'AVENOR Thanh Khê Plaza",
        roomId: st.roomId?._id || st.roomId || null,
        roomName: st.roomId?.name || st.roomName,
        roomType: st.roomId?.roomType || null,
        startTime: st.startTime,
        price: st.price,
      })),
      recentBookings: recentBookings.map((b) => ({
        id: b._id,
        bookingCode: b.bookingCode,
        customerName: b.customerName,
        movieTitle: b.showtimeId?.movieId?.title || 'Phim rạp',
        seats: b.seats,
        totalAmount: b.totalAmount,
        paymentMethod: b.paymentMethod,
        createdAt: b.createdAt,
      })),
    };
  }

  /**
   * 2. TAB DOANH THU & CHI PHÍ - LỢI NHUẬN (REVENUE, COST & PROFITABILITY ANALYTICS)
   */
  async getRevenueStats(filters = {}) {
    const financeMode = selectedFinanceMode(filters);
    const planned = financeMode === 'SIMULATED';
    const {
      timeRange = 'this_month',
    } = filters;

    const parsedDate = this.resolvePeriodFilter(filters);
    const financialEnd = new Date(Math.min(+parsedDate.end, Date.now()));
    const {
      start,
      end,
      chartEnd,
      showtimeEnd,
      label,
      month: targetMonth,
      year: targetYear,
    } = parsedDate;

    const allRooms = await Room.find({}).sort({ roomNumber: 1 }).lean();
    const roomMap = new Map(allRooms.map((r) => [String(r._id), r]));
    const { match: showtimeFilterMatch } = await this.buildShowtimeFilter(
      filters,
      allRooms
    );

    const hasEntityFilter = Object.keys(showtimeFilterMatch).length > 0;
    let filteredShowtimeIds = null;
    if (hasEntityFilter) {
      const matchedShowtimes = await Showtime.find(showtimeFilterMatch).select('_id').lean();
      filteredShowtimeIds = matchedShowtimes.map((s) => s._id);
    }

    const bookingMatch = {
      createdAt: { $gte: start, $lte: financialEnd },
      status: 'PAID',
      paymentStatus: validPayments,
    };
    const cancelledMatch = {
      status: 'CANCELLED',
      createdAt: { $gte: start, $lte: financialEnd },
      ...(financeMode && { paymentStatus: financeMode }),
    };
    if (filteredShowtimeIds !== null) {
      bookingMatch.showtimeId = { $in: filteredShowtimeIds };
      cancelledMatch.showtimeId = { $in: filteredShowtimeIds };
    }

    const periodShowtimeQuery = {
      ...showtimeFilterMatch,
      cancelledAt: null,
      lifecycleStatus: { $ne: 'CANCELLED' },
      startTime: { $gte: start, $lte: showtimeEnd || end },
    };

    const [periodBookings, cancelledBookings, actualAllocation, plannedAllocation, periodShowtimes] = await Promise.all([
      Booking.find(bookingMatch)
        .populate({
          path: 'showtimeId',
          populate: [
            { path: 'movieId', select: 'title poster posterUrl duration genre status' },
            { path: 'cinemaId', select: 'name city' },
            { path: 'roomId', select: 'roomNumber name shortName roomType totalSeats' },
          ],
        })
        .sort({ createdAt: -1 })
        .lean(),
      Booking.find(cancelledMatch)
        .populate({
          path: 'showtimeId',
          populate: { path: 'movieId', select: 'title poster posterUrl duration genre' },
        })
        .lean(),
      this.loadExpenseAllocation({ start, end }),
      financeMode ? this.loadExpenseAllocation({ start, end, model: PlannedExpense }) : null,
      Showtime.find(periodShowtimeQuery)
        .populate('movieId', 'title poster posterUrl duration genre status')
        .populate('roomId', 'roomNumber name shortName roomType totalSeats')
        .lean(),
    ]);

    const periodAllocation = planned ? plannedAllocation : actualAllocation;
    const actualExpenses = this.scopeExpenses(actualAllocation, showtimeFilterMatch);
    const plannedExpenses = plannedAllocation ? this.scopeExpenses(plannedAllocation, showtimeFilterMatch) : [];
    const expenses = planned ? plannedExpenses : actualExpenses;
    const bookings = financeMode ? periodBookings.filter(booking => booking.paymentStatus === financeMode) : periodBookings;
    await attachBookingSales(periodBookings);
    const finance = financialSummary(financeMode, periodBookings, actualExpenses, plannedExpenses);
    const { movies: activeMoviesDocsInPeriod, schedulePolicyWarning } =
      await this.resolveActiveMoviesInPeriod({
        periodShowtimes,
        periodBookings: bookings,
        cancelledBookings,
        periodExpenses: expenses,
      });

    let grossRevenue = 0;
    let totalDiscountAmount = 0;
    let verifiedRevenueTotal = 0;
    let simulatedRevenueTotal = 0;
    let ticketRevenue = 0;
    let concessionRevenue = 0;
    let totalTickets = 0;
    const paymentMethodsMap = { MOMO: 0, VNPAY: 0, CASH: 0 };
    const simulatedByMethod = {};
    const paymentMethodsCount = { MOMO: 0, VNPAY: 0, CASH: 0 };
    const cinemaMap = {};
    const dailyMap = {};
    const movieProfitMap = {};

    const ensureMovieProfitEntry = (mv) => {
      if (!mv) return null;
      const mId = String(mv._id || mv);
      if (!movieProfitMap[mId]) {
        movieProfitMap[mId] = {
          movieId: mId,
          id: mId,
          title: mv.title || 'Phim rạp',
          poster: mv.posterUrl || mv.poster || '',
          genre: mv.genre || '',
          duration: Number(mv.duration || 120),
          showtimesCount: 0,
          screeningMinutes: 0,
          totalSellableSeats: 0,
          orders: 0,
          tickets: 0,
          grossRevenue: 0,
          discountAmount: 0,
          refundedAmount: 0,
          ticketRevenue: 0,
          concessionRevenue: 0,
          totalRevenue: 0,
          netRevenue: 0,
          licenseCost: 0,
          marketingCost: 0,
          directOtherCost: 0,
          directExpenses: 0,
          allocatedOperationalCost: 0,
          totalCost: 0,
          profit: null,
          profitMargin: null,
          roi: null,
          profitStatus: 'INSUFFICIENT_DATA',
          statusLabel: 'Chưa đủ dữ liệu tính lợi nhuận',
          hasExpenseData: false,
        };
      }
      return movieProfitMap[mId];
    };

    for (const mv of activeMoviesDocsInPeriod) {
      ensureMovieProfitEntry(mv);
    }

    const seatStats = await this.computeShowtimeSeatStats(periodShowtimes, roomMap);

    periodShowtimes.forEach((st) => {
      const entry = ensureMovieProfitEntry(st.movieId);
      if (!entry) return;
      const roomCap = seatStats.perShowtimeMap.get(String(st._id))?.totalSeats || 0;
      const dur = Number(st.movieId?.duration || 120);
      entry.showtimesCount += 1;
      entry.screeningMinutes += dur;
      entry.totalSellableSeats += roomCap;
    });

    bookings.forEach((b) => {
      const amount = recognizedRevenue(b);
      if (b.paymentStatus === 'VERIFIED') verifiedRevenueTotal += amount;
      else if (b.paymentStatus === 'SIMULATED') simulatedRevenueTotal += amount;

      const seatsCount = countSeatsFromString(b.seats);
      totalTickets += seatsCount;

      const split = this.resolveBookingSplit(b);
      ticketRevenue += split.ticketRev;
      concessionRevenue += split.concessionRev;
      totalDiscountAmount += split.discountAmount;
      grossRevenue += split.grossAmount;

      const method = b.paymentMethod || 'UNKNOWN';
      paymentMethodsMap[method] = (paymentMethodsMap[method] || 0) + amount;
      if (b.paymentStatus === 'SIMULATED') simulatedByMethod[method] = (simulatedByMethod[method] ?? 0) + amount;
      paymentMethodsCount[method] = (paymentMethodsCount[method] || 0) + 1;

      const cinemaName = b.showtimeId?.cinemaId?.name || "D'AVENOR Thanh Khê Plaza";
      if (!cinemaMap[cinemaName]) {
        cinemaMap[cinemaName] = { name: cinemaName, revenue: 0, orders: 0, tickets: 0 };
      }
      cinemaMap[cinemaName].revenue += amount;
      cinemaMap[cinemaName].orders += 1;
      cinemaMap[cinemaName].tickets += seatsCount;

      const dayStr = formatVietnamDateKey(b.createdAt, 'DD/MM/YYYY');
      if (!dailyMap[dayStr]) {
        dailyMap[dayStr] = {
          date: dayStr,
          rawDate: new Date(b.createdAt),
          orders: 0,
          tickets: 0,
          ticketRev: 0,
          concessionRev: 0,
          refunded: 0,
          netRev: 0,
          expense: 0,
          profit: 0,
        };
      }
      dailyMap[dayStr].orders += 1;
      dailyMap[dayStr].tickets += seatsCount;
      dailyMap[dayStr].ticketRev += split.ticketRev;
      dailyMap[dayStr].concessionRev += split.concessionRev;
      dailyMap[dayStr].netRev += amount;
      const paymentKey = b.paymentStatus === 'SIMULATED' ? 'simulatedRevenue' : 'verifiedRevenue';
      dailyMap[dayStr][paymentKey] = (dailyMap[dayStr][paymentKey] || 0) + amount;

      const entry = ensureMovieProfitEntry(b.showtimeId?.movieId);
      if (entry) {
        entry.orders += 1;
        entry.tickets += seatsCount;
        entry.grossRevenue += split.grossAmount;
        entry.discountAmount += split.discountAmount;
        entry.ticketRevenue += split.ticketRev;
        entry.concessionRevenue += split.concessionRev;
        entry.totalRevenue += amount;
        entry.netRevenue += amount;
      }
    });

    cancelledBookings.forEach((cb) => {
      const refAmt = sumRefunds([cb], financeMode).totalRefundedAmount;
      const dayStr = formatVietnamDateKey(cb.createdAt, 'DD/MM/YYYY');
      dailyMap[dayStr] ??= {
        rawDate: cb.createdAt, date: dayStr, orders: 0, tickets: 0, ticketRev: 0,
        concessionRev: 0, netRev: 0, refunded: 0, expense: 0,
      };
      if (dailyMap[dayStr]) {
        dailyMap[dayStr].refunded += refAmt;
      }
      const entry = ensureMovieProfitEntry(cb.showtimeId?.movieId);
      if (entry) {
        entry.refundedAmount += refAmt;
      }
    });

    const totalDirectMovieExpenses = expenses.filter((expense) => expense.kind === 'DIRECT_MOVIE')
      .reduce((sum, expense) => sum + expense.amount, 0);
    const totalSharedOperationalExpenses = expenses.filter((expense) => expense.kind === 'SHARED')
      .reduce((sum, expense) => sum + expense.amount, 0);

    expenses.forEach((e) => {
      const amt = Number(e.amount || 0);
      const dayStr = formatVietnamDateKey(e.date, 'DD/MM/YYYY');
      if (!dailyMap[dayStr]) {
        dailyMap[dayStr] = {
          date: dayStr,
          rawDate: new Date(e.date),
          orders: 0,
          tickets: 0,
          ticketRev: 0,
          concessionRev: 0,
          refunded: 0,
          netRev: 0,
          expense: 0,
          profit: 0,
        };
      }
      dailyMap[dayStr].expense += amt;
      dailyMap[dayStr].hasExpenseData = true;

      if (e.movieId) {
        const entry = ensureMovieProfitEntry(e.movieId);
        if (entry) {
          if (['MOVIE_LICENSE', 'REVENUE_SHARE', 'DIRECT_MOVIE'].includes(e.type)) {
            entry.licenseCost += amt;
          } else if (e.type === 'MARKETING') {
            entry.marketingCost += amt;
          } else {
            entry.directOtherCost += amt;
          }
          entry.directExpenses += amt;
        }
      }
    });

    const totalRevenue = verifiedRevenueTotal + simulatedRevenueTotal;
    const netRevenue = totalRevenue;
    const refunds = sumRefunds(cancelledBookings, financeMode);
    const refundedAmount = planned ? refunds.simulatedRefundedAmount : refunds.verifiedRefundedAmount;
    const aov = bookings.length > 0 ? Math.round(netRevenue / bookings.length) : 0;

    const totalExpenses = expenses.reduce((sum, e) => sum + Number(e.amount || 0), 0);
    const hasExpenseData = expenses.length > 0;

    const profitKnown = hasExpenseData;
    const profit = hasExpenseData ? netRevenue - totalExpenses : null;
    const profitMargin =
      profit !== null && netRevenue > 0
        ? Number(((profit / netRevenue) * 100).toFixed(1))
        : null;
    const roi =
      totalExpenses > 0
        ? Number(((profit / totalExpenses) * 100).toFixed(1))
        : null;

    const profitStatus = profitStatusFor(profit);

    const profitStatusLabel = profitLabel(profit, planned);

    Object.values(dailyMap).forEach((d) => {
      d.profit = d.hasExpenseData ? d.netRev - d.expense : null;
    });

    const movieEntries = Object.values(movieProfitMap);

    movieEntries.forEach((mv) => {
      const scoped = this.scopeExpenses(periodAllocation, {
        ...showtimeFilterMatch, movieId: mv.movieId,
      });
      mv.directExpenses = scoped.filter((entry) => entry.kind === 'DIRECT_MOVIE')
        .reduce((sum, entry) => sum + entry.amount, 0);
      mv.allocatedOperationalCost = scoped.filter((entry) => entry.kind !== 'DIRECT_MOVIE')
        .reduce((sum, entry) => sum + entry.amount, 0);
      mv.totalCost = mv.directExpenses + mv.allocatedOperationalCost;
      mv.hasExpenseData = scoped.length > 0;
      mv.profitKnown = mv.hasExpenseData;
      mv.profit = mv.hasExpenseData ? mv.netRevenue - mv.totalCost : null;
      mv.profitMargin = mv.profit != null && mv.netRevenue > 0
        ? Number(((mv.profit / mv.netRevenue) * 100).toFixed(1)) : null;
      mv.roi = mv.totalCost > 0 ? Number(((mv.profit / mv.totalCost) * 100).toFixed(1)) : null;
      mv.profitStatus = profitStatusFor(mv.profit);
      mv.statusLabel = profitLabel(mv.profit, planned);

    });

    const standardCategories = [
      'MOVIE_LICENSE',
      'REVENUE_SHARE',
      'MARKETING',
      'ELECTRICITY_WATER',
      'STAFF',
      'CLEANING',
      'MAINTENANCE',
      'CONCESSION_COGS',
      'OTHER',
    ];
    const normalizeCategoryKey = (rawType) => {
      if (rawType === 'DIRECT_MOVIE') return 'MOVIE_LICENSE';
      if (rawType === 'OPERATIONAL_CINEMA') return 'MAINTENANCE';
      if (rawType === 'UTILITY') return 'ELECTRICITY_WATER';
      return standardCategories.includes(rawType) ? rawType : 'OTHER';
    };

    const expenseCatMap = {};
    standardCategories.forEach((cat) => {
      expenseCatMap[cat] = {
        type: cat,
        label: EXPENSE_CATEGORY_LABELS[cat] || cat,
        amount: 0,
        count: 0,
      };
    });

    expenses.forEach((e) => {
      const cat = normalizeCategoryKey(e.type);
      expenseCatMap[cat].amount += Number(e.amount || 0);
      expenseCatMap[cat].count += 1;
    });

    const expensesByCategory = Object.values(expenseCatMap)
      .filter(
        (c) =>
          c.amount > 0 ||
          [
            'MOVIE_LICENSE',
            'MARKETING',
            'ELECTRICITY_WATER',
            'STAFF',
            'MAINTENANCE',
            'CONCESSION_COGS',
          ].includes(c.type)
      )
      .map((c) => ({
        ...c,
        formattedAmount: formatCurrency(c.amount),
        compactAmount: formatCompactCurrency(c.amount),
        percent: totalExpenses > 0 ? Number(((c.amount / totalExpenses) * 100).toFixed(1)) : 0,
      }));

    // Báo cáo các tháng kinh doanh của năm (Asia/Ho_Chi_Minh)
    const reportYear = Number(targetYear) || getVietnamParts(start).year;
    const yearStart = new Date(Math.max(+makeVietnamDate(reportYear,1),filters.officialStart
      ? +new Date(filters.officialStart+'T00:00:00+07:00') : -Infinity));
    const yearEnd = makeVietnamDate(reportYear, 12, 31, 23, 59, 59, 999);

    const [monthlyBookings, monthlyAllocation, monthlyShowtimes] = financeMode
      ? [bookings, periodAllocation, periodShowtimes] : await Promise.all([
      Booking.find({
        createdAt: { $gte: yearStart, $lte: new Date(Math.min(+yearEnd, Date.now())) },
        status: 'PAID',
        paymentStatus: validPayments,
        ...(filteredShowtimeIds !== null ? { showtimeId: { $in: filteredShowtimeIds } } : {}),
      })
        .select('createdAt totalAmount seats paymentStatus')
        .lean(),
      this.loadExpenseAllocation({ start: yearStart, end: yearEnd }),
      Showtime.find({
        ...showtimeFilterMatch,
        cancelledAt: null,
        lifecycleStatus: { $ne: 'CANCELLED' },
        startTime: { $gte: yearStart, $lte: yearEnd },
      })
        .select('startTime')
        .lean(),
    ]);

    if(!financeMode)await attachBookingSales(monthlyBookings);
    const monthlyBreakdown = [];
    const firstMonth = getVietnamParts(financeMode ? start : yearStart);
    const monthlyEnd = financeMode ? end : yearEnd;
    for (let cursor = makeVietnamDate(firstMonth.year, firstMonth.month); cursor <= monthlyEnd;) {
      const { month: m, year } = getVietnamParts(cursor);
      cursor = makeVietnamDate(year, m + 1);
      let mNetRevenue = 0;
      let mSimulatedRevenue = 0;
      let mTickets = 0;
      let mExpenses = 0;
      let mExpenseRecords = 0;
      let mShowtimes = 0;

      monthlyBookings.forEach((b) => {
        const p = getVietnamParts(b.createdAt);
        if (p.year === year && p.month === m) {
          mNetRevenue += recognizedRevenue(b);
          if (b.paymentStatus === 'SIMULATED') mSimulatedRevenue += recognizedRevenue(b);
          mTickets += countSeatsFromString(b.seats);
        }
      });

      const monthExpenses = this.scopeExpenses({
        expenses: monthlyAllocation.expenses.filter((entry) => {
          const parts = getVietnamParts(entry.date);
          return parts.year === year && parts.month === m;
        }),
        showtimes: monthlyAllocation.showtimes,
      }, showtimeFilterMatch);
      mExpenses = monthExpenses.reduce((sum, entry) => sum + entry.amount, 0);
      mExpenseRecords = monthExpenses.length;

      monthlyShowtimes.forEach((st) => {
        const p = getVietnamParts(st.startTime);
        if (p.year === year && p.month === m) {
          mShowtimes += 1;
        }
      });

      const mHasExpense = mExpenseRecords > 0;
      const mProfit = mHasExpense ? mNetRevenue - mExpenses : null;
      const mMargin =
        mProfit !== null && mNetRevenue > 0
          ? Number(((mProfit / mNetRevenue) * 100).toFixed(1))
          : null;
      const mStatus = profitStatusFor(mProfit);
      const mStatusLabel = profitLabel(mProfit, planned);

      monthlyBreakdown.push({
        month: m,
        year,
        monthLabel: `Tháng ${m}/${year}`,
        simulatedRevenue: mSimulatedRevenue,
        verifiedRevenue: mNetRevenue - mSimulatedRevenue,
        ticketsSold: mTickets,
        showtimesCount: mShowtimes,
        netRevenue: mNetRevenue,
        formattedRevenue: formatCurrency(mNetRevenue),
        expenses: mExpenses,
        hasExpenseData: mHasExpense,
        formattedExpenses: formatCurrency(mExpenses),
        profit: mProfit,
        profitKnown: mHasExpense,
        roi: mHasExpense && mExpenses > 0 ? Number(((mProfit / mExpenses) * 100).toFixed(1)) : null,
        formattedProfit: profitFormatted(mProfit),
        profitMargin: mMargin,
        profitStatus: mStatus,
        statusLabel: mStatusLabel,
      });
    }

    const combinedChartData = [];
    const now = new Date();
    const displayEnd = financeMode ? expenseChartEnd(chartEnd, expenses) : chartEnd;
    for (let day = +start; day <= +displayEnd; day += 86_400_000) {
      const isFuture = financeMode ? businessDate(new Date(day)) > businessDate(now) : start > now;
      // The shared chart boundary includes one axis label for an entirely future period.
      const fullDate = formatVietnamDateKey(new Date(day), 'DD/MM/YYYY');
      const row = dailyMap[fullDate];
      combinedChartData.push({
        date: fullDate.slice(0, 5),
        fullDate,
        status: isFuture ? 'FUTURE' : 'OBSERVED',
        netRevenue: isFuture ? null : row?.netRev ?? 0,
        unclassifiedRevenue: isFuture ? null : (row?.netRev ?? 0) - (row?.ticketRev ?? 0) - (row?.concessionRev ?? 0),
        verifiedRevenue: isFuture ? null : row?.verifiedRevenue ?? 0,
        simulatedRevenue: isFuture ? null : row?.simulatedRevenue ?? 0,
        expense: (!isFuture || financeMode) && row?.hasExpenseData ? row.expense : null,
        hasExpenseData: Boolean((!isFuture || financeMode) && row?.hasExpenseData),
        profit: isFuture && !financeMode ? null : row?.profit ?? null,
        ticketRevenue: isFuture ? null : row?.ticketRev ?? 0,
        concessionRevenue: isFuture ? null : row?.concessionRev ?? 0,
        tickets: isFuture ? null : row?.tickets ?? 0,
        orders: isFuture ? null : row?.orders ?? 0,
      });
    }

    const sortedMovieProfitRows = movieEntries.sort(
      (a, b) =>
        (b.profit ?? -Infinity) - (a.profit ?? -Infinity) ||
        b.netRevenue - a.netRevenue ||
        b.showtimesCount - a.showtimesCount ||
        a.title.localeCompare(b.title)
    );

    return {
      timeRangeLabel: label,
      finance,
      financialPresentation: financialPresentation(financeMode),
      revenuePeriodBasis: 'BOOKING_CREATED_AT',
      capacityPeriodBasis: 'SHOWTIME_START_TIME',
      schedulePolicyWarning,
      allocationMethod: 'SHOWTIMES',
      hasExpenseData,
      missingSeatShowtimesCount: seatStats.missingSeatShowtimesCount,
      periodMovies: sortedMovieProfitRows,
      revenueChartData: combinedChartData,
      combinedChartData,
      monthlyBreakdown,
      metrics: {
        profitKnown,
        profitBasis: planned ? 'PLANNED_EXPENSES_ONLY' : 'RECORDED_EXPENSES_ONLY',
        unallocatedExpenses: expenses.reduce((sum, expense) => sum + expense.unallocatedAmount, 0),
        hasExpenseData,
        grossRevenue: Math.max(grossRevenue, netRevenue),
        grossFormatted: formatCurrency(Math.max(grossRevenue, netRevenue)),
        discountAmount: totalDiscountAmount,
        discountFormatted: formatCurrency(totalDiscountAmount),
        verifiedRevenue: verifiedRevenueTotal,
        verifiedRevenueFormatted: formatCurrency(verifiedRevenueTotal),
        simulatedRevenue: simulatedRevenueTotal,
        simulatedRevenueFormatted: formatCurrency(simulatedRevenueTotal),
        totalRevenue,
        ...refunds,
        netRevenue,
        netFormatted: formatCurrency(netRevenue),
        ticketRevenue,
        unclassifiedRevenue: netRevenue - ticketRevenue - concessionRevenue,
        revenueSplitWarning: netRevenue !== ticketRevenue + concessionRevenue ? 'INCOMPLETE_PRICE_SNAPSHOT' : null,
        ticketFormatted: formatCurrency(ticketRevenue),
        concessionRevenue,
        concessionFormatted: formatCurrency(concessionRevenue),
        refundedAmount,
        refundedFormatted: formatCurrency(refundedAmount),
        totalExpenses,
        directMovieExpenses: totalDirectMovieExpenses,
        directRoomExpenses: expenses.filter((expense) => expense.kind === 'DIRECT_ROOM').reduce((sum, expense) => sum + expense.amount, 0),
        sharedOperationalExpenses: totalSharedOperationalExpenses,
        unallocatedSharedExpenses: expenses.filter((expense) => expense.kind === 'SHARED')
          .reduce((sum, expense) => sum + expense.unallocatedAmount, 0),
        expensesFormatted: formatCurrency(totalExpenses),
        profit,
        profitFormatted: profitFormatted(profit),
        profitMargin,
        roi,
        profitStatus,
        profitStatusLabel,
        aov,
        aovFormatted: formatCurrency(aov),
        successfulOrders: bookings.length,
        cancelledOrders: cancelledBookings.length,
        totalTicketsSold: totalTickets,
        ticketPercent:
          netRevenue > 0 ? Number(((ticketRevenue / netRevenue) * 100).toFixed(1)) : 0,
        concessionPercent:
          netRevenue > 0 ? Number(((concessionRevenue / netRevenue) * 100).toFixed(1)) : 0,
      },
      expensesByCategory,
      paymentMethods: Object.keys(paymentMethodsMap).map((k) => ({
        method: k,
        amount: paymentMethodsMap[k],
        simulatedAmount: simulatedByMethod[k] ?? 0,
        count: paymentMethodsCount[k],
        percent: netRevenue > 0 ? Number(((paymentMethodsMap[k] / netRevenue) * 100).toFixed(1)) : 0,
      })),
      cinemaBreakdown: Object.values(cinemaMap),
      revenueTableRows: Object.values(dailyMap).sort((a, b) => b.rawDate - a.rawDate),
      movieRevenueRows: sortedMovieProfitRows,
    };
  }

  /**
   * 3. TAB HIỆU SUẤT PHIM & SUẤT CHIẾU (MOVIE & SHOWTIME CAPACITY ANALYTICS)
   * Chỉ thống kê các bộ phim thực sự có hoạt động (lịch chiếu / giao dịch / chi phí) trong kỳ báo cáo đang chọn.
   * Không hiển thị 15 phim không có hoạt động chỉ để lấp đầy bảng.
   */
  async getMoviesStats(filters = {}, { paginate = true } = {}) {
    const {
      timeRange = 'this_month',
      search = '',
      sortBy = 'ticketsSold',
      sortOrder = 'desc',
      page = 1,
      limit = 20,
      includeInactiveMovies = 'false',
    } = filters;

    const financeMode = selectedFinanceMode(filters);
    const parsedDate = this.resolvePeriodFilter(filters);
    const financialEnd = new Date(Math.min(+parsedDate.end, Date.now()));
    const {
      start,
      end,
      showtimeEnd,
      label,
      month: targetMonth,
      year: targetYear,
    } = parsedDate;

    const allRooms = await Room.find({}).sort({ roomNumber: 1 }).lean();
    const roomMap = new Map(allRooms.map((r) => [String(r._id), r]));
    const { match: showtimeFilterMatch } = await this.buildShowtimeFilter(
      filters,
      allRooms
    );

    const periodShowtimeQuery = {
      ...showtimeFilterMatch,
      startTime: { $gte: start, $lte: showtimeEnd || end },
    };

    const [periodShowtimes, periodAllocation] = await Promise.all([
      Showtime.find(periodShowtimeQuery)
        .populate('roomId', 'roomNumber name shortName roomType totalSeats')
        .populate('movieId', 'title duration genre poster posterUrl status ageRating slug reviews')
        .lean(),
      this.loadExpenseAllocation({ start, end, model: financeMode === 'SIMULATED' ? PlannedExpense : Expense }),
    ]);

    const allPeriodExpenses = this.scopeExpenses(periodAllocation, showtimeFilterMatch);
    const now = new Date();
    const seatStats = await this.computeShowtimeSeatStats(periodShowtimes, roomMap, now);
    const soldOutIds = await soldOutShowtimeIds(periodShowtimes, seatStats, roomMap);
    const activePeriodShowtimes = periodShowtimes.filter(
      (st) => !st.cancelledAt && st.lifecycleStatus !== 'CANCELLED'
    );
    const activeShowtimeIds = activePeriodShowtimes.map((st) => st._id);

    const hasRoomEntityFilter = Object.keys(showtimeFilterMatch).length > 0;
    let filteredShowtimeIds = null;
    if (hasRoomEntityFilter) {
      const matchedShowtimes = await Showtime.find(showtimeFilterMatch).select('_id').lean();
      filteredShowtimeIds = matchedShowtimes.map((s) => s._id);
    }

    const bookingMatch = {
      createdAt: { $gte: start, $lte: financialEnd },
      status: 'PAID',
      paymentStatus: financeMode || validPayments,
    };
    const cancelledBookingMatch = {
      status: 'CANCELLED',
      ...(financeMode && { paymentStatus: financeMode }),
      createdAt: { $gte: start, $lte: financialEnd },
    };
    if (filteredShowtimeIds !== null) {
      bookingMatch.showtimeId = { $in: filteredShowtimeIds };
      cancelledBookingMatch.showtimeId = { $in: filteredShowtimeIds };
    }

    const [allPeriodBookings, showtimeBoundBookings, cancelledBookings] = await Promise.all([
      Booking.find(bookingMatch)
        .populate({
          path: 'showtimeId',
          select: 'movieId roomId roomName startTime price',
        })
        .lean(),
      activeShowtimeIds.length > 0
        ? Booking.find({
            showtimeId: { $in: activeShowtimeIds },
            status: 'PAID',
            paymentStatus: financeMode || validPayments,
          })
            .populate({
              path: 'showtimeId',
              select: 'movieId roomId roomName startTime price',
            })
            .lean()
        : Promise.resolve([]),
      Booking.find(cancelledBookingMatch)
        .populate({
          path: 'showtimeId',
          select: 'movieId',
        })
        .lean(),
    ]);

    await attachBookingSales(allPeriodBookings, showtimeBoundBookings);
    let movies = [];
    let schedulePolicyWarning = null;
    let monthlyScheduledMoviesBreakdown = {};

    if (String(includeInactiveMovies) === 'true') {
      const movieQuery = {};
      if (search && search.trim().length > 0) {
        movieQuery.title = { $regex: search.trim(), $options: 'i' };
      }
      movies = await Movie.find(movieQuery).lean();
    } else {
      const resolved = await this.resolveActiveMoviesInPeriod({
        periodShowtimes,
        periodBookings: allPeriodBookings,
        cancelledBookings,
        periodExpenses: allPeriodExpenses,
        search,
      });
      movies = resolved.movies;
      schedulePolicyWarning = resolved.schedulePolicyWarning;
      monthlyScheduledMoviesBreakdown = resolved.monthlyScheduledMoviesBreakdown || {};
    }
    movies = await verifyMovieReviewAttendance(movies);

    // 1. Gom booking THEO NGÀY GIAO DỊCH TRONG KỲ (Booking.createdAt) cho báo cáo doanh thu tài chính
    const movieBookingsMap = {};

    allPeriodBookings.forEach((b) => {
      const mv = b.showtimeId?.movieId || b.movieId;
      if (!mv) return;
      const mId = String(mv._id || mv);
      if (!movieBookingsMap[mId]) {
        movieBookingsMap[mId] = {
          tickets: 0,
          orders: 0,
          ticketRevenue: 0,
          concessionRevenue: 0,
          netRevenue: 0,
          simulatedRevenue: 0,
          grossRevenue: 0,
          discountAmount: 0,
          advanceTicketsForFutureShowtimes: 0,
        };
      }
      const count = countSeatsFromString(b.seats);
      const netAmt = recognizedRevenue(b);
      const split = this.resolveBookingSplit(b);

      movieBookingsMap[mId].tickets += count;
      movieBookingsMap[mId].orders += 1;
      movieBookingsMap[mId].ticketRevenue += split.ticketRev;
      movieBookingsMap[mId].concessionRevenue += split.concessionRev;
      movieBookingsMap[mId].netRevenue += netAmt;
      if (b.paymentStatus === 'SIMULATED') movieBookingsMap[mId].simulatedRevenue += netAmt;
      movieBookingsMap[mId].grossRevenue += split.grossAmount;
      movieBookingsMap[mId].discountAmount += split.discountAmount;

      if (b.showtimeId?.startTime > end) {
        movieBookingsMap[mId].advanceTicketsForFutureShowtimes += count;
      }
    });

    // 2. Gom ghế đã đặt & doanh thu THEO SUẤT CHIẾU DIỄN RA TRONG KỲ (Showtime.startTime)
    const showtimeRevenueMap = new Map();
    showtimeBoundBookings.forEach((b) => {
      const stId = String(b.showtimeId?._id || b.showtimeId || '');
      if (!stId) return;
      const netAmt = recognizedRevenue(b);
      showtimeRevenueMap.set(stId, (showtimeRevenueMap.get(stId) || 0) + netAmt);
    });

    // Gom suất chiếu theo phim
    const showtimesByMovieMap = new Map();

    for (const st of periodShowtimes) {
      const mId = String(st.movieId?._id || st.movieId || '');
      if (!mId) continue;
      if (!showtimesByMovieMap.has(mId)) showtimesByMovieMap.set(mId, []);
      showtimesByMovieMap.get(mId).push(st);
    }

    // Gom chi phí trực tiếp theo phim & chi phí vận hành chung
    const movieDirectExpensesMap = {};
    const hasTheaterExpenseData = allPeriodExpenses.length > 0;

    allPeriodExpenses.forEach((e) => {
      const amt = Number(e.amount || 0);
      if (e.movieId) {
        const mId = String(e.movieId._id || e.movieId);
        if (!movieDirectExpensesMap[mId]) {
          movieDirectExpensesMap[mId] = { license: 0, marketing: 0, other: 0, total: 0 };
        }
        if (['MOVIE_LICENSE', 'REVENUE_SHARE', 'DIRECT_MOVIE'].includes(e.type)) {
          movieDirectExpensesMap[mId].license += amt;
        } else if (e.type === 'MARKETING') {
          movieDirectExpensesMap[mId].marketing += amt;
        } else {
          movieDirectExpensesMap[mId].other += amt;
        }
        movieDirectExpensesMap[mId].total += amt;
      }
    });

    // Tính toán chi tiết cho từng bộ phim hoạt động trong kỳ
    const moviesStatsList = movies.map((m) => {
      const mId = String(m._id);
      const movieShowtimes = showtimesByMovieMap.get(mId) || [];

      let activeShowtimesCount = 0;
      let completedShowtimesCount = 0;
      let nowShowingShowtimesCount = 0;
      let cleaningShowtimesCount = 0;
      let upcomingShowtimesCount = 0;
      let lockedUpcomingShowtimesCount = 0;
      let cancelledShowtimesCount = 0;
      let soldOutShowtimesCount = 0;

      let totalSellableSeats = 0;
      let completedSellableSeats = 0;
      let upcomingSellableSeats = 0;
      let completedSoldSeats = 0;
      let upcomingSoldSeats = 0;
      let bookedFromSeatDocs = 0;
      let holdingSeatsCount = 0;
      let completedHoldingSeatsCount = 0;
      let openedCapacity = 0;
      let openedSold = 0;
      let openedMissing = false;
      const seatScope=seatBreakdown();

      for (const st of movieShowtimes) {
        const stId = String(st._id);
        const seatInfo = seatStats.perShowtimeMap.get(stId);
        const lifecycle = seatInfo?.lifecycle || this.resolveShowtimeLifecycle(st, now);
        addSeatBreakdown(seatScope,seatInfo);

        if (lifecycle === 'CANCELLED') {
          cancelledShowtimesCount += 1;
          continue;
        }

        activeShowtimesCount += 1;
        const stCap = seatInfo?.totalSeats || 0;
        const stSold = (seatInfo?.bookedSeatsFromSeatDoc || 0);
        const stHold = seatInfo?.holdingSeats || 0;
        if(lifecycle!=='UPCOMING'||seatInfo?.isWithinImmediateSalesWindow||stSold>0){
          openedCapacity+=stCap;
          openedSold+=stSold;
          openedMissing ||= !seatInfo?.hasSeatRecords;
        }
        bookedFromSeatDocs += seatInfo?.bookedSeatsFromSeatDoc || 0;
        holdingSeatsCount += stHold;

        totalSellableSeats += stCap;
        if (soldOutIds.has(stId)) {
          soldOutShowtimesCount += 1;
        }

        if (lifecycle === 'COMPLETED') {
          completedShowtimesCount += 1;
          completedSellableSeats += stCap;
          completedSoldSeats += stSold;
          completedHoldingSeatsCount += stHold;
        } else if (lifecycle === 'CLEANING') {
          cleaningShowtimesCount += 1;
        } else if (lifecycle === 'NOW_SHOWING') {
          nowShowingShowtimesCount += 1;
        } else {
          upcomingShowtimesCount += 1;
          upcomingSellableSeats += stCap;
          upcomingSoldSeats += stSold;
          if (seatInfo?.isLocked) {
            lockedUpcomingShowtimesCount += 1;
          }
        }
      }

      const bookingData = movieBookingsMap[mId] || {
        tickets: 0,
        orders: 0,
        ticketRevenue: 0,
        concessionRevenue: 0,
        netRevenue: 0,
        simulatedRevenue: 0,
        grossRevenue: 0,
        discountAmount: 0,
        advanceTicketsForFutureShowtimes: 0,
      };

      // Số ghế đã đặt của các suất chiếu diễn ra trong kỳ (tử số của Tỷ lệ lấp đầy công suất)
      const periodShowtimeBookedSeats = bookedFromSeatDocs;
      // Số vé bán theo ngày phát sinh giao dịch trong kỳ
      const transactionTicketsSold = bookingData.tickets;
      const ticketsSold = transactionTicketsSold;
      const revenue = bookingData.netRevenue;
      const ticketRevenue = bookingData.ticketRevenue;
      const concessionRevenue = bookingData.concessionRevenue;

      const availableSeats = Math.max(
        0,
        totalSellableSeats - periodShowtimeBookedSeats - holdingSeatsCount
      );
      const completedUnsoldSeats = Math.max(
        0,
        completedSellableSeats - completedSoldSeats - completedHoldingSeatsCount
      );
      const lockedUpcomingUnsoldSeats = movieShowtimes.reduce(
        (sum, slot) => sum + (seatStats.perShowtimeMap.get(String(slot._id))?.lockedUpcomingUnsoldSeats || 0), 0
      );
      const upcomingAvailableSeats = movieShowtimes.reduce(
        (sum, showtime) => sum + (seatStats.perShowtimeMap.get(String(showtime._id))?.bookableAvailableSeats || 0), 0
      );

      // 3 Tỷ lệ công suất chuẩn hóa theo đúng mẫu số (Final Validation Mục 4)
      const occupancyRate =
        totalSellableSeats > 0
          ? Number(Math.min(100, (periodShowtimeBookedSeats / totalSellableSeats) * 100).toFixed(2))
          : 0;
      const completedOccupancyRate = seatScope.completed.capacity>0&&!seatScope.completed.missingShowtimes
        ? Number((seatScope.completed.sold/seatScope.completed.capacity*100).toFixed(2)):null;
      const upcomingOccupancyRate =
        upcomingSellableSeats > 0
          ? Number(Math.min(100, (upcomingSoldSeats / upcomingSellableSeats) * 100).toFixed(2))
          : 0;

      const soldOutRate =
        activeShowtimesCount > 0
          ? Number(((soldOutShowtimesCount / activeShowtimesCount) * 100).toFixed(1))
          : 0;

      let performanceStatus = 'NO_SHOWTIMES';
      let performanceLabel = 'Chưa có suất chiếu';
      const openedOccupancyRate=openedCapacity&&!openedMissing?openedSold/openedCapacity*100:null;
      if (activeShowtimesCount > 0 && openedOccupancyRate==null) {
        performanceStatus = 'INSUFFICIENT_SCREENINGS';
        performanceLabel = openedMissing ? 'Chưa đủ dữ liệu sức chứa' : 'Chưa có suất mở bán';
      } else if (activeShowtimesCount > 0) {
        if (openedOccupancyRate >= 20) {
          performanceStatus = 'HIGH';
          performanceLabel = 'Bán chạy cao';
        } else if (openedOccupancyRate >= 8) {
          performanceStatus = 'MEDIUM';
          performanceLabel = 'Hiệu suất ổn định';
        } else if (periodShowtimeBookedSeats > 0) {
          performanceStatus = 'LOW';
          performanceLabel = 'Cần tối ưu suất';
        } else {
          performanceStatus = 'ZERO_SALES';
          performanceLabel = 'Chưa bán ghế cho suất trong kỳ';
        }
      }

      const directObj = movieDirectExpensesMap[mId] || {
        license: 0,
        marketing: 0,
        other: 0,
        total: 0,
      };

      return {
        id: m._id,
        movieId: mId,
        title: m.title,
        slug: m.slug,
        poster: m.posterUrl || m.poster,
        status: m.status,
        ageRating: m.ageRating || 'P',
        duration: m.duration || 120,
        genre: m.genre || 'Điện ảnh',
        showtimesCount: activeShowtimesCount,
        screenedShowtimesCount: completedShowtimesCount + nowShowingShowtimesCount + cleaningShowtimesCount,
        completedShowtimesCount,
        nowShowingShowtimesCount,
        cleaningShowtimesCount,
        upcomingShowtimesCount,
        lockedUpcomingShowtimesCount,
        cancelledShowtimesCount,
        soldOutShowtimesCount,
        soldOutRate,
        totalSellableSeats,
        completedSellableSeats,
        completedSoldSeats,
        upcomingSellableSeats,
        upcomingSoldSeats,
        ticketsSold,
        showtimeBookedSeats: periodShowtimeBookedSeats,
        showtimeBoundRevenue: movieShowtimes.reduce((sum, slot) => sum + (showtimeRevenueMap.get(String(slot._id)) || 0), 0),
        transactionTicketsSold,
        advanceTicketsForFutureShowtimes: bookingData.advanceTicketsForFutureShowtimes || 0,
        bookedSeats: periodShowtimeBookedSeats,
        holdingSeats: holdingSeatsCount,
        availableSeats,
        completedUnsoldSeats,
        lockedUpcomingUnsoldSeats,
        upcomingAvailableSeats,
        closedUnsoldSeats: Object.values(seatScope).reduce((sum,bucket)=>sum+bucket.closed,0),
        unopenedSeats: seatScope.upcoming.unopened,
        seatScope,
        occupancyRate,
        overallOccupancyRate: occupancyRate,
        completedOccupancyRate,
        upcomingOccupancyRate,
        performanceStatus,
        openedOccupancyRate,
        openedCapacity,
        openedSold,
        performanceLabel,
        ordersCount: bookingData.orders,
        grossRevenue: bookingData.grossRevenue,
        discountAmount: bookingData.discountAmount,
        ticketRevenue,
        unclassifiedRevenue: revenue - ticketRevenue - concessionRevenue,
        ticketRevenueFormatted: formatCurrency(ticketRevenue),
        concessionRevenue,
        concessionRevenueFormatted: formatCurrency(concessionRevenue),
        revenue,
        verifiedRevenue: revenue - bookingData.simulatedRevenue,
        simulatedRevenue: bookingData.simulatedRevenue,
        netRevenue: revenue,
        revenueFormatted: formatCurrency(revenue),
        compactRevenue: formatCompactCurrency(revenue),
        licenseCost: directObj.license,
        marketingCost: directObj.marketing,
        directOtherCost: directObj.other,
        directExpenses: directObj.total,
        directExpensesFormatted: formatCurrency(directObj.total),
        allocatedExpenses: 0,
        allocatedExpensesFormatted: '0 đ',
        allocationSharePercent: null,
        totalExpenses: directObj.total,
        totalExpensesFormatted: formatCurrency(directObj.total),
        profit: null,
        profitFormatted: 'Chưa đủ dữ liệu',
        compactProfit: 'Chưa đủ dữ liệu',
        profitMargin: null,
        roi: null,
        profitStatus: 'INSUFFICIENT_DATA',
        statusLabel: 'Chưa đủ dữ liệu tính lợi nhuận',
        rating: summarizeReviews(m.reviews).rating,
        ratingCount: summarizeReviews(m.reviews).ratingCount,
        hasExpenseData: false,
      };
    });

    // Phân bổ chi phí vận hành chính xác (không lệch số làm tròn)
    moviesStatsList.forEach((item) => {
      const scoped = this.scopeExpenses(periodAllocation, {
        ...showtimeFilterMatch, movieId: item.movieId,
      });
      item.directExpenses = scoped.filter((entry) => entry.kind === 'DIRECT_MOVIE')
        .reduce((sum, entry) => sum + entry.amount, 0);
      const allocatedExpenses = scoped.filter((entry) => entry.kind !== 'DIRECT_MOVIE')
        .reduce((sum, entry) => sum + entry.amount, 0);
      const totalExpenses = item.directExpenses + allocatedExpenses;
      const hasExpenseData = scoped.length > 0;
      item.profitKnown = hasExpenseData;
      const profit = hasExpenseData ? item.revenue - totalExpenses : null;
      const profitMargin =
        profit !== null && item.revenue > 0
          ? Number(((profit / item.revenue) * 100).toFixed(1))
          : null;
      const roi =
        totalExpenses > 0
          ? Number(((profit / totalExpenses) * 100).toFixed(1))
          : null;
      const profitStatus = profitStatusFor(profit);
      const statusLabel = profitLabel(profit, financeMode === 'SIMULATED');

      item.allocatedExpenses = allocatedExpenses;
      item.allocatedExpensesFormatted = formatCurrency(allocatedExpenses);
      item.totalExpenses = totalExpenses;
      item.totalExpensesFormatted = formatCurrency(totalExpenses);
      item.hasExpenseData = hasExpenseData;
      item.profit = profit;
      item.profitFormatted = profitFormatted(profit);
      item.compactProfit = formatCompactCurrency(profit);
      item.profitMargin = profitMargin;
      item.roi = roi;
      item.profitStatus = profitStatus;
      item.statusLabel = statusLabel;
    });

    // Gán thứ hạng bán chạy (salesRank) theo số vé bán -> tỷ lệ lấp đầy -> doanh thu
    const rankedBySales = moviesStatsList.filter((movie) => movie.transactionTicketsSold > 0).sort(
      (a, b) =>
        b.transactionTicketsSold - a.transactionTicketsSold ||
        b.occupancyRate - a.occupancyRate ||
        b.revenue - a.revenue ||
        b.showtimesCount - a.showtimesCount ||
        a.title.localeCompare(b.title)
    );
    const salesRankMap = new Map(rankedBySales.map((item, idx) => [String(item.id), idx + 1]));
    moviesStatsList.forEach((item) => {
      item.salesRank = salesRankMap.get(String(item.id)) || null;
    });

    // Tính toán Xếp hạng tổng kết (Rankings) từ các phim có hoạt động thực tế trong kỳ
    const activeMovies = moviesStatsList.filter((m) => m.showtimesCount > 0 || m.ticketsSold > 0);
    const sortedBySold = [...activeMovies].sort(
      (a, b) => b.transactionTicketsSold - a.transactionTicketsSold || b.occupancyRate - a.occupancyRate
    );
    const sortedByOccupancy = [...activeMovies].sort(
      (a, b) => b.occupancyRate - a.occupancyRate || b.ticketsSold - a.ticketsSold
    );
    const sortedByRevenue = [...activeMovies].sort(
      (a, b) => b.revenue - a.revenue || b.ticketsSold - a.ticketsSold
    );
    const moviesWithExpense = activeMovies.filter((m) => m.hasExpenseData && m.profit !== null);
    const sortedByProfit = [...moviesWithExpense].sort((a, b) => b.profit - a.profit);

    const withTies = (rows, metric, { lowest = false } = {}) => {
      const target = lowest ? rows.at(-1) : rows[0];
      if (!target || (!lowest && target[metric] <= 0)) return null;
      const tied = rows.filter((movie) => movie[metric] === target[metric])
        .sort((left, right) => left.title.localeCompare(right.title, 'vi') ||
          String(left.id).localeCompare(String(right.id)));
      return { ...tied[0], tieCount: tied.length };
    };
    const topSold = withTies(sortedBySold, 'transactionTicketsSold');
    const salesComparison = sortedBySold.filter((movie) =>
      movie.completedShowtimesCount > 0 || movie.cleaningShowtimesCount > 0
    );
    const lowestSold = salesComparison.length > 1 && salesComparison.some((movie) => movie.transactionTicketsSold > 0)
      ? withTies(salesComparison, 'transactionTicketsSold', { lowest: true }) : null;
    const topOccupancy = withTies(sortedByOccupancy, 'occupancyRate');
    const lowestOccupancy = sortedByOccupancy.at(-1) ?? null;
    const topRevenue = withTies(sortedByRevenue, 'revenue');
    const topProfit = sortedByProfit[0] || null;
    const topLoss =
      sortedByProfit.length > 0 && sortedByProfit[sortedByProfit.length - 1].profit < 0
        ? sortedByProfit[sortedByProfit.length - 1]
        : null;

    // Sắp xếp danh sách phim theo bộ lọc sortBy & sortOrder
    moviesStatsList.sort((a, b) => {
      if (
        sortOrder === 'desc' &&
        (a.showtimesCount > 0) !== (b.showtimesCount > 0) &&
        sortBy !== 'lowestPerformance'
      ) {
        return a.showtimesCount > 0 ? -1 : 1;
      }
      if (sortBy === 'lowestPerformance') {
        const aActive = a.showtimesCount > 0 ? 0 : 1;
        const bActive = b.showtimesCount > 0 ? 0 : 1;
        if (aActive !== bActive) return aActive - bActive;
        return (a.openedOccupancyRate==null)-(b.openedOccupancyRate==null)
          || (a.openedOccupancyRate??0)-(b.openedOccupancyRate??0) || a.ticketsSold-b.ticketsSold;
      }
      const rawA = a[sortBy];
      const rawB = b[sortBy];
      const valA = rawA === null || rawA === undefined ? -Infinity : Number(rawA);
      const valB = rawB === null || rawB === undefined ? -Infinity : Number(rawB);
      if (valA === valB) {
        return (
          b.showtimesCount - a.showtimesCount ||
          b.ticketsSold - a.ticketsSold ||
          a.title.localeCompare(b.title)
        );
      }
      if (sortOrder === 'asc') return valA > valB ? 1 : -1;
      return valA < valB ? 1 : -1;
    });

    const totalItems = moviesStatsList.length;
    const startIndex = (Number(page) - 1) * Number(limit);
    const paginatedItems = paginate
      ? moviesStatsList.slice(startIndex, startIndex + Number(limit))
      : moviesStatsList;

    const totalRevenueAll = moviesStatsList.reduce((s, m) => s + m.revenue, 0);
    const totalTicketsAll = moviesStatsList.reduce((s, m) => s + m.ticketsSold, 0);
    const totalTransactionTicketsAll = moviesStatsList.reduce(
      (s, m) => s + (m.transactionTicketsSold ?? m.ticketsSold),
      0
    );
    const totalSellableAll = moviesStatsList.reduce((s, m) => s + m.totalSellableSeats, 0);
    const seatsByPhase=seatBreakdown();
    for(const movie of moviesStatsList){
      for(const [phase,totals] of Object.entries(movie.seatScope)){
        for(const [key,count] of Object.entries(totals))seatsByPhase[phase][key]+=count;
      }
    }
    const totalCompletedSellableAll = moviesStatsList.reduce(
      (s, m) => s + (m.completedSellableSeats || 0),
      0
    );
    const totalCompletedSoldAll = moviesStatsList.reduce(
      (s, m) => s + (m.completedSoldSeats || 0),
      0
    );
    const totalUpcomingSellableAll = moviesStatsList.reduce(
      (s, m) => s + (m.upcomingSellableSeats || 0),
      0
    );
    const totalUpcomingSoldAll = moviesStatsList.reduce(
      (s, m) => s + (m.upcomingSoldSeats || 0),
      0
    );
    const totalHoldingAll = moviesStatsList.reduce((s, m) => s + (m.holdingSeats || 0), 0);
    const totalCompletedUnsoldAll = moviesStatsList.reduce((s, m) => s + m.completedUnsoldSeats, 0);
    const totalLockedUpcomingUnsoldAll = moviesStatsList.reduce(
      (s, m) => s + (m.lockedUpcomingUnsoldSeats || 0),
      0
    );
    const totalUpcomingAvailableAll = moviesStatsList.reduce(
      (s, m) => s + m.upcomingAvailableSeats,
      0
    );
    const totalShowtimesAll = moviesStatsList.reduce((s, m) => s + m.showtimesCount, 0);
    const totalSoldOutShowtimesAll = moviesStatsList.reduce(
      (s, m) => s + m.soldOutShowtimesCount,
      0
    );
    const totalExpensesAll = allPeriodExpenses.reduce((sum, expense) => sum + expense.amount, 0);
    const totalProfitAll = hasTheaterExpenseData ? totalRevenueAll - totalExpensesAll : null;

    return {
      timeRangeLabel: label,
      lifecycleAsOf: now,
      salesRankBasis: 'BOOKING_CREATED_AT',
      occupancyBasis: 'SHOWTIME_START_TIME',
      schedulePolicyWarning,
      monthlyScheduledMoviesBreakdown,
      hasExpenseData: hasTheaterExpenseData,
      profitKnown: hasTheaterExpenseData,
      financialPresentation: financialPresentation(financeMode),
      profitBasis: financeMode === 'SIMULATED' ? 'PLANNED_EXPENSES_ONLY' : 'RECORDED_EXPENSES_ONLY',
      unallocatedExpenses: allPeriodExpenses.reduce((sum, expense) => sum + expense.unallocatedAmount, 0),
      total: totalItems,
      activeMoviesCount: moviesStatsList.filter((movie) => movie.showtimesCount > 0).length,
      financialActivityMoviesCount: moviesStatsList.filter((movie) => movie.ordersCount > 0 || movie.hasExpenseData).length,
      page: Number(page),
      totalPages: Math.ceil(totalItems / Number(limit)) || 1,
      items: paginatedItems,
      allActiveMovies: activeMovies,
      periodMovies: moviesStatsList,
      rankings: {
        topSold,
        topOccupancy,
        lowestSold,
        lowestOccupancy,
        topRevenue,
        topProfit,
        topLoss,
      },
      summary: {
        seatScope: seatsByPhase,
        activeMoviesCount: moviesStatsList.filter((movie) => movie.showtimesCount > 0).length,
      financialActivityMoviesCount: moviesStatsList.filter((movie) => movie.ordersCount > 0 || movie.hasExpenseData).length,
        totalShowtimes: totalShowtimesAll,
        totalSoldOutShowtimes: totalSoldOutShowtimesAll,
        totalRevenue: totalRevenueAll,
        totalRevenueFormatted: formatCurrency(totalRevenueAll),
        totalTicketsSold: totalTicketsAll,
        totalTransactionTicketsSold: totalTransactionTicketsAll,
        totalSellableSeats: totalSellableAll,
        totalHoldingSeats: totalHoldingAll,
        totalAvailableSeats: Object.values(seatsByPhase).reduce((sum,bucket)=>sum+bucket.vacant,0),
        totalCompletedUnsoldSeats: totalCompletedUnsoldAll,
        totalLockedUpcomingUnsoldSeats: totalLockedUpcomingUnsoldAll,
        totalUpcomingAvailableSeats: totalUpcomingAvailableAll,
        missingSeatShowtimesCount: seatStats.missingSeatShowtimesCount,
        overallOccupancyRate:
          totalSellableAll > 0
            ? Number((Object.values(seatsByPhase).reduce((sum, phase) => sum + phase.sold, 0) / totalSellableAll * 100).toFixed(2))
            : 0,
        completedOccupancyRate:
          totalCompletedSellableAll > 0
            ? Number(((totalCompletedSoldAll / totalCompletedSellableAll) * 100).toFixed(2))
            : 0,
        upcomingOccupancyRate:
          totalUpcomingSellableAll > 0
            ? Number(((totalUpcomingSoldAll / totalUpcomingSellableAll) * 100).toFixed(2))
            : 0,
        totalExpenses: totalExpensesAll,
        totalExpensesFormatted: formatCurrency(totalExpensesAll),
        hasExpenseData: hasTheaterExpenseData,
        totalProfit: totalProfitAll,
        totalProfitFormatted: profitFormatted(totalProfitAll),
        profitMargin:
          totalProfitAll !== null && totalRevenueAll > 0
            ? Number(((totalProfitAll / totalRevenueAll) * 100).toFixed(1))
            : null,
      },
    };
  }

  /**
   * 3.1 CHI TIẾT THỐNG KÊ 1 BỘ PHIM (MOVIE DETAIL DRAWER)
   */
  async getMovieDetailStats(movieId, filters = {}) {
    const financeMode = selectedFinanceMode(filters);
    let movie = null;
    if (mongoose.Types.ObjectId.isValid(movieId)) {
      movie = await Movie.findById(movieId).lean();
    }
    if (!movie) {
      movie = await Movie.findOne({ slug: movieId }).lean();
    }
    if (!movie) {
      throw new Error('Không tìm thấy thông tin bộ phim yêu cầu');
    }
    const reviewSummary = await summarizeMovieReviews(movie);

    const allRooms = await Room.find({}).lean();
    const roomMap = new Map(allRooms.map((r) => [String(r._id), r]));
    const { match: roomFilterMatch } = await this.buildShowtimeFilter(
      {
        cinemaId: filters.cinemaId,
        roomId: filters.roomId,
        roomType: filters.roomType,
        room: filters.room,
        showtimeId: filters.showtimeId,
      },
      allRooms
    );

    const showtimeQuery = {
      ...roomFilterMatch,
      movieId: movie._id,
    };

    let periodRange = null;
    if (filters.timeRange || filters.month || filters.year) {
      periodRange = this.resolvePeriodFilter(filters);
      showtimeQuery.startTime = {
        $gte: periodRange.start,
        $lte: periodRange.showtimeEnd || periodRange.end,
      };
    }

    const showtimes = await Showtime.find(showtimeQuery)
      .populate('cinemaId', 'name city')
      .populate('roomId', 'roomNumber name shortName roomType totalSeats')
      .sort({ startTime: -1 })
      .lean();

    const now = new Date();
    const seatStats = await this.computeShowtimeSeatStats(showtimes, roomMap, now);
    const soldOutIds = await soldOutShowtimeIds(showtimes, seatStats, roomMap);

    const stIds = showtimes.map((s) => s._id);

    // 1. Lấy tất cả các đơn PAID thuộc các suất chiếu diễn ra trong kỳ của bộ phim (kể cả khách mua trước từ tháng trước) -> Tính công suất ghế & bảng suất chiếu
    // 2. Lấy tất cả các đơn PAID phát sinh giao dịch trong kỳ của bộ phim (createdAt trong kỳ) -> Tính doanh thu giao dịch trong kỳ (không mất doanh thu đặt trước cho tháng sau)
    const txBookingQuery = {
      status: 'PAID',
      paymentStatus: financeMode || validPayments,
      createdAt: { $lte: now },
    };
    if (periodRange) {
      txBookingQuery.createdAt = { $gte: periodRange.start, $lte: new Date(Math.min(+periodRange.end, +now)) };
    }

    const allMovieShowtimeIds = await Showtime.find({
      ...roomFilterMatch,
      movieId: movie._id,
    })
      .select('_id')
      .lean();
    txBookingQuery.showtimeId = { $in: allMovieShowtimeIds.map((s) => s._id) };

    const [showtimeBoundBookings, transactionBookings] = await Promise.all([
      stIds.length > 0
        ? Booking.find({
            showtimeId: { $in: stIds },
            status: 'PAID',
            paymentStatus: financeMode || validPayments,
          })
            .sort({ createdAt: -1 })
            .lean()
        : Promise.resolve([]),
      Booking.find(txBookingQuery).sort({ createdAt: -1 }).lean(),
    ]);

    await attachBookingSales(showtimeBoundBookings, transactionBookings);
    let totalRevenue = 0;
    let totalTicketRevenue = 0;
    let totalConcessionRevenue = 0;
    let totalTickets = 0;
    const dailyMap = {};
    const stBookingStatsMap = new Map();

    // Tính doanh thu giao dịch trong kỳ từ transactionBookings
    transactionBookings.forEach((b) => {
      const netAmt = recognizedRevenue(b);
      const count = countSeatsFromString(b.seats);
      const split = this.resolveBookingSplit(b);

      totalRevenue += netAmt;
      totalTicketRevenue += split.ticketRev;
      totalConcessionRevenue += split.concessionRev;
      totalTickets += count;

      const dayStr = formatVietnamDateKey(b.createdAt, 'DD/MM');
      if (!dailyMap[dayStr]) dailyMap[dayStr] = { date: dayStr, revenue: 0, tickets: 0 };
      dailyMap[dayStr].revenue += netAmt;
      dailyMap[dayStr].tickets += count;
    });

    // Tính số vé & doanh thu gắn với từng suất chiếu diễn ra trong kỳ từ showtimeBoundBookings
    let showtimeBoundRevenueTotal = 0;
    showtimeBoundBookings.forEach((b) => {
      const netAmt = recognizedRevenue(b);
      const count = countSeatsFromString(b.seats);
      showtimeBoundRevenueTotal += netAmt;

      const sId = String(b.showtimeId);
      const cur = stBookingStatsMap.get(sId) || { tickets: 0, revenue: 0, orders: 0 };
      cur.tickets += count;
      cur.revenue += netAmt;
      cur.orders += 1;
      stBookingStatsMap.set(sId, cur);
    });

    const activeShowtimes = showtimes.filter(
      (st) => !st.cancelledAt && st.lifecycleStatus !== 'CANCELLED'
    );
    const totalSellable = seatStats.totalSellableSeats;
    const totalHolding = seatStats.totalHoldingSeats || 0;

    let bookedFromSeatDocs = 0;
    let completedSoldSeats = 0;
    let upcomingSoldSeats = 0;
    for (const st of activeShowtimes) {
      const sId = String(st._id);
      const seatInfo = seatStats.perShowtimeMap.get(sId);
      const soldForSt = seatInfo?.bookedSeatsFromSeatDoc || 0;
      bookedFromSeatDocs += seatInfo?.bookedSeatsFromSeatDoc || 0;
      if (
        seatInfo?.lifecycle === 'COMPLETED' ||
        seatInfo?.lifecycle === 'NOW_SHOWING' ||
        seatInfo?.lifecycle === 'CLEANING'
      ) {
        completedSoldSeats += soldForSt;
      } else {
        upcomingSoldSeats += soldForSt;
      }
    }

    const bookedSeats = bookedFromSeatDocs;
    const availableSeats = Math.max(0, totalSellable - bookedSeats - totalHolding);
    const completedUnsoldSeats = Math.max(
      0,
      seatStats.totalCompletedSeats - completedSoldSeats - (seatStats.totalCompletedHoldingSeats || 0)
    );
    const lockedUpcomingUnsoldSeats = seatStats.totalLockedUpcomingUnsoldSeats;
    const upcomingAvailableSeats = seatStats.totalImmediateWindowBookableSeats;
    const avgOccupancy =
      totalSellable > 0
        ? Number(Math.min(100, (bookedSeats / totalSellable) * 100).toFixed(2))
        : 0;
    const completedOccupancyRate =
      seatStats.totalCompletedSeats > 0
        ? Number(
            Math.min(100, (completedSoldSeats / seatStats.totalCompletedSeats) * 100).toFixed(2)
          )
        : 0;
    const upcomingOccupancyRate =
      seatStats.totalUpcomingSeats > 0
        ? Number(
            Math.min(100, (upcomingSoldSeats / seatStats.totalUpcomingSeats) * 100).toFixed(2)
          )
        : 0;

    const movieExpenses = await this.findExpensesInPeriod({
      ...periodRange, model: financeMode === 'SIMULATED' ? PlannedExpense : Expense,
      match: { ...roomFilterMatch, movieId: movie._id },
    });
    const directExpenses = movieExpenses.filter((entry) => entry.kind === 'DIRECT_MOVIE')
      .reduce((sum, entry) => sum + entry.amount, 0);
    const allocatedExpenses = movieExpenses.filter((entry) => entry.kind !== 'DIRECT_MOVIE')
      .reduce((sum, entry) => sum + entry.amount, 0);
    const totalExpenses = directExpenses + allocatedExpenses;
    const hasExpenseData = movieExpenses.length > 0;
    const profit = hasExpenseData ? totalRevenue - totalExpenses : null;
    const profitMargin =
      profit !== null && totalRevenue > 0
        ? Number(((profit / totalRevenue) * 100).toFixed(1))
        : null;
    const roi =
      totalExpenses > 0
        ? Number(((profit / totalExpenses) * 100).toFixed(1))
        : null;

    const showtimesList = showtimes.map((st) => {
      const sId = String(st._id);
      const seatInfo = seatStats.perShowtimeMap.get(sId);
      const bkInfo = stBookingStatsMap.get(sId) || { tickets: 0, revenue: 0, orders: 0 };
      const totalSeats = seatInfo?.totalSeats ?? 0;
      const soldSeats = seatInfo?.bookedSeatsFromSeatDoc || 0;
      const holdingSeats = seatInfo?.holdingSeats || 0;
      const unsoldSeats = Math.max(0, totalSeats - soldSeats - holdingSeats);
      const occ =
        totalSeats > 0 ? Number(Math.min(100, (soldSeats / totalSeats) * 100).toFixed(2)) : 0;
      const lifecycle = seatInfo?.lifecycle || this.resolveShowtimeLifecycle(st, now);

      return {
        id: st._id,
        roomId: st.roomId?._id || st.roomId || null,
        roomNumber: st.roomId?.roomNumber || null,
        roomName: st.roomId?.name || st.roomName,
        shortRoomName: st.roomId?.shortName || st.roomName,
        roomType: st.roomId?.roomType || null,
        cinemaName: st.cinemaId?.name || "D'AVENOR Thanh Khê Plaza",
        startTime: st.startTime,
        endTime: st.endTime,
        price: st.price,
        totalSeats,
        hasSeatRecords: Boolean(seatInfo?.hasSeatRecords),
        soldSeats,
        holdingSeats,
        unsoldSeats,
        bookableAvailableSeats: seatInfo?.bookableAvailableSeats || 0,
        closedUnsoldSeats: unsoldSeats - (seatInfo?.bookableAvailableSeats || 0),
        occupancyRate: occ,
        isSoldOut: soldOutIds.has(sId),
        revenue: bkInfo.revenue,
        revenueFormatted: formatCurrency(bkInfo.revenue),
        ordersCount: bkInfo.orders,
        lifecycleStatus: lifecycle,
      };
    });

    const soldOutShowtimesCount = showtimesList.filter(
      (s) => s.lifecycleStatus !== 'CANCELLED' && s.isSoldOut
    ).length;

    return {
      financialPresentation: financialPresentation(financeMode),
      movie: {
        id: movie._id,
        title: movie.title,
        slug: movie.slug,
        poster: movie.posterUrl || movie.poster,
        banner: movie.bannerUrl,
        duration: movie.duration,
        genre: movie.genre,
        ageRating: movie.ageRating,
        director: movie.director,
        cast: Array.isArray(movie.cast) ? movie.cast.map((c) => c.name).join(', ') : '',
        status: movie.status,
        rating: reviewSummary.rating,
        ratingCount: reviewSummary.ratingCount,
      },
      stats: {
        totalRevenue,
        showtimeBoundRevenue: showtimeBoundRevenueTotal,
        unclassifiedRevenue: totalRevenue - totalTicketRevenue - totalConcessionRevenue,
        ticketRevenue: totalTicketRevenue,
        concessionRevenue: totalConcessionRevenue,
        revenueFormatted: formatCurrency(totalRevenue),
        totalTickets,
        transactionTicketsSold: totalTickets,
        bookedSeats,
        holdingSeats: totalHolding,
        availableSeats,
        completedSellableSeats: seatStats.totalCompletedSeats,
        completedSoldSeats,
        completedUnsoldSeats,
        completedOccupancyRate,
        upcomingSellableSeats: seatStats.totalUpcomingSeats,
        upcomingSoldSeats,
        upcomingAvailableSeats,
        upcomingOccupancyRate,
        lockedUpcomingUnsoldSeats,
        totalSeats: totalSellable,
        showtimesCount: activeShowtimes.length,
        cancelledShowtimesCount: showtimes.length - activeShowtimes.length,
        soldOutShowtimesCount,
        missingSeatShowtimesCount: seatStats.missingSeatShowtimesCount,
        closedUnsoldSeats: availableSeats - upcomingAvailableSeats,
        profitKnown: hasExpenseData,
        profitBasis: financeMode === 'SIMULATED' ? 'PLANNED_EXPENSES_ONLY' : 'RECORDED_EXPENSES_ONLY',
        avgOccupancy,
        overallOccupancyRate: avgOccupancy,
        hasExpenseData,
        directExpenses,
        directExpensesFormatted: formatCurrency(directExpenses),
        allocatedExpenses,
        allocatedExpensesFormatted: formatCurrency(allocatedExpenses),
        totalExpenses,
        totalExpensesFormatted: formatCurrency(totalExpenses),
        profit,
        profitFormatted: profitFormatted(profit),
        profitMargin,
        roi,
        profitStatus: profitStatusFor(profit),
        profitStatusLabel: profitLabel(profit, financeMode === 'SIMULATED'),
      },
      expensesList: movieExpenses.map((e) => ({
        id: e._id,
        costCode: e.costCode,
        title: e.title,
        type: e.type,
        categoryLabel: EXPENSE_CATEGORY_LABELS[e.type] || e.type,
        amount: e.amount,
        formattedAmount: formatCurrency(e.amount),
        date: e.date,
        notes: e.notes,
      })),
      trend: Object.values(dailyMap),
      showtimesList,
      ratingBreakdown: reviewSummary.ratingBreakdown,
      reviews: reviewSummary.reviews,
    };
  }

  /**
   * 4. TAB THỐNG KÊ SUẤT CHIẾU (SHOWTIME ANALYTICS)
   */
  async getShowtimesStats(filters = {}, { paginate = true, purchaseSales } = {}) {
    const financeMode = selectedFinanceMode(filters);
    const {
      status,
      search = '',
      page = 1,
      limit = 15,
    } = filters;

    const parsedDate = this.resolvePeriodFilter(filters);
    const financialEnd = new Date(Math.min(+parsedDate.end, Date.now()));
    const { start, end, showtimeEnd, label } = parsedDate;

    const allRooms = await Room.find({}).sort({ roomNumber: 1 }).lean();
    const roomMap = new Map(allRooms.map((r) => [String(r._id), r]));
    const { match: showtimeFilterMatch } = await this.buildShowtimeFilter(
      filters,
      allRooms
    );

    const purchases = purchaseSales?.filter(booking => booking.salesNet > 0 &&
      (!financeMode || booking.paymentStatus === financeMode));
    const query = purchases ? { _id: { $in: purchases.map(booking => booking.showtimeId) } } : {
      ...showtimeFilterMatch,
      startTime: { $gte: start, $lte: showtimeEnd || end },
    };

    let showtimes = await Showtime.find(query)
      .populate('movieId', 'title poster posterUrl status duration genre releaseDate releaseEndDate releaseMonths')
      .populate('cinemaId', 'name city')
      .populate('roomId', 'roomNumber name shortName roomType formatFeature totalSeats status')
      .sort({ startTime: -1, _id: -1 })
      .lean();

    const { movies: periodMoviesDocs, schedulePolicyWarning } =
      await this.resolveActiveMoviesInPeriod({
        periodShowtimes: showtimes,
      });

    const now = new Date();
    if (status && status !== 'ALL') {
      showtimes = showtimes.filter((st) => {
        const lc = this.resolveShowtimeLifecycle(st, now);
        if (status === 'FINISHED') return lc === 'COMPLETED';
        return lc === status;
      });
    }

    if (search && search.trim().length > 0) {
      const term = search.toLowerCase().trim();
      showtimes = showtimes.filter(
        (st) =>
          (st.movieId?.title && st.movieId.title.toLowerCase().includes(term)) ||
          (st.roomName && st.roomName.toLowerCase().includes(term)) ||
          (st.roomId?.name && st.roomId.name.toLowerCase().includes(term)) ||
          (st.roomId?.roomType && st.roomId.roomType.toLowerCase().includes(term))
      );
    }

    const total = showtimes.length;
    const pageSize = Math.min(300, Math.max(1, Number.parseInt(limit, 10) || 15));
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const currentPage = Math.min(totalPages, Math.max(1, Number.parseInt(page, 10) || 1));
    const startIndex = (currentPage - 1) * pageSize;
    const sortKey = ['revenue', 'occupancyRate'].includes(filters.sortBy) ? filters.sortBy : null;
    if (filters.scheduleOrder === 'cinema-day') {
      const hoursDirection = filters.sortOrder === 'desc' && !sortKey ? -1 : 1;
      const days = new Map(showtimes.map(slot => [String(slot._id), businessDate(slot.startTime)]));
      showtimes.sort((a, b) => days.get(String(b._id)).localeCompare(days.get(String(a._id)))
        || hoursDirection * (+a.startTime - +b.startTime)
        || (a.roomId?.roomNumber ?? Infinity) - (b.roomId?.roomNumber ?? Infinity)
        || String(a._id).localeCompare(String(b._id)));
    }
    const pageShowtimes = paginate && !sortKey
      ? showtimes.slice(startIndex, startIndex + pageSize)
      : showtimes;
    const ids = pageShowtimes.map((slot) => slot._id);

    const movieIds = [...new Set(pageShowtimes.map(slot => slot.movieId?._id?.toString()).filter(Boolean))];
    const businessMonth = businessDate(now).slice(0, 7);
    const monthStart = new Date(`${businessMonth}-01T00:00:00+07:00`);
    const previousDay = new Date(monthStart.getTime() - 24 * 60 * 60 * 1000);
    const [orders, seatStats, currentMovieSlots] = await Promise.all([
      purchases ?? Booking.find({
        showtimeId: { $in: ids },
        createdAt: { $lte: financialEnd },
        status: 'PAID',
        paymentStatus: financeMode || validPayments,
      })
        .select('showtimeId userId customerPhone totalAmount paymentStatus seats priceSnapshot concessions')
        .lean(),
      this.computeShowtimeSeatStats(showtimes, roomMap, now),
      Showtime.find({
        movieId: { $in: movieIds },
        cancelledAt: null,
        startTime: { $gte: previousDay, $lt: new Date(`${nextBusinessMonth(businessMonth)}-01T00:00:00+07:00`) },
      }).select('movieId startTime endTime cleaningMinutes isLocked').lean(),
    ]);
    const soldOutIds = await soldOutShowtimeIds(showtimes, seatStats, roomMap);
    const slotsByMovie = new Map();
    for (const slot of currentMovieSlots) {
      const id = String(slot.movieId);
      if (!slotsByMovie.has(id)) slotsByMovie.set(id, []);
      slotsByMovie.get(id).push(slot);
    }
    const movieStatuses = new Map();

    if (!purchases) await attachBookingSales(orders);
    const orderMap = new Map();
    for (const order of orders) {
      const id = String(order.showtimeId);
      if (!orderMap.has(id)) orderMap.set(id, []);
      orderMap.get(id).push(order);
    }

    const items = pageShowtimes.map((st) => {
      const movieKey = st.movieId?._id?.toString();
      if (movieKey && !movieStatuses.has(movieKey)) {
        movieStatuses.set(movieKey, getMovieReleaseStatus(st.movieId, slotsByMovie.get(movieKey) || [], now));
      }
      const bookings = orderMap.get(String(st._id)) || [];
      const customers = new Set(
        bookings.map((booking) => String(booking.userId || booking.customerPhone || booking._id))
      );
      const revenue = bookings.reduce((sum, booking) => sum + recognizedRevenue(booking), 0);
      const split = bookings.reduce((result, booking) => {
        const { ticketRev, concessionRev, unclassifiedRevenue } = bookingRevenueBreakdown(booking);
        result.ticketRevenue += ticketRev;
        result.concessionRevenue += concessionRev;
        result.unclassifiedRevenue += unclassifiedRevenue;
        return result;
      }, { ticketRevenue: 0, concessionRevenue: 0, unclassifiedRevenue: 0 });
      const simulatedRevenue = bookings.reduce(
        (sum, booking) => sum + (booking.paymentStatus === 'SIMULATED' ? recognizedRevenue(booking) : 0), 0
      );

      const seats = seatStats.perShowtimeMap.get(String(st._id));
      const roomDoc = roomMap.get(String(st.roomId?._id || st.roomId));
      const { lifecycle, totalSeats, holdingSeats, hasSeatRecords, bookableAvailableSeats } = seats;
      const bookedSeats = seats.bookedSeatsFromSeatDoc;
      const availableSeats = Math.max(0, totalSeats - bookedSeats - holdingSeats);
      const occupancyRate = totalSeats > 0
        ? Number(((bookedSeats / totalSeats) * 100).toFixed(2))
        : 0;
      let showtimeStatus = 'UPCOMING';
      if (lifecycle === 'CANCELLED') showtimeStatus = 'CANCELLED';
      else if (lifecycle === 'COMPLETED') showtimeStatus = 'FINISHED';
      else if (lifecycle === 'CLEANING') showtimeStatus = 'CLEANING';
      else if (lifecycle === 'NOW_SHOWING') showtimeStatus = 'NOW_SHOWING';
      else if (st.isLocked) showtimeStatus = 'LOCKED';

      const lockedUpcomingUnsoldSeats = seats.lockedUpcomingUnsoldSeats;
      const completedUnsoldSeats = ['COMPLETED', 'NOW_SHOWING', 'CLEANING'].includes(lifecycle)
        ? availableSeats : 0;

      const customerCount = customers.size > 0 ? customers.size : bookings.length;

      return {
        id: st._id,
        movieId: st.movieId?._id || st.movieId || null,
        movieTitle: st.movieId?.title || 'Phim rạp',
        moviePoster: st.movieId?.posterUrl || st.movieId?.poster || '',
        cinemaName: st.cinemaId?.name || "D'AVENOR Thanh Khê Plaza",
        roomId: st.roomId?._id || st.roomId || null,
        roomNumber: st.roomId?.roomNumber || roomDoc?.roomNumber || null,
        roomName: st.roomId?.name || st.roomName,
        shortRoomName: st.roomId?.shortName || roomDoc?.shortName || st.roomName,
        roomType: st.roomId?.roomType || roomDoc?.roomType || null,
        format: st.roomId?.roomType || st.formatFeature || 'IMAX Laser',
        startTime: st.startTime,
        endTime: st.endTime,
        price: st.price,
        totalSeats,
        hasSeatRecords,
        customerCount,
        orderCount: bookings.length,
        bookedSeats,
        holdingSeats,
        availableSeats,
        bookableAvailableSeats,
        unopenedSeats: seats.unopenedSeats || 0,
        closedUnsoldSeats: Math.max(0, availableSeats - bookableAvailableSeats - (seats.unopenedSeats || 0)),
        missingRoom: !roomDoc,
        lockedUpcomingUnsoldSeats,
        completedUnsoldSeats,
        isBookableUpcoming: Boolean(seats.isWithinImmediateSalesWindow),
        isWithinImmediateSalesWindow: Boolean(seats.isWithinImmediateSalesWindow),
        isLocked: Boolean(st.isLocked),
        occupancyRate,
        isSoldOut: soldOutIds.has(String(st._id)),
        revenue,
        ...split,
        verifiedRevenue: revenue - simulatedRevenue,
        simulatedRevenue,
        revenueFormatted: formatCurrency(revenue),
        status: showtimeStatus,
        lifecycleStatus: lifecycle,
        movieStatus: movieStatuses.get(movieKey) || null,
        saleStatus: lifecycle !== 'UPCOMING' ? 'CLOSED'
          : !seats.isBookableUpcoming ? 'UNAVAILABLE'
          : !seats.isWithinImmediateSalesWindow ? 'NOT_OPEN'
          : bookableAvailableSeats > 0 ? 'OPEN' : 'SOLD_OUT',
      };
    });

    if (sortKey) {
      const direction = filters.sortOrder === 'asc' ? 1 : -1;
      items.sort((left, right) => (filters.scheduleOrder === 'cinema-day' && sortKey === 'occupancyRate'
        ? Number(right.hasSeatRecords) - Number(left.hasSeatRecords) : 0)
        || direction * (left[sortKey] - right[sortKey]));
    }
    const visibleItems = paginate && sortKey ? items.slice(startIndex, startIndex + pageSize) : items;
    const seatScope=seatBreakdown();
    for(const seat of seatStats.perShowtimeMap.values())addSeatBreakdown(seatScope,seat);
    return {
      timeRangeLabel: label,
      financialPresentation: financialPresentation(financeMode),
      schedulePolicyWarning,
      total,
      soldOutShowtimesCount: soldOutIds.size,
      soldOutScopeCount: [...seatStats.perShowtimeMap.values()].filter(seat => seat.lifecycle !== 'CANCELLED').length,
      lifecycleAsOf: now,
      capacityPeriodBasis: 'SHOWTIME_START_TIME',
      revenueBasis: purchases ? 'BOOKING_DATE' : 'SHOWTIME_START_TIME',
      seatScope,
      missingSeatShowtimesOnPage: visibleItems.filter(st=>seatStats.missingSeatShowtimeIds.includes(String(st.id))).length,
      page: currentPage,
      totalPages,
      items: visibleItems,
      periodMovies: periodMoviesDocs.map((m) => ({
        id: String(m._id),
        _id: String(m._id),
        title: m.title,
        poster: m.posterUrl || m.poster || '',
      })),
      rooms: allRooms.map((r) => ({
        id: String(r._id),
        roomNumber: r.roomNumber,
        name: r.name,
        shortName: r.shortName,
        roomType: r.roomType,
        totalSeats: r.totalSeats,
      })),
    };
  }

  /**
   * 4.1 CHI TIẾT 1 SUẤT CHIẾU & SƠ ĐỒ GHẾ THỰC TẾ
   */
  async getShowtimeDetailStats(showtimeId, filters = {}) {
    const financeMode = selectedFinanceMode(filters);
    const showtime = await Showtime.findById(showtimeId)
      .populate('movieId')
      .populate('cinemaId')
      .populate('roomId', 'roomNumber name shortName roomType formatFeature totalSeats status')
      .lean();

    if (!showtime) {
      throw new Error('Không tìm thấy suất chiếu yêu cầu');
    }

    const bookings = await Booking.find({
      showtimeId: showtime._id,
      status: 'PAID',
      paymentStatus: financeMode || validPayments,
    })
      .sort({ createdAt: -1 })
      .lean();

    await attachBookingSales(bookings);
    const totalRevenue = bookings.reduce((sum, booking) => sum + recognizedRevenue(booking), 0);
    const verifiedRevenueTotal = bookings.reduce(
      (sum, booking) => sum + (booking.paymentStatus === 'VERIFIED' ? recognizedRevenue(booking) : 0),
      0
    );
    const simulatedRevenueTotal = bookings.reduce(
      (sum, booking) =>
        sum + (booking.paymentStatus === 'SIMULATED' ? recognizedRevenue(booking) : 0),
      0
    );

    const dbSeats = await ShowtimeSeat.find({ showtimeId: showtime._id }).lean();
    const now = new Date();
    const lifecycle = this.resolveShowtimeLifecycle(showtime, now);
    const rows = new Map();
    for (const seat of dbSeats.sort(
      (left, right) => left.row.localeCompare(right.row) || left.col - right.col
    )) {
      if (!rows.has(seat.row)) rows.set(seat.row, { row: seat.row, type: seat.type, seats: [] });
      const effectiveStatus =
        seat.status === 'HOLDING' && (!seat.holdExpiresAt || new Date(seat.holdExpiresAt) <= now)
          ? 'AVAILABLE'
          : seat.status;
      rows.get(seat.row).seats.push({
        code: seat.seatNumber,
        row: seat.row,
        col: seat.col,
        type: seat.type,
        status: effectiveStatus,
      });
    }
    const seatMatrix = [...rows.values()];
    const hasSeatRecords = dbSeats.length > 0;
    const totalRoomSeats = lifecycle === 'CANCELLED' ? 0 : hasSeatRecords ? dbSeats.length : Number(showtime.roomId?.totalSeats || 0);
    const bookedCount = totalRoomSeats && hasSeatRecords
      ? dbSeats.filter((seat) => seat.status === 'BOOKED').length
      : 0;
    const holdingCount = totalRoomSeats && hasSeatRecords
      ? dbSeats.filter(
          (seat) =>
            seat.status === 'HOLDING' && seat.holdExpiresAt && new Date(seat.holdExpiresAt) > now
        ).length
      : 0;
    const availableCount = Math.max(0, totalRoomSeats - bookedCount - holdingCount);
    const bookability = this.evaluateShowtimeBookability(showtime, {
      policy: await getBookingPolicy(),
      lifecycle,
      hasSeatRecords,
      roomDoc: showtime.roomId,
      now,
    });
    const bookableAvailableCount =
      hasSeatRecords && bookability.isWithinImmediateSalesWindow ? availableCount : 0;
    const lockedUpcomingUnsoldCount =
      hasSeatRecords && bookability.isLockedUpcoming ? availableCount : 0;
    const completedUnsoldCount =
      hasSeatRecords &&
      (lifecycle === 'COMPLETED' || lifecycle === 'NOW_SHOWING' || lifecycle === 'CLEANING')
        ? availableCount
        : 0;
    const occupancyRate = totalRoomSeats > 0
      ? Number(((bookedCount / totalRoomSeats) * 100).toFixed(2))
      : null;

    return {
      financialPresentation: financialPresentation(financeMode),
      showtime: {
        id: showtime._id,
        movieTitle: showtime.movieId?.title,
        moviePoster: showtime.movieId?.posterUrl || showtime.movieId?.poster,
        cinemaName: showtime.cinemaId?.name,
        roomId: showtime.roomId?._id || null,
        roomName: showtime.roomId?.name || showtime.roomName,
        roomType: showtime.roomId?.roomType || null,
        aisleAfterCol: 6,
        startTime: showtime.startTime,
        endTime: showtime.endTime,
        price: showtime.price,
        isLocked: Boolean(showtime.isLocked),
        lifecycleStatus: lifecycle,
        isBookableUpcoming: bookability.isWithinImmediateSalesWindow,
        isWithinImmediateSalesWindow: bookability.isWithinImmediateSalesWindow,
        format:
          showtime.roomId?.roomType ||
          showtime.formatFeature ||
          showtime.roomId?.formatFeature ||
          'IMAX Laser',
      },
      stats: {
        hasSeatRecords,
        totalSeats: totalRoomSeats,
        bookedCount,
        availableCount,
        bookableAvailableCount,
        closedUnsoldCount: availableCount - bookableAvailableCount,
        missingRoom: !showtime.roomId,
        lockedUpcomingUnsoldCount,
        completedUnsoldCount,
        holdingCount,
        occupancyRate,
        totalRevenue,
        verifiedRevenue: verifiedRevenueTotal,
        simulatedRevenue: simulatedRevenueTotal,
        revenueFormatted: formatCurrency(totalRevenue),
      },
      seatMatrix,
      bookings: bookings.map((b) => ({
        id: b._id,
        bookingCode: b.bookingCode,
        customerName: b.customerName,
        customerPhone: maskPhoneNumber(b.customerPhone),
        seats: b.seats,
        totalAmount: b.totalAmount,
        paymentMethod: b.paymentMethod,
        createdAt: b.createdAt,
      })),
    };
  }

  /**
   * 5. TAB THỐNG KÊ KHÁCH HÀNG (CUSTOMER ANALYTICS)
   */
  async getCustomersStats(filters = {}) {
    const {
      page = 1,
      limit = 10,
    } = filters;
    const { start, end, label } = this.resolvePeriodFilter(filters);

    const totalRegistered = await User.countDocuments({ role: { $ne: 'ADMIN' } });
    const newInPeriod = await User.countDocuments({
      role: { $ne: 'ADMIN' },
      createdAt: { $gte: start, $lte: end },
    });

    const { match } = await this.buildShowtimeFilter(filters);
    const slotIds = Object.keys(match).length ? await Showtime.find(match).distinct('_id') : null;
    const bookings = await Booking.find({
      createdAt: { $gte: start, $lte: end },
      ...(slotIds ? { showtimeId: { $in: slotIds } } : {}),
      status: 'PAID',
      paymentStatus: validPayments,
    })
      .sort({ createdAt: 1 })
      .lean();

    const customerAggregation = {};
    bookings.forEach((b) => {
      const key = b.customerPhone || b.customerEmail || b.customerName;
      if (!key) return;

      if (!customerAggregation[key]) {
        customerAggregation[key] = {
          name: b.customerName || 'Khách hàng',
          phone: b.customerPhone || '',
          email: b.customerEmail || '',
          successfulOrders: 0,
          totalTickets: 0,
          totalSpend: 0,
          firstBooking: b.createdAt,
          lastBooking: b.createdAt,
        };
      }

      customerAggregation[key].successfulOrders += 1;
      customerAggregation[key].totalTickets += countSeatsFromString(b.seats);
      customerAggregation[key].totalSpend += recognizedRevenue(b);
      if (new Date(b.createdAt) > new Date(customerAggregation[key].lastBooking)) {
        customerAggregation[key].lastBooking = b.createdAt;
      }
    });

    const customersList = Object.values(customerAggregation);
    const transactingCount = customersList.length;
    const returningCount = customersList.filter((c) => c.successfulOrders >= 2).length;
    const totalSpendAll = customersList.reduce((sum, c) => sum + c.totalSpend, 0);
    const avgSpendPerCustomer =
      transactingCount > 0 ? Math.round(totalSpendAll / transactingCount) : 0;

    customersList.sort((a, b) => b.totalSpend - a.totalSpend);

    const total = customersList.length;
    const startIndex = (page - 1) * limit;
    const paginatedCustomers = customersList
      .slice(startIndex, startIndex + Number(limit))
      .map((c, i) => ({
        rank: startIndex + i + 1,
        name: c.name,
        maskedPhone: maskPhoneNumber(c.phone),
        successfulOrders: c.successfulOrders,
        totalTickets: c.totalTickets,
        totalSpend: c.totalSpend,
        spendFormatted: formatCurrency(c.totalSpend),
        lastBooking: c.lastBooking,
      }));

    return {
      timeRangeLabel: label,
      metrics: {
        totalRegistered,
        newInPeriod,
        transactingCount,
        returningCount,
        avgSpendPerCustomer,
        avgSpendFormatted: formatCurrency(avgSpendPerCustomer),
      },
      customersRanking: paginatedCustomers,
      total,
      page: Number(page),
      totalPages: Math.ceil(total / limit) || 1,
    };
  }

  /**
   * 6. TAB ĐÁNH GIÁ (REVIEW ANALYTICS)
   */
  async getReviewsStats(filters = {}) {
    const movies = await Movie.find({}).lean().then(verifyMovieReviewAttendance);
    const period = filters.timeRange || filters.month || filters.year ? this.resolvePeriodFilter(filters) : null;

    let totalReviews = 0;
    let sumRating = 0;
    const starCounts = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };

    const movieReviewsList = movies.map((movie) => {
      const reviews = period ? (movie.reviews || []).filter(review => {
        const date = new Date(review.createdAt || 0);
        return date >= period.start && date <= period.end;
      }) : movie.reviews;
      const summary = summarizeReviews(reviews);
      totalReviews += summary.verifiedRatingCount;
      for (const review of summary.reviews) {
        if (review.rating === null) continue;
        starCounts[review.rating]++;
        sumRating += review.rating;
      }
      return {
        id: movie._id,
        title: movie.title,
        poster: movie.posterUrl || movie.poster,
        rating: summary.rating,
        totalReviews: summary.verifiedRatingCount,
        breakdown: summary.ratingBreakdown,
        reviews: summary.reviews,
      };
    });
    const avgRating = totalReviews > 0 ? Number((sumRating / totalReviews).toFixed(1)) : null;

    const topRatedMovies = [...movieReviewsList]
      .filter((m) => m.totalReviews >= 2)
      .sort((a, b) => b.rating - a.rating || b.totalReviews - a.totalReviews)
      .slice(0, 5);

    const mostReviewedMovies = [...movieReviewsList]
      .filter(movie => movie.totalReviews > 0)
      .sort((a, b) => b.totalReviews - a.totalReviews)
      .slice(0, 5);

    return {
      metrics: {
        avgRating,
        totalReviews,
        topRatedMovie: topRatedMovies[0] || null,
        mostReviewedMovie: mostReviewedMovies[0] || null,
      },
      starDistribution: [
        {
          star: 5,
          count: starCounts[5],
          percent:
            totalReviews > 0 ? Number(((starCounts[5] / totalReviews) * 100).toFixed(1)) : 0,
        },
        {
          star: 4,
          count: starCounts[4],
          percent:
            totalReviews > 0 ? Number(((starCounts[4] / totalReviews) * 100).toFixed(1)) : 0,
        },
        {
          star: 3,
          count: starCounts[3],
          percent:
            totalReviews > 0 ? Number(((starCounts[3] / totalReviews) * 100).toFixed(1)) : 0,
        },
        {
          star: 2,
          count: starCounts[2],
          percent:
            totalReviews > 0 ? Number(((starCounts[2] / totalReviews) * 100).toFixed(1)) : 0,
        },
        {
          star: 1,
          count: starCounts[1],
          percent:
            totalReviews > 0 ? Number(((starCounts[1] / totalReviews) * 100).toFixed(1)) : 0,
        },
      ],
      movies: movieReviewsList,
    };
  }

  /**
   * 7. XUẤT BÁO CÁO FILE CSV (UTF-8 BOM CHO EXCEL TIẾNG VIỆT - MỤC XI)
   * Dùng cùng dữ liệu với các API thống kê.
   */
  async exportStatistics(type = 'revenue', filters = {}) {
    const selectedMovie = mongoose.Types.ObjectId.isValid(filters.movieId)
      ? await Movie.findById(filters.movieId).select('title').lean() : null;
    const { start, end, label } = this.resolvePeriodFilter(filters);
    const nowStr = new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });

    let csvContent = '\uFEFF'; // BOM UTF-8
    const movieScopeCsv = selectedMovie ? `Phim,${csvTitle(selectedMovie.title)}\n` : '';

    const operationalOnly = filters.operationalOnly === 'true';
    if (type === 'overview') {
      const data = await this.getOverviewStats(filters);
      csvContent += `BÁO CÁO TỔNG HỢP HOẠT ĐỘNG KINH DOANH - D'AVENOR CINEMA\n`;
      csvContent += `Khoảng thời gian: ${label} (${formatVietnamDateKey(start)} - ${formatVietnamDateKey(end)})\n`;
      csvContent += `Thời điểm xuất: ${nowStr}\n\n`;
      csvContent += movieScopeCsv;
      if (!operationalOnly) csvContent += financeCsv(data.finance, filters.financeMode === 'SYSTEM');
      csvContent += `CHỈ SỐ KINH DOANH TỔNG HỢP\n`;
      if (!operationalOnly) {
        csvContent += `Doanh thu thuần (Theo thời điểm giao dịch),${data.kpis.netRevenue.value}\n`;
        if (!data.finance) {
          csvContent += `Doanh thu thực đã xác minh,${data.revenueSplitByPaymentStatus.verifiedRevenue}\n`;
          csvContent += `Doanh thu mô phỏng,${data.revenueSplitByPaymentStatus.simulatedRevenue}\n`;
        }
        csvContent += `Doanh thu vé xem phim,${data.kpis.ticketRevenue.value}\n`;
        csvContent += `Doanh thu bắp nước,${data.kpis.concessionRevenue.value}\n`;
      }
      csvContent += `Số vé hợp lệ đã bán (Theo thời điểm giao dịch),${data.kpis.validTicketsSold.value}\n`;
      csvContent += `Số đơn đặt thành công,${data.kpis.validTicketsSold.successfulOrders}\n`;
      csvContent += `Số đơn hủy/hoàn,${data.kpis.validTicketsSold.cancelledOrders}\n`;
      csvContent += `Số bộ phim có lịch chiếu,${data.kpis.distinctMovies.value}\n`;
      csvContent += `Tổng suất chiếu hoạt động,${data.kpis.totalShowtimes.value}\n`;
      csvContent += `Suất đã chiếu,${data.kpis.totalShowtimes.completedCount}\n`;
      csvContent += `Suất đang chiếu,${data.kpis.totalShowtimes.nowShowingCount}\n`;
      csvContent += `Suất đang dọn phòng,${data.kpis.totalShowtimes.cleaningCount}\n`;
      csvContent += `Suất sắp chiếu,${data.kpis.totalShowtimes.upcomingCount}\n`;
      csvContent += `Suất đã hủy,${data.kpis.totalShowtimes.cancelledCount}\n`;
      csvContent += `Tổng số ghế mở bán của các suất trong kỳ,${data.occupancy.totalSellable}\n`;
      csvContent += `Tổng số ghế đã đặt của các suất trong kỳ,${data.occupancy.booked}\n`;
      csvContent += `Ghế chưa mở bán,${data.occupancy.beyondWindowBookableSeats || 0}\n`;
      csvContent += `Tổng số ghế trống vật lý,${data.occupancy.available}\n`;
      csvContent += `Ghế không bán được (Suất đã/đang chiếu),${data.occupancy.completedUnsoldSeats}\n`;
      csvContent += `Ghế thực sự còn được phép đặt (Suất sắp chiếu mở bán),${data.occupancy.upcomingAvailableSeats}\n`;
      csvContent += `Tỷ lệ bán vé trên tổng ghế mở bán toàn kỳ (%),${data.occupancy.rate}%\n`;
      csvContent += `Tỷ lệ lấp đầy của các suất đã chiếu (%),${data.occupancy.completedOccupancyRate ?? 0}%\n`;
      csvContent += `Tỷ lệ đặt trước của các suất sắp chiếu (%),${data.occupancy.upcomingOccupancyRate ?? 0}%\n`;
      if (!operationalOnly) {
        const refunds = data.kpis.netRevenue;
        csvContent += `Giá trị đơn đã hủy,${refunds.cancelledAmount}\n`;
        csvContent += `Tổng số tiền đã hoàn,${refunds.totalRefundedAmount}\n`;
        csvContent += `Hoàn tiền xác minh,${refunds.verifiedRefundedAmount}\n`;
        csvContent += `Hoàn tiền mô phỏng,${refunds.simulatedRefundedAmount}\n`;
        csvContent += `Chờ hoàn tiền,${refunds.pendingRefundAmount}\n`;
        csvContent += `Đơn thiếu số tiền hoàn,${refunds.missingRefundAmountCount}\n`;
        csvContent += `Tổng chi phí trong kỳ,${data.kpis.totalExpenses.hasExpenseData ? data.kpis.totalExpenses.value : 'Chưa ghi nhận'}\n`;
        csvContent += `Lợi nhuận rạp tạm tính,${data.kpis.profit.value ?? 'Chưa đủ dữ liệu'}\n`;
        csvContent += `Biên lợi nhuận (%),${data.kpis.profit.margin != null ? data.kpis.profit.margin + '%' : 'Chưa đủ dữ liệu'}\n\n`;
      }
      csvContent += `HIỆU SUẤT CÔNG SUẤT THEO PHÒNG VẬT LÝ\n`;
      csvContent += `Phòng,Loại phòng,Ghế vật lý,Số suất chiếu,Tổng ghế mở bán,Ghế đã bán,Ghế trống,Tỷ lệ lấp đầy (%)${operationalOnly?"":",Doanh thu (đ)"}\n`;
      (data.roomOccupancyBreakdown || []).forEach((r) => {
        csvContent += `"${r.roomName}","${r.roomType}",${r.physicalSeats},${r.showtimesCount},${r.totalSellableSeats},${r.soldSeats},${r.unsoldSeats},${r.occupancyRate}%${operationalOnly?"":","+r.revenue}\n`;
      });
    } else if (type === 'revenue') {
      const data = await this.getRevenueStats(filters);
      csvContent += `BÁO CÁO DOANH THU, CHI PHÍ & LỢI NHUẬN - D'AVENOR CINEMA\n`;
      csvContent += `Khoảng thời gian: ${label} (${formatVietnamDateKey(start)} - ${formatVietnamDateKey(end)})\n`;
      csvContent += `Thời điểm xuất: ${nowStr}\n\n`;
      csvContent += movieScopeCsv + financeCsv(data.finance, filters.financeMode === 'SYSTEM');
      csvContent += `CHỈ SỐ TÀI CHÍNH TỔNG QUAN\n`;
      if (!data.finance) {
        csvContent += `Doanh thu thực đã xác minh,${data.metrics.verifiedRevenue}\n`;
        csvContent += `Doanh thu mô phỏng,${data.metrics.simulatedRevenue}\n`;
      }
      csvContent += `Tổng doanh thu hợp lệ,${data.metrics.totalRevenue}\n`;
      csvContent += `Doanh thu gộp trước chiết khấu,${data.metrics.grossRevenue}\n`;
      csvContent += `Tổng số tiền đã hoàn,${data.metrics.totalRefundedAmount}\n`;
      csvContent += `Hoàn tiền xác minh,${data.metrics.verifiedRefundedAmount}\n`;
      csvContent += `Hoàn tiền mô phỏng,${data.metrics.simulatedRefundedAmount}\n`;
      csvContent += `Đơn thiếu số tiền hoàn,${data.metrics.missingRefundAmountCount}\n`;
      csvContent += `Chờ hoàn tiền,${data.metrics.pendingRefundAmount}\n`;
      csvContent += `Doanh thu chưa phân loại,${data.metrics.unclassifiedRevenue}\n`;
      csvContent += `Giá trị đơn đã hủy,${data.metrics.cancelledAmount}\n`;
      csvContent += `Doanh thu thuần,${data.metrics.netRevenue}\n`;
      csvContent += `Doanh thu vé xem phim,${data.metrics.ticketRevenue}\n`;
      csvContent += `Doanh thu bắp nước,${data.metrics.concessionRevenue}\n`;
      csvContent += `Tổng chi phí phát sinh,${data.metrics.hasExpenseData ? data.metrics.totalExpenses : 'Chưa ghi nhận'}\n`;
      csvContent += `${data.financialPresentation.profitLabel},${data.metrics.profit ?? 'Chưa xác định'}\n`;
      csvContent += `Tỷ suất lợi nhuận (%),${data.metrics.profitMargin != null ? data.metrics.profitMargin + '%' : 'Chưa đủ dữ liệu'}\n`;
      csvContent += `Trạng thái kinh doanh,${data.metrics.profitStatusLabel}\n`;
      csvContent += `Tổng số vé bán ra,${data.metrics.totalTicketsSold}\n\n`;

      csvContent += `PHÂN TÍCH DOANH THU, CHI PHÍ & LỢI NHUẬN TỪNG BỘ PHIM\n`;
      csvContent += `Bộ phim,Số suất chiếu,Số vé bán,Doanh thu vé (đ),Doanh thu bắp nước (đ),Doanh thu thuần (đ),Chi phí bản quyền & trực tiếp (đ),Chi phí vận hành phân bổ (đ),Tổng chi phí (đ),Lợi nhuận (đ),Biên LN (%),ROI (%),Trạng thái\n`;
      (data.movieRevenueRows || []).forEach((mv) => {
        csvContent += `${csvTitle(mv.title)},${mv.showtimesCount},${mv.tickets},${mv.ticketRevenue},${mv.concessionRevenue},${mv.netRevenue},${mv.hasExpenseData ? mv.directExpenses : 'N/A'},${mv.hasExpenseData ? mv.allocatedOperationalCost : 'N/A'},${mv.hasExpenseData ? mv.totalCost : 'N/A'},${mv.profit ?? 'N/A'},${mv.profitMargin != null ? mv.profitMargin + '%' : 'N/A'},${mv.roi != null ? mv.roi + '%' : 'N/A'},"${mv.statusLabel}"\n`;
      });

      csvContent += data.finance ? '\nBẢNG KINH DOANH THEO THÁNG TRONG KỲ\n' : '\nBẢNG KINH DOANH THEO THÁNG TRONG NĂM\n';
      csvContent += `Tháng,Số vé bán,Số suất chiếu,Doanh thu thuần (đ),Doanh thu xác minh (đ),Doanh thu mô phỏng (đ),Chi phí (đ),Lợi nhuận tạm tính (đ),Biên LN (%),Trạng thái\n`;
      data.monthlyBreakdown.forEach((m) => {
        csvContent += `"${m.monthLabel}",${m.ticketsSold},${m.showtimesCount},${m.netRevenue},${m.verifiedRevenue},${m.simulatedRevenue},${m.hasExpenseData ? m.expenses : 'N/A'},${m.profit ?? 'N/A'},${m.profitMargin != null ? m.profitMargin + '%' : 'N/A'},"${m.statusLabel}"\n`;
      });

      csvContent += `\nCHI TIẾT THEO NGÀY\n`;
      csvContent += `Ngày,Số đơn hàng,Số vé bán,Doanh thu thuần (đ),Doanh thu xác minh (đ),Doanh thu mô phỏng (đ),Chi phí (đ),Lợi nhuận tạm tính (đ)\n`;
      data.revenueTableRows.forEach((r) => {
        const cost = data.finance && !r.hasExpenseData ? 'Chưa ghi nhận' : r.expense;
        csvContent += `"${r.date}",${r.orders},${r.tickets},${r.netRev},${r.verifiedRevenue ?? 0},${r.simulatedRevenue ?? 0},${cost},${r.profit ?? 'N/A'}\n`;
      });
    } else if (type === 'movies') {
      const data = await this.getMoviesStats(filters, { paginate: false });
      csvContent += `BÁO CÁO HIỆU SUẤT BÁN VÉ VÀ CÔNG SUẤT TỪNG PHIM - D'AVENOR CINEMA\n`;
      csvContent += `Khoảng thời gian: ${label}\n`;
      csvContent += `Thời điểm xuất: ${nowStr}\n\n`;
      csvContent += movieScopeCsv;
      if (filters.financeMode === 'SYSTEM') csvContent += `Nguồn chi tiết,${data.financialPresentation.source}\n`;
      csvContent += `Hạng,Tên phim,Thể loại,Trạng thái,Số suất chiếu,Suất đã chiếu,Suất sắp chiếu,Suất bán hết vé,Tổng ghế mở bán,Vé giao dịch trong kỳ,Ghế đã đặt (Suất trong kỳ),Ghế không bán được (Đã chiếu),Ghế thực sự còn đặt được (Sắp chiếu),Tỷ lệ bán vé toàn kỳ (%),Tỷ lệ lấp đầy suất đã chiếu (%),Tỷ lệ đặt trước suất sắp chiếu (%),Ghế đã bán trên suất đã mở bán,Tổng ghế trên suất đã mở bán,Tỷ lệ bán ghế trên suất đã mở bán (%)${operationalOnly?"":",Doanh thu thuần (đ),Doanh thu xác minh (đ),Doanh thu mô phỏng (đ),Chi phí trực tiếp (đ),Chi phí phân bổ (đ),Tổng chi phí (đ),Lợi nhuận (đ),Biên LN (%),ROI (%),Trạng thái LN"}\n`;

      data.items.forEach((m) => {
        csvContent += `${m.salesRank || ''},${csvTitle(m.title)},"${m.genre}","${m.status}",${m.showtimesCount},${m.completedShowtimesCount},${m.upcomingShowtimesCount},${m.soldOutShowtimesCount},${m.totalSellableSeats},${m.transactionTicketsSold},${m.showtimeBookedSeats},${m.completedUnsoldSeats},${m.upcomingAvailableSeats},${m.occupancyRate}%,${m.completedOccupancyRate ?? 0}%,${m.upcomingOccupancyRate ?? 0}%,${m.openedSold},${m.openedCapacity},${m.openedOccupancyRate==null?'':m.openedOccupancyRate.toFixed(2)+'%'}${operationalOnly?"":`,${m.revenue},${m.verifiedRevenue},${m.simulatedRevenue},${m.hasExpenseData ? m.directExpenses : 'N/A'},${m.hasExpenseData ? m.allocatedExpenses : 'N/A'},${m.hasExpenseData ? m.totalExpenses : 'N/A'},${m.profit ?? 'N/A'},${m.profitMargin != null ? m.profitMargin + '%' : 'N/A'},${m.roi != null ? m.roi + '%' : 'N/A'},"${m.statusLabel}"`}\n`;
      });
    } else if (type === 'showtimes') {
      const data = await this.getShowtimesStats(filters, { paginate: false });
      csvContent += `BÁO CÁO THỐNG KÊ SUẤT CHIẾU - D'AVENOR CINEMA\n`;
      csvContent += `Khoảng thời gian: ${label}\n`;
      csvContent += `Thời điểm xuất: ${nowStr}\n\n`;
      csvContent += movieScopeCsv;
      if (filters.financeMode === 'SYSTEM') csvContent += `Nguồn chi tiết,${data.financialPresentation.source}\n`;
      csvContent += `Tên phim,Cụm rạp,Phòng chiếu,Loại phòng,Thời gian chiếu,Tổng ghế,Khách đặt vé,Ghế đã bán,Ghế chưa mở bán,Ghế còn trống,Ghế đóng bán,Ghế còn đặt được,Tỷ lệ lấp đầy (%)${operationalOnly?"":",Doanh thu (đ),Doanh thu xác minh (đ),Doanh thu mô phỏng (đ)"},Trạng thái\n`;

      data.items.forEach((st) => {
        const timeFormatted = new Date(st.startTime).toLocaleString('vi-VN', {
          timeZone: 'Asia/Ho_Chi_Minh',
        });
        csvContent += `${csvTitle(st.movieTitle)},"${st.cinemaName}","${st.roomName}","${st.roomType}","${timeFormatted}",${st.totalSeats},${st.customerCount},${st.bookedSeats},${st.unopenedSeats},${st.availableSeats},${st.closedUnsoldSeats},${st.bookableAvailableSeats},${st.occupancyRate}%${operationalOnly?"":`,${st.revenue},${st.verifiedRevenue},${st.simulatedRevenue}`},"${st.status}"\n`;
      });
    } else if (type === 'customers') {
      const data = await this.getCustomersStats({ ...filters, limit: 200 });
      csvContent += `BÁO CÁO XẾP HẠNG KHÁCH HÀNG - D'AVENOR CINEMA\n`;
      csvContent += `Khoảng thời gian: ${label}\n`;
      csvContent += `Thời điểm xuất: ${nowStr}\n\n`;
      csvContent += `Hạng,Họ và tên,Số điện thoại (bảo mật),Số đơn thành công,Tổng số vé mua,Tổng chi tiêu thuần (đ),Lần đặt vé gần nhất\n`;

      data.customersRanking.forEach((c) => {
        const lastDate = c.lastBooking ? formatVietnamDateKey(c.lastBooking) : '—';
        csvContent += `${c.rank},"${c.name}","${c.maskedPhone}",${c.successfulOrders},${c.totalTickets},${c.totalSpend},"${lastDate}"\n`;
      });
    }

    return {
      fileName: `Bao_Cao_${type.toUpperCase()}_${new Date().toISOString().slice(0, 10)}.csv`,
      content: csvContent,
    };
  }
}

export default new StatisticsService();
