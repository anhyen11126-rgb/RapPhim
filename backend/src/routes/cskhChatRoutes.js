import express from 'express';
import {
  enforceHttpsAndSecurityHeaders,
  rejectForbiddenClientIdentifiers,
  requireAuthenticatedCskhCustomer,
  createCskhRateLimiter,
} from '../middleware/cskhChatSecurity.js';
import {
  getCskhMessages,
  postCskhMessage,
  markCskhRead,
  getCskhUnreadCount,
  streamAuthenticatedCskh,
  logoutCskhSession,
  postEphemeralGuestMessage,
  streamEphemeralGuest,
} from '../controllers/cskhChatController.js';

const router = express.Router();

const authenticatedRateLimiter = createCskhRateLimiter({ windowMs: 60000, maxRequests: 60 });
const ephemeralRateLimiter = createCskhRateLimiter({ windowMs: 60000, maxRequests: 25 });

// Áp dụng HTTPS check & Security Headers cho toàn bộ tuyến /chat/cskh
router.use(enforceHttpsAndSecurityHeaders);
router.use(rejectForbiddenClientIdentifiers);

// Kênh tạm trong bộ nhớ hiện tại cho khách chưa đăng nhập (không có bất kỳ API đọc lịch sử nào)
router.post('/ephemeral/messages', ephemeralRateLimiter, postEphemeralGuestMessage);
router.get('/ephemeral/stream', ephemeralRateLimiter, streamEphemeralGuest);

// Các endpoint chính thức cho khách hàng đã đăng nhập (bắt buộc JWT hợp lệ, từ chối 401 nếu chưa đăng nhập)
router.get('/messages', requireAuthenticatedCskhCustomer, authenticatedRateLimiter, getCskhMessages);
router.post('/messages', requireAuthenticatedCskhCustomer, authenticatedRateLimiter, postCskhMessage);
router.post('/read', requireAuthenticatedCskhCustomer, authenticatedRateLimiter, markCskhRead);
router.get('/unread-count', requireAuthenticatedCskhCustomer, authenticatedRateLimiter, getCskhUnreadCount);
router.get('/stream', requireAuthenticatedCskhCustomer, authenticatedRateLimiter, streamAuthenticatedCskh);
router.post('/logout', requireAuthenticatedCskhCustomer, logoutCskhSession);

export default router;
