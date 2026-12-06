import { businessDate, getEffectiveReleaseDate, getMovieReleaseStatus, isMovieInReleaseWindow, isMoviePublic, startsAfterPublicMonth, bookingOpenTime, DEFAULT_BOOKING_POLICY, getBookingPolicy } from '../bookingPolicy.js';
import { summarizeReviews, verifyMovieReviewAttendance } from '../reviewSummary.js';
import { computeShowtimeLifecycle } from '../showtimeLifecycleService.js';
import { roomUnavailable } from '../roomMaintenance.js';
import mongoose from 'mongoose';
import Movie from '../../models/Movie.js';
import Showtime from '../../models/Showtime.js';
import ShowtimeSeat from '../../models/ShowtimeSeat.js';
import Booking from '../../models/Booking.js';
import Cinema from '../../models/Cinema.js';
import Room from '../../models/Room.js';
import Faq from '../../models/Faq.js';
import Concession from '../../models/Concession.js';
import Promotion from '../../models/Promotion.js';
import { ensurePricingConfig } from '../pricingConfigService.js';
import { getVNDateParts, getRelativeDayLabel } from './timezoneUtils.js';
import { calculateShowtimePrices, formatVND } from './pricingService.js';
import { getDailyDealForDate } from './dailyPromotionService.js';
import {
  SEAT_GRID_CONFIG,
  resolveCanonicalRoomType,
} from '../../utils/roomLayoutConfig.js';

/**
 * Kiểm tra một ghế trong ShowtimeSeat có thực sự đang trống tại thời điểm `nowDate` hay không.
 * - Ghế trống hợp lệ khi:
 *   + status === 'AVAILABLE'
 *   + HOẶC status === 'HOLDING' nhưng holdExpiresAt đã hết hạn (holdExpiresAt < nowDate)
 * - Ghế KHÔNG trống khi:
 *   + status === 'BOOKED'
 *   + HOẶC status === 'HOLDING' và (holdExpiresAt >= nowDate hoặc không có holdExpiresAt)
 */
export const isSeatAvailableAt = (seat, nowDate = new Date()) => {
  if (!seat || typeof seat !== 'object') return false;
  const status = String(seat.status || '').toUpperCase();
  if (status === 'AVAILABLE') return true;
  if (status === 'HOLDING') {
    if (!seat.holdExpiresAt) return false;
    const expiresAt = new Date(seat.holdExpiresAt);
    return !Number.isNaN(expiresAt.getTime()) && expiresAt.getTime() < nowDate.getTime();
  }
  return false;
};

/**
 * Tìm các dãy ghế liền nhau (cùng hàng `row`, số cột `col` liên tiếp) có độ dài >= `requiredCount`.
 * Trả về danh sách các cụm ghế liền nhau tìm được (VD: [['F5', 'F6', 'F7', 'F8'], ...])
 */
