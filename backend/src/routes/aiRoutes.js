import express from 'express';
import {
  chatWithAI,
  getAIContext,
  getPublicAiConfig,
  submitAiFeedback,
} from '../controllers/aiController.js';

const router = express.Router();

router.post('/chat', chatWithAI);
router.post('/feedback', submitAiFeedback);
router.get('/context', getAIContext);
router.get('/config', getPublicAiConfig);

export default router;
