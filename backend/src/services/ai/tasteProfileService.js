import mongoose from 'mongoose';
import Booking from '../../models/Booking.js';
import { removeVietnameseTones } from './intentService.js';
import { getVNDateParts } from './timezoneUtils.js';

export const MIN_USABLE_PAID_BOOKINGS_FOR_TASTE = 3;
export const MAX_RECENT_PAID_BOOKINGS_TO_READ = 10;

/**
 * Nhận diện khách yêu cầu TẮT dùng lịch sử đặt vé trong phiên hiện tại.
 */
export const detectTasteOptOut = (message = '') => {
  const noTone = removeVietnameseTones(message);
  if (/\b(?:khong muon|dung|ngung)\s+(?:lay|dung|su dung|dua vao)(?:\s+lai)?\s+(?:lich su|gu xem phim)\b/.test(noTone) ||
      /\b(?:khong muon|dung|khong can) (?:bat )?ca nhan hoa\b/.test(noTone)) return true;
  return /\b(?:tat|ngung|bo)\s+ca\s+nhan\s+hoa\b/i.test(noTone) || /\b((?:dung|khong|ko|tat|bo|ngung)\s+(?:su\s+dung|dung|xem|dua\s+vao|ca\s+nhan\s+hoa(?:\s+theo)?)\s+(?:lich\s+su(?:\s+dat\s+ve|\s+xem\s+phim)?|gu\s+xem\s+phim)(?:\s+cua\s+(?:toi|minh|em))?|(?:do\s+not|don't|dont|stop|disable|turn\s+off)\s+(?:using\s+|use\s+)?(?:my\s+)?(?:booking\s+|watch\s+)?history)\b/i.test(
    noTone
  );
};

/**
 * Nhận diện khách yêu cầu BẬT LẠI gợi ý theo lịch sử đặt vé trong phiên hiện tại.
 */
export const detectTasteOptIn = (message = '') => {
  const noTone = removeVietnameseTones(message);
  // Only an affirmative instruction grants access to booking history.
  if (/\?|(?<!\p{L})đừng(?!\p{L})/iu.test(message.normalize('NFC')) ||
      /\b(?:neu|gia su|lieu|co nen|co the|chua|khong|dung voi|khoan|if|whether|should|could|not|don't|dont)\b/i.test(noTone)) {
    return false;
  }
  return /\b((?:bat\s+lai|dung\s+lai|su\s+dung\s+lai|cho\s+phep\s+dung)\s+(?:goi\s+y\s+theo\s+)?(?:lich\s+su(?:\s+dat\s+ve|\s+xem\s+phim)?|gu\s+xem\s+phim)|(?:enable|turn\s+on|use)\s+(?:my\s+)?(?:booking\s+|watch\s+)?history(?:\s+again)?)\b/i.test(
    noTone
  );
};

const normalizeRoomBucket = (room = {}) => {
  const raw = `${room?.roomType || ''} ${room?.name || ''}`.toUpperCase();
  if (raw.includes('IMAX')) return 'IMAX';
  if (raw.includes('GOLD')) return 'GOLD_CLASS';
  if (raw.includes('DOLBY')) return 'DOLBY';
  if (raw.includes('3D')) return '3D';
  if (raw.includes('2D')) return '2D';
  return null;
};

const getRoomBucketLabel = (bucket, isEn = false) => {
  switch (bucket) {
    case 'IMAX':
      return 'IMAX';
    case 'GOLD_CLASS':
      return 'Gold Class';
    case 'DOLBY':
      return 'Dolby Atmos';
    case '3D':
      return '3D';
    case '2D':
      return '2D';
    default:
      return '';
  }
};

const normalizeTimeSlotBucket = (startTime) => {
  if (!startTime) return null;
  const parts = getVNDateParts(new Date(startTime));
  if (!parts || !Number.isFinite(parts.hour)) return null;
  if (parts.hour < 12) return 'MORNING';
  if (parts.hour < 18) return 'AFTERNOON';
  return 'EVENING';
};

const getTimeSlotLabel = (bucket, isEn = false) => {
  if (bucket === 'MORNING') return isEn ? 'morning' : 'buổi sáng';
  if (bucket === 'AFTERNOON') return isEn ? 'afternoon' : 'buổi chiều';
  if (bucket === 'EVENING') return isEn ? 'evening' : 'buổi tối';
  return '';
};

const pickTopKey = (countsMap) => {
  let bestKey = null;
  let bestCount = 0;
  for (const [k, v] of countsMap.entries()) {
    if (v > bestCount) {
      bestKey = k;
      bestCount = v;
    }
  }
  return bestKey;
};

/**
 * Suy ra Taste Profile tối giản từ danh sách đơn PAID (tính tại chỗ, KHÔNG lưu DB).
 * - Bỏ qua các đơn cũ thiếu dữ liệu (không có movieId/showtimeId/roomId hợp lệ).
 * - Chỉ sẵn sàng (`isReady: true`) khi có >= 3 đơn dùng được.
 * - KHÔNG chứa mã vé, số tiền, tên hay email khách.
 */
export const computeTasteProfileFromBookings = (bookings = [], language = 'vi') => {
  const isEn = language === 'en';
  if (!Array.isArray(bookings) || bookings.length === 0) {
    return { isReady: false, usableOrderCount: 0, topGenres: [], preferredRoomType: null, preferredTimeSlot: null, summaryLabel: '' };
  }

  const genreCounts = new Map();
  const genreDisplay = new Map();
  const roomCounts = new Map();
  const timeCounts = new Map();
  let usableOrderCount = 0;

  for (const b of bookings) {
    if (!b || typeof b !== 'object') continue;
    if (String(b.status || '').toUpperCase() !== 'PAID') continue;

    const movieDoc = (b.movieId && typeof b.movieId === 'object' ? b.movieId : null)
      || (b.showtimeId?.movieId && typeof b.showtimeId.movieId === 'object' ? b.showtimeId.movieId : null);
    const roomDoc = (b.roomId && typeof b.roomId === 'object' ? b.roomId : null)
      || (b.showtimeId?.roomId && typeof b.showtimeId.roomId === 'object' ? b.showtimeId.roomId : null);
    const startTime = b.showtimeId?.startTime || null;

    // Đơn cũ thiếu cả 3 nguồn tín hiệu (movie genre, room, startTime) -> bỏ qua an toàn
    const rawGenreStr = String(movieDoc?.genre || '').trim();
    const roomBucket = normalizeRoomBucket(roomDoc);
    const timeBucket = normalizeTimeSlotBucket(startTime);

    if (!rawGenreStr && !roomBucket && !timeBucket) {
      continue;
    }

    usableOrderCount += 1;

    if (rawGenreStr) {
      const tokens = rawGenreStr
        .split(/[,/|]/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 2);
      for (const tok of tokens) {
        const key = removeVietnameseTones(tok);
        if (!key) continue;
        genreCounts.set(key, (genreCounts.get(key) || 0) + 1);
        if (!genreDisplay.has(key)) genreDisplay.set(key, tok);
      }
    }

    if (roomBucket) {
      roomCounts.set(roomBucket, (roomCounts.get(roomBucket) || 0) + 1);
    }

    if (timeBucket) {
      timeCounts.set(timeBucket, (timeCounts.get(timeBucket) || 0) + 1);
    }
  }

  if (usableOrderCount < MIN_USABLE_PAID_BOOKINGS_FOR_TASTE) {
    return {
      isReady: false,
      usableOrderCount,
      topGenres: [],
      preferredRoomType: null,
      preferredTimeSlot: null,
      summaryLabel: '',
    };
  }

  const topGenres = [...genreCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([key]) => genreDisplay.get(key) || key);

  const preferredRoomType = pickTopKey(roomCounts);
  const preferredTimeSlot = pickTopKey(timeCounts);

  const labelParts = [];
  if (topGenres.length > 0) labelParts.push(topGenres.join(', '));
  if (preferredRoomType) labelParts.push(getRoomBucketLabel(preferredRoomType, isEn));
  if (preferredTimeSlot) labelParts.push(getTimeSlotLabel(preferredTimeSlot, isEn));

  const summaryLabel = labelParts.length > 0
    ? isEn
      ? `prefers ${labelParts.join(', ')}`
      : `thích ${labelParts.join(', ')}`
    : '';

  return {
    isReady: true,
    usableOrderCount,
    topGenres,
    preferredRoomType,
    preferredTimeSlot,
    summaryLabel,
  };
};

/**
 * Đọc tối đa 10 đơn PAID gần nhất của đúng user trong JWT (CHỈ ĐỌC, không lưu DB).
 */
export const computeUserTasteProfile = async ({
  authUser = null,
  language = 'vi',
  mockPaidBookings = null,
} = {}) => {
  if (!authUser?.id) {
    return null;
  }

  if (Array.isArray(mockPaidBookings)) {
    const ownBookings = mockPaidBookings.filter(
      (b) => !b?.userId || String(b.userId) === String(authUser.id)
    );
    return computeTasteProfileFromBookings(ownBookings.slice(0, MAX_RECENT_PAID_BOOKINGS_TO_READ), language);
  }

  if (mongoose.connection.readyState !== 1 || !mongoose.Types.ObjectId.isValid(String(authUser.id))) {
    return null;
  }

  try {
    const recentPaid = await Booking.find({
      userId: new mongoose.Types.ObjectId(String(authUser.id)),
      status: 'PAID',
    })
      .sort({ createdAt: -1 })
      .limit(MAX_RECENT_PAID_BOOKINGS_TO_READ)
      .select('status movieId roomId showtimeId createdAt')
      .populate('movieId', 'genre')
      .populate('roomId', 'roomType name')
      .populate({
        path: 'showtimeId',
        select: 'startTime movieId roomId',
        populate: [
          { path: 'movieId', select: 'genre' },
          { path: 'roomId', select: 'roomType name' },
        ],
      })
      .lean();

    return computeTasteProfileFromBookings(recentPaid, language);
  } catch (err) {
    console.warn('[TasteProfile] Không thể đọc lịch sử đơn PAID:', err.message);
    return null;
  }
};

/**
 * Xếp hạng lại danh sách ứng viên phim theo Taste Profile.
 * - TUYỆT ĐỐI KHÔNG loại bỏ bất kỳ phim nào (chỉ sắp xếp lại thứ tự).
 * - Trả về `{ ranked, orderChanged }` để chỉ hiển thị chú thích minh bạch khi thứ tự thực sự thay đổi.
 */
export const rankCandidatesByTaste = (candidates = [], tasteProfile = null) => {
  if (!Array.isArray(candidates) || candidates.length <= 1 || !tasteProfile?.isReady) {
    return { ranked: candidates, orderChanged: false };
  }

  const topGenreKeys = (tasteProfile.topGenres || []).map((g) => removeVietnameseTones(g)).filter(Boolean);
  const prefRoom = tasteProfile.preferredRoomType || null;
  const prefTime = tasteProfile.preferredTimeSlot || null;

  const scored = candidates.map((movie, originalIndex) => {
    let score = 0;
    const movieGenreNoTone = removeVietnameseTones(movie?.genre || '');

    for (let i = 0; i < topGenreKeys.length; i++) {
      if (movieGenreNoTone.includes(topGenreKeys[i])) {
        score += i === 0 ? 4 : 2;
      }
    }

    const slots = Array.isArray(movie?.showtimes) ? movie.showtimes : [];
    if (prefRoom && slots.some((s) => normalizeRoomBucket({ roomType: s.roomType || s.format, name: s.roomName }) === prefRoom)) {
      score += 2;
    }
    if (prefTime && slots.some((s) => normalizeTimeSlotBucket(s.startTime) === prefTime)) {
      score += 1;
    }

    return { movie, score, originalIndex };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.originalIndex - b.originalIndex;
  });

  const ranked = scored.map((item) => item.movie);
  const orderChanged = ranked.some((m, idx) => String(m?._id || idx) !== String(candidates[idx]?._id || idx));

  return { ranked, orderChanged };
};