export const findContiguousAvailableSeats = (
  seats = [],
  requiredCount = 2,
  nowDate = new Date(),
  preferredSeatType = null
) => {
  const count = Math.max(1, Number(requiredCount) || 1);
  if (!Array.isArray(seats) || seats.length === 0) return [];

  // Lọc danh sách ghế thực sự trống
  const availableSeats = seats.filter((s) => {
    if (!isSeatAvailableAt(s, nowDate)) return false;
    if (preferredSeatType && String(s.type || '').toUpperCase() !== preferredSeatType.toUpperCase()) {
      return false;
    }
    return true;
  });

  if (availableSeats.length < count) return [];

  // Nếu dữ liệu ghế thuộc cấu hình phòng chiếu thực tế (11–12 cột), áp dụng biên lối đi giữa cho từng hàng (A–G: sau cột 6; H 4 ghế: sau cột 2)
  const hasFullTheaterColumns = seats.some((s) => Number(s?.col) >= 11);
  const aisleAfterCol = hasFullTheaterColumns ? SEAT_GRID_CONFIG.aisleAfterCol : null;

  // Nhóm theo từng hàng ghế (A, B, C, D, E, F, G, H)
  const byRow = new Map();
  for (const s of availableSeats) {
    const row = String(s.row || s.seatNumber?.match(/^[A-Za-z]+/)?.[0] || '').toUpperCase();
    const col =
      Number.isFinite(Number(s.col)) && Number(s.col) > 0
        ? Number(s.col)
        : Number(String(s.seatNumber || '').replace(/^[A-Za-z]+/, ''));

    if (!row || !Number.isFinite(col)) continue;
    if (!byRow.has(row)) byRow.set(row, []);
    byRow.get(row).push({
      seatNumber: s.seatNumber || `${row}${col}`,
      row,
      col,
      type: s.type || 'STANDARD',
    });
  }

  const contiguousBlocks = [];

  // Ưu tiên sắp xếp các hàng trung tâm đẹp trước (E, F, G -> D, C -> B, A -> H)
  const rowPriority = ['F', 'E', 'G', 'D', 'C', 'B', 'A', 'H'];
  const sortedRows = [...byRow.keys()].sort((a, b) => {
    const idxA = rowPriority.indexOf(a);
    const idxB = rowPriority.indexOf(b);
    return (idxA === -1 ? 99 : idxA) - (idxB === -1 ? 99 : idxB);
  });

  for (const row of sortedRows) {
    const rowSeats = byRow.get(row).sort((a, b) => a.col - b.col);
    if (rowSeats.length < count) continue;
    const rowAisleSplit =
      aisleAfterCol !== null
        ? row === 'H' && rowSeats.every((s) => s.col <= (SEAT_GRID_CONFIG.rowHCols || 4))
          ? SEAT_GRID_CONFIG.rowHAisleAfterCol || 2
          : aisleAfterCol
        : null;

    // Duyệt cửa sổ trượt để tìm dãy ghế có số cột liên tiếp và KHÔNG cắt ngang lối đi giữa
    let streak = [rowSeats[0]];
    for (let i = 1; i < rowSeats.length; i++) {
      const prevCol = rowSeats[i - 1].col;
      const currCol = rowSeats[i].col;
      const crossesAisle = rowAisleSplit !== null && prevCol <= rowAisleSplit && currCol > rowAisleSplit;

      if (currCol === prevCol + 1 && !crossesAisle) {
        streak.push(rowSeats[i]);
      } else {
        if (streak.length >= count) {
          contiguousBlocks.push(streak.slice(0, count).map((x) => x.seatNumber));
        }
        streak = [rowSeats[i]];
      }
    }
    if (streak.length >= count) {
      contiguousBlocks.push(streak.slice(0, count).map((x) => x.seatNumber));
    }
  }

  return contiguousBlocks;
};

/**
 * Kiểm tra suất chiếu có hợp lệ để tạo link đặt vé `/booking/seat/{showtimeId}` hay không.
 * Yêu cầu bắt buộc:
 * - `showtimeId` tồn tại, hợp lệ và KHÔNG trùng với `movieId`
 * - `startTime > nowDate` (chưa chiếu / chưa hết hạn)
 * - `availableSeats > 0` (chưa hết ghế)
 * - Trạng thái không bị đóng bán (`status !== 'CLOSED'`, `status !== 'CANCELLED'`)
 */
export const isValidShowtimeForBooking = (showtime, movieId = null, nowDate = new Date()) => {
  if (!showtime || typeof showtime !== 'object') return false;

  const stId = String(showtime.showtimeId || showtime._id || '').trim();
  if (!stId) return false;

  // Không bao giờ dùng movieId làm showtimeId
  if (movieId && stId === String(movieId).trim()) {
    return false;
  }

  // Kiểm tra định dạng ObjectId 24 ký tự hex (hoặc chuỗi ID suất chiếu hợp lệ không phải số giả 1, 2)
  if (!/^[a-fA-F0-9]{24}$/.test(stId) && !stId.startsWith('st_')) {
    return false;
  }

  // Kiểm tra trạng thái mở bán
  const stStatus = String(showtime.status || 'OPEN').toUpperCase();
  if (showtime.isLocked || showtime.cancelledAt || stStatus === 'CLOSED' || stStatus === 'CANCELLED' || stStatus === 'INACTIVE') {
    return false;
  }

  // Kiểm tra thời gian chiếu chưa qua
  if (showtime.startTime) {
    const start = new Date(showtime.startTime);
    if (Number.isNaN(start.getTime()) || start.getTime() <= nowDate.getTime() || +nowDate < +new Date(showtime.bookingOpenTime ?? bookingOpenTime(start))) {
      return false;
    }
  }

  // Kiểm tra số ghế trống > 0
  const avail = showtime.availableSeats;
  if (!Number.isFinite(avail) || avail <= 0) {
    return false;
  }

  return true;
};

/**
 * Sinh đường dẫn đặt vé hợp lệ hoặc trả về `null` nếu không đủ điều kiện
 */
export const buildValidBookingLink = (showtime, movieId = null, nowDate = new Date()) => {
  if (!isValidShowtimeForBooking(showtime, movieId, nowDate)) {
    return null;
  }
  return `/booking/seat/${String(showtime.showtimeId || showtime._id).trim()}`;
};

/**
 * Kiểm tra khuyến mãi / voucher còn hiệu lực tại thời điểm `nowDate`
 */
