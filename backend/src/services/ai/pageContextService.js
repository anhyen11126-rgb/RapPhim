import mongoose from 'mongoose';

export const ALLOWED_PAGE_TYPES = Object.freeze([
  'movie-detail',
  'seat-selection',
  'my-bookings',
  'other',
]);

const ALLOWED_PAGE_SET = new Set(ALLOWED_PAGE_TYPES);
const SAFE_CONTEXT_ID_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;

const sanitizeContextId = (value) => {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const trimmed = String(value).trim();
  if (!trimmed || !SAFE_CONTEXT_ID_REGEX.test(trimmed)) return null;
  return trimmed;
};

/**
 * Làm sạch sơ bộ pageContext từ phía client (Zero-Trust).
 * - Chỉ chấp nhận page nằm trong whitelist.
 * - Loại bỏ hoàn toàn userId, email, bookingCode hoặc các trường không đáng tin.
 * - Sai định dạng -> âm thầm quy về { page: 'other' }, không ném lỗi.
 */
export const sanitizeRawPageContext = (raw) => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      page: 'other',
      movieId: null,
      showtimeId: null,
      provided: false,
    };
  }

  const rawPage = typeof raw.page === 'string' ? raw.page.trim().toLowerCase() : '';
  const page = ALLOWED_PAGE_SET.has(rawPage) ? rawPage : 'other';

  const movieId = page === 'movie-detail' ? sanitizeContextId(raw.movieId) : null;
  const showtimeId = page === 'seat-selection' ? sanitizeContextId(raw.showtimeId) : null;

  if (page === 'movie-detail' && !movieId) {
    return { page: 'other', movieId: null, showtimeId: null, provided: true };
  }
  if (page === 'seat-selection' && !showtimeId) {
    return { page: 'other', movieId: null, showtimeId: null, provided: true };
  }

  return {
    page,
    movieId,
    showtimeId,
    provided: true,
  };
};

/**
 * Đối chiếu pageContext đã làm sạch với dữ liệu thực tế trong MongoDB (contextData).
 * Nếu movieId hoặc showtimeId không tồn tại trong danh sách công khai -> âm thầm bỏ qua (hạ về 'other'),
 * tuyệt đối không báo lỗi làm lộ sự tồn tại của bản ghi nội bộ.
 */
export const verifyPageContext = (rawOrSanitized, contextData = {}, options = {}) => {
  const { isMockContext = false } = options;
  const empty = {
    page: 'other',
    movieId: null,
    showtimeId: null,
    movie: null,
    showtime: null,
  };

  if (!rawOrSanitized) return empty;
  const sanitized =
    rawOrSanitized.provided !== undefined
      ? rawOrSanitized
      : sanitizeRawPageContext(rawOrSanitized);

  if (!sanitized || sanitized.page === 'other') {
    return empty;
  }

  const movies = Array.isArray(contextData?.movies) ? contextData.movies : [];

  if (sanitized.page === 'movie-detail') {
    if (!sanitized.movieId) return empty;
    if (!isMockContext && !mongoose.Types.ObjectId.isValid(sanitized.movieId)) {
      return empty;
    }
    const foundMovie = movies.find((m) => String(m._id) === String(sanitized.movieId)) || null;
    if (!foundMovie) return empty;

    return {
      page: 'movie-detail',
      movieId: String(foundMovie._id),
      showtimeId: null,
      movie: foundMovie,
      showtime: null,
    };
  }

  if (sanitized.page === 'seat-selection') {
    if (!sanitized.showtimeId) return empty;
    if (!isMockContext && !mongoose.Types.ObjectId.isValid(sanitized.showtimeId)) {
      return empty;
    }

    for (const m of movies) {
      const slots = Array.isArray(m.showtimes) ? m.showtimes : [];
      const foundSt = slots.find((s) => String(s.showtimeId) === String(sanitized.showtimeId));
      if (foundSt) {
        return {
          page: 'seat-selection',
          movieId: String(m._id),
          showtimeId: String(foundSt.showtimeId),
          movie: m,
          showtime: foundSt,
        };
      }
    }
    return empty;
  }

  if (sanitized.page === 'my-bookings') {
    return {
      page: 'my-bookings',
      movieId: null,
      showtimeId: null,
      movie: null,
      showtime: null,
    };
  }

  return empty;
};

