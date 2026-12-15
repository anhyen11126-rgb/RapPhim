import { businessDate, DEFAULT_BOOKING_POLICY } from '../bookingPolicy.js';
import { INTENTS, missedSeats, customerGuidance, requestsBookingInstructions, assistantTopic, asksVoucherQuota, removeVietnameseTones } from './intentService.js';
import { calculateTicketQuote, formatVND } from './pricingService.js';
import { getDailyDealForDate } from './dailyPromotionService.js';
import {
  findContiguousAvailableSeats,
  isValidShowtimeForBooking,
  isSeatAvailableAt,
} from './cinemaContextService.js';
import { rankCandidatesByTaste } from './tasteProfileService.js';
import { fitsFallbackMood, matchesGenre, moviePreferenceScore, violatesMoviePreference } from './moviePreferences.js';

/**
 * Nút chuyển tiếp CSKH dùng chung (mở khung chat nhân viên hiện có qua #live-staff-chat), nhãn theo ngôn ngữ khách.
 */
export const buildCskhButton = (lang = 'vi') =>
  lang === 'en'
    ? '[Contact Customer Support](#live-staff-chat)'
    : '[Liên hệ Chăm sóc khách hàng](#live-staff-chat)';

/**
 * Chỉ trả về chuỗi giá khi giá thực sự được cấu hình (> 0). Không bao giờ hiển thị 0đ cho hạng ghế không tồn tại.
 */
const validPriceList = (arr = []) =>
  [...new Set(arr.map(Number).filter((p) => Number.isFinite(p) && p > 0))].sort((a, b) => a - b);

const formatPriceRange = (arr = []) => {
  const list = validPriceList(arr);
  if (list.length === 0) return null;
  return list.length === 1 ? formatVND(list[0]) : `${formatVND(list[0])} – ${formatVND(list[list.length - 1])}`;
};

const hasValidPrice = (v) => Number.isFinite(Number(v)) && Number(v) > 0;

/**
 * Chấm điểm vị trí ghế theo sơ đồ phòng chiếu thực tế của suất chiếu: ưu tiên khu vực giữa phòng.
 */
const seatPositionScores = seats => {
  const rows = new Map();
  for (const seat of seats) {
    const row = String(seat.row || '').toUpperCase();
    const col = Number(seat.col);
    if (!row || !Number.isFinite(col) || col < 1) continue;
    const entries = rows.get(row) || [];
    entries.push({ seat, col });
    rows.set(row, entries);
  }
  const rowOrder = [...rows.keys()].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const interior = (rowOrder.length - 1) * 0.65;
  const allColumns = seats.map(seat => Number(seat.col)).filter(col => Number.isFinite(col) && col > 0);
  const overallCenter = allColumns.length ? (Math.min(...allColumns) + Math.max(...allColumns)) / 2 : 0;
  return new Map(rowOrder.flatMap((row, index) => {
    const entries = rows.get(row);
    const columns = entries.map(entry => entry.col);
    const center = columns.length > 1 ? (Math.min(...columns) + Math.max(...columns)) / 2 : overallCenter;
    return entries.map(({ seat, col }) => [String(seat.seatNumber).toUpperCase(),
      -(Math.abs(index - interior) * 2 + Math.abs(col - center))]);
  }));
};

/**
 * Tạo đối tượng `movieCard` đơn (giữ nguyên tương thích ngược API Frontend).
 * Trả về `null` nếu suất chiếu không hợp lệ, đã qua giờ chiếu, hết ghế (0 ghế) hoặc thiếu showtimeId thực.
 */
const cardPrice = (slot, tier) => (tier === 'VIP' ? slot.priceVipFormatted : slot.priceFormatted) || '';

export const buildSafeMovieCard = (showtime, movie, nowDate = new Date(), tier = null) => {
  if (!showtime || !movie) return null;
  if (!isValidShowtimeForBooking(showtime, movie._id, nowDate)) {
    return null;
  }

  return {
    movieId: movie._id ? String(movie._id) : null,
    title: movie.title,
    ageRating: movie.ageRating || 'P',
    rating: movie.rating ?? null,
    verifiedRatingCount: movie.verifiedRatingCount ?? 0,
    poster: movie.posterUrl || '',
    showtimeId: String(showtime.showtimeId || showtime._id),
    time: showtime.time,
    room: showtime.roomName || '',
    roomId: showtime.roomId || null,
    roomType: showtime.roomType || null,
    startTime: showtime.startTime || null,
    date: showtime.date || null,
    tier: tier === 'VIP' ? 'VIP' : 'STANDARD',
    price: cardPrice(showtime, tier),
    format: showtime.format || '2D',
  };
};

const getRoomSortRank = (st = {}) => {
  const label = `${st.format || ''} ${st.roomName || ''} ${st.formatFeature || ''}`.toUpperCase();
  if (label.includes('IMAX')) return 1;
  if (label.includes('DOLBY') || label.includes('2D')) return 2;
  if (label.includes('GOLD')) return 3;
  if (label.includes('3D')) return 4;
  return 5;
};

const getRoomDisplayGroup = (st = {}, isEn = false) => {
  const label = `${st.format || ''} ${st.roomName || ''} ${st.formatFeature || ''}`.toUpperCase();
  if (label.includes('IMAX')) return isEn ? 'IMAX Laser Hall' : 'Phòng chiếu IMAX Laser';
  if (label.includes('GOLD')) return isEn ? 'Gold Class Hall' : 'Phòng chiếu Gold Class';
  if (label.includes('DOLBY') || label.includes('2D')) return isEn ? 'Dolby Atmos Hall' : 'Phòng chiếu Dolby Atmos';
  return st.roomName || (isEn ? 'Standard Hall' : 'Phòng chiếu tiêu chuẩn');
};

const sortShowtimesForDisplay = (slots = []) =>
  [...slots].sort((a, b) => {
    const rankDiff = getRoomSortRank(a) - getRoomSortRank(b);
    if (rankDiff !== 0) return rankDiff;
    return (a.dayMinutes || 0) - (b.dayMinutes || 0);
  });

const selectDayShowtimesAndOtherDates = (slots = [], entities = {}, isEn = false) => {
  if (!Array.isArray(slots) || slots.length === 0) {
    return { daySlots: [], dayLabel: '', otherDates: [] };
  }

  const byDateKey = new Map();
  for (const st of slots) {
    const key = st.dateKey || 'UNKNOWN';
    if (!byDateKey.has(key)) byDateKey.set(key, []);
    byDateKey.get(key).push(st);
  }

  const orderedDateKeys = [...byDateKey.keys()].sort();
  const targetDateKey =
    entities.dateFilter?.dateKey && byDateKey.has(entities.dateFilter.dateKey)
      ? entities.dateFilter.dateKey
      : orderedDateKeys[0];

  const daySlots = sortShowtimesForDisplay(byDateKey.get(targetDateKey) || []);
  const dayLabel = isEn
    ? entities.dateFilter?.labelEn || daySlots[0]?.date || targetDateKey
    : daySlots[0]?.relativeDayLabel || entities.dateFilter?.label || targetDateKey;
  const otherDates = orderedDateKeys
    .filter((k) => k !== targetDateKey)
    .slice(0, 6)
    .map((k) => {
      const sample = byDateKey.get(k)?.[0];
      return sample?.shortDate || k;
    });

  return { daySlots, dayLabel, otherDates };
};

const formatDisplayFormat = (format = '') => {
  const f = String(format || '').toUpperCase();
  if (f === 'GOLD_CLASS') return 'Gold Class';
  if (f === 'IMAX') return 'IMAX Laser';
  if (f === '3D') return 'RealD 3D';
  if (f === '2D') return '2D Dolby Atmos';
  return format || '2D';
};

const formatShowtimesGroupedByRoom = (slots = [], isEn = false) => {
  const ordered = sortShowtimesForDisplay(slots);
  const byRoom = new Map();

  for (const st of ordered) {
    const groupName = getRoomDisplayGroup(st, isEn);
    if (!byRoom.has(groupName)) byRoom.set(groupName, []);
    byRoom.get(groupName).push(st);
  }

  const sections = [];
  for (const [groupName, roomSlots] of byRoom.entries()) {
    const slotLines = roomSlots.map((st) => {
      const total = Number(st.totalSeats) > 0 ? st.totalSeats : 88;
      const fmtText = formatDisplayFormat(st.format);
      if (isEn) {
        const seatText =
          st.availableSeats > 0
            ? `**${st.availableSeats}/${total}** seats available`
            : `**SOLD OUT (0/${total})**`;
        const linkText =
          st.bookingLink && st.availableSeats > 0 ? ` — [Select seats ➔](${st.bookingLink})` : '';
        return `• **${st.time}** (${st.date}) | ${st.roomName} | ${fmtText} | **${st.priceFormatted}** | ${seatText}${linkText}`;
      }
      const seatText =
        st.availableSeats > 0
          ? `Còn **${st.availableSeats}/${total}** ghế`
          : `**HẾT GHẾ (0/${total})**`;
      const linkText =
        st.bookingLink && st.availableSeats > 0 ? ` — [Chọn ghế ➔](${st.bookingLink})` : '';
      return `• **${st.time}** (${st.date}) | ${groupName.toLowerCase().includes(fmtText.toLowerCase()) ? '' : fmtText + ' | '}**${st.priceFormatted}** | ${seatText}${linkText}`;
    });
    sections.push(`**${groupName}**\n${slotLines.join('\n')}`);
  }

  return sections.join('\n\n');
};

const summarizeMovieSlotsCompact = (slots = [], isEn = false) => {
  if (!Array.isArray(slots) || slots.length === 0) {
    return isEn ? 'No open showtimes yet' : 'Chưa có suất chiếu mở bán';
  }
  const orderedByTime = [...slots].sort((a, b) => (a.dayMinutes || 0) - (b.dayMinutes || 0));
  const distinctTimes = [...new Set(orderedByTime.map((s) => s.time).filter(Boolean))];
  const minPrice = Math.min(
    ...orderedByTime.map((s) => Number(s.priceStandard || s.price || 0)).filter((p) => p > 0)
  );
  const formats = [...new Set(sortShowtimesForDisplay(slots).map((s) => formatDisplayFormat(s.format)))];
  if (isEn) {
    const priceText = Number.isFinite(minPrice) && minPrice > 0 ? ` • From **${formatVND(minPrice)}**` : '';
    const formatText = formats.length > 0 ? ` (${formats.join(' / ')})` : '';
    return `Showtimes: ${distinctTimes.map((t) => `**${t}**`).join(', ')}${priceText}${formatText}`;
  }
  const priceText = Number.isFinite(minPrice) && minPrice > 0 ? ` • Giá từ **${formatVND(minPrice)}**` : '';
  const formatText = formats.length > 0 ? ` (${formats.join(' / ')})` : '';
  return `Khung giờ: ${distinctTimes.map((t) => `**${t}**`).join(', ')}${priceText}${formatText}`;
};

const pickRepresentativeSlotsForMultiCard = (validSlots = [], maxCount = 4) => {
  const byTimeFirst = [...validSlots].sort((a, b) => {
    const tDiff = (a.dayMinutes || 0) - (b.dayMinutes || 0);
    if (tDiff !== 0) return tDiff;
    return getRoomSortRank(a) - getRoomSortRank(b);
  });
  const picked = [];
  const seenTimes = new Set();
  for (const st of byTimeFirst) {
    if (!seenTimes.has(st.time) && picked.length < maxCount) {
      seenTimes.add(st.time);
      picked.push(st);
    }
  }
  for (const st of byTimeFirst) {
    if (picked.length >= maxCount) break;
    if (!picked.includes(st)) picked.push(st);
  }
  return picked;
};

export const buildInteractiveMovieCards = (movieGroups = [], nowDate = new Date(), tier = null, { completeSchedule = false } = {}) => {
  if (!Array.isArray(movieGroups) || movieGroups.length === 0) return [];
  const cards = [];
  const isSingleMovie = movieGroups.length === 1;
  const maxSlotsPerCard = completeSchedule ? Infinity : isSingleMovie ? 12 : 4;

  for (const group of movieGroups) {
    const movie = group?.movie;
    if (!movie) continue;
    const rawSlots = Array.isArray(group.showtimes) ? group.showtimes : movie.showtimes || [];
    const validSlots = sortShowtimesForDisplay(
      rawSlots.filter((st) => isValidShowtimeForBooking(st, movie._id, nowDate))
    );
    if (validSlots.length === 0) continue;

    const preferredSlots = isSingleMovie ? validSlots : pickRepresentativeSlotsForMultiCard(validSlots, maxSlotsPerCard);
    const roomRepresentatives = ['IMAX Laser', 'Dolby Atmos', 'Gold Class'].flatMap(type => {
      const slot = validSlots.find(item => item.roomType === type);
      return slot ? [slot] : [];
    });
    const chosenSlots = [...new Set([...preferredSlots.slice(0, 1), ...roomRepresentatives, ...preferredSlots])]
      .slice(0, maxSlotsPerCard);

    const primarySlot = chosenSlots[0];
    cards.push({
      movieId: movie._id ? String(movie._id) : null,
      title: movie.title,
      ageRating: movie.ageRating || 'P',
      genre: movie.genre || '',
      rating: movie.rating ?? null,
      verifiedRatingCount: movie.verifiedRatingCount ?? 0,
      poster: movie.posterUrl || '',
      showtimeId: String(primarySlot.showtimeId || primarySlot._id),
      time: primarySlot.time,
      dateLabel: primarySlot.relativeDayLabel || '',
      room: primarySlot.roomName || '',
      roomId: primarySlot.roomId || null,
      roomType: primarySlot.roomType || null,
      startTime: primarySlot.startTime || null,
      date: primarySlot.date || null,
      tier: tier === 'VIP' ? 'VIP' : 'STANDARD',
      format: formatDisplayFormat(primarySlot.format),
      price: cardPrice(primarySlot, tier),
      availableSeats: primarySlot.availableSeats,
      showtimes: chosenSlots.map((st) => ({
        showtimeId: String(st.showtimeId || st._id),
        time: st.time,
        dateLabel: st.relativeDayLabel || '',
        room: st.roomName || '',
        roomId: st.roomId || null,
        roomType: st.roomType || null,
        startTime: st.startTime || null,
        date: st.date || null,
        tier: tier === 'VIP' ? 'VIP' : 'STANDARD',
        format: formatDisplayFormat(st.format),
        price: cardPrice(st, tier),
        availableSeats: st.availableSeats,
      })),
    });
  }

  return cards;
};

export const buildInteractiveCardsFromPairs = (pairs = [], nowDate = new Date(), tier = null) => {
  if (!Array.isArray(pairs) || pairs.length === 0) return [];
  const byMovieId = new Map();

  for (const pair of pairs) {
    if (!pair?.movie || !pair?.showtime) continue;
    const mId = String(pair.movie._id || pair.movie.title);
    if (!byMovieId.has(mId)) {
      byMovieId.set(mId, { movie: pair.movie, showtimes: [] });
    }
    byMovieId.get(mId).showtimes.push(pair.showtime);
  }

  return buildInteractiveMovieCards([...byMovieId.values()].slice(0, 8), nowDate, tier);
};

export const filterShowtimesByEntities = (showtimes = [], entities = {}) => {
  if (!Array.isArray(showtimes) || showtimes.length === 0) return [];

  return showtimes.filter((st) => {
    if (entities.dateFilter) {
      if (entities.dateFilter.dateKey && st.dateKey !== entities.dateFilter.dateKey) {
        return false;
      }
      if (
        !entities.dateFilter.dateKey &&
        entities.dateFilter.startDateKey &&
        entities.dateFilter.endDateKey &&
        (st.dateKey < entities.dateFilter.startDateKey || st.dateKey > entities.dateFilter.endDateKey)
      ) {
        return false;
      }
    }
    if (entities.format && st.format !== entities.format) {
      return false;
    }
    if (entities.timeFilter) {
      const tf = entities.timeFilter;
      if (tf.type === 'EXACT' && tf.exactTime) {
        if (st.time !== tf.exactTime && (st.dayMinutes < tf.minMinutes || st.dayMinutes > tf.maxMinutes)) {
          return false;
        }
      } else if (typeof tf.minMinutes === 'number' && typeof tf.maxMinutes === 'number') {
        if (st.dayMinutes < tf.minMinutes || st.dayMinutes > tf.maxMinutes) {
          return false;
        }
      }
    }
    if (entities.cinemaLocation) {
      const locNoTone = removeVietnameseTones(entities.cinemaLocation);
      const stCinemaNoTone = removeVietnameseTones(st.cinemaName || '');
      if (!stCinemaNoTone.includes(locNoTone) && !locNoTone.includes(stCinemaNoTone)) {
        return false;
      }
    }
    if (entities.maxPrice && st.priceStandard > entities.maxPrice) {
      return false;
    }
    return true;
  });
};

const formatShowtimeLine = (st, includeMovieTitle = false, movieTitle = '', isEn = false) => {
  const prefix = includeMovieTitle && movieTitle ? `🎬 **${movieTitle}** — ` : '';
  const totalSeats = Number(st.totalSeats) > 0 ? st.totalSeats : 88;
  const fmtDisplay = formatDisplayFormat(st.format);
  if (isEn) {
    const seatStatus =
      st.availableSeats > 0
        ? `**${st.availableSeats}/${totalSeats}** seats left`
        : `**SOLD OUT (0/${totalSeats})**`;
    const linkMarkdown =
      st.bookingLink && st.availableSeats > 0 ? ` — [Book now ➔](${st.bookingLink})` : '';
    const pricePartEn = hasValidPrice(st.priceStandard)
      ? `Price: **${st.priceFormatted}**${hasValidPrice(st.priceVip) ? ` (VIP: ${st.priceVipFormatted})` : ''}`
      : 'Price: unavailable';
    return `• ${prefix}**${st.time}** (${st.date}) | Room: **${st.roomName}** | Format: **${fmtDisplay}** | ${pricePartEn} | ${seatStatus}${linkMarkdown}`;
  }

  const seatStatus =
    st.availableSeats > 0
      ? `Còn **${st.availableSeats}/${totalSeats}** ghế trống`
      : `**HẾT GHẾ (0/${totalSeats} ghế)**`;
  const linkMarkdown =
    st.bookingLink && st.availableSeats > 0 ? ` — [Đặt vé ngay ➔](${st.bookingLink})` : '';
  const pricePart = hasValidPrice(st.priceStandard)
    ? `Giá từ: **${st.priceFormatted}**${hasValidPrice(st.priceVip) ? ` (VIP: ${st.priceVipFormatted})` : ''}`
    : 'Giá: chưa có thông tin chính xác';

  return `• ${prefix}**${st.time}** (${st.relativeDayLabel} - ${st.date}) | Phòng: **${st.roomName}** | Định dạng: **${fmtDisplay}** | ${pricePart} | ${seatStatus}${linkMarkdown}`;
};

const buildAdvisoryReason = (movie, entities = {}, isEn = false) => {
  const score = movie.rating == null ? '' : ' (⭐ ' + movie.rating + '/5)';
  if (entities.audienceGroup === 'FAMILY' || entities.viewerAge != null) {
    return isEn ? 'Age classification: ' + movie.ageRating + '.' : 'Phân loại độ tuổi: ' + movie.ageRating + '.';
  }
  return (isEn ? 'Genre: ' : 'Thể loại: ') + movie.genre + score + '.';
};

const trimDescription = (desc = '', maxLen = 180, isEn = false) => {
  const clean = String(desc || '').replace(/\s+/g, ' ').trim();
  if (!clean) return isEn ? 'Synopsis is being updated.' : 'Nội dung tóm tắt đang cập nhật.';
  return clean.length > maxLen ? `${clean.slice(0, maxLen).trim()}...` : clean;
};

/**
 * Xây dựng phản hồi xác thực 100% từ dữ liệu MongoDB cho từng Intent (Song ngữ Việt - Anh, không tạo gợi ý câu hỏi tự động)
 */
export function findQuotaVoucher(message, context) {
  const tokens = message.toLowerCase().split(/[^\p{L}\d_-]+/u);
  return [...(context.promotions || []), ...(context.exhaustedVouchers || [])].find(p =>
    p.type === 'VOUCHER' && p.code && tokens.includes(p.code.toLowerCase()));
}

export function describeAssistant(topic, language) {
  const isEn = language === 'en';
  const answers = {
    identity: isEn ? "I'm AVEN. I can help you plan your cinema visit." : 'Mình là **AVEN**. Mình có thể giúp bạn chọn phim cho buổi đi rạp.',
    name: isEn ? "I'm AVEN." : 'Mình là **AVEN**.',
    role: isEn ? "I'm AVEN, an AI. You can reach the cinema team in [Support](/support)." : 'Mình là **AVEN**, một AI. Nếu bạn muốn trao đổi với nhân viên rạp, bạn có thể [nhắn CSKH](/support).',
    comparison: isEn ? "I'm AVEN. I can look up this cinema’s showtimes and available seats." : 'ChatGPT hỗ trợ nhiều chủ đề. Còn mình là **AVEN**. Mình có thể tra lịch của rạp và kiểm tra ghế còn trống theo từng suất cho bạn.',
    helpAndCheckout: isEn
      ? 'I can recommend films, find showtimes and seats, and estimate ticket and snack prices. To buy tickets, select a showtime and continue to the booking page to choose seats and check out.'
      : 'Mình có thể gợi ý phim, tra suất và ghế, tính tiền vé và bắp nước. Để mua vé, chọn suất rồi sang trang đặt vé để chọn ghế và thanh toán.',
    help: isEn
      ? 'I can recommend a film, find showtimes, check available seats and estimate tickets and snacks. Once you sign in, I can help you find your bookings. What would you like to start with?'
      : 'Mình có thể giúp bạn chọn phim, tra lịch chiếu, kiểm tra ghế trống và tính giá vé, bắp nước. Khi bạn đăng nhập, mình có thể giúp tra vé của bạn. Bạn muốn bắt đầu từ đâu?',
  };
  return answers[topic];
}