export const isPromotionValid = (promo, nowDate = new Date()) => {
  if (!promo || typeof promo !== 'object') return false;

  if (promo.isActive === false) return false;
  const status = String(promo.status || 'ACTIVE').toUpperCase();
  if (status === 'INACTIVE' || status === 'EXPIRED' || status === 'DISABLED') {
    return false;
  }

  const nowMs = nowDate.getTime();

  // Kiểm tra ngày bắt đầu nếu có
  const startRaw = promo.startDate || promo.validFrom;
  if (startRaw) {
    const startMs = new Date(startRaw).getTime();
    if (!Number.isNaN(startMs) && startMs > nowMs) return false;
  }

  // Kiểm tra ngày kết thúc (hỗ trợ cả endDate, expiryDate, validUntil; bỏ qua nếu là chuỗi hiển thị như "HSD: 15/12")
  const endRaw = promo.endDate || promo.expiryDate || promo.validUntil;
  if (endRaw) {
    const endDateObj = endRaw instanceof Date ? endRaw : new Date(endRaw);
    const endMs = endDateObj.getTime();
    if (!Number.isNaN(endMs) && endMs < nowMs) return false;
  }

  return true;
};

export const FALLBACK_PRIMARY_CINEMA = {
  _id: '6aecb03919dd0ede75638b6e',
  name: "D'AVENOR Thanh Khê Plaza",
  address: 'Tầng 4 TTTM Thanh Khê Plaza, 295 Điện Biên Phủ, P. Chính Gián, Q. Thanh Khê, Đà Nẵng',
  city: 'Đà Nẵng',
  district: 'Thanh Khê',
  openingHours: '08:00 - 02:00 sáng',
  hotline: '1900 8899',
  parking: 'Hầm B1 & B2 TTTM Thanh Khê Plaza 24/7',
  tags: ['IMAX Laser', 'Dolby Atmos', 'RealD 3D', '4DX Sound'],
  isFlagship: true,
};

/**
 * Chuẩn hóa dữ liệu ngữ cảnh rạp chiếu từ danh sách raw (dùng chung cho cả truy vấn MongoDB thực tế
 * và dữ liệu mock trong Unit Tests).
 *
 * Tuyệt đối:
 * - KHÔNG tự bịa suất chiếu 3D giả
 * - KHÔNG dùng `availableSeatsCount || 42`
 * - KHÔNG gợi ý suất chiếu đã qua (`startTime <= nowDate`)
 * - KHÔNG ghi đè giá vé 45k/50k
 */
