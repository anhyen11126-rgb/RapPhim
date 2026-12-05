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

router.post('/chat', chatWithAI);
router.post('/feedback', submitAiFeedback);
router.get('/context', getAIContext);
router.get('/config', getPublicAiConfig);

// Admin AI Copilot (CHỈ ĐỌC & ĐỀ XUẤT — tách biệt hoàn toàn với /api/ai/chat, bảo vệ bằng authenticateAdmin)
router.post('/admin/copilot', authenticateAdmin, handleAdminAiCopilot);

export default router;
