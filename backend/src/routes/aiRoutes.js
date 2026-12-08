import express from 'express';
import {
  chatWithAI,
  getAIContext,
  getPublicAiConfig,
  submitAiFeedback,
} from '../controllers/aiController.js';
import { handleAdminAiCopilot } from '../controllers/aiCopilotController.js';
import { authenticateAdmin } from '../middleware/authMiddleware.js';

const router = express.Router();

const ipRequests = new Map();
const windowMs = 60_000;
let resetAt = 0;
let totalRequests = 0;

function limitPublicAi(req, res, next) {
  const now = Date.now();
  if (now >= resetAt) {
    ipRequests.clear();
    totalRequests = 0;
    resetAt = now + windowMs;
  }
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  const chat = req.baseUrl.toLowerCase().endsWith('/chat');
  const key = chat ? ip + '/chat' : ip;
  const count = ipRequests.get(key) || 0;
  if (count >= (chat ? 25 : 30) || totalRequests >= 600) {
    res.set('Retry-After', String(Math.ceil((resetAt - now) / 1000)));
    return res.status(429).json({ success: false, message: 'Bạn gửi yêu cầu quá nhanh. Vui lòng thử lại sau.' });
  }
  ipRequests.set(key, count + 1);
  totalRequests += 1;
  return next();
}

router.use(['/chat', '/feedback', '/context', '/config'], limitPublicAi);
router.post('/chat', chatWithAI);
router.post('/feedback', submitAiFeedback);
router.get('/context', getAIContext);
router.get('/config', getPublicAiConfig);

// Admin AI Copilot (CHỈ ĐỌC & ĐỀ XUẤT — tách biệt hoàn toàn với /api/ai/chat, bảo vệ bằng authenticateAdmin)
router.post('/admin/copilot', authenticateAdmin, handleAdminAiCopilot);

export default router;
