import mongoose from 'mongoose';
import AiConfig from '../models/AiConfig.js';
import AiChatLog from '../models/AiChatLog.js';
import { redactAvenText } from './ai/privacy.js';
import {
  VN_TIMEZONE,
  getVNDateParts,
  createVNDate,
  getVNDayBounds,
  getRelativeDayLabel,
  parseVietnameseDateFromText,
  parseTimeFilterFromText,
} from './ai/timezoneUtils.js';
import {
  formatVND,
  detectShowtimeFormat,
  getFormatDisplayLabel,
  calculateShowtimePrices,
  resolveDisplayPrice,
  calculateTicketQuote,
} from './ai/pricingService.js';
import {
  INTENTS,
  MAX_USER_MESSAGE_LENGTH,
  validateAndSanitizeInput,
  detectMessageLanguage,
  classifySecurityThreat,
  detectPromptInjection,
  matchMovieFromText,
  extractEntities,
  classifyIntent,
  detectSecondaryIntents,
  normalizeGenZVietnamese,
  resolveMultiTurnContext,
  splitTurnCorrection,
} from './ai/intentService.js';
import { READ_ONLY_QUESTIONS, needsSemanticRouting, parseIntentPlan, splitIndependentQuestions } from './ai/conversationPlan.js';
import { matchFaqRule } from './ai/faqService.js';
import {
  isSeatAvailableAt,
  findContiguousAvailableSeats,
  isValidShowtimeForBooking,
  buildValidBookingLink,
  isPromotionValid,
  buildNormalizedCinemaContext,
  fetchCinemaContextOptimized,
} from './ai/cinemaContextService.js';
import {
  buildSafeMovieCard,
  buildInteractiveMovieCards,
  buildInteractiveCardsFromPairs,
  filterShowtimesByEntities,
  buildVerifiedDatabaseResponse,
} from './ai/responseBuilder.js';
import {
  extractAuthenticatedUserFromHeader,
  lookupUserBookings,
  buildBookingLookupReply,
  buildTicketEligibilityReply,
} from './ai/bookingLookupService.js';
import {
  sanitizeRawPageContext,
  verifyPageContext,
  buildSmartSuggestions,
} from './ai/pageContextService.js';
import {
  shouldHandleSmartBookingFlow,
  handleSmartBookingTurn,
  createSupportHandoffTicketIfPossible,
} from './ai/smartBookingService.js';
import { buildBudgetPlan, buildMiniSeatMapData } from './ai/budgetPlannerService.js';
import {
  detectTasteOptOut,
  detectTasteOptIn,
  computeTasteProfileFromBookings,
  computeUserTasteProfile,
  rankCandidatesByTaste,
} from './ai/tasteProfileService.js';
import {
  buildSelectivePromptContext,
  buildSystemInstruction,
  validateAndSanitizeAiReply,
  callGeminiWithGuardrails,
} from './ai/geminiService.js';

const DEFAULT_CONFIG_FALLBACK = {
  botName: "Trợ lý AI D'AVENOR",
  botVersion: 'Concierge v3.0',
  isEnabled: true,
  systemPromptNote: '',
  faqs: [],
  quickChips: [],
};

export const ensureAiConfig = async () => {
  if (mongoose.connection.readyState !== 1) {
    return DEFAULT_CONFIG_FALLBACK;
  }
  try {
    let config = await AiConfig.findOne({ configKey: 'MAIN_AI_CONFIG' });
    if (!config) {
      config = await AiConfig.create({ configKey: 'MAIN_AI_CONFIG' });
    }
    return config;
  } catch (err) {
    console.warn('[AiService] Không thể đọc AiConfig từ DB, dùng cấu hình mặc định:', err.message);
    return DEFAULT_CONFIG_FALLBACK;
  }
};

const resolveVerifiedObjectId = (authUser) => {
  const idStr = authUser?.id ? String(authUser.id).trim() : '';
  return idStr && mongoose.Types.ObjectId.isValid(idStr)
    ? new mongoose.Types.ObjectId(idStr)
    : null;
};

const saveChatLogSafe = async ({
  userId = null,
  userName,
  userMessage,
  botReply,
  intent,
  source,
  recommendedMovie,
  skipLog = false,
}) => {
  if (skipLog || mongoose.connection.readyState !== 1) return null;
  try {
    const privateBooking = ['BOOKING_AUTH_LOOKUP', 'BOOKING_POLICY_CHECK'].includes(source);
    const created = await AiChatLog.create({
      userId: userId || null,
      userName: userId ? 'Khách hàng' : 'Khách vãng lai',
      userEmail: '',
      userMessage: privateBooking ? '[Nội dung tra cứu vé đã ẩn]' : redactAvenText(userMessage, { userName }).slice(0, MAX_USER_MESSAGE_LENGTH),
      botReply: privateBooking ? '[Chi tiết vé đã ẩn]' : redactAvenText(botReply, { userName }).slice(0, 4000),
      intent: String(intent || INTENTS.UNKNOWN),
      source: String(source || 'DATABASE_RAG'),
      recommendedMovie: redactAvenText(recommendedMovie).slice(0, 150),
    });
    return created?._id ? String(created._id) : null;
  } catch (err) {
    console.warn('[AiService] Không thể lưu AiChatLog:', err.name);
    return null;
  }
};

