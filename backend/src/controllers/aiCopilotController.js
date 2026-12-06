import { generateAdminCopilotResponse } from '../services/ai/aiCopilotService.js';

const COPILOT_RATE_WINDOW_MS = 60 * 1000;
const COPILOT_RATE_MAX_REQUESTS = 20;
const copilotRateMap = new Map();

const isCopilotRateLimited = (key) => {
  const now = Date.now();
  const timestamps = (copilotRateMap.get(key) || []).filter((ts) => now - ts < COPILOT_RATE_WINDOW_MS);
  if (timestamps.length >= COPILOT_RATE_MAX_REQUESTS) {
    copilotRateMap.set(key, timestamps);
    return true;
  }
  timestamps.push(now);
  copilotRateMap.set(key, timestamps);
  return false;
};

export const handleAdminAiCopilot = async (req, res) => {
  try {
    const adminId = req.admin?.id ? String(req.admin.id) : 'unknown_admin';
    if (isCopilotRateLimited(adminId)) {
      return res.status(429).json({
        success: false,
        message: 'Bạn đang gửi yêu cầu Copilot quá nhanh, vui lòng đợi vài giây rồi thử lại.',
      });
    }

    const { message = '', days = 7, history = [], sessionContext = null } = req.body || {};
    if (typeof message !== 'string') {
      return res.status(400).json({
        success: false,
        message: 'Nội dung yêu cầu không hợp lệ.',
      });
    }

    const result = await generateAdminCopilotResponse({
      message,
      days,
      history: Array.isArray(history) ? history : [],
      sessionContext: sessionContext && typeof sessionContext === 'object' ? sessionContext : null,
    });

    return res.json(result);
  } catch (error) {
    console.error('[AiCopilotController] Lỗi xử lý Admin AI Copilot:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Không thể tổng hợp dữ liệu AI Copilot lúc này.',
    });
  }
};
