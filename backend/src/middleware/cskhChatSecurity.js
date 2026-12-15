import { createHash } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { customerSessionFields, isCurrentCustomerSession, matchCustomerSession } from '../services/customerSession.js';
import mongoose from 'mongoose';
import User from '../models/User.js';
import CskhSecurityLog from '../models/CskhSecurityLog.js';

// Danh sách token đã thu hồi khi đăng xuất (lưu hash SHA-256 -> thời điểm hết hạn)
const revokedTokenHashes = new Map();

// Bộ đếm Rate Limit theo cửa sổ trượt 60 giây (mặc định 60 request/phút/user hoặc IP)
const customerRoles = new Set(['CUSTOMER', 'VIP']);

export const hashTokenValue = (raw = '') => {
  if (!raw) return '';
  return createHash('sha256').update(String(raw)).digest('hex');
};

export const revokeJwtToken = (rawToken = '', expSeconds = 0) => {
  const tokenHash = hashTokenValue(rawToken);
  if (!tokenHash) return;
  const expiresAtMs = expSeconds ? expSeconds * 1000 : Date.now() + 30 * 24 * 3600 * 1000;
  revokedTokenHashes.set(tokenHash, expiresAtMs);

  // Dọn dẹp định kỳ các token đã quá hạn tự nhiên
  if (revokedTokenHashes.size > 5000) {
    const now = Date.now();
    for (const [k, exp] of revokedTokenHashes.entries()) {
      if (exp <= now) revokedTokenHashes.delete(k);
    }
  }
};

export const isJwtTokenRevoked = (rawToken = '') => {
  const tokenHash = hashTokenValue(rawToken);
  if (!tokenHash) return false;
  const exp = revokedTokenHashes.get(tokenHash);
  if (!exp) return false;
  if (exp <= Date.now()) {
    revokedTokenHashes.delete(tokenHash);
    return false;
  }
  return true;
};

export const parseCookies = (cookieHeader = '') => {
  const result = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) {
      try {
        result[k] = decodeURIComponent(v);
      } catch {
        result[k] = v;
      }
    }
  }
  return result;
};

export const extractRequestToken = (req) => {
  const bearer = req.get('authorization')?.match(/^Bearer\s+([^\s]+)$/i)?.[1];
  if (bearer) return bearer.trim();
  const cookies = parseCookies(req.headers?.cookie || '');
  if (cookies.davenor_session) return cookies.davenor_session.trim();
  return '';
};

export const clearMatchingCskhCookie = (req, res, token) => {
  if (!token || parseCookies(req.headers?.cookie).davenor_session?.trim() !== token) return;
  res.clearCookie('davenor_session', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production' || req.secure,
    sameSite: 'strict',
    path: '/',
  });
};

export const logDeniedCskhAccess = async (req, statusCode, reason, extra = {}) => {
  const ip = req.ip || req.socket?.remoteAddress || '';
  const entry = {
    statusCode,
    reason,
    method: req.method || '',
    path: (req.originalUrl || req.url || '').split('?')[0],
    ip,
    userId: req.user?.id || extra.userId || '',
    attemptedParams: {
      hasForbiddenBodyKeys: extra.forbiddenKeys || [],
    },
    userAgent: String(req.get('user-agent') || '').slice(0, 250),
  };

  console.warn(
    `[CSKH-SECURITY] Denied ${statusCode} (${reason}) | ${entry.method} ${entry.path} | IP=${ip} | userId=${entry.userId || 'anonymous'}`
  );

  if (mongoose.connection.readyState === 1) {
    CskhSecurityLog.create(entry).catch(() => {});
  }
};

/**
 * Bắt buộc HTTPS ở môi trường Production (cho phép localhost/127.0.0.1 khi chạy dev/test cục bộ)
 * và gắn các header bảo mật chống cache dữ liệu nhạy cảm.
 */
export const enforceHttpsAndSecurityHeaders = async (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');

  const isProd = process.env.NODE_ENV === 'production' || process.env.ENFORCE_HTTPS === 'true';
  if (isProd) {
    const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
    const host = String(req.hostname || req.headers.host || '').toLowerCase();
    const isLocalhost =
      host.startsWith('localhost') || host.startsWith('127.0.0.1') || host === '::1';

    if (!req.secure && proto !== 'https' && !isLocalhost) {
      await logDeniedCskhAccess(req, 403, 'HTTPS_REQUIRED');
      return res.status(403).json({ message: 'Kết nối không an toàn. Yêu cầu sử dụng giao thức HTTPS.' });
    }
  }

  return next();
};

/**
 * Chặn mọi nỗ lực truyền user_id / thread_id / conversationId / guestToken từ phía client
 * để dò quét dữ liệu của khách hàng khác (IDOR).
 */
const FORBIDDEN_CLIENT_KEYS = [
  'user_id',
  'userId',
  'thread_id',
  'threadId',
  'conversation_id',
  'conversationId',
  'guest_token',
  'guestToken',
  'channel',
];