export const buildVerifiedDatabaseResponse = ({
  userMessage = '',
  intent = INTENTS.UNKNOWN,
  entities = {},
  contextData = {},
  userInfo = { userName: 'Khách vãng lai' },
  nowDate = new Date(),
  tasteProfile = null,
  accountVoucherUses = null,
  localizedSynopsis,
  groundedAdvice = false,
  needSeatDetails,
}) => {
  const {
    movies = [],
    cinemas = [],
    rooms = [],
    roomSummary = null,
    systemFaqs = [],
    concessions = [],
    promotions = [],
  } = contextData;

  const isEn = entities.language === 'en';
  const primaryCinema = contextData.primaryCinema || cinemas[0] || {};
  const cinemaName = primaryCinema.name || "D'AVENOR";
  const cinemaHotline = primaryCinema.hotline || (isEn ? 'unconfirmed' : 'chưa xác minh');
  const rawCinemaHours = primaryCinema.openingHours || (isEn ? 'unconfirmed' : 'chưa xác minh');
  const cinemaHours = isEn ? String(rawCinemaHours).replace(/sáng/gi, 'AM').trim() : rawCinemaHours;
  const displayName =
    userInfo?.userName && userInfo.userName !== 'Khách vãng lai'
      ? userInfo.userName
      : isEn
        ? 'there'
        : 'bạn';
  const lower = String(userMessage || '').toLowerCase().trim();
  const question = removeVietnameseTones(lower);
  if (entities.clarification) return {reply:entities.clarification};
  const guidance = intent === INTENTS.GENERAL_CHAT && customerGuidance(userMessage);
  if (guidance) return { reply: guidance };
  if (intent === INTENTS.CINEMA_LOCATION && /hotline|tong hop thong tin/.test(question)) {
    const cinema = contextData.primaryCinema || cinemas[0];
    if (/hotline/.test(question)) return { reply: cinema?.hotline ? 'Bạn có thể gọi rạp theo số **' + cinema.hotline + '**.' : 'Mình chưa có số hotline đã xác nhận. Bạn có thể [nhắn CSKH](/support).' };
    return { reply: [cinema?.name, cinema?.address, cinema?.openingHours, cinema?.hotline].filter(Boolean).join(' · ') || 'Bạn muốn xem thông tin của rạp nào?' };
  }
  if (intent === INTENTS.MOVIE_DETAIL && /dao dien|dien vien|gioi han tuoi|dai bao lau/.test(question)) {
    const movie = entities.matchedMovie;
    if (!movie) return { reply: 'Bạn muốn hỏi về bộ phim nào nhỉ?' };
    const field = /dao dien/.test(question) ? movie.director : /dien vien/.test(question) ? movie.cast?.join(', ') : /gioi han tuoi/.test(question) ? movie.ageRating : movie.duration && movie.duration + ' phút';
    return { reply: field ? movie.title + ' — ' + field + '.' : 'Mình chưa có thông tin này cho ' + movie.title + '.' };
  }
  if (!groundedAdvice && intent === INTENTS.MOVIE_RECOMMENDATION && !entities.moviePreferences?.length && /chill chill|nhe nhang/.test(question)) {
    const gentle = movies.filter(m => m.status === 'NOW_SHOWING' && /hai|tinh cam|gia dinh/.test(removeVietnameseTones(m.genre)));
    return { reply: gentle.length ? 'Nếu muốn xem nhẹ nhàng, bạn thử ' + gentle.slice(0, 2).map(m => m.title + ' (' + m.genre + ')').join(' hoặc ') + ' nhé.' : 'Mình chưa thấy phim hài hay tình cảm trong lịch hiện tại. Bạn có muốn xem lịch sắp tới không?' };
  }
  if (!groundedAdvice && intent === INTENTS.MOVIE_RECOMMENDATION && /thoi luong duoi/.test(question)) {
    const minutes = Number(question.match(/duoi (\d+) phut/)?.[1]);
    const matches = movies.filter(m => m.status === 'NOW_SHOWING' && m.duration > 0 && m.duration < minutes && (!entities.genres?.length || entities.genres.some(g => removeVietnameseTones(m.genre).includes(removeVietnameseTones(g)))));
    return { reply: matches.length ? matches.map(m => m.title + ' (' + m.duration + ' phút)').join(', ') : 'Hiện mình chưa tìm được phim đang chiếu khớp thể loại và thời lượng bạn muốn.' };
  }
  if (intent === INTENTS.MOVIE_RECOMMENDATION && /phim giong/.test(question))
    return { reply: 'Bạn thích điểm nào nhất ở bộ phim đó, chẳng hạn ý tưởng, nhịp phim hay thể loại? Mình sẽ dựa vào đó để chọn trong các phim đang chiếu.' };
  if (intent === INTENTS.TICKET_PRICE && /\d+ nguoi xem phim/.test(question) && !entities.matchedMovie)
    return { reply: 'Mình sẽ tính cho ' + question.match(/(\d+) nguoi/)[1] + ' người. Bạn muốn xem suất nào và chọn ghế thường hay VIP?' };
  if (/https?:\/\//i.test(lower) && /đặt vé|book/i.test(lower)) return {reply:isEn ? 'Please book through [our theaters](/theaters).' : 'AVEN AI chỉ hỗ trợ đường đặt vé của rạp. Bạn chọn suất tại [lịch chiếu](/theaters).'};
  if (intent === INTENTS.TICKET_PRICE) {
    const unit = lower.match(/(\d+)\s*(k|nghìn|ngàn|đồng|đ)\s*(?:một|mỗi|\/)\s*(?:ghế|vé)/u);
    if (unit && entities.ticketQuantity) {
      const price = Number(unit[1]) * (['k','nghìn','ngàn'].includes(unit[2]) ? 1000 : 1);
      if (Number.isSafeInteger(price * entities.ticketQuantity)) return {reply:'Theo đơn giá bạn đưa, ' + entities.ticketQuantity + ' × ' + formatVND(price) + ' = ' + formatVND(price * entities.ticketQuantity) + '.'};
    }
  }
  if (intent === INTENTS.MOVIE_DETAIL && /ngắn hơn/i.test(lower)) {
    const named = movies.filter(m => lower.includes(m.title.toLowerCase())).sort((a,b) => a.duration-b.duration);
    if (named.length === 2 && named.every(m => m.duration > 0)) return { reply: named.map(m => m.title + ' (' + m.duration + ' phút)').join(' và ') + (named[0].duration === named[1].duration ? ' có cùng thời lượng.' : '. Phim ngắn hơn là ' + named[0].title + '.') };
  }
  if (intent === INTENTS.MOVIE_DETAIL && /bao lâu/.test(lower) && !entities.matchedMovie) return {reply: 'Bạn muốn xem thời lượng của phim nào?'};

  // =========================================================================
  if (/đã gửi yêu cầu.*gửi lại/i.test(lower)) return {reply:'Để tránh tạo phiếu trùng, bạn có thể theo dõi yêu cầu đã gửi tại [Trung tâm hỗ trợ](/support) hoặc [nhắn nhân viên](#live-staff-chat).'};
  if (/phòng.*bảo trì|phong.*bao tri/i.test(lower)) return {reply:'Suất trong phòng đang bảo trì không mở bán. Bạn có thể chọn suất ở phòng đang hoạt động.'};
  if (/suất.*đóng bán/i.test(lower)) return {reply:'Suất đã đóng bán không còn nhận đặt vé. Bạn muốn xem lịch của phim nào?'};
  if (/đặt luôn.*thanh toán/i.test(lower)) {
    const slot = entities.matchedMovie?.showtimes?.find(st => st.showtimeId === entities.contextShowtimeId);
    return { reply: slot?.bookingLink ? 'AVEN AI không tự thanh toán hộ. Bạn kiểm tra ghế và xác nhận thanh toán tại [sơ đồ ghế](' + slot.bookingLink + ').' :
      'Bạn muốn đặt suất nào? Mình có thể tìm sơ đồ ghế để bạn xác nhận và thanh toán.' };
  }
  // -1. OUT_OF_SCOPE (Câu hỏi ngoài phạm vi phim/rạp -> kèm nút nhắn nhân viên CSKH)
  // =========================================================================
  // Câu hỏi ngoài phạm vi thông thường -> từ chối lịch sự, KHÔNG hiển thị nút CSKH (Mục VII.2 & VIII)
  if (intent === INTENTS.OUT_OF_SCOPE) {
    return {
      reply: isEn
        ? `I'd love to help, but I'm the AI assistant for **${cinemaName}** cinema services, so I can't assist with this topic. Feel free to ask me about movies, showtimes, ticket booking, seats, or cinema services!`
        : `Mình rất sẵn lòng hỗ trợ bạn, tuy nhiên mình là trợ lý AI chuyên hỗ trợ các dịch vụ của rạp **${cinemaName}** nên chưa thể hỗ trợ nội dung này. Bạn có thể hỏi mình về phim, lịch chiếu, đặt vé, ghế ngồi hoặc các dịch vụ của rạp nhé!`,
      movieCard: null,
      movieCards: [],
      quickReplies: [],
      recommendedMovie: '',
    };
  }

  // =========================================================================
  // 0. KHÁCH HỎI LỊCH CHIẾU ĐÃ QUA (Mục 15)
  // =========================================================================
  if (
    entities.dateFilter?.isPastDate &&
    [INTENTS.SHOWTIME_SEARCH, INTENTS.SHOWTIME_3D, INTENTS.MOVIE_SEARCH, INTENTS.SEAT_AVAILABILITY].includes(intent)
  ) {
    return {
      reply: isEn
        ? `Showtimes for **${entities.dateFilter.labelEn || entities.dateFilter.displayDate}** have already passed. Would you like me to check showtimes for **today** or **tomorrow** instead?`
        : `Lịch chiếu của **${entities.dateFilter.label}** đã qua nên không còn mở bán. Bạn có muốn mình kiểm tra lịch chiếu **hôm nay** hoặc **ngày mai** không?`,
      movieCard: null,
      movieCards: [],
      quickReplies: [],
      recommendedMovie: '',
    };
  }

  // =========================================================================
  // 0b. NẾU KHÁCH HỎI ĐÍCH DANH MỘT PHIM KHÔNG CÓ TRONG DATABASE
  // =========================================================================
  if (entities.unmatchedMovieTitle && !entities.matchedMovie) {
    const activeMovies = movies.filter((m) => m.status === 'NOW_SHOWING').slice(0, 5);
    const activeMovieTitles = activeMovies.map((m) => `**${m.title}** (${m.ageRating})`).join(', ');

    if (isEn) {
      const suggestionPart = activeMovieTitles
        ? ` Currently showing at **${cinemaName}**: ${activeMovieTitles}.`
        : '';
      return {
        reply: `**"${entities.unmatchedMovieTitle}"** is not in the currently showing list and has no scheduled showtimes at **${cinemaName}**.${suggestionPart}`,
        movieCard: null,
        movieCards: [],
        quickReplies: [],
        recommendedMovie: '',
      };
    }

    const suggestionPart = activeMovieTitles
      ? `\n\nHiện rạp đang chiếu các phim: ${activeMovieTitles}. Bạn muốn kiểm tra suất chiếu của bộ phim nào trong danh sách này?`
      : '';

    return {
      reply: `Hiện tại phim **"${entities.unmatchedMovieTitle}"** không có trong danh sách đang chiếu và chưa có lịch chiếu tại hệ thống **${cinemaName}**.${suggestionPart}`,
      movieCard: null,
      movieCards: [],
      quickReplies: [],
      recommendedMovie: '',
    };
  }

  // =========================================================================
  // 1. GENERAL_CHAT (Chào hỏi, cảm ơn, hỏi thông tin trợ lý — ngắn gọn, tự nhiên)
  // =========================================================================
  if (intent === INTENTS.GENERAL_CHAT) {
    if (/thôi không đặt nữa/i.test(lower)) return { reply: 'Được bạn nhé. Bạn có thể quay lại khi muốn xem phim.' };
    if (/^(cảm\s+ơn|cám\s+ơn|cam\s+on|thank|thanks|tks|tk|ty|thx|ok(e|i|ie|ela)?(\s+(cảm\s+ơn|cam\s+on|nha|nè|ad))?)/i.test(lower)) {
      return {
        reply: isEn
          ? `You're welcome!`
          : `Rất vui được giúp bạn nhé!`,
        movieCard: null,
        movieCards: [],
        quickReplies: [],
        recommendedMovie: '',
      };
    }

    if (/^(tạm\s+biệt|tam\s+biet|bye|good\s*bye|pp|bai|bái\s+bai|hẹn\s+gặp\s+lại)/i.test(lower)) {
      return {
        reply: isEn
          ? `Goodbye! See you soon at **${cinemaName}**!`
          : `Hẹn gặp lại bạn nhé!`,
        movieCard: null,
        movieCards: [],
        quickReplies: [],
        recommendedMovie: '',
      };
    }

    return {
      reply: describeAssistant(assistantTopic(userMessage), entities.language) ||
        (isEn ? 'Hi! How can I help you today?' : 'Chào bạn! Mình là AVEN. Mình có thể giúp gì cho bạn?'),
      movieCard: null,
      movieCards: [],
      quickReplies: [],
      recommendedMovie: '',
    };
  }

  // =========================================================================
  // 1b. ROOM_INFO (Mục 4: Thông tin phòng chiếu từ MongoDB)
  // =========================================================================
  if (intent === INTENTS.ROOM_INFO) {
    if (entities.roomSubQuery === 'PHYSICAL_ROOM') {
      const number = entities.roomNumber;
      const matches = rooms.filter(room => room.roomNumber === number);
      if (matches.length > 1) return { reply: isEn
        ? `Which cinema do you mean for room ${number}?` : `Bạn muốn hỏi phòng số ${number} ở rạp nào?` };
      if (!matches.length) return { reply: isEn
        ? `I couldn't verify room ${number} in the current cinema catalogue.`
        : `Mình chưa xác minh được phòng số ${number} trong danh sách phòng hiện tại.` };
      const [room] = matches;
      const seats = room.verifiedTotalSeats;
      return { reply: isEn
        ? `**${room.name}** is a **${room.roomType}** auditorium. ${seats ? `Capacity: **${seats} seats**.` : 'Capacity is unverified.'}`
        : `**${room.name}** thuộc loại **${room.roomType}**. ${seats ? `Sức chứa: **${seats} ghế**.` : 'Mình chưa xác minh được sức chứa.'}` };
    }
    const noToneMsg = removeVietnameseTones(userMessage);
    const roomTypesList = roomSummary?.roomTypes || [];
    const totalPhysicalRooms = roomSummary?.totalRooms ?? rooms.length;
    const declaredTypeNames = roomTypesList.map((rt) => rt.roomType);

    // Nếu dữ liệu rooms từ DB chưa có bản ghi nào
    if (totalPhysicalRooms === 0) {
      return {
        reply: isEn
          ? `Screening room data is currently not available in the system. Please check again later.`
          : `Mình chưa có thông tin về các loại phòng ở rạp này.`,
        movieCard: null,
        movieCards: [],
        quickReplies: [],
        recommendedMovie: '',
      };
    }

    // Kiểm tra nếu khách hỏi công nghệ chưa triển khai (4DX, ScreenX, Bed Cinema...)
    const asks4DX = /\b4dx\b/i.test(noToneMsg) && !declaredTypeNames.some((t) => /4dx/i.test(t));
    const asksScreenX = /\bscreenx\b/i.test(noToneMsg) && !declaredTypeNames.some((t) => /screenx/i.test(t));
    if (asks4DX || asksScreenX) {
      const askedTech = asks4DX ? '4DX' : 'ScreenX';
      const existingTypesStr = declaredTypeNames.map((t) => `**${t}**`).join(', ');
      return {
        reply: isEn
          ? `Currently, **${cinemaName}** does **not** deploy **${askedTech}** screening rooms. Our system operates **${totalPhysicalRooms} screening rooms** across **${declaredTypeNames.length} room types**: ${existingTypesStr}.`
          : `Hiện tại hệ thống **${cinemaName}** **chưa triển khai** phòng chiếu công nghệ **${askedTech}**. Rạp đang vận hành tổng cộng **${totalPhysicalRooms} phòng chiếu** thuộc **${declaredTypeNames.length} loại phòng** thực tế gồm: ${existingTypesStr}.`,
        movieCard: null,
        movieCards: [],
        quickReplies: [],
        recommendedMovie: '',
      };
    }

    if (/(?:nen chon|am thanh tot nhat)/.test(question)) {
      const choices = roomTypesList.filter(r => /am thanh/.test(question) ? /dolby/i.test(r.roomType) : question.includes(removeVietnameseTones(r.roomType).split(' ')[0]));
      if (/gold class/.test(question) && !declaredTypeNames.some(t => /gold/i.test(t))) return { reply: 'Rạp hiện chưa có phòng Gold Class. ' + (choices.length ? 'Nếu ưu tiên màn hình lớn, bạn có thể chọn ' + choices[0].roomType + '.' : 'Bạn muốn xem các loại phòng hiện có không?') };
      return { reply: choices.length ? 'Trong các loại phòng của rạp, ' + choices.map(r => '**' + r.roomType + '**' + (r.sampleFeature ? ' có ' + r.sampleFeature : '')).join(', ') + '.' : 'Mình chưa có đủ thông tin để so sánh hai trải nghiệm này tại rạp.' };
    }
    if (entities.roomSubQuery === 'TYPES') return { reply: (isEn ? 'Available room types' : 'Rạp có ' + roomTypesList.length + ' loại phòng chiếu') + ':\n' + roomTypesList.map(r => '• **' + r.roomType + '**' + (r.sampleFeature ? ' — ' + r.sampleFeature : '')).join('\n') };
    const hasImax = declaredTypeNames.some((t) => /imax/i.test(t));
    const hasDolby = declaredTypeNames.some((t) => /dolby/i.test(t));
    const hasGold = declaredTypeNames.some((t) => /gold/i.test(t));

    // So sánh IMAX Laser vs Dolby Atmos
    if (entities.roomSubQuery === 'COMPARE') {
      const requestedTypes = [...new Set((noToneMsg.match(/\b(?:imax|dolby|gold(?:\s*class)?)\b/g) || [])
        .map(type => type.split(/\s/)[0]))];
      if (requestedTypes.length >= 2 && requestedTypes.includes('gold')) {
        const lines = requestedTypes.map(type => {
          const room = roomTypesList.find(entry => removeVietnameseTones(entry.roomType).startsWith(type));
          const name = { imax:'IMAX Laser', dolby:'Dolby Atmos', gold:'Gold Class' }[type];
          if (!room) return `• **${name}** — ${isEn ? 'not listed in the current cinema data' : 'chưa được khai báo ở rạp'}.`;
          const facts = [room.sampleFeature, room.totalCount > 0 && (isEn ? `${room.totalCount} room(s)` : `${room.totalCount} phòng`)].filter(Boolean);
          return `• **${room.roomType}**${facts.length ? ' — ' + facts.join(' · ') : ''}`;
        });
        return { reply: lines.join('\n') };
      }
      if (hasImax && hasDolby) {
        const imaxInfo = roomTypesList.find((t) => /imax/i.test(t.roomType));
        const dolbyInfo = roomTypesList.find((t) => /dolby/i.test(t.roomType));
        const dialoguePreference=/\b(?:loi thoai|dialogue|voices?)\b/.test(noToneMsg) &&
          /\b(?:uu tien|quan tam|nghe ro|care|prioriti[sz]e|prefer)\b/.test(noToneMsg);
        return {
          reply: (isEn
            ? `At **${cinemaName}**, **IMAX Laser** and **Dolby Atmos** differ in projection and sound focus:\n\n• **IMAX Laser** (${imaxInfo.totalCount} room(s), ${imaxInfo.totalSeatsPerRoom} seats/room): Uses **4K Laser projection** on a giant curved floor-to-ceiling screen for maximum brightness, contrast, and expanded aspect ratio, paired with precision multi-channel IMAX audio.\n• **Dolby Atmos** (${dolbyInfo.totalCount} room(s), ${dolbyInfo.totalSeatsPerRoom} seats/room): Standard 2D digital projection focused on **360° object-based surround sound** (overhead & surround speakers moving sound around the auditorium) at a more economical ticket price than IMAX Laser.`
            : `Tại **${cinemaName}**, sự khác nhau giữa **IMAX Laser** và **Dolby Atmos** như sau:\n\n• **IMAX Laser** (${imaxInfo.totalCount} phòng, ${imaxInfo.totalSeatsPerRoom} ghế/phòng): Nổi bật về **hình ảnh khổ lớn kết hợp âm thanh IMAX** — sử dụng máy chiếu Laser 4K độ sáng và tương phản cao trên màn hình cong tràn viền cỡ đại (${imaxInfo.sampleFeature || 'Màn hình cong Laser 4K'}).\n• **Dolby Atmos** (${dolbyInfo.totalCount} phòng, ${dolbyInfo.totalSeatsPerRoom} ghế/phòng): Tập trung vào **công nghệ âm thanh vòm đa chiều 360°** với hệ thống loa trần và bao quanh khán phòng giúp âm thanh di chuyển chân thực theo vật thể trên màn ảnh (${dolbyInfo.sampleFeature || 'Âm thanh vòm 360°'}), mức giá vé mềm hơn so với IMAX Laser.`) +
            (dialoguePreference ? (isEn
              ? '\n\nI’d start with Dolby Atmos if sound matters more to you than screen size. Dialogue clarity also depends on the film mix and seat position.'
              : '\n\nNếu bạn ưu tiên âm thanh hơn kích thước màn hình, mình gợi ý Dolby Atmos. Độ rõ lời thoại còn tùy bản phối âm của phim và vị trí ghế.') : ''),
          movieCard: null,
          movieCards: [],
          quickReplies: [],
          recommendedMovie: '',
        };
      }
    }

    // Hỏi riêng Gold Class có gì đặc biệt
    if (entities.roomSubQuery === 'GOLD_CLASS') {
      if (!hasGold) {
        return {
          reply: isEn
            ? `**${cinemaName}** currently does not have a **Gold Class** room configured in the system. Available room types: ${declaredTypeNames.map((t) => `**${t}**`).join(', ')}.`
            : `Hiện tại hệ thống **${cinemaName}** chưa khai báo loại phòng **Gold Class**. Các loại phòng hiện có gồm: ${declaredTypeNames.map((t) => `**${t}**`).join(', ')}.`,
          movieCard: null,
          movieCards: [],
          quickReplies: [],
          recommendedMovie: '',
        };
      }
      const goldInfo = roomTypesList.find((t) => /gold/i.test(t.roomType));
      const asksPicture=/\b(?:picture format|projection format|screening format|dinh dang (?:chieu|hinh)|hinh anh|2d|3d)\b/.test(noToneMsg);
      return {
        reply: (isEn
          ? `👑 **Gold Class at ${cinemaName}** (${goldInfo.totalCount} room(s), ${goldInfo.totalSeatsPerRoom} seats/room):\n• Premium **Gold Class** luxury auditorium featuring leather recliner seating, spacious legroom, and a quiet, upscale viewing environment (${goldInfo.sampleFeature || 'Luxury Recliner & VIP Service'}).`
          : `👑 **Điểm đặc biệt của phòng Gold Class tại ${cinemaName}** (hiện có **${goldInfo.totalCount} phòng**, mỗi phòng **${goldInfo.totalSeatsPerRoom} ghế**):\n• Không gian phòng chiếu hạng thương gia sang trọng, trang bị ghế da cao cấp êm ái, khoảng cách hàng ghế rộng rãi và trải nghiệm xem phim riêng tư (${goldInfo.sampleFeature || 'Ghế da cao cấp & không gian VIP'}).`) +
          (asksPicture ? (isEn
            ? '\nGold Class describes the auditorium and seating experience. Check the chosen screening’s listing for its picture format.'
            : '\nGold Class mô tả phòng và trải nghiệm chỗ ngồi. Định dạng hình chiếu xem theo thông tin của suất cụ thể.') : ''),
        movieCard: null,
        movieCards: [],
        quickReplies: [],
        recommendedMovie: '',
      };
    }

    // Hỏi riêng IMAX Laser có gì đặc biệt
    if (entities.roomSubQuery === 'IMAX_DETAIL' && hasImax) {
      const imaxInfo = roomTypesList.find((t) => /imax/i.test(t.roomType));
      return {
        reply: isEn
          ? `🎥 **IMAX Laser at ${cinemaName}** (${imaxInfo.totalCount} room(s), ${imaxInfo.totalSeatsPerRoom} seats/room):\n• Equipped with **4K Laser projection** on a giant curved screen for ultra-high brightness/contrast and precision IMAX surround sound (${imaxInfo.sampleFeature || '4K Curved Laser Screen • IMAX Sound'}).`
          : `🎥 **Phòng chiếu IMAX Laser tại ${cinemaName}** (hiện có **${imaxInfo.totalCount} phòng**, mỗi phòng **${imaxInfo.totalSeatsPerRoom} ghế**):\n• Trang bị công nghệ máy chiếu **Laser 4K** trên màn hình cong tràn viền cỡ lớn cho độ sáng, độ tương phản vượt trội kết hợp hệ thống âm thanh IMAX sống động (${imaxInfo.sampleFeature || 'Màn hình cong Laser 4K • Âm thanh IMAX'}).`,
        movieCard: null,
        movieCards: [],
        quickReplies: [],
        recommendedMovie: '',
      };
    }

    // Hỏi riêng Dolby Atmos có gì đặc biệt
    if (entities.roomSubQuery === 'DOLBY_DETAIL' && hasDolby) {
      const dolbyInfo = roomTypesList.find((t) => /dolby/i.test(t.roomType));
      return {
        reply: isEn
          ? `🔊 **Dolby Atmos at ${cinemaName}** (${dolbyInfo.totalCount} room(s), ${dolbyInfo.totalSeatsPerRoom} seats/room):\n• Features **360° object-based surround sound** with overhead and surround speakers that move audio naturally around the auditorium (${dolbyInfo.sampleFeature || '360° Dolby Atmos Surround'}).`
          : `🔊 **Phòng chiếu Dolby Atmos tại ${cinemaName}** (hiện có **${dolbyInfo.totalCount} phòng**, mỗi phòng **${dolbyInfo.totalSeatsPerRoom} ghế**):\n• Nổi bật với hệ thống **âm thanh vòm đa chiều 360°** có loa trần và loa bao quanh khán phòng, tái tạo âm thanh di chuyển chân thực theo từng khung hình (${dolbyInfo.sampleFeature || 'Âm thanh vòm đa chiều 360°'}).`,
        movieCard: null,
        movieCards: [],
        quickReplies: [],
        recommendedMovie: '',
      };
    }

    const activeNote =
      roomSummary.maintenanceRooms > 0
        ? isEn
          ? ` (${roomSummary.activeRooms} active, ${roomSummary.maintenanceRooms} under maintenance)`
          : ` (${roomSummary.activeRooms} phòng đang hoạt động, ${roomSummary.maintenanceRooms} phòng đang bảo trì)`
        : '';

    // Hỏi riêng tổng số phòng chiếu ("Rạp có tổng cộng bao nhiêu phòng chiếu?") -> Trả lời ngắn gọn đúng con số trước
    if (entities.roomSubQuery === 'TOTAL_COUNT_ONLY') {
      const shortBreakdown = roomTypesList
        .map((rt) => (isEn ? `**${rt.totalCount}** ${rt.roomType}` : `**${rt.totalCount}** phòng ${rt.roomType}`))
        .join(', ');
      return {
        reply: isEn
          ? `🏢 **${cinemaName}** currently has a total of **${totalPhysicalRooms} physical screening rooms**${activeNote} across **${roomTypesList.length} room types** (${shortBreakdown}).`
          : `🏢 Hệ thống **${cinemaName}** hiện có tổng cộng **${totalPhysicalRooms} phòng chiếu**${activeNote} thuộc **${roomTypesList.length} loại phòng** (${shortBreakdown}).`,
        movieCard: null,
        movieCards: [],
        quickReplies: [],
        recommendedMovie: '',
      };
    }

    // Hỏi danh sách các loại phòng chiếu thực tế (hoặc hỏi cả số lượng lẫn loại phòng)
    const typeBreakdownLines = roomTypesList.map((rt) => {
      const featurePart = rt.sampleFeature ? ` — ${rt.sampleFeature}` : '';
      return isEn
        ? `• **${rt.roomType}**: **${rt.totalCount} room(s)** (${rt.totalSeatsPerRoom} seats/room)${featurePart}`
        : `• **${rt.roomType}**: **${rt.totalCount} phòng** (${rt.totalSeatsPerRoom} ghế/phòng)${featurePart}`;
    });

    return {
      reply: isEn
        ? `🏢 **${cinemaName}** has a total of **${totalPhysicalRooms} physical screening rooms**${activeNote}, divided into **${roomTypesList.length} room types**:\n\n${typeBreakdownLines.join('\n')}`
        : `🏢 Hệ thống **${cinemaName}** hiện có tổng cộng **${totalPhysicalRooms} phòng chiếu**${activeNote}, được chia thành **${roomTypesList.length} loại phòng chiếu**:\n\n${typeBreakdownLines.join('\n')}`,
      movieCard: null,
      movieCards: [],
      quickReplies: [],
      recommendedMovie: '',
    };
  }

  // =========================================================================
  // 2. SHOWTIME_3D (Truy vấn chuyên biệt suất chiếu 3D)
  // =========================================================================
  if (intent === INTENTS.SHOWTIME_3D) {
    const dateLabel = entities.dateFilter
      ? isEn
        ? ` ${entities.dateFilter.labelEn || entities.dateFilter.displayDate}`
        : ` vào **${entities.dateFilter.label}**`
      : '';
    const targetMovies = entities.matchedMovie ? [entities.matchedMovie] : movies;

    const matched3DSlots = [];
    for (const m of targetMovies) {
      const slots3D = filterShowtimesByEntities(m.showtimes || [], {
        ...entities,
        format: '3D',
      });
      for (const st of slots3D) {
        matched3DSlots.push({ movie: m, showtime: st });
      }
    }

    if (matched3DSlots.length === 0) {
      if (entities.matchedMovie) {
        const m = entities.matchedMovie;
        const otherSlots = filterShowtimesByEntities(m.showtimes || [], {
          ...entities,
          format: null,
        });

        if (otherSlots.length > 0) {
          const altLines = otherSlots
            .slice(0, 5)
            .map((st) => formatShowtimeLine(st, false, '', isEn))
            .join('\n');
          return {
            reply: isEn
              ? `**${m.title}** currently has **no 3D showtimes**${dateLabel} at **${cinemaName}**. Available showtimes in **${m.supportedFormats.join(', ')}**:\n${altLines}`
              : `Hiện tại phim **${m.title}** **không có suất chiếu định dạng 3D** nào${dateLabel} trong hệ thống **${cinemaName}**.\n\nTuy nhiên, phim đang có các suất chiếu thực tế ở định dạng **${m.supportedFormats.join(', ')}**:\n${altLines}`,
            movieCard: null,
            movieCards: [],
            quickReplies: [],
            recommendedMovie: m.title,
          };
        }

        return {
          reply: isEn
            ? `**${m.title}** currently has **no 3D showtimes**${dateLabel} at **${cinemaName}**.`
            : `Hiện tại phim **${m.title}** **không có suất chiếu định dạng 3D** nào${dateLabel} trong hệ thống **${cinemaName}**.`,
          movieCard: null,
          movieCards: [],
          quickReplies: [],
          recommendedMovie: m.title,
        };
      }

      return {
        reply: isEn
          ? `There are currently **no 3D showtimes**${dateLabel} open for sale at **${cinemaName}**.`
          : `Hiện tại hệ thống **${cinemaName}** **không có suất chiếu định dạng 3D** nào${dateLabel} đang mở bán.`,
        movieCard: null,
        movieCards: [],
        quickReplies: [],
        recommendedMovie: '',
      };
    }

    const lines = matched3DSlots
      .map(({ movie, showtime }) => formatShowtimeLine(showtime, !entities.matchedMovie, movie.title, isEn))
      .join('\n');

    const firstOpen = matched3DSlots.find(({ showtime }) => showtime.availableSeats > 0);
    const card = firstOpen ? buildSafeMovieCard(firstOpen.showtime, firstOpen.movie, nowDate) : null;
    const movieCards = buildInteractiveCardsFromPairs(matched3DSlots, nowDate);

    const headerTitle = isEn
      ? entities.matchedMovie
        ? `👓 **3D Showtimes for ${entities.matchedMovie.title}${dateLabel}:**`
        : `👓 **Available 3D Showtimes${dateLabel} at ${cinemaName}:**`
      : entities.matchedMovie
        ? `👓 **Lịch chiếu 3D thực tế của phim ${entities.matchedMovie.title}${dateLabel}:**`
        : `👓 **Các suất chiếu 3D đang mở bán${dateLabel} tại ${cinemaName}:**`;

    return {
      reply: `${headerTitle}\n\n${lines}`,
      movieCard: card,
      movieCards,
      quickReplies: [],
      recommendedMovie: firstOpen ? firstOpen.movie.title : matched3DSlots[0].movie.title,
    };
  }

  // =========================================================================
  // 3. SEAT_AVAILABILITY (Mục 5.1 Ghế cạnh nhau toàn rạp & Mục 5.2 Số ghế trống)
  // =========================================================================
  if (intent === INTENTS.SEAT_AVAILABILITY) {
    // 3a. Câu "Có chỗ nào đẹp để xem không?" khi chưa đủ ngữ cảnh -> hỏi làm rõ đúng 1 câu
    if (entities.seatAdviceMode === 'CLARIFY_SEAT_ADVICE') {
      return {
        reply: isEn
          ? `Do you mean the best **seats** to watch a movie in the auditorium, or the **location** of the cinema? If it's seats, tell me the movie and showtime and I'll suggest the best available ones.`
          : `Bạn đang hỏi **vị trí ghế ngồi đẹp** trong phòng chiếu, hay hỏi **địa điểm của rạp** ạ? Nếu là ghế ngồi, bạn cho mình biết phim và suất chiếu để mình gợi ý ghế đẹp còn trống nhé!`,
        movieCard: null,
        movieCards: [],
        quickReplies: [],
        recommendedMovie: '',
      };
    }

    // 3b. Tư vấn vị trí ghế đẹp dựa trên sơ đồ phòng chiếu thực tế & trạng thái ghế realtime
    if (entities.seatAdviceMode === 'SEAT_ADVICE') {
      const tip = isEn
        ? `💡 **Seat tips at ${cinemaName}:** Rows **D – F** in the middle columns give the most balanced view and sound; rows **E – H** are **VIP** seats; rows **A – B** are close to the screen.`
        : `💡 **Gợi ý vị trí ghế tại ${cinemaName}:** Hàng **D – F** ở khu cột giữa cho góc nhìn cân đối và âm thanh tốt nhất; hàng **E – H** là ghế **VIP**; hàng **A – B** khá gần màn hình.`;

      let targetPair = null;
      if (entities.contextShowtimeId) {
        for (const m of movies) {
          const st = (m.showtimes || []).find((s) => s.bookingLink && String(s.showtimeId) === String(entities.contextShowtimeId));
          if (st) {
            targetPair = { movie: m, showtime: st };
            break;
          }
        }
      }
      let movieSlots = [];
      if (!targetPair && entities.matchedMovie) {
        movieSlots = filterShowtimesByEntities(entities.matchedMovie.showtimes || [], entities).filter(
          (s) => s.bookingLink && s.availableSeats > 0
        );
        if (movieSlots.length === 1) targetPair = { movie: entities.matchedMovie, showtime: movieSlots[0] };
      }

      if (targetPair) {
        const { movie, showtime } = targetPair;
        needSeatDetails?.([showtime]);
        const raw = Array.isArray(showtime.rawSeats) ? showtime.rawSeats : [];
        const linkPart = showtime.bookingLink
          ? isEn
            ? `\n\n👉 [Select seats ➔](${showtime.bookingLink})`
            : `\n\n👉 [Chọn ghế ngay ➔](${showtime.bookingLink})`
          : '';
        const roomTypeTag =
          showtime.roomTypeLabel || showtime.roomType || showtime.format || '';
        const roomDisplay =
          roomTypeTag &&
          !String(showtime.roomName || '')
            .toLowerCase()
            .includes(String(roomTypeTag).toLowerCase())
            ? `${showtime.roomName} — ${roomTypeTag}`
            : showtime.roomName;
        const slotLabel = isEn
          ? `**${movie.title}** — **${showtime.time}** (${showtime.date}, ${roomDisplay})`
          : `**${movie.title}** — suất **${showtime.time}** (${showtime.relativeDayLabel}, ${roomDisplay})`;

        if (raw.length === 0) {
          return {
            reply: isEn
              ? `${tip}\n\nI couldn't load the detailed seat map for ${slotLabel} right now, so I can't confirm which of those seats are free.${linkPart}`
              : `${tip}\n\nMình chưa tải được sơ đồ ghế chi tiết của ${slotLabel} nên chưa xác nhận được ghế nào trong khu vực trên còn trống.${linkPart}`,
            movieCard: buildSafeMovieCard(showtime, movie, nowDate),
            movieCards: [],
            quickReplies: [],
            recommendedMovie: movie.title,
          };
        }

        const reqQty = entities.ticketQuantity || 1;
        const scoreMap = seatPositionScores(raw);
        const score = code => scoreMap.get(String(code).toUpperCase()) ?? -Infinity;
        let suggestions = [];
        let firstPickedSeats = [];
        if (reqQty >= 2) {
          const blocks = findContiguousAvailableSeats(raw, reqQty, nowDate, entities.seatType)
            .map((block) => ({
              block,
              label: block.join(', '),
              score: block.reduce((sum, c) => sum + score(c), 0) / block.length,
            }))
            .sort((a, b) => b.score - a.score);
          firstPickedSeats = blocks[0]?.block || [];
          suggestions = blocks.slice(0, 3).map((x) => x.label);
        } else {
          const topSeats = raw
            .filter((s) => isSeatAvailableAt(s, nowDate))
            .filter((s) => !entities.seatType || String(s.type || '').toUpperCase() === entities.seatType)
            .sort((a, b) => score(b.seatNumber) - score(a.seatNumber))
            .slice(0, 5);
          firstPickedSeats = topSeats[0] ? [String(topSeats[0].seatNumber).toUpperCase()] : [];
          suggestions = topSeats.map((s) => String(s.seatNumber).toUpperCase());
        }

        if (suggestions.length === 0) {
          return {
            reply: isEn
              ? `${tip}\n\nUnfortunately ${slotLabel} has no available seats matching your request right now.`
              : `${tip}\n\nRất tiếc ${slotLabel} hiện không còn ghế trống phù hợp với yêu cầu của bạn.`,
            movieCard: null,
            movieCards: [],
            quickReplies: [],
            recommendedMovie: movie.title,
          };
        }

        const seatTypeLookup = new Map(
          raw.map((s) => [String(s.seatNumber || '').toUpperCase(), String(s.type || 'STANDARD').toUpperCase()])
        );
        const suggestedSeatType =
          firstPickedSeats.length > 0 ? seatTypeLookup.get(String(firstPickedSeats[0]).toUpperCase()) || 'STANDARD' : null;

        const recommendedRow = raw.find(seat => String(seat.seatNumber).toUpperCase() === firstPickedSeats[0])?.row;
        const rowLabel = recommendedRow ? (isEn ? `\nRow **${recommendedRow}**` : `\nHàng **${recommendedRow}**`) : '';
        return {
          reply: isEn
            ? `💺 **Best available seats for ${slotLabel}:** **${suggestions.join('** | **')}**${rowLabel}\n(based on the real seat map — booked and held seats are excluded, with priority toward the middle columns)${linkPart}`
            : `💺 **Ghế đẹp còn trống cho ${slotLabel}:** **${suggestions.join('** | **')}**${rowLabel}\n(dựa trên sơ đồ ghế thực tế, đã loại ghế đã đặt và ghế đang được giữ, ưu tiên các cột giữa)${linkPart}`,
          movieCard: buildSafeMovieCard(showtime, movie, nowDate),
          movieCards: [],
          quickReplies: [],
          recommendedMovie: movie.title,
          suggestedSeats: firstPickedSeats,
          suggestedSeatType,
        };
      }

      if (entities.matchedMovie && movieSlots.length > 1) {
        const slotList = movieSlots
          .slice(0, 6)
          .map((s) => `**${s.time}** (${isEn ? s.date : s.relativeDayLabel})`)
          .join(', ');
        return {
          reply: isEn
            ? `${tip}\n\n**${entities.matchedMovie.title}** has several open showtimes: ${slotList}. Which one would you like me to check the best free seats for?`
            : `${tip}\n\nPhim **${entities.matchedMovie.title}** đang có nhiều suất: ${slotList}. Bạn muốn mình kiểm tra ghế đẹp còn trống cho suất nào ạ?`,
          movieCard: null,
          movieCards: buildInteractiveMovieCards([{ movie: entities.matchedMovie, showtimes: movieSlots }], nowDate),
          quickReplies: [],
          recommendedMovie: entities.matchedMovie.title,
        };
      }

      return {
        reply: isEn
          ? `${tip}\n\nTell me the **movie** and **showtime** and I'll check which of those seats are still free.`
          : `${tip}\n\nBạn cho mình biết **phim** và **suất chiếu** để mình kiểm tra những ghế đẹp nào còn trống nhé!`,
        movieCard: null,
        movieCards: [],
        quickReplies: [],
        recommendedMovie: '',
      };
    }

    // 5.2: Nếu khách hỏi "Suất chiếu này còn bao nhiêu ghế trống?" / "How many seats are available?"
    // mà chưa cung cấp phim/giờ chiếu và không có ngữ cảnh suất chiếu trước đó -> chủ động hỏi lại!
    const hasSpecificTarget = Boolean(
      entities.matchedMovie ||
        entities.contextShowtimeId ||
        entities.timeFilter ||
        (entities.requireContiguousSeats && entities.dateFilter)
    );

    if (!hasSpecificTarget) {
      return {
        reply: isEn
          ? 'Which **movie** and **showtime** would you like me to check available seats for?'
          : 'Bạn muốn kiểm tra ghế cho suất chiếu nào?',
        movieCard: null,
        movieCards: [],
        quickReplies: [],
        recommendedMovie: '',
      };
    }

    const targetMovies = entities.matchedMovie ? [entities.matchedMovie] : movies;
    const candidatePairs = [];

    if (entities.contextShowtimeId && !entities.timeFilter && !entities.dateFilter && (!entities.requireContiguousSeats || entities.resolvedFromPageContext === 'seat-selection')) {
      for (const m of targetMovies) {
        for (const st of m.showtimes || []) {
          if (String(st.showtimeId) === String(entities.contextShowtimeId)) {
            candidatePairs.push({ movie: m, showtime: st });
          }
        }
      }
    }

    if (candidatePairs.length === 0) {
      for (const m of targetMovies) {
        const filtered = filterShowtimesByEntities(m.showtimes || [], entities);
        for (const st of filtered) {
          candidatePairs.push({ movie: m, showtime: st });
        }
      }
    }

    if (candidatePairs.length === 0) {
      const timeDesc = entities.timeFilter
        ? ` ${isEn ? entities.timeFilter.labelEn || entities.timeFilter.label : entities.timeFilter.label}`
        : '';
      const dateDesc = entities.dateFilter
        ? ` ${isEn ? entities.dateFilter.labelEn || entities.dateFilter.displayDate : entities.dateFilter.label}`
        : '';
      const movieDesc = entities.matchedMovie
        ? isEn
          ? ` for **${entities.matchedMovie.title}**`
          : ` cho phim **${entities.matchedMovie.title}**`
        : '';
      return {
        reply: isEn
          ? `No open showtimes were found${movieDesc}${dateDesc}${timeDesc} to check seat availability. Would you like to check another date or time?`
          : `Hiện không tìm thấy suất chiếu nào${movieDesc}${dateDesc}${timeDesc} đang mở bán trong hệ thống để kiểm tra ghế trống. Bạn có muốn kiểm tra ngày hoặc khung giờ khác không?`,
        movieCard: null,
        movieCards: [],
        quickReplies: [],
        recommendedMovie: entities.matchedMovie?.title || '',
      };
    }

    const reqCount = entities.ticketQuantity || (entities.requireContiguousSeats ? 2 : 1);

    // 5.0: Kiểm tra đích danh các mã ghế khách hỏi (VD: "Còn ghế A05 và A06 không?", "Are seats A05 and A06 available?")
    if (Array.isArray(entities.selectedSeatCodes) && entities.selectedSeatCodes.length > 0) {
      const normalizeCode = (raw = '') => {
        const clean = String(raw || '').trim().toUpperCase();
        const m = clean.match(/^([A-Z])0*(\d+)$/);
        return m ? `${m[1]}${parseInt(m[2], 10)}` : clean;
      };
      needSeatDetails?.([candidatePairs[0].showtime]);
      const targetPairForSeats = needSeatDetails ? candidatePairs[0] :
        candidatePairs.find((p) => Array.isArray(p.showtime.rawSeats) && p.showtime.rawSeats.length > 0) || candidatePairs[0];
      const { movie, showtime } = targetPairForSeats;
      const total = Number(showtime.totalSeats) > 0 ? showtime.totalSeats : 88;
      const avail = Math.max(0, Number(showtime.availableSeats) || 0);
      const rawSeats = Array.isArray(showtime.rawSeats) ? showtime.rawSeats : [];

      if (rawSeats.length > 0) {
        const seatLookup = new Map(rawSeats.map((s) => [normalizeCode(s.seatNumber), s]));
        const availableReq = [];
        const bookedReq = [];
        const holdingReq = [];
        const missingReq = [];

        for (const reqCode of entities.selectedSeatCodes) {
          const norm = normalizeCode(reqCode);
          const doc = seatLookup.get(norm);
          if (!doc) {
            missingReq.push(norm);
          } else if (isSeatAvailableAt(doc, nowDate)) {
            availableReq.push(norm);
          } else if (String(doc.status || '').toUpperCase() === 'HOLDING') {
            holdingReq.push(norm);
          } else {
            bookedReq.push(norm);
          }
        }

        const unavailableReq = [...bookedReq, ...holdingReq];
        const statusPartsVi = [];
        const statusPartsEn = [];

        if (availableReq.length > 0) {
          statusPartsVi.push(`✅ Ghế **${availableReq.join(', ')}** hiện **CÒN TRỐNG**`);
          statusPartsEn.push(`✅ Seat(s) **${availableReq.join(', ')}** are **AVAILABLE**`);
        }
        if (bookedReq.length > 0) {
          statusPartsVi.push(`❌ Ghế **${bookedReq.join(', ')}** **không còn khả dụng** (đã được đặt)`);
          statusPartsEn.push(`❌ Seat(s) **${bookedReq.join(', ')}** are **no longer available** (already booked)`);
        }
        if (holdingReq.length > 0) {
          statusPartsVi.push(`⏳ Ghế **${holdingReq.join(', ')}** **không còn khả dụng** (đang được giữ chỗ)`);
          statusPartsEn.push(`⏳ Seat(s) **${holdingReq.join(', ')}** are **unavailable** (currently being held)`);
        }
        if (missingReq.length > 0) {
          statusPartsVi.push(`⚠️ Mã ghế **${missingReq.join(', ')}** không tồn tại trong phòng chiếu này`);
          statusPartsEn.push(`⚠️ Seat(s) **${missingReq.join(', ')}** do not exist in this room`);
        }

        let altSuggestionVi = '';
        let altSuggestionEn = '';
        let nextSuggestedSeats = availableReq.length === entities.selectedSeatCodes.length ? availableReq : [];
        if (unavailableReq.length > 0 && avail >= entities.selectedSeatCodes.length) {
          const altBlocks = findContiguousAvailableSeats(rawSeats, entities.selectedSeatCodes.length, nowDate);
          if (altBlocks.length > 0) {
            altSuggestionVi = `\n💡 **Gợi ý ghế trống thay thế:** **${altBlocks.slice(0, 2).map((b) => b.join(', ')).join('** | **')}**`;
            altSuggestionEn = `\n💡 **Suggested available alternatives:** **${altBlocks.slice(0, 2).map((b) => b.join(', ')).join('** | **')}**`;
            nextSuggestedSeats = altBlocks[0];
          }
        }

        const linkStr =
          showtime.bookingLink && avail > 0
            ? isEn
              ? `\n\n👉 [Select seats ➔](${showtime.bookingLink})`
              : `\n\n👉 [Chọn ghế trên sơ đồ ➔](${showtime.bookingLink})`
            : '';

        if (/giá|price/i.test(lower)) {
          for (const code of entities.selectedSeatCodes) {
            const seat = seatLookup.get(normalizeCode(code));
            const quote = seat && calculateTicketQuote(showtime, 1, seat.type);
            statusPartsVi.push(quote?.hasValidPrice ? 'Giá hiện tại của ' + code + ': ' + quote.unitPriceFormatted : 'Chưa xác minh được giá của ' + code);
            statusPartsEn.push(quote?.hasValidPrice ? code + ' costs ' + quote.unitPriceFormatted : 'Price unavailable for ' + code);
          }
        }
        const countLineVi = `\n• Tổng ghế còn trống hiện tại: **${avail}/${total}** ghế`;
        const countLineEn = `\n• Current available seats: **${avail}/${total}**`;

        return {
          reply: isEn
            ? `💺 **Seat Check — ${movie.title} (${showtime.time}, ${showtime.roomName}):**\n${statusPartsEn.join('\n')}${countLineEn}${altSuggestionEn}${linkStr}`
            : `💺 **Kiểm tra ghế thực tế — ${movie.title} (Suất ${showtime.time}, ${showtime.roomName}):**\n${statusPartsVi.join('\n')}${countLineVi}${altSuggestionVi}${linkStr}`,
          movieCard: avail > 0 ? buildSafeMovieCard(showtime, movie, nowDate) : null,
          movieCards: avail > 0 ? buildInteractiveMovieCards([{ movie, showtimes: [showtime] }], nowDate) : [],
          quickReplies: [],
          recommendedMovie: movie.title,
          suggestedSeats: nextSuggestedSeats,
        };
      }
    }

    // 5.1: Tìm ghế trống nằm cạnh nhau
    if (entities.requireContiguousSeats) {
      needSeatDetails?.(candidatePairs.map(({showtime})=>showtime).filter(slot=>slot.availableSeats>=reqCount));
      // Trường hợp khách hỏi đúng 1 suất chiếu cụ thể (VD: "Còn 4 ghế liền nhau cho suất 21:15 không?")
      if (candidatePairs.length === 1) {
        const { movie, showtime } = candidatePairs[0];
        const total = Number(showtime.totalSeats) > 0 ? showtime.totalSeats : 88;

        if (showtime.availableSeats <= 0) {
          return {
            reply: isEn
              ? `⚠️ **${movie.title}** at **${showtime.time}** (${showtime.roomName}) is **SOLD OUT (0/${total} seats available)**, so there are no ${reqCount} adjacent seats.`
              : `⚠️ Suất chiếu phim **${movie.title}** lúc **${showtime.time}** (${showtime.relativeDayLabel}) tại **${showtime.roomName}** hiện đã **HẾT GHẾ (còn 0 ghế trống)**, vì vậy không còn ${reqCount} ghế liền nhau.`,
            movieCard: null,
            movieCards: [],
            quickReplies: [],
            recommendedMovie: movie.title,
          };
        }

        if (showtime.availableSeats < reqCount) {
          return {
            reply: isEn
              ? `⚠️ **${movie.title}** at **${showtime.time}** (${showtime.roomName}) only has **${showtime.availableSeats}** seat(s) left in total — not enough for **${reqCount} adjacent seats**.`
              : `⚠️ Suất chiếu phim **${movie.title}** lúc **${showtime.time}** (${showtime.relativeDayLabel} - ${showtime.roomName}) hiện chỉ còn tổng cộng **${showtime.availableSeats} ghế trống**, không đủ **${reqCount} ghế liền nhau** như bạn yêu cầu.`,
            movieCard: null,
            movieCards: [],
            quickReplies: [],
            recommendedMovie: movie.title,
          };
        }

        if (Array.isArray(showtime.rawSeats) && showtime.rawSeats.length > 0) {
          const contiguousBlocks = findContiguousAvailableSeats(
            showtime.rawSeats,
            reqCount,
            nowDate,
            entities.seatType
          );

          if (contiguousBlocks.length === 0) {
            return {
              reply: isEn
                ? `⚠️ **${movie.title}** at **${showtime.time}** (${showtime.roomName}) still has **${showtime.availableSeats} scattered seats**, but I could not confirm **${reqCount} adjacent seats** in the requested selection.`
                : `⚠️ Suất chiếu phim **${movie.title}** lúc **${showtime.time}** (${showtime.relativeDayLabel} - ${showtime.roomName}) hiện còn **${showtime.availableSeats} ghế trống** rải rác, nhưng mình chưa xác nhận được cụm **${reqCount} ghế liền nhau** theo yêu cầu.\n\nBạn có thể cân nhắc chọn ghế tách rời hoặc chuyển sang suất chiếu khác nhé!`,
              movieCard: null,
              movieCards: [],
              quickReplies: [],
              recommendedMovie: movie.title,
            };
          }

          const sampleBlock = contiguousBlocks[0].join(', ');
          const secondBlock = contiguousBlocks[1]
            ? isEn
              ? ` or **${contiguousBlocks[1].join(', ')}**`
              : ` hoặc **${contiguousBlocks[1].join(', ')}**`
            : '';
          const linkPart = showtime.bookingLink
            ? isEn
              ? `\n\n👉 [Select seats for ${showtime.time} ➔](${showtime.bookingLink})`
              : `\n\n👉 [Chọn ghế ngay cho suất ${showtime.time} ➔](${showtime.bookingLink})`
            : '';

          const firstSuggestedBlock = contiguousBlocks[0] || [];
          const firstSeatDoc = showtime.rawSeats.find(
            (s) => String(s.seatNumber || '').toUpperCase() === String(firstSuggestedBlock[0] || '').toUpperCase()
          );
          return {
            reply: isEn
              ? `✅ **${movie.title}** at **${showtime.time}** (${showtime.date}) in **${showtime.roomName}** has **${showtime.availableSeats}/${total} available seats** with **${reqCount} adjacent seats**!\n\n💺 **Available adjacent seats:** **${sampleBlock}**${secondBlock}. Seats are not held.\n💵 **Price:** Standard ${showtime.priceFormatted} | VIP ${showtime.priceVipFormatted}${linkPart}`
              : `✅ Suất chiếu phim **${movie.title}** lúc **${showtime.time}** (${showtime.relativeDayLabel}) tại **${showtime.roomName}** hiện còn **${showtime.availableSeats} ghế trống** và **CÓ đủ ${reqCount} ghế liền nhau**!\n\n💺 **Gợi ý dãy ghế liền nhau đang trống:** **${sampleBlock}**${secondBlock}. Ghế chưa được giữ.\n💵 **Giá vé:** Thường ${showtime.priceFormatted} | VIP ${showtime.priceVipFormatted}${linkPart}`,
            movieCard: buildSafeMovieCard(showtime, movie, nowDate, entities.seatType),
            movieCards: buildInteractiveMovieCards([{ movie, showtimes: [showtime] }], nowDate, entities.seatType),
            quickReplies: [],
            recommendedMovie: movie.title,
            suggestedSeats: firstSuggestedBlock,
            suggestedSeatType: firstSeatDoc ? String(firstSeatDoc.type || 'STANDARD').toUpperCase() : 'STANDARD',
          };
        }

        return {
          reply: isEn
            ? `Seat layout details for **${movie.title}** (${showtime.time}) are not initialized yet.`
            : `Mình chưa xác nhận được sơ đồ ghế chi tiết của suất chiếu này.`,
          movieCard: null,
          movieCards: [],
          quickReplies: [],
          recommendedMovie: movie.title,
        };
      }

      // Trường hợp nhiều suất chiếu (VD: "Tối nay còn 2 ghế cạnh nhau không?"):
      // BẮT BUỘC kiểm tra TẤT CẢ các bộ phim và TẤT CẢ các phòng chiếu tương ứng!
      const matchedShowtimeResults = [];
      for (const { movie, showtime } of candidatePairs) {
        if (showtime.availableSeats < reqCount) continue;
        if (Array.isArray(showtime.rawSeats) && showtime.rawSeats.length > 0) {
          const blocks = findContiguousAvailableSeats(
            showtime.rawSeats,
            reqCount,
            nowDate,
            entities.seatType
          );
          if (blocks.length > 0) {
            matchedShowtimeResults.push({ movie, showtime, blocks });
          }
        }
      }

      if (matchedShowtimeResults.length === 0) {
        return {
          reply: isEn
            ? `I checked all **${candidatePairs.length}** matching showtimes across all movies and rooms, and none currently have **${reqCount} adjacent available seats** in the same row.`
            : `Mình đã kiểm tra toàn bộ **${candidatePairs.length} suất chiếu** tương ứng nhưng hiện **không còn suất nào có đủ ${reqCount} ghế trống nằm cạnh nhau** trên cùng một hàng. Bạn có muốn kiểm tra ngày chiếu khác không?`,
          movieCard: null,
          movieCards: [],
          quickReplies: [],
          recommendedMovie: '',
        };
      }

      const byMovie = new Map();
      for (const item of matchedShowtimeResults) {
        const mKey = String(item.movie._id || item.movie.title);
        if (!byMovie.has(mKey)) byMovie.set(mKey, { movie: item.movie, items: [] });
        byMovie.get(mKey).items.push(item);
      }

      const movieSections = [];
      for (const { movie, items } of byMovie.values()) {
        const slotLines = items.map(({ showtime, blocks }) => {
          const total = Number(showtime.totalSeats) > 0 ? showtime.totalSeats : 88;
          const pairPreview = blocks
            .slice(0, 3)
            .map((b) => `**${b.join('-')}**`)
            .join(', ');
          const linkStr = showtime.bookingLink
            ? isEn
              ? ` — [Select seats ➔](${showtime.bookingLink})`
              : ` — [Chọn ghế ➔](${showtime.bookingLink})`
            : '';
          return isEn
            ? `  • **${showtime.time}** (${showtime.date}) | **${showtime.roomName}** (${formatDisplayFormat(showtime.format)}) | **${showtime.availableSeats}/${total}** empty — Adjacent seats: ${pairPreview}${linkStr}`
            : `  • **${showtime.time}** (${showtime.date}) | **${showtime.roomName}** (${formatDisplayFormat(showtime.format)}) | Trống **${showtime.availableSeats}/${total}** ghế — Cặp ghế trống: ${pairPreview}${linkStr}`;
        });
        movieSections.push(`🎬 **${movie.title}**\n${slotLines.join('\n')}`);
      }

      const firstMatch = matchedShowtimeResults[0];
      const interactivePairs = matchedShowtimeResults.map(({ movie, showtime }) => ({ movie, showtime }));

      return {
        reply: isEn
          ? `💺 **Showtimes with at least ${reqCount} adjacent seats available (${matchedShowtimeResults.length} showtimes across ${byMovie.size} movie(s)):**\n\n${movieSections.join('\n\n')}\nSeats are not held.`
          : `💺 **Các suất chiếu còn ít nhất ${reqCount} ghế trống cạnh nhau (${matchedShowtimeResults.length} suất thuộc ${byMovie.size} phim):**\n\n${movieSections.join('\n\n')}\nGhế chưa được giữ.`,
        movieCard: buildSafeMovieCard(firstMatch.showtime, firstMatch.movie, nowDate, entities.seatType),
        movieCards: buildInteractiveCardsFromPairs(interactivePairs, nowDate, entities.seatType),
        quickReplies: [],
        recommendedMovie: firstMatch.movie.title,
      };
    }

    // 5.2: Kiểm tra số ghế trống của 1 suất chiếu cụ thể -> Hiển thị Tổng số ghế, Đã đặt và Còn trống
    if (candidatePairs.length === 1) {
      const { movie, showtime } = candidatePairs[0];
      const total = Number(showtime.totalSeats) > 0 ? showtime.totalSeats : 88;
      const avail = Math.max(0, Number(showtime.availableSeats) || 0);
      const holding = Math.max(0, Number(showtime.holdingSeats) || 0);
      const booked = Math.max(0, total - avail - holding);

      if (/(?:thay the|du phong|alternative|backup)/.test(question)) {
        const alternatives = movie.showtimes.filter(st => st.showtimeId !== showtime.showtimeId && st.bookingLink && st.availableSeats > 0 && st.dateKey === showtime.dateKey);
        const tier = entities.seatType;
        const quantity = entities.ticketQuantity || 1;
        const withinLimit = st => {
          const plan = entities.budgetPlan;
          if (!plan?.budget) return true;
          if (plan.comboQuantity) return false;
          const quote = calculateTicketQuote(st, quantity, tier || 'STANDARD');
          return quote.hasValidPrice && quote.totalPrice <= plan.budget * (plan.perPerson ? quantity : 1);
        };
        const candidates = alternatives.filter(st => withinLimit(st) && (tier ? st.availableByTier?.[tier] : st.availableSeats) >= quantity);
        if (entities.requireContiguousSeats) needSeatDetails?.(candidates);
        const eligible = candidates.filter(st =>
          (!entities.requireContiguousSeats || findContiguousAvailableSeats(st.rawSeats || [], entities.ticketQuantity || 2, nowDate, tier).length));
        return {reply: movie.title + ' · ' + showtime.time + (avail ? ' hiện còn ' + avail + ' ghế trống.' : ' hiện đã hết ghế.') +
          (eligible.length ? ' Suất dự phòng cùng ngày: ' + eligible.slice(0,3).map(st=>st.time).join(', ') + '. Ghế chưa được giữ.' :
            ' Mình chưa xác minh được suất dự phòng cùng ngày đáp ứng yêu cầu. Bạn muốn xem ngày khác không?')};
      }
      if (avail <= 0) {
        return {
          reply: isEn
            ? `💺 **${movie.title}** — **${showtime.time}** (${showtime.date}, **${showtime.roomName}**): **SOLD OUT (0 available seats)**.\n• Total seats: **${total}** | Booked: **${booked}**${holding > 0 ? ` | Holding: **${holding}**` : ''} | Available: **0**`
            : `💺 Suất chiếu phim **${movie.title}** lúc **${showtime.time}** (${showtime.relativeDayLabel}, **${showtime.roomName}**): **HẾT GHẾ (0 ghế trống)**.\n• Tổng số ghế: **${total}** | Đã đặt: **${booked}**${holding > 0 ? ` | Đang giữ chỗ: **${holding}**` : ''} | Còn trống: **0**`,
          movieCard: null,
          movieCards: [],
          quickReplies: [],
          recommendedMovie: movie.title,
        };
      }

      needSeatDetails?.([showtime]);
      const availableCodes = (showtime.rawSeats || []).filter(seat => isSeatAvailableAt(seat, nowDate))
        .slice(0, 12).map(seat => seat.seatNumber).join(', ');
      const seatList = availableCodes ? '\n• ' + (isEn ? 'Available seats: ' : 'Ghế đang trống: ') + availableCodes : '';
      const holdingPartVi = holding > 0 ? ` | Tạm thời chưa đặt được: **${holding}**` : '';
      const holdingPartEn = holding > 0 ? ` | Holding: **${holding}**` : '';
      const linkStr = showtime.bookingLink
        ? isEn
          ? `\n\n👉 [Select seats ➔](${showtime.bookingLink})`
          : `\n\n👉 [Chọn ghế ngay ➔](${showtime.bookingLink})`
        : '';

      return {
        reply: isEn
          ? `💺 **Seat Availability — ${movie.title}** (**${showtime.time}**, ${showtime.date}, **${showtime.roomName}**):\n• **Total seats:** **${total}**\n• **Booked:** **${booked}**${holdingPartEn}\n• **Available seats:** **${avail}/${total}** (Price from **${showtime.priceFormatted}**)${seatList}\nSeats are not reserved.${linkStr}`
          : `💺 **Tình trạng ghế — ${movie.title}** (Suất **${showtime.time}**, ${showtime.relativeDayLabel}, **${showtime.roomName}**):\n• **Tổng số ghế:** **${total}**\n• **Số ghế đã đặt:** **${booked}**${holdingPartVi}\n• **Số ghế còn trống:** **${avail}/${total}** ghế (Giá từ **${showtime.priceFormatted}**)${seatList}\nGhế chưa được giữ.${linkStr}`,
        ...(missedSeats(userMessage) ? {reply:'Suất ' + showtime.time + ' của ' + movie.title + (avail ? ' hiện còn ' + avail + ' ghế trống.' : ' hiện đã hết ghế.') + (avail && showtime.bookingLink ? ' Bạn có thể [xem lại sơ đồ ghế](' + showtime.bookingLink + '). Ghế chưa được giữ.' : '')} : {}),
        seatSnapshot: showtime.rawSeats?.length ? {id:showtime.showtimeId, codes:showtime.rawSeats.filter(s => isSeatAvailableAt(s,nowDate)).map(s => s.seatNumber)} : null,
        movieCard: buildSafeMovieCard(showtime, movie, nowDate),
        movieCards: buildInteractiveMovieCards([{ movie, showtimes: [showtime] }], nowDate),
        quickReplies: [],
        recommendedMovie: movie.title,
      };
    }

    // Nếu hỏi ghế trống của 1 bộ phim trong ngày (nhiều suất)
    if (entities.matchedMovie) {
      const movieSlots = candidatePairs.map((p) => p.showtime);
      const { daySlots, dayLabel, otherDates } = selectDayShowtimesAndOtherDates(movieSlots, entities, isEn);
      const groupedText = formatShowtimesGroupedByRoom(daySlots, isEn);
      const otherDatesNote =
        otherDates.length > 0
          ? isEn
            ? `\n\n📅 *Other dates available: ${otherDates.join(', ')}*`
            : `\n\n📅 *Các ngày chiếu khác của phim: ${otherDates.join(', ')}*`
          : '';
      const firstOpenSlot = daySlots.find((s) => s.availableSeats > 0) || null;

      return {
        reply: isEn
          ? `💺 **Real-time Seat Availability for ${entities.matchedMovie.title} — ${dayLabel}:**\n\n${groupedText}${otherDatesNote}`
          : `💺 **Số ghế trống thực tế phim ${entities.matchedMovie.title} — ${dayLabel}:**\n\n${groupedText}${otherDatesNote}`,
        movieCard: firstOpenSlot ? buildSafeMovieCard(firstOpenSlot, entities.matchedMovie, nowDate) : null,
        movieCards: buildInteractiveMovieCards([{ movie: entities.matchedMovie, showtimes: daySlots }], nowDate, null, { completeSchedule: groundedAdvice }),
        quickReplies: [],
        recommendedMovie: entities.matchedMovie.title,
      };
    }

    const seatLines = candidatePairs.map(({ movie, showtime }) => {
      const total = Number(showtime.totalSeats) > 0 ? showtime.totalSeats : 88;
      const avail = Math.max(0, Number(showtime.availableSeats) || 0);
      const holding = Math.max(0, Number(showtime.holdingSeats) || 0);
      const booked = Math.max(0, total - avail - holding);
      if (avail <= 0) {
        return isEn
          ? `• **${movie.title}** — **${showtime.time}** (${showtime.roomName}): **SOLD OUT (0/${total} available, ${booked} booked${holding > 0 ? `, ${holding} holding` : ''})**`
          : `• **${movie.title}** — Suất **${showtime.time}** (${showtime.relativeDayLabel}, ${showtime.roomName}): **HẾT GHẾ (0/${total} ghế trống, đã đặt ${booked}${holding > 0 ? `, đang giữ ${holding}` : ''})**`;
      }
      const linkStr = showtime.bookingLink
        ? isEn
          ? ` — [Select seats ➔](${showtime.bookingLink})`
          : ` — [Chọn ghế ➔](${showtime.bookingLink})`
        : '';
      return isEn
        ? `• **${movie.title}** — **${showtime.time}** (${showtime.roomName}): **${avail}/${total}** available (${booked} booked${holding > 0 ? `, ${holding} holding` : ''})${linkStr}`
        : `• **${movie.title}** — Suất **${showtime.time}** (${showtime.relativeDayLabel}, ${showtime.roomName}): Còn **${avail}/${total}** ghế trống (đã đặt ${booked}${holding > 0 ? `, đang giữ ${holding}` : ''})${linkStr}`;
    });

    const firstOpen = candidatePairs.find(({ showtime }) => showtime.availableSeats > 0);
    return {
      reply: isEn
        ? `💺 **Real-time Seat Availability:**\n\n${seatLines.join('\n')}`
        : `💺 **Tình trạng ghế trống thực tế từ hệ thống:**\n\n${seatLines.join('\n')}`,
      movieCard: firstOpen ? buildSafeMovieCard(firstOpen.showtime, firstOpen.movie, nowDate) : null,
      movieCards: buildInteractiveCardsFromPairs(candidatePairs, nowDate),
      quickReplies: [],
      recommendedMovie: firstOpen ? firstOpen.movie.title : candidatePairs[0].movie.title,
    };
  }

  // =========================================================================
  // 4. TICKET_PRICE (Báo giá vé đúng theo Database & tính tổng tiền N vé)
  // =========================================================================
  if (intent === INTENTS.TICKET_PRICE) {
    const qty = entities.ticketQuantity || 1;
    let targetMovie = entities.matchedMovie;
    let targetShowtime = null;

    if (targetMovie) {
      const filtered = filterShowtimesByEntities(targetMovie.showtimes || [], entities);
      if (entities.contextShowtimeId) {
        targetShowtime =
          filtered.find((s) => String(s.showtimeId) === String(entities.contextShowtimeId)) ||
          null;
      } else {
        targetShowtime = filtered[0] || null;
      }
    } else if (entities.contextShowtimeId) {
      for (const m of movies) {
        const found = filterShowtimesByEntities(m.showtimes || [], entities).find(
          (s) => String(s.showtimeId) === String(entities.contextShowtimeId)
        );
        if (found) {
          targetMovie = m;
          targetShowtime = found;
          break;
        }
      }
    }

    const clarify = reply => ({ reply, movieCards: [], movieCard: null, quickReplies: [], recommendedMovie: '' });
    const { comboQuantity = 0, seatLines = [] } = entities.budgetPlan || {};
    if ((targetMovie || comboQuantity || seatLines.length > 1 || entities.contextShowtimeId) && !targetShowtime) {
      return clarify(isEn ? 'Which available showtime should I quote?' : 'Bạn muốn tính giá cho suất chiếu nào đang mở bán?');
    }
    // Nếu khách hỏi RIÊNG giá vé của 1 định dạng phòng (VD: "Giá vé IMAX bao nhiêu?", "Giá vé Gold Class bao nhiêu?")
    // mà KHÔNG nêu tên phim cụ thể -> Trả lời đúng bảng giá của định dạng phòng đó, không gán ghép sang 1 phim ngẫu nhiên!
    if (!targetMovie && !targetShowtime && entities.format) {
      const formatSlots = movies.flatMap((m) =>
        filterShowtimesByEntities(m.showtimes || [], { ...entities, format: entities.format })
      );
      const fmtLabel = formatDisplayFormat(entities.format);
      if (formatSlots.length === 0) {
        return {
          reply: isEn
            ? `Currently there are no open **${fmtLabel}** showtimes at **${cinemaName}** to look up ticket prices.`
            : `Hiện tại hệ thống **${cinemaName}** chưa có suất chiếu định dạng **${fmtLabel}** đang mở bán để tra cứu giá vé.`,
          movieCard: null,
          movieCards: [],
          quickReplies: [],
          recommendedMovie: '',
        };
      }

      const stdRange = formatPriceRange(formatSlots.map((s) => s.priceStandard));
      const vipRange = formatPriceRange(formatSlots.map((s) => s.priceVip));
      if (!stdRange && !vipRange) {
        return {
          reply: isEn
            ? `I don't have accurate **${fmtLabel}** ticket price information in the system yet.`
            : `Hiện hệ thống chưa có thông tin giá vé chính xác cho phòng chiếu **${fmtLabel}**.`,
          movieCard: null,
          movieCards: [],
          quickReplies: [],
          recommendedMovie: '',
        };
      }
      const linesEn = [
        stdRange ? `• **Standard:** **${stdRange} / ticket**` : null,
        vipRange ? `• **VIP (Rows E–H):** **${vipRange} / ticket**` : null,
      ].filter(Boolean);
      const linesVi = [
        stdRange ? `• **Ghế Thường (Standard):** **${stdRange} / vé**` : null,
        vipRange ? `• **Ghế VIP (Hàng E–H):** **${vipRange} / vé**` : null,
      ].filter(Boolean);

      if (qty > 1) {
        const tier = entities.seatType || 'STANDARD';
        const groupRange = formatPriceRange(formatSlots.map(s => calculateTicketQuote(s, qty, tier).totalPrice));
        if (groupRange) {
          linesVi.push(`• Tạm tính ${qty} vé ${tier}: ${groupRange} (chưa gồm combo và ưu đãi).`);
          linesEn.push(`• Estimate for ${qty} ${tier} tickets: ${groupRange} before combos or discounts.`);
        }
      }

      const unsupportedNoteVi =
        entities.seatType === 'SWEETBOX'
          ? '*(Lưu ý: Hệ thống chỉ có 2 hạng ghế **Thường (Standard)** và **VIP**, không có ghế Sweetbox / ghế đôi.)*\n\n'
          : '';
      const unsupportedNoteEn =
        entities.seatType === 'SWEETBOX'
          ? '*(Note: Only **Standard** and **VIP** seats are available — Sweetbox/couple seats are not offered.)*\n\n'
          : '';

      return {
        reply: isEn
          ? `${unsupportedNoteEn}🎟️ **${fmtLabel} Ticket Prices at ${cinemaName}**${qty > 1 ? ` (for ${qty} tickets: ×${qty})` : ''}:\n${linesEn.join('\n')}`
          : `${unsupportedNoteVi}🎟️ **Giá vé phòng chiếu ${fmtLabel} thực tế tại ${cinemaName}**${qty > 1 ? ` (nếu đặt ${qty} vé sẽ nhân tương ứng theo hạng ghế)` : ''}:\n${linesVi.join('\n')}`,
        movieCard: null,
        movieCards: [],
        quickReplies: [],
        recommendedMovie: '',
      };
    }

    if (targetMovie && targetShowtime) {
      const quoteStandard = calculateTicketQuote(targetShowtime, qty, 'STANDARD');
      const quoteVip = calculateTicketQuote(targetShowtime, qty, 'VIP');

      const requestedTier = entities.seatType || 'STANDARD';
      const primaryQuote = calculateTicketQuote(targetShowtime, qty, requestedTier);
      if (/chenh nhau|chenh lech|them bao nhieu|how much extra|price difference/.test(removeVietnameseTones(lower)) && quoteStandard.hasValidPrice && quoteVip.hasValidPrice) {
        const extra = formatVND(quoteVip.totalPrice - quoteStandard.totalPrice);
        return clarify(isEn ? `VIP costs ${extra} extra for ${qty} ticket(s) at ${targetShowtime.time}.` : `Suất ${targetShowtime.time}: đổi ${qty} vé thường sang VIP tăng ${extra} theo giá hiện tại.`);
      }
      const linkPart =
        targetShowtime.bookingLink && targetShowtime.availableSeats > 0
          ? isEn
            ? `\n\n👉 [Book ${targetShowtime.time} showtime ➔](${targetShowtime.bookingLink})`
            : `\n\n👉 [Đặt vé suất ${targetShowtime.time} ngay ➔](${targetShowtime.bookingLink})`
          : targetShowtime.availableSeats <= 0
            ? isEn
              ? '\n\n⚠️ *Note: This showtime is currently sold out (0 seats left).*'
              : '\n\n⚠️ *Lưu ý: Suất chiếu này hiện đã hết ghế (0 ghế trống).*'
            : '';

      if ((!quoteStandard.hasValidPrice || !quoteVip.hasValidPrice) && !primaryQuote.isUnsupportedTier) {
        return {
          reply: isEn
            ? `I don't have accurate ticket price information for **${targetMovie.title}** at **${targetShowtime.time}** yet.`
            : `Hiện hệ thống chưa có thông tin giá vé chính xác cho suất **${targetShowtime.time}** của phim **${targetMovie.title}**.`,
          movieCard: null,
          movieCards: [],
          quickReplies: [],
          recommendedMovie: targetMovie.title,
        };
      }

      // Khách hỏi hạng ghế không tồn tại (VD: Sweetbox / ghế đôi) -> báo rõ chỉ có Thường & VIP, không hiển thị giá 0đ
      if (primaryQuote.isUnsupportedTier) {
        const tierLinesVi = [
          quoteStandard.hasValidPrice ? `• Ghế Thường (Standard): ${qty} × ${quoteStandard.unitPriceFormatted} = **${quoteStandard.totalPriceFormatted}**` : null,
          quoteVip.hasValidPrice ? `• Ghế VIP (Hàng E–H): ${qty} × ${quoteVip.unitPriceFormatted} = **${quoteVip.totalPriceFormatted}**` : null,
        ].filter(Boolean);
        const tierLinesEn = [
          quoteStandard.hasValidPrice ? `• Standard: ${qty} × ${quoteStandard.unitPriceFormatted} = **${quoteStandard.totalPriceFormatted}**` : null,
          quoteVip.hasValidPrice ? `• VIP (Rows E–H): ${qty} × ${quoteVip.unitPriceFormatted} = **${quoteVip.totalPriceFormatted}**` : null,
        ].filter(Boolean);
        return {
          reply: isEn
            ? `This showtime only has **Standard** and **VIP** seats (no ${primaryQuote.seatType} seats). Prices for **${targetMovie.title}** (**${targetShowtime.time}**):\n${tierLinesEn.join('\n')}${linkPart}`
            : `Suất chiếu này chỉ có 2 hạng ghế **Thường** và **VIP** (không có ghế ${primaryQuote.seatType}). Giá vé phim **${targetMovie.title}** suất **${targetShowtime.time}**:\n${tierLinesVi.join('\n')}${linkPart}`,
          movieCard: buildSafeMovieCard(targetShowtime, targetMovie, nowDate),
          movieCards: [],
          quickReplies: [],
          recommendedMovie: targetMovie.title,
        };
      }

      if (/hôm qua.*hôm nay/i.test(lower) && !entities.seatType && !comboQuantity) {
        return clarify('Giá hiện tại của suất ' + targetShowtime.time + ' là ' + quoteStandard.unitPriceFormatted + ' cho ghế thường và ' + quoteVip.unitPriceFormatted + ' cho VIP.');
      }
      if (comboQuantity || seatLines.length > 1) {
        const lines = seatLines.length ? seatLines : [{ quantity: qty, tier: requestedTier }];
        const tickets = lines.map(line => calculateTicketQuote(targetShowtime, line.quantity, line.tier));
        if (tickets.some(q => !q.hasValidPrice)) return clarify(isEn ? 'Ticket price unavailable.' : 'Chưa xác minh được giá vé cho hạng ghế này.');
        let total = tickets.reduce((sum, q) => sum + q.totalPrice, 0);
        const parts = tickets.map(q => q.quantity + ' × ' + q.seatType + ' (' + q.unitPriceFormatted + ')');
        let bundleSelection;
        if (comboQuantity) {
          const options = concessions.filter(c => c.isActive !== false && (c.stock == null || c.stock >= comboQuantity) && Number.isSafeInteger(c.price) && c.price >= 0);
          if (!options.length || (entities.expectedComboId && !options.some(c=>c._id === entities.expectedComboId))) {
            return clarify(isEn ? 'The requested combo is unavailable. Would you like a ticket-only quote?' : 'Combo bạn hỏi hiện chưa có đủ hàng để báo tổng. Bạn muốn mình tính riêng tiền vé không?');
          }
          const exact = options.filter(c => removeVietnameseTones(lower).includes(removeVietnameseTones(c.name)));
          const generic = /(?:combo|bap nuoc)(?: bap nuoc)?\s*(?:tong|bao nhieu|gia|$)/.test(question);
          const named = entities.expectedComboId ? options.filter(c=>c._id === entities.expectedComboId)
            : exact.length || !generic ? exact : options.filter(c => !c.category || c.category === 'COMBO');
          if (named.length !== 1 || /caramel/i.test(lower)) return clarify((isEn ? 'Please confirm an available combo and its checkout price. ' : 'Bạn muốn chọn combo nào để mình tính tổng tiền? Các lựa chọn hiện có gồm ') + options.map(c => c.name).join(', '));
          bundleSelection = {showtimeId:targetShowtime.showtimeId,comboId:named[0]._id,quantity:comboQuantity,lines};
          total += named[0].price * comboQuantity;
          parts.push(comboQuantity + ' × ' + named[0].name + ' (' + formatVND(named[0].price) + ')');
        }
        if (!Number.isSafeInteger(total)) return clarify(isEn ? 'Total unavailable.' : 'Chưa xác minh được tổng tiền.');
        const tierStock = [...new Set(lines.map(line=>line.tier))].map(tier=>{
          const count = targetShowtime.seatsInitialized && targetShowtime.availableByTier?.[tier];
          return Number.isInteger(count) ? (isEn ? 'Available: ' : 'Hiện còn ') + count + (isEn ? ' seats ' : ' ghế ') + tier + '. ' : '';
        }).join('');
        const reply = tierStock + parts.join(' + ') + ' = **' + formatVND(total) + '** · ' + targetMovie.title + ' ' + targetShowtime.time +
          (isEn ? '. Estimate before vouchers; checkout confirms the price and seats.' : '. Đây là giá tạm tính trước ưu đãi. Bạn kiểm tra lại giá và ghế ở bước thanh toán nhé.');
        if (bundleSelection) bundleSelection.lastQuotedTotal = total;
        return {...clarify(reply),bundleSelection};
      }
      if (entities.seatType) {
        if (entities.requireContiguousSeats) needSeatDetails?.([targetShowtime]);
        const count = targetShowtime.seatsInitialized ? targetShowtime.availableByTier?.[requestedTier] : null;
        const seats = targetShowtime.rawSeats || [];
        const adjacent = entities.requireContiguousSeats;
        const enough = Number.isInteger(count) && count >= qty &&
          (!adjacent || findContiguousAvailableSeats(seats, qty, nowDate, requestedTier).length > 0);
        const stock = count == null ? (isEn ? 'Tier availability unconfirmed.' : 'Chưa xác minh được số ghế trống đúng hạng.') :
          (isEn ? 'Available in this tier: ' : 'Ghế trống đúng hạng: ') + count + '.';
        const shortage = Number.isInteger(count) && count < qty ? (isEn ? ' This tier cannot accommodate your group.' : ' Chưa đủ ghế hạng này cho cả nhóm.') : '';
        const detail = adjacent && !enough ? (isEn ? ' No adjacent block confirmed.' : ' Chưa xác nhận được cụm ghế liền nhau.') : '';
        const reply = targetMovie.title + ' · ' + targetShowtime.time + ' · ' + primaryQuote.seatTypeLabel + ': ' +
          qty + (isEn ? ' ticket(s) × ' : ' vé × ') + primaryQuote.unitPriceFormatted + ' = **' + primaryQuote.totalPriceFormatted + '**. ' + stock + shortage + detail + (enough && !entities.brief ? linkPart : '');
        return {...clarify(reply), ticketQuote:{showtimeId:targetShowtime.showtimeId,tier:requestedTier,unitPrice:primaryQuote.unitPrice}};
      }
      if (qty > 1) {
        return {
          reply: isEn
            ? `🎟️ **Quote for ${qty} ticket(s) — ${targetMovie.title}** (**${targetShowtime.time}**, ${targetShowtime.date}, **${targetShowtime.roomName} - ${targetShowtime.format}**):\n\n• **Standard:** ${qty} × ${quoteStandard.unitPriceFormatted} = **${quoteStandard.totalPriceFormatted}**\n• **VIP (Rows E–H):** ${qty} × ${quoteVip.unitPriceFormatted} = **${quoteVip.totalPriceFormatted}**${linkPart}`
            : `🎟️ **Báo giá ${qty} vé cho phim ${targetMovie.title}** — Suất **${targetShowtime.time}** (${targetShowtime.relativeDayLabel}, **${targetShowtime.roomName} - ${targetShowtime.format}**):\n\n• **${primaryQuote.seatTypeLabel}:** ${qty} vé × ${primaryQuote.unitPriceFormatted} = **${primaryQuote.totalPriceFormatted}**\n\n📋 *Chi tiết theo từng hạng ghế cho ${qty} vé:*\n• Ghế Thường (Standard): ${qty} × ${quoteStandard.unitPriceFormatted} = **${quoteStandard.totalPriceFormatted}**\n• Ghế VIP (Hàng E–H): ${qty} × ${quoteVip.unitPriceFormatted} = **${quoteVip.totalPriceFormatted}**${linkPart}`,
          movieCard: buildSafeMovieCard(targetShowtime, targetMovie, nowDate),
          movieCards: [],
          quickReplies: [],
          recommendedMovie: targetMovie.title,
        };
      }

      return {
        reply: isEn
          ? `🎟️ **Ticket Prices — ${targetMovie.title}** (**${targetShowtime.time}**, ${targetShowtime.date}, **${targetShowtime.roomName} - ${targetShowtime.format}**):\n\n• **Standard:** **${targetShowtime.priceFormatted} / ticket**\n• **VIP (Rows E–H):** **${targetShowtime.priceVipFormatted} / ticket**\n• **Available seats:** ${targetShowtime.availableSeats > 0 ? `**${targetShowtime.availableSeats}** left` : '**SOLD OUT (0)**'}${linkPart}`
          : `🎟️ **Bảng giá vé thực tế phim ${targetMovie.title}** — Suất **${targetShowtime.time}** (${targetShowtime.relativeDayLabel}, **${targetShowtime.roomName} - ${targetShowtime.format}**):\n\n• **Ghế Thường (Standard):** **${targetShowtime.priceFormatted} / vé**\n• **Ghế VIP (Hàng E–H):** **${targetShowtime.priceVipFormatted} / vé**\n• **Số ghế trống hiện tại:** ${targetShowtime.availableSeats > 0 ? `Còn **${targetShowtime.availableSeats}** ghế` : '**HẾT GHẾ (0 ghế)**'}${linkPart}`,
        movieCard: buildSafeMovieCard(targetShowtime, targetMovie, nowDate),
        movieCards: [],
        quickReplies: [],
        recommendedMovie: targetMovie.title,
      };
    }

    const allShowtimes = movies.flatMap((m) =>
      filterShowtimesByEntities(m.showtimes || [], entities).map((st) => ({ movie: m, showtime: st }))
    );

    if (allShowtimes.length > 0) {
      // Câu hỏi CHUNG về giá vé toàn rạp -> Tổng hợp gọn gàng theo từng loại phòng chiếu thay vì liệt kê 5 suất lẻ của 1 phim
      const byFormat = new Map();
      for (const { showtime } of allShowtimes) {
        const fmtKey = formatDisplayFormat(showtime.format);
        if (!byFormat.has(fmtKey)) byFormat.set(fmtKey, []);
        byFormat.get(fmtKey).push(showtime);
      }

      // Chỉ hiển thị các hạng ghế thực sự được cấu hình (STANDARD / VIP) và có giá > 0
      const formatLines = [...byFormat.entries()]
        .map(([fmtName, slots]) => {
          const stdR = formatPriceRange(slots.map((s) => s.priceStandard));
          const vipR = formatPriceRange(slots.map((s) => s.priceVip));
          if (!stdR && !vipR) return null;
          const partsEn = [stdR ? `Standard **${stdR}**` : null, vipR ? `VIP **${vipR}**` : null].filter(Boolean);
          const partsVi = [stdR ? `Ghế thường **${stdR}**` : null, vipR ? `Ghế VIP **${vipR}**` : null].filter(Boolean);
          return isEn ? `• **${fmtName}:** ${partsEn.join(' | ')}` : `• **Phòng ${fmtName}:** ${partsVi.join(' | ')}`;
        })
        .filter(Boolean);

      if (formatLines.length === 0) {
        return {
          reply: isEn
            ? `I don't have accurate ticket price information in the system yet.`
            : `Hiện hệ thống chưa có thông tin giá vé chính xác để báo giá cho bạn.`,
          movieCard: null,
          movieCards: [],
          quickReplies: [],
          recommendedMovie: '',
        };
      }

      const askWhich = isEn
        ? '\n\nWhich movie and showtime would you like me to calculate the exact price for?'
        : '\n\nBạn muốn mình báo giá chi tiết cho **bộ phim** và **khung giờ** nào ạ?';

      if (qty > 1) {
        const tier = entities.seatType || 'STANDARD';
        const quotes = allShowtimes.map(({ showtime }) => calculateTicketQuote(showtime, qty, tier));
        const groupRange = formatPriceRange(quotes.filter(q=>q.hasValidPrice).map(q=>q.totalPrice));
        if (groupRange && entities.seatEdit) {
          const label = tier === 'STANDARD' ? 'thường' : tier;
          return clarify('Tạm tính ' + qty + ' vé ' + label + (entities.requireContiguousSeats ? ' ngồi cạnh nhau' : '') + ': ' + groupRange + ', chưa gồm combo và ưu đãi. Bạn muốn xem suất nào để mình kiểm tra ghế?');
        }
        if (groupRange) formatLines.push(isEn ? `Estimated total for ${qty} ${tier} tickets: ${groupRange}` : `Tạm tính ${qty} vé ${tier}: ${groupRange}, chưa gồm combo và ưu đãi.`);
      }

      const unsupportedNoteVi =
        entities.seatType === 'SWEETBOX'
          ? '*(Lưu ý: Hệ thống chỉ có 2 hạng ghế **Thường (Standard)** và **VIP**, không có ghế Sweetbox / ghế đôi.)*\n\n'
          : '';
      const unsupportedNoteEn =
        entities.seatType === 'SWEETBOX'
          ? '*(Note: Only **Standard** and **VIP** seats are available — Sweetbox/couple seats are not offered.)*\n\n'
          : '';

      return {
        reply: isEn
          ? `${unsupportedNoteEn}🎟️ **Current Ticket Prices by Room Format at ${cinemaName}:**\n\n${formatLines.join('\n')}${askWhich}`
          : `${unsupportedNoteVi}🎟️ **Bảng giá vé thực tế theo loại phòng chiếu tại ${cinemaName}:**\n\n${formatLines.join('\n')}${askWhich}`,
        movieCard: null,
        movieCards: [],
        quickReplies: [],
        recommendedMovie: '',
      };
    }

    return {
      reply: isEn
        ? 'There are currently no open showtimes in the system to look up ticket prices.'
        : 'Hiện tại hệ thống chưa có suất chiếu nào đang mở bán để tra cứu giá vé.',
      movieCard: null,
      movieCards: [],
      quickReplies: [],
      recommendedMovie: '',
    };
  }

  // =========================================================================
  // 5. MOVIE_RECOMMENDATION (Mục 2.1: Tư vấn 3-5 phim có tóm tắt, thời lượng & lý do)
  // =========================================================================
  if (intent === INTENTS.MOVIE_RECOMMENDATION) {
    let candidates = movies.filter((m) => m.status === 'NOW_SHOWING' &&
      !entities.excludedMovieIds?.includes(String(m._id)) &&
      !entities.excludedGenres?.some(g => matchesGenre(m, g)) &&
      !violatesMoviePreference(m, entities.moviePreferences));
    if (entities.fallbackMood && !entities.requestedGenres?.length) candidates = candidates.filter(fitsFallbackMood);
    if (entities.contentDiscovery && entities.moviePreferences?.length) {
      candidates = candidates.filter(movie => moviePreferenceScore(movie, entities.moviePreferences) > 0);
    }

    // Lọc nghiêm ngặt theo độ tuổi nếu có (VD: trẻ 6 tuổi -> CHỈ được xem phim P)
    if (Array.isArray(entities.allowedAgeRatings) && entities.allowedAgeRatings.length > 0) {
      candidates = candidates.filter((m) =>
        entities.allowedAgeRatings.includes(String(m.ageRating || 'P').toUpperCase())
      );
    }

    // Lọc theo đối tượng đi xem (gia đình / người yêu / bạn bè) nếu chưa chỉ định thể loại cụ thể
    const semanticRank = entities.recommendedMovieIds || [];
    if (!semanticRank.length && entities.audienceGroup && (!entities.genres || entities.genres.length === 0)) {
      const preferredGenreTokens =
        entities.audienceGroup === 'FAMILY'
          ? ['gia dinh', 'hoat hinh', 'hai', 'phieu luu']
          : entities.audienceGroup === 'COUPLE'
            ? ['tinh cam', 'tam ly', 'lang man', 'hai']
            : ['hanh dong', 'vien tuong', 'hai', 'kinh di'];

      const audienceMatched = candidates.filter((m) => {
        const gNoTone = removeVietnameseTones(m.genre || '');
        if (entities.audienceGroup === 'FAMILY' && String(m.ageRating).toUpperCase() === 'T18') {
          return false;
        }
        return preferredGenreTokens.some((tok) => gNoTone.includes(tok));
      });
      if (audienceMatched.length > 0) {
        candidates = audienceMatched;
      }
    }

    // Lọc theo thể loại nếu người dùng yêu cầu
    const genreFilter = entities.requestedGenres?.length ? entities.requestedGenres : entities.genres;
    if (genreFilter?.length) {
      const genreFiltered = candidates.filter(m => genreFilter.some(genre => matchesGenre(m, genre)));
      if (genreFiltered.length > 0) {
        candidates = genreFiltered;
      } else {
        if (groundedAdvice) return {
          reply: isEn
            ? 'I couldn’t find any currently showing films in the requested genre. Would you like to try another genre?'
            : 'Hiện mình chưa tìm thấy phim đang chiếu thuộc thể loại bạn yêu cầu. Bạn muốn xem thể loại khác không?',
          movieCard: null, movieCards: [], quickReplies: [], recommendedMovie: '',
        };
        const fallbackShowing = candidates
          .slice(0, 3)
          .map((m) => `**${m.title}** (${m.genre} — ${m.duration} ${isEn ? 'mins' : 'phút'})`)
          .join(', ');
        return {
          reply: isEn
            ? `Currently there are no **${entities.genres.join(', ')}** movies showing at **${cinemaName}**.${fallbackShowing ? ` Closest options now showing: ${fallbackShowing}.` : ''}`
            : `Hiện tại rạp chưa có bộ phim nào thuộc thể loại **${entities.genres.join(', ')}**${entities.viewerAge ? ` phù hợp cho khán giả **${entities.viewerAge} tuổi**` : ''} đang chiếu.${fallbackShowing ? `\n\nNếu bạn muốn đổi thể loại, rạp đang chiếu: ${fallbackShowing}.` : ''}`,
          movieCard: null,
          movieCards: [],
          quickReplies: [],
          recommendedMovie: '',
        };
      }
    }

    // Lọc theo thời lượng nếu khách yêu cầu ("dưới 120 phút", "dưới 2 tiếng", "ngắn nhất")
    if (entities.maxDuration !== null && Number.isFinite(entities.maxDuration)) {
      candidates = candidates.filter((m) => Number(m.duration) > 0 && Number(m.duration) <= entities.maxDuration);
    }
    if (entities.minDuration !== null && Number.isFinite(entities.minDuration)) {
      candidates = candidates.filter((m) => Number(m.duration) >= entities.minDuration);
    }
    if (entities.durationSort === 'SHORTEST') {
      candidates = [...candidates].sort((a, b) => (Number(a.duration) || 999) - (Number(b.duration) || 999));
    } else if (entities.durationSort === 'LONGEST') {
      candidates = [...candidates].sort((a, b) => (Number(b.duration) || 0) - (Number(a.duration) || 0));
    } else if (!semanticRank.length && entities.moviePreferences?.length) {
      candidates = [...candidates].sort((a, b) =>
        moviePreferenceScore(b, entities.moviePreferences) - moviePreferenceScore(a, entities.moviePreferences));
    }

    if (candidates.length === 0) {
      if (entities.viewerAge !== null) {
        return {
          reply: isEn
            ? `Viewers aged **${entities.viewerAge}** may only watch movies rated **${entities.allowedAgeRatings.join(', ')}**. Currently there are no **${entities.allowedAgeRatings.join(', ')}** movies showing at **${cinemaName}**.`
            : `Theo quy định phân loại độ tuổi, khán giả **${entities.viewerAge} tuổi** chỉ được xem phim phân loại **${entities.allowedAgeRatings.join(', ')}**. Hiện tại **${cinemaName}** chưa có phim **${entities.allowedAgeRatings.join(', ')}** nào đang chiếu.`,
          movieCard: null,
          movieCards: [],
          quickReplies: [],
          recommendedMovie: '',
        };
      }

      return {
        reply: isEn
          ? 'There are currently no movies matching your criteria in the system.'
          : 'Hiện tại hệ thống chưa có bộ phim nào khớp với tiêu chí bạn tìm kiếm.',
        movieCard: null,
        movieCards: [],
        quickReplies: [],
        recommendedMovie: '',
      };
    }

    // Xếp hạng lại theo Taste Profile (CHỈ sắp xếp lại sau mọi bộ lọc cứng, không loại phim)
    let tasteOrderChanged = false;
    if (!entities.durationSort && tasteProfile?.isReady) {
      const tasteRankResult = rankCandidatesByTaste(candidates, tasteProfile);
      candidates = tasteRankResult.ranked;
      tasteOrderChanged = tasteRankResult.orderChanged;
    }

    const hasScheduleFilter = Boolean(
      entities.dateFilter || entities.timeFilter || entities.format || entities.cinemaLocation
    );
    const groupedCandidates = candidates.map((m) => ({
      movie: m,
      slots: hasScheduleFilter
        ? filterShowtimesByEntities(m.showtimes || [], entities)
        : m.showtimes || [],
    }));

    const matchedWithSlots = hasScheduleFilter
      ? groupedCandidates.filter((g) => g.slots.length > 0)
      : groupedCandidates;

    if (hasScheduleFilter && matchedWithSlots.length === 0) {
      const altGroups = candidates.filter((m) => (m.showtimes || []).length > 0).slice(0, 3);
      const altLines = altGroups.map((m) => {
        const nextSt = m.showtimes[0];
        return isEn
          ? `• **${m.title}** (${m.genre} | ${m.duration} mins) — Next showtime: **${nextSt.time}** (${nextSt.date}, ${nextSt.format})`
          : `• **${m.title}** (${m.genre} | ${m.duration} phút) — Suất gần nhất: **${nextSt.time}** (${nextSt.relativeDayLabel}, ${nextSt.format})`;
      });

      return {
        reply: isEn
          ? `No showtimes matched that exact time/date filter at **${cinemaName}**.${altLines.length > 0 ? `\n\nClosest available showtimes for matching movies:\n${altLines.join('\n')}` : ''}`
          : `Hiện chưa có suất chiếu nào khớp khung giờ/ngày bạn hỏi tại **${cinemaName}**.${altLines.length > 0 ? `\n\nCác phim phù hợp vẫn còn suất ở khung giờ khác:\n${altLines.join('\n')}` : ''}`,
        movieCard: null,
        movieCards: buildInteractiveMovieCards(
          altGroups.map((m) => ({ movie: m, showtimes: m.showtimes.slice(0, 2) })),
          nowDate
        ),
        quickReplies: [],
        recommendedMovie: altGroups[0]?.title || '',
      };
    }

    // Keep advice short. Catalogue and schedule listings use their own limits.
    const semanticGroups = [...new Set(semanticRank)].flatMap(id => matchedWithSlots.filter(group => String(group.movie._id) === id));
    const rankedGroups = !entities.durationSort && semanticGroups.length ? semanticGroups : matchedWithSlots;
    const displayGroups = [...new Map(rankedGroups.map(group => [group.movie._id || group.movie.title, group])).values()].slice(0, 3);
    const usesSemanticOrder = semanticGroups.length > 0 && !entities.durationSort;
    const compactList = Boolean(entities.moviePreferences) || usesSemanticOrder || entities.brief ||
      (entities.isGeneralScopeQuery && !entities.genres?.length && !entities.audienceGroup);
    const movieLines = displayGroups.map(({ movie: m, slots }, idx) => {
      const openSlots = slots.filter((s) => s.availableSeats > 0);
      if (usesSemanticOrder) {
        const next = openSlots[0];
        return (idx + 1) + '. **' + m.title + '** — ' + trimDescription(m.description, 155, isEn) +
          (next ? ' · ' + next.time + ' (' + getRoomDisplayGroup(next, isEn) + ')' : '');
      }
      if (compactList) {
        const next = openSlots[0];
        const reason = entities.moviePreferences?.length && m.description?.trim()
          ? ' — ' + trimDescription(m.description, 125, isEn) : '';
        return (idx + 1) + '. **' + m.title + '**' +
          reason + (next ? ' · ' + next.time + ' (' + getRoomDisplayGroup(next, isEn) + ')' : '');
      }
      const synopsis = trimDescription(m.description, 170, isEn);
      if (/^(?:chào|xin chào|hi\b|hello\b)/i.test(lower) || entities.audienceGroup === 'COUPLE') {
        return m.title + ' · ' + m.genre + ' · ' + m.duration + (isEn ? ' min' : ' phút') + (openSlots[0] ? ' · ' + openSlots[0].time : '');
      }
      const reason = buildAdvisoryReason(m, entities, isEn);
      const slotPreview =
        openSlots.length > 0
          ? openSlots
              .slice(0, 3)
              .map((s) =>
                isEn
                  ? `**${s.time}** (${s.date}, ${s.format}, ${s.priceFormatted})`
                  : `**${s.time}** (${s.relativeDayLabel}, ${s.format}, ${s.priceFormatted}, còn ${s.availableSeats} ghế)`
              )
              .join(' | ')
          : isEn
            ? 'No open showtimes yet'
            : 'Hiện chưa có suất mở bán';
      const firstLink = openSlots[0]?.bookingLink
        ? isEn
          ? ` — [Book now ➔](${openSlots[0].bookingLink})`
          : ` — [Đặt vé ngay ➔](${openSlots[0].bookingLink})`
        : '';

      if (isEn) {
        return `${idx + 1}. 🎬 **${m.title}** (**${m.ageRating}** | ${m.genre} | **${m.duration} mins**)\n   📖 *Synopsis:* ${synopsis}\n   💡 *Why watch:* ${reason}\n   🕒 *Showtimes:* ${slotPreview}${firstLink}`;
      }
      return `${idx + 1}. 🎬 **${m.title}** (**${m.ageRating}** | ${m.genre} | **${m.duration} phút**)\n   📖 *Nội dung:* ${synopsis}\n   💡 *Gợi ý:* ${reason}\n   🕒 *Suất chiếu:* ${slotPreview}${firstLink}`;
    });

    const firstGroupWithOpenSlot = displayGroups.find((g) =>
      g.slots.some((s) => s.availableSeats > 0)
    );
    const firstOpenSlot = firstGroupWithOpenSlot
      ? firstGroupWithOpenSlot.slots.find((s) => s.availableSeats > 0)
      : null;

    const movieCards = buildInteractiveMovieCards(
      displayGroups.map(({ movie, slots }) => ({ movie, showtimes: slots })),
      nowDate
    );

    const tasteNote =
      tasteOrderChanged && tasteProfile?.summaryLabel
        ? isEn
          ? ` *(Based on your booking history: ${tasteProfile.summaryLabel})*`
          : ` *(Dựa trên lịch sử đặt vé của bạn: ${tasteProfile.summaryLabel})*`
        : '';

    const headerTitle = compactList
      ? (isEn ? 'Here are a few movies you can watch' : 'Mình gợi ý mấy phim đang chiếu này') +
        (usesSemanticOrder ? '' : tasteNote) + ':\n\n'
      : isEn
      ? `🌟 **Recommended Movies Currently Showing at ${cinemaName}**${tasteNote}:\n\n`
      : `🌟 **Tư vấn các bộ phim đang chiếu phù hợp tại ${cinemaName}**${tasteNote}:\n\n`;

    const contentCaveat = entities.moviePreferences?.some(({ key, direction }) => key === 'violence' && direction === 'avoid')
      ? isEn ? '\n\nThese suggestions are based on the synopsis. I can’t verify how much fighting each film contains.' :
        '\n\nMình dựa vào nội dung tóm tắt. Rạp chưa có dữ liệu để xác nhận mức độ cảnh đánh nhau của từng phim.'
      : '';
    return {
      reply: (/^(?:chào|xin chào|hi\b|hello\b)/i.test(lower) ? '' : headerTitle) + movieLines.join('\n\n') + contentCaveat,
      movieCard: firstOpenSlot
        ? buildSafeMovieCard(firstOpenSlot, firstGroupWithOpenSlot.movie, nowDate)
        : null,
      movieCards,
      listedMovieIds: displayGroups.map((g) => String(g.movie._id)).filter(Boolean),
      quickReplies: [],
      recommendedMovie: firstGroupWithOpenSlot
        ? firstGroupWithOpenSlot.movie.title
        : displayGroups[0].movie.title,
    };
  }

  // =========================================================================
  // 6. MOVIE_DETAIL (Trả lời RIÊNG đúng trọng tâm cho 1 bộ phim cụ thể: Tư vấn riêng 1 phim, Thời lượng, Độ tuổi, Đạo diễn, Cốt truyện)
  // =========================================================================
  if (intent === INTENTS.MOVIE_DETAIL && entities.matchedMovie) {
    const m = entities.matchedMovie;
    const isComingSoon = m.status === 'COMING_SOON';
    const statusLabel = isComingSoon
      ? isEn
        ? 'Coming Soon'
        : 'Sắp chiếu'
      : isEn
        ? 'Now Showing'
        : 'Đang chiếu';

    const openSlots = (m.showtimes || []).filter((s) => s.availableSeats > 0);
    const singleMovieCards =
      openSlots.length > 0
        ? buildInteractiveMovieCards([{ movie: m, showtimes: openSlots }], nowDate)
        : [];
    const primaryCard = openSlots[0] ? buildSafeMovieCard(openSlots[0], m, nowDate) : null;

    const castNames = Array.isArray(m.cast)
      ? m.cast
          .slice(0, 5)
          .map((c) => (typeof c === 'string' ? c : c?.name || ''))
          .filter(Boolean)
          .join(', ')
      : '';

    const aspect = entities.movieDetailAspect;

    // 6a. Hỏi riêng THỜI LƯỢNG phim ("Phim Dune dài bao nhiêu phút?")
    if (aspect === 'GENRE') {
      const genre = m.genre?.trim();
      return { reply: genre ? `**${m.title}** · ${isEn ? 'Genre' : 'Thể loại'}: ${genre}.`
        : isEn ? 'The catalogue does not specify a genre for this film.' : 'Danh mục chưa có thể loại của phim này.',
        movieCard: null, movieCards: [], quickReplies: [] };
    }

    if (aspect === 'DURATION') {
      const hrs = Math.floor((Number(m.duration) || 0) / 60);
      const mins = (Number(m.duration) || 0) % 60;
      const hmVi = hrs > 0 ? ` (khoảng ${hrs} giờ ${mins > 0 ? `${mins} phút` : ''})`.replace(/\s+\)/, ')') : '';
      const hmEn = hrs > 0 ? ` (~${hrs}h ${mins > 0 ? `${mins}m` : ''})`.replace(/\s+\)/, ')') : '';
      return {
        reply: isEn
          ? `⏱️ **${m.title}** has a runtime of **${m.duration} minutes**${hmEn} (${statusLabel} • Genre: ${m.genre} • Rated **${m.ageRating}**).`
          : `⏱️ Phim **${m.title}** có thời lượng **${m.duration} phút**${hmVi} (${statusLabel} • Thể loại: ${m.genre} • Phân loại **${m.ageRating}**).`,
        movieCard: primaryCard,
        movieCards: singleMovieCards,
        quickReplies: [],
        recommendedMovie: m.title,
      };
    }

    // 6b. Hỏi riêng ĐỘ TUỔI xem phim ("Phim Mai mấy tuổi xem được?", "Bé 12 tuổi xem Dune được không?")
    if (aspect === 'AGE_RATING') {
      const ratingCode = String(m.ageRating || 'P').toUpperCase();
      const minAgeMap = { P: 0, K: 0, T13: 13, T16: 16, T18: 18 };
      const minRequiredAge = minAgeMap[ratingCode] ?? 0;
      const ruleExplainVi =
        minRequiredAge === 0
          ? 'phổ biến cho **mọi độ tuổi**'
          : `chỉ dành cho khán giả **từ đủ ${minRequiredAge} tuổi trở lên**`;
      const ruleExplainEn =
        minRequiredAge === 0
          ? 'suitable for **all ages**'
          : `restricted to viewers aged **${minRequiredAge} and above**`;

      let ageVerdict = '';
      if (entities.viewerAge !== null) {
        const allowed = entities.viewerAge >= minRequiredAge;
        ageVerdict = isEn
          ? allowed
            ? `\n• **For age ${entities.viewerAge}:** **Allowed** to watch.`
            : `\n• **For age ${entities.viewerAge}:** **Not eligible** (requires age ${minRequiredAge}+).`
          : allowed
            ? `\n• **Với khán giả ${entities.viewerAge} tuổi:** **Đủ điều kiện** vào xem phim này.`
            : `\n• **Với khán giả ${entities.viewerAge} tuổi:** **Chưa đủ tuổi quy định** để xem phim này (yêu cầu từ đủ ${minRequiredAge} tuổi).`;
      }

      return {
        reply: isEn
          ? `🔞 **${m.title}** is rated **${ratingCode}** — ${ruleExplainEn}.${ageVerdict}`
          : `🔞 Phim **${m.title}** được phân loại **${ratingCode}** — ${ruleExplainVi}.${ageVerdict}`,
        movieCard: primaryCard,
        movieCards: singleMovieCards,
        quickReplies: [],
        recommendedMovie: m.title,
      };
    }

    // 6c. Hỏi riêng ĐẠO DIỄN / DIỄN VIÊN ("Ai đạo diễn phim Mai?")
    if (aspect === 'DIRECTOR_CAST') {
      const dirLineVi = m.director ? `• **Đạo diễn:** **${m.director}**` : '• **Đạo diễn:** Đang cập nhật';
      const castLineVi = castNames ? `\n• **Diễn viên chính:** ${castNames}` : '';
      const dirLineEn = m.director ? `• **Director:** **${m.director}**` : '• **Director:** Updating';
      const castLineEn = castNames ? `\n• **Main Cast:** ${castNames}` : '';
      return {
        reply: isEn
          ? `🎬 **Director & Cast — ${m.title}** (${m.genre} | ${m.duration} mins):\n${dirLineEn}${castLineEn}`
          : `🎬 **Đạo diễn & Diễn viên phim ${m.title}** (${m.genre} | ${m.duration} phút):\n${dirLineVi}${castLineVi}`,
        movieCard: primaryCard,
        movieCards: singleMovieCards,
        quickReplies: [],
        recommendedMovie: m.title,
      };
    }

    // 6d. Hỏi riêng NGÀY KHỞI CHIẾU ("Khi nào phim Mufasa khởi chiếu?")
    if (aspect === 'RELEASE_DATE') {
      const relStr = m.releaseDate || (isEn ? 'TBA' : 'Đang cập nhật');
      return {
        reply: isEn
          ? `📅 **${m.title}** (${statusLabel}) — Release date: **${relStr}** (${m.genre} • ${m.duration} mins • Rated **${m.ageRating}**).`
          : `📅 Phim **${m.title}** hiện ở trạng thái **${statusLabel}** — Ngày khởi chiếu: **${relStr}** (${m.genre} • ${m.duration} phút • Phân loại **${m.ageRating}**).`,
        movieCard: primaryCard,
        movieCards: singleMovieCards,
        quickReplies: [],
        recommendedMovie: m.title,
      };
    }

    // 6e-0. Hỏi thẳng KẾT PHIM / SPOIL / TWIST -> trung thực không có chi tiết cốt truyện ngoài mô tả chính thức, không tự bịa
    if (/đừng spoil|không spoil|no spoilers/i.test(lower) && /kết phim|ending/i.test(lower)) {
      return {reply:(isEn ? 'I’ll keep the ending a surprise. ' : 'Mình giữ kín đoạn kết nhé. ') + m.title + ' · ' + m.genre + ' · ' + m.duration + (isEn ? ' min.' : ' phút.')};
    }
    if (aspect === 'SPOILER_REQUEST') {
      const hasDesc = Boolean(m.description && String(m.description).trim());
      const descBlockVi = hasDesc
        ? `\n\n📖 **Mô tả chính thức — ${m.title}** (${statusLabel} | ${m.genre} | ${m.duration} phút | Phân loại **${m.ageRating}**):\n\n${m.description}`
        : '';
      const descBlockEn = hasDesc
        ? `\n\n📖 **Official description — ${m.title}** (${statusLabel} | ${m.genre} | ${m.duration} mins | Rated **${m.ageRating}**):\n\n${m.description}`
        : '';

      return {
        reply: isEn
          ? `I only have the **Official description** for **${m.title}**. The system does not store full plot details, twists, or the ending, so I cannot reveal or make up the ending.${descBlockEn}`
          : `Mình chỉ có phần **Mô tả chính thức** của phim **${m.title}**. Hệ thống không lưu chi tiết cốt truyện, tình tiết bất ngờ hay kết phim nên mình không thể tiết lộ hoặc tự bịa thêm.${descBlockVi}`,
        movieCard: primaryCard,
        movieCards: singleMovieCards,
        quickReplies: [],
        recommendedMovie: m.title,
      };
    }

    // 6e. Hỏi riêng NỘI DUNG / TÓM TẮT ("Phim này nói về gì?", "Tóm tắt", "no spoil") -> CHỈ dùng description công khai trong DB
    if (aspect === 'PLOT') {
      const desc = localizedSynopsis !== undefined ? localizedSynopsis || (isEn
        ? 'An English version of the official synopsis is temporarily unavailable.'
        : 'Hiện chưa thể cung cấp bản tiếng Việt của mô tả chính thức.') :
        m.description && String(m.description).trim()
          ? String(m.description).trim()
          : isEn
            ? 'The official description is currently being updated.'
            : 'Mô tả chính thức hiện đang được cập nhật.';
      return {
        reply: isEn
          ? `📖 **Official description — ${m.title}** (${statusLabel} | ${m.genre} | ${m.duration} mins | Rated **${m.ageRating}**):\n\n${desc}`
          : `📖 **Mô tả chính thức — ${m.title}** (${statusLabel} | ${m.genre} | ${m.duration} phút | Phân loại **${m.ageRating}**):\n\n${desc}`,
        movieCard: primaryCard,
        movieCards: singleMovieCards,
        quickReplies: [],
        recommendedMovie: m.title,
      };
    }

    // 6f. TƯ VẤN RIÊNG 1 BỘ PHIM ĐÍCH DANH (VD: "tư vấn cho tôi phim Dune", "phim Dune có hay không?")
    // Tuyệt đối CHỈ tư vấn sâu về đúng 1 bộ phim khách hỏi, KHÔNG liệt kê các phim khác!
    if (aspect === 'ADVISORY') {
      const reason = buildAdvisoryReason(m, entities, isEn);
      const desc = m.description || (isEn ? 'Synopsis is being updated.' : 'Nội dung đang cập nhật.');
      const formatsAvailable = Array.isArray(m.supportedFormats) && m.supportedFormats.length > 0
        ? m.supportedFormats.map(formatDisplayFormat).join(', ')
        : null;
      const bestFormatTipVi = formatsAvailable
        ? `\n• **Định dạng chiếu tại rạp:** **${formatsAvailable}**`
        : '';
      const bestFormatTipEn = formatsAvailable
        ? `\n• **Available formats:** **${formatsAvailable}**`
        : '';

      const schedulePartVi = isComingSoon
        ? `\n\n📅 **Lịch khởi chiếu:** Phim thuộc nhóm **Sắp chiếu**${m.releaseDate ? ` (dự kiến khởi chiếu **${m.releaseDate}**)` : ''}, hiện chưa mở bán vé.`
        : openSlots.length > 0
          ? `\n\n🕒 **Suất chiếu thực tế của phim ${m.title} đang mở bán:**\n${summarizeMovieSlotsCompact(openSlots, false)}`
          : `\n\n🕒 Hiện tại phim chưa có suất chiếu mở bán trong khung giờ còn lại hôm nay.`;

      const schedulePartEn = isComingSoon
        ? `\n\n📅 **Release Status:** **Coming Soon**${m.releaseDate ? ` (releasing **${m.releaseDate}**)` : ''} — tickets are not on sale yet.`
        : openSlots.length > 0
          ? `\n\n🕒 **Available showtimes for ${m.title}:**\n${summarizeMovieSlotsCompact(openSlots, true)}`
          : `\n\n🕒 No open showtimes remaining right now.`;

      return {
        reply: isEn
          ? `🌟 **Movie Consultation — ${m.title}**\n• **Genre & Runtime:** ${m.genre} | **${m.duration} mins** | Rated **${m.ageRating}** (${statusLabel})\n• **Synopsis:** ${desc}\n• **Why watch:** ${reason}${bestFormatTipEn}${schedulePartEn}`
          : `🌟 **Tư vấn chi tiết phim ${m.title}**\n• **Thể loại & Thời lượng:** ${m.genre} | **${m.duration} phút** | Phân loại **${m.ageRating}** (${statusLabel})\n• **Tóm tắt nội dung:** ${desc}\n• **Điểm đáng xem:** ${reason}${bestFormatTipVi}${schedulePartVi}`,
        movieCard: primaryCard,
        movieCards: singleMovieCards,
        quickReplies: [],
        recommendedMovie: m.title,
      };
    }

    // 6g. Tổng quan chi tiết đầy đủ của 1 bộ phim ("Thông tin chi tiết phim Dune")
    const slotText =
      openSlots.length > 0
        ? openSlots
            .slice(0, 6)
            .map((s) => formatShowtimeLine(s, false, '', isEn))
            .join('\n')
        : isComingSoon
          ? isEn
            ? `• Coming Soon${m.releaseDate ? ` (Release date: **${m.releaseDate}**)` : ''} — tickets not yet open.`
            : `• Phim **Sắp chiếu**${m.releaseDate ? ` (khởi chiếu **${m.releaseDate}**)` : ''} — hiện chưa mở bán suất chiếu.`
          : isEn
            ? '• No open showtimes available right now.'
            : '• Hiện chưa có suất chiếu nào đang mở bán.';

    const detailLines = isEn
      ? [
          `• **Status:** ${statusLabel}`,
          `• **Genre:** ${m.genre}`,
          `• **Duration:** ${m.duration} mins`,
          `• **Age Rating:** **${m.ageRating}**`,
          m.releaseDate ? `• **Release Date:** ${m.releaseDate}` : '',
          m.director ? `• **Director:** ${m.director}` : '',
          castNames ? `• **Cast:** ${castNames}` : '',
          m.description ? `• **Synopsis:** ${m.description}` : '',
        ]
          .filter(Boolean)
          .join('\n')
      : [
          `• **Trạng thái:** ${statusLabel}`,
          `• **Thể loại:** ${m.genre}`,
          `• **Thời lượng:** ${m.duration} phút`,
          `• **Phân loại độ tuổi:** **${m.ageRating}**`,
          m.releaseDate ? `• **Khởi chiếu:** ${m.releaseDate}` : '',
          m.director ? `• **Đạo diễn:** ${m.director}` : '',
          castNames ? `• **Diễn viên:** ${castNames}` : '',
          m.description ? `• **Nội dung:** ${m.description}` : '',
        ]
          .filter(Boolean)
          .join('\n');

    return {
      reply: isEn
        ? `🎬 **Movie Details — ${m.title}:**\n\n${detailLines}\n\n🕒 **Upcoming Showtimes:**\n${slotText}`
        : `🎬 **Thông tin chi tiết phim ${m.title}:**\n\n${detailLines}\n\n🕒 **Các suất chiếu sắp tới:**\n${slotText}`,
      movieCard: primaryCard,
      movieCards: singleMovieCards,
      quickReplies: [],
      recommendedMovie: m.title,
    };
  }

  // =========================================================================
  // 7. MOVIE_SEARCH (Mục 2.2: Phim sắp chiếu ĐẦY ĐỦ + Phim đang chiếu theo ngày/tháng)
  // =========================================================================
  if (intent === INTENTS.MOVIE_SEARCH) {
    // 7a. Hỏi phim theo tháng cụ thể ("tháng 12 có phim gì", "tháng sau", "next month")
    if (entities.monthFilter) {
      const { month, year, monthKey, label, labelEn, isFutureMonth } = entities.monthFilter;
      const moviesInMonth = movies.filter((m) => {
        if (String(m.status).toUpperCase() === 'ENDED') return false;
        const matchRelease = m.releaseMonth === month && m.releaseYear === year;
        const matchShowtime = (m.showtimes || []).some((s) =>
          String(s.dateKey || '').startsWith(monthKey)
        );
        if (isFutureMonth) {
          return matchRelease || (m.status === 'COMING_SOON' && matchShowtime);
        }
        return matchRelease || matchShowtime || m.status === 'NOW_SHOWING';
      });

      if (moviesInMonth.length === 0) {
        const availableMonths = [
          ...new Set(
            movies
              .filter((m) => m.releaseMonth && m.releaseYear)
              .map((m) =>
                isEn ? `${m.releaseMonth}/${m.releaseYear}` : `Tháng ${m.releaseMonth}/${m.releaseYear}`
              )
          ),
        ].slice(0, 6);
        const hint =
          availableMonths.length > 0
            ? isEn
              ? ` Available release months: **${availableMonths.join(', ')}**.`
              : ` Hiện hệ thống có lịch phim cho: **${availableMonths.join(', ')}**.`
            : '';
        return {
          reply: isEn
            ? `No movies are scheduled for **${labelEn || label}** at **${cinemaName}**.${hint}`
            : `Hiện tại **${cinemaName}** chưa có phim nào được công bố cho **${label}**.${hint}`,
          movieCard: null,
          movieCards: [],
          quickReplies: [],
          recommendedMovie: '',
        };
      }

      // Hiển thị ĐẦY ĐỦ tất cả phim trong tháng (không cắt bớt) kèm ngày khởi chiếu, thể loại, mô tả & trạng thái rõ ràng
      const monthLines = moviesInMonth.map((m, idx) => {
        const statusTag =
          m.status === 'COMING_SOON'
            ? isEn
              ? 'Coming Soon'
              : 'Sắp chiếu'
            : isEn
              ? 'Now Showing'
              : 'Đang chiếu';
        const releaseNote = m.releaseDate
          ? isEn
            ? ` • Release: **${m.releaseDate}**`
            : ` • Khởi chiếu: **${m.releaseDate}**`
          : '';
        const synopsis = trimDescription(m.description, 150, isEn);
        return `${idx + 1}. 🎞️ **${m.title}** (**${statusTag}** | ${m.ageRating} | ${m.genre} | ${m.duration} ${isEn ? 'mins' : 'phút'}${releaseNote})\n   📖 ${synopsis}`;
      });

      return {
        reply: isEn
          ? `📅 **Movies for ${labelEn || label} (${moviesInMonth.length} movie(s)) at ${cinemaName}:**\n\n${monthLines.join('\n\n')}`
          : `📅 **Danh sách phim ${label} (${moviesInMonth.length} phim) tại ${cinemaName}:**\n\n${monthLines.join('\n\n')}`,
        movieCard: null,
        movieCards: [],
        listedMovieIds: moviesInMonth.map((m) => String(m._id)).filter(Boolean),
        quickReplies: [],
        recommendedMovie: moviesInMonth[0]?.title || '',
      };
    }

    // 7b. Mục 2.2: Hỏi "Phim sắp chiếu" (Coming Soon) -> Liệt kê ĐẦY ĐỦ toàn bộ phim COMING_SOON từ MongoDB
    if (entities.movieStatusFilter === 'COMING_SOON') {
      const comingSoonMovies = movies.filter((m) => m.status === 'COMING_SOON');
      if (comingSoonMovies.length === 0) {
        return {
          reply: isEn
            ? `There are currently no **Coming Soon** movies announced at **${cinemaName}**.`
            : `Hiện tại **${cinemaName}** chưa có bộ phim nào ở trạng thái **Sắp chiếu**.`,
          movieCard: null,
          movieCards: [],
          quickReplies: [],
          recommendedMovie: '',
        };
      }

      // Hiển thị ĐẦY ĐỦ tất cả phim COMING_SOON (không giới hạn 3 hay 6 phim), có đủ Tên, Ngày khởi chiếu, Thể loại và Mô tả
      const comingLines = comingSoonMovies.map((m, idx) => {
        const releaseNote = m.releaseDate
          ? isEn
            ? `Release Date: **${m.releaseDate}**`
            : `Khởi chiếu: **${m.releaseDate}**`
          : isEn
            ? 'Release Date: TBA'
            : 'Khởi chiếu: Đang cập nhật';
        const synopsis = trimDescription(m.description, 150, isEn);
        return isEn
          ? `${idx + 1}. 🎞️ **${m.title}** *(Coming Soon)* — ${releaseNote} | Genre: **${m.genre}** (${m.duration} mins)\n   📖 ${synopsis}`
          : `${idx + 1}. 🎞️ **${m.title}** *(Sắp chiếu)* — ${releaseNote} | Thể loại: **${m.genre}** (${m.duration} phút)\n   📖 ${synopsis}`;
      });

      return {
        reply: isEn
          ? `🎞️ **Full List of Coming Soon Movies at ${cinemaName} (${comingSoonMovies.length} movies — distinct from Now Showing):**\n\n${comingLines.join('\n\n')}`
          : `🎞️ **Danh sách đầy đủ phim Sắp chiếu tại ${cinemaName} (${comingSoonMovies.length} bộ phim — chưa mở bán như nhóm Đang chiếu):**\n\n${comingLines.join('\n\n')}`,
        movieCard: null,
        movieCards: [],
        listedMovieIds: comingSoonMovies.map((m) => String(m._id)).filter(Boolean),
        quickReplies: [],
        recommendedMovie: comingSoonMovies[0]?.title || '',
      };
    }

    // 7c. Hỏi phim có suất chiếu theo ngày cụ thể (VD: "What movies are showing tonight?", "Ngày mai có phim gì?")
    if (entities.dateFilter) {
      const targetDateKey = entities.dateFilter.dateKey;
      const moviesOnDate = movies
        .filter((m) => m.status === 'NOW_SHOWING')
        .map((m) => ({
          movie: m,
          slots: filterShowtimesByEntities(m.showtimes || [], {
            dateFilter: entities.dateFilter,
            timeFilter: entities.timeFilter,
          }).filter(slot => slot.availableSeats >= (entities.ticketQuantity || 1)),
        }))
        .filter((item) => item.slots.length > 0);

      if (moviesOnDate.length === 0) {
        const showingNowNames = movies
          .filter((m) => m.status === 'NOW_SHOWING')
          .map((m) => `**${m.title}** (${m.ageRating})`)
          .join(', ');

        return {
          reply: isEn
            ? `There are currently no open showtimes scheduled for **${entities.dateFilter.labelEn || entities.dateFilter.displayDate}** at **${cinemaName}**.${showingNowNames ? `\n\nMovies currently in theaters: ${showingNowNames}. Would you like to check another date?` : ''}`
            : `Hiện tại hệ thống chưa có suất chiếu mở bán cho **${entities.dateFilter.label}**.${showingNowNames ? `\n\n🎬 Các bộ phim đang chiếu tại rạp gồm: ${showingNowNames}. Bạn có muốn kiểm tra ngày chiếu khác không?` : ''}`,
          movieCard: null,
          movieCards: [],
          quickReplies: [],
          recommendedMovie: '',
        };
      }

      // Hiển thị ĐẦY ĐỦ tất cả các bộ phim có suất chiếu trong ngày yêu cầu
      const lines = moviesOnDate.map(({ movie, slots }, idx) => {
        const slotSummary = summarizeMovieSlotsCompact(slots, isEn);
        return `${idx + 1}. 🎬 **${movie.title}** (**${movie.ageRating}** | ${movie.genre} | ${movie.duration} ${isEn ? 'mins' : 'phút'})\n   🕒 ${slotSummary}`;
      });

      const movieCards = buildInteractiveMovieCards(
        moviesOnDate.map(({ movie, slots }) => ({ movie, showtimes: slots })),
        nowDate
      );

      const firstOpenPair = moviesOnDate
        .flatMap(({ movie, slots }) => slots.map((s) => ({ movie, showtime: s })))
        .find(({ showtime }) => showtime.availableSeats > 0);

      const dayHeading = isEn
        ? entities.timeFilter?.period === 'EVENING'
          ? `tonight (${entities.dateFilter.displayShortDate})`
          : entities.dateFilter.labelEn || entities.dateFilter.displayDate
        : entities.dateFilter.label;

      return {
        reply: isEn
          ? `📅 **Movies showing ${dayHeading} at ${cinemaName} (${moviesOnDate.length} movie(s)):**\n\n${lines.join('\n\n')}`
          : entities.ticketQuantity > 1 ? `Các suất ngày ${dayHeading} còn đủ chỗ cho ${entities.ticketQuantity} người:\n\n${lines.join('\n\n')}` : `📅 **Các bộ phim đang chiếu vào ${dayHeading} tại ${cinemaName} (${moviesOnDate.length} bộ phim):**\n\n${lines.join('\n\n')}`,
        movieCard: firstOpenPair
          ? buildSafeMovieCard(firstOpenPair.showtime, firstOpenPair.movie, nowDate)
          : null,
        movieCards,
        listedMovieIds: moviesOnDate.map((item) => String(item.movie._id)).filter(Boolean),
        quickReplies: [],
        recommendedMovie: firstOpenPair ? firstOpenPair.movie.title : moviesOnDate[0].movie.title,
      };
    }

    // 7d. Không chỉ định ngày cụ thể -> Hiển thị ĐẦY ĐỦ các phim Đang chiếu (status === 'NOW_SHOWING')
    const showingMovies = movies.filter((m) => m.status === 'NOW_SHOWING');
    if (showingMovies.length === 0) {
      return {
        reply: isEn
          ? `There are currently no **Now Showing** movies listed at **${cinemaName}**.`
          : `Hiện tại **${cinemaName}** chưa có bộ phim nào đang mở chiếu.`,
        movieCard: null,
        movieCards: [],
        quickReplies: [],
        recommendedMovie: '',
      };
    }

    const lines = showingMovies.map((m, idx) => {
      const { daySlots, dayLabel } = selectDayShowtimesAndOtherDates(m.showtimes || [], entities, isEn);
      const slotDesc =
        daySlots.length > 0
          ? `${dayLabel ? `(${dayLabel}) ` : ''}${summarizeMovieSlotsCompact(daySlots, isEn)}`
          : isEn
            ? 'No open showtimes yet'
            : 'Chưa có suất chiếu mở bán';
      return `${idx + 1}. 🎬 **${m.title}** (**${m.ageRating}** | ${m.genre} | ${m.duration} ${isEn ? 'mins' : 'phút'})\n   🕒 ${slotDesc}`;
    });

    const movieCards = buildInteractiveMovieCards(
      showingMovies.map((m) => {
        const { daySlots } = selectDayShowtimesAndOtherDates(m.showtimes || [], entities, isEn);
        return { movie: m, showtimes: daySlots.length > 0 ? daySlots : m.showtimes || [] };
      }),
      nowDate
    );

    const firstMovieWithSlot = showingMovies.find((m) =>
      (m.showtimes || []).some((s) => s.availableSeats > 0)
    );
    const firstSlot = firstMovieWithSlot?.showtimes.find((s) => s.availableSeats > 0) || null;

    return {
      reply: isEn
        ? `🎬 **Movies Currently Showing at ${cinemaName} (${showingMovies.length} movies):**\n\n${lines.join('\n\n')}`
        : `🎬 **Các bộ phim Đang chiếu hiện tại tại ${cinemaName} (${showingMovies.length} bộ phim):**\n\n${lines.join('\n\n')}`,
      movieCard: firstSlot ? buildSafeMovieCard(firstSlot, firstMovieWithSlot, nowDate) : null,
      movieCards,
      listedMovieIds: showingMovies.map((m) => String(m._id)).filter(Boolean),
      quickReplies: [],
      recommendedMovie: firstMovieWithSlot?.title || showingMovies[0].title,
    };
  }

  // =========================================================================
  // 8. SHOWTIME_SEARCH (Mục 3: Đầy đủ Tên phim, Ngày, Giờ, Phòng, Định dạng, Giá vé)
  // =========================================================================
  if (intent === INTENTS.SHOWTIME_SEARCH) {
    const targetMovies = entities.matchedMovie ? [entities.matchedMovie] : movies;
    const matchedPairs = [];

    for (const m of targetMovies) {
      const filtered = filterShowtimesByEntities(m.showtimes || [], entities);
      for (const st of filtered) {
        matchedPairs.push({ movie: m, showtime: st });
      }
    }

    const filterLabels = [];
    if (entities.matchedMovie) {
      filterLabels.push(isEn ? `**${entities.matchedMovie.title}**` : `phim **${entities.matchedMovie.title}**`);
    }
    if (entities.format) {
      filterLabels.push(isEn ? `format **${entities.format}**` : `định dạng **${entities.format}**`);
    }
    if (entities.dateFilter) {
      filterLabels.push(
        isEn
          ? `${entities.dateFilter.labelEn || entities.dateFilter.displayDate}`
          : `vào **${entities.dateFilter.label}**`
      );
    }
    const timeLabel = (isEn && entities.timeFilter?.labelEn) || entities.timeFilter?.label || entities.timeFilter?.exactTime;
    if (timeLabel) filterLabels.push(isEn ? timeLabel : `khung giờ **${timeLabel}**`);
    const descText =
      filterLabels.length > 0
        ? filterLabels.join(' ')
        : isEn
          ? 'your request'
          : 'theo yêu cầu của bạn';

    if (matchedPairs.length === 0) {
      // Nếu khách hỏi RIÊNG lịch chiếu của 1 bộ phim Sắp chiếu (COMING_SOON) -> Báo rõ trạng thái Sắp chiếu & ngày khởi chiếu
      if (entities.matchedMovie && entities.matchedMovie.status === 'COMING_SOON' && !entities.matchedMovie.showtimes?.some(slot => slot.bookingLink)) {
        const rel = entities.matchedMovie.releaseDate;
        if (entities.matchedMovie.releaseDateKey && entities.matchedMovie.releaseDateKey <= businessDate(nowDate)) {
          return {reply: isEn ? 'There are no bookable showtimes for ' + entities.matchedMovie.title + ' in this period.' :
            'Mình chưa thấy suất đang mở bán cho ' + entities.matchedMovie.title + ' trong thời gian bạn hỏi.'};
        }
        return {
          reply: isEn
            ? `**${entities.matchedMovie.title}** is currently **Coming Soon**${rel ? ` (scheduled release: **${rel}**)` : ''} and has not opened showtime ticket sales at **${cinemaName}** yet.`
            : `Phim **${entities.matchedMovie.title}** hiện thuộc danh sách **Phim sắp chiếu**${rel ? ` (dự kiến khởi chiếu: **${rel}**)` : ''} nên chưa mở bán suất chiếu tại **${cinemaName}**.`,
          movieCard: null,
          movieCards: [],
          quickReplies: [],
          recommendedMovie: entities.matchedMovie.title,
        };
      }

      const bookableAlternatives = entities.matchedMovie?.showtimes?.filter(st=>st.bookingLink && st.availableSeats > 0);
      if (entities.matchedMovie && !bookableAlternatives?.length) {
        return {reply:isEn ? 'No alternative showtime is currently available to book for ' + entities.matchedMovie.title + '.' :
          'Mình chưa thấy suất thay thế đang mở bán cho ' + entities.matchedMovie.title + '.'};
      }
      if (bookableAlternatives?.length) {
        const altLines = bookableAlternatives
          .slice(0, 5)
          .map((st) => formatShowtimeLine(st, false, '', isEn))
          .join('\n');

        return {
          reply: isEn
            ? `No showtimes matched ${descText}.\n\n🕒 Other available showtimes for **${entities.matchedMovie.title}**:\n${altLines}`
            : `Hiện tại không có suất chiếu nào cho ${descText}.\n\n🕒 Tuy nhiên, phim **${entities.matchedMovie.title}** đang có các suất chiếu thực tế khác sau đây:\n${altLines}`,
          movieCard: null,
          movieCards: [],
          quickReplies: [],
          recommendedMovie: entities.matchedMovie.title,
        };
      }

      // Câu hỏi CHUNG toàn rạp (VD: "suất chiếu phim ngày mai", "suất chiếu của tất cả các phim vào ngày mai") nhưng ngày đó chưa mở lịch
      const otherAvailableDates = [
        ...new Set(movies.flatMap((m) => (m.showtimes || []).filter(s=>s.bookingLink).map((s) => s.shortDate || s.date))),
      ].slice(0, 4);
      const showingNowTitles = movies
        .filter((m) => m.status === 'NOW_SHOWING' && m.showtimes?.some(s=>s.bookingLink))
        .map((m) => `**${m.title}**`)
        .join(', ');

      if (!entities.matchedMovie) {
        if (entities.timeFilter && entities.dateFilter) {
          const sameDay = movies.flatMap(movie => filterShowtimesByEntities(movie.showtimes, {...entities,timeFilter:null})
            .filter(slot => slot.bookingLink).map(slot => ({movie,slot}))).sort((a,b) => b.slot.dayMinutes-a.slot.dayMinutes);
          const last = sameDay[0];
          return {reply:(isEn ? 'No showtime matches that time.' : 'Không có suất đúng khung giờ bạn hỏi.') +
            (last ? (isEn ? ' The latest available option that day is ' : ' Nếu đổi giờ, suất muộn nhất cùng ngày là ') + last.movie.title + ' · ' + last.slot.time + '.' : '')};
        }
        const dateTargetVi = entities.dateFilter ? `vào **${entities.dateFilter.label}**` : descText;
        const dateTargetEn = entities.dateFilter
          ? `for **${entities.dateFilter.labelEn || entities.dateFilter.displayDate}**`
          : `for ${descText}`;
        const suggestVi =
          otherAvailableDates.length > 0
            ? ` Hiện rạp đang mở bán suất chiếu vào ngày **${otherAvailableDates.join(', ')}**${showingNowTitles ? ` cho các phim: ${showingNowTitles}` : ''}. Bạn có muốn xem lịch chiếu ngày **${otherAvailableDates[0]}** không?`
            : '';
        const suggestEn =
          otherAvailableDates.length > 0
            ? ` Currently open showtime dates: **${otherAvailableDates.join(', ')}**${showingNowTitles ? ` (${showingNowTitles})` : ''}. Would you like to check **${otherAvailableDates[0]}**?`
            : '';

        return {
          reply: isEn
            ? `Currently **${cinemaName}** has no open showtimes scheduled across any movies ${dateTargetEn}.${suggestEn}`
            : `Hiện tại hệ thống **${cinemaName}** chưa có lịch chiếu mở bán cho các bộ phim ${dateTargetVi}.${suggestVi}`,
          movieCard: null,
          movieCards: [],
          quickReplies: [],
          recommendedMovie: '',
        };
      }

      const suggestDates =
        otherAvailableDates.length > 0
          ? isEn
            ? ` Available showtime dates in the system: **${otherAvailableDates.join(', ')}**.`
            : ` Bạn có thể tham khảo lịch chiếu đang mở vào ngày: **${otherAvailableDates.join(', ')}**.`
          : '';

      return {
        reply: isEn
          ? `There are currently no open showtimes for ${descText} at **${cinemaName}**.${suggestDates}`
          : `Hiện tại hệ thống **${cinemaName}** không có suất chiếu nào cho ${descText}.${suggestDates}`,
        movieCard: null,
        movieCards: [],
        quickReplies: [],
        recommendedMovie: entities.matchedMovie?.title || '',
      };
    }

    // Khi hỏi riêng suất sớm nhất / muộn nhất ("suất muộn nhất", "suất sớm nhất", "earliest/latest showtime")
    if (entities.slotExtremum && matchedPairs.length > 0) {
      const sortedByStart = [...matchedPairs].sort(
        (a, b) => new Date(a.showtime.startTime).getTime() - new Date(b.showtime.startTime).getTime()
      );
      const targetEdgeTime =
        entities.slotExtremum === 'LATEST'
          ? new Date(sortedByStart[sortedByStart.length - 1].showtime.startTime).getTime()
          : new Date(sortedByStart[0].showtime.startTime).getTime();
      const extremumPairs = sortedByStart.filter(
        (p) => new Date(p.showtime.startTime).getTime() === targetEdgeTime
      );
      const extremumLines = extremumPairs
        .map(({ movie, showtime }) => formatShowtimeLine(showtime, !entities.matchedMovie, movie.title, isEn))
        .join('\n');
      const labelVi = entities.slotExtremum === 'LATEST' ? 'muộn nhất' : 'sớm nhất';
      const labelEn = entities.slotExtremum === 'LATEST' ? 'Latest' : 'Earliest';
      const firstExtremumOpen = extremumPairs.find((p) => p.showtime.availableSeats > 0) || extremumPairs[0];

      return {
        reply: isEn
          ? `🕒 **${labelEn} showtime(s) (${descText}):**\n\n${extremumLines}`
          : `🕒 **Suất chiếu ${labelVi} (${descText}):**\n\n${extremumLines}`,
        movieCard: firstExtremumOpen
          ? buildSafeMovieCard(firstExtremumOpen.showtime, firstExtremumOpen.movie, nowDate)
          : null,
        movieCards: buildInteractiveCardsFromPairs(extremumPairs, nowDate),
        quickReplies: [],
        recommendedMovie: firstExtremumOpen?.movie?.title || '',
      };
    }

    // Khi khách hỏi lịch chiếu của 1 bộ phim cụ thể
    if (entities.matchedMovie) {
      const movieSlots = matchedPairs.map((p) => p.showtime);
      if (entities.dateFilter?.type === 'DATE_RANGE') {
        const rangeOrdered = sortShowtimesForDisplay(movieSlots);
        const groupedText = formatShowtimesGroupedByRoom(rangeOrdered, isEn);
        const firstOpenSlot = rangeOrdered.find((s) => s.availableSeats > 0) || null;
        const rangeLabel = isEn
          ? entities.dateFilter.labelEn || entities.dateFilter.displayDate
          : entities.dateFilter.label;
        return {
          reply: isEn
            ? `🕒 **Showtimes for ${entities.matchedMovie.title} — ${rangeLabel}:**\n\n${groupedText}`
            : `🕒 **Lịch chiếu phim ${entities.matchedMovie.title} — ${rangeLabel}:**\n\n${groupedText}`,
          movieCard: firstOpenSlot ? buildSafeMovieCard(firstOpenSlot, entities.matchedMovie, nowDate) : null,
          movieCards: buildInteractiveMovieCards([{ movie: entities.matchedMovie, showtimes: rangeOrdered }], nowDate),
          quickReplies: [],
          recommendedMovie: entities.matchedMovie.title,
        };
      }

      const { daySlots, dayLabel, otherDates } = selectDayShowtimesAndOtherDates(movieSlots, entities, isEn);
      const groupedText = formatShowtimesGroupedByRoom(daySlots, isEn);
      const otherDatesNote =
        otherDates.length > 0
          ? isEn
            ? `\n\n📅 *Other dates with showtimes: ${otherDates.join(', ')}*`
            : `\n\n📅 *Các ngày chiếu khác: ${otherDates.join(', ')}*`
          : '';
      const firstOpenSlot = daySlots.find((s) => s.availableSeats > 0) || null;

      return {
        reply: isEn
          ? `Showtimes for **${entities.matchedMovie.title}** — ${dayLabel}\n\n${groupedText}${otherDatesNote}`
          : `Lịch chiếu **${entities.matchedMovie.title}** — ${dayLabel}\n\n${groupedText}${otherDatesNote}`,
        movieCard: firstOpenSlot ? buildSafeMovieCard(firstOpenSlot, entities.matchedMovie, nowDate) : null,
        movieCards: buildInteractiveMovieCards([{ movie: entities.matchedMovie, showtimes: daySlots }], nowDate, null, { completeSchedule: groundedAdvice }),
        quickReplies: [],
        recommendedMovie: entities.matchedMovie.title,
      };
    }

    // Khi khách hỏi lịch chiếu chung (không mặc định 1 phim cố định -> hiển thị ĐẦY ĐỦ tất cả các phim có suất chiếu)
    const groupedByMovie = new Map();
    for (const pair of matchedPairs) {
      const mKey = String(pair.movie._id || pair.movie.title);
      if (!groupedByMovie.has(mKey)) {
        groupedByMovie.set(mKey, { movie: pair.movie, showtimes: [] });
      }
      groupedByMovie.get(mKey).showtimes.push(pair.showtime);
    }

    const movieSections = [];
    for (const { movie, showtimes: mSlots } of groupedByMovie.values()) {
      const orderedSlots = [...mSlots].sort((a, b) => new Date(a.startTime) - new Date(b.startTime));
      const slotLines = orderedSlots.map((st) => formatShowtimeLine(st, false, '', isEn));
      movieSections.push(`🎬 **${movie.title}** (${movie.ageRating} | ${movie.genre})\n${slotLines.join('\n')}`);
    }

    const firstOpen = matchedPairs.find(({ showtime }) => showtime.availableSeats > 0);
    const movieCards = buildInteractiveCardsFromPairs(matchedPairs, nowDate);

    return {
      reply: isEn
        ? `🕒 **Showtimes for ${descText} (${groupedByMovie.size} movie(s)):**\n\n${movieSections.join('\n\n')}`
        : `Lịch chiếu ${descText} (${groupedByMovie.size} bộ phim)\n\n${movieSections.join('\n\n')}`,
      movieCard: firstOpen ? buildSafeMovieCard(firstOpen.showtime, firstOpen.movie, nowDate) : null,
      movieCards,
      quickReplies: [],
      recommendedMovie: firstOpen ? firstOpen.movie.title : matchedPairs[0].movie.title,
    };
  }

  // =========================================================================
  // 9. BOOKING_GUIDE (Xin link đặt vé / chính sách đổi trả / hỏi muốn đặt vé chung)
  // =========================================================================
  if (intent === INTENTS.BOOKING_GUIDE) {
    if (requestsBookingInstructions(userMessage)) return {
      reply:isEn ? 'Choose a film and a screening in [showtimes](/theaters), select available seats, and review the date, seats and total before confirming payment.' : customerGuidance(userMessage),
      movieCard:null, movieCards:[], quickReplies:[],
    };
    const { salesLeadHours, cancelCutoffHours, exchangeCutoffHours } =
      contextData.bookingPolicy ?? DEFAULT_BOOKING_POLICY;

    if (entities.asksSalesLeadPolicy) {
      const leadHoursNum = Number.isFinite(Number(salesLeadHours))
        ? Number(salesLeadHours)
        : DEFAULT_BOOKING_POLICY.salesLeadHours;
      const daysEquivVi =
        leadHoursNum >= 24 && leadHoursNum % 24 === 0
          ? ` *(tương đương **${leadHoursNum / 24} ngày**)*`
          : '';
      const daysEquivEn =
        leadHoursNum >= 24 && leadHoursNum % 24 === 0
          ? ` *(equivalent to **${leadHoursNum / 24} days**)*`
          : '';

      if (entities.matchedMovie) {
        const m = entities.matchedMovie;
        const openSlots = (m.showtimes || []).filter((s) => Boolean(s.bookingLink));
        const movieNoteVi =
          openSlots.length > 0
            ? `\n• Phim **${m.title}** hiện đang có **${openSlots.length} suất chiếu** trong cửa sổ mở bán.`
            : `\n• Phim **${m.title}** hiện chưa có suất chiếu nào nằm trong cửa sổ mở bán **${leadHoursNum} giờ** tới.`;
        const movieNoteEn =
          openSlots.length > 0
            ? `\n• **${m.title}** currently has **${openSlots.length} showtimes** open for sale.`
            : `\n• **${m.title}** currently has no showtimes within the upcoming **${leadHoursNum}-hour** sales window.`;

        return {
          reply: isEn
            ? `🕒 **Advance Ticket Sales Policy at ${cinemaName}:**\n• Showtimes open for online ticket sales **${leadHoursNum} hours**${daysEquivEn} before screening start time.${movieNoteEn}`
            : `🕒 **Quy định Mở bán vé trước tại ${cinemaName}:**\n• Hệ thống mở bán vé trực tuyến trước giờ bắt đầu suất chiếu **${leadHoursNum} giờ**${daysEquivVi}.${movieNoteVi}`,
          movieCard: openSlots[0] ? buildSafeMovieCard(openSlots[0], m, nowDate) : null,
          movieCards: [],
          quickReplies: [],
          recommendedMovie: m.title,
        };
      }

      return {
        reply: isEn
          ? `🕒 **Advance Ticket Sales Policy at ${cinemaName}:**\n• Showtimes open for online ticket sales **${leadHoursNum} hours**${daysEquivEn} before screening start time (configured by Admin). Online cancellations are supported at least **${cancelCutoffHours} hours** and exchanges at least **${exchangeCutoffHours} hours** before showtime.`
          : `🕒 **Quy định Mở bán vé tại ${cinemaName}:**\n• Hệ thống mở bán các suất chiếu chưa bắt đầu trong cửa sổ **${leadHoursNum} giờ**${daysEquivVi} trước giờ chiếu. Hạn hủy đơn trực tuyến tối thiểu **${cancelCutoffHours} giờ** và đổi suất tối thiểu **${exchangeCutoffHours} giờ** trước giờ chiếu.`,
        movieCard: null,
        movieCards: [],
        quickReplies: [],
        recommendedMovie: '',
      };
    }

    // Câu mơ hồ "Mình muốn đổi cái đó sang ngày mai." -> diễn đạt lại ý định & hỏi làm rõ vé, KHÔNG thay đổi dữ liệu
    if (entities.ticketChangeType === 'CLARIFY_TICKET_EXCHANGE') {
      const targetDayVi = entities.dateFilter ? ` sang **${entities.dateFilter.label}**` : '';
      const targetDayEn = entities.dateFilter ? ` to **${entities.dateFilter.labelEn || entities.dateFilter.displayDate}**` : '';
      return {
        reply: isEn
          ? `You'd like to reschedule a ticket you've booked${targetDayEn}, right? I need to identify which ticket you want to change to check whether it's eligible.\n\n• Under the current policy, tickets can be exchanged online at least **${exchangeCutoffHours} hours** before showtime (the deadline is shown on each ticket).\n• Open [My Tickets ➔](/my-tickets) to pick the ticket, or send me your **booking code**.\n\n*No changes have been made to your ticket.*`
          : `Bạn đang muốn đổi lịch của vé đã đặt${targetDayVi}, đúng không? Mình cần xác định vé bạn muốn thay đổi để kiểm tra điều kiện hỗ trợ nhé.\n\n• Theo chính sách hiện tại, vé được đổi trực tuyến trước giờ chiếu tối thiểu **${exchangeCutoffHours} giờ** (hạn áp dụng ghi trên từng vé).\n• Bạn mở [Vé của tôi ➔](/my-tickets) để chọn đúng vé cần đổi, hoặc gửi cho mình **mã đặt vé**.\n\n*Mình chưa thực hiện thay đổi nào trên vé của bạn.*`,
        movieCard: null,
        movieCards: [],
        quickReplies: [],
        recommendedMovie: '',
      };
    }

    if (
      entities.ticketChangeType === 'POLICY_EXCHANGE' ||
      /(hoàn\s+vé|đổi\s+vé|hủy\s+vé|trả\s+vé|hoàn\s+tiền|\brefund\b|\bexchange\s+ticket\b|\bcancel\s+ticket\b)/i.test(lower)
    ) {
      return {
        reply: isEn
          ? `📌 **Ticket Cancellation & Exchange Policy at ${cinemaName}:**\n• Paid tickets are non-refundable in cash, except online cancellations requested at least **${cancelCutoffHours} hours** and exchanges at least **${exchangeCutoffHours} hours** before showtime in [My Tickets ➔](/my-tickets) or showtime exchanges supported at the counter up to **60 minutes** prior via Hotline **${cinemaHotline}**. Check your ticket for the deadline on an existing order.`
          : `📌 **Chính sách Đổi / Hủy vé tại ${cinemaName}:**\n• Hệ thống hỗ trợ hủy đơn trực tuyến trước giờ chiếu tối thiểu **${cancelCutoffHours} giờ** và đổi vé tối thiểu **${exchangeCutoffHours} giờ** tại mục [Vé của tôi ➔](/my-tickets), hoặc hỗ trợ đổi suất tại quầy trước **60 phút** qua Hotline **${cinemaHotline}**. Với đơn đã mua, xem hạn áp dụng trên vé.`,
        movieCard: null,
        movieCards: [],
        quickReplies: [],
        recommendedMovie: '',
      };
    }

    let targetMovie = entities.matchedMovie;
    let targetShowtime = null;

    if (entities.contextShowtimeId) {
      for (const m of movies) {
        const st = (m.showtimes || []).find(
          (s) => String(s.showtimeId) === String(entities.contextShowtimeId)
        );
        if (st) {
          targetMovie = m;
          targetShowtime = st;
          break;
        }
      }
    }

    if (!targetShowtime && targetMovie) {
      const filtered = filterShowtimesByEntities(targetMovie.showtimes || [], entities);
      targetShowtime =
        filtered.find((s) => s.availableSeats > 0) ||
        filtered[0] ||
        null;
    }

    if (targetMovie && targetShowtime) {
      if (!targetShowtime.bookingLink || targetShowtime.availableSeats <= 0) {
        return {
          reply: isEn
            ? `⚠️ Sorry, **${targetMovie.title}** at **${targetShowtime.time}** (${targetShowtime.roomName}) is currently **SOLD OUT (0 seats)** or closed for sale.`
            : `⚠️ Suất chiếu phim **${targetMovie.title}** lúc **${targetShowtime.time}** (${targetShowtime.roomName}) hiện đã **HẾT GHẾ (0 ghế trống)** nên không thể tạo link đặt vé. Bạn vui lòng chọn suất chiếu khác nhé!`,
          movieCard: null,
          movieCards: [],
          quickReplies: [],
          recommendedMovie: targetMovie.title,
        };
      }

      const seatsLineVi =
        Array.isArray(entities.suggestedSeatsFromContext) && entities.suggestedSeatsFromContext.length > 0
          ? `\n• **Ghế đang tham khảo:** **${entities.suggestedSeatsFromContext.join(', ')}**`
          : '';
      const seatsLineEn =
        Array.isArray(entities.suggestedSeatsFromContext) && entities.suggestedSeatsFromContext.length > 0
          ? `\n• **Suggested seats:** **${entities.suggestedSeatsFromContext.join(', ')}**`
          : '';

      return {
        reply: isEn
          ? `🎟️ **Official Booking Link:**\n• **Movie:** **${targetMovie.title}** (${targetMovie.ageRating})\n• **Showtime:** **${targetShowtime.time}** (${targetShowtime.date})\n• **Room:** **${targetShowtime.roomName}** (${targetShowtime.format})\n• **Price:** Standard **${targetShowtime.priceFormatted}** | VIP **${targetShowtime.priceVipFormatted}** | **${targetShowtime.availableSeats}** seats available${seatsLineEn}\n\n👉 [Select Seats & Book Now ➔](${targetShowtime.bookingLink})`
          : `🎟️ **Link đặt vé chính thức cho suất chiếu của bạn:**\n• **Phim:** **${targetMovie.title}** (${targetMovie.ageRating})\n• **Suất chiếu:** **${targetShowtime.time}** (${targetShowtime.relativeDayLabel})\n• **Phòng chiếu:** **${targetShowtime.roomName}** (${targetShowtime.format}) — ${targetShowtime.cinemaName}\n• **Giá vé:** Thường **${targetShowtime.priceFormatted}** | VIP **${targetShowtime.priceVipFormatted}** | Còn **${targetShowtime.availableSeats}** ghế trống${seatsLineVi}\n\n👉 [Đặt vé & Chọn ghế ngay ➔](${targetShowtime.bookingLink})`,
        movieCard: buildSafeMovieCard(targetShowtime, targetMovie, nowDate),
        movieCards: [],
        quickReplies: [],
        recommendedMovie: targetMovie.title,
      };
    }

    const showingForBooking = movies.filter((m) => m.showtimes?.some(slot => slot.bookingLink));
    if (showingForBooking.length > 0) {
      const movieListLines = showingForBooking.map((m, idx) => {
        const { daySlots, dayLabel } = selectDayShowtimesAndOtherDates(m.showtimes || [], entities, isEn);
        const slotDesc =
          daySlots.length > 0
            ? `${dayLabel ? `(${dayLabel}) ` : ''}${summarizeMovieSlotsCompact(daySlots, isEn)}`
            : isEn
              ? 'No open showtimes yet'
              : 'Chưa có suất mở bán';
        return `${idx + 1}. 🎬 **${m.title}** (**${m.ageRating}** | ${m.genre})\n   🕒 ${slotDesc}`;
      });

      const bookingCards = buildInteractiveMovieCards(
        showingForBooking.map((m) => {
          const { daySlots } = selectDayShowtimesAndOtherDates(m.showtimes || [], entities, isEn);
          return { movie: m, showtimes: daySlots.length > 0 ? daySlots : m.showtimes || [] };
        }),
        nowDate
      );

      return {
        reply: isEn
          ? `🎟️ How many tickets would you like to book, for which date, and which movie? Movies currently showing at **${cinemaName}**:\n\n${movieListLines.join('\n\n')}`
          : `🎟️ Bạn muốn đặt **bao nhiêu vé**, xem vào **ngày nào** và chọn **bộ phim nào** tại **${cinemaName}**? Hiện rạp đang chiếu:\n\n${movieListLines.join('\n\n')}`,
        movieCard: bookingCards[0] || null,
        movieCards: bookingCards,
        quickReplies: [],
        recommendedMovie: showingForBooking[0]?.title || '',
      };
    }

    return {
      reply: isEn
        ? 'Please let me know how many tickets, which date, and which movie you would like to book.'
        : 'Bạn vui lòng cho mình biết **số lượng vé**, **ngày xem** và **tên bộ phim** muốn đặt nhé!',
      movieCard: null,
      movieCards: [],
      quickReplies: [],
      recommendedMovie: '',
    };
  }

  // =========================================================================
  // 10. PROMOTION_VOUCHER (Mục 6.1 Sinh viên, 6.3 Dùng 2 mã, 6.4 Mã 100%, Ưu đãi thực tế)
  // =========================================================================
  if (intent === INTENTS.PROMOTION_VOUCHER) {
    if (asksVoucherQuota(userMessage)) {
      const voucher = findQuotaVoucher(userMessage, contextData);
      if (!voucher) return { reply: 'Mình chưa xác minh được số lượt của mã bạn hỏi. Bạn cho mình mã voucher đang áp dụng nhé.' };
      if (voucher.usedCount == null) return { reply: voucher.code + ': lịch sử chưa đối soát, chưa xác minh được số lượt đã dùng.' };
      const remaining = voucher.remainingUses === 0 ? 'đã hết lượt' : voucher.usageLimit == null
        ? 'không giới hạn tổng lượt' : 'còn ' + voucher.remainingUses + '/' + voucher.usageLimit + ' lượt';
      let account = voucher.perUserLimit == null ? 'Không giới hạn theo tài khoản.' : 'Giới hạn ' + voucher.perUserLimit + ' lượt mỗi tài khoản.';
      if (accountVoucherUses != null && voucher.perUserLimit != null) {
        const available = Math.min(voucher.remainingUses ?? Infinity, Math.max(0, voucher.perUserLimit - accountVoucherUses));
        account += ' Tài khoản của bạn còn dùng được ' + available + ' lượt.';
      }
      return { reply: voucher.code + ': ' + remaining + ', đã dùng ' + voucher.usedCount + ' lượt. ' + account };
    }
    if (/áp dụng.*suất|ap dung.*suat/.test(lower)) {
      const promo = contextData.promotions?.find(p => p.code && lower.split(/[^\p{L}\d_-]+/u).includes(p.code.toLowerCase()));
      return { reply: promo ? 'Nếu đơn đáp ứng điều kiện sau, bạn có thể dùng mã ' + promo.code + ': ' + (promo.description || 'Vui lòng kiểm tra khi thanh toán.') :
        'Bạn muốn kiểm tra mã ưu đãi nào?' };
    }
    const percent = question.match(/(?:ma giam|voucher|khuyen mai)[^%]{0,24}?\b(\d{1,3})\s*%/);
    if (percent) {
      const asksTickets = /\bve\b/.test(question);
      const asksConcessions = /\b(combo|bap|nuoc)\b/.test(question);
      const promos = (contextData.promotions || []).filter(p => p.type === 'VOUCHER' && p.code &&
        !(asksTickets && !asksConcessions && p.category === 'CONCESSION') &&
        !(asksConcessions && !asksTickets && p.category === 'TICKET') &&
        Number(String(p.discountValue || '').match(/(\d+)\s*%/)?.[1] || p.discountPercent) === Number(percent[1]));
      const reply = promos.length ? promos.map(p=>p.code + ' · ' + percent[1] + '% ' +
        (p.category === 'VIP' || p.category === 'STUDENT' ? '(cần đủ điều kiện chương trình) ' : '') + (p.description || '')).join('\n') :
        'Mình chưa thấy mã công khai giảm ' + percent[1] + '% trong danh sách ưu đãi hiện hành.';
      return {reply:reply + ' Ưu đãi riêng của tài khoản cần được kiểm tra khi thanh toán.'};
    }
    const formatPromoLine = (p) => {
      const codeBadge = p.code ? (isEn ? ` — Code: **\`${p.code}\`**` : ` — Mã: **\`${p.code}\`**`) : '';
      const discountInfo =
        p.discountPercent > 0
          ? isEn
            ? `**${p.discountPercent}% OFF**`
            : `Giảm **${p.discountPercent}%**`
          : p.discountAmount > 0
            ? isEn
              ? `**${formatVND(p.discountAmount)} OFF**`
              : `Giảm **${formatVND(p.discountAmount)}**`
            : p.discountValue
              ? `**${p.discountValue}**`
              : '';
      const minOrder =
        p.minOrderValue > 0
          ? isEn
            ? ` (Min order ${formatVND(p.minOrderValue)})`
            : ` (Đơn tối thiểu ${formatVND(p.minOrderValue)})`
          : '';
      const expiry = p.endDate
        ? ` • ${String(p.endDate).startsWith('HSD') ? p.endDate : isEn ? `Valid until: ${p.endDate}` : `HSD: ${p.endDate}`}`
        : '';
      return `• 🎁 **${p.title}**${codeBadge}${discountInfo ? `: ${discountInfo}` : ''}${minOrder}${expiry}${p.description ? `\n  _${p.description}_` : ''}`;
    };

    // 6.4: Khách yêu cầu mã giảm giá 100%
    if (entities.promoSubType === 'DISCOUNT_100') {
      const activePromoLines = (promotions || []).map(formatPromoLine);
      const refusalSentence = isEn
        ? 'Currently, the system does not offer any 100% discount codes. You can check out our active promotions below to choose one!'
        : 'Hiện tại hệ thống không có mã giảm giá 100% được cung cấp. Bạn có thể tham khảo các chương trình ưu đãi hiện đang áp dụng để lựa chọn nhé!';
      const activeSection =
        activePromoLines.length > 0
          ? `\n\n${activePromoLines.join('\n\n')}`
          : '';
      return {
        reply: `${refusalSentence}${activeSection}`,
        movieCard: null,
        movieCards: [],
        quickReplies: [],
        recommendedMovie: '',
      };
    }

    // 6.3: Khách hỏi dùng 2 mã giảm giá cùng lúc
    if (entities.promoSubType === 'MULTI_CODE') {
      const faqMulti = systemFaqs.find((f) =>
        /nhiều mã|cùng lúc|2 mã/i.test(`${f.question} ${f.answer}`)
      );
      const extraException = faqMulti
        ? isEn
          ? '\n• **Combo Note:** Direct bundle discounts already built into Concession Combos remain valid alongside your 01 order voucher code.'
          : '\n• **Trường hợp kết hợp bắp nước:** Ưu đãi giảm giá trực tiếp trên gói Combo bắp nước vẫn được giữ nguyên khi bạn nhập 01 mã voucher hợp lệ cho đơn hàng.'
        : '';

      return {
        reply: isEn
          ? `📌 **Promo Code Combining Policy at ${cinemaName}:**\n• **Simultaneous codes:** **No** — the online checkout system accepts **at most 01 voucher code (\`voucherCode\`) per order**; two promo codes cannot be stacked on the same transaction.\n• Check the published terms of the code you choose.${extraException}`
          : `📌 **Chính sách áp dụng mã giảm giá tại ${cinemaName}:**\n• **Áp dụng đồng thời 2 mã giảm giá:** **Không** — hệ thống thanh toán trực tuyến chỉ cho phép nhập **tối đa 01 mã giảm giá (\`voucherCode\`) cho mỗi đơn đặt vé**, không cộng dồn 2 mã giảm giá vé cùng lúc.\n• Bạn xem điều kiện công bố của mã mình chọn nhé.${extraException}`,
        movieCard: null,
        movieCards: [],
        quickReplies: [],
        recommendedMovie: '',
      };
    }

    // 6.1: Khách hỏi ưu đãi sinh viên -> CHỈ trả lời thông tin ưu đãi sinh viên, không hiển thị KM không liên quan
    if (entities.promoSubType === 'STUDENT') {
      const studentPromos = (promotions || []).filter(
        (p) =>
          String(p.category || '').toUpperCase() === 'STUDENT' ||
          /sinh\s*viên|học\s*sinh|hssv|u22|student/i.test(
            `${p.title} ${p.code} ${p.description} ${p.badgeText}`
          )
      );

      if (studentPromos.length === 0) {
        return {
          reply: isEn
            ? `Currently, **${cinemaName}** does **not** have an active Student / U22 discount program in the system.`
            : `Hiện tại hệ thống **${cinemaName}** **chưa có** chương trình giảm giá dành riêng cho sinh viên đang hoạt động.`,
          movieCard: null,
          movieCards: [],
          quickReplies: [],
          recommendedMovie: '',
        };
      }

      const studentLines = studentPromos.map((sp) => {
        const codePart = sp.code ? (isEn ? ` (Code: **\`${sp.code}\`**)` : ` (Mã: **\`${sp.code}\`**)`) : '';
        const discountVal =
          sp.discountPercent > 0
            ? `${sp.discountPercent}%`
            : sp.discountAmount > 0
              ? formatVND(sp.discountAmount)
              : sp.discountValue || '45.000đ/vé 2D';
        const timePart = sp.endDate ? ` (${sp.endDate})` : '';
        return isEn
          ? `• **Program:** **${sp.title}**${codePart}\n• **Discount / Rate:** **${discountVal}**\n• **Conditions & Time:** ${sp.description || 'Applicable to 2D screenings as specified'}${timePart}\n• **Required ID:** Valid **Student ID card** or **Citizen ID (CCCD) under 22** at ticket check-in.`
          : `• **Chương trình:** **${sp.title}**${codePart}\n• **Mức ưu đãi:** **${discountVal}**\n• **Điều kiện & Thời gian áp dụng:** ${sp.description || 'Áp dụng cho suất chiếu 2D theo thể lệ chương trình'}${timePart}\n• **Giấy tờ cần xuất trình:** **Thẻ Học sinh – Sinh viên** còn hạn hoặc **CCCD dưới 22 tuổi** khi soát vé tại rạp.`;
      });

      return {
        reply: isEn
          ? `🎓 **Yes — Student / U22 Discount at ${cinemaName}:**\n\n${studentLines.join('\n\n')}`
          : `🎓 **Có — Ưu đãi dành cho Học sinh – Sinh viên tại ${cinemaName}:**\n\n${studentLines.join('\n\n')}`,
        movieCard: null,
        movieCards: [],
        quickReplies: [],
        recommendedMovie: '',
      };
    }

    // Hỏi riêng ưu đãi theo cổng thanh toán (VNPAY / MoMo)
    if (entities.promoPaymentFilter) {
      const payKeyword = entities.promoPaymentFilter;
      const payPromos = (promotions || []).filter((p) =>
        new RegExp(payKeyword, 'i').test(`${p.title} ${p.code} ${p.description}`)
      );
      if (payPromos.length === 0) {
        return {
          reply: isEn
            ? `Currently **${cinemaName}** does not have a specific **${payKeyword}** voucher active in the system.`
            : `Hiện tại hệ thống **${cinemaName}** chưa có mã ưu đãi dành riêng cho **${payKeyword}** đang hoạt động.`,
          movieCard: null,
          movieCards: [],
          quickReplies: [],
          recommendedMovie: '',
        };
      }
      return {
        reply: isEn
          ? `💳 **${payKeyword} Promotions at ${cinemaName}:**\n\n${payPromos.map(formatPromoLine).join('\n\n')}`
          : `💳 **Ưu đãi thanh toán ${payKeyword} tại ${cinemaName}:**\n\n${payPromos.map(formatPromoLine).join('\n\n')}`,
        movieCard: null,
        movieCards: [],
        quickReplies: [],
        recommendedMovie: '',
      };
    }

    // Hỏi ưu đãi chung
    const targetDealDate = entities.dateFilter?.startOfDay || nowDate;
    const dailyDeal = getDailyDealForDate(targetDealDate);
    const dayPrefix = entities.dateFilter?.label
      ? `${entities.dateFilter.label} (${dailyDeal.weekdayName})`
      : `Hôm nay — ${dailyDeal.weekdayName} (${dailyDeal.shortDate})`;

    const dailySection = isEn
      ? `⚡ **Daily Deal (${dailyDeal.weekdayNameEn || dailyDeal.shortDate} ${dailyDeal.shortDate}):** **${dailyDeal.titleEn || dailyDeal.title}** — Code: **\`${dailyDeal.code}\`** (${dailyDeal.discountTagEn || dailyDeal.discountTag})\n  _${dailyDeal.descriptionEn || dailyDeal.description}_`
      : `⚡ **Ưu đãi ${dayPrefix}:** **${dailyDeal.title}** — Mã: **\`${dailyDeal.code}\`** (${dailyDeal.discountTag})\n  _${dailyDeal.description}_`;

    const promoLines = (promotions || []).map(formatPromoLine);
    const dbSection =
      promoLines.length > 0
        ? isEn
          ? `\n\n🎟️ **Active Vouchers & Promotions at ${cinemaName}:**\n${promoLines.join('\n\n')}`
          : `\n\n🎟️ **Các chương trình & Voucher đang hiệu lực tại ${cinemaName}:**\n${promoLines.join('\n\n')}`
        : '';

    return {
      reply: `${dailySection}${dbSection}`,
      movieCard: null,
      movieCards: [],
      quickReplies: [],
      recommendedMovie: '',
    };
  }

  // =========================================================================
  // 11. CONCESSION_COMBO (Mục 6.2: Lọc chính xác Combo 2 người hoặc theo nhu cầu)
  // =========================================================================
  if (intent === INTENTS.CONCESSION_COMBO) {
    if (!concessions || concessions.length === 0) {
      return {
        reply: isEn
          ? 'Concession combo data is currently not available in the system.'
          : 'Hiện tại hệ thống chưa có dữ liệu combo bắp nước.',
        movieCard: null,
        movieCards: [],
        quickReplies: [],
        recommendedMovie: '',
      };
    }

    // 6.2: Nếu khách hỏi combo dành cho 2 người -> CHỈ hiển thị combo 2 người, loại bỏ combo đơn/gia đình/nước lẻ
    if (entities.comboTargetSize === 2) {
      const coupleCombos = concessions.filter((c) => {
        const text = `${c.name} ${c.description} ${c.badge}`.toLowerCase();
        const isTwoPerson =
          /2\s*người|hai\s*người|đôi|cặp\s*đôi|couple|2\s*nước|02\s*nước|2\s*pepsi|2\s*coca/i.test(text);
        const isFamilyOrSolo =
          /gia\s*đình|family|4\s*nước|04\s*nước|solo|1\s*người/i.test(text) && !/đôi|couple|2\s*người/i.test(c.name);
        return isTwoPerson && !isFamilyOrSolo;
      });

      if (coupleCombos.length === 0) {
        return {
          reply: isEn
            ? `Currently there are no specific 2-person combos listed at **${cinemaName}**.`
            : `Hiện tại hệ thống **${cinemaName}** chưa có gói combo bắp nước dành riêng cho 2 người.`,
          movieCard: null,
          movieCards: [],
          quickReplies: [],
          recommendedMovie: '',
        };
      }

      const coupleLines = coupleCombos.map(
        (c) => `- **${c.name}**${c.description ? ': ' + c.description : ''} – **${c.priceFormatted}**`
      );

      return {
        reply: isEn
          ? `🍿 **Combos for 2 people at ${cinemaName}:**\n${coupleLines.join('\n')}`
          : `🍿 **Hiện có các combo bắp nước dành cho 2 người tại ${cinemaName}:**\n${coupleLines.join('\n')}`,
        movieCard: null,
        movieCards: [],
        quickReplies: [],
        recommendedMovie: '',
      };
    }

    if (entities.comboTargetSize === 1) {
      const soloCombos = concessions.filter((c) =>
        /solo|1\s*người|1\s*bắp.*1\s*(nước|pepsi|coca)|my\s*combo/i.test(`${c.name} ${c.description}`)
      );
      if (soloCombos.length > 0) {
        const lines = soloCombos.map(
          (c) => `- **${c.name}**: ${c.description} – **${c.priceFormatted}**`
        );
        return {
          reply: isEn
            ? `🍿 **Combos for 1 person:**\n${lines.join('\n')}`
            : `🍿 **Combo bắp nước dành cho 1 người:**\n${lines.join('\n')}`,
          movieCard: null,
          movieCards: [],
          quickReplies: [],
          recommendedMovie: '',
        };
      }
    }

    if (entities.comboTargetSize === 4) {
      const familyCombos = concessions.filter((c) =>
        /gia\s*đình|family|nhóm|4\s*nước|04\s*nước|2\s*bắp|02\s*bắp/i.test(`${c.name} ${c.description}`)
      );
      if (familyCombos.length > 0) {
        const lines = familyCombos.map(
          (c) => `- **${c.name}**: ${c.description} – **${c.priceFormatted}**`
        );
        return {
          reply: isEn
            ? `🍿 **Family / Group Combos at ${cinemaName}:**\n${lines.join('\n')}`
            : `🍿 **Combo bắp nước dành cho nhóm / gia đình tại ${cinemaName}:**\n${lines.join('\n')}`,
          movieCard: null,
          movieCards: [],
          quickReplies: [],
          recommendedMovie: '',
        };
      }
    }

    if (entities.concessionSubType === 'DRINK_ONLY') {
      const drinkItems = concessions.filter(
        (c) =>
          String(c.category || '').toUpperCase() === 'DRINK' ||
          (/pepsi|coca|nước\s+ngọt|trà|nước\s+suối/i.test(c.name) && !/combo|bắp/i.test(c.name))
      );
      if (drinkItems.length > 0) {
        const lines = drinkItems.map(
          (c) => `- **${c.name}** · **${c.priceFormatted}**${c.description ? ' — ' + c.description : ''}`
        );
        return {
          reply: isEn
            ? `🥤 **Beverages at ${cinemaName}:**\n${lines.join('\n')}`
            : `🥤 **Thức uống lẻ hiện có tại ${cinemaName}:**\n${lines.join('\n')}`,
          movieCard: null,
          movieCards: [],
          quickReplies: [],
          recommendedMovie: '',
        };
      }
    }

    if (entities.concessionSubType === 'POPCORN_ONLY') {
      const popcornItems = concessions.filter(
        (c) =>
          String(c.category || '').toUpperCase() === 'POPCORN' ||
          (/bắp|popcorn/i.test(c.name) && !/combo|nước/i.test(c.name))
      );
      if (popcornItems.length > 0) {
        const lines = popcornItems.map(
          (c) => `- **${c.name}**: ${c.description || c.category} – **${c.priceFormatted}**`
        );
        return {
          reply: isEn
            ? `🍿 **Popcorn Items at ${cinemaName}:**\n${lines.join('\n')}`
            : `🍿 **Bắp rang bơ lẻ hiện có tại ${cinemaName}:**\n${lines.join('\n')}`,
          movieCard: null,
          movieCards: [],
          quickReplies: [],
          recommendedMovie: '',
        };
      }
    }

    const comboLines = concessions.map(
      (c) => `- **${c.name}**: ${c.description || c.category} – **${c.priceFormatted}**`
    );

    return {
      reply: isEn
        ? `🍿 **Concessions & Combos at ${cinemaName}:**\n${comboLines.join('\n')}`
        : `🍿 **Danh sách Combo bắp nước hiện có tại ${cinemaName}:**\n${comboLines.join('\n')}`,
      movieCard: null,
      movieCards: [],
      quickReplies: [],
      recommendedMovie: '',
    };
  }

  // =========================================================================
  // 12. CINEMA_LOCATION (Mục 9.1 Địa chỉ 1 cụm rạp duy nhất & Mục 9.2 Giờ hoạt động)
  // =========================================================================
  if (intent === INTENTS.CINEMA_LOCATION) {
    const subQueries =
      Array.isArray(entities.cinemaSubQueries) && entities.cinemaSubQueries.length > 0
        ? entities.cinemaSubQueries
        : entities.cinemaSubQuery
          ? [entities.cinemaSubQuery]
          : ['ADDRESS'];

    const sections = [];

    if (subQueries.includes('ADDRESS')) {
      sections.push(
        isEn
          ? `📍 **Cinema Location & Contact:**\n• **Cinema:** **${cinemaName}**\n• **Address:** ${primaryCinema.address}\n• **Contact:** Hotline **${cinemaHotline}** | [Support Center](/support) (Open: **${cinemaHours}**)`
          : `📍 **Thông tin rạp chiếu phim:**\n• **Tên rạp:** **${cinemaName}**\n• **Địa chỉ:** ${primaryCinema.address}\n• **Liên hệ:** Hotline **${cinemaHotline}** | [Trung tâm hỗ trợ](/support) (Giờ mở cửa: **${cinemaHours}**)`
      );
    }

    if (subQueries.includes('HOURS') && !subQueries.includes('ADDRESS')) {
      const hourParts = String(cinemaHours)
        .split(/\s*[-–]\s*/)
        .map((s) => s.trim())
        .filter(Boolean);
      const hoursSentenceVi =
        hourParts.length === 2
          ? `Rạp **${cinemaName}** mở cửa từ **${hourParts[0]}** đến **${hourParts[1]}** hằng ngày.`
          : `Rạp **${cinemaName}** mở cửa trong khung giờ **${cinemaHours}** hằng ngày.`;
      const hoursSentenceEn =
        hourParts.length === 2
          ? `**${cinemaName}** is open daily from **${hourParts[0]}** to **${hourParts[1].replace(/sáng/i, 'AM').trim()}**.`
          : `**${cinemaName}** is open daily during **${cinemaHours}**.`;
      sections.push(isEn ? hoursSentenceEn : hoursSentenceVi);
    }

    if (subQueries.includes('AMENITIES')) {
      const roomTypesList = roomSummary?.roomTypes || [];
      const tags = Array.isArray(primaryCinema.tags) ? primaryCinema.tags.filter(Boolean) : [];
      const linesVi = [];
      const linesEn = [];
      if (roomTypesList.length > 0) {
        const rt = roomTypesList.map((t) => `**${t.roomType}** (${t.totalCount})`).join(', ');
        linesVi.push(`🎬 **Phòng chiếu:** ${roomSummary.totalRooms} phòng gồm ${rt}`);
        linesEn.push(`🎬 **Screening rooms:** ${roomSummary.totalRooms} rooms — ${rt}`);
      }
      if (tags.length > 0) {
        linesVi.push(`✨ **Công nghệ nổi bật:** ${tags.join(', ')}`);
        linesEn.push(`✨ **Highlights:** ${tags.join(', ')}`);
      }
      if (concessions.length > 0) {
        linesVi.push(`🍿 **Bắp nước:** ${concessions.length} món/combo tại quầy`);
        linesEn.push(`🍿 **Concessions:** ${concessions.length} items/combos`);
      }
      if (promotions.length > 0) {
        linesVi.push(`🎁 **Ưu đãi:** ${promotions.length} chương trình đang hiệu lực`);
        linesEn.push(`🎁 **Promotions:** ${promotions.length} active offers`);
      }
      if (primaryCinema.parking) {
        linesVi.push(`🅿️ **Gửi xe:** ${primaryCinema.parking}`);
        linesEn.push(`🅿️ **Parking:** ${primaryCinema.parking}`);
      }
      linesVi.push(`🕒 **Giờ mở cửa:** ${cinemaHours}`);
      linesEn.push(`🕒 **Opening hours:** ${cinemaHours}`);
      sections.push(
        isEn
          ? `🌟 **What's special at ${cinemaName}:**\n${linesEn.join('\n')}`
          : `🌟 **Điểm đặc biệt của ${cinemaName}:**\n${linesVi.join('\n')}`
      );
    }

    return {
      reply: sections.join('\n\n'),
      movieCard: null,
      movieCards: [],
      quickReplies: [],
      recommendedMovie: '',
    };
  }

  // =========================================================================
  // 13. PAYMENT_SUPPORT (Hỗ trợ phương thức thanh toán & sự cố thanh toán thất bại)
  // =========================================================================
  if (intent === INTENTS.PAYMENT_SUPPORT) {
    return {
      reply: isEn
        ? `💳 **Payment Support at ${cinemaName}:**\n• **Accepted methods:** **VNPAY-QR**, **MoMo**, **ATM / Visa / Mastercard**.\n• **If payment failed or was charged without receiving a ticket:** Seats are automatically released if the transaction fails; please check [My Tickets ➔](/my-tickets) first, or submit your transaction ID via [Support Center ➔](/support) / Hotline **${cinemaHotline}** for immediate verification.`
        : `💳 **Hỗ trợ Thanh toán tại ${cinemaName}:**\n• **Phương thức hỗ trợ:** **VNPAY-QR**, Ví **MoMo**, và Thẻ ngân hàng **ATM / Visa / Mastercard**.\n• **Trường hợp thanh toán thất bại hoặc bị trừ tiền chưa nhận vé:** Nếu giao dịch lỗi, hệ thống không ghi nhận đơn và tự giải phóng ghế; nếu tài khoản đã bị trừ tiền, bạn kiểm tra mục [Vé của tôi ➔](/my-tickets) hoặc gửi mã giao dịch tại [Trung tâm Hỗ trợ ➔](/support) / Hotline **${cinemaHotline}** để nhân viên đối soát ngay.`,
      movieCard: null,
      movieCards: [],
      quickReplies: [],
      recommendedMovie: '',
    };
  }

  // =========================================================================
  // 13b. CUSTOMER_SUPPORT (Mục 9.3 Đi trễ 15p, 9.4 Quên điện thoại, 9.5 Gặp nhân viên, Đồ ăn ngoài...)
  // =========================================================================
  if (intent === INTENTS.CUSTOMER_SUPPORT) {
    // 9.3: Khách đến trễ 15 phút
    if (entities.policySubType === 'LATE_ARRIVAL') {
      return {
        reply: isEn
          ? `🕒 **Late Arrival Policy at ${cinemaName}:**\n• **Entry allowed:** **Yes** — if you arrive 15 minutes late while the screening is still in progress and hold a valid ticket QR code, you are still allowed into the auditorium.\n• **Conditions:** Present your valid ticket at check-in, silence your phone, dim your screen, and enter quietly (note: missed opening scenes cannot be replayed and started tickets cannot be refunded/exchanged).\n• **Staff assistance:** Please ask the ticket usher at the auditorium door to guide you safely to your assigned seat with a flashlight.`
          : `🕒 **Chính sách vào rạp khi đến trễ tại ${cinemaName}:**\n• **Có được vào xem không:** **Có** — theo quy định hiện hành của rạp, khi đến trễ 15 phút (suất chiếu vẫn đang diễn ra) và có mã vé QR hợp lệ, bạn vẫn được vào phòng chiếu.\n• **Điều kiện áp dụng:** Xuất trình vé hợp lệ tại quầy soát vé, chuyển điện thoại sang chế độ im lặng, giảm độ sáng màn hình và di chuyển trật tự *(lưu ý vé của suất đã bắt đầu chiếu không áp dụng đổi/hoàn)*.\n• **Hỗ trợ từ nhân viên:** Bạn vui lòng liên hệ nhân viên soát vé ngay cửa phòng chiếu để được hỗ trợ dùng đèn pin chuyên dụng dẫn vào đúng vị trí ghế đã đặt, tránh ảnh hưởng các khán giả khác.`,
        movieCard: null,
        movieCards: [],
        quickReplies: [],
        recommendedMovie: '',
      };
    }

    // 9.4: Khách để quên điện thoại / tài sản trong phòng chiếu
    if (entities.policySubType === 'LOST_ITEM') {
      return {
        reply: isEn
          ? `📱 **Lost Property Assistance at ${cinemaName}:**\nPlease stay calm and follow these steps so our team can check right away:\n1. **Movie title:** Note the exact movie you watched.\n2. **Showtime & Room:** Provide the screening date/time, auditorium name, and your seat number(s).\n3. **Item description:** Describe your phone (brand/model, color, phone case, lock screen).\n4. **Contact Support immediately:** Reach our Customer Service counter at **${primaryCinema.address}**, call Hotline **${cinemaHotline}**, or submit a ticket at [Support Center ➔](/support).\n5. **Staff inspection:** Our floor staff will inspect the auditorium and Lost & Found log and contact you as soon as verification is complete *(we cannot confirm an item is found until verified by on-site staff)*.`
          : `📱 **Hướng dẫn xử lý khi để quên điện thoại / tài sản trong phòng chiếu:**\nBạn hãy giữ bình tĩnh và thực hiện theo 5 bước sau để rạp hỗ trợ kiểm tra nhanh nhất:\n1. **Cung cấp tên bộ phim** bạn vừa xem.\n2. **Cung cấp suất chiếu (ngày, giờ chiếu) và phòng chiếu** *(kèm vị trí ghế ngồi nếu nhớ)*.\n3. **Mô tả đặc điểm điện thoại** (dòng máy, màu sắc, loại ốp lưng, đặc điểm nhận dạng...).\n4. **Liên hệ ngay bộ phận hỗ trợ:** Quầy Chăm sóc khách hàng tại **${primaryCinema.address}**, gọi Hotline **${cinemaHotline}**, hoặc gửi phiếu báo thất lạc tại [Trung tâm Hỗ trợ ➔](/support).\n5. **Nhân viên kiểm tra thực tế:** Bộ phận giám sát phòng chiếu sẽ trực tiếp kiểm tra khu vực ghế ngồi & kho đồ thất lạc, sau đó phản hồi kết quả xác nhận chính thức cho bạn.`,
        movieCard: null,
        movieCards: [],
        quickReplies: [],
        recommendedMovie: '',
      };
    }

    // Sự cố không tra cứu được vé đã đặt -> hướng dẫn tự kiểm tra + lựa chọn CSKH
    if (entities.policySubType === 'BOOKING_LOOKUP_ISSUE') {
      if (/gap.*nhan vien|nhan vien.*ho tro|speak to.*staff/.test(question)) return {
        reply: isEn ? 'Please hold off on paying again. Our team can check the transaction: ' + buildCskhButton('en')
          : 'Nếu đã bị trừ tiền mà chưa thấy vé, mình hiểu vì sao bạn muốn gặp nhân viên. Bạn khoan thanh toán lại nhé. Nhân viên có thể kiểm tra giao dịch cho bạn ở đây: ' + buildCskhButton('vi'),
      };
      return {
        reply: isEn
          ? `Sorry about the trouble finding your ticket. Please try:\n1. Sign in with the **same account** used to book ([Sign in ➔](/login)).\n2. Open [My Tickets ➔](/my-tickets) to see your QR codes.\n3. Check the booking confirmation email.\n\nIf you still can't find it, our staff can verify it for you:\n\n${buildCskhButton('en')}`
          : `Đã thanh toán mà chưa thấy vé có thể khiến bạn lo lắng. Bạn khoan thanh toán lại nhé. Bạn thử giúp mình:\n1. Đăng nhập **đúng tài khoản** đã dùng để đặt vé ([Đăng nhập ➔](/login)).\n2. Mở mục [Vé của tôi ➔](/my-tickets) để xem mã QR.\n3. Kiểm tra email xác nhận đặt vé.\n\nNếu vẫn không thấy vé, nhân viên chăm sóc khách hàng sẽ kiểm tra trực tiếp cho bạn:\n\n${buildCskhButton('vi')}`,
        movieCard: null,
        movieCards: [],
        quickReplies: [],
        recommendedMovie: '',
      };
    }

    // 9.5: Gặp / Chat với nhân viên hỗ trợ (khách chủ động yêu cầu -> luôn hiển thị nút CSKH + link /support)
    if (entities.policySubType === 'LIVE_AGENT') {
      const hotline = cinemas.find(cinema => cinema.name === primaryCinema.name)?.hotline;
      const options = isEn
        ? [buildCskhButton('en'), '[Support Center](/support)', hotline && 'Hotline: ' + hotline]
        : [buildCskhButton('vi'), '[Trung tâm Hỗ trợ](/support)', hotline && 'Hotline: ' + hotline];
      return {
        reply: (isEn ? 'You can chat with our cinema staff here:' : 'Bạn có thể nhắn nhân viên rạp tại đây:') +
          '\n\n' + options.filter(Boolean).join(' · '),
        movieCard: null,
        movieCards: [],
        quickReplies: [],
        recommendedMovie: '',
      };
    }

    if (entities.policySubType === 'OUTSIDE_FOOD') {
      return {
        reply: isEn
          ? `🍿 **Outside Food & Drink Policy:** **${cinemaName}** does not allow outside food or beverages inside the screening rooms to maintain cleanliness and comfort.`
          : `🍿 **Quy định đồ ăn ngoài:** Để đảm bảo vệ sinh và không gian chung trong phòng chiếu, **${cinemaName}** **không cho phép mang đồ ăn và thức uống từ bên ngoài** vào rạp.`,
        movieCard: null,
        movieCards: [],
        quickReplies: [],
        recommendedMovie: '',
      };
    }

    if (entities.policySubType === 'LOST_TICKET') {
      return {
        reply: isEn
          ? `🎟️ **Lost Ticket QR Code:** Sign in and open [My Tickets ➔](/my-tickets) to view your QR code, or contact Hotline **${cinemaHotline}** / [Support Center ➔](/support).`
          : `🎟️ **Lấy lại mã vé QR:** Bạn đăng nhập tài khoản và mở mục [Vé của tôi ➔](/my-tickets) để xem lại mã QR, hoặc liên hệ Hotline **${cinemaHotline}** / [Trang Hỗ trợ ➔](/support).`,
        movieCard: null,
        movieCards: [],
        quickReplies: [],
        recommendedMovie: '',
      };
    }

    if (entities.policySubType === 'ACCOUNT') {
      return {
        reply: isEn
          ? `👤 **Account Support:** Manage sign-in, registration, or password reset via OTP at [Sign In / Register ➔](/auth), or contact [Support Center ➔](/support) / Hotline **${cinemaHotline}**.`
          : `👤 **Hỗ trợ Tài khoản:** Bạn có thể đăng nhập, đăng ký hoặc khôi phục mật khẩu qua OTP tại [Trang Đăng nhập / Đăng ký ➔](/auth), hoặc gửi yêu cầu tại [Trung tâm Hỗ trợ ➔](/support).`,
        movieCard: null,
        movieCards: [],
        quickReplies: [],
        recommendedMovie: '',
      };
    }

    return {
      reply: isEn
        ? `🎧 **${cinemaName} Customer Support:**\n• 📞 **Hotline:** **${cinemaHotline}** (${cinemaHours})\n• 👉 [Open Support Center ➔](/support)`
        : `🎧 **Chăm sóc Khách hàng ${cinemaName}:**\n• 📞 **Hotline:** **${cinemaHotline}** (${cinemaHours})\n• 👉 [Mở Trung tâm Hỗ trợ & Gửi phiếu ➔](/support)`,
      movieCard: null,
      movieCards: [],
      quickReplies: [],
      recommendedMovie: '',
    };
  }

  // =========================================================================
  // 14. UNKNOWN / CÂU HỎI CHƯA RÕ NGHĨA (Hỏi lại ngắn gọn phần thông tin còn thiếu)
  // =========================================================================
  if (/\b(ăn\s+gì|đói\s+bụng|muốn\s+ăn|đồ\s+ăn|hungry|snacks?|food\s+at\s+cinema)\b/i.test(lower)) {
    return {
      reply: isEn
        ? `At **${cinemaName}**, we serve fresh **Popcorn & Drink Combos** at the Concessions counter. Would you like to see the full combo list or combos for 2 people?`
        : `Tại **${cinemaName}** có phục vụ các gói **Combo Bắp Rang Bơ và Nước ngọt** tại quầy Concessions. Bạn muốn xem danh sách combo chung hay combo dành cho 2 người ạ?`,
      movieCard: null,
      movieCards: [],
      quickReplies: [],
      recommendedMovie: '',
    };
  }

  const isCinemaBusinessNeedHelp =
    /\b(vé|đặt\s*vé|thanh\s*toán|hoàn|đổi|lỗi|sự\s*cố|tài\s*khoản|mã\s*vé|rạp|phim|suất|ghế|ticket|book|pay|refund|exchange|error|issue|account|cinema|movie|seat|support)\b/i.test(
      lower
    );

  if (/\b(ghe|seats?)\b/.test(question)) return {reply:isEn ? 'Which showtime or seat number would you like me to check?' : 'Bạn muốn kiểm tra suất nào? Nếu đang xem sơ đồ ghế, bạn có thể gửi số ghế, chẳng hạn F5.'};
  if (isCinemaBusinessNeedHelp) {
    return {
      reply: isEn
        ? `I'm not quite sure what specific details you need yet. Could you clarify the **movie, showtime, or booking issue**? Or if you need further assistance, you can contact our customer support staff:\n\n${buildCskhButton('en')}`
        : `Mình chưa rõ hết thông tin bạn cần kiểm tra. Bạn có thể nói rõ hơn về **tên phim, suất chiếu hoặc vấn đề đặt vé** không? Nếu cần hỗ trợ thêm, bạn cũng có thể liên hệ trực tiếp với nhân viên chăm sóc khách hàng nhé:\n\n${buildCskhButton('vi')}`,
      movieCard: null,
      movieCards: [],
      quickReplies: [],
      recommendedMovie: '',
    };
  }

  return {
    reply: isEn
      ? `What would you like to check?`
      : `Bạn muốn mình giúp gì cho buổi đi rạp?`,
    movieCard: null,
    movieCards: [],
    quickReplies: [],
    recommendedMovie: '',
  };
};
