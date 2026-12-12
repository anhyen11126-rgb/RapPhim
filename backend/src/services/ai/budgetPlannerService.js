import { removeVietnameseTones } from './intentService.js';
import { calculateTicketQuote, formatVND } from './pricingService.js';
import {
  isSeatAvailableAt,
  findContiguousAvailableSeats,
  buildValidBookingLink,
} from './cinemaContextService.js';
import { filterShowtimesByEntities, buildSafeMovieCard } from './responseBuilder.js';
import { SEAT_GRID_CONFIG } from '../../utils/roomLayoutConfig.js';
import { budgetedAmount, budgetScopeLabel } from './quoteBudget.js';
import { matchesGenre } from './moviePreferences.js';

const MAX_BUDGET_HEADCOUNT = 8;

const normalizeSeatCode = (raw = '') => {
  const trimmed = String(raw || '').trim().toUpperCase();
  const match = trimmed.match(/^([A-Z])0*(\d+)$/);
  return match ? `${match[1]}${parseInt(match[2], 10)}` : trimmed;
};

const movieMatchesGenres = (movie, genres = []) => {
  if (!Array.isArray(genres) || genres.length === 0) return true;
  return genres.some(genre => matchesGenre(movie, genre));
};

/**
 * Xây dựng dữ liệu Mini Seat Map gọn từ danh sách ghế thực tế của suất chiếu.
 * Không tự bịa ghế khi `rawSeats` rỗng.
 */
export const buildMiniSeatMapData = (rawSeats = [], suggestedSeats = [], nowDate = new Date()) => {
  if (!Array.isArray(rawSeats) || rawSeats.length === 0) {
    return null;
  }

  const suggestedSet = new Set(suggestedSeats.map(normalizeSeatCode));
  const rowMap = new Map();
  let maxCol = 0;

  for (const seat of rawSeats) {
    const code = normalizeSeatCode(seat?.seatNumber || `${seat?.row || ''}${seat?.col || ''}`);
    const row = String(seat?.row || code.match(/^[A-Z]+/)?.[0] || '').toUpperCase();
    const col = Number.isFinite(Number(seat?.col)) && Number(seat.col) > 0
      ? Number(seat.col)
      : Number(code.replace(/^[A-Z]+/, ''));

    if (!row || !Number.isFinite(col) || col <= 0) continue;
    if (col > maxCol) maxCol = col;

    let status = 'BOOKED';
    if (suggestedSet.has(code)) {
      status = 'SUGGESTED';
    } else if (isSeatAvailableAt(seat, nowDate)) {
      status = 'AVAILABLE';
    } else if (String(seat?.status || '').toUpperCase() === 'HOLDING') {
      status = 'HOLDING';
    }

    const type = String(seat?.type || 'STANDARD').toUpperCase() === 'VIP' ? 'VIP' : 'STANDARD';

    if (!rowMap.has(row)) rowMap.set(row, []);
    rowMap.get(row).push({
      code,
      col,
      type,
      status,
    });
  }

  const rows = [...rowMap.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([row, seats]) => ({
      row,
      seats: seats.sort((a, b) => a.col - b.col),
    }));

  if (rows.length === 0) return null;

  const aisleAfterCol = maxCol >= 11 ? SEAT_GRID_CONFIG.aisleAfterCol : null;

  return {
    rows,
    maxCol,
    aisleAfterCol,
    totalSeats: rawSeats.length,
  };
};

/**
 * Chọn combo bắp nước thực tế tốt nhất nằm trong phần ngân sách còn lại.
 */
const pickBestComboWithinRemaining = (concessions = [], remainingBudget = 0) => {
  if (!Array.isArray(concessions) || concessions.length === 0 || remainingBudget <= 0) {
    return null;
  }

  const affordable = concessions
    .filter((c) => c && Number.isFinite(Number(c.price)) && Number(c.price) > 0 && Number(c.price) <= remainingBudget)
    .sort((a, b) => Number(a.price) - Number(b.price));

  if (affordable.length === 0) return null;
  const best = affordable[0];
  return {
    _id: String(best._id || ''),
    name: best.name,
    price: Number(best.price),
    priceFormatted: formatVND(best.price),
    description: best.description || '',
  };
};

