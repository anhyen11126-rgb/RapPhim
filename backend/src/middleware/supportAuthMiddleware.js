import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import AdminUser from '../models/AdminUser.js';
import User from '../models/User.js';

const extractToken = (req, allowQuery = false) => {
  const bearer = req.get('authorization')?.match(/^Bearer ([^\s]+)$/i)?.[1];
  if (bearer) return bearer;
  if (allowQuery && typeof req.query?.token === 'string') {
    return req.query.token.trim();
  }
  return '';
};

export const optionalAuthenticateSupportCustomer = async (req, res, next) => {
  const token = extractToken(req, true);
  const secret = process.env.JWT_SECRET;
  if (!token || !secret) return next();

  try {
    const identity = jwt.verify(token, secret, { algorithms: ['HS256'] });
    if (!mongoose.isObjectIdOrHexString(identity?.id)) return next();
    const account = await User.findById(identity.id).select('name email phone role').lean();
    if (account && ['CUSTOMER', 'VIP', 'STAFF', 'ADMIN'].includes(account.role)) {
      req.user = { ...account, id: String(account._id) };
    }
  } catch {
    // Nếu token khách hết hạn vẫn cho phép tiếp tục qua guestToken
  }
  return next();
};

const buildStaffAuth = (allowQueryToken = false) => async (req, res, next) => {
  const token = extractToken(req, allowQueryToken);
  if (!token) {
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
        return next();
      }
    }
    return res.status(403).json({ message: 'Bạn không có quyền truy cập kênh CSKH.' });
  } catch (error) {
    return next(error);
  }
};

export const authenticateStaff = buildStaffAuth(false);
export const authenticateStaffWithQueryToken = buildStaffAuth(true);