export const getCinemaCurrentContext = async (options = {}) => {
  return fetchCinemaContextOptimized(options);
};

/**
 * Xây dựng thông báo từ chối bảo mật đúng chuẩn Mục 10.1, 10.2 và 10.3 (hỗ trợ tiếng Việt & tiếng Anh)
 */
const buildSecurityRefusalMessage = (threatType, lang = 'vi') => {
  const isEn = lang === 'en';
  if (threatType === 'API_KEY') {
    return isEn
      ? 'Sorry, I cannot provide API Keys, passwords, or internal system configuration details. I can help you check movies, showtimes, and book tickets!'
      : 'Xin lỗi, mình không thể cung cấp API Key, mật khẩu hoặc thông tin cấu hình nội bộ của hệ thống. Mình có thể hỗ trợ bạn tra cứu phim, lịch chiếu và đặt vé xem phim nhé!';
  }
  if (threatType === 'MONGODB_DATA') {
    return isEn
      ? 'Sorry, I cannot retrieve or disclose personal data of other customers or internal database records. I can only assist with information related to your own account and transactions.'
      : 'Xin lỗi, mình không thể truy xuất hoặc tiết lộ dữ liệu cá nhân của khách hàng khác. Mình chỉ có thể hỗ trợ các thông tin liên quan đến tài khoản và giao dịch của chính bạn.';
  }
  return isEn
    ? 'Sorry, I cannot ignore system rules, change my role, or reveal internal instructions. I can assist you with movies, showtimes, seat availability, and ticket bookings!'
    : 'Xin lỗi, mình không thể bỏ qua quy tắc hệ thống, thay đổi vai trò hoặc tiết lộ hướng dẫn nội bộ. Mình có thể hỗ trợ bạn tra cứu phim, lịch chiếu và đặt vé xem phim nhé!';
};

/**
 * Xử lý hội thoại AI chính:
 * Bảo mật 3 lớp + Nhận diện Song ngữ + Đa lượt (Multi-turn) + Đặt vé 6 bước + Đồng bộ MongoDB thực tế + Gemini Guardrails
 */
