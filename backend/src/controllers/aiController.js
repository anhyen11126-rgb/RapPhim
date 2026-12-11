import { createHash, randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import AiChatLog from '../models/AiChatLog.js';
import AiFeedback from '../models/AiFeedback.js';
import AvenContinuation from '../models/AvenContinuation.js';
import { redactAvenText } from '../services/ai/privacy.js';
import { restoreConversation, snapshotConversation } from '../services/ai/conversationState.js';
import { extractAuthenticatedUserFromHeader } from '../services/ai/bookingLookupService.js';
import { ALLOWED_PAGE_TYPES, buildSmartSuggestions } from '../services/ai/pageContextService.js';
import {
  generateChatResponse,
  asksAboutOwnMembership,
  getCinemaCurrentContext,
  ensureAiConfig,
  sanitizeRawPageContext,
} from '../services/aiService.js';

const durableFields = new Set([
  'activeLanguage', 'lastIntent', 'activeMovieId', 'activeShowtimeId', 'activeDateFilter', 'activeTimeFilter',
  'lastListDateFilter', 'lastListTimeFilter', 'lastMovieIds', 'lastShowtimeIds', 'lastTicketQuantity',
  'budgetPlan', 'brief', 'activeCinema', 'lastSuggestedSeatType', 'lastTicketQuote', 'bundleSelection',
  'tasteOptIn', 'disableTasteProfile',
  'movieConversation', 'visit', 'bookingFlow',
]);
const visitProjections = new Set(['budgetPlan', 'movieConversation', 'lastTicketQuantity']);
const draftFields = new Set(['active', 'step', 'language', 'ticketQuantity', 'dateKey', 'dateLabel', 'dateLabelEn',
  'timeFilter', 'movieId', 'movieTitle', 'showtimeId', 'selectedSeats']);

async function persistContinuation(id) {
  const entry = continuations.get(id);
  if (!entry || mongoose.connection.readyState !== 1) return;
  const state = Object.fromEntries(Object.entries(entry.snapshot.state).filter(([key]) =>
    durableFields.has(key) && !(entry.snapshot.state.visit && visitProjections.has(key))));
  if (state.bookingFlow) state.bookingFlow = Object.fromEntries(Object.entries(state.bookingFlow)
    .filter(([key]) => draftFields.has(key)));
  await AvenContinuation.create({ _id: id, owner: entry.owner, expiresAt: new Date(entry.expires), snapshot: snapshotConversation(state, entry.history) });
}

// Each response has an immutable continuation, scoped to the credential that produced it.
const continuations = new Map();
const SESSION_TTL = 30 * 60_000;
function rememberTurn(owner, history, message, result, identity) {
  const now = Date.now();
  for (const [id, entry] of continuations) {
    if (entry.expires > now && continuations.size < 1024) break;
    continuations.delete(id);
  }
  const id = randomUUID();
  const privateLookup = ['MEMBERSHIP_LOOKUP','BOOKING_AUTH_LOOKUP','BOOKING_POLICY_CHECK','SECURITY_GUARD','SUPPORT_HANDOFF','CUSTOMER_SAFETY'].includes(result.source) ||
    ['PROMOTION_VOUCHER','BOOKING_LOOKUP','CUSTOMER_SUPPORT'].includes(result.intent);
  const nextHistory = privateLookup ? history : [...history, {sender:'user',text:redactAvenText(message, identity).slice(0,500)}, {sender:'bot',text:redactAvenText(result.reply, identity).slice(0,1000)}].slice(-8);
  continuations.set(id, {owner, expires:now + SESSION_TTL, snapshot:snapshotConversation(result.sessionContext), history:nextHistory});
  return id;
}

export const chatWithAI = async (req, res) => {
  try {
    const { message, userName, userEmail, sessionContext, pageContext } = req.body || {};

    if (typeof message !== 'string' || message.trim() === '') {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng cung cấp nội dung câu hỏi',
      });
    }

    const safePageContext = pageContext ? sanitizeRawPageContext(pageContext) : null;

    const authHeader = req.headers.authorization || '';
    const authUser = await extractAuthenticatedUserFromHeader(authHeader, {includeMembership:asksAboutOwnMembership(message)});
    const guestKey = req.headers['x-aven-session'];
    const credential = authUser ? authHeader : !authHeader && /^[a-f0-9]{48}$/.test(guestKey || '') ? guestKey : null;
    const owner = credential ? createHash('sha256').update(credential).digest('hex') : null;
    const customer = !authUser || authUser.role === 'CUSTOMER';
    const id = sessionContext?.continuation;
    let candidate = continuations.get(id);
    if (!candidate && customer && owner && typeof id === 'string' &&
        /^[0-9a-f-]{36}$/.test(id) && mongoose.connection.readyState === 1) {
      try {
        const stored = await AvenContinuation.findOne({ _id: id, owner, expiresAt: { $gt: new Date() } }).lean();
        if (stored) candidate = { owner, expires: stored.expiresAt.getTime(), snapshot: stored.snapshot, history: stored.snapshot?.history };
      } catch (error) {
        console.warn('[AVEN] Continuation read unavailable', error.name);
      }
    }
    const previous = owner && candidate?.owner === owner && candidate.expires > Date.now() ? candidate : null;
    const history = previous?.history || [];
    const previousState = restoreConversation(previous?.snapshot);
    const aiResult = await generateChatResponse(
      message,
      history,
      {
        userName: userName || 'Khách vãng lai',
        userEmail: userEmail || '',
      },
      {
        sessionContext: { ...previousState, tasteOptIn: previousState?.tasteOptIn === true },
        pageContext: safePageContext,
        authHeader,
        authenticatedUser: authUser,
        aiFirst: customer && process.env.AVEN_AI_FIRST !== 'false',
      }
    );
    const continuation = owner ? rememberTurn(owner, history, message, aiResult, { userName, verifiedName: authUser?.name }) : null;
    if (customer && continuation) {
      try { await persistContinuation(continuation); }
      catch (error) { console.warn('[AVEN] Continuation write unavailable', error.name); }
    }
    res.json({ ...aiResult, sessionContext: { ...aiResult.sessionContext, continuation } });
  } catch (error) {
    console.error('[AiController] Lỗi khi xử lý hội thoại AI:', error.name);
    res.status(500).json({
      success: false,
      reply: 'Hiện tại mình chưa thể tải được thông tin từ hệ thống. Bạn vui lòng thử lại sau ít phút nhé!',
      message: 'Hiện tại mình chưa thể tải được thông tin từ hệ thống. Bạn vui lòng thử lại sau ít phút nhé!',
    });
  }
};

