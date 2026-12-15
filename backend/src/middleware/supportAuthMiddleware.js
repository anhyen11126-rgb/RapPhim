import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import AdminUser from '../models/AdminUser.js';
import User from '../models/User.js';
import { isJwtTokenRevoked } from './cskhChatSecurity.js';
import { customerSessionFields, isCurrentCustomerSession, isCustomerRole } from '../services/customerSession.js';

const extractToken = req => req.get('authorization')?.match(/^Bearer ([^\s]+)$/i)?.[1] || '';

export const optionalAuthenticateSupportCustomer = async (req, res, next) => {
  const token = extractToken(req);
  const secret = process.env.JWT_SECRET;
  if (!token || !secret || isJwtTokenRevoked(token)) return next();

  try {
    const identity = jwt.verify(token, secret, { algorithms: ['HS256'] });
    if (!mongoose.isObjectIdOrHexString(identity?.id)) return next();
    const account = await User.findById(identity.id).select(`name email phone role ${customerSessionFields}`).lean();
    if (account && ['CUSTOMER', 'VIP', 'STAFF', 'ADMIN'].includes(account.role)) {
      if (isCustomerRole(account.role) && !isCurrentCustomerSession(identity, account)) return res.sendStatus(401);
      const { sessionVersion: _version, retainedSessionId: _retained, ...publicAccount } = account;
      req.user = { ...publicAccount, id: String(account._id) };
    }
  } catch {
    // Nếu token khách hết hạn vẫn cho phép tiếp tục qua guestToken
  }
  return next();
};

export const authenticateStaff = async (req, res, next) => {
  const token = extractToken(req);
  if (!token || isJwtTokenRevoked(token)) {
    return res
      .status(401)
      .json({ message: 'Vui lòng đăng nhập tài khoản Nhân viên CSKH hoặc Quản trị viên.' });
  }
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    return res.status(503).json({ message: 'Dịch vụ xác thực chưa được cấu hình.' });
  }

  let identity;
  try {
    identity = jwt.verify(token, secret, { algorithms: ['HS256'] });
  } catch {
    return res.status(401).json({ message: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.' });
  }
  if (!mongoose.isObjectIdOrHexString(identity?.id)) {
    return res.status(401).json({ message: 'Phiên đăng nhập không hợp lệ.' });
  }

  try {
    for (const model of [AdminUser, User]) {
      const account = await model.findById(identity.id).select('name email phone role').lean();
      if (account && ['ADMIN', 'STAFF'].includes(account.role)) {
        req.staff = { ...account, id: String(account._id) };
        req.rawAuthToken = token;
        req.tokenExp = identity.exp || 0;
        req.streamRoleValid = () => model.exists({ _id: account._id, role: { $in: ['STAFF', 'ADMIN'] } });
        return next();
      }
    }
    return res.status(403).json({ message: 'Bạn không có quyền truy cập kênh CSKH.' });
  } catch (error) {
    return next(error);
  }
};