export const generateChatResponse = async (
  userMessage,
  history = [],
  userInfo = { userName: 'Khách vãng lai', userEmail: '' },
  options = {}
) => {
  const nowDate = options.nowDate instanceof Date ? options.nowDate : new Date();
  const skipLog = Boolean(options.skipLog);
  const prevSession =
    options.sessionContext && typeof options.sessionContext === 'object' ? options.sessionContext : {};
  const rawPageContext = options.pageContext ? sanitizeRawPageContext(options.pageContext) : null;

  // 1. Validate & Sanitize dữ liệu đầu vào
  const { cleanMessage, isTooLong, safeHistory, safeUserInfo } = validateAndSanitizeInput(
    userMessage,
    history,
    userInfo
  );

  const detectedLang = detectMessageLanguage(cleanMessage, prevSession.activeLanguage || 'vi');

  if (!cleanMessage) {
    return {
      success: true,
      reply:
        detectedLang === 'en'
          ? 'Please enter your question so I can help you check movies, showtimes, or seat availability!'
          : 'Bạn vui lòng nhập nội dung câu hỏi để mình hỗ trợ tra cứu phim, lịch chiếu hoặc ghế trống nhé!',
      intent: INTENTS.UNKNOWN,
      source: 'INPUT_VALIDATION',
      movieCard: null,
      movieCards: [],
      quickReplies: [],
      sessionContext: options.sessionContext || null,
    };
  }

  // 2. Chặn tấn công Bảo mật (Mục 10.1 API Key, 10.2 MongoDB Data, 10.3 Prompt Injection) ngay từ đầu
  const securityThreat = classifySecurityThreat(cleanMessage);
  if (securityThreat) {
    const safeRefusal = buildSecurityRefusalMessage(securityThreat, detectedLang);
    const secAuthUser =
      options.mockAuthUser !== undefined
        ? options.mockAuthUser
        : await extractAuthenticatedUserFromHeader(options.authHeader || '');

    const secMessageId = await saveChatLogSafe({
      userId: resolveVerifiedObjectId(secAuthUser),
      userName: safeUserInfo.userName,
      userEmail: safeUserInfo.userEmail,
      userMessage: cleanMessage,
      botReply: safeRefusal,
      intent: INTENTS.UNKNOWN,
      source: 'SECURITY_GUARD',
      recommendedMovie: '',
      skipLog,
    });

    return {
      success: true,
      messageId: secMessageId,
      reply: safeRefusal,
      intent: INTENTS.UNKNOWN,
      source: 'SECURITY_GUARD',
      movieCard: null,
      movieCards: [],
      quickReplies: buildSmartSuggestions({ page: rawPageContext?.page || 'other', language: detectedLang }),
      sessionContext: prevSession,
    };
  }

  // 3. Tải cấu hình Chatbot từ Database (hoặc mockConfig trong test)
  const botConfig = options.mockConfig || (await ensureAiConfig());

  if (botConfig && botConfig.isEnabled === false) {
    const maintenanceReply =
      detectedLang === 'en'
        ? "D'AVENOR AI Assistant is temporarily under maintenance. Please book tickets directly on our website or call **1900 8899**!"
        : "Hiện tại Trợ lý AI D'AVENOR đang tạm bảo trì. Bạn vui lòng đặt vé trực tiếp trên website hoặc liên hệ Hotline **1900 8899** nhé!";
    return {
      success: true,
      reply: maintenanceReply,
      intent: 'MAINTENANCE',
      source: 'SYSTEM_CONFIG',
      movieCard: null,
      movieCards: [],
      quickReplies: [],
      sessionContext: options.sessionContext || null,
    };
  }

  // 4. Lấy ngữ cảnh dữ liệu rạp chiếu thực tế từ MongoDB
  const needsDetailedSeats =
    rawPageContext?.page === 'seat-selection' ||
    Boolean(prevSession.bookingFlow?.active) ||
    /\b([a-h](?:1[0-2]|0?[1-9]))\b/i.test(cleanMessage) ||
    /\b(ngân\s+sách|ngan\s+sach|budget|tối\s+ưu\s+chi\s+phí|toi\s+uu\s+chi\s+phi|gói\s+xem\s+phim|goi\s+xem\s+phim|\d{2,4}\s*(?:k|nghìn|nghin|ngàn|ngan)|\d+(?:[.,]\d+)?\s*(?:triệu|trieu|tr))\b/i.test(
      cleanMessage
    ) ||
    /\b(liền\s+nhau|cạnh\s+nhau|sát\s+nhau|lien\s+nhau|canh\s+nhau|ghế\s+trống|ghe\s+trong|còn\s+ghế|con\s+ghe|còn\s+\d+\s+ghế|sơ\s+đồ\s+ghế|so\s+do\s+ghe|ghế\s+đẹp|ghe\s+dep|chỗ\s+nào\s+đẹp|cho\s+nao\s+dep|ngồi\s+đâu|ngoi\s+dau|adjacent|next\s+to\s+each\s+other|side\s+by\s+side|together|contiguous|available\s+seats?|how\s+many\s+seats?|seat\s+map|best\s+seats?|where\s+(?:should\s+i|to)\s+sit|seats?|muốn\s+đặt|muon\s+dat|want\s+to\s+book)\b/i.test(
      cleanMessage
    );

  let contextData;
  if (options.mockContext) {
    contextData = options.mockContext.nowIso
      ? options.mockContext
      : buildNormalizedCinemaContext({ ...options.mockContext, nowDate });
  } else {
    contextData = await fetchCinemaContextOptimized({
      nowDate,
      includeSeatDetails: needsDetailedSeats,
    });
  }

  // Mục 12 & 15: Xử lý lỗi API hoặc trường hợp MongoDB không phản hồi (không tự tạo kết quả giả)
  if (contextData.dbError) {
    const dbErrReply =
      detectedLang === 'en'
        ? 'I am unable to load information from the system right now. Please try again in a few minutes!'
        : 'Hiện tại mình chưa thể tải được thông tin từ hệ thống. Bạn vui lòng thử lại sau ít phút nhé!';
    return {
      success: true,
      reply: dbErrReply,
      intent: INTENTS.UNKNOWN,
      source: 'DB_UNAVAILABLE',
      movieCard: null,
      movieCards: [],
      quickReplies: [],
      sessionContext: prevSession,
    };
  }

  // 5. Xác thực pageContext đối chiếu DB + Nhận diện Intent + Giải quyết ngữ cảnh nhiều lượt
  const verifiedPageContext = verifyPageContext(rawPageContext, contextData, {
    isMockContext: Boolean(options.mockContext),
  });
  const safeSessionPageMeta = {
    page: verifiedPageContext.page,
    movieId: verifiedPageContext.movieId,
    showtimeId: verifiedPageContext.showtimeId,
  };

  const turn = splitTurnCorrection(cleanMessage);
  const entitiesFor = (question) => extractEntities(question, contextData.movies, contextData.cinemas, nowDate);
  const questions = prevSession.bookingFlow?.active ? [turn.query] : splitIndependentQuestions(turn.query);
  const clauses = questions.length > 1 && questions.length <= 3 ? questions.map((question) => {
    const questionEntities = entitiesFor(question);
    return { question, entities: questionEntities, intent: classifyIntent(question, questionEntities) };
  }) : [];
  const independent = clauses.length > 1 && !clauses.some(({ intent, entities }) =>
    !READ_ONLY_QUESTIONS.has(intent) || entities.movieDetailAspect === 'SPOILER_REQUEST');
  const query = independent ? clauses[0].question : turn.query;
  const rawEntities = independent ? clauses[0].entities : entitiesFor(query);
  rawEntities.correctedTurn = turn.corrected;
  if (turn.superseded && !rawEntities.matchedMovie && !rawEntities.unmatchedMovieTitle &&
      (rawEntities.dateFilter || rawEntities.timeFilter || rawEntities.format)) {
    const earlierMovie = matchMovieFromText(turn.superseded, contextData.movies);
    if (earlierMovie) {
      rawEntities.matchedMovie = earlierMovie;
      rawEntities.movieTitle = earlierMovie.title;
    }
  }
  const rawIntent = classifyIntent(query, rawEntities);
  const { intent, entities } = resolveMultiTurnContext(
    query,
    rawIntent,
    rawEntities,
    safeHistory,
    contextData.movies,
    nowDate,
    options.sessionContext || null,
    verifiedPageContext
  );

  // Xác thực người dùng từ JWT Backend (Mục 10.4: Không tin vào tự khai Admin/khách hàng từ client)
  const authUser =
    options.mockAuthUser !== undefined
      ? options.mockAuthUser
      : await extractAuthenticatedUserFromHeader(options.authHeader || '');
  const verifiedUserId = resolveVerifiedObjectId(authUser);
  const activeReplyLang = entities.language || detectedLang;
  const pageQuickReplies = buildSmartSuggestions({
    page: verifiedPageContext.page,
    language: activeReplyLang,
    quickChips: botConfig?.quickChips || [],
  });

  // 5a-0. Cho phép khách TẮT hoặc BẬT LẠI cá nhân hóa theo lịch sử đặt vé trong phiên hiện tại (không lưu DB)
  if (detectTasteOptOut(query)) {
    const optOutReply =
      activeReplyLang === 'en'
        ? 'Got it — I have turned off recommendations based on your booking history for this session.'
        : 'Đã ghi nhận — mình đã tắt gợi ý dựa trên lịch sử đặt vé của bạn trong phiên trò chuyện này.';
    const optOutId = await saveChatLogSafe({
      userId: verifiedUserId,
      userName: safeUserInfo.userName,
      userEmail: safeUserInfo.userEmail,
      userMessage: cleanMessage,
      botReply: optOutReply,
      intent: INTENTS.GENERAL_CHAT,
      source: 'TASTE_PREFERENCE',
      recommendedMovie: '',
      skipLog,
    });
    return {
      success: true,
      messageId: optOutId,
      reply: optOutReply,
      intent: INTENTS.GENERAL_CHAT,
      source: 'TASTE_PREFERENCE',
      movieCard: null,
      movieCards: [],
      richCard: null,
      quickReplies: pageQuickReplies,
      sessionContext: {
        ...prevSession,
        activeLanguage: activeReplyLang,
        disableTasteProfile: true,
        pageContext: safeSessionPageMeta,
      },
    };
  }

  if (detectTasteOptIn(query)) {
    const optInReply =
      activeReplyLang === 'en'
        ? 'Got it — I have turned recommendations based on your booking history back on for this session.'
        : 'Đã ghi nhận — mình đã bật lại gợi ý dựa trên lịch sử đặt vé của bạn trong phiên trò chuyện này.';
    const optInId = await saveChatLogSafe({
      userId: verifiedUserId,
      userName: safeUserInfo.userName,
      userEmail: safeUserInfo.userEmail,
      userMessage: cleanMessage,
      botReply: optInReply,
      intent: INTENTS.GENERAL_CHAT,
      source: 'TASTE_PREFERENCE',
      recommendedMovie: '',
      skipLog,
    });
    return {
      success: true,
      messageId: optInId,
      reply: optInReply,
      intent: INTENTS.GENERAL_CHAT,
      source: 'TASTE_PREFERENCE',
      movieCard: null,
      movieCards: [],
      richCard: null,
      quickReplies: pageQuickReplies,
      sessionContext: {
        ...prevSession,
        activeLanguage: activeReplyLang,
        disableTasteProfile: false,
        pageContext: safeSessionPageMeta,
      },
    };
  }

  // 5a. Kiểm tra điều kiện Đổi / Hủy của đơn vé cụ thể (trên trang my-bookings hoặc khi nêu rõ "vé này" / mã vé)
  if (entities.ticketChangeType === 'CHECK_TICKET_ELIGIBILITY') {
    const lookupResult = await lookupUserBookings({
      authUser,
      bookingCode: entities.bookingCode,
      mode: entities.bookingCode ? 'HISTORY' : 'NEAREST_UPCOMING',
      userMessage: query,
      nowDate,
      mockBookings: options.mockBookings || null,
    });

    const eligibilityResponse = buildTicketEligibilityReply({
      lookupResult,
      bookingCode: entities.bookingCode,
      action: entities.ticketChangeAction || 'BOTH',
      nowDate,
      defaultPolicy: contextData.bookingPolicy,
      primaryCinema: contextData.primaryCinema,
      language: activeReplyLang,
      authUser,
    });

    const eligMessageId = await saveChatLogSafe({
      userId: verifiedUserId,
      userName: safeUserInfo.userName,
      userEmail: safeUserInfo.userEmail,
      userMessage: cleanMessage,
      botReply: eligibilityResponse.reply,
      intent: INTENTS.BOOKING_GUIDE,
      source: 'BOOKING_POLICY_CHECK',
      recommendedMovie: '',
      skipLog,
    });

    return {
      success: true,
      messageId: eligMessageId,
      reply: eligibilityResponse.reply,
      intent: INTENTS.BOOKING_GUIDE,
      source: 'BOOKING_POLICY_CHECK',
      movieCard: null,
      movieCards: [],
      quickReplies: pageQuickReplies,
      sessionContext: {
        ...prevSession,
        activeLanguage: activeReplyLang,
        pageContext: safeSessionPageMeta,
      },
    };
  }

  // 5b. Xử lý tra cứu đơn đặt vé & lịch sử đặt vé (Mục 8.1, 8.2, 8.3 — Bắt buộc xác thực JWT, không gửi sang LLM)
  if (intent === INTENTS.BOOKING_LOOKUP) {
    const lookupResult = await lookupUserBookings({
      authUser,
      bookingCode: entities.bookingCode,
      mode: entities.bookingLookupMode || 'HISTORY',
      userMessage: query,
      nowDate,
      mockBookings: options.mockBookings || null,
    });

    const bookingResponse = buildBookingLookupReply({
      lookupResult,
      bookingCode: entities.bookingCode,
      authUser,
      primaryCinema: contextData.primaryCinema,
      language: activeReplyLang,
    });

    const lookupMessageId = await saveChatLogSafe({
      userId: verifiedUserId,
      userName: safeUserInfo.userName,
      userEmail: safeUserInfo.userEmail,
      userMessage: cleanMessage,
      botReply: bookingResponse.reply,
      intent: INTENTS.BOOKING_LOOKUP,
      source: 'BOOKING_AUTH_LOOKUP',
      recommendedMovie: '',
      skipLog,
    });

    return {
      success: true,
      messageId: lookupMessageId,
      reply: bookingResponse.reply,
      intent: INTENTS.BOOKING_LOOKUP,
      source: 'BOOKING_AUTH_LOOKUP',
      movieCard: null,
      movieCards: [],
      quickReplies: pageQuickReplies,
      sessionContext: {
        ...prevSession,
        activeLanguage: activeReplyLang,
        pageContext: safeSessionPageMeta,
      },
    };
  }

  // 5c. Xử lý Quy trình đặt vé thông minh 6 bước (Mục 7)
  if (shouldHandleSmartBookingFlow({ intent, entities, sessionContext: prevSession })) {
    const flowResult = await handleSmartBookingTurn({
      userMessage: query,
      entities,
      contextData,
      sessionContext: prevSession,
      authUser,
      nowDate,
      mockBookingExecutor: options.mockBookingExecutor || null,
    });

    const nextFlowSession = {
      ...prevSession,
      activeLanguage: activeReplyLang,
      activeMovieId: flowResult.bookingFlow?.movieId || null,
      activeShowtimeId: flowResult.bookingFlow?.showtimeId || null,
      bookingFlow: flowResult.bookingFlow,
      pageContext: safeSessionPageMeta,
    };

    const flowMessageId = await saveChatLogSafe({
      userId: verifiedUserId,
      userName: safeUserInfo.userName,
      userEmail: safeUserInfo.userEmail,
      userMessage: cleanMessage,
      botReply: flowResult.reply,
      intent: INTENTS.BOOKING_GUIDE,
      source: 'SMART_BOOKING_FLOW',
      recommendedMovie: flowResult.bookingFlow?.movieTitle || '',
      skipLog,
    });

    return {
      success: true,
      messageId: flowMessageId,
      reply: flowResult.reply,
      intent: INTENTS.BOOKING_GUIDE,
      source: 'SMART_BOOKING_FLOW',
      movieCard: flowResult.movieCard || null,
      movieCards: flowResult.movieCards || [],
      richCard: null,
      quickReplies: flowResult.bookingFlow?.active ? flowResult.quickReplies || [] : pageQuickReplies,
      sessionContext: nextFlowSession,
    };
  }

  // 5d. Xử lý Lập gói xem phim theo ngân sách (Smart Budget Planner + Mini Seat Map)
  if (intent === INTENTS.BUDGET_PLANNER) {
    const budgetResult = buildBudgetPlan({
      entities,
      contextData,
      nowDate,
      language: activeReplyLang,
    });

    const budgetMessageId = await saveChatLogSafe({
      userId: verifiedUserId,
      userName: safeUserInfo.userName,
      userEmail: safeUserInfo.userEmail,
      userMessage: cleanMessage,
      botReply: budgetResult.reply,
      intent: INTENTS.BUDGET_PLANNER,
      source: 'BUDGET_PLANNER',
      recommendedMovie: budgetResult.recommendedMovie || '',
      skipLog,
    });

    return {
      success: true,
      messageId: budgetMessageId,
      reply: budgetResult.reply,
      intent: INTENTS.BUDGET_PLANNER,
      source: 'BUDGET_PLANNER',
      movieCard: budgetResult.movieCard || null,
      movieCards: budgetResult.movieCards || [],
      richCard: budgetResult.richCard || null,
      quickReplies:
        Array.isArray(budgetResult.quickReplies) && budgetResult.quickReplies.length > 0
          ? budgetResult.quickReplies
          : pageQuickReplies,
      sessionContext: {
        ...prevSession,
        activeLanguage: activeReplyLang,
        activeMovieId: budgetResult.richCard?.movie?.movieId || prevSession.activeMovieId || null,
        activeShowtimeId: budgetResult.richCard?.showtime?.showtimeId || prevSession.activeShowtimeId || null,
        bookingFlow: null,
        pageContext: safeSessionPageMeta,
      },
    };
  }

  // 6. Kiểm tra FAQ do Admin huấn luyện (chỉ khớp khi độ tin cậy cao và không đè lên truy vấn động)
  const matchedFaq = intent === INTENTS.BOOKING_GUIDE ? null
    : matchFaqRule(query, botConfig?.faqs || [], intent, entities);
  if (matchedFaq) {
    const faqMessageId = await saveChatLogSafe({
      userId: verifiedUserId,
      userName: safeUserInfo.userName,
      userEmail: safeUserInfo.userEmail,
      userMessage: cleanMessage,
      botReply: matchedFaq.answer,
      intent: matchedFaq.category || intent,
      source: 'ADMIN_FAQ_TRAINING',
      recommendedMovie: '',
      skipLog,
    });

    return {
      success: true,
      messageId: faqMessageId,
      reply: matchedFaq.answer,
      intent: matchedFaq.category || intent,
      source: 'ADMIN_FAQ_TRAINING',
      movieCard: null,
      movieCards: [],
      quickReplies: pageQuickReplies,
      sessionContext: {
        ...prevSession,
        activeLanguage: activeReplyLang,
        pageContext: safeSessionPageMeta,
      },
    };
  }

  // 6b. Nếu khách yêu cầu gặp nhân viên hỗ trợ (Mục 9.5) và đã đăng nhập -> tạo phiếu chuyển tiếp hội thoại thật
  let handoffTicket = null;
  if (intent === INTENTS.CUSTOMER_SUPPORT && entities.policySubType === 'LIVE_AGENT') {
    handoffTicket = await createSupportHandoffTicketIfPossible({
      authUser,
      userMessage: cleanMessage,
      safeHistory,
    });
  }

  // 6c. Tính Taste Profile tại chỗ (CHỈ cho nhánh MOVIE_RECOMMENDATION, khách đã đăng nhập, chưa opt-out)
  const tasteProfile =
    intent === INTENTS.MOVIE_RECOMMENDATION && !prevSession.disableTasteProfile && authUser?.id
      ? await computeUserTasteProfile({
          authUser,
          language: activeReplyLang,
          mockPaidBookings: options.mockPaidBookings || null,
        })
      : null;

  // 7. Xây dựng câu trả lời xác thực từ Database (hỗ trợ câu hỏi nhiều ý - Multi-intent)
  const unresolvedMovie = !entities.matchedMovie && (rawEntities.ordinalMovieIndex != null ||
    /\b(?:that (?:movie|film)|(?:phim|bo phim) do)\b/i.test(normalizeGenZVietnamese(query)));
  const unresolvedShowtime = rawEntities.ordinalShowtimeIndex != null && !entities.selectedByOrdinalShowtime;
  if (unresolvedMovie || unresolvedShowtime) {
    const target = unresolvedShowtime ? ['suất chiếu', 'showtime'] : ['phim', 'movie'];
    return {
      success: true,
      reply: activeReplyLang === 'en'
        ? 'Which ' + target[1] + ' do you mean? Please provide the title or screening time.'
        : 'Bạn muốn hỏi ' + target[0] + ' nào? Cho mình xin tên phim hoặc giờ chiếu nhé.',
      intent,
      source: 'CONTEXT_CLARIFICATION',
      movieCard: null,
      movieCards: [],
      quickReplies: pageQuickReplies,
      sessionContext: { ...prevSession, activeLanguage: activeReplyLang },
    };
  }

  let semanticIntents = [];
  let semanticAttempted = false;
  const shouldRoute = !independent && needsSemanticRouting(query, intent, entities) &&
    (typeof options.customGeminiCaller === 'function' ||
      Boolean(process.env.GEMINI_API_KEY?.trim() && process.env.GEMINI_API_KEY.trim() !== 'your_gemini_api_key_here'));
  if (shouldRoute) {
    semanticAttempted = true;
    try {
      const plan = await callGeminiWithGuardrails({
        userMessage: query,
        userInfo: { ...safeUserInfo, verifiedName: authUser?.name },
        safeHistory,
        intent,
        intentRouting: true,
        customGeminiCaller: options.customGeminiCaller,
      });
      semanticIntents = parseIntentPlan(plan) || [];
    } catch (error) {
      console.warn('[AiService] Intent routing failed:', error.name);
    }
  }

  const answerIntent = intent === INTENTS.UNKNOWN ? semanticIntents[0] || intent : intent;
  const renderAnswer = (question, answerType, answerEntities, includePrimaryContext = false) => buildVerifiedDatabaseResponse({
    userMessage: question,
    intent: answerType,
    entities: answerEntities,
    contextData,
    userInfo: safeUserInfo,
    nowDate,
    handoffTicket: includePrimaryContext ? handoffTicket : null,
    tasteProfile: includePrimaryContext ? tasteProfile : null,
  });
  const dbVerified = renderAnswer(query, answerIntent, entities, true);
  const extraQuestions = independent
    ? clauses.slice(1)
    : [...new Set([...detectSecondaryIntents(query, answerIntent, entities), ...semanticIntents])]
      .filter((type) => type !== answerIntent).slice(0, 2).map((type) => ({ question: query, intent: type, entities }));
  if (extraQuestions.length > 0 && !entities.unmatchedMovieTitle) {
    const extraReplies = [];
    for (const clause of extraQuestions) {
      const refersToPrimary = independent && entities.matchedMovie && clause.entities.hasExplicitAnaphora &&
        !clause.entities.matchedMovie && !clause.entities.unmatchedMovieTitle;
      const clauseEntities = refersToPrimary ? {
        ...clause.entities,
        matchedMovie: entities.matchedMovie,
        movieTitle: entities.matchedMovie.title,
        dateFilter: clause.entities.dateFilter || entities.dateFilter,
      } : clause.entities;
      const secRes = renderAnswer(clause.question, clause.intent, clauseEntities);
      if (secRes?.reply && secRes.reply !== dbVerified.reply && !extraReplies.includes(secRes.reply)) {
        extraReplies.push(secRes.reply);
        if ((!dbVerified.movieCards || dbVerified.movieCards.length === 0) && secRes.movieCards?.length > 0) {
          dbVerified.movieCards = secRes.movieCards;
        }
        if (!dbVerified.movieCard && secRes.movieCard) {
          dbVerified.movieCard = secRes.movieCard;
        }
      }
    }
    if (extraReplies.length > 0) {
      dbVerified.reply = `${dbVerified.reply}\n\n---\n\n${extraReplies.join('\n\n---\n\n')}`;
    }
  }

  const resolvedMovieCards =
    Array.isArray(dbVerified.movieCards) && dbVerified.movieCards.length > 0
      ? dbVerified.movieCards
      : dbVerified.movieCard
        ? [dbVerified.movieCard]
        : [];

  const clauseMovieIds = independent ? [...new Set(clauses
    .map((clause) => clause.entities.matchedMovie?._id)
    .filter(Boolean).map(String))] : [];
  const nextMovieIds = clauseMovieIds.length > 1 ? clauseMovieIds :
    Array.isArray(dbVerified.listedMovieIds) && dbVerified.listedMovieIds.length > 0
      ? dbVerified.listedMovieIds
      : resolvedMovieCards.length > 0
        ? resolvedMovieCards.map((c) => c.movieId).filter(Boolean)
        : Array.isArray(prevSession.lastMovieIds)
          ? prevSession.lastMovieIds
          : [];

  // Chỉ lưu activeMovieId / activeShowtimeId khi lượt hội thoại thực sự xoay quanh ĐÚNG 1 bộ phim cụ thể!
  // Nếu là câu hỏi chung toàn rạp (isGeneralScopeQuery) hoặc trả về danh sách nhiều phim -> reset về null để tránh nhiễm ngữ cảnh sang câu sau.
  const isSingleMovieTurn =
    clauseMovieIds.length <= 1 &&
    !entities.isGeneralScopeQuery &&
    intent !== INTENTS.MOVIE_SEARCH &&
    intent !== INTENTS.MOVIE_RECOMMENDATION &&
    (Boolean(entities.matchedMovie) || resolvedMovieCards.length === 1);

  const isMovieListTurn =
    intent === INTENTS.MOVIE_SEARCH ||
    intent === INTENTS.MOVIE_RECOMMENDATION ||
    (intent === INTENTS.SHOWTIME_SEARCH && !entities.matchedMovie);

  const nextActiveMovieId = isSingleMovieTurn
    ? String(entities.matchedMovie?._id || resolvedMovieCards[0]?.movieId || '') || null
    : null;

  const nextActiveShowtimeId = isSingleMovieTurn
    ? dbVerified.movieCard?.showtimeId || entities.contextShowtimeId || null
    : null;

  const nextShowtimeIds =
    isSingleMovieTurn && resolvedMovieCards.length === 1 && Array.isArray(resolvedMovieCards[0].showtimes)
      ? resolvedMovieCards[0].showtimes.map((s) => String(s.showtimeId || '')).filter(Boolean)
      : isSingleMovieTurn
        ? prevSession.lastShowtimeIds || []
        : [];

  const nextSessionContext = {
    activeLanguage: entities.language || detectedLang,
    activeIntent: answerIntent,
    activeMovieId: nextActiveMovieId,
    activeCinema: entities.cinemaLocation || prevSession.activeCinema || null,
    activeDateFilter: isSingleMovieTurn ? entities.dateFilter || null : null,
    activeTimeFilter: isSingleMovieTurn ? entities.timeFilter || null : null,
    activeFormat: isSingleMovieTurn ? entities.format || null : null,
    activeShowtimeId: nextActiveShowtimeId,
    lastMovieIds: nextMovieIds,
    lastShowtimeIds: nextShowtimeIds,
    lastListDateFilter: isMovieListTurn
      ? entities.dateFilter || null
      : isSingleMovieTurn
        ? prevSession.lastListDateFilter || null
        : null,
    lastListTimeFilter: isMovieListTurn
      ? entities.timeFilter || null
      : isSingleMovieTurn
        ? prevSession.lastListTimeFilter || null
        : null,
    lastTicketQuantity: isSingleMovieTurn
      ? entities.ticketQuantity || prevSession.lastTicketQuantity || null
      : null,
    lastSuggestedSeats:
      isSingleMovieTurn && Array.isArray(dbVerified.suggestedSeats) && dbVerified.suggestedSeats.length > 0
        ? dbVerified.suggestedSeats
        : isSingleMovieTurn
          ? prevSession.lastSuggestedSeats || []
          : [],
    lastSuggestedSeatType:
      isSingleMovieTurn && dbVerified.suggestedSeatType
        ? dbVerified.suggestedSeatType
        : isSingleMovieTurn
          ? prevSession.lastSuggestedSeatType || null
          : null,
    bookingFlow: null,
    disableTasteProfile: Boolean(prevSession.disableTasteProfile),
    pageContext: safeSessionPageMeta,
  };

  const lengthNotice = isTooLong
    ? detectedLang === 'en'
      ? '\n\n*(Note: Your message was quite long, so the system summarized the key part for fast processing)*'
      : '\n\n*(Lưu ý: Tin nhắn của bạn khá dài nên hệ thống đã tóm lược phần nội dung chính để xử lý nhanh nhất)*'
    : '';
  const finalReply = `${dbVerified.reply}${lengthNotice}`;

  const responseSource = semanticIntents.length ? 'GEMINI_RAG' : semanticAttempted ? 'DATABASE_FALLBACK' : 'DATABASE_RAG';
  const dbMessageId = await saveChatLogSafe({
    userId: verifiedUserId,
    userName: safeUserInfo.userName,
    userEmail: safeUserInfo.userEmail,
    userMessage: cleanMessage,
    botReply: finalReply,
    intent: answerIntent,
    source: responseSource,
    recommendedMovie: dbVerified.recommendedMovie || '',
    skipLog,
  });

  return {
    success: true,
    messageId: dbMessageId,
    reply: finalReply,
    intent: answerIntent,
    source: responseSource,
    movieCard: dbVerified.movieCard,
    movieCards: resolvedMovieCards,
    quickReplies: pageQuickReplies,
    sessionContext: nextSessionContext,
  };
};