/**
 * Đánh giá các ứng viên suất chiếu + ghế liền + combo theo đúng giá từ pricingService.
 */
const evaluateShowtimeCandidate = ({
  movie,
  showtime,
  headcount,
  budget,
  budgetScope,
  seatPref,
  concessions,
  comboQuantity,
  nowDate,
}) => {
  if (showtime?.isRoomUnavailable || showtime?.bookingLink === null) return null;
  const bookingLink = buildValidBookingLink(showtime, movie._id, nowDate);
  if (!bookingLink) return null;

  const rawSeats = Array.isArray(showtime.rawSeats) ? showtime.rawSeats : [];
  if (rawSeats.length === 0) return null;

  const tiersToTry = seatPref === 'VIP'
    ? ['VIP', 'STANDARD']
    : seatPref === 'STANDARD'
      ? ['STANDARD']
      : ['STANDARD', 'VIP'];

  const options = [];

  for (const tier of tiersToTry) {
    const blocks = findContiguousAvailableSeats(rawSeats, headcount, nowDate, tier);
    if (!blocks || blocks.length === 0) continue;

    const quote = calculateTicketQuote(showtime, headcount, tier);
    if (!quote.hasValidPrice || !Number.isFinite(quote.totalPrice)) continue;

    const suggestedSeats = blocks[0].map(normalizeSeatCode);
    const ticketTotal = quote.totalPrice;
    const remainingAfterTickets = budgetScope === 'TICKETS' ? Infinity : budget - budgetedAmount(budgetScope, ticketTotal, 0);
    const combo = comboQuantity ? pickBestComboWithinRemaining(concessions.filter(c => c.stock == null || c.stock >= comboQuantity), remainingAfterTickets / comboQuantity) : null;
    if (combo) combo.quantity = comboQuantity;
    const comboPrice = combo ? combo.price * combo.quantity : 0;
    const totalCost = ticketTotal + comboPrice;
    const spentWithinScope = budgetedAmount(budgetScope, ticketTotal, comboPrice);
    const remainingBudget = budget - spentWithinScope;
    const withinBudget = spentWithinScope <= budget;

    options.push({
      movie,
      showtime,
      bookingLink,
      seatType: tier,
      seatPrefRelaxed: Boolean(seatPref && seatPref !== tier),
      suggestedSeats,
      unitPrice: quote.unitPrice,
      ticketTotal,
      combo,
      totalCost,
      remainingBudget,
      withinBudget,
      rating: Number(movie.rating) || 0,
    });
  }

  if (options.length === 0) return null;

  // Chọn phương án tốt nhất cho suất này
  options.sort((a, b) => {
    if (a.withinBudget !== b.withinBudget) return a.withinBudget ? -1 : 1;
    if (a.withinBudget && b.withinBudget) {
      // Ưu tiên đúng hạng ghế khách chọn
      // Ưu tiên có kèm combo trong ngân sách
      if (Boolean(a.combo) !== Boolean(b.combo)) return a.combo ? -1 : 1;
      if (a.seatPrefRelaxed !== b.seatPrefRelaxed) return a.seatPrefRelaxed ? 1 : -1;
      return a.totalCost - b.totalCost;
    }
    // Nếu đều vượt ngân sách -> chọn gói tiết kiệm nhất
    return a.totalCost - b.totalCost;
  });

  return options[0];
};

/**
 * Lập kế hoạch xem phim thông minh theo ngân sách (Smart Budget Planner + Mini Seat Map).
 * Hoàn toàn tính toán từ dữ liệu thật (pricingService + findContiguousAvailableSeats + concessions).
 */
