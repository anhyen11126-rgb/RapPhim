import express from 'express';
import { createCskhRateLimiter, extractRequestToken, requireAuthenticatedCskhCustomer } from '../middleware/cskhChatSecurity.js';
import {
  getFaqs,
  voteFaq,
  submitSupportTicket,
  lookupSupportTicket,
  getCustomerSupportSession,
  sendCustomerSupportMessage,
  markCustomerConversationRead,
  streamCustomerSupportChat,
  getStaffUnreadSummary,
  getStaffConversations,
  getStaffConversationDetail,
  claimStaffConversation,
  replyStaffConversation,
  updateStaffConversationStatus,
  streamStaffSupportChat,
  getStaffSupportTickets,
  replyStaffSupportTicket,
} from '../controllers/supportController.js';
import {
  optionalAuthenticateSupportCustomer,
  authenticateStaff,
} from '../middleware/supportAuthMiddleware.js';

const router = express.Router();

// Public FAQ & Gửi / Tra cứu phiếu hỗ trợ
router.get('/faqs', getFaqs);
router.post('/faqs/:id/vote', voteFaq);
const identifyTicketCustomer = (req, res, next) =>
  req.get('authorization') || extractRequestToken(req)
    ? requireAuthenticatedCskhCustomer(req, res, next)
    : next();
router.post('/tickets', identifyTicketCustomer, submitSupportTicket);
router.get('/tickets/lookup', identifyTicketCustomer, createCskhRateLimiter({ windowMs: 60000, maxRequests: 60 }), lookupSupportTicket);

// Cổng quản trị & phản hồi trực tiếp cho Nhân viên CSKH / Admin
router.get('/admin/unread-summary', authenticateStaff, getStaffUnreadSummary);
router.get('/admin/conversations', authenticateStaff, getStaffConversations);
router.get('/admin/conversations/:id', authenticateStaff, getStaffConversationDetail);
router.post('/admin/conversations/:id/claim', authenticateStaff, claimStaffConversation);
router.post('/admin/conversations/:id/reply', authenticateStaff, replyStaffConversation);
router.put('/admin/conversations/:id/status', authenticateStaff, updateStaffConversationStatus);
router.get('/admin/chat/stream', authenticateStaff, streamStaffSupportChat);

// Quản lý & phản hồi Phiếu hỗ trợ (/support)
router.get('/admin/tickets', authenticateStaff, getStaffSupportTickets);
router.put('/admin/tickets/:id/reply', authenticateStaff, replyStaffSupportTicket);

export default router;
