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