export const buildBudgetPlan = ({
  entities = {},
  contextData = {},
  userMessage = '',
  previousSelection = {},
  nowDate = new Date(),
  language = 'vi',
  needSeatDetails,
}) => {
  const isEn = language === 'en';
  const plan = entities.budgetPlan || {};
  if (plan.unclearScope) {
    return { reply: isEn ? 'Is that the total budget or the amount per person?' : 'Số tiền này là ngân sách cả nhóm hay cho mỗi người?', richCard: null };
  }
  const rawHeadcount = Number(plan.headcount || entities.ticketQuantity);
  if (!Number.isInteger(rawHeadcount) || rawHeadcount < 1 || rawHeadcount > MAX_BUDGET_HEADCOUNT) {
    return { reply: isEn ? "How many guests? I can check groups of 1–8." : "Nhóm mình có bao nhiêu người? Mình có thể kiểm tra từ 1 đến 8 người.", richCard: null };
  }
  const headcount = rawHeadcount;
  let budget = Number.isFinite(Number(plan.budget)) && Number(plan.budget) > 0 ? Math.round(Number(plan.budget) * (plan.perPerson ? headcount : 1)) : null;
  if (plan.cheaper && !budget) {
    const movie = contextData.movies?.find(m => String(m._id) === previousSelection.activeMovieId);
    const slot = movie?.showtimes?.find(s => s.showtimeId === previousSelection.activeShowtimeId);
    const baseline = calculateTicketQuote(slot, headcount, previousSelection.lastSuggestedSeatType || 'STANDARD');
    if (baseline.hasValidPrice) budget = baseline.totalPrice - 1;
  }
  const seatPref = plan.seatPref === 'VIP' || plan.seatPref === 'STANDARD' ? plan.seatPref : null;
  const dateFilter = plan.date || entities.dateFilter || null;
  const timeSlot = plan.timeSlot || entities.timeFilter || null;
  const genres = Array.isArray(plan.genres) && plan.genres.length > 0 ? plan.genres : (entities.genres || []);

  // 1. Nếu khách hỏi tối ưu chi phí nhưng chưa nêu mức ngân sách cụ thể
  if (!budget) {
    return {
      reply: isEn
        ? `I can build an optimal movie + adjacent seats + combo plan for **${headcount} guest(s)**! Please tell me your approximate budget (e.g., **300k**, **500k**) and preferred time or genre.`
        : `Mình có thể gợi ý gói xem phim + ghế liền + combo tối ưu cho **${headcount} người**! Bạn cho mình biết **ngân sách dự kiến** (ví dụ: **300k**, **500k**) và khung giờ hoặc thể loại mong muốn nhé.`,
      richCard: null,
      movieCard: null,
      movieCards: [],
      quickReplies: isEn
        ? [
            { label: '2 guests • 300k tonight', query: 'Budget 300k for 2 people tonight' },
            { label: '2 guests • 500k VIP', query: 'Budget 500k for 2 people VIP seats' },
            { label: '4 guests • 700k', query: 'Budget 700k for 4 people' },
          ]
        : [
            { label: '2 người • 300k tối nay', query: '2 người ngân sách 300k tối nay' },
            { label: '2 người • 500k ghế VIP', query: '2 người ngân sách 500k ghế VIP' },
            { label: '4 người • 700k', query: '4 người ngân sách 700k' },
          ],
      recommendedMovie: '',
    };
  }

  const movies = Array.isArray(contextData.movies) ? contextData.movies : [];
  let concessions = (contextData.concessions || []).filter(item =>
    item?.category === 'COMBO' && item.isActive !== false && (item.stock == null || item.stock > 0));
  if (plan.comboQuantity) {
    const query = removeVietnameseTones(userMessage);
    const named = concessions.filter(c => c.name && query.includes(removeVietnameseTones(c.name)));
    if (named.length > 1 || /caramel/.test(query)) {
      return { reply: isEn ? 'Please confirm each combo, quantity and flavor at checkout.' : 'Bạn xác nhận từng loại combo, số lượng và giá theo vị tại checkout nhé.', richCard: null };
    }
    if (named.length === 1) {
      concessions = named;
    } else if (plan.comboId) {
      concessions = concessions.filter(combo => String(combo._id) === plan.comboId);
    }
  }

  // Tập phim có suất chiếu hợp lệ đang mở bán
  const collectCandidates = ({ useMovie, useGenre, useDate, useTime, onlyShowtimeId }) => {
    const targetMovies = movies.filter((m) => {
      if (entities.excludedMovieIds?.includes(String(m._id))) return false;
      if (useMovie && entities.matchedMovie && String(m._id) !== String(entities.matchedMovie._id)) {
        return false;
      }
      if (useGenre && !movieMatchesGenres(m, genres)) {
        return false;
      }
      return Array.isArray(m.showtimes) && m.showtimes.length > 0;
    });

    const filterObj = {
      dateFilter: useDate ? dateFilter : null,
      timeFilter: useTime ? timeSlot : null,
      format: entities.format || null,
    };

    const eligible = [];
    for (const movie of targetMovies) {
      const slots = filterShowtimesByEntities(movie.showtimes || [], filterObj).filter(
        (s) => (!plan.selectedShowtimeId || s.showtimeId === plan.selectedShowtimeId) &&
          (!onlyShowtimeId || s.showtimeId === onlyShowtimeId) &&
          s.showtimeId !== plan.excludeShowtimeId &&
          (!plan.laterThan || Date.parse(s.startTime) > Date.parse(plan.laterThan)) &&
          (!plan.afterTime || s.time > plan.afterTime) &&
          (!plan.roomType || (s.roomType || s.roomTypeLabel || '').toUpperCase().includes(plan.roomType)) &&
          !s.isRoomUnavailable && s.bookingLink && Number(s.availableSeats) >= headcount
      );
      for (const showtime of slots) eligible.push({movie,showtime});
    }
    needSeatDetails?.(eligible.map(({showtime})=>showtime));
    const evaluated = [];
    for (const {movie,showtime} of eligible) {
      const candidate = evaluateShowtimeCandidate({
        movie,
        showtime,
        headcount,
        budget: plan.budgetExclusive ? budget - 1 : budget,
        budgetScope: plan.budgetScope,
        seatPref,
        concessions,
        comboQuantity: plan.comboQuantity || 0,
        nowDate,
      });
      if (candidate) evaluated.push(candidate);
    }
    return evaluated;
  };

  // Thử lọc chặt trước, nếu không có thì nới từng điều kiện và ghi nhận rõ đã nới gì
  const relaxedNotes = [];
  let candidates = collectCandidates({ useMovie: true, useGenre: true, useDate: true, useTime: true });

  if (!candidates.length && genres.length && (plan.comboQuantity || plan.requireGenre)) {
    return {reply: 'Mình chưa tìm được suất ' + genres.join(', ') + ' cho ' + headcount +
      (plan.comboQuantity ? ' người kèm combo trong ' : ' người trong ') + formatVND(budget) +
      '. Bạn muốn giữ ngân sách và xem thể loại khác, hay giữ thể loại để tìm ngày khác?', richCard:null};
  }
  if (candidates.length === 0 && genres.length > 0 && !entities.matchedMovie) {
    candidates = collectCandidates({ useMovie: true, useGenre: false, useDate: true, useTime: true });
    if (candidates.length > 0) {
      relaxedNotes.push(
        isEn
          ? `Expanded genre beyond "${genres.join(', ')}" to other currently showing movies`
          : `Nếu bạn muốn mở rộng thể loại ngoài "${genres.join(', ')}", đây là lựa chọn khác`
      );
    }
  }

  // 2. Nếu hoàn toàn không có suất chiếu / không có đủ ghế liền phù hợp
  let alternativeReply = null;
  const fitsRequest = c => c.withinBudget && (plan.seatPreferred || !c.seatPrefRelaxed) && (!plan.comboQuantity || c.combo);
  if (plan.requireExactOption && !candidates.some(fitsRequest)) {
    return { reply: isEn ? 'That option no longer meets your requirements.' :
      'Phương án đó hiện không còn đáp ứng đủ điều kiện bạn đã chọn.', richCard: null };
  }
  if (plan.confirmShowtimeId || (!plan.noScheduleRelaxation && !candidates.some(fitsRequest) && (timeSlot || dateFilter))) {
    const proposals = plan.confirmShowtimeId
      ? collectCandidates({useMovie:true,useGenre:true,useDate:false,useTime:false,onlyShowtimeId:plan.confirmShowtimeId})
      : [...collectCandidates({useMovie:true,useGenre:true,useDate:true,useTime:false}),
         ...collectCandidates({useMovie:true,useGenre:true,useDate:false,useTime:true})];
    const option = proposals.find(fitsRequest);
    if (option) {
      const sameDate = filterShowtimesByEntities([option.showtime], {dateFilter}).length > 0;
      const change = sameDate ? (isEn ? 'change the time' : 'đổi giờ') : (isEn ? 'change the day' : 'đổi ngày');
      const slot = option.showtime.time + ' (' + option.showtime.date + ')';
      const seats = option.suggestedSeats.join(', ');
      const combo = option.combo ? ' + ' + option.combo.quantity + ' × ' + option.combo.name + ' (' + formatVND(option.combo.price) + ')' : '';
      const price = headcount + ' × ' + formatVND(option.unitPrice) + combo + ' = ' + formatVND(option.totalCost);
      const alreadyOffered = previousSelection.budgetPlan?.proposedShowtimeId === option.showtime.showtimeId;
      const intro = plan.confirmShowtimeId ? '' : alreadyOffered
        ? (isEn ? 'The option still within budget is ' : 'Phương án còn đủ ghế trong ngân sách là ')
        : (isEn ? 'If you can ' : 'Nếu bạn có thể ') + change + ', ';
      const reply = intro + option.movie.title + ' · ' + slot + ' · ' + option.showtime.roomName +
        (isEn ? ' has adjacent seats ' : ' còn ghế liền nhau ') + seats + '. ' + price + '.';
      alternativeReply = {reply: reply + (plan.confirmShowtimeId || alreadyOffered ? '' : isEn ? ' Would that suit you?' : ' Bạn thấy suất này có phù hợp không?'), proposedShowtimeId:option.showtime.showtimeId,richCard:null};
      if (!candidates.length || plan.confirmShowtimeId || alreadyOffered) return alternativeReply;
    }
    if (plan.confirmShowtimeId) return {reply:isEn ? 'That package is no longer available within your budget.' : 'Suất đó hiện không còn đủ ghế liền nhau và combo trong ngân sách bạn đã chọn.',richCard:null};
  }
  if (candidates.length === 0 && (dateFilter || timeSlot)) {
    const hasListedSlot = movies.some(movie => (!entities.matchedMovie || String(movie._id) === String(entities.matchedMovie._id)) &&
      filterShowtimesByEntities(movie.showtimes || [], { dateFilter, timeFilter: timeSlot }).some(slot => slot.bookingLink));
    if (plan.noScheduleRelaxation && !hasListedSlot) {
      const label = dateFilter?.displayDate || dateFilter?.dateKey?.split('-').reverse().join('/');
      return { reply: isEn ? `I couldn’t verify an eligible screening${label ? ' on ' + label : ''} in your requested time window.` :
        `Mình chưa thấy suất mở bán phù hợp${label ? ' vào ngày ' + label : ''} trong khung giờ bạn chọn.`, richCard: null };
    }
    return {reply: isEn ? 'There is no verified package matching that date and time. Would you like another time?' :
      'Mình chưa tìm thấy suất đúng ngày và giờ bạn chọn có đủ ghế liền nhau cho ' + headcount + ' người. Bạn muốn xem khung giờ khác không?', richCard:null};
  }
  if (candidates.length === 0) {
    return {
      reply: isEn
        ? `Sorry, I couldn't find an open showtime with **${headcount} adjacent available seats** right now. You can try a different date, fewer seats, or browse current showtimes.`
        : `Xin lỗi, hiện chưa tìm thấy suất chiếu đang mở bán nào còn đủ **${headcount} ghế liền nhau** phù hợp với yêu cầu của bạn. Bạn có thể thử đổi ngày, đổi số lượng ghế hoặc xem danh sách suất chiếu đang mở bán nhé!`,
      richCard: null,
      movieCard: null,
      movieCards: [],
      quickReplies: isEn
        ? [{ label: 'Movies showing today', query: 'What movies are showing today?' }]
        : [{ label: 'Phim đang chiếu hôm nay', query: 'Hôm nay có phim gì chiếu?' }],
      recommendedMovie: '',
    };
  }

  // 3. Sắp xếp ứng viên tối ưu nhất
  candidates.sort((a, b) => {
    if (a.withinBudget !== b.withinBudget) return a.withinBudget ? -1 : 1;
    if (a.withinBudget && b.withinBudget) {
      if (a.seatPrefRelaxed !== b.seatPrefRelaxed) return a.seatPrefRelaxed ? 1 : -1;
      if (Boolean(a.combo) !== Boolean(b.combo)) return a.combo ? -1 : 1;
      if (b.rating !== a.rating) return b.rating - a.rating;
      return a.totalCost - b.totalCost;
    }
    return a.totalCost - b.totalCost;
  });

  const eligible = candidates.filter(fitsRequest);
  if (plan.preferEarlierClock) eligible.sort((a, b) => a.showtime.dayMinutes - b.showtime.dayMinutes);
  const best = plan.laterThan || plan.afterTime || (!timeSlot && !dateFilter && !plan.cheaper)
    ? eligible.sort((a, b) => Date.parse(a.showtime.startTime) - Date.parse(b.showtime.startTime))[0]
    : eligible[0];
  if (!best) {
    if (alternativeReply) return alternativeReply;
    const lowest = candidates.find(candidate => !candidate.seatPrefRelaxed && (!plan.comboQuantity || candidate.combo));
    const detail = lowest && !lowest.withinBudget
      ? (isEn ? ' The lowest verified total is ' : ' Tổng thấp nhất kiểm tra được là ') + formatVND(lowest.totalCost) + '.'
      : '';
    return {
      reply: isEn
        ? 'I couldn’t find a package meeting those conditions within ' + formatVND(budget) + '.' + detail + ' Which condition would you like to change?'
        : 'Mình chưa tìm được gói đủ điều kiện trong ngân sách ' + formatVND(budget) + '.' + detail + ' Bạn muốn đổi điều kiện nào?',
      richCard: null, movieCard: null, movieCards: [],
    };
  }

  const miniSeatMap = buildMiniSeatMapData(best.showtime.rawSeats, best.suggestedSeats, nowDate);
  const disclaimers = isEn
    ? [
        'Combo is selected at the checkout step (not pre-selected).',
        'Suggested seats reflect current availability and may change before checkout.',
      ]
    : [
        'Combo bắp nước sẽ được chọn ở bước thanh toán (không tự động thêm sẵn).',
        'Ghế gợi ý theo tình trạng hiện tại và có thể thay đổi trước khi thanh toán.',
      ];

  const richCard = {
    type: 'BUDGET_PLAN',
    withinBudget: best.withinBudget,
    budget,
    budgetScope: plan.budgetScope || 'TOTAL',
    budgetFormatted: formatVND(budget),
    headcount,
    movie: {
      movieId: String(best.movie._id),
      title: best.movie.title,
      genre: best.movie.genre || '',
      ageRating: best.movie.ageRating || 'P',
      rating: best.movie.rating ?? null,
      poster: best.movie.posterUrl || '',
    },
    showtime: {
      showtimeId: String(best.showtime.showtimeId),
      time: best.showtime.time,
      date: best.showtime.date,
      dateKey: best.showtime.dateKey,
      relativeDayLabel: best.showtime.relativeDayLabel || '',
      roomName: best.showtime.roomName,
      format: best.showtime.format || '2D',
      availableSeats: best.showtime.availableSeats,
    },
    seats: {
      suggested: best.suggestedSeats,
      seatType: best.seatType,
      unitPrice: best.unitPrice,
      unitPriceFormatted: formatVND(best.unitPrice),
      total: best.ticketTotal,
      totalFormatted: formatVND(best.ticketTotal),
    },
    combo: best.combo,
    totalCost: best.totalCost,
    totalCostFormatted: formatVND(best.totalCost),
    remainingBudget: best.remainingBudget,
    remainingBudgetFormatted: formatVND(Math.abs(best.remainingBudget)),
    relaxedNotes,
    disclaimers,
    miniSeatMap,
    bookingLink: best.bookingLink,
    ctaLabel: isEn ? 'Continue to seat selection' : 'Tiếp tục chọn vé',
  };

  // Tạo câu trả lời văn bản ngắn gọn, trung thực, khớp 100% số liệu trong richCard
  const relaxText =
    relaxedNotes.length > 0
      ? `\n\nℹ️ *${relaxedNotes.join(' • ')}*`
      : '';

  const comboLine = best.combo
    ? isEn
      ? `- 🍿 **Suggested combo:** ${best.combo.quantity} × ${best.combo.name} (${best.combo.priceFormatted}) *(selected at checkout)*`
      : `Combo: ${best.combo.quantity} × ${best.combo.name} (${best.combo.priceFormatted}) *(chọn ở bước thanh toán)*`
    : isEn
      ? `- 🍿 **Combo:** Not included to stay closest to your budget`
      : `- 🍿 **Combo:** Không kèm combo để tối ưu ngân sách`;

  const statusLine = isEn
    ? '**Total estimate:** ' + richCard.totalCostFormatted + ' (remaining ' + richCard.remainingBudgetFormatted +
      ' for ' + (plan.budgetScope === 'TICKETS' ? 'tickets' : plan.budgetScope === 'CONCESSIONS' ? 'concessions' : 'the trip') + ')'
    : '**Tổng dự kiến:** ' + richCard.totalCostFormatted + ' (còn dư ' + richCard.remainingBudgetFormatted + ' cho ' + budgetScopeLabel(plan.budgetScope) + ')';

  const reply = isEn
    ? [
        `Here is the best plan for **${headcount} guest(s)** with a **${richCard.budgetFormatted}** budget:`,
        `- 🎬 **Movie:** **${best.movie.title}** (${best.showtime.time} • ${best.showtime.date} • ${best.showtime.roomName})`,
        `- 💺 **Adjacent seats (${best.seatType}):** **${best.suggestedSeats.join(', ')}** (${headcount} × ${richCard.seats.unitPriceFormatted} = **${richCard.seats.totalFormatted}**)`,
        comboLine,
        statusLine,
        `${relaxText}\n\n*Note: ${disclaimers.join(' ')}*`,
      ].join('\n')
    : [
        `Với **${richCard.budgetFormatted}** cho **${headcount} người**, bạn có thể cân nhắc:`,
        `**${best.movie.title}**${genres.length && movieMatchesGenres(best.movie, genres) ? " · " + best.movie.genre : ""} · ${best.showtime.time} ngày ${best.showtime.date}, ${best.showtime.roomName}`,
        `Ghế liền (${best.seatType === 'STANDARD' ? 'thường' : best.seatType}): **${best.suggestedSeats.join(', ')}** (${headcount} × ${richCard.seats.unitPriceFormatted} = **${richCard.seats.totalFormatted}**)`,
        best.combo ? comboLine : null,
        statusLine,
        relaxedNotes.join(' '),
        'Ghế có thể thay đổi trước khi thanh toán.',
      ].filter(Boolean).join('\n');

  const safeCard = buildSafeMovieCard(best.showtime, best.movie, nowDate);

  const preferenceNote = plan.seatPreferred && best.seatPrefRelaxed
    ? isEn ? 'The preferred seat tier is unavailable within your requirements. This estimate uses another tier.' :
      'Hạng ghế ưu tiên chưa đáp ứng đủ điều kiện, nên phương án này dùng hạng ghế khác.'
    : '';
  return {
    reply: [reply, preferenceNote, alternativeReply?.reply].filter(Boolean).join('\n\n'),
    proposedShowtimeId: alternativeReply?.proposedShowtimeId,
    richCard,
    movieCard: safeCard,
    movieCards: safeCard ? [safeCard] : [],
    quickReplies: [],
    recommendedMovie: best.movie.title,
  };
};
