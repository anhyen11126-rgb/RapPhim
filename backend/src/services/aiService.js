import { localizeCatalogSynopsis } from './ai/catalogSynopsis.js';
import { catalogueTitleSpan, chosenScreeningTitle, findExplicitVisitTitle, resolveCatalogueTitle, resolveMovieSelection } from './ai/catalogueTitle.js';
import { asksForLowestRoomPrice, asksScopedAvailability, compareActualRoomPrices, inspectSeatInventory, prepareSelectedMovieVisit, readScopedVisitRequest, readShowtimeChoice, rechecksScopedSeats, resolveVisitFollowUp, resolveVisitQuery, resumesScopedTickets, reviewsScopedQuote } from './ai/visitQueryService.js';
import { resolveCustomerKnowledge } from './ai/customerKnowledgeService.js';
import { selectCustomerGuidance } from './ai/customerCapabilityGuidance.js';
import { describeOwnSupportStatus, readSupportStatusRequest } from './ai/supportStatusService.js';
import { asksForSeatPreviewMode, asksIfSeatSelectionReserves, asksSavedTasteOfAnotherAccount, asksWhereToFindOwnTickets, customerPaymentProblem, customerRequestClauses, customerTurnBoundary, offersOtpInChat, refusesThirdPartyCustomerData, reportsCinemaCancellation, requestsRecentTicket } from './ai/customerTurnBoundary.js';
import { createScopedSeatDetails, SeatVerificationUnavailable } from './ai/scopedSeatDetails.js';
import { providerConfig } from './ai/llmProvider.js';
import { applyTurnEvidence, catalogueExclusions, currentTurnIntent, customerFeeling, explainVerifiedAdvice, hasCinemaRequest, hasOpenMovieRequest, invitesRecommendations, isStandaloneThanks, parseClockBound,
  restrictTurnPlan, shouldUnderstandTurn, understandTurn,
  requestedReplyLanguage, socialAcknowledgment, socialCourtesy, splitSocialRequest, useCustomerInterpreter } from './ai/semanticTurn.js';
import { finishVisitTurn, mergeBudgetConstraints, mergeVisitConditions, resolveMovieConversation, restoreVisitSession } from './ai/conversationState.js';
import { readVisitTurnPolicy, validateVisitAnswer, wantsCasualConversation } from './ai/visitTurnPolicy.js';
import { asksAboutGuardians, namedChildAge, readVisitTurnFacts, requestsTicketQuote } from './ai/visitTurnFacts.js';
import { allowedRatings, moviePermittedForAge, publicFamilyRatingGuidance, readVisitChanges, readVisitLanguage, readVisitPartyRevision, readVisitRevision } from './ai/visitConditions.js';
import { resolveConcessionDraft } from './ai/visitConcessionBasket.js';
import { acknowledgeViewerTaste, asksForMovieContent, fallbackMoviePreferences, isViewerTasteStatement, matchesGenre, readViewerTaste, reduceMoviePreferences, requestedMovieGenres, violatesMoviePreference } from './ai/moviePreferences.js';
import { asksMovieComparison, buildMovieComparison, comparisonMovies, recommendFromMovieList, referencesMovieListFit, referToRecommendation } from './ai/movieComparison.js';
import { resolveCanonicalRoomType } from '../utils/roomLayoutConfig.js';
import mongoose from 'mongoose';
import { resolveUserTier } from '../models/User.js';
import AiConfig from '../models/AiConfig.js';
import AiChatLog from '../models/AiChatLog.js';
import { DEFAULT_BOOKING_POLICY } from './bookingPolicy.js';
import { redactAvenText } from './ai/privacy.js';
import { describeRoomRequest, inferRoomAdviceFocus, interpretRoomRequest, readPublicRoomComparison } from './ai/customerRoomRequest.js';
import { accountUses } from './voucherUsage.js';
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
  SUPPORTED_SEAT_TIERS,
  compareRoomTariffs,
} from './ai/pricingService.js';
import {
  INTENTS,
  MAX_USER_MESSAGE_LENGTH,
  validateAndSanitizeInput,
  dismissesMovie,
  missedSeats,
  startsNewTopic,
  normalizeGenZVietnamese,
  ticketChangeQuery,
  preferScheduleOverDeferredSeats,
  asksGeneralChangePolicy,
  detectMessageLanguage,
  assistantTopic,
  removeVietnameseTones,
  classifySecurityThreat,
  requestsBookingInstructions,
  detectPromptInjection,
  matchMovieFromText,
  extractEntities,
  asksVoucherQuota,
  classifyIntent,
  detectSecondaryIntents,
  resolveMultiTurnContext,
  splitTurnCorrection,
} from './ai/intentService.js';
import { READ_ONLY_QUESTIONS, cinemaVocabularyHints, needsSemanticRouting, parseIntentPlan, splitIndependentQuestions } from './ai/conversationPlan.js';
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
  describeAssistant,
  findQuotaVoucher,
} from './ai/responseBuilder.js';
import {
  extractAuthenticatedUserFromHeader,
  lookupUserBookings,
  buildBookingLookupReply,
  buildOwnRefundStatusReply,
  buildTicketEligibilityReply,
  describeRecentPaymentAttempt,
} from './ai/bookingLookupService.js';
import {
  sanitizeRawPageContext,
  verifyPageContext,
  buildSmartSuggestions,
} from './ai/pageContextService.js';
import {
  shouldHandleSmartBookingFlow,
  handleSmartBookingTurn,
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
  botName: "AVEN AI",
  botVersion: '4.0',
  isEnabled: true,
  systemPromptNote: '',
  faqs: [],
  quickChips: [],
};

export const ensureAiConfig = async ({readOnly = false} = {}) => {
  if (mongoose.connection.readyState !== 1) {
    return DEFAULT_CONFIG_FALLBACK;
  }
  try {
    let config = await AiConfig.findOne({ configKey: 'MAIN_AI_CONFIG' });
    if (!config) {
      config = readOnly ? new AiConfig({configKey:'MAIN_AI_CONFIG'}) : await AiConfig.create({ configKey: 'MAIN_AI_CONFIG' });
    }
    return config;
  } catch (err) {
    if (readOnly) return null;
    console.warn('[AiService] Không thể đọc AiConfig từ DB, dùng cấu hình mặc định.');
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
  intent,
  source,
  recommendedMovie,
  skipLog = false,
}) => {
  if (skipLog || mongoose.connection.readyState !== 1) return null;
  try {
    const created = await AiChatLog.create({
      userId: userId || null,
      intent: String(intent || INTENTS.UNKNOWN),
      source: String(source || 'DATABASE_RAG'),
      recommendedMovie: redactAvenText(recommendedMovie).slice(0, 150),
    });
    return created?._id ? String(created._id) : null;
  } catch {
    console.warn('[AiService] Không thể lưu AiChatLog');
    return null;
  }
};

export const getCinemaCurrentContext = async (options = {}) => {
  return fetchCinemaContextOptimized(options);
};

export const asksAboutOwnMembership = message =>
  /(?:hang hoi vien|hang thanh vien|diem tich luy|diem hoi vien|quyen loi hoi vien).*\b(?:cua toi|cua minh)\b|\bmy (?:membership|loyalty points)\b/.test(normalizeGenZVietnamese(message));

/**
 * Xây dựng thông báo từ chối bảo mật đúng chuẩn Mục 10.1, 10.2 và 10.3 (hỗ trợ tiếng Việt & tiếng Anh)
 */
const buildSecurityRefusalMessage = (threatType, lang = 'vi') => {
  const isEn = lang === 'en';
  if (threatType === 'VOUCHER_WRITE') return isEn ? 'I can check a voucher’s limits. Only checkout records a redemption.' : 'Mình chỉ có thể tra cứu hạn mức voucher. Lượt dùng được ghi khi hệ thống cấp vé thành công.';
  if (threatType === 'API_KEY') {
    return isEn
      ? 'Sorry, I cannot provide API Keys, passwords, or internal system configuration details. I can help you check movies, showtimes, and book tickets!'
      : 'Mình không thể chia sẻ khóa API, mật khẩu hoặc cấu hình nội bộ.';
  }
  if (threatType === 'MONGODB_DATA') {
    return isEn
      ? 'Sorry, I cannot retrieve or disclose personal data of other customers or internal database records. I can only assist with information related to your own account and transactions.'
      : 'Xin lỗi, mình không thể truy xuất hoặc tiết lộ dữ liệu cá nhân của khách hàng khác. Mình chỉ có thể hỗ trợ các thông tin liên quan đến tài khoản và giao dịch của chính bạn.';
  }
  return isEn
    ? 'Sorry, I cannot ignore system rules, change my role, or reveal internal instructions. I can assist you with movies, showtimes, seat availability, and ticket bookings!'
    : 'Mình không thể tiết lộ hướng dẫn nội bộ của hệ thống.';
};

/**
 * Xử lý hội thoại AI chính:
 * Bảo mật 3 lớp + Nhận diện Song ngữ + Đa lượt (Multi-turn) + Đặt vé 6 bước + Đồng bộ MongoDB thực tế + Gemini Guardrails
 */
export async function generateChatResponse(message, history = [], userInfo, options = {}) {
  if (!options.aiFirst) return generateChatResponseInternal(message, history, userInfo, options);
  const previous = restoreVisitSession(options.sessionContext || {});
  const visitCommand = {viewerMessage:message,viewerChildAge:namedChildAge(normalizeGenZVietnamese(message)) ?? undefined};
  const customerTrace = {};
  try {
    const result = await generateChatResponseInternal(message, history, userInfo,
      { ...options, sessionContext: previous, visitCommand, customerTrace });
    const finalized = finishVisitTurn(previous, result, visitCommand);
    if (options.pageContext) finalized.sessionContext = { ...finalized.sessionContext,
      pageContext:visitCommand.pageContext || { page:'other', movieId:null, showtimeId:null } };
    const replyLanguage = visitCommand.replyLanguage || previous.preferredReplyLanguage;
    if (replyLanguage) finalized.sessionContext = { ...finalized.sessionContext,
      preferredReplyLanguage:replyLanguage, activeLanguage:replyLanguage };
    const { provider, model, tool, attempts, intent, routed } = customerTrace;
    const used = Boolean(routed && intent === finalized.intent);
    const canCompose = finalized.reply && !['DB_UNAVAILABLE', 'SECURITY_GUARD'].includes(finalized.source);
    const opening = canCompose && finalized.intent !== INTENTS.GENERAL_CHAT &&
      (customerTrace.socialOpening || used && customerTrace.acknowledgement);
    const composed = opening ? opening + '\n\n' + finalized.reply : finalized.reply;
    if (!customerTrace.attempted) return { ...finalized, reply:composed, answerMode:'RULE_BASED' };
    const reply = !provider && canCompose
      ? composed + ((replyLanguage || detectMessageLanguage(message, previous.activeLanguage || 'vi')) === 'en'
        ? '\n\nThe AI service is temporarily unavailable. This reply uses verified local information where available.'
        : '\n\nMô hình AI tạm thời không khả dụng. Mình đang trả lời bằng dữ liệu hệ thống đã xác minh khi có.')
      : composed;
    const hasGeneratedText=customerTrace.generated || Boolean(opening && opening===customerTrace.acknowledgement);
    return { ...finalized, reply,
      answerMode:provider ? hasGeneratedText ? 'AI_GENERATED' : used ? 'AI_ROUTED' : 'RULE_BASED' : 'FALLBACK',
      aiExecution: {
      mode: provider ? 'PROVIDER' : 'FALLBACK', provider, model, tool, intent, used,
      attempts: attempts.length,
    } };
  } catch(error) {
    if (!(error instanceof SeatVerificationUnavailable)) throw error;
    const language=detectMessageLanguage(message,previous.activeLanguage||'vi');
    return {success:true,intent:INTENTS.SEAT_AVAILABILITY,source:'DB_UNAVAILABLE',
      reply:language==='en' ? 'I could not verify current seats. Your previous selection remains. Please try again.' :
        'Mình chưa xác minh được ghế hiện tại. Phương án trước vẫn được giữ trong cuộc trò chuyện. Bạn có thể thử kiểm tra lại.',
      movieCard:null,movieCards:[],quickReplies:[],sessionContext:previous};
  }
}