export const getAIContext = async (req, res) => {
  try {
    const context = await getCinemaCurrentContext();
    res.json(context);
  } catch (error) {
    res.status(500).json({ message: 'Lỗi lấy ngữ cảnh AI', error: error.message });
  }
};

export const getPublicAiConfig = async (req, res) => {
  try {
    const config = await ensureAiConfig({readOnly:true});
    if (!config) return res.status(503).json({message:'Hiện chưa tải được cấu hình chatbot.'});
    const validQuickChips = Array.isArray(config.quickChips)
      ? config.quickChips
          .filter((c) => c && typeof c.label === 'string' && c.label.trim() && typeof c.query === 'string' && c.query.trim())
          .map((c) => ({ label: c.label.trim(), query: c.query.trim() }))
      : [];
    const reqPage = typeof req.query?.page === 'string' ? req.query.page.trim().toLowerCase() : 'other';
    const reqLang = req.query?.lang === 'en' ? 'en' : 'vi';

    res.json({
      botName: config.botName,
      botVersion: config.botVersion,
      welcomeMessage: config.welcomeMessage,
      isEnabled: config.isEnabled,
      quickChips: validQuickChips,
      suggestions: buildSmartSuggestions({
        page: reqPage,
        language: reqLang,
        quickChips: validQuickChips,
      }),
    });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi lấy cấu hình Chatbot AI', error: error.message });
  }
};

export const submitAiFeedback = async (req, res) => {
  try {
    const clientIp = req.ip || 'unknown';
    const { messageId, chatLogId, rating, page, clientKey } = req.body || {};
    const targetLogId = String(chatLogId || messageId || '').trim();
    const ratingUpper = String(rating || '').trim().toUpperCase();

    if (!targetLogId || !mongoose.Types.ObjectId.isValid(targetLogId)) {
      return res.status(400).json({
        success: false,
        message: 'Mã tin nhắn đánh giá không hợp lệ',
      });
    }

    if (ratingUpper !== 'UP' && ratingUpper !== 'DOWN') {
      return res.status(400).json({
        success: false,
        message: 'Giá trị đánh giá không hợp lệ (chỉ chấp nhận UP hoặc DOWN)',
      });
    }

    const logDoc = await AiChatLog.findById(targetLogId).select('_id userId intent').lean();
    if (!logDoc) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy bản ghi hội thoại để đánh giá',
      });
    }

    const authUser = await extractAuthenticatedUserFromHeader(req.headers.authorization || '');

    // Nếu bản ghi log thuộc về 1 user đã đăng nhập -> bắt buộc đúng user đó (khớp JWT) mới được đánh giá
    if (logDoc.userId) {
      if (!authUser?.id || String(authUser.id) !== String(logDoc.userId)) {
        return res.status(403).json({
          success: false,
          message: 'Bạn không có quyền đánh giá tin nhắn thuộc tài khoản khác',
        });
      }
    }

    let verifiedUserId = null;
    let raterKey = '';
    if (authUser?.id && mongoose.Types.ObjectId.isValid(String(authUser.id))) {
      verifiedUserId = new mongoose.Types.ObjectId(String(authUser.id));
      raterKey = `user:${String(authUser.id)}`;
    } else {
      const safeClientToken =
        typeof clientKey === 'string' && /^[a-zA-Z0-9_-]{4,80}$/.test(clientKey.trim())
          ? clientKey.trim()
          : 'anon';
      const guestHash = createHash('sha256')
        .update(`${clientIp}|${safeClientToken}`)
        .digest('hex')
        .slice(0, 32);
      raterKey = `guest:${guestHash}`;
    }

    const rawPage = typeof page === 'string' ? page.trim().toLowerCase() : 'other';
    const safePage = ALLOWED_PAGE_TYPES.includes(rawPage) ? rawPage : 'other';

    const saved = await AiFeedback.findOneAndUpdate(
      { chatLogId: logDoc._id, raterKey },
      {
        $set: {
          userId: verifiedUserId,
          rating: ratingUpper,
          intent: String(logDoc.intent || 'UNKNOWN'),
          page: safePage,
        },
      },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    ).lean();

    return res.json({
      success: true,
      feedback: {
        chatLogId: String(saved.chatLogId),
        userId: saved.userId ? String(saved.userId) : null,
        rating: saved.rating,
        intent: saved.intent,
        page: saved.page,
        createdAt: saved.createdAt,
      },
    });
  } catch (error) {
    console.error('[AiController] Lỗi lưu đánh giá AI Feedback:', error.name);
    return res.status(500).json({
      success: false,
      message: 'Không thể ghi nhận đánh giá lúc này, vui lòng thử lại sau',
    });
  }
};