export const rejectForbiddenClientIdentifiers = async (req, res, next) => {
  const foundInQuery = FORBIDDEN_CLIENT_KEYS.filter(
    (k) => req.query && Object.prototype.hasOwnProperty.call(req.query, k)
  );
  const foundInBody = FORBIDDEN_CLIENT_KEYS.filter(
    (k) => req.body && typeof req.body === 'object' && Object.prototype.hasOwnProperty.call(req.body, k)
  );
  const forbiddenKeys = [...new Set([...foundInQuery, ...foundInBody])];

  if (forbiddenKeys.length > 0) {
    await logDeniedCskhAccess(req, 403, 'FORBIDDEN_IDENTIFIER_PARAM', { forbiddenKeys });
    return res.status(403).json({
      message: 'Truy cập bị từ chối: Không được phép truyền định danh người dùng hoặc luồng hội thoại từ client.',
    });
  }
  return next();
};

/**
 * Xác thực nghiêm ngặt khách hàng đã đăng nhập từ JWT / HttpOnly Cookie.
 * Không chấp nhận guest_token, kiểm tra hạn token và danh sách token đã thu hồi khi đăng xuất.
 */
export const requireAuthenticatedCskhCustomer = async (req, res, next) => {
  const token = extractRequestToken(req);
  if (!token) {
    await logDeniedCskhAccess(req, 401, 'MISSING_AUTH_TOKEN');
    return res.status(401).json({ message: 'Vui lòng đăng nhập để xem và lưu lịch sử trò chuyện CSKH.' });
  }

  if (isJwtTokenRevoked(token)) {
    clearMatchingCskhCookie(req, res, token);
    await logDeniedCskhAccess(req, 401, 'REVOKED_AUTH_TOKEN');
    return res.status(401).json({ message: 'Phiên đăng nhập đã đăng xuất hoặc bị thu hồi.' });
  }

  const secret = process.env.JWT_SECRET;
  if (!secret) {
    return res.status(503).json({ message: 'Dịch vụ xác thực chưa sẵn sàng.' });
  }

  let decoded;
  try {
    decoded = jwt.verify(token, secret, { algorithms: ['HS256'] });
  } catch (err) {
    const reason = err?.name === 'TokenExpiredError' ? 'EXPIRED_AUTH_TOKEN' : 'INVALID_AUTH_TOKEN';
    clearMatchingCskhCookie(req, res, token);
    await logDeniedCskhAccess(req, 401, reason);
    return res.status(401).json({ message: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.' });
  }

  if (!mongoose.isObjectIdOrHexString(decoded?.id)) {
    clearMatchingCskhCookie(req, res, token);
    await logDeniedCskhAccess(req, 401, 'MALFORMED_TOKEN_SUBJECT');
    return res.status(401).json({ message: 'Phiên đăng nhập không hợp lệ.' });
  }

  if (decoded.role && !customerRoles.has(decoded.role)) {
    await logDeniedCskhAccess(req, 403, 'CUSTOMER_ROLE_REQUIRED');
    return res.status(403).json({ message: 'Kênh này dành cho tài khoản khách hàng.' });
  }

  try {
    const account = await User.findById(decoded.id).select(`name email phone role ${customerSessionFields}`).lean();
    if (!account) {
      clearMatchingCskhCookie(req, res, token);
      await logDeniedCskhAccess(req, 401, 'ACCOUNT_NOT_FOUND', { userId: String(decoded.id) });
      return res.status(401).json({ message: 'Tài khoản không tồn tại hoặc đã bị vô hiệu hóa.' });
    }
    if (!customerRoles.has(account.role)) {
      await logDeniedCskhAccess(req, 403, 'CUSTOMER_ROLE_REQUIRED');
      return res.status(403).json({ message: 'Kênh này dành cho tài khoản khách hàng.' });
    }
    if (!isCurrentCustomerSession(decoded, account)) {
      clearMatchingCskhCookie(req, res, token);
      return res.status(401).json({ message: 'Phiên đăng nhập đã bị thu hồi.' });
    }

    req.user = {
      id: String(account._id),
      name: account.name || 'Khách hàng',
      email: account.email || '',
      phone: account.phone || '',
      role: account.role || 'CUSTOMER',
    };
    req.rawAuthToken = token;
    req.tokenExp = decoded.exp || 0;
    req.streamRoleValid = () => User.exists({ _id: account._id, role: { $in: [...customerRoles] }, ...matchCustomerSession(decoded) });
    return next();
  } catch (err) {
    return next(err);
  }
};

/**
 * Rate limiter cửa sổ trượt 60 giây (mặc định tối đa 60 request / phút / user hoặc IP)
 */
export const createCskhRateLimiter = ({ windowMs = 60000, maxRequests = 60 } = {}) => {
  const rateLimitBuckets = new Map();
  return async (req, res, next) => {
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const key = req.user?.id ? `user:${req.user.id}` : `ip:${ip}`;
    const now = Date.now();

    let timestamps = rateLimitBuckets.get(key) || [];
    timestamps = timestamps.filter((ts) => now - ts < windowMs);

    if (timestamps.length >= maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - timestamps[0])) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      await logDeniedCskhAccess(req, 429, 'RATE_LIMIT_EXCEEDED', { userId: req.user?.id || '' });
      return res.status(429).json({
        message: 'Bạn thao tác quá nhanh. Vui lòng thử lại sau ít giây.',
      });
    }

    timestamps.push(now);
    rateLimitBuckets.set(key, timestamps);

    if (rateLimitBuckets.size > 5000) {
      for (const [k, arr] of rateLimitBuckets.entries()) {
        if (arr.length === 0 || now - arr[arr.length - 1] >= windowMs) {
          rateLimitBuckets.delete(k);
        }
      }
    }

    return next();
  };
};
