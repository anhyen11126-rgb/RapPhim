import express from 'express';
import { register, login, logout, getMe, getAvatarImage, updateAvatar, resetPassword, sendEmailOtp, verifyEmailOtp } from '../controllers/authController.js';
import { completeSocialLogin, socialCallback, socialStatus, startSocialLogin } from '../controllers/socialAuthController.js';
import { authenticateCustomer } from '../middleware/authMiddleware.js';
import { getCustomerProfile, updateCustomerProfile, sendCustomerPasswordOtp, changeCustomerPassword } from '../controllers/customerProfileController.js';
import { sendContactOtp, confirmContactChange } from '../controllers/customerContactController.js';

const router = express.Router();

function limitAuthRequests(maxRequests, windowMs, includeRetryAfter = false) {
  const attempts = new Map();
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [ip, state] of attempts) if (state.expires <= now) attempts.delete(ip);
  }, windowMs);
  cleanup.unref();

  return (req, res, next) => {
    const now = Date.now();
    const key = req.ip;
    let state = attempts.get(key);
    if (!state || state.expires <= now) {
      state = { count: 0, expires: now + windowMs };
      attempts.set(key, state);
    }
    if (state.count >= maxRequests) {
      const retryAfter = Math.ceil((state.expires - now) / 1000);
      res.set('Retry-After', String(retryAfter));
      return res.status(429).json({
        message: 'Bạn thao tác quá nhiều lần. Vui lòng thử lại sau.',
        ...(includeRetryAfter && { retryAfter }),
      });
    }
    state.count++;
    return next();
  };
}

const loginLimit = limitAuthRequests(15, 10 * 60 * 1000);
const otpSendLimit = limitAuthRequests(8, 10 * 60 * 1000, true);
const otpVerifyLimit = limitAuthRequests(20, 10 * 60 * 1000);
const passwordOtpSendLimit = limitAuthRequests(8, 10 * 60 * 1000, true);
const passwordOtpVerifyLimit = limitAuthRequests(20, 10 * 60 * 1000, true);
const contactSendLimit = limitAuthRequests(8, 10 * 60 * 1000, true);
const contactVerifyLimit = limitAuthRequests(20, 10 * 60 * 1000, true);

router.post('/register', otpVerifyLimit, register);
router.post('/login', loginLimit, login);
router.post('/logout', logout);
router.get('/me', getMe);
router.get('/profile', authenticateCustomer, getCustomerProfile);
router.patch('/profile', authenticateCustomer, updateCustomerProfile);
router.post('/profile/password/otp', authenticateCustomer, passwordOtpSendLimit, sendCustomerPasswordOtp);
router.put('/profile/password', authenticateCustomer, passwordOtpVerifyLimit, changeCustomerPassword);
router.post('/profile/contact/:channel/otp', authenticateCustomer, contactSendLimit, sendContactOtp);
router.put('/profile/contact/:channel', authenticateCustomer, contactVerifyLimit, confirmContactChange);
router.get('/avatar/image/:account/:id/:version', getAvatarImage);
router.put('/avatar', updateAvatar);
router.post('/avatar', updateAvatar);
router.post('/reset-password', otpVerifyLimit, resetPassword);
router.post('/send-email-otp', otpSendLimit, sendEmailOtp);
router.post('/verify-email-otp', otpVerifyLimit, verifyEmailOtp);
router.get('/social/status', socialStatus);
const socialStartLimit = limitAuthRequests(15, 10 * 60 * 1000);
router.get('/social/:provider/start', socialStartLimit, startSocialLogin);
router.get('/social/:provider/callback', socialCallback);
const socialOtpLimit = limitAuthRequests(5, 10 * 60 * 1000);
const socialCompleteLimit = limitAuthRequests(30, 10 * 60 * 1000);
router.post('/social/complete', (req, res, next) =>
  (req.body?.action === 'send-otp' ? socialOtpLimit : socialCompleteLimit)(req, res, next), completeSocialLogin);

export default router;