const PAGE_SUGGESTIONS = Object.freeze({
  'movie-detail': {
    vi: [
      { label: '🕒 Suất tối nay', query: 'Phim này có suất tối nay không?' },
      { label: '🎟️ Giá vé phim này', query: 'Giá vé phim này bao nhiêu?' },
      { label: '💺 Còn ghế đẹp không?', query: 'Phim này còn ghế đẹp không?' },
      { label: '🎬 Thời lượng & Độ tuổi', query: 'Phim này dài bao nhiêu phút và giới hạn độ tuổi thế nào?' },
    ],
    en: [
      { label: '🕒 Showtimes tonight', query: 'Does this movie have showtimes tonight?' },
      { label: '🎟️ Ticket prices', query: 'How much are tickets for this movie?' },
      { label: '💺 Best seats left', query: 'Are there good seats available for this movie?' },
      { label: '🎬 Runtime & Age rating', query: 'How long is this movie and what is the age rating?' },
    ],
  },
  'seat-selection': {
    vi: [
      { label: '💺 Hàng ghế nào đẹp?', query: 'Hàng ghế nào đẹp?' },
      { label: '👫 2 ghế trống cạnh nhau', query: 'Suất này còn 2 ghế trống liền nhau không?' },
      { label: '🍿 Combo bắp nước', query: 'Có combo bắp nước nào cho 2 người không?' },
      { label: '🎁 Mã giảm giá hôm nay', query: 'Hôm nay có mã giảm giá hay ưu đãi gì không?' },
    ],
    en: [
      { label: '💺 Best seat rows?', query: 'Which row has the best seats?' },
      { label: '👫 2 adjacent seats', query: 'Are there 2 adjacent seats available for this showtime?' },
      { label: '🍿 Popcorn combos', query: 'What popcorn combos are available for 2 people?' },
      { label: '🎁 Today’s promos', query: 'Are there any promotions or promo codes today?' },
    ],
  },
  'my-bookings': {
    vi: [
      { label: '🔄 Vé này đổi suất được không?', query: 'Vé này đổi suất được không?' },
      { label: '❌ Vé này hủy được không?', query: 'Vé này hủy được không?' },
      { label: '🎟️ Kiểm tra vé sắp xem', query: 'Kiểm tra vé của mình' },
      { label: '🕒 Đi trễ 15 phút', query: 'Đi trễ 15 phút có được vào rạp không?' },
    ],
    en: [
      { label: '🔄 Can I exchange this ticket?', query: 'Can I exchange this ticket?' },
      { label: '❌ Can I cancel this ticket?', query: 'Can I cancel this ticket?' },
      { label: '🎟️ Check my tickets', query: 'Check my tickets' },
      { label: '🕒 Late arrival policy', query: 'Can I enter if I arrive 15 minutes late?' },
    ],
  },
  other: {
    vi: [
      { label: '🎬 Phim chiếu tối nay', query: 'Tối nay rạp có những phim gì đang chiếu?' },
      { label: '👓 Suất chiếu IMAX / 3D', query: 'Có suất chiếu IMAX hoặc 3D nào đang mở bán không?' },
      { label: '🎟️ Bảng giá vé', query: 'Bảng giá vé các loại phòng chiếu thế nào?' },
      { label: '🍿 Combo & Khuyến mãi', query: 'Hôm nay có combo bắp nước và ưu đãi gì?' },
    ],
    en: [
      { label: '🎬 Movies tonight', query: 'What movies are showing tonight?' },
      { label: '👓 IMAX / 3D showtimes', query: 'Are there any IMAX or 3D showtimes open for sale?' },
      { label: '🎟️ Ticket price list', query: 'What is the ticket price list by room type?' },
      { label: '🍿 Combos & Promos', query: 'What popcorn combos and promotions are available today?' },
    ],
  },
});

/**
 * Sinh 2–4 gợi ý thông minh theo trang hiện tại bằng Rule định thức (không gọi LLM), song ngữ Việt/Anh.
 * Ở trang 'other', nếu Admin có cấu hình quickChips hợp lệ (tiếng Việt) thì ưu tiên hiển thị tối đa 4 chip của Admin.
 */
export const buildSmartSuggestions = ({
  page = 'other',
  language = 'vi',
  quickChips = [],
} = {}) => {
  const safePage = ALLOWED_PAGE_SET.has(page) ? page : 'other';
  const langKey = language === 'en' ? 'en' : 'vi';

  if (safePage === 'other' && langKey === 'vi' && Array.isArray(quickChips)) {
    const validAdminChips = quickChips
      .filter((c) => c && typeof c.label === 'string' && c.label.trim() && typeof c.query === 'string' && c.query.trim())
      .slice(0, 4)
      .map((c) => ({ label: c.label.trim(), query: c.query.trim() }));
    if (validAdminChips.length >= 2) {
      return validAdminChips;
    }
  }

  const list = PAGE_SUGGESTIONS[safePage]?.[langKey] || PAGE_SUGGESTIONS.other[langKey];
  return list.slice(0, 4).map((item) => ({ ...item }));
};

