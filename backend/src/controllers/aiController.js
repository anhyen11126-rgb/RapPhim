import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import AiChatLog from '../models/AiChatLog.js';
import AiFeedback from '../models/AiFeedback.js';
import { extractAuthenticatedUserFromHeader } from '../services/ai/bookingLookupService.js';
import { ALLOWED_PAGE_TYPES, buildSmartSuggestions } from '../services/ai/pageContextService.js';
import {
  generateChatResponse,
  getCinemaCurrentContext,
  ensureAiConfig,
  sanitizeRawPageContext,
} from '../services/aiService.js';

// Giới hạn tần suất gửi tin nhắn nhẹ chống spam API (tối đa 25 lượt / 60 giây mỗi IP)
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 25;
const FEEDBACK_RATE_LIMIT_MAX = 30;
const chatRateLimitMap = new Map();
const feedbackRateLimitMap = new Map();

const checkWindowRateLimit = (store, clientKey, maxRequests) => {
  const now = Date.now();
  const timestamps = (store.get(clientKey) || []).filter(
    (ts) => now - ts < RATE_LIMIT_WINDOW_MS
  );
  if (timestamps.length >= maxRequests) {
    store.set(clientKey, timestamps);
    return true;
  }
  timestamps.push(now);
  store.set(clientKey, timestamps);
  return false;
};

const isRateLimited = (clientKey) =>
  checkWindowRateLimit(chatRateLimitMap, clientKey, RATE_LIMIT_MAX_REQUESTS);

const isFeedbackRateLimited = (clientKey) =>
  checkWindowRateLimit(feedbackRateLimitMap, clientKey, FEEDBACK_RATE_LIMIT_MAX);

export const chatWithAI = async (req, res) => {
  try {
    const clientIp = String(req.headers['x-forwarded-for'] || req.ip || 'unknown').split(',')[0].trim();
    if (isRateLimited(clientIp)) {
      return res.status(429).json({
        success: false,
        message: 'Bạn đang gửi tin nhắn hơi nhanh, vui lòng đợi vài giây rồi thử lại nhé!',
      });
    }

    const { message, history, userName, userEmail, sessionContext, pageContext } = req.body || {};

    if (typeof message !== 'string' || message.trim() === '') {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng cung cấp nội dung câu hỏi',
      });
    }

    const safePageContext = pageContext ? sanitizeRawPageContext(pageContext) : null;

    const aiResult = await generateChatResponse(
      message,
      Array.isArray(history) ? history : [],
      {
        userName: userName || 'Khách vãng lai',
        userEmail: userEmail || '',
      },
      {
        sessionContext: sessionContext && typeof sessionContext === 'object' ? sessionContext : null,
        pageContext: safePageContext,
        authHeader: req.headers.authorization || '',
      }
    );
    res.json(aiResult);
  } catch (error) {
    console.error('[AiController] Lỗi khi xử lý hội thoại AI:', error.message);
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
    const config = await ensureAiConfig();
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
    const clientIp = String(req.headers['x-forwarded-for'] || req.ip || 'unknown')
      .split(',')[0]
      .trim();
    if (isFeedbackRateLimited(clientIp)) {
      return res.status(429).json({
        success: false,
        message: 'Bạn thao tác đánh giá hơi nhanh, vui lòng thử lại sau ít giây nhé!',
      });
    }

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
    console.error('[AiController] Lỗi lưu đánh giá AI Feedback:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Không thể ghi nhận đánh giá lúc này, vui lòng thử lại sau',
    });
  }
};