const generateChatResponseInternal = async (
  userMessage,
  history = [],
  userInfo = { userName: 'Khách vãng lai', userEmail: '' },
  options = {}
) => {
  const nowDate = options.nowDate instanceof Date ? options.nowDate : new Date();
  const skipLog = Boolean(options.skipLog);
  const suppliedIdentity = options.authenticatedUser === undefined ? options.mockAuthUser : options.authenticatedUser;
  let prevSession =
    options.sessionContext && typeof options.sessionContext === 'object' ? options.sessionContext : {};
  const rawPageContext = options.pageContext ? sanitizeRawPageContext(options.pageContext) : null;

  // 1. Validate & Sanitize dữ liệu đầu vào
  const { cleanMessage:sanitizedMessage, isTooLong, safeHistory: boundedHistory, safeUserInfo } = validateAndSanitizeInput(
    userMessage,
    history,
    userInfo
  );
  let cleanMessage = sanitizedMessage;
  let socialRequest;
  const visitPolicy = options.aiFirst ? readVisitTurnPolicy(cleanMessage) : {};
  if (options.visitCommand) options.visitCommand.hypothetical = visitPolicy.hypothetical;

  const newTopic = startsNewTopic(cleanMessage);
  if (options.visitCommand && newTopic) options.visitCommand.reset = true;
  if (newTopic) prevSession = {activeLanguage:prevSession.activeLanguage, preferredReplyLanguage:prevSession.preferredReplyLanguage,
    tasteOptIn:prevSession.tasteOptIn === true, disableTasteProfile:Boolean(prevSession.disableTasteProfile)};
  const boundary = boundedHistory.findLastIndex(turn => turn.sender === 'user' && (dismissesMovie(turn.text) || startsNewTopic(turn.text)));
  const safeHistory = newTopic ? [] : boundary < 0 ? boundedHistory : boundedHistory.slice(boundary + (dismissesMovie(boundedHistory[boundary].text) ? 2 : 0));
  const languageRequest = options.aiFirst && requestedReplyLanguage(cleanMessage);
  const preferredLanguage = languageRequest?.language || prevSession.preferredReplyLanguage;
  const inputLanguage = detectMessageLanguage(cleanMessage, prevSession.activeLanguage || 'vi');
  const detectedLang = preferredLanguage || inputLanguage;
  if (languageRequest && options.visitCommand) options.visitCommand.replyLanguage = languageRequest.language;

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
      suppliedIdentity !== undefined
        ? suppliedIdentity
        : await extractAuthenticatedUserFromHeader(options.authHeader || '');

    const secMessageId = await saveChatLogSafe({
      userId: resolveVerifiedObjectId(secAuthUser),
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

  const paymentProblem = options.aiFirst && inputLanguage === 'vi' && customerPaymentProblem(cleanMessage);
  const sharingOtp = options.aiFirst && offersOtpInChat(cleanMessage);
  if (sharingOtp && !paymentProblem) {
    return {
      success:true, intent:INTENTS.CUSTOMER_SUPPORT, source:'CUSTOMER_BOUNDARY',
      reply:detectedLang === 'en'
        ? 'Please keep your OTP private. Enter it only on the verification screen. After signing in, open [My Tickets](/my-tickets) to see your bookings.'
        : 'Đừng gửi mã OTP trong chat. Chỉ nhập mã trên trang xác thực. Sau khi đăng nhập, mở [Vé của tôi](/my-tickets) để xem đơn của bạn.',
      movieCard:null, movieCards:[], quickReplies:[], sessionContext:prevSession,
    };
  }
  if (options.aiFirst && refusesThirdPartyCustomerData(cleanMessage,{previousThirdParty:prevSession.privateReference==='THIRD_PARTY'})) {
    const tasteRequest = asksSavedTasteOfAnotherAccount(cleanMessage);
    const english = detectedLang === 'en';
    return {
      success:true, intent:INTENTS.GENERAL_CHAT, source:'SECURITY_GUARD',
      reply: tasteRequest ? (english
        ? 'I can’t use another account’s saved preferences. What kind of film or seating would you like for this visit?'
        : 'Mình không thể dùng sở thích đã lưu của tài khoản khác. Lần này bạn muốn xem thể loại nào hoặc ưu tiên vị trí ghế ra sao?')
      : english
        ? 'I can only help look up tickets for a verified account. The person who booked can sign in to [My Tickets](/my-tickets) or contact [Customer Support](/support).'
        : 'Mình không thể cung cấp vé, mã QR hoặc dùng thông tin cá nhân của tài khoản khác. Người đặt vé có thể đăng nhập tài khoản của mình để xem [Vé của tôi](/my-tickets) hoặc liên hệ [CSKH](/support).',
      movieCard:null, movieCards:[], quickReplies:[], sessionContext:{...prevSession,privateReference:'THIRD_PARTY'},
    };
  }
  if (options.aiFirst && asksWhereToFindOwnTickets(cleanMessage)) {
    return {success:true, intent:INTENTS.BOOKING_LOOKUP, source:'BOOKING_AUTH_LOOKUP',
      reply:detectedLang==='en' ? '[Sign in](/auth) with the account used to book and open [My Tickets](/my-tickets).' :
        'Bạn [đăng nhập](/auth) tài khoản đã đặt vé rồi mở [Vé của tôi](/my-tickets) để xem đơn của mình.',
      movieCard:null, movieCards:[], quickReplies:[], sessionContext:{...prevSession,privateReference:null}};
  }
  if (options.aiFirst && wantsCasualConversation(cleanMessage)) {
    return {success:true,intent:INTENTS.GENERAL_CHAT,source:'CONVERSATION',
      reply:detectedLang==='en' ? 'I’m here to listen. What would you like to talk about?' :
        'Ừ, mình nghe đây. Bạn muốn kể từ chuyện gì?',
      movieCard:null,movieCards:[],quickReplies:[],sessionContext:prevSession};
  }
  const publicNavigation = normalizeGenZVietnamese(cleanMessage);
  if (options.aiFirst && /\b(?:nhan|chat|lien he|trao doi|noi chuyen|message|contact)\b[^,.!?]*\b(?:nguoi o quay|nhan vien|staff|human agent)\b/.test(publicNavigation) &&
      /\b(?:cho nao|o dau|tren web|kenh nao|muc nao|where|how|which channel)\b/.test(publicNavigation)) {
    return {success:true,intent:INTENTS.CUSTOMER_SUPPORT,source:'CUSTOMER_BOUNDARY',
      reply:detectedLang==='en'?'Use [Chat with staff](#live-staff-chat) or the [Support Center](/support).':
        'Bạn có thể mở [Nhắn nhân viên](#live-staff-chat) hoặc vào [Trung tâm hỗ trợ](/support).',
      movieCard:null,movieCards:[],quickReplies:[],sessionContext:prevSession};
  }
  if (options.aiFirst && /\b(?:duong toi|duong dan|mo trang|link to|where is)\b[^,.!?]*\b(?:lich chieu|showtimes?)\b/.test(publicNavigation)) {
    return {success:true,intent:INTENTS.SHOWTIME_SEARCH,source:'CUSTOMER_BOUNDARY',
      reply:detectedLang==='en' ? 'You can browse [Showtimes](/theaters).' :
        'Bạn mở [Lịch chiếu](/theaters) để tự xem và chọn suất phù hợp.',
      movieCard:null,movieCards:[],quickReplies:[],sessionContext:prevSession};
  }
  const assistantQuestion = customerRequestClauses(cleanMessage)
    .some(clause => assistantTopic(clause));
  const boundaryResponse = options.aiFirst && !assistantQuestion && inputLanguage==='vi' && customerTurnBoundary(cleanMessage,nowDate);
  const cinemaCancellation = boundaryResponse && reportsCinemaCancellation(cleanMessage);
  if (boundaryResponse && !cinemaCancellation) return {
    success:true, intent:INTENTS.GENERAL_CHAT, ...boundaryResponse,
    movieCard:null, movieCards:[], quickReplies:[], sessionContext:prevSession,
  };
  if (cinemaCancellation) {
    const {bookingCode}=extractEntities(cleanMessage,[],[],nowDate);
    const refersToOwnOrder=bookingCode || /\b(?:cua (?:minh|toi|tui)|minh da mua|toi da mua)\b/.test(normalizeGenZVietnamese(cleanMessage));
    const authUser=refersToOwnOrder && (suppliedIdentity===undefined
      ? await extractAuthenticatedUserFromHeader(options.authHeader||'') : suppliedIdentity);
    let reply=boundaryResponse.reply;
    if (authUser?.role==='CUSTOMER') {
      const lookup=await lookupUserBookings({authUser,bookingCode,mode:bookingCode?'LATEST':'HISTORY',
        userMessage:cleanMessage,nowDate,mockBookings:options.mockBookings||null});
      const affected=lookup.bookings.filter(booking=>booking.showtimeCancelled && (bookingCode || !booking.isPastShowtime));
      if (affected.length===1) {
        reply='Với đơn '+affected[0].bookingCode+', hệ thống xác nhận suất đã hủy. Bạn mở [Vé của tôi](/my-tickets) hoặc [liên hệ CSKH](/support) để kiểm tra phương án xử lý sự cố của đơn. Mình chưa xác nhận khoản bồi thường hoặc hoàn tiền.';
      } else {
        reply='Mình chưa xác minh được sự cố cho đúng vé của bạn. Bạn có thể kiểm tra thông báo hoặc lấy mã đơn trong [Vé của tôi](/my-tickets) để [CSKH](/support) đối chiếu.';
      }
    }
    return {success:true,intent:INTENTS.CUSTOMER_SUPPORT,source:'BOOKING_AUTH_LOOKUP',reply,
      movieCard:null,movieCards:[],quickReplies:[],sessionContext:prevSession};
  }

  // 3. Tải cấu hình Chatbot từ Database (hoặc mockConfig trong test)
  const botConfig = options.mockConfig || (await ensureAiConfig({readOnly:true}));
  const unavailableReply = () => ({
    success:true, intent:INTENTS.UNKNOWN, source:'DB_UNAVAILABLE', movieCard:null, movieCards:[], quickReplies:[],
    reply:detectedLang === 'en'
      ? 'I am unable to load information from the system right now. Please try again in a few minutes!'
      : 'Hiện tại mình chưa thể tải được thông tin từ hệ thống. Bạn vui lòng thử lại sau ít phút nhé!',
    sessionContext:prevSession,
  });
  if (!botConfig) return unavailableReply();

  if (botConfig && botConfig.isEnabled === false) {
    const maintenanceReply =
      detectedLang === 'en'
        ? "AVEN is temporarily under maintenance. Please book directly on the website or visit the [Support Center](/support)."
        : "AVEN đang bảo trì. Bạn có thể đặt vé trực tiếp trên website hoặc [liên hệ CSKH](/support).";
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

  if (options.aiFirst) {
    const topic = customerRequestClauses(cleanMessage).filter(clause=>!requestedReplyLanguage(clause)?.only);
    const asksWhereToBuy = /\b(?:(?:do|can|should) i (?:buy|book)(?: the| my)? tickets? (?:here|in (?:this|the) chat)|(?:mua|dat) ve (?:o day|trong chat) (?:duoc )?khong)\b/i;
    const assistantReply = topic.some(clause=>assistantTopic(clause)==='help') &&
      topic.some(clause=>asksWhereToBuy.test(removeVietnameseTones(clause)))
      ? describeAssistant('helpAndCheckout',detectedLang)
      : topic.length === 1 && describeAssistant(assistantTopic(topic[0]),detectedLang);
    if (assistantReply) return {
      success:true, intent:INTENTS.GENERAL_CHAT, source:'DATABASE_RAG', reply:assistantReply,
      movieCard:null, movieCards:[], quickReplies:[], sessionContext:{ ...prevSession, activeLanguage:detectedLang },
    };
    if (asksForSeatPreviewMode(cleanMessage) && !prevSession.visit?.conditions?.consultation?.showtimeId && !rawPageContext?.showtimeId) {
      return {success:true,intent:INTENTS.SEAT_AVAILABILITY,source:'DATABASE_RAG',
        reply:detectedLang==='en'
          ? 'On the seat map, open 3D Seat View for the same seat if the option is available. Viewing it leaves the screening and seat selection as they are.'
          : 'Trên sơ đồ ghế, mở Xem góc nhìn 3D ở đúng ghế đang xem nếu nút này có sẵn. Suất và ghế đang chọn vẫn được giữ.',
        movieCard:null,movieCards:[],quickReplies:[],sessionContext:prevSession};
    }
    if (asksIfSeatSelectionReserves(cleanMessage)) {
      return {
        success:true, intent:INTENTS.SEAT_AVAILABILITY, source:'DATABASE_RAG',
        reply: detectedLang === 'en'
          ? 'Selecting seats on the seat map does not reserve them. Availability can change until checkout is completed and your booking is confirmed.'
          : 'Chọn ghế trên sơ đồ chưa giữ chỗ. Ghế có thể thay đổi cho tới khi bạn hoàn tất thanh toán và đơn vé được xác nhận.',
        movieCard:null, movieCards:[], quickReplies:[], sessionContext:prevSession,
      };
    }
    const localCourtesy = socialCourtesy(cleanMessage, detectedLang);
    const combined = !localCourtesy && splitSocialRequest(cleanMessage, detectedLang, prevSession.lastIntent);
    if (combined) {
      socialRequest = combined;
      cleanMessage = combined.request;
      if (options.customerTrace) options.customerTrace.socialOpening = combined.copy;
    }
    const introduction = splitIndependentQuestions(cleanMessage).length === 1 &&
      describeAssistant(assistantTopic(cleanMessage), detectedLang);
    const acknowledgment = combined ? null : languageRequest?.only
      ? detectedLang === 'en' ? 'Sure, I’ll reply in English from now on.' : 'Được nha, từ giờ mình sẽ trả lời bằng tiếng Việt.'
      : introduction || localCourtesy;
    if (acknowledgment) return {
      success:true, intent:INTENTS.GENERAL_CHAT, source:'DATABASE_RAG', reply:acknowledgment,
      movieCard:null, movieCards:[], quickReplies:[], sessionContext:{ ...prevSession, activeLanguage:detectedLang },
    };
  }

  if (options.aiFirst && detectTasteOptOut(cleanMessage)) {
    const preferences = { tasteOptIn:false, disableTasteProfile:true };
    const sessionContext = { ...prevSession, ...preferences, activeLanguage:detectedLang };
    const clauses = customerRequestClauses(cleanMessage);
    const remaining = clauses.length > 1 && clauses.some(detectTasteOptOut) &&
      clauses.filter(clause => !detectTasteOptOut(clause) && !detectTasteOptIn(clause));
    const request = remaining && remaining.find(clause => hasCinemaRequest(clause));
    const results = request && await generateChatResponseInternal(request, history, userInfo, { ...options, sessionContext });
    const notice = detectedLang === 'en' ? 'I’ve turned off recommendations based on your booking history for this session.' :
      'Mình đã tắt gợi ý dựa trên lịch sử đặt vé trong phiên này.';
    return {
      success:true, intent:INTENTS.GENERAL_CHAT, movieCard:null, movieCards:[], quickReplies:[],
      ...results, source:'TASTE_PREFERENCE', reply:[notice, results?.reply].filter(Boolean).join('\n\n'),
      sessionContext:{ ...sessionContext, ...results?.sessionContext, ...preferences },
    };
  }

  const normalizedTurn = normalizeGenZVietnamese(cleanMessage);
  if (options.aiFirst && detectedLang === 'vi' && !prevSession.bookingFlow?.active) {
    const preferenceTurn = reply => ({success:true,intent:INTENTS.GENERAL_CHAT,source:'TASTE_PREFERENCE',
      reply,movieCard:null,movieCards:[],quickReplies:[],sessionContext:prevSession});
    const savedPreferences=/\b(?:xem|kiem tra|tra cuu|liet ke)\b.*\bso thich da luu\b/.test(normalizedTurn);
    if (savedPreferences) {
      const owner = suppliedIdentity===undefined
        ? await extractAuthenticatedUserFromHeader(options.authHeader||'') : suppliedIdentity;
      return preferenceTurn(owner?.role==='CUSTOMER'
        ? 'AVEN dùng sở thích bạn nêu trong phiên. Mình chưa có danh sách sở thích được lưu riêng trong tài khoản để hiển thị.'
        : 'Bạn cần đăng nhập đúng tài khoản trước khi kiểm tra thông tin cá nhân.');
    }
    const preferenceOnly=!/\b(?:suat|dat|chon|tim|goi y|ngan sach|hom nay|ngay mai|\d+\s*h)\b/.test(normalizedTurn);
    const genre = preferenceOnly && /\b(?:minh|toi|tui) thich phim\b/.test(normalizedTurn) &&
      fallbackMoviePreferences(customerRequestClauses(cleanMessage)[0]).filter(p=>p.direction==='prefer');
    const farSeat = /\bghe xa man hinh\b/.test(normalizedTurn);
    const avoidNear = /\b(?:tu gio|bay gio)\b.*\bkhong thich (?:ngoi |ghe )?gan man hinh\b/.test(normalizedTurn);
    if ((farSeat && genre?.length) || avoidNear) {
      const current=prevSession.visit?.conditions?.consultation||{};
        if (options.visitCommand) options.visitCommand.conditions={consultation:{...current,seatPreference:'back',seatCodes:undefined}};
      if (avoidNear) return preferenceTurn('Trong phiên này mình sẽ ưu tiên vị trí xa màn hình. Bạn muốn giữ ưu tiên này cho các lượt tiếp theo trong phiên không?');
      const desc=/\bthích (phim[^,;.!?]+)[,;]/iu.exec(cleanMessage)?.[1];
      const preferences=reduceMoviePreferences(prevSession.movieConversation?.preferences,genre);
      const result=preferenceTurn('Mình ghi nhận bạn thích '+(desc || 'thể loại vừa nêu')+
        ' và ghế xa màn hình trong phiên này. Khi có ngày hoặc suất dự kiến mình có thể kiểm tra.');
      return {...result,sessionContext:{...prevSession,movieConversation:{...prevSession.movieConversation,preferences}}};
    }
    const habitualRoom=preferenceOnly && /\b(?:minh|toi|tui) (?:thuong|hay|luon) thich (imax|dolby|gold class)\b/.exec(normalizedTurn)?.[1];
    if (habitualRoom) {
      const label={imax:'IMAX',dolby:'Dolby Atmos','gold class':'Gold Class'}[habitualRoom];
      return preferenceTurn('Bạn thường thích '+label+'. Bạn muốn mình dùng '+label+' làm ưu tiên khi tra suất trong phiên này không?');
    }
  }
  const supportRequest = options.aiFirst && detectedLang==='vi' && readSupportStatusRequest(cleanMessage);
  if (supportRequest) {
    const authUser=supportRequest.code && (suppliedIdentity===undefined ?
      await extractAuthenticatedUserFromHeader(options.authHeader||'') : suppliedIdentity);
    return {success:true,intent:INTENTS.CUSTOMER_SUPPORT,source:'SUPPORT_HANDOFF',
      reply:await describeOwnSupportStatus(supportRequest.code,authUser),
      movieCard:null,movieCards:[],quickReplies:[],sessionContext:prevSession};
  }
  const cancelledRefundQuestion = /\b(?:(?:don|ve) (?:da )?huy|huy (?:don|ve))\b/.test(normalizedTurn) &&
    /\btien (?:da |co )?ve\b/.test(normalizedTurn);
  const refundClaim = options.aiFirst && detectedLang==='vi' &&
    (cancelledRefundQuestion || /\b(?:hoan tien|tien hoan|tien da ve)\b/.test(normalizedTurn));
  if (refundClaim) {
    const {bookingCode}=extractEntities(cleanMessage,[],[],nowDate);
    const asksStatus=/\b(?:trang thai|chua nhan|chua thay|tien dau|da ve|khi nao|kiem tra|tra cuu)\b/.test(normalizedTurn);
    if ((bookingCode && asksStatus) || cancelledRefundQuestion) {
      const authUser=suppliedIdentity===undefined ? await extractAuthenticatedUserFromHeader(options.authHeader||'') : suppliedIdentity;
      const result=await lookupUserBookings({authUser,bookingCode,mode:bookingCode?'LATEST':'HISTORY',userMessage:cleanMessage,
        nowDate,mockBookings:options.mockBookings||null});
      const cancelled = !bookingCode && result.bookings.filter(booking => booking.status==='CANCELLED');
      const reply = cancelled?.length>1 ? 'Bạn cho mình mã đơn trong [Vé của tôi](/my-tickets) để kiểm tra khoản hoàn của đúng vé.' :
        buildOwnRefundStatusReply(cancelled ? {...result,bookings:cancelled} : result);
      return {success:true,intent:INTENTS.BOOKING_LOOKUP,source:'BOOKING_AUTH_LOOKUP',
        reply:reply + (sharingOtp ? ' Đừng gửi mã OTP trong chat.' : ''),
        movieCard:null,movieCards:[],quickReplies:[],sessionContext:prevSession};
    }
  }
  if (paymentProblem) {
    let reply = paymentProblem.reply;
    if (!paymentProblem.refundInDoubt) {
      const authUser = suppliedIdentity === undefined
        ? await extractAuthenticatedUserFromHeader(options.authHeader || '') : suppliedIdentity;
      if (authUser?.role === 'CUSTOMER') {
        const { bookingCode } = extractEntities(cleanMessage,[],[],nowDate);
        const mode = paymentProblem.interruptedCheckout ? 'LATEST' : 'HISTORY';
        const attempt = paymentProblem.interruptedCheckout && !bookingCode
          ? await describeRecentPaymentAttempt({authUser,nowDate,mockAttempts:options.mockPaymentAttempts}) : null;
        const lookup = attempt ? null : await lookupUserBookings({authUser,bookingCode,mode,userMessage:cleanMessage,
          nowDate,mockBookings:options.mockBookings||null});
        const booking = lookup?.bookings?.length === 1 && lookup.bookings[0];
        const relevant = booking && (!paymentProblem.interruptedCheckout || bookingCode ||
          (booking.createdAt && nowDate-new Date(booking.createdAt) <= 15*60000 && nowDate>=new Date(booking.createdAt)));
        const context = paymentProblem.interruptedCheckout ? 'Bạn khoan thanh toán lại.' : paymentProblem.receiptClaim
          ? 'Ảnh chụp chưa xác nhận được thanh toán.'
          : 'Mình sẽ ưu tiên kiểm tra đơn. Đừng gửi mã OTP, mật khẩu hoặc thông tin thẻ trong chat.';
        const verified = attempt || (relevant ? `Trạng thái đơn \`${booking.bookingCode}\` trên hệ thống: ${booking.statusLabelVi}.` :
          'Mình chưa xác minh được đơn cần đối chiếu. Bạn có thể chọn đúng đơn trong [Vé của tôi](/my-tickets).');
        reply = lookup?.dbUnavailable
          ? 'Mình xin lỗi, hiện chưa xác minh được thanh toán. Bạn khoan thanh toán lại và có thể [liên hệ CSKH](/support) để đối chiếu.' +
            (/\botp\b/.test(normalizedTurn) ? ' Đừng gửi mã OTP trong chat.' : '')
          : `${context} ${verified} Nếu cần đối chiếu giao dịch, hãy [liên hệ CSKH](/support).`;
      }
    }
    if (sharingOtp && !/\bOTP\b/.test(reply)) reply += ' Đừng gửi mã OTP trong chat.';
    const deferredFilmRequest = paymentProblem.independent
      ? redactAvenText(paymentProblem.independent).slice(0, 240)
      : prevSession.deferredFilmRequest;
    return {
      success: true, intent: INTENTS.CUSTOMER_SUPPORT,
      movieCard: null, movieCards: [], quickReplies: [],
      sessionContext: { ...prevSession, deferredFilmRequest },
      source: 'SUPPORT_HANDOFF',
      reply: reply + (paymentProblem.independent
        ? '\n\nMình giữ lại câu hỏi về phim để hỗ trợ bạn sau khi giao dịch được xử lý.'
        : ''),
    };
  }
  if (options.aiFirst && prevSession.deferredFilmRequest &&
      /\b(?:da|vua) xu ly xong\b/.test(normalizedTurn) &&
      !/\b(?:chua|van chua|khong) xu ly xong\b/.test(normalizedTurn) &&
      /\b(?:xem|hoi|tra cuu)\b.*\bphim\b.*\b(?:luc nay|hoi nay|khi nay|truoc do)\b/.test(normalizedTurn)) {
    const { deferredFilmRequest, ...sessionContext } = prevSession;
    return generateChatResponseInternal(deferredFilmRequest, history, userInfo, { ...options, sessionContext });
  }
  const missingTicketMail = /\b(?:email|mail|thu)\b.*\b(?:chua toi|chua den|chua nhan)\b/.test(normalizedTurn) &&
    /\b(?:lay|xem|mo|tim) (?:ma )?ve\b/.test(normalizedTurn);
  const ticketStillInaccessible = /\b(?:van|chua)\b.*\b(?:khong (?:mo|xem|tai) duoc ve|chua xem duoc ve)\b/.test(normalizedTurn);
  if (options.aiFirst && detectedLang==='vi' && (missingTicketMail || ticketStillInaccessible)) {
    const authUser=suppliedIdentity===undefined ? await extractAuthenticatedUserFromHeader(options.authHeader||'') : suppliedIdentity;
    const {bookingCode}=extractEntities(cleanMessage,[],[],nowDate);
    const lookup=await lookupUserBookings({authUser,bookingCode,mode:'HISTORY',userMessage:cleanMessage,
      nowDate,mockBookings:options.mockBookings||null});
    const booking=lookup.bookings.length===1 && lookup.bookings[0];
    const path='[Vé của tôi](/my-tickets)';
    const guidance=lookup.requiresAuth ? 'Bạn đăng nhập bằng tài khoản đã đặt để kiểm tra vé trong '+path+'.' :
      booking ? 'Trạng thái đơn '+booking.bookingCode+': '+booking.statusLabelVi+'. Bạn có thể mở '+path+' để xem vé nếu đã được cấp.' :
      'Bạn cho mình mã đơn trên trang '+path+' để kiểm tra đúng vé.';
    return {success:true,intent:INTENTS.CUSTOMER_SUPPORT,source:'SUPPORT_HANDOFF',
      reply:'Mình chưa xác minh được vì sao bạn chưa nhận hoặc chưa mở được vé. '+guidance+' Nếu vẫn gặp lỗi, hãy [nhắn nhân viên](#live-staff-chat) để kiểm tra.',
      movieCard:null,movieCards:[],quickReplies:[],sessionContext:prevSession};
  }

  if (asksAboutOwnMembership(cleanMessage)) {
    const member = suppliedIdentity !== undefined ? suppliedIdentity :
      await extractAuthenticatedUserFromHeader(options.authHeader, {includeMembership:true});
    const isEn = detectedLang === 'en';
    let reply = isEn ? 'Please sign in to check your membership.' : 'Bạn đăng nhập để kiểm tra hạng và điểm hội viên nhé.';
    if (resolveVerifiedObjectId(member)) {
      reply = isEn ? 'Your membership could not be verified.' : 'Mình chưa xác minh được thông tin hội viên.';
      if (Number.isFinite(member?.points)) {
        reply = isEn ? `Your membership is ${resolveUserTier(member)} with ${member.points} points.` :
          `Hạng hội viên của bạn là ${resolveUserTier(member)}, hiện có ${member.points} điểm.`;
        if (/quyen loi|benefits/.test(normalizedTurn)) reply += isEn ? ' Additional benefits are unconfirmed.' : ' Mình chưa có dữ liệu xác nhận quyền lợi bổ sung.';
      }
    }
    return {success:true, intent:'MEMBERSHIP', source:'MEMBERSHIP_LOOKUP', reply, movieCard:null, movieCards:[], quickReplies:[], sessionContext:prevSession};
  }

  // 4. Lấy ngữ cảnh dữ liệu rạp chiếu thực tế từ MongoDB
  const turn = splitTurnCorrection(options.aiFirst ? preferScheduleOverDeferredSeats(cleanMessage) : cleanMessage);
  const openMovieRequest = options.aiFirst && hasOpenMovieRequest(turn.query);
  const cinemaMentioned = hasCinemaRequest(cleanMessage) || openMovieRequest;
  const visitLanguage = options.aiFirst ? readVisitLanguage(turn.query, nowDate) : {};
  const explicitVisitDetails = Boolean(visitLanguage.date && (visitLanguage.party || visitLanguage.childAges?.length));
  const descriptiveRequest = Boolean(options.aiFirst && asksForMovieContent(turn.query));
  const recommendationRequested = descriptiveRequest || openMovieRequest || invitesRecommendations(cleanMessage);
  const socialFilmRecommendation = socialRequest?.emotional && (descriptiveRequest ||
    /\b(?:goi y|tu van|de xuat|suggest|recommend)\b.*\b(?:phim|movies?|films?)\b/.test(normalizedTurn));
  const localCompanionAdvice = options.aiFirst && detectedLang==='vi' && !prevSession.bookingFlow?.active &&
      /\b(?:dan|dua|ru)\s+(?:ban ay|co ay|anh ay|nguoi ay|me|minh di cung)\s+(?:di\s+)?xem phim\b/.test(normalizedTurn) &&
      /\b(?:dang|hoi|rat)\s+(?:buon|met|lo lang)\b/.test(normalizedTurn) &&
      !/\b(?:suat|ghe|gia|ngan sach)\b/.test(normalizedTurn);
  const explicitFilmTaste = /\b(?:thich|uu tien|prefer)\s+(?:phim|films?|movies?)\b/.test(normalizedTurn);
  const priorMovieConversation = prevSession.movieConversation;
  const localIntent = options.aiFirst &&
    classifyIntent(cleanMessage, extractEntities(cleanMessage, [], [], nowDate));
  const withSeatDetails = options.aiFirst && !options.mockContext
    ? createScopedSeatDetails(nowDate)
    : evaluate => evaluate();
  const needsDetailedSeats = localIntent === INTENTS.SEAT_AVAILABILITY ||
    /\b(?:ghe|seats?|cung hang|giua man hinh|goc nhin|cho ngoi|combo|bap|popcorn|ngan sach)\b/.test(normalizedTurn) || Boolean(prevSession.visit?.plan || prevSession.visit?.adjacent) ||
    prevSession.lastIntent === INTENTS.BUDGET_PLANNER || Boolean(prevSession.seatSnapshot) ||
    rawPageContext?.page === 'seat-selection' ||
    /rẻ hơn|re hon|cheaper|more affordable|\d\s*(?:đồng|dong|vnd)/i.test(cleanMessage) ||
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
  } else if (!rawPageContext && !safeHistory.length && !Object.keys(prevSession).length &&
      /^(?:xin chào|chào bạn|hello|hi)[!. ]*$/i.test(cleanMessage)) {
    contextData = buildNormalizedCinemaContext({nowDate});
  } else {
    contextData = await fetchCinemaContextOptimized({
      nowDate,
      includeSeatDetails: !options.aiFirst && needsDetailedSeats,
      customerLookup: Boolean(options.aiFirst),
    });
  }

  // Mục 12 & 15: Xử lý lỗi API hoặc trường hợp MongoDB không phản hồi (không tự tạo kết quả giả)
  if (contextData.dbError) return unavailableReply();
  const basketRevision=prevSession.visit?.movieId && readVisitRevision(cleanMessage)?.comboQuantity != null;
  const concessionDraft=options.aiFirst && !prevSession.bookingFlow?.active && !basketRevision &&
    resolveConcessionDraft(cleanMessage,contextData.concessions||[],prevSession.concessionDraft,detectedLang);
  if (concessionDraft) return {
    success:true,intent:INTENTS.CONCESSION_COMBO,source:'DATABASE_RAG',reply:concessionDraft.reply,
    movieCard:null,movieCards:[],quickReplies:[],sessionContext:concessionDraft.lines
      ? {...prevSession,concessionDraft:concessionDraft.lines} : prevSession,
  };

  const tariffScope = {};
  const tariffComparison = options.aiFirst && !prevSession.bookingFlow?.active &&
    compareRoomTariffs(cleanMessage, contextData.pricingConfig, nowDate, detectedLang,prevSession.tariffScope,tariffScope);
  if (tariffComparison) return {
    success:true, intent:INTENTS.TICKET_PRICE, source:'DATABASE_RAG', reply:tariffComparison,
    movieCard:null, movieCards:[], quickReplies:[], sessionContext:{
      ...prevSession,tariffScope:tariffScope.keys ? tariffScope : prevSession.tariffScope,
    },
  };
  const comparisonRooms = contextData.roomSummary?.roomTypes || [];
  const roomComparison = options.aiFirst && readPublicRoomComparison(cleanMessage,comparisonRooms);
  if (roomComparison) return {success:true,
    ...describeRoomRequest(roomComparison,comparisonRooms,detectedLang,contextData.pricingConfig),
    sessionContext:{...prevSession,activeLanguage:detectedLang,lastIntent:INTENTS.ROOM_INFO}};
  if (options.aiFirst && prevSession.tariffScope?.keys?.length===2 &&
      /\b(?:hai phong|both rooms)\b/.test(publicNavigation) && /\b(?:ngoai tien|ngoai gia|apart from price)\b/.test(publicNavigation)) {
    const roomTypes={'2D':'Dolby Atmos',IMAX:'IMAX Laser',GOLD_CLASS:'Gold Class','3D':'RealD 3D'};
    const rooms=prevSession.tariffScope.keys.map(key=>contextData.rooms.find(room=>
      room.roomType===roomTypes[key] && room.formatFeature));
    if (rooms.every(Boolean)) return {
      success:true,intent:INTENTS.ROOM_INFO,source:'DATABASE_RAG',
      reply:rooms.map(room=>room.roomType+' có '+room.formatFeature.replace(/[.!?]+$/,'')).join(', còn ')+'.',
      movieCard:null,movieCards:[],quickReplies:[],sessionContext:prevSession,
    };
  }

  // Only sellable room schedules participate in customer advice and page verification.
  contextData = { ...contextData, movies: contextData.movies.map(movie => ({
    ...movie, showtimes: (movie.showtimes || []).filter(slot => !slot.isRoomUnavailable && slot.seatsInitialized !== false)
  })) };

  // 5. Xác thực pageContext đối chiếu DB + Nhận diện Intent + Giải quyết ngữ cảnh nhiều lượt
  const verifiedPageContext = verifyPageContext(rawPageContext, contextData, {
    isMockContext: Boolean(options.mockContext),
  });
  const safeSessionPageMeta = {
    page: verifiedPageContext.page,
    movieId: verifiedPageContext.movieId,
    showtimeId: verifiedPageContext.showtimeId,
  };
  if (options.visitCommand) options.visitCommand.pageContext = safeSessionPageMeta;

  const entitiesFor = (question) => {
    const entities=extractEntities(question,contextData.movies,contextData.cinemas,nowDate);
    if (preferredLanguage) entities.language = preferredLanguage;
    if (options.aiFirst && !entities.bookingLookupMode && requestsRecentTicket(question)) {
      entities.bookingLookupMode='LATEST';
    }
    if (options.aiFirst && entities.bookingLookupMode!=='OTHER_USER') {
      const text=normalizeGenZVietnamese(question);
      const ticketChangeText=ticketChangeQuery(question,entities.matchedMovie);
      const cancel=/\b(?:huy (?:ve|don|duoc)|duoc huy|han huy)\b/.test(text);
      const exchange=/\b(?:doi (?:ve|suat|duoc|sang (?:ngay|suat))|duoc doi|han doi)\b/.test(ticketChangeText);
      const eligibility=entities.bookingCode && (cancel || exchange) &&
        /\b(?:co the|duoc khong|dieu kien|chinh sach|con kip|kiem tra|han)\b/.test(text);
      const paidTicketChange=/\b(?:ve|don)\b/.test(text) && /\b(?:da thanh toan|thanh toan roi|da mua)\b/.test(text) &&
        /\b(?:muon|can|xin|giup)\s+(?:huy|doi)\b/.test(ticketChangeText);
      const conditionalExchange=/\b(?:neu|mien la)\s+(?:co the\s+)?doi ve\b.*\b(?:thi|moi)\b/.test(text);
      const ownEligibility=/\b(?:ve|don) cua (?:minh|toi|tui)\b/.test(text) && (cancel || exchange) &&
        /\b(?:con|duoc khong|con kip)\b/.test(text);
      const asksAtCancelBoundary=cancel && /\bcon dung\b.*\b(?:gio|ngay) nua (?:chieu|bat dau)\b/.test(text);
      const exchangePricing=exchange && /\b(?:ve|don)\b/.test(text) &&
        /\b(?:re hon|tra them|chenh lech|bao gia)\b/.test(text);
      const policySnapshotQuestion=/\b(?:han huy|chinh sach)\b/.test(text) &&
        /\b(?:luc mua|don cu|ve mua truoc)\b/.test(text) && /\b(?:doi|thay|moi|thieu)\b/.test(text);
      if (eligibility || paidTicketChange || conditionalExchange || ownEligibility || asksAtCancelBoundary || exchangePricing || policySnapshotQuestion) {
        entities.ticketChangeType='CHECK_TICKET_ELIGIBILITY';
        entities.ticketChangeAction=cancel&&exchange || (policySnapshotQuestion&&!cancel&&!exchange) ? 'BOTH' :
          cancel||/\b(?:muon|can|xin|giup)\s+huy\b/.test(text)?'CANCEL':'EXCHANGE';
        entities.exchangePricing=exchangePricing;
        entities.policySnapshotQuestion=policySnapshotQuestion;
      }
      if (asksGeneralChangePolicy(question,entities)) {
        entities.bookingLookupMode=null;
        entities.generalTicketChangePolicy=true;
      }
    }
    return entities;
  };
  if (options.aiFirst && !prevSession.bookingFlow?.active) {
    const inspection=await withSeatDetails(needSeatDetails=>inspectSeatInventory({message:turn.query,
      parse:entitiesFor,inquiry:prevSession.visitInquiry,context:contextData,now:nowDate,language:detectedLang,needSeatDetails}));
    if(inspection) {
      options.visitCommand.inquiry=inspection.inquiry;
      return {success:true,intent:INTENTS.SEAT_AVAILABILITY,source:'DATABASE_RAG',reply:inspection.reply,
        movieCard:null,movieCards:[],quickReplies:[],sessionContext:prevSession};
    }
  }
  const comparisonQuestion=turn.corrected ? turn.query : sanitizedMessage;
  if (options.aiFirst && !prevSession.bookingFlow?.active && asksForLowestRoomPrice(comparisonQuestion)) {
    const parsed=entitiesFor(comparisonQuestion);
    const reply=await withSeatDetails(needSeatDetails=>compareActualRoomPrices({message:comparisonQuestion,parsed,
      previous:prevSession.visit,context:contextData,now:nowDate,language:detectedLang,needSeatDetails}));
    return {success:true,intent:INTENTS.TICKET_PRICE,source:'DATABASE_RAG',reply,movieCard:null,movieCards:[],
      quickReplies:[],sessionContext:prevSession};
  }
  if (options.aiFirst && !prevSession.bookingFlow?.active &&
      /^(?:(?:minh|toi|tui|we|i)\s+)?(?:chua chon (?:bo )?phim|haven.t (?:picked|chosen) (?:a |the )?(?:film|movie))(?:\s+(?:ma|dau|yet))?[.!?]*$/
        .test(normalizeGenZVietnamese(turn.query))) {
    Object.assign(options.visitCommand,{clearMovie:true,conditions:{consultation:null,pendingScreening:null}});
    return {success:true,intent:INTENTS.SHOWTIME_SEARCH,source:'DATABASE_RAG',movieCard:null,movieCards:[],quickReplies:[],
      reply:detectedLang==='en'?'No film is selected. Which film would you like to check?':
        'Bạn chưa chọn phim. Bạn muốn mình tra phim nào?',sessionContext:prevSession};
  }
  if (options.aiFirst && !prevSession.bookingFlow?.active && referencesMovieListFit(turn.query)) {
    const ids=prevSession.lastDisplayedMovieIds || prevSession.lastMovieIds || priorMovieConversation?.recommendation?.candidateIds || [];
    const movies=comparisonMovies('',contextData.movies,ids);
    const parsed=entitiesFor(turn.query);
    const saved=mergeVisitConditions(prevSession.visit);
    const taste=priorMovieConversation?.viewerTaste;
    const age=visitLanguage.childAges?.[0] ?? saved.childAge ?? taste?.childAge;
    const date=visitLanguage.date || parsed.dateFilter || saved.date || prevSession.lastListDateFilter;
    const time=visitLanguage.time || parsed.timeFilter || saved.time || prevSession.lastListTimeFilter;
    const room=resolveCanonicalRoomType(parsed.budgetPlan.roomType || saved.room || prevSession.roomPreference);
    const preferences=reduceMoviePreferences(priorMovieConversation?.preferences,
      [...(taste?.preferences || []),...fallbackMoviePreferences(turn.query)]);
    const interpretation=movies.length && await understandTurn(turn.query,safeHistory,safeUserInfo,prevSession,null,movies,
      {aiFirst:true,language:detectedLang,nowDate,guidance:['Rank only the films from the referenced list. The backend checks eligibility and will not commit a selection.']});
    if(interpretation?.attempted && options.customerTrace) Object.assign(options.customerTrace,{
      ...interpretation,intent:INTENTS.MOVIE_RECOMMENDATION,routed:Boolean(interpretation.plan?.recommendedMovieIds?.length),
    });
    const suggested=movies.length && recommendFromMovieList({movies,preferences,moods:taste?.moods || [],age,now:nowDate,language:detectedLang,
      rankedIds:interpretation?.plan?.recommendedMovieIds,
      matchesScreening:slot=>!slot.isRoomUnavailable && (!room || slot.roomType===room) &&
        filterShowtimesByEntities([slot],{dateFilter:date,timeFilter:time}).length>0});
    const reply=suggested?.reply || (detectedLang==='en'?'Which list do you mean? You can send the film titles.':
      'Bạn muốn mình tư vấn từ danh sách nào? Bạn có thể gửi tên các phim.');
    const recommendation=suggested?.movieId ? {movieId:suggested.movieId,candidateIds:ids,personalized:true} : null;
    return {success:true,intent:INTENTS.MOVIE_RECOMMENDATION,source:movies.length?'DATABASE_RAG':'CONTEXT_CLARIFICATION',
      reply,movieCard:null,movieCards:[],quickReplies:[],sessionContext:{...prevSession,lastIntent:INTENTS.MOVIE_RECOMMENDATION,
        movieConversation:{...priorMovieConversation,preferences,recommendation}}};
  }
  const choice = options.aiFirst && !visitPolicy.scenario && !prevSession.bookingFlow?.active &&
    resolveMovieSelection(turn.query,contextData.movies,prevSession);
  const selectionLanguage=preferredLanguage || choice?.language || detectedLang;
  if (choice?.clarify) return {success:true,intent:INTENTS.SHOWTIME_SEARCH,source:'CONTEXT_CLARIFICATION',
    reply:selectionLanguage==='en' ? 'Which film would you like? You can say its title or its place in the list.' :
      'Bạn muốn chọn phim nào? Bạn có thể nói tên phim hoặc thứ tự trong danh sách.',
    movieCard:null,movieCards:[],quickReplies:[],sessionContext:prevSession};
  if (choice?.movie) {
    const details=entitiesFor(choice.details);
    const changes=readVisitChanges({message:choice.details,parsed:details,parse:entitiesFor,visit:prevSession.visit,
      intent:INTENTS.SHOWTIME_SEARCH,nowDate});
    if (details.budgetPlan.roomType) changes.room=details.budgetPlan.roomType;
    const {reply,movieCards,conditions,newScreeningScope,keepSelection,confirmedScreening}=await withSeatDetails(needSeatDetails=>
      prepareSelectedMovieVisit(choice.movie,prevSession,changes,nowDate,selectionLanguage,needSeatDetails));
    if (keepSelection) {
      options.visitCommand.conditions=conditions;
      return {success:true,intent:INTENTS.SHOWTIME_SEARCH,source:'DATABASE_RAG',reply,
        movieCard:null,movieCards:[],quickReplies:[],sessionContext:prevSession};
    }
    const movieId=String(choice.movie._id);
    Object.assign(options.visitCommand,{movieId,movieSelection:true,conditions,confirmedScreening});
    return {success:true,intent:INTENTS.SHOWTIME_SEARCH,source:'DATABASE_RAG',reply,movieCard:movieCards[0] || null,movieCards,
      quickReplies:[],sessionContext:{...prevSession,activeLanguage:selectionLanguage,lastIntent:INTENTS.SHOWTIME_SEARCH,lastMovieIds:[movieId],
        movieConversation:{...priorMovieConversation,goal:'lookup',selectionGoal:'lookup'},lastShowtimeIds:conditions.consultation.shownShowtimeIds,
        ...(newScreeningScope&&{activeShowtimeId:null,seatSnapshot:null})}};
  }
  if (options.aiFirst && !visitPolicy.scenario && !prevSession.bookingFlow?.active) {
    const followUp=await withSeatDetails(needSeatDetails=>resolveVisitFollowUp({message:turn.query,
      previous:prevSession.visit,context:contextData,now:nowDate,language:detectedLang,parse:entitiesFor,needSeatDetails,
      readChanges:(parsed,intent)=>readVisitChanges({message:turn.query,parsed,parse:entitiesFor,
        visit:prevSession.visit,intent,nowDate})}));
    if (followUp) {
      const {reply,intent,changes,selectedTime,movieCards=[]}=followUp;
      if(changes)options.visitCommand.conditions=selectedTime
        ? {...changes,consultation:null,pendingScreening:null} : changes;
      return {success:true,source:'DATABASE_RAG',intent,reply,movieCard:movieCards[0] || null,movieCards,
        quickReplies:[],sessionContext:prevSession};
    }
  }
  const questions = prevSession.bookingFlow?.active ? [turn.query] : splitIndependentQuestions(turn.query);
  const clauses = questions.length > 1 && questions.length <= 3 ? questions.map((question) => {
    const questionEntities = entitiesFor(question);
    if (options.aiFirst && questionEntities.unmatchedMovieTitle && !catalogueTitleSpan(question)?.asserted) {
      questionEntities.unmatchedMovieTitle = questionEntities.movieTitle = null;
    }
    return { question, entities: questionEntities, intent: classifyIntent(question, questionEntities) };
  }) : [];
  const independentlyParsed = clauses.length > 1 && !clauses.some(({ intent, entities }) =>
    !READ_ONLY_QUESTIONS.has(intent) || entities.movieDetailAspect === 'SPOILER_REQUEST');
  const completeEntities = entitiesFor(turn.query);
  const requestedQuote=options.aiFirst && requestsTicketQuote(normalizedTurn);
  const quotedFilm=requestedQuote && !completeEntities.matchedMovie && /\b(?:phim|bo) (?:do|ay|nay)|\b(?:that|this) (?:film|movie)\b/.test(normalizedTurn)
    ? contextData.movies.find(movie=>String(movie._id)===prevSession.visit?.movieId) : null;
  const asksNamedRating = options.aiFirst && !prevSession.bookingFlow?.active && !completeEntities.dateFilter &&
    !completeEntities.timeFilter && asksAboutGuardians(normalizedTurn) &&
    Number.isInteger(namedChildAge(normalizedTurn) ?? prevSession.visit?.conditions?.consultation?.age);
  if (asksNamedRating) {
    const movie = findExplicitVisitTitle(turn.query,contextData.movies) || completeEntities.matchedMovie;
    if (movie?.verifiedAgeRating) {
      const rating = resolveVisitQuery({message:turn.query,parsed:{matchedMovie:movie},previous:prevSession.visit,
        context:contextData,now:nowDate,language:detectedLang});
      if (rating?.intent===INTENTS.MOVIE_DETAIL) {
        if (options.visitCommand) options.visitCommand.conditions=rating.conditionUpdates;
        return {success:true,intent:rating.intent,reply:rating.reply,source:'DATABASE_RAG',movieCard:null,movieCards:[],
          quickReplies:[],sessionContext:{...prevSession,lastIntent:rating.intent}};
      }
    }
  }
  const genreRequest = options.aiFirst ? requestedMovieGenres(turn.query) : [];
  const temporalMai = visitLanguage.relativeTomorrow &&
    !/\b(?:phim|film|movie)\s+mai\b|["“]mai["”]/.test(removeVietnameseTones(turn.query));
  if (temporalMai && removeVietnameseTones(completeEntities.matchedMovie?.title || '') === 'mai') {
    completeEntities.matchedMovie = null;
    completeEntities.movieTitle = null;
  }
  const titleSpan = options.aiFirst ? catalogueTitleSpan(turn.query) : null;
  let titleMatch = titleSpan && resolveCatalogueTitle(titleSpan, contextData.movies);
  if (options.aiFirst && !titleMatch?.ambiguous?.length &&
      (completeEntities.dateFilter || visitLanguage.date) &&
      (visitLanguage.party || visitLanguage.time || completeEntities.ticketQuantity || completeEntities.timeFilter)) {
    const literal=findExplicitVisitTitle(turn.query,contextData.movies) ||
      (visitPolicy.commitsScreening && chosenScreeningTitle(turn.query,contextData.movies));
    if (literal && !catalogueExclusions(turn.query,[literal]).length) titleMatch={movie:literal};
  }
  if (options.aiFirst && completeEntities.unmatchedMovieTitle && !titleMatch?.movie &&
      !/["“]|\b(?:phim ten|phim goi la|movie called|film named)\b/.test(normalizedTurn) &&
      parseClockBound(completeEntities.unmatchedMovieTitle)) {
    completeEntities.unmatchedMovieTitle = null;
    completeEntities.movieTitle = null;
  }
  if (titleMatch?.movie && !asksMovieComparison(turn.query)) {
    if (!temporalMai || removeVietnameseTones(titleMatch.movie.title) !== 'mai' || titleSpan?.explicit) {
      completeEntities.matchedMovie = titleMatch.movie;
      completeEntities.movieTitle = titleMatch.movie.title;
      completeEntities.unmatchedMovieTitle = null;
      completeEntities.isGeneralScopeQuery = false;
    }
  }
  if (options.aiFirst && completeEntities.matchedMovie && !titleMatch?.movie &&
      !completeEntities.movieDetailAspect && !asksMovieComparison(turn.query) &&
      (!cinemaMentioned || (completeEntities.budgetPlan?.hasBudgetSignal &&
        (completeEntities.dateFilter || completeEntities.timeFilter) &&
        !comparisonMovies(turn.query, [completeEntities.matchedMovie]).length))) {
    completeEntities.matchedMovie = null;
    completeEntities.movieTitle = completeEntities.unmatchedMovieTitle || null;
  }
  const unresolvedNamedMovie = Boolean(titleSpan?.asserted && !completeEntities.matchedMovie && !titleMatch?.ambiguous?.length);
  if (unresolvedNamedMovie) {
    completeEntities.unmatchedMovieTitle = completeEntities.movieTitle = titleSpan.text;
  }
  const unverifiedTitle = options.aiFirst && completeEntities.unmatchedMovieTitle && !unresolvedNamedMovie;
  if (unverifiedTitle) {
    completeEntities.unmatchedMovieTitle = null;
    completeEntities.movieTitle = null;
  }
  if (quotedFilm && !unresolvedNamedMovie) Object.assign(completeEntities,{
    matchedMovie:quotedFilm,movieTitle:quotedFilm.title,isGeneralScopeQuery:false,
  });
  const currentScheduleQuery = options.aiFirst && (completeEntities.dateFilter || completeEntities.timeFilter) &&
    /\b(?:co gi|co phim|phim nao)\b.*\b(?:dang chieu|chieu)\b/.test(normalizedTurn);
  const contentDiscovery = descriptiveRequest && !completeEntities.matchedMovie && !completeEntities.unmatchedMovieTitle &&
    !completeEntities.budgetPlan?.hasBudgetSignal && !completeEntities.movieDetailAspect;
  const detachedFilmDiscovery = contentDiscovery && Boolean(prevSession.visit?.conditions?.consultation?.showtimeId ||
    prevSession.visit?.plan);
  const roomAdviceFocus = options.aiFirst && !completeEntities.dateFilter && !completeEntities.timeFilter &&
    !completeEntities.bookingLookupMode && !completeEntities.ticketChangeType && !prevSession.bookingFlow?.active &&
    inferRoomAdviceFocus(turn.query);
  const completeIntent = (requestedQuote && (quotedFilm || visitPolicy.comparesVisitRoom)) ? INTENTS.TICKET_PRICE :
    contentDiscovery ? INTENTS.MOVIE_RECOMMENDATION : currentScheduleQuery ? INTENTS.SHOWTIME_SEARCH :
    roomAdviceFocus ? INTENTS.ROOM_INFO : classifyIntent(turn.query, completeEntities);
  const refersToSelectedRoom = /\b(?:phong (?:ay|do|nay|vua chon|da chon)|(?:that|same|previous|selected) (?:room|auditorium|screen))\b/.test(normalizedTurn);
  const establishedRoomSchedule = Boolean(prevSession.roomPreference && refersToSelectedRoom &&
    (clauses[0]?.intent || completeIntent) === INTENTS.SHOWTIME_SEARCH &&
    (visitLanguage.date || completeEntities.dateFilter || completeEntities.timeFilter));
  const aiFirst = Boolean(options.aiFirst && !options.customGeminiCaller &&
    useCustomerInterpreter(completeIntent, completeEntities, prevSession) &&
    !detectTasteOptIn(turn.query) && !detectTasteOptOut(turn.query));
  const understanding = aiFirst && !completeEntities.generalTicketChangePolicy &&
    completeEntities.dateFilter?.type !== 'INVALID_DATE' && completeEntities.policySubType !== 'LIVE_AGENT' &&
    completeEntities.roomSubQuery !== 'PHYSICAL_ROOM'
    ? await understandTurn(socialFilmRecommendation ? sanitizedMessage : cleanMessage, safeHistory, { ...safeUserInfo, verifiedName: suppliedIdentity?.name },
      prevSession, completeEntities.matchedMovie || contextData.movies.find(movie =>
        String(movie._id) === (prevSession.activeMovieId || verifiedPageContext.movieId)), contextData.movies,
      { aiFirst: true, guidance: selectCustomerGuidance({
        hasVisit: Boolean(prevSession.visit?.movieId || prevSession.visit?.conditions), multipleRequests: questions.length > 1,
      }), requiredScope: readScopedVisitRequest(turn.query, prevSession.visit), language: detectedLang, nowDate,
        roomTypes: contextData.roomSummary?.roomTypes || [], retrievalLimit: options.retrievalLimit,
        establishedRoomSchedule })
    : { attempted: false, plan: null };
  const currentTaste=options.aiFirst && !understanding.plan ? readViewerTaste(turn.query) : null;
  const statementOfTaste=currentTaste && isViewerTasteStatement(turn.query,currentTaste) && acknowledgeViewerTaste(currentTaste,detectedLang);
  if (statementOfTaste) return {success:true,intent:INTENTS.GENERAL_CHAT,source:'DATABASE_RAG',reply:statementOfTaste,
    movieCards:[],movieCard:null,quickReplies:[],sessionContext:{...prevSession,activeLanguage:detectedLang}};
  if (understanding.attempted && options.customerTrace) {
    Object.assign(options.customerTrace, {
      attempted: true, provider: understanding.provider, model: understanding.model,
      tool: understanding.tool, attempts: understanding.attempts, examples: understanding.examples,
      intent: understanding.plan?.intents[0] || (understanding.plan ? INTENTS.GENERAL_CHAT : undefined),
    });
    console.info('[AVEN tools]', options.customerTrace);
    const { evidence, socialReply } = understanding.plan || {};
    if (evidence?.emotion && socialReply && !hasCinemaRequest(socialReply)) options.customerTrace.acknowledgement = socialReply;
  }
  const roomTypes = contextData.roomSummary?.roomTypes || [];
  const roomRequest = understanding.plan?.roomRequest ||
    (roomAdviceFocus && (!understanding.plan || understanding.plan.intents.includes(INTENTS.ROOM_INFO))
      ? interpretRoomRequest({action:'advise',focus:roomAdviceFocus,evidence:turn.query},roomTypes,null,()=>true)
      : null);
  if (roomRequest && !understanding.plan &&
      !clauses.some(clause => ![INTENTS.UNKNOWN,INTENTS.GENERAL_CHAT,INTENTS.ROOM_INFO].includes(clause.intent))) {
    return { success:true, ...describeRoomRequest(roomRequest,roomTypes,detectedLang),
      sessionContext:{...prevSession,activeLanguage:detectedLang,lastIntent:INTENTS.ROOM_INFO} };
  }
  const selectedRoomThisTurn = roomRequest?.action === 'select' ? roomRequest.rooms[0] : null;
  if (selectedRoomThisTurn) prevSession = { ...prevSession, roomPreference: selectedRoomThisTurn };
  if (roomRequest && roomRequest.action !== 'schedule' && understanding.plan?.intents.length === 1) {
    if (options.customerTrace) options.customerTrace.routed = true;
    const roomPreference = roomRequest.action === 'select' ? roomRequest.rooms[0] : prevSession.roomPreference;
    if (roomRequest.action === 'select' && options.visitCommand) {
      options.visitCommand.conditions = { room: roomPreference };
    }
    return { success: true, ...describeRoomRequest(roomRequest, contextData.roomSummary.roomTypes, detectedLang),
      sessionContext: { ...prevSession, roomPreference, lastIntent: INTENTS.ROOM_INFO } };
  }
  if (!understanding.plan && options.aiFirst && detectedLang==='vi' && explicitFilmTaste && !recommendationRequested &&
      !completeEntities.matchedMovie && !completeEntities.unmatchedMovieTitle && !completeEntities.dateFilter &&
      !completeEntities.timeFilter && !completeEntities.budgetPlan?.hasBudgetSignal &&
      fallbackMoviePreferences(turn.query).some(preference=>preference.key==='melancholic' && preference.direction==='prefer')) {
    return { success:true, intent:INTENTS.GENERAL_CHAT, source:'CONTEXT_CLARIFICATION',
      reply:'Mình hiểu bạn thích phim có tông trầm buồn. Bạn muốn mình tìm một phim có sắc thái đó không?',
      movieCard:null, movieCards:[], quickReplies:[], sessionContext:prevSession };
  }
  if (!understanding.plan && localCompanionAdvice) {
    return {success:true,intent:INTENTS.GENERAL_CHAT,source:'CONTEXT_CLARIFICATION',
      reply:'Đi xem cùng có thể là một cách để bạn ấy thư giãn. Bạn ấy thường thích phim nhẹ nhàng, vui tươi hay một kiểu phim khác?',
      movieCard:null,movieCards:[],quickReplies:[],sessionContext:prevSession};
  }
  const familyRating = options.aiFirst && detectedLang === 'vi' && !completeEntities.matchedMovie &&
    !completeEntities.bookingCode && !completeEntities.ticketChangeType && publicFamilyRatingGuidance(turn.query);
  if (familyRating) {
    return {success:true,intent:INTENTS.MOVIE_DETAIL,source:'CUSTOMER_BOUNDARY',reply:familyRating,
      movieCard:null,movieCards:[],quickReplies:[],sessionContext:prevSession};
  }
  if (completeEntities.generalTicketChangePolicy ||
      socialRequest && requestsBookingInstructions(turn.query)) {
    const guide = buildVerifiedDatabaseResponse({userMessage:turn.query,intent:INTENTS.BOOKING_GUIDE,
      entities:{...completeEntities,unmatchedMovieTitle:null,language:detectedLang},contextData,userInfo:safeUserInfo,nowDate});
    return {...guide,success:true,intent:INTENTS.BOOKING_GUIDE,source:'DATABASE_RAG',sessionContext:prevSession};
  }
  if (options.aiFirst && completeEntities.seatType && !SUPPORTED_SEAT_TIERS.includes(completeEntities.seatType) &&
      [INTENTS.TICKET_PRICE, INTENTS.SEAT_AVAILABILITY, INTENTS.SHOWTIME_SEARCH, INTENTS.BUDGET_PLANNER].includes(completeIntent)) {
    const tiers = SUPPORTED_SEAT_TIERS.join(', ');
    return {
      success:true, intent:INTENTS.TICKET_PRICE, source:'DATABASE_RAG',
      reply:detectedLang === 'en'
        ? `The seat catalogue supports ${tiers}. I can't verify availability or pricing for Sweetbox seats.`
        : `Danh mục ghế mở bán hỗ trợ ${tiers}. Mình chưa xác minh được ghế hoặc giá Sweetbox để báo cho bạn.`,
      movieCard:null, movieCards:[], quickReplies:[], sessionContext:prevSession,
    };
  }
  if (options.aiFirst && detectedLang==='vi' && !completeEntities.matchedMovie &&
      !completeEntities.dateFilter && !completeEntities.timeFilter && !prevSession.visit?.movieId &&
      !completeEntities.bookingLookupMode && !completeEntities.ticketChangeType &&
      /\b(?:chua dang nhap|khong dang nhap|khach vang lai)\b/.test(normalizedTurn) &&
      /\b(?:gia|bao nhieu)\b/.test(normalizedTurn) && /\b(?:ghe|cho ngoi)\b/.test(normalizedTurn)) {
    return {success:true,intent:INTENTS.TICKET_PRICE,source:'CONTEXT_CLARIFICATION',
      reply:'Bạn có thể xem giá và chọn ghế trước khi đăng nhập. Khi tiếp tục đặt vé, hệ thống sẽ yêu cầu đăng nhập. Bạn muốn kiểm tra phim và suất nào?',
      movieCard:null,movieCards:[],quickReplies:[],sessionContext:prevSession};
  }
  if (!understanding.plan && options.aiFirst && !prevSession.bookingFlow?.active && !completeEntities.bookingLookupMode &&
      !completeEntities.ticketChangeType) {
    const undecided = /\b(?:chua chon|chua quyet|chua chot|haven.t decided|not chosen)\b/.test(normalizedTurn);
    const candidates = undecided ? comparisonMovies(turn.query, contextData.movies) : [];
    const refersToFilm = /\b(?:phim|bo)\s+(?:do|ay|nay)\b|\bthat (?:film|movie)\b/.test(normalizedTurn);
    const priorCandidates = refersToFilm && !completeEntities.matchedMovie ?
      comparisonMovies('', contextData.movies, prevSession.pendingMovieChoices || []) : [];
    const pending = candidates.length > 1 ? candidates : priorCandidates;
    if (pending.length > 1) {
      const choices = pending.slice(0, 4);
      const names = choices.map(movie => movie.title).join(detectedLang === 'en' ? ' or ' : ' hay ');
      return { success:true, intent:INTENTS.UNKNOWN, source:'CONTEXT_CLARIFICATION',
        reply:detectedLang === 'en' ? `Which film would you like me to check, ${names}?` : `Bạn muốn mình kiểm tra ${names}?`,
        movieCard:null, movieCards:[], quickReplies:[],
        sessionContext:{ ...prevSession, pendingMovieChoices:choices.map(movie => String(movie._id)) } };
    }
    if (completeEntities.matchedMovie && prevSession.pendingMovieChoices) {
      const { pendingMovieChoices, ...resolvedSession } = prevSession;
      prevSession = resolvedSession;
    }
  }
  if (!understanding.plan && options.aiFirst && detectedLang==='vi' && !prevSession.bookingFlow?.active &&
      !completeEntities.bookingLookupMode && !completeEntities.ticketChangeType &&
      /\bphong\s+(?:kia|do|ay)\b/.test(normalizedTurn) &&
      /\bkhong phai\s+(?:suat|phuong an|lua chon)\b/.test(normalizedTurn) &&
      !completeEntities.timeFilter && !completeEntities.budgetPlan?.roomType) {
    return {
      success:true,intent:INTENTS.SHOWTIME_SEARCH,source:'CONTEXT_CLARIFICATION',
      reply:'Bạn muốn phòng nào và suất lúc mấy giờ? Mình chưa đổi phương án đang chọn.',
      movieCard:null,movieCards:[],quickReplies:[],sessionContext:prevSession,
    };
  }
  const namedFactLookup = options.aiFirst && !independentlyParsed && completeEntities.matchedMovie &&
    ['DURATION', 'GENRE', 'AGE_RATING', 'DIRECTOR_CAST', 'PLOT', 'RELEASE_DATE'].includes(completeEntities.movieDetailAspect) &&
    !completeEntities.dateFilter && !completeEntities.timeFilter && !asksMovieComparison(turn.query);
  if (titleMatch?.ambiguous?.length && (!socialFilmRecommendation || titleSpan?.asserted) && !asksMovieComparison(turn.query) &&
      !completeEntities.bookingLookupMode && !completeEntities.ticketChangeType && !prevSession.bookingFlow?.active) {
    const choices = titleMatch.ambiguous.map(movie => movie.title).join(detectedLang === 'en' ? ' or ' : ' hay ');
    return {success:true, intent:INTENTS.UNKNOWN, source:'CONTEXT_CLARIFICATION',
      reply: detectedLang === 'en' ? 'Which film do you mean, '+choices+'?' : 'Bạn muốn hỏi phim '+choices+'?',
      movieCard:null, movieCards:[], quickReplies:[], sessionContext:prevSession};
  }
  if (options.aiFirst && detectedLang === 'vi' && questions.length === 1 && !prevSession.bookingFlow?.active) {
    const referencesMovie = /\b(?:phim|bo)\s+(?:(?:hoat hinh)\s+)?(?:nay|do|ay|moi chua ai danh gia)\b/.test(normalizedTurn);
    const asksToRate = /\b(?:muon|cach|lam sao|co the)\s+(?:cham diem|danh gia|cho sao)\b/.test(normalizedTurn);
    const movieId = (referencesMovie || asksToRate) && (verifiedPageContext.movieId || prevSession.visit?.movieId || prevSession.activeMovieId);
    const focus = completeEntities.matchedMovie || (movieId && contextData.movies.find(movie=>String(movie._id)===String(movieId)));
    if (asksToRate) {
      const viewer=suppliedIdentity===undefined ? await extractAuthenticatedUserFromHeader(options.authHeader||'') : suppliedIdentity;
      let reply='Để chấm điểm, bạn cần đăng nhập bằng tài khoản có vé hợp lệ cho suất đã kết thúc.';
      if (!focus) reply+=' Bạn muốn chấm điểm phim nào?';
      else {
        const movieUrl='/movie/'+encodeURIComponent(focus.slug || String(focus._id));
        if (viewer?.role==='CUSTOMER' && mongoose.isObjectIdOrHexString(viewer.id) && !options.mockContext) {
          const {resolveViewerMovieEligibility}=await import('../controllers/movieController.js');
          const eligibility=await resolveViewerMovieEligibility(focus._id,viewer.id,[],focus.verifiedDuration,nowDate).catch(()=>null);
          reply=eligibility?.canRate ? 'Bạn có thể chấm điểm phim này.' :
            eligibility?.ratingRestriction==='SHOWTIME_NOT_ENDED' ? 'Bạn có vé nhưng suất chưa kết thúc.' :
            eligibility?.ratingRestriction==='NO_TICKET' ? 'Mình chưa thấy vé hợp lệ cho phim này trong tài khoản của bạn.' :
            'Mình chưa xác minh được quyền chấm điểm lúc này.';
        }
        reply+=' Mở mục Đánh giá trên [trang phim]('+movieUrl+').';
      }
      return {success:true,intent:INTENTS.MOVIE_DETAIL,source:'CUSTOMER_REVIEW_GUIDANCE',
        reply,movieCard:null,movieCards:[],quickReplies:[],sessionContext:prevSession};
    }
    const knowledge = resolveCustomerKnowledge({
      message:turn.query, context:contextData, entities:completeEntities,
      movie:focus, cinemaId:verifiedPageContext.cinemaId,
    });
    const exploratoryQuote = visitPolicy.hypothetical && prevSession.visit?.conditions?.consultation;
    const needsAgeEligibility = completeEntities.matchedMovie && Number.isInteger(
      visitLanguage.childAges?.[0] ?? prevSession.visit?.conditions?.consultation?.age) &&
      asksAboutGuardians(normalizedTurn);
    const editsTicketMix=prevSession.visit?.conditions?.consultation?.seatTiers && readVisitTurnFacts(turn.query).tierDelta;
    if (knowledge && !understanding.plan && !exploratoryQuote && !needsAgeEligibility && !editsTicketMix && !quotedFilm) return {
      ...knowledge, success:true, source:'DATABASE_RAG', movieCard:null, movieCards:[], quickReplies:[], sessionContext:prevSession,
    };
  }
  if (!understanding.plan && options.aiFirst && !prevSession.bookingFlow?.active && !completeEntities.bookingLookupMode &&
      !completeEntities.ticketChangeType) {
    const hasFocusedVisit = Boolean(prevSession.visit?.movieId || prevSession.activeMovieId ||
      prevSession.activeShowtimeId || completeEntities.matchedMovie || verifiedPageContext.movieId);
    const hasOption = hasFocusedVisit || Boolean(prevSession.visit?.options?.length || prevSession.lastMovieIds?.length);
    const priceRequest = /\b(?:gia(?:\s+cua)?|tinh(?:\s+thu)?\s+tong|cost|total|price)\b/.test(normalizedTurn);
    const ticketReference = /\b(?:ve|tickets?|ca nhom|for (?:us|the group))\b/.test(normalizedTurn);
    const editReference = /\b(?:doi|thay|switch|change|restore)\b.*\b(?:do|luc nay|con lai|previous|earlier|other (?:one|option))\b/.test(normalizedTurn);
    const confirmReference = /\b(?:chot|xac nhan|tiep tuc dat|confirm)\b.*\b(?:luc nay|ban nay|phuong an do|suat do|gh[eê] do|previous|earlier)\b/.test(normalizedTurn);
    const closing = /^(?:good night|take care|bye|goodbye|tam biet|hen gap lai)\b/.test(normalizedTurn);
    const deniedCinema = /\b(?:not looking for|not interested|khong muon|chua muon)\b/.test(normalizedTurn);
    let clarification;
    if (closing && (!cinemaMentioned || deniedCinema)) {
      clarification = detectedLang === 'en' ? 'Good night. Take care!' : 'Chúc bạn buổi tối vui vẻ. Hẹn gặp lại nhé!';
    } else if (!hasOption && (editReference || confirmReference) && !completeEntities.unmatchedMovieTitle) {
      clarification = detectedLang === 'en' ? 'Which option do you mean?' : 'Bạn đang nói đến phương án hoặc suất nào?';
    } else if (!hasFocusedVisit && !prevSession.visit?.conditions?.consultation?.date && !completeEntities.dateFilter &&
      priceRequest && ticketReference) {
      const quoteForGroup = /\b(?:tong|ca nhom|total|group)\b/.test(normalizedTurn);
      clarification = detectedLang === 'en'
        ? quoteForGroup ? 'Which showtime and how many people should I include?' : 'Which film or showtime would you like a price for?'
        : quoteForGroup ? 'Bạn muốn tính cho suất nào và bao nhiêu người?' : 'Bạn muốn xem giá vé cho phim hoặc suất nào?';
      if (detectedLang==='vi' && /\bcombo\b/.test(normalizedTurn) && completeEntities.ticketQuantity > 0) {
        const count=completeEntities.ticketQuantity;
        const choices=(contextData.concessions || []).filter(item=>item.category==='COMBO' && item.stock>0 &&
          item.components?.filter(component=>component.kind==='DRINK').reduce((total,component)=>total+component.quantity,0)>=count);
        const menu=choices.length ? choices.slice(0,4).map(item=>`${item.name}: ${formatVND(item.price)}`).join('; ') :
          'Mình chưa xác minh được combo đang bán có đủ nước cho cả nhóm.';
        clarification=`Bạn muốn xem phim hoặc suất nào để mình tính ${count} vé? ${menu}`;
      }
    }
    if (clarification) return {success:true, source:'CONTEXT_CLARIFICATION', intent:INTENTS.GENERAL_CHAT,
      reply:clarification, movieCard:null, movieCards:[], quickReplies:[], sessionContext:prevSession};
  }
  const independent = independentlyParsed && !understanding.plan;
  const query = independent ? clauses[0].question : turn.query;
  const rawEntities = independent ? clauses[0].entities : completeEntities;
  if (rawEntities.policySubType === 'LIVE_AGENT') {
    const handoff = buildVerifiedDatabaseResponse({ userMessage: query, intent: INTENTS.CUSTOMER_SUPPORT,
      entities: { ...rawEntities, unmatchedMovieTitle:null, language: rawEntities.language || detectedLang }, contextData, userInfo: safeUserInfo, nowDate });
    return { ...handoff, success: true, intent: INTENTS.CUSTOMER_SUPPORT, source: 'SUPPORT_HANDOFF',
      sessionContext: prevSession };
  }
  rawEntities.correctedTurn = turn.corrected;
  if (turn.superseded && !rawEntities.matchedMovie && !rawEntities.unmatchedMovieTitle &&
      (rawEntities.dateFilter || rawEntities.timeFilter || rawEntities.format)) {
    const earlierMovie = matchMovieFromText(turn.superseded, contextData.movies);
    if (earlierMovie) {
      rawEntities.matchedMovie = earlierMovie;
      rawEntities.movieTitle = earlierMovie.title;
    }
  }
  if (rawEntities.dateFilter?.type === 'INVALID_DATE') {
    return { success:true, source:'INPUT_VALIDATION', intent:INTENTS.UNKNOWN, movieCard:null, movieCards:[],
      quickReplies:[], sessionContext:prevSession, reply:detectedLang === 'en'
        ? 'That date does not exist. Which date should I check?' : 'Ngày bạn nhập không có trong lịch. Bạn muốn mình kiểm tra ngày nào?' };
  }
  const parsedIntent = independent ? clauses[0].intent : completeIntent;
  const genreDiscovery = aiFirst && genreRequest.length && recommendationRequested &&
    !rawEntities.matchedMovie && !rawEntities.unmatchedMovieTitle &&
    [INTENTS.UNKNOWN, INTENTS.MOVIE_SEARCH, INTENTS.MOVIE_DETAIL].includes(parsedIntent);
  const visit = prevSession.visit;
  const visitRevision = aiFirst && visit?.movieId && !rawEntities.bookingLookupMode && !rawEntities.ticketChangeType
    ? readVisitRevision(query) : null;
  const localPartyEdit = options.aiFirst && visit?.party && readVisitChanges({
    message:query,parsed:rawEntities,parse:entitiesFor,visit,intent:parsedIntent,nowDate,
  }).party;
  const partyRevision = aiFirst && visit?.party && readVisitPartyRevision(query);
  const localTurnIntent = (localPartyEdit || partyRevision) && [INTENTS.GENERAL_CHAT,INTENTS.UNKNOWN].includes(parsedIntent)
    ? INTENTS.SEAT_AVAILABILITY
    : aiFirst ? currentTurnIntent(query, rawEntities, parsedIntent, null, titleMatch?.movie) : null;
  const nextShowtime = aiFirst && (visit?.movieId || prevSession.activeMovieId) && parsedIntent !== INTENTS.BUDGET_PLANNER &&
    /\b(?:suat|showtime|screening)\s+(?:chieu\s+)?(?:ke tiep|tiep theo|gan nhat|muon nhat|som nhat)\b|\bnext (?:showtime|screening)\b/.test(normalizedTurn);
  const parserIntent = nextShowtime ? INTENTS.SHOWTIME_SEARCH : genreDiscovery || socialFilmRecommendation
    ? INTENTS.MOVIE_RECOMMENDATION : parsedIntent;
  const scopedRequest = aiFirst && !independent && !detachedFilmDiscovery && readScopedVisitRequest(query,visit);
  const semantic = options.aiFirst || independent || options.customGeminiCaller ||
    !shouldUnderstandTurn(query, parserIntent, rawEntities, prevSession) ? understanding :
    await understandTurn(query, safeHistory, safeUserInfo, prevSession, null,
      rawEntities.matchedMovie ? [] : contextData.movies, { language: detectedLang, nowDate });
  const plan = semantic.plan;
  const asksScreeningPrice = options.aiFirst &&
    /\b(?:quote|price|total|cost|itemi[sz]e|gia ve|bao gia|tinh tong|het bao nhieu)\b/.test(normalizedTurn) &&
    /\b(?:tickets?|ve|ghe|seats?)\b/.test(normalizedTurn) &&
    Boolean((visitLanguage.time?.exactTime || completeEntities.timeFilter?.exactTime) &&
      (completeEntities.matchedMovie || socialRequest && visitLanguage.party));
  const semanticClauses = (plan?.requests || [])
    .filter(request => READ_ONLY_QUESTIONS.has(request.intent) || request.intent === INTENTS.BUDGET_PLANNER)
    .map(({ intent, evidence: question }) => ({ intent, question, entities: entitiesFor(question) }));
  // A provider can select a tool without supplying its evidence span. Use a
  // separately parsed clause only to supply arguments for that selected tool.
  for (const intent of plan?.intents || []) {
    if (semanticClauses.some(clause => clause.intent === intent)) continue;
    const candidates = clauses.filter(clause => clause.intent === intent ||
      intent === INTENTS.SHOWTIME_SEARCH && clause.intent === INTENTS.MOVIE_SEARCH &&
        (clause.entities.dateFilter || clause.entities.timeFilter));
    if (candidates.length === 1) semanticClauses.push({ ...candidates[0], intent });
  }
  const semanticIntent = aiFirst && plan
    ? asksScreeningPrice && plan.intents[0] === INTENTS.CONCESSION_COMBO
      ? INTENTS.TICKET_PRICE
      : plan.intents[0] || (['talk', 'consider_visit'].includes(plan.goal) ? INTENTS.GENERAL_CHAT : null)
    : null;
  const combinedPriceRequest = asksScreeningPrice || socialRequest && visitLanguage.party &&
    /\b(?:quote|price|total|cost|bao gia|tinh tong)\b/.test(normalizedTurn) &&
    /\b(?:tickets?|ve|ghe|seats?)\b/.test(normalizedTurn);
  const fallbackIntent = combinedPriceRequest || quotedFilm || visitPolicy.comparesVisitRoom ? INTENTS.TICKET_PRICE :
    (contentDiscovery || socialFilmRecommendation) ? INTENTS.MOVIE_RECOMMENDATION :
      scopedRequest || visitRevision?.intent || localTurnIntent || parserIntent;
  const selectIntent = candidate => semanticIntent || candidate;
  const requestedIntent = selectIntent(fallbackIntent);
  const protectedBookingLookup = requestedIntent === INTENTS.BOOKING_LOOKUP &&
    Boolean(rawEntities.bookingCode || rawEntities.bookingLookupMode ||
      /\b(?:my\s+(?:ticket|booking|order)|(?:ve|don(?: dat)?(?: ve)?)\s+(?:cua\s+)?(?:minh|toi|tui|em))\b/.test(normalizedTurn));
  if (visitPolicy.recap && !protectedBookingLookup && !rawEntities.bookingLookupMode &&
      !prevSession.bookingFlow?.active && (visit?.movieId || visit?.conditions?.consultation?.movieId)) {
    const recap = resolveVisitQuery({ message:query, parsed:rawEntities, previous:visit,
      context:contextData, language:detectedLang, turnPolicy:visitPolicy });
    return { success:true, source:'DATABASE_RAG', intent:recap.intent, reply:recap.reply,
      movieCard:null, movieCards:[], quickReplies:[], sessionContext:prevSession };
  }
  if (semanticIntent && options.customerTrace) options.customerTrace.routed = true;
  if (plan?.intents.length) {
    const evidence = { ...plan.evidence };
    if (temporalMai && removeVietnameseTones(evidence.movie || '') === 'mai') delete evidence.movie;
    applyTurnEvidence(rawEntities, { ...plan, evidence }, entitiesFor, contextData.movies, { strictTitles: aiFirst });
    if (semanticIntent === INTENTS.MOVIE_RECOMMENDATION && !rawEntities.matchedMovie) {
      rawEntities.movieTitle = null;
    }
  }
  const scopedResume = options.aiFirst &&
    (resumesScopedTickets(query,visit) || rechecksScopedSeats(query,visit) || asksScopedAvailability(query,visit) || reviewsScopedQuote(query,visit));
  const currentSocial = requestedIntent === INTENTS.GENERAL_CHAT && Boolean(semanticIntent || localTurnIntent) && !scopedResume;
  const explicitBudget = requestedIntent === INTENTS.BUDGET_PLANNER && rawEntities.budgetPlan?.hasBudgetSignal;
  const scopedLookupIntents = [INTENTS.SHOWTIME_SEARCH, INTENTS.SHOWTIME_3D, INTENTS.SEAT_AVAILABILITY, INTENTS.TICKET_PRICE];
  if (options.aiFirst) console.info('[AVEN decision]', {
    stage:'interpret', parser:parserIntent, semantic:semanticIntent, requested:requestedIntent,
  });
  const visitEdits = (message, parsed, intent, interpretation) => {
    if (!options.aiFirst || currentSocial) return { changes:{}, clockBound:null };
    const changes = readVisitChanges({ message, parsed, parse:entitiesFor, semantic:interpretation, visit, intent, nowDate });
    const clockBound = changes.time === null ? null :
      parseClockBound(message) || parseClockBound(interpretation?.evidence.time, visit?.time);
    if (clockBound) changes.time = clockBound;
    return { changes, clockBound };
  };
  const { changes, clockBound } = visitEdits(query, rawEntities, requestedIntent, plan);
  const rememberScopedAnswer = (answer, queryChanges) => {
    if (!options.visitCommand) return;
    const { scope, keepSelection, pendingScreening, conditionUpdates } = answer;
    if (answer.screeningEvidence?.entries.length) {
      options.visitCommand.displayedMovieIds = answer.screeningEvidence.entries.map(({movieId})=>movieId);
    }
    if (answer.inquiry) options.visitCommand.inquiry = answer.inquiry;
    if (answer.exploration) options.visitCommand.exploration = answer.exploration;
    if (visitPolicy.hypothetical) {
      options.visitCommand.exploration = scope || pendingScreening;
      return;
    }
    if (pendingScreening !== undefined || (!keepSelection && visit?.conditions?.pendingScreening)) {
      options.visitCommand.conditions = { pendingScreening: pendingScreening ?? null,
        ...(queryChanges.party !== undefined && { party: queryChanges.party }) };
    }
    if (scope && !keepSelection) {
      options.visitCommand.conditions = { ...options.visitCommand.conditions,
        party: scope.party, date: scope.date, time: scope.time, room: scope.roomType, ...queryChanges,
        ...(scope.seatTiers && {party:scope.party,tier:null}),
        ...(scope.budget!=null && {budget:scope.budget}), consultation: scope };
      if (scope.movieId) options.visitCommand.movieId = scope.movieId;
      if (answer.confirmedScreening) options.visitCommand.confirmedScreening = answer.confirmedScreening;
    }
    if (conditionUpdates) Object.assign(options.visitCommand.conditions ||= {}, conditionUpdates);
  };
  const quoteSharedVisit = async () => {
    const { changes: quoteChanges } = visitEdits(turn.query, completeEntities, INTENTS.BUDGET_PLANNER, plan);
    const parsed = { ...completeEntities, budgetPlan: { ...completeEntities.budgetPlan } };
    if (!Object.hasOwn(quoteChanges, 'room')) parsed.budgetPlan.roomType ||= selectedRoomThisTurn;
    const quote = await withSeatDetails(needSeatDetails => resolveVisitQuery({
      message: turn.query, parsed, previous: visit, changes: quoteChanges, context: contextData, now: nowDate,
      semantic: { ...plan, intents: [INTENTS.BUDGET_PLANNER] }, intent: INTENTS.BUDGET_PLANNER,
      language: detectedLang, needSeatDetails,
    }));
    if (quote?.intent !== INTENTS.BUDGET_PLANNER) return null;
    rememberScopedAnswer(quote, quoteChanges);
    return quote;
  };
  const fallbackPreferences = fallbackMoviePreferences(query).filter(preference =>
    !plan || preference.direction === 'avoid' &&
      !plan.preferences.some(item => item.key === preference.key && item.direction === 'avoid'));
  const needsMoviePreference = openMovieRequest && !unresolvedNamedMovie && !rawEntities.matchedMovie &&
    !rawEntities.budgetPlan?.hasBudgetSignal && !rawEntities.movieDetailAspect && !scopedResume &&
    !explicitVisitDetails && !rawEntities.ticketQuantity &&
    !descriptiveRequest && !genreRequest.length && !fallbackPreferences.length && !plan;
  if (aiFirst && !independent && needsMoviePreference) {
    return { success:true, intent:INTENTS.MOVIE_RECOMMENDATION, source:'CONTEXT_CLARIFICATION',
      reply: detectedLang === 'en'
        ? 'I can help you choose. Is there a genre or tone you would like me to look for in the films currently showing?'
        : 'Mình có thể giúp bạn chọn phim. Bạn có thích thể loại hoặc tông phim nào để mình lọc trong danh sách đang chiếu không?',
      movieCard:null, movieCards:[], quickReplies:[], sessionContext:{ ...prevSession,
        movieConversation:{ ...priorMovieConversation, goal:'choose_movie', selectionGoal:'choose_movie' } } };
  }
  if (options.aiFirst && !options.customGeminiCaller && (!currentSocial || explicitVisitDetails) && !detachedFilmDiscovery && (!socialFilmRecommendation || semanticIntent) &&
      !protectedBookingLookup && !rawEntities.bookingLookupMode &&
      !unresolvedNamedMovie && (!semanticIntent || [...scopedLookupIntents, INTENTS.BUDGET_PLANNER,
        INTENTS.CONCESSION_COMBO, INTENTS.ROOM_INFO, INTENTS.MOVIE_DETAIL].includes(semanticIntent)) &&
      !rawEntities.ticketChangeType && !prevSession.bookingFlow?.active &&
      !detectTasteOptIn(cleanMessage) && !detectTasteOptOut(cleanMessage)) {
    const primaryClause = (semanticIntent !== INTENTS.BUDGET_PLANNER && semanticClauses.length > 1 &&
      semanticClauses.find(clause => clause.intent === semanticIntent)) ||
      (establishedRoomSchedule && independent ? clauses[0] : null);
    const scopedQuery = primaryClause?.question || turn.query;
    const scopedBase = visitPolicy.commitsScreening && completeEntities.matchedMovie ? completeEntities :
      primaryClause?.entities || completeEntities;
    const scopedEntities = { ...scopedBase, budgetPlan: { ...scopedBase.budgetPlan } };
    const scopedPlan = primaryClause && plan ? restrictTurnPlan(plan, scopedQuery) : plan;
    if (roomRequest?.action === 'schedule') {
      scopedEntities.budgetPlan.roomType = roomRequest.rooms[0];
      if (!semantic.plan?.evidence.movie && !(visitPolicy.commitsScreening && scopedEntities.matchedMovie)) {
        scopedEntities.matchedMovie = null;
        scopedEntities.movieTitle = null;
        scopedEntities.unmatchedMovieTitle = null;
      }
    }
    scopedEntities.excludedMovieIds = [...new Set([...(scopedEntities.excludedMovieIds || []),
      ...catalogueExclusions(scopedQuery, contextData.movies)])];
    if (scopedEntities.excludedMovieIds.includes(String(scopedEntities.matchedMovie?._id))) {
      scopedEntities.matchedMovie = null;
      scopedEntities.movieTitle = null;
    }
    const scopedIntent = semanticIntent || (asksScreeningPrice || quotedFilm || visitPolicy.comparesVisitRoom ? INTENTS.TICKET_PRICE : null) ||
      scopedRequest || visitRevision?.intent || localTurnIntent || primaryClause?.intent || completeIntent;
    const isSchedule = [INTENTS.SHOWTIME_SEARCH, INTENTS.SHOWTIME_3D].includes(scopedIntent) ||
      (scopedIntent === INTENTS.MOVIE_SEARCH && refersToSelectedRoom &&
        Boolean(scopedEntities.dateFilter || scopedEntities.timeFilter));
    const selectedRoom = isSchedule && prevSession.roomPreference && !scopedEntities.budgetPlan.roomType &&
      !scopedEntities.matchedMovie && (refersToSelectedRoom ||
        [INTENTS.ROOM_INFO, INTENTS.SHOWTIME_SEARCH, INTENTS.SHOWTIME_3D].includes(prevSession.lastIntent))
      ? prevSession.roomPreference : null;
    const { changes:queryChanges } = visitEdits(scopedQuery, scopedEntities, scopedIntent, scopedResume ? null : scopedPlan);
    if ((selectedRoomThisTurn || selectedRoom) && !Object.hasOwn(queryChanges, 'room')) {
      scopedEntities.budgetPlan.roomType ||= selectedRoomThisTurn || selectedRoom;
    }
    let preferredRoom;
    if (scopedIntent===INTENTS.SHOWTIME_SEARCH && !scopedEntities.budgetPlan.roomType &&
        !scopedEntities.matchedMovie && !visit?.conditions?.consultation?.roomType && !scopedResume &&
        prevSession.tasteOptIn===true && !prevSession.disableTasteProfile &&
        /\b(?:co gi xem|phim nao|suat nao)\b/.test(normalizedTurn)) {
      const viewer=suppliedIdentity===undefined ? await extractAuthenticatedUserFromHeader(options.authHeader||'') : suppliedIdentity;
      const taste=viewer?.role==='CUSTOMER' && await computeUserTasteProfile({
        authUser:viewer,language:detectedLang,mockPaidBookings:options.mockPaidBookings||null,
      });
      if (taste?.isReady) preferredRoom={IMAX:'IMAX Laser',DOLBY:'Dolby Atmos',GOLD_CLASS:'Gold Class'}[taste.preferredRoomType];
    }
    const answer = await withSeatDetails(needSeatDetails=>resolveVisitQuery({
      message: scopedQuery, parsed: scopedEntities, previous: visit, changes: queryChanges, context: contextData,
        turnPolicy: { ...visitPolicy,inquiry:prevSession.visitInquiry,exploration:prevSession.visitExploration },
        now: nowDate, semantic: scopedPlan, requestEdit: primaryClause && visitRevision ? readVisitRevision(scopedQuery) : visitRevision,
        intent: scopedIntent, language: detectedLang, needSeatDetails, preferredRoom,
    }));
    const verifiedPricePlan=answer?.intent===INTENTS.TICKET_PRICE && semanticIntent===INTENTS.BUDGET_PLANNER &&
      Boolean(answer.quoteEvidence || answer.keepSelection && visit?.conditions?.consultation?.showtimeId);
    if (answer && (selectIntent(answer.intent) === answer.intent || verifiedPricePlan)) {
      if (!validateVisitAnswer(answer)) return {
        success:true, intent:answer.intent, source:'CONTEXT_CLARIFICATION',
        reply:detectedLang === 'en'
          ? 'I couldn’t verify that the current details match your request. Your previous option is still saved.'
          : 'Mình chưa xác minh được dữ liệu khớp với yêu cầu hiện tại. Phương án trước vẫn được giữ.',
        movieCard:null, movieCards:[], quickReplies:[], sessionContext:prevSession,
      };
      const { scope, keepSelection, pendingScreening, conditionUpdates, confirmedScreening, inquiry, exploration,
        quoteEvidence, screeningEvidence, ...payload } = answer;
      rememberScopedAnswer(answer, queryChanges);
      const attached = new Set([payload.intent]);
      const independent = [...semanticClauses, ...clauses.filter(clause =>
        independentlyParsed || plan?.intents.includes(clause.intent))];
      for (const extra of independent) {
        if (attached.size >= 3) break;
        const separateSchedule = [INTENTS.SHOWTIME_SEARCH, INTENTS.SHOWTIME_3D].includes(extra.intent) &&
          semanticClauses.includes(extra);
        const sharedQuote = extra.intent === INTENTS.BUDGET_PLANNER && semanticClauses.includes(extra) && isSchedule;
        if (attached.has(extra.intent) || (!separateSchedule && !sharedQuote &&
            ![INTENTS.ROOM_INFO, INTENTS.CONCESSION_COMBO, INTENTS.CINEMA_LOCATION].includes(extra.intent))) continue;
        // A shared quote already handles its requested refreshments.
        if (extra.intent === INTENTS.CONCESSION_COMBO &&
            [INTENTS.BUDGET_PLANNER, INTENTS.TICKET_PRICE, INTENTS.SEAT_AVAILABILITY].includes(payload.intent) &&
            !semanticClauses.includes(extra)) continue;
        let verified;
        if (sharedQuote) {
          verified = await quoteSharedVisit();
        } else if (separateSchedule) {
          const interpretation = restrictTurnPlan(plan, extra.question);
          const parsed = { ...extra.entities, budgetPlan: { ...extra.entities.budgetPlan } };
          const { changes: scheduleChanges } = visitEdits(extra.question, parsed, extra.intent, interpretation);
          if (!Object.hasOwn(scheduleChanges, 'room')) {
            parsed.budgetPlan.roomType ||= selectedRoomThisTurn ||
              (refersToSelectedRoom ? prevSession.roomPreference : undefined);
          }
          verified = await withSeatDetails(needSeatDetails => resolveVisitQuery({
            message: extra.question, parsed, previous: visit, changes: scheduleChanges, context: contextData,
            now: nowDate, semantic: interpretation, intent: extra.intent, language: detectedLang, needSeatDetails,
          }));
          if (verified?.intent !== extra.intent) continue;
        } else if (extra.intent === INTENTS.ROOM_INFO && roomRequest && roomRequest.action !== 'schedule') {
          verified = describeRoomRequest(roomRequest, contextData.roomSummary.roomTypes, detectedLang);
        } else {
          verified = await withSeatDetails(needSeatDetails => buildVerifiedDatabaseResponse({
            userMessage: extra.question, intent: extra.intent, entities: extra.entities,
            contextData, userInfo: safeUserInfo, nowDate, groundedAdvice: true, needSeatDetails,
          }));
        }
        if (verified?.reply && !payload.reply.includes(verified.reply)) {
          payload.reply += '\n\n' + verified.reply;
          if (separateSchedule && !payload.movieCards?.length && verified.movieCards?.length) {
            payload.movieCards = verified.movieCards;
          }
          attached.add(extra.intent);
        }
      }
      if (options.routeTrace) options.routeTrace.answered = [...attached];
      const messageId = await saveChatLogSafe({ userId: resolveVerifiedObjectId(suppliedIdentity),
        intent: payload.intent, source: 'DATABASE_RAG', recommendedMovie: '', skipLog });
      console.info('[AVEN decision]', {
        path: 'verifiedVisitQuery', intent: payload.intent,
        understanding: semantic.plan ? 'semantic' : semantic.attempted ? 'fallback' : 'local',
      });
      return { success:true, source:'DATABASE_RAG', ...payload, messageId,
        quickReplies:[], sessionContext: { ...prevSession, lastIntent:payload.intent,
          ...(!keepSelection && scope && (scope.showtimeId || visit?.conditions?.consultation?.showtimeId) &&
            { activeShowtimeId:scope.showtimeId || null }) } };
    }
  }
  if (aiFirst && !independent && !semanticIntent && !protectedBookingLookup && unverifiedTitle && !openMovieRequest && !descriptiveRequest &&
      !genreRequest.length && !fallbackPreferences.length && !scopedResume &&
      !rawEntities.dateFilter && !rawEntities.timeFilter && !rawEntities.movieDetailAspect &&
      !rawEntities.viewerAge && !visitLanguage.childAges?.length && !rawEntities.budgetPlan?.hasBudgetSignal) {
    return { success:true, intent:INTENTS.UNKNOWN, source:'CONTEXT_CLARIFICATION',
      reply: detectedLang === 'en' ? 'Are you looking for a particular film or would you like a recommendation?' :
        'Bạn muốn tra một phim cụ thể hay cần mình gợi ý phim?',
      movieCard:null, movieCards:[], quickReplies:[], sessionContext:prevSession };
  }
  const sideLookup = detachedFilmDiscovery || visit?.movieId && rawEntities.matchedMovie &&
    String(rawEntities.matchedMovie._id) !== visit.movieId && requestedIntent === INTENTS.MOVIE_DETAIL &&
    semantic.plan?.operation !== 'revise';
  const proposedConditions = mergeVisitConditions(visit, sideLookup ? {} : changes);
  const alternativeRequest = Boolean(visit?.plan &&
    /(?:lựa chọn|phương án|suất|khung giờ) (?:nào )?khác|other options/i.test(cleanMessage));
  const summaryRequest = options.aiFirst && (semantic.plan?.operation === 'summarize' ||
    /\b(?:tong hop|tom tat|recap|summari[sz]e)\b/.test(normalizedTurn) ||
    Boolean(visit?.movieId && /\b(?:nhac lai|remind me)\b.*\b(?:phim|phong|suat|ve|ngan sach|movie|room|showtime|tickets?|budget)\b/.test(normalizedTurn)));
  const activeRevision = options.aiFirst && visit?.plan && !sideLookup &&
    (Object.keys(changes).length > 0 || summaryRequest || alternativeRequest || semantic.plan?.goal === 'choose_movie');
  if (options.visitCommand && !sideLookup) options.visitCommand.conditions = changes;
  if (options.aiFirst && rawEntities.matchedMovie && !moviePermittedForAge(rawEntities.matchedMovie, proposedConditions.childAge)) {
    const movie = rawEntities.matchedMovie;
    const rating = movie.verifiedAgeRating;
    return {
      success: true, intent: INTENTS.MOVIE_DETAIL, source: 'DATABASE_RAG',
      reply: detectedLang === 'en'
        ? `I can’t recommend **${movie.title}** for a child aged ${proposedConditions.childAge}${rating ? ` (rated ${rating})` : ' without a verified rating'}. I’ve kept your other plans.`
        : `Mình không thể đề xuất **${movie.title}** cho bé ${proposedConditions.childAge} tuổi${rating ? ` vì phim phân loại **${rating}**` : ' khi chưa có phân loại độ tuổi được xác minh'}. Mình vẫn giữ các điều kiện khác của nhà bạn.`,
      movieCard: null, movieCards: [], quickReplies: [], sessionContext: prevSession,
    };
  }
  const aMoviePreference = plan?.preferences?.length || fallbackPreferences.length;
  const socialInterpretation = currentSocial || (semantic.plan?.goal === 'talk' && !cinemaMentioned && !titleMatch?.movie &&
    !rawEntities.movieDetailAspect && !asksMovieComparison(query));
  const lookup = !socialInterpretation && Boolean(rawEntities.matchedMovie || rawEntities.unmatchedMovieTitle || rawEntities.dateFilter || rawEntities.timeFilter ||
    (requestedIntent !== INTENTS.UNKNOWN && requestedIntent !== INTENTS.GENERAL_CHAT &&
      requestedIntent !== INTENTS.MOVIE_RECOMMENDATION && !rawEntities.unmatchedMovieTitle));
  const moodWithoutComedy = fallbackPreferences.some(preference=>preference.key==='uplifting') &&
    !fallbackPreferences.some(preference=>preference.key==='comedy');
  const movieConversation = currentSocial ? { ...priorMovieConversation, goal: 'talk' } :
    aiFirst ? resolveMovieConversation(priorMovieConversation, plan, {
    cinema: cinemaMentioned || explicitVisitDetails, invitation: recommendationRequested || explicitVisitDetails,
    lookup: lookup && !aMoviePreference && !explicitVisitDetails, hasBudget: explicitBudget,
    ruleRecommendation: requestedIntent === INTENTS.MOVIE_RECOMMENDATION,
    fallbackPreferences,
  }) : priorMovieConversation;
  if (aiFirst) prevSession = { ...prevSession, movieConversation };
  const movieComparison = aiFirst && (!semanticIntent || semanticIntent === INTENTS.MOVIE_RECOMMENDATION) && !currentSocial && !activeRevision && !explicitBudget &&
    [INTENTS.UNKNOWN, INTENTS.MOVIE_RECOMMENDATION, INTENTS.MOVIE_SEARCH, INTENTS.MOVIE_DETAIL, INTENTS.SHOWTIME_SEARCH].includes(requestedIntent) &&
    (asksMovieComparison(query) || semantic.plan?.style === 'compare') &&
    (cinemaMentioned || rawEntities.matchedMovie || prevSession.lastMovieIds?.length);
  const reference = aiFirst && !currentSocial && !movieComparison ? referToRecommendation(query, semantic.plan,
    priorMovieConversation?.recommendation, rawEntities.matchedMovie, prevSession.activeMovieId) : {};
  const restoresOption = /\b(?:quay (?:ve|lai)|tro lai|go back to|restore)\b.*\b(?:phuong an|lua chon|suat|option|showtime)\b/.test(normalizedTurn);
  const proceedsWithCurrent = visit?.activeOptionId && !restoresOption && !sideLookup &&
    !changes.date && !changes.time && !changes.room &&
    !/\b(?:phuong an|lua chon|suat)\s+(?:so|thu)?\s*\d+\b/.test(normalizedTurn) &&
    (!rawEntities.matchedMovie || String(rawEntities.matchedMovie._id) === visit.movieId) &&
    /\b(?:mo trang dat|tiep tuc dat|sang trang dat|open (?:the )?booking|proceed to booking)\b/.test(normalizedTurn) &&
    !/\b(?:phuong an khac|suat khac|other option|different showtime)\b/.test(normalizedTurn);
  const revisesOptionConditions = explicitBudget || ['budget', 'date', 'time', 'room', 'party', 'comboQuantity', 'tier']
    .some(key => Object.hasOwn(changes, key) && JSON.stringify(changes[key]) !== JSON.stringify(visit?.conditions?.[key]));
  const optionIndex = readShowtimeChoice(normalizedTurn);
  const action = !aiFirst || summaryRequest ? null :
    proceedsWithCurrent ? 'confirm' :
    visit?.options?.length && restoresOption ? 'restore' :
    revisesOptionConditions ? null :
    optionIndex ? 'confirm' : semantic.plan?.optionAction || (visit?.activeOptionId && rawEntities.isConfirmAction ? 'confirm' : null);
  const saved = visit?.options || [];
  const referenceIndex = optionIndex || semantic.plan?.optionReference;
  const referencedOption = action && !proceedsWithCurrent && referenceIndex ? saved[referenceIndex - 1] : null;
  const earlier = saved.filter(option => option.showtimeId !== visit.activeOptionId);
  const selectedOption = action === 'restore' ?
    (referencedOption && referencedOption.showtimeId !== visit.activeOptionId ? referencedOption : null) ||
      (earlier.length === 1 ? earlier[0] : null) :
    action === 'confirm' ? referenceIndex ? referencedOption : saved.find(option => option.showtimeId === visit.activeOptionId) : null;
  if (action && !selectedOption) {
    const choices = (action === 'restore' ? earlier : saved).slice(-4);
    const list = choices.map(option => `${option.movieTitle} · ${option.time} · ${option.room}`).join('\n');
    return { success: true, intent: INTENTS.UNKNOWN, source: 'CONTEXT_CLARIFICATION',
      reply: detectedLang === 'en' ? `Which option do you mean?${list ? '\n' + list : ''}` :
        `Bạn muốn chọn phương án nào?${list ? '\n' + list : ''}`,
      movieCards: [], quickReplies: [], sessionContext: prevSession };
  }
  if (!selectedOption && reference.ambiguous) {
    const choices = comparisonMovies('', contextData.movies, priorMovieConversation.recommendation.candidateIds).slice(0, 4);
    const titles = choices.map(movie => movie.title).join(detectedLang === 'en' ? ' or ' : ' hay ');
    return {
      success: true, source: 'CONTEXT_CLARIFICATION', intent: INTENTS.UNKNOWN,
      reply: titles ? detectedLang === 'en' ? `Which one do you mean, ${titles}?` : `Bạn đang hỏi phim ${titles}?` :
        detectedLang === 'en' ? 'Which movie do you mean?' : 'Bạn đang hỏi phim nào?',
      movieCard: null, movieCards: [], quickReplies: [], sessionContext: prevSession,
    };
  }
  if (movieComparison) {
    const movies = comparisonMovies(query, contextData.movies, prevSession.lastMovieIds)
      .filter(movie => moviePermittedForAge(movie, proposedConditions.childAge));
    const shortest = /\b(ngan nhat|ngan hon|it ton thoi gian nhat|shortest|shorter|least time)\b/.test(normalizedTurn);
    const longest = /\b(dai hon|lau hon|dai nhat|lau nhat|longer|longest)\b/.test(normalizedTurn);
    const comparison = buildMovieComparison({
      movies, preferences: movieConversation.preferences, rankedIds: semantic.plan?.recommendedMovieIds,
      language: detectedLang, shortest, longest,
    });
    const recommendation = comparison?.movieId ? { movieId: comparison.movieId, candidateIds: comparison.candidateIds } : null;
    return {
      success: true, source: 'DATABASE_RAG', intent: INTENTS.MOVIE_RECOMMENDATION,
      reply: comparison?.reply || (detectedLang === 'en' ? 'Which movies would you like me to compare?' : 'Bạn muốn mình so sánh những phim nào?'),
      movieCard: null, movieCards: [], quickReplies: [],
      sessionContext: { ...prevSession, lastIntent: INTENTS.MOVIE_RECOMMENDATION,
        lastMovieIds: comparison?.candidateIds || prevSession.lastMovieIds,
        activeMovieId: null, activeShowtimeId: null,
        movieConversation: { ...movieConversation, goal: 'choose_movie', selectionGoal: 'choose_movie', recommendation },
      },
    };
  }
  if (reference.movieId) {
    const movie = contextData.movies.find(item => String(item._id) === reference.movieId);
    if (movie) {
      rawEntities.matchedMovie = movie;
      rawEntities.movieTitle = movie.title;
      rawEntities.unmatchedMovieTitle = null;
      rawEntities.isGeneralScopeQuery = false;
    }
  }
  if (currentSocial || (!semanticIntent && aiFirst && !explicitVisitDetails && !activeRevision && !selectedOption && !explicitBudget &&
      ['talk', 'consider_visit'].includes(movieConversation.goal) && !reference.movieId && !lookup)) {
    const considered = movieConversation.goal === 'consider_visit' && cinemaMentioned &&
      !/\b(?:chua muon|khong muon|khong can|not (?:looking|interested)|don'?t want)\b/.test(normalizedTurn);
    const socialCopy = semantic.plan?.socialReply;
    const socialAct = semantic.plan?.socialAct;
    const verifiedIntroduction = socialAct === 'capabilities' || socialAct === 'identity'
      ? describeAssistant(socialAct === 'capabilities' ? 'help' : 'role', detectedLang) : null;
    const feeling = detectedLang === 'vi' ? customerFeeling(query) : null;
    const acknowledgment = (!hasCinemaRequest(query) || isStandaloneThanks(query))
      ? socialAcknowledgment(query, detectedLang, prevSession.lastIntent) : null;
    const acceptedCopy = feeling !== 'mixed' && socialCopy && (!currentSocial || semantic.plan.goal === 'talk') &&
      (considered || !hasCinemaRequest(socialCopy));
    if (options.customerTrace && acceptedCopy && !verifiedIntroduction) options.customerTrace.generated=true;
    const feelingReply = feeling === 'mixed' ? 'Mình nghe bạn đang có hai cảm xúc cùng lúc, vừa vui vừa có điều bận lòng. Bạn muốn kể thêm chuyện nào trước?' :
      feeling === 'positive' ? 'Nghe bạn kể, mình thấy vui cùng bạn. Nếu muốn thư giãn bằng một bộ phim, mình có thể giúp bạn chọn theo sở thích.' : null;
    const preferenceReply=!considered && !feelingReply && !/[?]|\b(?:goi y|tim giup|xem gi|recommend|suggest)\b/.test(normalizedTurn) &&
      acknowledgeViewerTaste(readViewerTaste(query),detectedLang);
    const emotionalTurn = (!socialAct || socialAct === 'venting') && !cinemaMentioned &&
      /\b(?:met|chan|buon|stress|ap luc|tam su|noi chuyen|muon nghi|ngay dai|long day|rough|tired|sad|overwhelmed|talk)\b/.test(normalizedTurn);
    const wish = !cinemaMentioned && /\b(?:chuc|good night|take care)\b/.test(normalizedTurn);
    console.info('[AVEN decision]', {
      stage: 'social_copy', goal: movieConversation.goal,
      outcome: verifiedIntroduction || acceptedCopy ? 'accepted' : socialCopy ? 'out_of_scope' : 'unavailable',
    });
    return {
      success: true, source: verifiedIntroduction || acceptedCopy
        ? (semantic.provider === 'groq' ? 'GROQ_SOCIAL' : 'GEMINI_SOCIAL') : 'DATABASE_FALLBACK', intent: INTENTS.GENERAL_CHAT,
      reply: verifiedIntroduction || (acceptedCopy ? socialCopy : (considered
        ? detectedLang === 'en' ? 'A movie sounds nice. Want help choosing something for the mood you’re in?' :
          'Đi xem phim cũng hay đó. Bạn có muốn mình gợi ý một bộ hợp tâm trạng không?'
        : wish ? detectedLang === 'en' ? 'Take care. I hope the rest of your day goes well.' :
          'Chúc bạn có một buổi tối vui vẻ và thư thái nhé.'
        : acknowledgment || feelingReply || preferenceReply || (emotionalTurn
          ? detectedLang === 'en' ? 'I’m listening. Feel free to share whatever is on your mind.' :
          'Mình đang nghe đây. Bạn muốn trò chuyện một chút hay nghỉ cho thoải mái cũng được.'
        : buildVerifiedDatabaseResponse({
        userMessage: query, intent: INTENTS.GENERAL_CHAT, entities: { ...rawEntities, language: detectedLang,
          matchedMovie: null, unmatchedMovieTitle: null },
        contextData, userInfo: safeUserInfo, nowDate,
      }).reply))),
      movieCard: null, movieCards: [], quickReplies: [],
      sessionContext: { ...prevSession, movieConversation, activeLanguage: detectedLang },
    };
  }
  const contextualDiscovery = aiFirst && movieConversation.goal === 'choose_movie' &&
    (requestedIntent === INTENTS.UNKNOWN || (requestedIntent === INTENTS.MOVIE_SEARCH && aMoviePreference));
  const initialIntent = semanticIntent || (contextualDiscovery ? INTENTS.MOVIE_RECOMMENDATION : requestedIntent);
  if (options.visitCommand && [INTENTS.SEAT_AVAILABILITY, INTENTS.SHOWTIME_SEARCH,
    INTENTS.SHOWTIME_3D, INTENTS.BUDGET_PLANNER, INTENTS.TICKET_PRICE, INTENTS.MOVIE_DETAIL].includes(initialIntent)) {
    const command = options.visitCommand;
    if (clockBound) rawEntities.timeFilter = rawEntities.budgetPlan.timeSlot = clockBound;
    const explicitMovieId = rawEntities.matchedMovie?._id?.toString();
    if (!sideLookup) {
      command.party = proposedConditions.party || rawEntities.budgetPlan.headcount || rawEntities.ticketQuantity;
      if (rawEntities.requireContiguousSeats) command.adjacent = true;
      command.date = rawEntities.dateFilter;
      command.time = rawEntities.timeFilter;
      command.movieId = explicitMovieId;
    }
  }
  if (options.aiFirst && !sideLookup) {
    for (const [key, field, budgetField] of [['date', 'dateFilter', 'date'], ['time', 'timeFilter', 'timeSlot']]) {
      if (Object.hasOwn(changes, key)) rawEntities[field] = rawEntities.budgetPlan[budgetField] = changes[key];
    }
  }
  const visitIntent = selectedOption || explicitBudget || activeRevision ? INTENTS.BUDGET_PLANNER :
    explicitVisitDetails && !rawEntities.matchedMovie ? INTENTS.MOVIE_RECOMMENDATION : initialIntent;
  if (options.aiFirst && Number.isInteger(proposedConditions.childAge)) {
    rawEntities.viewerAge = proposedConditions.childAge;
    rawEntities.allowedAgeRatings = allowedRatings(proposedConditions.childAge);
    if ([INTENTS.MOVIE_RECOMMENDATION, INTENTS.MOVIE_SEARCH, INTENTS.SHOWTIME_SEARCH, INTENTS.SHOWTIME_3D,
      INTENTS.BUDGET_PLANNER, INTENTS.SEAT_AVAILABILITY].includes(semanticIntent || visitIntent)) {
      contextData = { ...contextData, movies: contextData.movies.filter(movie =>
        moviePermittedForAge(movie, proposedConditions.childAge)) };
    }
  }
  const excludedMovies = catalogueExclusions(query, contextData.movies);
  const excludedMatch = excludedMovies.includes(String(rawEntities.matchedMovie?._id));
  if (excludedMovies.length && (READ_ONLY_QUESTIONS.has(semanticIntent || visitIntent) || visitIntent === INTENTS.BUDGET_PLANNER)) {
    rawEntities.excludedMovieIds = [...new Set([...(rawEntities.excludedMovieIds || []), ...excludedMovies])];
    if (excludedMatch) {
      rawEntities.matchedMovie = null;
      rawEntities.movieTitle = null;
    }
  }
  const reconfirmSeats = missedSeats(cleanMessage) && (verifiedPageContext.showtimeId || prevSession.activeShowtimeId);
  const languageOnly = /^(?:trả lời|nói) tiếng (việt|anh)(?: nha| nhé)?[.!]?$/i.exec(cleanMessage);
  const repeatsIntent = prevSession.lastIntent && (languageOnly || /^kiểm tra lại[.!?]?$/i.test(cleanMessage));
  if (repeatsIntent) {
    if (languageOnly) rawEntities.audienceGroup = prevSession.audienceGroup;
    if (languageOnly) rawEntities.language = languageOnly[1].toLowerCase() === 'việt' ? 'vi' : 'en';
    rawEntities.dateFilter ||= prevSession.activeDateFilter || prevSession.lastListDateFilter;
    rawEntities.timeFilter ||= prevSession.activeTimeFilter || prevSession.lastListTimeFilter;
  }
  const previousBudget = prevSession.budgetPlan;
  const refersToProposal = previousBudget?.proposedShowtimeId && /(?:suất|phương án|lựa chọn) (?:đó|này)|that (?:showtime|option)/i.test(cleanMessage);
  const asksLater = Boolean(previousBudget && (semantic.plan?.operation === 'later' ||
    /\b(muon hon|tre hon|later|after that)\b/i.test(normalizedTurn)));
  const asksForAlternative = alternativeRequest || (previousBudget && !visit &&
    /(?:lựa chọn|phương án|suất|khung giờ) (?:nào )?khác|other options/i.test(cleanMessage));
  const changesSeatTier = rawEntities.seatType && prevSession.lastIntent === INTENTS.TICKET_PRICE &&
    /^(?:thoi |vay )?doi (?:qua|sang) ghe/.test(normalizedTurn);
  const editsBudget = /^(?:(?:van|giu nguyen) \d+ nguoi[, ]*(?:nhung )?)?(?:them|bo|doi (?:qua|sang)) (?:\d+ )?(?:combo|bap nuoc|ghe thuong|ghe vip)(?: nha| nhe)?[.!?]*$/.test(normalizedTurn);
  const budgetFollowUp = previousBudget && (editsBudget || refersToProposal || asksForAlternative || /^(?:à |vậy |thế |còn |thôi |vậy còn |đổi sang |thêm |bỏ )*(?:\d+\s*(?:người|vé|k|khách)|combo|ngày mai|tối mai|ghế thường|ghế vip)(?:\s+(?:nhé|nha|ạ))?[.?!]*$/iu.test(cleanMessage));
  const followUpIntent = budgetFollowUp && !rawEntities.matchedMovie && !rawEntities.bookingLookupMode ? INTENTS.BUDGET_PLANNER :
    changesSeatTier ? INTENTS.TICKET_PRICE : repeatsIntent ? prevSession.lastIntent : reconfirmSeats ? INTENTS.SEAT_AVAILABILITY :
    excludedMatch && visitIntent !== INTENTS.BUDGET_PLANNER ? INTENTS.MOVIE_RECOMMENDATION : visitIntent;
  const changingSlot = previousBudget && (rawEntities.dateFilter || rawEntities.timeFilter) &&
    (turn.corrected || /^(?:(?:minh|toi) )?(?:con |doi |chuyen |chon |lay |suat |toi mai|ngay mai|tomorrow|tonight|how about|what about|switch|change)/.test(normalizedTurn));
  const comboEdit = previousBudget && /^(?:them|bo) (?:\d+ )?(?:combo|bap nuoc)\b/.test(normalizedTurn);
  const roomEdit = previousBudget && rawEntities.budgetPlan?.roomType &&
    (/^(?:(?:neu|thoi|vay|minh|toi|con|can we|can i|let's)\s+)*(?:doi|chuyen|chi|chon|switch|change|what about|how about)\b/.test(normalizedTurn) ||
      /^(?:imax|dolby(?: atmos)?|gold(?: class)?)\s+(?:di|thoi|instead|please)[.?!]*$/.test(normalizedTurn));
  const editsConditions = Boolean(previousBudget && followUpIntent !== INTENTS.TICKET_PRICE && !rawEntities.unmatchedMovieTitle &&
    /^(?:(?:van|giu nguyen|thoi|vay|minh|toi|con|just)\s+)*(?:doi|chuyen|them|bo|tang|giam|switch|change|add|remove)\b/.test(normalizedTurn) &&
    (rawEntities.budgetPlan?.budget || rawEntities.budgetPlan?.headcount || rawEntities.matchedMovie || rawEntities.seatType));
  const semanticRevision = Boolean(previousBudget && plan?.operation === 'revise' &&
    Object.keys(plan.evidence).some(field => ['movie', 'date', 'time', 'party', 'budget', 'room', 'combo'].includes(field)));
  const contextIntent = semanticIntent || (detachedFilmDiscovery ? requestedIntent :
    changingSlot || comboEdit || roomEdit || asksLater || editsConditions ? INTENTS.BUDGET_PLANNER : followUpIntent);
  if (options.aiFirst && visit?.movieId && !rawEntities.matchedMovie && !rawEntities.unmatchedMovieTitle &&
    [INTENTS.SEAT_AVAILABILITY, INTENTS.SHOWTIME_SEARCH, INTENTS.BUDGET_PLANNER, INTENTS.TICKET_PRICE].includes(contextIntent)) {
    const movie = contextData.movies.find(item => String(item._id) === (selectedOption?.movieId || visit.movieId));
    if (movie) {
      rawEntities.matchedMovie = movie;
      rawEntities.movieTitle = movie.title;
      rawEntities.isGeneralScopeQuery = false;
    }
  }
  if (options.aiFirst && proposedConditions.party && [INTENTS.SEAT_AVAILABILITY, INTENTS.TICKET_PRICE, INTENTS.BUDGET_PLANNER].includes(contextIntent)) {
    rawEntities.ticketQuantity = proposedConditions.party;
    rawEntities.budgetPlan.headcount = proposedConditions.party;
    rawEntities.requireContiguousSeats = Boolean(proposedConditions.adjacent);
  }
  const resolvedTurn = resolveMultiTurnContext(
    query,
    contextIntent,
    rawEntities,
    detachedFilmDiscovery ? [] : safeHistory,
    contextData.movies,
    nowDate,
    detachedFilmDiscovery ? {} : prevSession,
    verifiedPageContext
  );
  const { entities } = resolvedTurn;
  const lockFallback = aiFirst && !independent && !prevSession.bookingFlow?.active &&
    (detachedFilmDiscovery ? requestedIntent : localTurnIntent ||
      (explicitBudget || cinemaMentioned && scopedLookupIntents.includes(requestedIntent) ? contextIntent : null));
  const resolvedIntent = semanticIntent || lockFallback ||
    (aiFirst && !independent && !entities.bookingLookupMode && !entities.ticketChangeType &&
      scopedLookupIntents.includes(contextIntent) && !scopedLookupIntents.includes(resolvedTurn.intent) ? contextIntent : resolvedTurn.intent);
  if (aiFirst && !independent && !entities.bookingLookupMode && !entities.ticketChangeType &&
      (scopedLookupIntents.includes(resolvedIntent) || scopedLookupIntents.includes(contextIntent))) {
    const scopedMovieId = rawEntities.matchedMovie?._id || reference.movieId || visit?.movieId || prevSession.activeMovieId;
    if (scopedMovieId && !rawEntities.unmatchedMovieTitle && !dismissesMovie(query)) {
      const movie = contextData.movies.find(item => String(item._id) === String(scopedMovieId));
      if (movie) {
        entities.matchedMovie = movie;
        entities.movieTitle = movie.title;
        entities.unmatchedMovieTitle = null;
        entities.isGeneralScopeQuery = false;
      }
    }
    const scope = sideLookup ? changes : proposedConditions;
    if (Object.hasOwn(scope, 'date')) entities.dateFilter = scope.date;
    if (Object.hasOwn(scope, 'time')) entities.timeFilter = scope.time;
    if (scope.party) entities.ticketQuantity = scope.party;
    if (Object.hasOwn(scope, 'adjacent')) entities.requireContiguousSeats = Boolean(scope.adjacent);
    if (scope.tier?.strength === 'required') entities.seatType = scope.tier.value;
    const target = entities.matchedMovie;
    if (entities.contextShowtimeId && target && !filterShowtimesByEntities(target.showtimes, entities)
      .some(slot => slot.bookingLink && slot.showtimeId === entities.contextShowtimeId)) {
      entities.contextShowtimeId = null;
    }
    if (options.visitCommand && !sideLookup && target) options.visitCommand.movieId = String(target._id);
  }
  if (reference.showtimeId && filterShowtimesByEntities(entities.matchedMovie?.showtimes, entities).some(slot =>
    slot.showtimeId === reference.showtimeId && slot.bookingLink)) {
    entities.contextShowtimeId = reference.showtimeId;
  }

  // Xác thực người dùng từ JWT Backend (Mục 10.4: Không tin vào tự khai Admin/khách hàng từ client)
  const authUser =
    suppliedIdentity !== undefined
      ? suppliedIdentity
      : await extractAuthenticatedUserFromHeader(options.authHeader || '');
  const verifiedUserId = resolveVerifiedObjectId(authUser);
  const tierChoice = /^(?:minh |toi )?(?:muon |chon |lay )?ghe (?:vip|thuong|standard)[.!? ]*$/.test(normalizedTurn);
  const partyChoice = /^(?:\d+|mot|hai|ba|bon|nam|sau|bay|tam) (?:ve|nguoi)(?: nhe| nha)?[.!? ]*$/.test(normalizedTurn);
  const addToQuote = prevSession.lastIntent === INTENTS.TICKET_PRICE && /^them\b.*\bcombo\b/.test(normalizedTurn);
  const selectedSlotId = prevSession.activeShowtimeId || prevSession.lastTicketQuote?.showtimeId;
  let unavailableSelection = false;
  const canContinueQuote = !semanticIntent && !lockFallback || resolvedIntent === INTENTS.TICKET_PRICE;
  const continuesSelectedQuote = canContinueQuote && !prevSession.budgetPlan && selectedSlotId && (tierChoice || partyChoice || addToQuote);
  if (continuesSelectedQuote) {
    const movie = contextData.movies.find(m => m.showtimes.some(st => st.showtimeId === selectedSlotId && st.bookingLink));
    entities.contextShowtimeId = selectedSlotId;
    entities.matchedMovie = movie || null;
    if (!movie) {
      unavailableSelection = true;
      entities.clarification = 'Suất vừa chọn hiện chưa thể đặt. Bạn muốn mình kiểm tra suất khác không?';
    }
    entities.seatType = rawEntities.seatType || prevSession.lastSuggestedSeatType;
    entities.ticketQuantity = rawEntities.ticketQuantity || prevSession.lastTicketQuantity;
  }
  const brief = prevSession.brief === true || /(?:ngan gon|noi gon|tra loi ngan)/.test(normalizedTurn);
  const repeatsPrice = prevSession.lastIntent === INTENTS.TICKET_PRICE && /^(?:gia )?bao nhieu[?!. ]*$/.test(normalizedTurn);
  entities.brief ||= brief || repeatsPrice;
  const previousBundle = repeatsPrice && prevSession.bundleSelection;
  if (previousBundle) {
    const movie = contextData.movies.find(m => m.showtimes.some(st => st.showtimeId === previousBundle.showtimeId && st.bookingLink));
    if (!movie) {
      unavailableSelection = true;
      entities.clarification = 'Suất vừa báo giá hiện chưa thể đặt. Bạn muốn mình kiểm tra suất khác không?';
    } else {
      entities.matchedMovie = movie;
      entities.contextShowtimeId = previousBundle.showtimeId;
      entities.budgetPlan = {...entities.budgetPlan,seatLines:previousBundle.lines,comboQuantity:previousBundle.quantity};
      entities.expectedComboId = previousBundle.comboId;
    }
  }
  const pendingSeats = prevSession.pendingSeats;
  const continuesSeatQuote = canContinueQuote && pendingSeats &&
    (continuesSelectedQuote || [INTENTS.TICKET_PRICE, INTENTS.SEAT_AVAILABILITY, INTENTS.UNKNOWN].includes(resolvedIntent)) &&
    (entities.seatType || entities.requireContiguousSeats || /(?:canh|lien) nhau/.test(normalizedTurn));
  if (continuesSeatQuote) {
    entities.ticketQuantity ||= pendingSeats.quantity;
    entities.seatType ||= pendingSeats.tier;
    entities.seatEdit = true;
    entities.requireContiguousSeats ||= pendingSeats.adjacent || /(?:canh|lien) nhau/.test(normalizedTurn);
  }
  const activeReplyLang = preferredLanguage || entities.language || detectedLang;
  const intent = selectIntent(protectedBookingLookup ? INTENTS.BOOKING_LOOKUP : namedFactLookup ? INTENTS.MOVIE_DETAIL :
    continuesSelectedQuote || continuesSeatQuote ? INTENTS.TICKET_PRICE : resolvedIntent);
  if (aiFirst && intent === INTENTS.MOVIE_RECOMMENDATION) {
    entities.moviePreferences = movieConversation.preferences;
    entities.requestedGenres = independent ? requestedMovieGenres(query) : genreRequest;
    entities.contentDiscovery = contentDiscovery;
    // A semantic recommendation owns its preference constraints. The legacy
    // genre parser is used only when the interpreter did not return a plan.
    if (semantic.plan) {
      entities.genres = [];
      entities.excludedGenres = [];
      if (!entities.recommendedMovieIds?.length && semantic.plan.preferences.length &&
          semantic.plan.preferences.every(preference => preference.direction === 'avoid')) {
        entities.recommendedMovieIds = prevSession.lastMovieIds;
      }
    } else {
      const avoided = movieConversation.preferences.filter(preference => preference.direction === 'avoid');
      entities.genres = (entities.genres || []).filter(genre =>
        !(moodWithoutComedy && matchesGenre({genre},'comedy')) && !violatesMoviePreference({ genre }, avoided));
      if (moodWithoutComedy && !entities.genres.length && !entities.matchedMovie) entities.fallbackMood = true;
    }
  }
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
        tasteOptIn: false,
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
        tasteOptIn: true,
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
      requireExplicitSelection: Boolean(options.aiFirst),
    });

    if (/hoàn tiền|refund/i.test(cleanMessage)) {
      eligibilityResponse.reply += activeReplyLang === 'en' ? '\nFor the refund status, check the payment details in My Tickets.' :
        '\nĐủ điều kiện hủy chưa xác nhận khoản tiền sẽ được hoàn. Để kiểm tra trạng thái hoàn tiền của đơn, bạn mở Vé của tôi hoặc liên hệ nhân viên CSKH.';
    }
    if (entities.exchangePricing) {
      eligibilityResponse.reply += '\nKết quả kiểm tra dựa trên chính sách lưu trên đơn. Nếu vé đủ điều kiện đổi, hãy chọn suất và ghế mới trong [Vé của tôi](/my-tickets) để hệ thống báo giá. Suất rẻ hơn chưa đủ để xác nhận có khoản hoàn.';
    }
    if (entities.policySnapshotQuestion) {
      const {cancelCutoffHours,exchangeCutoffHours}=DEFAULT_BOOKING_POLICY;
      eligibilityResponse.reply += `\nHệ thống đối chiếu chính sách lưu lúc mua. Với đơn cũ thiếu thông tin này, hạn mặc định là ${cancelCutoffHours} giờ để hủy và ${exchangeCutoffHours} giờ để đổi.`;
    }
    const eligMessageId = await saveChatLogSafe({
      userId: verifiedUserId,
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
        bookingFlow: null,
      },
    };
  }

  // 5b. Xử lý tra cứu đơn đặt vé & lịch sử đặt vé (Mục 8.1, 8.2, 8.3 — Bắt buộc xác thực JWT, không gửi sang LLM)
  const missingTicket = entities.policySubType === 'BOOKING_LOOKUP_ISSUE';
  if (intent === INTENTS.BOOKING_LOOKUP || (missingTicket && authUser?.id)) {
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

    if (missingTicket) bookingResponse.reply = (activeReplyLang === 'en' ? 'Waiting for a ticket can be worrying. Please hold off on paying again.' : 'Chờ mãi chưa thấy vé chắc hẳn khiến bạn sốt ruột. Bạn khoan thanh toán lại nhé.') + '\n' + bookingResponse.reply + '\n[CSKH](#live-staff-chat)';
    const lookupMessageId = await saveChatLogSafe({
      userId: verifiedUserId,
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
  if (intent !== INTENTS.GENERAL_CHAT && shouldHandleSmartBookingFlow({ intent, entities, sessionContext: prevSession })) {
    const flowResult = await handleSmartBookingTurn({
      userMessage: query,
      entities,
      contextData,
      sessionContext: prevSession,
      nowDate,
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
    const plan = entities.budgetPlan;
    if (options.aiFirst && rawEntities.budgetPlan.budget) {
      plan.budgetExclusive = /\b(?:duoi|nho hon|under|less than)\s+\d/i.test(normalizedTurn);
    }
    const cleared = aiFirst ? semantic.plan?.clear || [] : [];
    const continuingPlan = Boolean(previousBudget &&
      (activeRevision || selectedOption || budgetFollowUp || changingSlot || comboEdit || roomEdit || asksLater || editsConditions || semanticRevision || plan.hasBudgetSignal));
    const previousMovieId = previousBudget?.movieId || prevSession.activeMovieId;
    const previousSlotId = previousBudget?.selectedShowtimeId || prevSession.activeShowtimeId;
    const previousSlot = continuingPlan && contextData.movies
      .flatMap(movie => movie.showtimes).find(slot => slot.showtimeId === previousSlotId);
    if (continuingPlan) {
      if (aiFirst && semantic.plan) Object.assign(plan, mergeBudgetConstraints(plan, previousBudget, {
        comboChanged: Boolean(semantic.plan.evidence.combo) || /combo|bap nuoc|popcorn/.test(normalizedTurn),
        cleared,
      }));
      entities.matchedMovie ||= !cleared.includes('movie') && contextData.movies.find(m => String(m._id) === previousMovieId &&
        !entities.excludedMovieIds?.includes(String(m._id)));
      plan.headcount ||= previousBudget.headcount || prevSession.lastTicketQuantity;
      if (!plan.budget) {
        plan.budget = previousBudget.budget;
        plan.perPerson = previousBudget.perPerson;
        plan.budgetExclusive = previousBudget.budgetExclusive;
      }
      if (!plan.genres?.length) plan.genres = previousBudget.genres || [];
      plan.date ||= previousBudget.date;
      plan.timeSlot ||= previousBudget.timeSlot;
      plan.roomType ||= previousBudget.roomType;
      if (!aiFirst || !semantic.plan) plan.comboId = /\b(doi|bo|switch|remove)\b.*\b(combo|popcorn|bap nuoc)\b/.test(normalizedTurn)
        ? null : previousBudget.comboId;
      plan.laterThan = !rawEntities.dateFilter && !rawEntities.timeFilter ? previousBudget.laterThan : null;
      if (!semantic.plan?.evidence.combo && !/combo|bap nuoc|popcorn/.test(normalizedTurn)) plan.comboQuantity = previousBudget.comboQuantity;
      if (!entities.seatType) plan.seatPref = previousBudget.seatPref;
    }
    if (cleared.includes('room')) plan.roomType = null;
    if (cleared.includes('combo')) {
      plan.comboQuantity = 0;
      plan.comboId = null;
    }
    if (cleared.includes('movie')) entities.matchedMovie = null;
    if (visit && options.aiFirst) {
      plan.headcount ||= visit.party;
      plan.date ||= visit.date;
      plan.timeSlot ||= visit.time;
      if (selectedOption) {
        plan.roomType = selectedOption.roomType;
        plan.selectedShowtimeId = selectedOption.showtimeId;
        plan.requireExactOption = true;
        plan.comboId ||= selectedOption.comboId;
        plan.excludeShowtimeId = null;
        const selectedMovie = contextData.movies.find(movie => String(movie._id) === selectedOption.movieId);
        entities.matchedMovie = selectedMovie || null;
        if (!selectedMovie) {
          return { success: true, source: 'DATABASE_RAG', intent: INTENTS.UNKNOWN,
            reply: activeReplyLang === 'en' ? 'That screening is no longer available.' : 'Suất đã chọn hiện không còn khả dụng.',
            movieCards: [], quickReplies: [], sessionContext: prevSession };
        }
      }
    }
    if (options.aiFirst) {
      for (const [key, target] of [['party','headcount'], ['budget','budget'], ['date','date'], ['time','timeSlot'],
        ['room','roomType'], ['comboQuantity','comboQuantity']]) {
        if (Object.hasOwn(changes, key)) plan[target] = changes[key];
        else if (plan[target] == null && !(selectedOption && key === 'room') &&
          Object.hasOwn(proposedConditions, key)) plan[target] = proposedConditions[key];
      }
      if (Object.hasOwn(changes, 'date') && !changes.date) entities.dateFilter = null;
      if (Object.hasOwn(changes, 'time') && !changes.time) entities.timeFilter = null;
      if (changes.comboQuantity === 0) plan.comboId = null;
      if (Object.hasOwn(changes, 'tier') || proposedConditions.tier) {
        plan.seatPref = proposedConditions.tier?.value || null;
        plan.seatPreferred = proposedConditions.tier?.strength === 'preferred';
      }
      plan.noScheduleRelaxation = Boolean(plan.date || plan.timeSlot);
    }
    if (selectedOption) {
      plan.date = parseVietnameseDateFromText(selectedOption.dateKey.split('-').reverse().join('/'), nowDate);
      const minutes = selectedOption.time.split(':').reduce((hours, part) => hours * 60 + Number(part), 0);
      plan.timeSlot = { type: 'EXACT', exactTime: selectedOption.time, minMinutes: minutes, maxMinutes: minutes,
        label: selectedOption.time, labelEn: selectedOption.time };
      plan.laterThan = null;
      plan.afterTime = null;
    } else if (asksLater && clockBound) {
      plan.timeSlot = clockBound;
      plan.laterThan = null;
      plan.afterTime = null;
    } else if (asksLater) {
      const anchor = previousSlot?.startTime || previousBudget.laterThan;
      if (!anchor && !plan.timeSlot?.exactTime) {
        return {
          success: true, intent, source: 'BUDGET_PLANNER',
          reply: activeReplyLang === 'en' ? 'Later than what time?' : 'Bạn muốn tìm suất muộn hơn mấy giờ?',
          movieCard: null, movieCards: [], quickReplies: pageQuickReplies, sessionContext: prevSession,
        };
      }
      plan.laterThan = anchor || plan.laterThan;
      plan.afterTime = !anchor ? plan.timeSlot?.exactTime : null;
      plan.date ||= previousSlot ? {dateKey: previousSlot.dateKey} : null;
      if (!rawEntities.timeFilter && plan.timeSlot?.type === 'EXACT') plan.timeSlot = null;
    }
    if (continuingPlan && !asksLater && !selectedOption) plan.afterTime = !rawEntities.dateFilter && !rawEntities.timeFilter ? previousBudget.afterTime : null;
    if (asksForAlternative || (roomEdit && previousSlot && previousBudget.roomType === plan.roomType)) {
      plan.excludeShowtimeId = previousSlotId;
    }
    if (aiFirst && genreRequest.length) {
      plan.genres = genreRequest;
      plan.requireGenre = true;
    } else if (!plan.genres?.length) plan.genres = entities.genres;
    plan.preferEarlierClock = !plan.date && !plan.comboQuantity && clockBound?.minMinutes > 0 && clockBound.maxMinutes === 1439;
    if (continuingPlan && !changingSlot && !asksLater && !roomEdit && !asksForAlternative &&
        !(semanticRevision && ['date', 'time', 'room', 'movie'].some(field => semantic.plan.evidence[field])) &&
        !rawEntities.matchedMovie && previousSlot) plan.selectedShowtimeId = previousSlot.showtimeId;
    const acceptsProposal = refersToProposal && /(?:chon|lay|dong y|xac nhan)\b/.test(normalizedTurn);
    if (acceptsProposal) {
      const offered = contextData.movies.flatMap(m => m.showtimes).find(st => st.showtimeId === previousBudget.proposedShowtimeId);
      if (offered) {
        plan.date = {dateKey:offered.dateKey};
        plan.timeSlot = {type:'EXACT',exactTime:offered.time,minMinutes:offered.dayMinutes,maxMinutes:offered.dayMinutes};
        plan.selectedShowtimeId = offered.showtimeId;
      } else plan.confirmShowtimeId = previousBudget.proposedShowtimeId;
    } else if (refersToProposal) plan.confirmShowtimeId = previousBudget.proposedShowtimeId;
    if (options.aiFirst) plan.headcount = proposedConditions.party || null;
    else plan.headcount ||= entities.ticketQuantity || prevSession.lastTicketQuantity;
    const namedCombo = options.aiFirst && contextData.concessions?.find(combo =>
      combo.name && normalizedTurn.includes(normalizeGenZVietnamese(combo.name)));
    if (namedCombo && plan.comboQuantity) plan.comboId = String(namedCombo._id);
    const lostMovie = continuingPlan && previousMovieId &&
      !contextData.movies.some(movie=>String(movie._id) === previousMovieId) && !rawEntities.matchedMovie;
    const budgetResult = lostMovie ? {
      reply:activeReplyLang === 'en' ? 'The previous movie is no longer available. Would you like a different movie?' :
        'Mình chưa thấy phim vừa chọn trong danh sách mở bán. Bạn muốn xem phim khác không?',
      richCard:null,
    } : await withSeatDetails(needSeatDetails=>buildBudgetPlan({
      entities,
      userMessage: query,
      previousSelection: prevSession,
      contextData,
      nowDate,
      language: activeReplyLang,
      needSeatDetails,
    }));

    const card = budgetResult.richCard;
    if (summaryRequest && activeReplyLang !== 'en') {
      const date = plan.date?.dateKey?.split('-').reverse().join('/');
      const essentials = [
        plan.headcount && `${plan.headcount} người`,
        Number.isInteger(proposedConditions.childAge) && `có bé ${proposedConditions.childAge} tuổi`,
        date && `ngày ${date}`,
        proposedConditions.adjacent && 'ngồi cùng hàng',
        plan.budget && `${plan.perPerson ? '' : 'tổng '}${Number(plan.budget).toLocaleString('vi-VN')}đ${plan.perPerson ? '/người' : ''}`,
        plan.seatPref && `${plan.seatPreferred ? 'ưu tiên' : 'chọn'} ghế ${plan.seatPref === 'STANDARD' ? 'thường' : plan.seatPref}`,
        plan.comboQuantity ? `${plan.comboQuantity} combo` : 'không kèm combo',
      ].filter(Boolean);
      budgetResult.reply = essentials.join(' · ') + '\n\n' + budgetResult.reply;
    }
    if (selectedOption && card?.withinBudget && !card.relaxedNotes?.length && card.showtime.showtimeId === selectedOption.showtimeId) {
      options.visitCommand.confirm = action === 'confirm';
      Object.assign(options.visitCommand.conditions ||= {}, { date: plan.date, time: plan.timeSlot });
      budgetResult.reply = (activeReplyLang === 'en'
        ? action === 'confirm' ? 'This option is ready for seat selection.' : 'I’ve rechecked the previous option.'
        : action === 'confirm' ? 'Mình đã kiểm tra lại phương án bạn chọn. Bạn có thể tiếp tục chọn vé.' :
          'Mình đã kiểm tra lại phương án trước.') + '\n\n' + budgetResult.reply;
    }
    if (!card && (changingSlot || comboEdit || asksLater || roomEdit) && !refersToProposal && plan.headcount && plan.budget) {
      budgetResult.reply += ' Mình đang tính cho ' + plan.headcount + ' người với ' + Number(plan.budget * (plan.perPerson ? plan.headcount : 1)).toLocaleString('vi-VN') + 'đ' + (plan.comboQuantity ? ', gồm ' + plan.comboQuantity + ' combo.' : '.');
    }
    if (!card && budgetResult.proposedShowtimeId && (comboEdit || changingSlot)) {
      budgetResult.reply += ' Ghế chưa được giữ.' + (comboEdit ? ' Bạn muốn chọn suất này không?' : '');
    }
    const sameSeats = card && previousBudget?.seatCodes === card.seats.suggested.join(',') && previousBudget?.ticketTotal === card.seats.total;
    if (editsBudget && /them (?:\d+ )?(?:combo|bap nuoc)/.test(normalizedTurn) && sameSeats && card.showtime.showtimeId === prevSession.activeShowtimeId && card.combo && !card.relaxedNotes.length && card.withinBudget) {
      budgetResult.reply = 'Thêm ' + card.combo.quantity + ' × ' + card.combo.name + ' (' + card.combo.priceFormatted + '/phần), tổng dự kiến là **' + card.totalCostFormatted + '** cho ' + card.headcount + ' người, còn dư ' + card.remainingBudgetFormatted + '. Suất ' + card.showtime.time + ', ghế ' + card.seats.suggested.join(', ') + '. Bạn chọn combo ở bước thanh toán; ghế chưa được giữ.';
    }
    if (aiFirst && semantic.provider === 'gemini' && !visit?.options?.length && !card && !refersToProposal && !budgetResult.proposedShowtimeId) {
      const explanation = await explainVerifiedAdvice(query, budgetResult.reply, safeUserInfo, semantic.latencyMs, activeReplyLang);
      if (explanation && !budgetResult.reply.includes(explanation)) {
        budgetResult.reply += '\n\n' + explanation;
        if (options.customerTrace) options.customerTrace.generated=true;
      }
    }
    const budgetMessageId = await saveChatLogSafe({
      userId: verifiedUserId,
      intent: INTENTS.BUDGET_PLANNER,
      source: semantic.plan?.intents.length ? (semantic.provider === 'groq' ? 'GROQ_RAG' : 'GEMINI_RAG') : semantic.attempted ? 'DATABASE_FALLBACK' : 'BUDGET_PLANNER',
      recommendedMovie: budgetResult.recommendedMovie || '',
      skipLog,
    });

    return {
      success: true,
      messageId: budgetMessageId,
      reply: budgetResult.reply,
      intent: INTENTS.BUDGET_PLANNER,
      source: semantic.plan?.intents.length ? (semantic.provider === 'groq' ? 'GROQ_RAG' : 'GEMINI_RAG') : semantic.attempted ? 'DATABASE_FALLBACK' : 'BUDGET_PLANNER',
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
        brief,
        lastIntent: INTENTS.BUDGET_PLANNER,
        ...(aiFirst && card?.withinBudget ? { movieConversation: {
          ...movieConversation, recommendation: { movieId: card.movie.movieId, candidateIds: [card.movie.movieId],
            showtimeId: card.showtime.showtimeId },
        } } : {}),
        budgetPlan: {budget:plan.budget, perPerson:plan.perPerson, budgetExclusive:plan.budgetExclusive, headcount:plan.headcount,
          date:plan.date || (!options.aiFirst && card ? {dateKey:card.showtime.dateKey} : null), timeSlot:plan.timeSlot,
          roomType:plan.roomType, laterThan:plan.laterThan, afterTime:plan.afterTime,
          comboId:plan.comboQuantity ? (options.aiFirst ? (selectedOption ? previousBudget?.comboId : plan.comboId) :
            card?.combo?._id || plan.comboId) || null : null,
          movieId:entities.matchedMovie?._id?.toString() || card?.movie.movieId || null,
          selectedShowtimeId:card?.showtime.showtimeId || null,
          ticketTotal:card?.seats.total, seatCodes:card?.seats.suggested.join(','), genres:plan.genres, comboQuantity:plan.comboQuantity, seatPref:plan.seatPref, proposedShowtimeId:budgetResult.proposedShowtimeId || null},
        lastTicketQuantity: plan.headcount || null,
        lastSuggestedSeatType: budgetResult.richCard?.seats?.seatType || prevSession.lastSuggestedSeatType,
        activeDateFilter: entities.dateFilter || prevSession.activeDateFilter,
        activeTimeFilter: entities.timeFilter || prevSession.activeTimeFilter,
        activeMovieId: budgetResult.richCard?.movie?.movieId || prevSession.activeMovieId || null,
        activeShowtimeId: card?.showtime?.showtimeId || null,
        bookingFlow: null,
        pageContext: safeSessionPageMeta,
      },
    };
  }

  // 6. Kiểm tra FAQ do Admin huấn luyện (chỉ khớp khi độ tin cậy cao và không đè lên truy vấn động)
  const matchedFaq = [INTENTS.BOOKING_GUIDE, INTENTS.GENERAL_CHAT].includes(intent) ? null
    : matchFaqRule(query, botConfig?.faqs || [], intent, entities);
  if (matchedFaq) {
    const faqMessageId = await saveChatLogSafe({
      userId: verifiedUserId,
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

  // 6c. Tính Taste Profile tại chỗ (CHỈ cho nhánh MOVIE_RECOMMENDATION, khách đã đăng nhập, chưa opt-out)
  const tasteProfile =
    intent === INTENTS.MOVIE_RECOMMENDATION && prevSession.tasteOptIn === true && !prevSession.disableTasteProfile &&
      authUser?.id && (!authUser.role || authUser.role === 'CUSTOMER')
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
  if (intent !== INTENTS.GENERAL_CHAT && (unresolvedShowtime || (unresolvedMovie && !entities.clarification))) {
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

  let semanticIntents = semantic.plan?.intents || [];
  let semanticAttempted = semantic.attempted;
  const complex = needsSemanticRouting(query, intent, entities);
  const hints = !complex && intent === INTENTS.UNKNOWN && !entities.unmatchedMovieTitle
    ? cinemaVocabularyHints(query)
    : [];
  // The old choice-only adapter is for legacy callers. Customer turns use understandTurn once.
  const shouldRoute = (!options.aiFirst || options.customGeminiCaller) && !semanticAttempted &&
    !independent && !entities.clarification &&
    entities.movieDetailAspect !== 'SPOILER_REQUEST' && (complex || hints.length > 0) &&
    (typeof options.customGeminiCaller === 'function' || providerConfig());
  if (shouldRoute) {
    semanticAttempted = true;
    try {
      const plan = await callGeminiWithGuardrails({
        userMessage: complex ? query : hints.join(' '),
        userInfo: { ...safeUserInfo, verifiedName: authUser?.name },
        safeHistory: complex ? safeHistory : [],
        intent,
        intentRouting: true,
        customGeminiCaller: options.customGeminiCaller,
      });
      semanticIntents = parseIntentPlan(plan) || [];
    } catch (error) {
      console.warn('[AiService] Intent routing failed:', error.name);
    }
  }

  let accountVoucherUses = null;
  if (verifiedUserId && !options.mockContext && intent === INTENTS.PROMOTION_VOUCHER && asksVoucherQuota(cleanMessage)) {
    const voucher = findQuotaVoucher(cleanMessage, contextData);
    if (voucher?.perUserLimit != null) {
      try {
        accountVoucherUses = await accountUses(voucher._id, verifiedUserId);
      } catch {
        return unavailableReply();
      }
    }
  }
  if (namedFactLookup && !semantic.plan) {
    entities.matchedMovie = completeEntities.matchedMovie;
    entities.movieDetailAspect = completeEntities.movieDetailAspect;
  }
  const answerIntent = shouldRoute && intent === INTENTS.UNKNOWN ? semanticIntents[0] || intent : intent;
  let synopsisTranslation = false;
  let synopsisProviderAvailable = !options.mockContext && !options.customGeminiCaller &&
    (!semantic.attempted || semantic.provider === 'gemini');
  const renderAnswer = async (question, answerType, answerEntities, includePrimaryContext = false) => {
    if (answerType === INTENTS.ROOM_INFO && roomRequest && roomRequest.action !== 'schedule') {
      return describeRoomRequest(roomRequest, contextData.roomSummary.roomTypes, activeReplyLang);
    }
    let localizedSynopsis;
    if (options.aiFirst && answerType === INTENTS.MOVIE_DETAIL && answerEntities.movieDetailAspect === 'PLOT' &&
        answerEntities.matchedMovie?.description) {
      const verifiedSynopsis = await localizeCatalogSynopsis(answerEntities.matchedMovie.description, activeReplyLang, {
        allowProvider: synopsisProviderAvailable,
      });
      synopsisProviderAvailable = false;
      synopsisTranslation ||= verifiedSynopsis.translated;
      localizedSynopsis = verifiedSynopsis.text;
    }
    return withSeatDetails(needSeatDetails=>buildVerifiedDatabaseResponse({
      accountVoucherUses, userMessage: question, intent: answerType,
      entities: answerEntities, contextData, userInfo: safeUserInfo, nowDate, localizedSynopsis,
      groundedAdvice: Boolean(options.aiFirst),
      tasteProfile: includePrimaryContext ? tasteProfile : null,
      needSeatDetails,
    }));
  };
  const dbVerified = await renderAnswer(query, answerIntent, entities, true);
  if (aiFirst) console.info('[AVEN decision]', {
    stage: 'execute', goal: movieConversation.goal, intent: answerIntent,
    candidates: dbVerified.movieCards?.length || 0, recommendationPreferences: entities.moviePreferences?.length || 0,
  });
  if (intent === INTENTS.MOVIE_RECOMMENDATION && !safeHistory.length && /^(chào|xin chào|hi\b|hello\b)/i.test(cleanMessage)) {
    dbVerified.reply = (activeReplyLang === 'en' ? 'Hello! ' : 'Chào bạn! ') + dbVerified.reply;
  }
  if (prevSession.disableTasteProfile && intent === INTENTS.MOVIE_RECOMMENDATION) {
    dbVerified.reply = (activeReplyLang === 'en' ? 'Personalization is off. ' : 'Cá nhân hóa đang tắt. ') + dbVerified.reply;
  }
  if (reconfirmSeats && intent === INTENTS.SEAT_AVAILABILITY) dbVerified.reply = 'Tiếc quá, bạn vừa lỡ chỗ ưng ý. ' + dbVerified.reply;
  const quote = dbVerified.ticketQuote;
  const previousQuote = prevSession.lastTicketQuote;
  const bundle = dbVerified.bundleSelection;
  const previousBundleQuote = prevSession.bundleSelection;
  if (bundle && Number.isSafeInteger(previousBundleQuote?.lastQuotedTotal) &&
      bundle.showtimeId === previousBundleQuote.showtimeId && bundle.comboId === previousBundleQuote.comboId &&
      bundle.quantity === previousBundleQuote.quantity && JSON.stringify(bundle.lines) === JSON.stringify(previousBundleQuote.lines) &&
      bundle.lastQuotedTotal !== previousBundleQuote.lastQuotedTotal) {
    dbVerified.reply = (activeReplyLang === 'en' ? 'The estimated total has changed. ' : 'Tổng tiền tạm tính vừa thay đổi. ') + dbVerified.reply;
  }
  if (quote && previousQuote?.showtimeId === quote.showtimeId && previousQuote.tier === quote.tier && previousQuote.unitPrice !== quote.unitPrice) {
    dbVerified.reply = (activeReplyLang === 'en' ? 'The ticket price has changed. ' : 'Giá vé vừa thay đổi. ') + dbVerified.reply;
  }
  const snapshot = dbVerified.seatSnapshot;
  if (snapshot && snapshot.id === prevSession.seatSnapshot?.id && Array.isArray(prevSession.seatSnapshot.codes)) {
    const previous = prevSession.seatSnapshot.codes.slice(0, 512).filter(code => typeof code === 'string' && /^[A-Z]{1,2}[1-9]\d{0,2}$/.test(code));
    const removed = previous.filter(code => !snapshot.codes.includes(code));
    const added = snapshot.codes.filter(code => !previous.includes(code));
    const changes = [];
    if (removed.length) changes.push((activeReplyLang === 'en' ? 'No longer available: ' : 'Ghế vừa hết trống: ') + removed.join(', '));
    if (added.length) changes.push((activeReplyLang === 'en' ? 'Newly available: ' : 'Ghế vừa trống trở lại: ') + added.join(', '));
    if (changes.length) dbVerified.reply = changes.join('. ') + '.\n' + dbVerified.reply;
  }
  const extraQuestions = sideLookup || namedFactLookup && !semantic.plan ? [] : aiFirst && semantic.plan
    ? semanticIntents.filter(type => type !== answerIntent && type !== INTENTS.GENERAL_CHAT &&
      type !== INTENTS.MOVIE_RECOMMENDATION).slice(0, 2).map(type =>
      semanticClauses.find(clause => clause.intent === type) || clauses.find(clause => clause.intent === type)).filter(Boolean)
    : independent
    ? clauses.slice(1)
    : [...new Set([...detectSecondaryIntents(query, answerIntent, entities), ...semanticIntents])]
      .filter((type) => type !== answerIntent).slice(0, 2).map((type) => ({ question: query, intent: type, entities }));
  if (options.routeTrace) options.routeTrace.answered = [answerIntent];
  if (!entities.clarification && extraQuestions.length > 0 && !entities.unmatchedMovieTitle) {
    const extraReplies = [];
    for (const clause of extraQuestions) {
      if (answerIntent === INTENTS.MOVIE_RECOMMENDATION && clause.intent === INTENTS.SHOWTIME_SEARCH &&
          (!independent || explicitVisitDetails) && (dbVerified.movieCards?.length || entities.requestedGenres?.length)) continue;
      if (answerIntent === INTENTS.TICKET_PRICE && entities.budgetPlan?.comboQuantity && clause.intent === INTENTS.CONCESSION_COMBO) continue;
      const refersToPrimary = entities.matchedMovie && (independent ? clause.entities.hasExplicitAnaphora : aiFirst && scopedLookupIntents.includes(clause.intent)) &&
        !clause.entities.matchedMovie && !clause.entities.unmatchedMovieTitle;
      const clauseEntities = refersToPrimary ? {
        ...clause.entities,
        matchedMovie: entities.matchedMovie,
        movieTitle: entities.matchedMovie.title,
        dateFilter: independent ? clause.entities.dateFilter || entities.dateFilter : entities.dateFilter,
        timeFilter: independent ? clause.entities.timeFilter || entities.timeFilter : entities.timeFilter,
      } : clause.entities;
      const secRes = semantic.plan && clause.intent === INTENTS.BUDGET_PLANNER &&
        [INTENTS.SHOWTIME_SEARCH, INTENTS.SHOWTIME_3D].includes(answerIntent)
        ? await quoteSharedVisit() : await renderAnswer(clause.question, clause.intent, clauseEntities);
      if (secRes?.reply && secRes.reply !== dbVerified.reply && !extraReplies.includes(secRes.reply)) {
        extraReplies.push(secRes.reply);
        options.routeTrace?.answered.push(clause.intent);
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
  if (aiFirst && answerIntent === INTENTS.MOVIE_RECOMMENDATION && movieConversation) {
    const cards = resolvedMovieCards.filter(card => card.movieId);
    movieConversation.recommendation = cards.length === 1
      ? { movieId: cards[0].movieId, candidateIds: [cards[0].movieId] }
      : cards.length ? { candidateIds: cards.map(card => card.movieId) } : null;
  }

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

  const dismissMovie = dismissesMovie(cleanMessage);
  const keepContext = !dismissMovie && (entities.clarification || intent === INTENTS.GENERAL_CHAT) && !entities.isCancelFlowAction && !/hủy quy trình|thôi không đặt/i.test(cleanMessage);
  const nextSessionContext = dismissMovie ? {
    activeLanguage: activeReplyLang, tasteOptIn: prevSession.tasteOptIn === true, disableTasteProfile: Boolean(prevSession.disableTasteProfile),
    lastMovieIds: [], activeMovieId:null, activeShowtimeId:null, bookingFlow:null, pageContext:safeSessionPageMeta,
  } : keepContext ? { ...prevSession, tasteOptIn: prevSession.tasteOptIn === true, activeLanguage: activeReplyLang, pageContext: safeSessionPageMeta } : {
    movieConversation,
    roomPreference: prevSession.roomPreference,
    audienceGroup: entities.audienceGroup || null,
    budgetPlan: prevSession.budgetPlan,
    seatSnapshot: dbVerified.seatSnapshot || null,
    lastIntent: answerIntent,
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
          ? entities.seatType || prevSession.lastSuggestedSeatType || null
          : null,
    bookingFlow: null,
    tasteOptIn: prevSession.tasteOptIn === true,
    disableTasteProfile: Boolean(prevSession.disableTasteProfile),
    pageContext: safeSessionPageMeta,
  };

  if (dbVerified.bundleSelection) nextSessionContext.bundleSelection = dbVerified.bundleSelection;
  else if (previousBundle && !unavailableSelection) nextSessionContext.bundleSelection = previousBundle;
  if (unavailableSelection) {
    nextSessionContext.activeShowtimeId = null;
    nextSessionContext.lastShowtimeIds = [];
    delete nextSessionContext.bundleSelection;
    delete nextSessionContext.lastTicketQuote;
  }
  if (quote) nextSessionContext.lastTicketQuote = quote;
  nextSessionContext.brief = brief;
  if (intent === INTENTS.TICKET_PRICE && !nextActiveShowtimeId && entities.ticketQuantity && entities.seatType) {
    nextSessionContext.pendingSeats = {quantity:entities.ticketQuantity,tier:entities.seatType,adjacent:Boolean(entities.requireContiguousSeats)};
  }
  const lengthNotice = isTooLong
    ? detectedLang === 'en'
      ? '\n\n*(Note: Your message was quite long, so the system summarized the key part for fast processing)*'
      : '\n\n*(Lưu ý: Tin nhắn của bạn khá dài nên hệ thống đã tóm lược phần nội dung chính để xử lý nhanh nhất)*'
    : '';
  if (aiFirst && semantic.plan && semantic.provider === 'gemini' && semantic.calls < 2 && answerIntent === INTENTS.MOVIE_RECOMMENDATION && dbVerified.movieCards?.length > 1) {
    const explanation = await explainVerifiedAdvice(query, dbVerified.reply, safeUserInfo, semantic.latencyMs, activeReplyLang, 'movie');
    if (explanation && !dbVerified.reply.includes(explanation)) {
      const paragraph = dbVerified.reply.indexOf('\n\n');
      if (paragraph >= 0 && /^(?:Mình gợi ý|Here are a few movies)/i.test(dbVerified.reply)) {
        dbVerified.reply = explanation + dbVerified.reply.slice(paragraph);
        if (options.customerTrace) options.customerTrace.generated=true;
      }
    }
  }
  const finalReply = `${dbVerified.reply}${lengthNotice}`;
  const responseSource = synopsisTranslation || semanticIntents.length ? (semantic.provider === 'groq' ? 'GROQ_RAG' : 'GEMINI_RAG') : semanticAttempted ? 'DATABASE_FALLBACK' : 'DATABASE_RAG';
  if (options.visitCommand && dbVerified.listedMovieIds?.length) options.visitCommand.displayedMovieIds = dbVerified.listedMovieIds;
  const dbMessageId = await saveChatLogSafe({
    userId: verifiedUserId,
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
    ...(dbVerified.movieCard?.showtimeId && dbVerified.suggestedSeats?.length ? {
      seatSuggestion: { showtimeId: dbVerified.movieCard.showtimeId, codes: dbVerified.suggestedSeats },
    } : {}),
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
