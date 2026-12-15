import bcrypt from 'bcryptjs';
import { createHmac, randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import User from '../models/User.js';
import { endSession } from './authController.js';
import { matchCustomerSession, matchSessionVersion } from '../services/customerSession.js';
import { consumeDeliveredOtp, generateAndSendEmailOtp, isOtpEmail, respondOtpSendError } from '../services/emailOtpService.js';

const profileFields = 'name email phone avatar +customerProfile';
const editableFields = new Set(['name', 'dateOfBirth', 'gender', 'address']);
const genders = new Set(['', 'FEMALE', 'MALE', 'OTHER']);
const todayInVietnam = () => new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);

function serializeProfile(user) {
  return {
    id: String(user._id),
    name: user.name,
    email: user.email || '',
    phone: user.phone || '',
    avatar: user.avatar || '',
    dateOfBirth: user.customerProfile?.dateOfBirth || '',
    gender: user.customerProfile?.gender || '',
    address: user.customerProfile?.address || '',
  };
}

function validBirthday(value) {
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value) || value > todayInVietnam()) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export async function getCustomerProfile(req, res) {
  const user = await User.findOne({ _id: req.user.id, role: req.user.role }).select(profileFields).lean();
  if (!user) return res.sendStatus(404);
  return res.set('Cache-Control', 'no-store').json(serializeProfile(user));
}

export async function updateCustomerProfile(req, res) {
  const fields = Object.entries(req.body ?? {});
  if (!fields.length || fields.some(([key, value]) => !editableFields.has(key) || typeof value !== 'string')) {
    return res.status(400).json({ message: 'Có trường thông tin không được phép chỉnh sửa hoặc không hợp lệ.' });
  }

  const updates = {};
  for (const [key, rawValue] of fields) {
    const value = rawValue.trim();
    if (key === 'name' && (!value || value.length > 120)) {
      return res.status(400).json({ message: 'Họ và tên phải có từ 1 đến 120 ký tự.' });
    }
    if (key === 'dateOfBirth' && value && !validBirthday(value)) {
      return res.status(400).json({ message: 'Ngày sinh không hợp lệ hoặc nằm trong tương lai.' });
    }
    if (key === 'gender' && !genders.has(value)) {
      return res.status(400).json({ message: 'Giới tính không hợp lệ.' });
    }
    if (key === 'address' && value.length > 300) {
      return res.status(400).json({ message: 'Địa chỉ tối đa 300 ký tự.' });
    }
    updates[key === 'name' ? key : `customerProfile.${key}`] = value;
  }

  const user = await User.findOneAndUpdate({ _id: req.user.id, role: req.user.role }, { $set: updates }, {
    returnDocument: 'after', runValidators: true,
  }).select(profileFields).lean();
  if (!user) return res.sendStatus(404);
  return res.set('Cache-Control', 'no-store').json(serializeProfile(user));
}

const passwordPurpose = 'change_password';
const invalidPasswordOtp = 'Mã xác thực không đúng hoặc đã hết hạn.';

async function verifiedPasswordChange(req, res) {
  const { currentPassword, newPassword, confirmPassword } = req.body ?? {};
  if (typeof currentPassword !== 'string' || !currentPassword ||
    typeof newPassword !== 'string' || newPassword.length < 6 || Buffer.byteLength(newPassword) > 72) {
    res.status(400).json({ message: 'Nhập mật khẩu hiện tại và mật khẩu mới từ 6 ký tự, tối đa 72 byte.' });
    return;
  }
  if (newPassword !== confirmPassword) {
    res.status(400).json({ message: 'Mật khẩu xác nhận chưa khớp.' });
    return;
  }
  const { identity, version } = req.customerSession;
  if (typeof identity.jti !== 'string' || !identity.jti) {
    res.status(401).json({ message: 'Vui lòng đăng nhập lại để đổi mật khẩu.' });
    return;
  }
  const account = { _id: req.user.id, role: req.user.role,
    $and: [matchSessionVersion(version), matchCustomerSession(identity)] };
  const user = await User.findOne(account).select('password email').lean();
  if (!user) {
    res.sendStatus(401);
    return;
  }
  if (!user.password || !await bcrypt.compare(currentPassword, user.password)) {
    res.status(400).json({ message: 'Mật khẩu hiện tại không chính xác.' });
    return;
  }
  if (await bcrypt.compare(newPassword, user.password)) {
    res.status(400).json({ message: 'Mật khẩu mới phải khác mật khẩu hiện tại.' });
    return;
  }
  if (!isOtpEmail(user.email)) {
    res.status(400).json({ message: 'Vui lòng xác minh email tài khoản trước khi đổi mật khẩu.' });
    return;
  }
  const scopeFor = challenge => createHmac('sha256', process.env.JWT_SECRET)
    .update(JSON.stringify([passwordPurpose, req.user.id, identity.jti, version, challenge, newPassword])).digest('hex');
  return { email: user.email, newPassword, scopeFor, identity,
    filter: { ...account, email: user.email, password: user.password } };
}

export async function sendCustomerPasswordOtp(req, res) {
  try {
    const change = await verifiedPasswordChange(req, res);
    if (!change) return;
    const challenge = randomUUID();
    await generateAndSendEmailOtp({
      email: change.email, type: passwordPurpose, scope: change.scopeFor(challenge), accountId: req.user.id,
    });
    return res.set('Cache-Control', 'no-store').json({ emailSent: true, challenge });
  } catch (error) {
    return respondOtpSendError(res, error);
  }
}

export async function changeCustomerPassword(req, res) {
  const { challenge, otp } = req.body ?? {};
  if (typeof challenge !== 'string' || !/^[a-f0-9-]{36}$/.test(challenge) ||
      typeof otp !== 'string' || !/^\d{6}$/.test(otp)) {
    return res.status(400).json({ message: invalidPasswordOtp });
  }
  try {
    const change = await verifiedPasswordChange(req, res);
    if (!change) return;
    const { filter, email, scopeFor, newPassword, identity } = change;
    const password = await bcrypt.hash(newPassword, 10);
    const status = await mongoose.connection.transaction(async session => {
      if (!await User.exists(filter).session(session)) return 401;
      if (!await consumeDeliveredOtp(email, otp, passwordPurpose, { scope: scopeFor(challenge), session })) return 400;
      const updated = await User.updateOne(filter,
        { $set: { password }, $inc: { sessionVersion: 1 }, $unset: { retainedSessionId: 1 } }, { session });
      if (updated.modifiedCount !== 1) throw new Error('Account changed during confirmation');
      return 204;
    });
    if (status === 400) return res.status(400).json({ message: invalidPasswordOtp });
    if (status === 401) return res.status(401).json({ message: 'Phiên đăng nhập đã thay đổi.' });
    return endSession(req, res, req.get('authorization').slice(7), identity);
  } catch {
    return res.status(503).json({ message: 'Chưa thể đổi mật khẩu. Vui lòng thử lại.' });
  }
}