export const buildNormalizedCinemaContext = ({
  movies = [],
  showtimes = [],
  seatsByShowtimeId = new Map(),
  bookedCountByShowtimeId = new Map(),
  cinemas = [],
  rooms = [],
  systemFaqs = [],
  concessions = [],
  promotions = [],
  pricingConfig = null,
  bookingPolicy = DEFAULT_BOOKING_POLICY,
  nowDate = new Date(),
  dbError = false,
}) => {
  const cinemaMap = new Map();
  for (const c of cinemas) {
    if (c && c._id) {
      cinemaMap.set(String(c._id), c);
    }
  }

  const roomMap = new Map();
  for (const r of rooms) {
    if (r && r._id) {
      roomMap.set(String(r._id), r);
    }
  }

  // Nhóm các suất chiếu hợp lệ (chưa qua giờ chiếu) theo movieId
  const showtimesByMovieId = new Map();

  for (const st of showtimes) {
    if (!st || !st.movieId || !st.startTime) continue;

    const startTime = new Date(st.startTime);
    if (Number.isNaN(startTime.getTime())) continue;

    // 2.4. Loại bỏ hoàn toàn suất chiếu đã qua
    if (startTime.getTime() <= nowDate.getTime()) continue;

    // Kiểm tra trạng thái mở bán của suất chiếu
    const stStatus = String(st.status || 'OPEN').toUpperCase();
    if (st.isLocked || stStatus === 'CLOSED' || stStatus === 'CANCELLED') continue;

    const stId = String(st._id || st.showtimeId || '');
    const movieIdStr = String(st.movieId?._id || st.movieId);

    // 2.2. Tính số ghế trống thực tế đồng bộ 100% với hiển thị hệ thống (movieController.js)
    const seatInfo = seatsByShowtimeId.get(stId);
    const roomTotalSeats =
      Number(st.roomId?.totalSeats) > 0
        ? Number(st.roomId.totalSeats)
        : Number(st.totalSeats) > 0
          ? Number(st.totalSeats)
          : 88;
    const bookedFallbackCount = Number(bookedCountByShowtimeId.get(stId)) || 0;

    let availableSeats = 0;
    let holdingSeats = 0;
    let totalSeats = roomTotalSeats;
    let seatsInitialized = false;
    let rawSeats = [];
    let availableByTier = { STANDARD: 0, VIP: 0 };

    if (seatInfo) {
      if (Array.isArray(seatInfo)) {
        // Trường hợp truyền mảng ghế chi tiết
        rawSeats = seatInfo;
        seatsInitialized = rawSeats.length > 0;
        totalSeats = seatsInitialized ? rawSeats.length : roomTotalSeats;
        if (seatsInitialized) {
          availableSeats = 0;
          holdingSeats = 0;
          for (const s of rawSeats) {
            if (isSeatAvailableAt(s, nowDate)) {
              availableSeats += 1;
              const tier = String(s.type || 'STANDARD').toUpperCase();
              if (availableByTier[tier] !== undefined) {
                availableByTier[tier] += 1;
              }
            } else if (String(s?.status || '').toUpperCase() === 'HOLDING') {
              holdingSeats += 1;
            }
          }
        } else {
          // Chưa khởi tạo bản ghi ShowtimeSeat -> tính đúng bằng totalSeats - số ghế đã đặt trong Booking (đồng bộ 88/88)
          availableSeats = Math.max(0, totalSeats - bookedFallbackCount);
          availableByTier = { ...SEAT_GRID_CONFIG.tierCounts };
        }
      } else if (typeof seatInfo === 'object') {
        // Trường hợp truyền kết quả aggregation { totalInitialized, availableCount, seats }
        seatsInitialized = Number(seatInfo.totalInitialized) > 0;
        totalSeats = seatsInitialized ? Number(seatInfo.totalInitialized) : roomTotalSeats;
        if (seatsInitialized) {
          // Giữ nguyên 0 nếu availableCount === 0! Không bao giờ fallback || 42
          availableSeats = Math.max(0, Number(seatInfo.availableCount) || 0);
          holdingSeats = Math.max(0, Number(seatInfo.holdingCount) || 0);
          availableByTier = {
            STANDARD: Number(seatInfo.availableStandard) || 0,
            VIP: Number(seatInfo.availableVip) || 0,
          };
        } else {
          availableSeats = Math.max(0, totalSeats - bookedFallbackCount);
          availableByTier = { ...SEAT_GRID_CONFIG.tierCounts };
        }
        if (Array.isArray(seatInfo.seats)) {
          rawSeats = seatInfo.seats;
        }
      }
    } else if (typeof st.availableSeats === 'number') {
      // Hỗ trợ trường hợp truyền trực tiếp số ghế (kể cả availableSeats === 0)
      seatsInitialized = true;
      availableSeats = Math.max(0, st.availableSeats);
    } else {
      // Chưa có bản ghi ghế nào trong ShowtimeSeat -> đồng bộ đúng công thức roomTotalSeats - bookedCount (88/88)
      seatsInitialized = false;
      availableSeats = Math.max(0, totalSeats - bookedFallbackCount);
      availableByTier = { ...SEAT_GRID_CONFIG.tierCounts };
    }

    const bookedSeats = Math.max(0, totalSeats - availableSeats - holdingSeats);

    // 2.3. Tính giá vé chuẩn từ Database & cấu hình giá Admin
    const resolvedRoomType = resolveCanonicalRoomType(st);
    const pricing = calculateShowtimePrices({ ...st, roomType: resolvedRoomType }, pricingConfig);

    // 2.4. Xử lý ngày giờ theo đúng múi giờ Asia/Ho_Chi_Minh
    const vnParts = getVNDateParts(startTime);
    const relativeDayLabel = getRelativeDayLabel(startTime, nowDate);

    const cinemaDoc =
      (st.cinemaId && typeof st.cinemaId === 'object' ? st.cinemaId : null) ||
      cinemaMap.get(String(st.cinemaId || '')) ||
      null;

    const openAt = bookingOpenTime(startTime, bookingPolicy);
    const roomDoc =
      (st.roomId && typeof st.roomId === 'object' ? st.roomId : null) ||
      roomMap.get(String(st.roomId || '')) ||
      null;
    const slotLifecycle = computeShowtimeLifecycle(st, nowDate);
    const isRoomUnavailable = Boolean(
      roomDoc && roomUnavailable(roomDoc, startTime, slotLifecycle.cleaningEndTime)
    );
    const normalizedShowtime = {
      showtimeId: stId,
      movieId: movieIdStr,
      time: vnParts ? vnParts.timeStr : '',
      date: vnParts ? vnParts.displayDate : '',
      shortDate: vnParts ? vnParts.displayShortDate : '',
      dateKey: vnParts ? vnParts.dateKey : '',
      relativeDayLabel,
      startTime: startTime.toISOString(),
      hour: vnParts ? vnParts.hour : 0,
      minute: vnParts ? vnParts.minute : 0,
      dayMinutes: vnParts ? vnParts.hour * 60 + vnParts.minute : 0,
      roomId: st.roomId?._id ? String(st.roomId._id) : st.roomId ? String(st.roomId) : null,
      roomName: st.roomId?.name || st.roomName || 'Phòng 01 - 2D',
      roomType: resolvedRoomType || st.roomId?.roomType || st.roomType || '',
      cinemaName: cinemaDoc?.name || st.cinemaName || "D'AVENOR Thanh Khê Plaza",
      cinemaAddress: cinemaDoc?.address || '',
      format: pricing.format,
      roomTypeLabel: pricing.roomTypeLabel,
      formatFeature: st.roomId?.formatFeature || st.formatFeature || pricing.roomTypeLabel,
      price: pricing.priceStandard,
      priceStandard: pricing.priceStandard,
      priceVip: pricing.priceVip,
      priceFormatted: formatVND(pricing.priceStandard),
      priceVipFormatted: formatVND(pricing.priceVip),
      availableSeats,
      bookedSeats,
      holdingSeats,
      totalSeats,
      seatsInitialized,
      availableByTier,
      rawSeats,
      isSoldOut: availableSeats === 0,
      isRoomUnavailable,
      bookingOpenTime: openAt,
      bookingLink: isRoomUnavailable ? null : buildValidBookingLink(
        { showtimeId: stId, startTime, availableSeats, bookingOpenTime: openAt,
          isLocked: st.isLocked, cancelledAt: st.cancelledAt, status: st.status },
        movieIdStr,
        nowDate
      ),
    };

    if (!showtimesByMovieId.has(movieIdStr)) {
      showtimesByMovieId.set(movieIdStr, []);
    }
    showtimesByMovieId.get(movieIdStr).push(normalizedShowtime);
  }

  // Chuẩn hóa danh sách phim kèm các suất chiếu thực tế từ MongoDB (Loại bỏ hoàn toàn phim đã ngừng chiếu ENDED)
  const moviesWithDetails = movies
    .filter((m) => m && String(m.status || 'NOW_SHOWING').toUpperCase() !== 'ENDED')
    .map((m) => {
    const movieIdStr = String(m._id || m.id || '');
    const movieShowtimes = (showtimesByMovieId.get(movieIdStr) || []).filter(slot =>
      !startsAfterPublicMonth(slot.startTime, nowDate)
      && isMovieInReleaseWindow(m, businessDate(new Date(slot.startTime)))).sort(
      (a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime()
    );

    const supportedFormats = [...new Set(movieShowtimes.map((s) => s.format))];

    const releaseDate = getEffectiveReleaseDate(m, nowDate);
    const releaseParts = releaseDate ? getVNDateParts(releaseDate) : null;
    const releaseStatus = getMovieReleaseStatus(m, movieShowtimes, nowDate);
    if (!isMoviePublic(m, releaseStatus, nowDate)) return null;
    const { rating, verifiedRatingCount } = summarizeReviews(m.reviews);

    return {
      _id: movieIdStr,
      title: m.title,
      genre: m.genre || 'Đang cập nhật',
      duration: m.duration || 120,
      rating,
      verifiedRatingCount,
      ageRating: m.ageRating || 'P',
      status: releaseStatus,
      releaseDate: releaseParts ? releaseParts.displayDate : '',
      releaseMonth: releaseParts ? releaseParts.month : null,
      releaseYear: releaseParts ? releaseParts.year : null,
      posterUrl: m.posterUrl || '',
      description: m.description || '',
      director: m.director || '',
      cast: Array.isArray(m.cast) ? m.cast : [],
      supportedFormats,
      has3D: supportedFormats.includes('3D'),
      hasIMAX: supportedFormats.includes('IMAX'),
      showtimes: movieShowtimes,
    };
  }).filter(Boolean);

  // Lọc danh sách khuyến mãi thực sự còn hạn và đang active
  const validPromotions = promotions
    .filter((p) => isPromotionValid(p, nowDate))
    .map((p) => {
      const endRaw = p.endDate || p.expiryDate || p.validUntil;
      const endParts = endRaw ? getVNDateParts(endRaw) : null;
      return {
        _id: String(p._id || ''),
        title: String(p.title || p.discountValue || 'Ưu đãi rạp phim').replace(/MovieTix/gi, "D'AVENOR"),
        code: p.code || '',
        type: p.type || '',
        badgeText: p.badgeText || p.badgeTop || p.discountValue || '',
        discountValue: p.discountValue || '',
        discountPercent: p.discountPercent || 0,
        discountAmount: p.discountAmount || 0,
        minOrderValue: p.minOrderValue || 0,
        description: String(p.description || p.conditions || '').replace(/MovieTix/gi, "D'AVENOR"),
        category: p.category || 'GENERAL',
        endDate: endParts ? endParts.displayDate : typeof endRaw === 'string' ? endRaw : null,
      };
    });

  // Chuẩn hóa danh sách combo bắp nước
  const normalizedConcessions = concessions
    .filter((c) => c && c.isActive !== false)
    .map((c) => ({
      _id: String(c._id || ''),
      name: c.name,
      price: Number(c.price) || 0,
      priceFormatted: formatVND(c.price),
      description: c.description || '',
      category: c.category || 'COMBO',
      badge: c.badge || '',
    }));

  // Chuẩn hóa danh sách rạp chiếu (ưu tiên 100% từ DB, chỉ fallback nếu DB rỗng)
  const normalizedCinemas =
    cinemas.length > 0
      ? cinemas.map((c) => ({
          _id: String(c._id || ''),
          name: c.name || FALLBACK_PRIMARY_CINEMA.name,
          address: c.address || FALLBACK_PRIMARY_CINEMA.address,
          city: c.city || FALLBACK_PRIMARY_CINEMA.city,
          district: c.district || '',
          openingHours: c.openingHours || FALLBACK_PRIMARY_CINEMA.openingHours,
          hotline: c.hotline || FALLBACK_PRIMARY_CINEMA.hotline,
          parking: c.parking || FALLBACK_PRIMARY_CINEMA.parking,
          tags: Array.isArray(c.tags) ? c.tags : [],
          isFlagship: Boolean(c.isFlagship),
        }))
      : [FALLBACK_PRIMARY_CINEMA];

  const primaryCinema =
    normalizedCinemas.find((c) => c.isFlagship) || normalizedCinemas[0] || FALLBACK_PRIMARY_CINEMA;

  // Chuẩn hóa danh sách phòng chiếu thực tế từ MongoDB (Room collection)
  const normalizedRooms = Array.isArray(rooms)
    ? rooms
        .filter((r) => r && r.name)
        .map((r) => ({
          _id: String(r._id || r.id || ''),
          cinemaId: r.cinemaId ? String(r.cinemaId) : String(primaryCinema._id || ''),
          roomNumber: Number(r.roomNumber) || 0,
          name: r.name,
          shortName: r.shortName || r.name,
          roomType: r.roomType || '2D Tiêu chuẩn',
          formatFeature: r.formatFeature || '',
          totalSeats: Number(r.totalSeats) > 0 ? Number(r.totalSeats) : 88,
          status: String(r.status || 'ACTIVE').toUpperCase(),
        }))
        .sort((a, b) => a.roomNumber - b.roomNumber)
    : [];

  const roomTypeMap = new Map();
  for (const room of normalizedRooms) {
    const typeKey = room.roomType;
    if (!roomTypeMap.has(typeKey)) {
      roomTypeMap.set(typeKey, {
        roomType: typeKey,
        totalCount: 0,
        activeCount: 0,
        totalSeatsPerRoom: room.totalSeats,
        sampleFeature: room.formatFeature || '',
        roomNames: [],
      });
    }
    const entry = roomTypeMap.get(typeKey);
    entry.totalCount += 1;
    if (room.status === 'ACTIVE') entry.activeCount += 1;
    if (!entry.sampleFeature && room.formatFeature) entry.sampleFeature = room.formatFeature;
    entry.roomNames.push(room.name);
  }

  const roomSummary = {
    totalRooms: normalizedRooms.length,
    activeRooms: normalizedRooms.filter((r) => r.status === 'ACTIVE').length,
    maintenanceRooms: normalizedRooms.filter((r) => r.status === 'MAINTENANCE').length,
    roomTypes: [...roomTypeMap.values()],
  };

  const normalizedSystemFaqs = Array.isArray(systemFaqs)
    ? systemFaqs
        .filter((f) => f && f.question && f.answer)
        .map((f) => ({
          _id: String(f._id || ''),
          question: String(f.question).trim(),
          answer: String(f.answer).trim(),
          category: String(f.category || 'GENERAL').toUpperCase(),
        }))
    : [];

  return {
    nowIso: nowDate.toISOString(),
    nowVN: getVNDateParts(nowDate),
    dbError: Boolean(dbError),
    primaryCinema,
    todayDailyDeal: getDailyDealForDate(nowDate),
    cinemas: normalizedCinemas,
    rooms: normalizedRooms,
    roomSummary,
    systemFaqs: normalizedSystemFaqs,
    pricingConfig,
    bookingPolicy,
    movies: moviesWithDetails,
    concessions: normalizedConcessions,
    promotions: validPromotions,
  };
};

const STATIC_METADATA_TTL_MS = 45 * 1000;
let staticMetadataCache = {
  expiresAt: 0,
  data: null,
};

export const invalidateCinemaMetadataCache = () => {
  staticMetadataCache = { expiresAt: 0, data: null };
};

const fetchStaticMetadataCached = async (bypassCache = false) => {
  const nowMs = Date.now();
  if (!bypassCache && staticMetadataCache.data && nowMs < staticMetadataCache.expiresAt) {
    return staticMetadataCache.data;
  }

  const [cinemas, rooms, systemFaqs, concessions, promotions, pricingConfig] = await Promise.all([
    Cinema.find({ archivedAt: null })
      .select('name address city district openingHours hotline parking tags isFlagship')
      .lean(),
    Room.find({})
      .select('cinemaId roomNumber name shortName roomType formatFeature totalSeats status')
      .sort({ roomNumber: 1 })
      .lean(),
    Faq.find({})
      .select('question answer category order')
      .sort({ order: 1 })
      .lean()
      .catch(() => []),
    Concession.find({})
      .select('name price description category badge isActive')
      .sort({ price: 1 })
      .lean(),
    Promotion.find({ $or: [{ isActive: true }, { status: 'ACTIVE' }] })
      .select(
        'title code type badgeText badgeTop discountValue discountPercent discountAmount minOrderValue description conditions category startDate endDate expiryDate status isActive'
      )
      .sort({ order: 1, createdAt: -1 })
      .lean(),
    ensurePricingConfig().catch(() => null),
  ]);

  const payload = { cinemas, rooms, systemFaqs, concessions, promotions, pricingConfig };
  staticMetadataCache = {
    expiresAt: nowMs + STATIC_METADATA_TTL_MS,
    data: payload,
  };
  return payload;
};

/**
 * Truy vấn ngữ cảnh rạp chiếu từ MongoDB đã được tối ưu hóa:
 * - Cache ngắn 45 giây cho dữ liệu ít đổi (Cinema, Concession, Promotion, TicketPricingConfig)
 * - Đọc realtime 100% cho Movie, Showtime, ShowtimeSeat và Booking (đảm bảo số ghế luôn chính xác tức thì)
 * - Batch query cho Showtime và ShowtimeSeat (triệt tiêu hoàn toàn lỗi N+1 queries)
 */
export const fetchCinemaContextOptimized = async (options = {}) => {
  const {
    nowDate = new Date(),
    includeSeatDetails = false,
    targetMovieId = null,
    bypassCache = false,
  } = options;

  if (mongoose.connection.readyState !== 1) {
    return buildNormalizedCinemaContext({
      movies: [],
      showtimes: [],
      seatsByShowtimeId: new Map(),
      cinemas: [],
      rooms: [],
      systemFaqs: [],
      concessions: [],
      promotions: [],
      nowDate,
      dbError: true,
    });
  }

  try {
    const movieQuery = { status: { $in: ['NOW_SHOWING', 'COMING_SOON'] } };
    if (targetMovieId && mongoose.Types.ObjectId.isValid(String(targetMovieId))) {
      movieQuery._id = targetMovieId;
    }

    // 1. Đọc song song Movies (realtime) + Metadata ít đổi (cached 45s)
    const [movies, { cinemas, rooms, systemFaqs, concessions, promotions, pricingConfig }, bookingPolicy] = await Promise.all([
      Movie.find(movieQuery)
        .select('title genre duration reviews releaseDate releaseEndDate releaseMonths status ageRating posterUrl description director cast')
        .sort({ releaseDate: 1, _id: 1 })
        .limit(60)
        .lean().then(verifyMovieReviewAttendance),
      fetchStaticMetadataCached(bypassCache),
      getBookingPolicy(),
    ]);

    const movieIds = movies.map((m) => m._id);

    // 2. Batch query TẤT CẢ suất chiếu chưa qua của các bộ phim trên trong 1 câu lệnh duy nhất (kèm roomId.totalSeats)
    const showtimes =
      movieIds.length > 0
        ? await Showtime.find({
            movieId: { $in: movieIds },
            startTime: { $gt: nowDate },
            cancelledAt: null,
            isLocked: { $ne: true },
          })
            .select('movieId cinemaId roomId roomName formatFeature startTime endTime cleaningMinutes cleaningEndTime price isLocked cancelledAt')
            .populate('roomId', 'name roomType formatFeature totalSeats status maintenance')
            .sort({ startTime: 1 })
            .lean()
        : [];

    const showtimeIds = showtimes.map((st) => st._id);
    const seatsByShowtimeId = new Map();
    const bookedCountByShowtimeId = new Map();

    // 3. Batch query / Aggregation đếm số ghế trống chính xác cho toàn bộ showtimeIds trong 1 lần gọi
    if (showtimeIds.length > 0) {
      if (includeSeatDetails) {
        const allSeats = await ShowtimeSeat.find({
          showtimeId: { $in: showtimeIds },
        })
          .select('showtimeId seatNumber row col type status holdExpiresAt')
          .lean();

        for (const stId of showtimeIds) {
          seatsByShowtimeId.set(String(stId), []);
        }
        for (const seat of allSeats) {
          const key = String(seat.showtimeId);
          if (!seatsByShowtimeId.has(key)) {
            seatsByShowtimeId.set(key, []);
          }
          seatsByShowtimeId.get(key).push(seat);
        }
      } else {
        const seatStats = await ShowtimeSeat.aggregate([
          { $match: { showtimeId: { $in: showtimeIds } } },
          {
            $project: {
              showtimeId: 1,
              type: 1,
              status: 1,
              isAvailable: {
                $cond: [
                  {
                    $or: [
                      { $eq: ['$status', 'AVAILABLE'] },
                      {
                        $and: [
                          { $eq: ['$status', 'HOLDING'] },
                          { $ne: ['$holdExpiresAt', null] },
                          { $lt: ['$holdExpiresAt', nowDate] },
                        ],
                      },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
          },
          {
            $group: {
              _id: '$showtimeId',
              totalInitialized: { $sum: 1 },
              availableCount: { $sum: '$isAvailable' },
              holdingCount: {
                $sum: {
                  $cond: [{ $and: [{ $eq: ['$status', 'HOLDING'] }, { $eq: ['$isAvailable', 0] }] }, 1, 0],
                },
              },
              availableStandard: {
                $sum: {
                  $cond: [{ $and: [{ $eq: ['$type', 'STANDARD'] }, { $eq: ['$isAvailable', 1] }] }, 1, 0],
                },
              },
              availableVip: {
                $sum: {
                  $cond: [{ $and: [{ $eq: ['$type', 'VIP'] }, { $eq: ['$isAvailable', 1] }] }, 1, 0],
                },
              },
            },
          },
        ]);

        for (const stat of seatStats) {
          seatsByShowtimeId.set(String(stat._id), stat);
        }
      }

      // Với các suất chưa khởi tạo ShowtimeSeat, tra cứu số ghế đã đặt trong Booking để đồng bộ 100% với trang lịch chiếu
      const uninitializedShowtimeIds = showtimeIds.filter((id) => {
        const info = seatsByShowtimeId.get(String(id));
        if (!info) return true;
        if (Array.isArray(info)) return info.length === 0;
        return Number(info.totalInitialized) <= 0;
      });

      if (uninitializedShowtimeIds.length > 0) {
        const bookings = await Booking.find({
          showtimeId: { $in: uninitializedShowtimeIds },
          status: { $in: ['CONFIRMED', 'PAID', 'PENDING'] },
        })
          .select('showtimeId seats')
          .lean()
          .catch(() => []);

        const seatSetsByShowtime = new Map();
        for (const b of bookings) {
          const stKey = String(b.showtimeId);
          if (!seatSetsByShowtime.has(stKey)) {
            seatSetsByShowtime.set(stKey, new Set());
          }
          const seatSet = seatSetsByShowtime.get(stKey);
          const seatTokens = Array.isArray(b.seats)
            ? b.seats
            : String(b.seats || '')
                .split(',')
                .map((x) => x.trim())
                .filter(Boolean);
          for (const s of seatTokens) {
            seatSet.add(String(s).trim().toUpperCase());
          }
        }
        for (const [stKey, seatSet] of seatSetsByShowtime.entries()) {
          bookedCountByShowtimeId.set(stKey, seatSet.size);
        }
      }
    }

    return buildNormalizedCinemaContext({
      movies,
      showtimes,
      seatsByShowtimeId,
      bookedCountByShowtimeId,
      cinemas,
      rooms,
      systemFaqs,
      concessions,
      promotions,
      pricingConfig,
      bookingPolicy,
      nowDate,
      dbError: false,
    });
  } catch (error) {
    console.error('[CinemaContextService] Lỗi truy vấn dữ liệu MongoDB:', error.message);
    return buildNormalizedCinemaContext({
      movies: [],
      showtimes: [],
      seatsByShowtimeId: new Map(),
      cinemas: [],
      rooms: [],
      systemFaqs: [],
      concessions: [],
      promotions: [],
      nowDate,
      dbError: true,
    });
  }
};