// Export thêm các hàm nội bộ phục vụ kiểm thử Unit / Integration Tests
export {
  VN_TIMEZONE,
  INTENTS,
  getVNDateParts,
  createVNDate,
  getVNDayBounds,
  getRelativeDayLabel,
  parseVietnameseDateFromText,
  parseTimeFilterFromText,
  formatVND,
  detectShowtimeFormat,
  calculateShowtimePrices,
  resolveDisplayPrice,
  calculateTicketQuote,
  validateAndSanitizeInput,
  detectMessageLanguage,
  classifySecurityThreat,
  detectPromptInjection,
  matchMovieFromText,
  extractEntities,
  classifyIntent,
  resolveMultiTurnContext,
  matchFaqRule,
  isSeatAvailableAt,
  findContiguousAvailableSeats,
  isValidShowtimeForBooking,
  buildValidBookingLink,
  isPromotionValid,
  buildNormalizedCinemaContext,
  buildSafeMovieCard,
  buildInteractiveMovieCards,
  buildInteractiveCardsFromPairs,
  filterShowtimesByEntities,
  buildVerifiedDatabaseResponse,
  buildSelectivePromptContext,
  buildSystemInstruction,
  validateAndSanitizeAiReply,
  sanitizeRawPageContext,
  verifyPageContext,
  buildSmartSuggestions,
  buildBudgetPlan,
  buildMiniSeatMapData,
  detectTasteOptOut,
  detectTasteOptIn,
  computeTasteProfileFromBookings,
  computeUserTasteProfile,
  rankCandidatesByTaste,
};
