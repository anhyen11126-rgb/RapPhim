import { createHmac } from 'node:crypto';
import mongoose from 'mongoose';
import User from '../models/User.js';
import AdminUser from '../models/AdminUser.js';
import { consumeDeliveredOtp, generateAndSendEmailOtp, isOtpEmail, respondOtpSendError } from '../services/emailOtpService.js';
import { matchCustomerSession, matchSessionVersion } from '../services/customerSession.js';
import { phoneVariants } from './authController.js';

const badOtp = 'Mã xác thực không đúng hoặc đã hết hạn.';
const fingerprint = value => createHmac('sha256', process.env.JWT_SECRET).update('contact-audit:' + value).digest('hex');

function requestDetails(req, res) {
  const field = req.params.channel;
  if (!['email', 'phone'].includes(field)) { res.sendStatus(404); return; }
  const { identity, version } = req.customerSession;
  const now = Math.floor(Date.now() / 1000);
  if (typeof identity.jti !== 'string' || !identity.jti || !Number.isInteger(identity.iat) ||
      identity.iat > now || !Number.isInteger(identity.exp) || identity.exp <= now) {
    res.status(401).json({ message: 'Phiên này không đủ thông tin xác thực. Vui lòng đăng nhập lại.' });
    return;
  }
  const raw = typeof req.body?.[field] === 'string' ? req.body[field].trim() : '';
  const phone = field === 'phone';
  const values = phone && raw.length <= 32 ? phoneVariants(raw) : [raw.toLowerCase()];
  const value = values[0];
  const email = phone ? req.user.email : value;
  if (phone ? !/^0[35789]\d{8}$/.test(value) || values.includes(req.user.phone)
    : !isOtpEmail(email) || email === req.user.email) {
    res.status(400).json({ message: phone ? 'Nhập số điện thoại mới hợp lệ và khác số hiện tại.' : 'Nhập email mới hợp lệ và khác email hiện tại.' });
    return;
  }
  if (!isOtpEmail(email)) {
    res.status(400).json({ message: 'Vui lòng xác minh email mới trước khi đổi số điện thoại.' });
    return;
  }
  return { field, value, values, email, identity, version, purpose: phone ? 'change_phone' : 'change_email',
    duplicate: phone ? 'Số điện thoại này đã được sử dụng.' : 'Email này đã được sử dụng.',
    scope: JSON.stringify([req.user.id, identity.jti, version, value]) };
}

function contactInUse(details, session) {
  return details.field === 'phone'
    ? User.exists({ phone: { $in: details.values } }).session(session ?? null)
    : emailInUse(details.email, session);
}

async function emailInUse(email, session = null) {
  const adminAliases = [email, email.replace(/@davenor\.vn$/, '@movietix.vn'), email.replace(/@movietix\.vn$/, '@davenor.vn')];
  return await User.exists({ email }).session(session) ||
    await AdminUser.exists({ email: { $in: adminAliases } }).session(session);
}

export async function sendContactOtp(req, res) {
  const details = requestDetails(req, res);
  if (!details) return;
  const { email, scope, purpose, duplicate } = details;
  try {
    if (await contactInUse(details)) return res.status(409).json({ message: duplicate });
    await generateAndSendEmailOtp({ email, type: purpose, scope, accountId: req.user.id });
    return res.set('Cache-Control', 'no-store').json({ emailSent: true });
  } catch (error) {
    return respondOtpSendError(res, error);
  }
}

export async function confirmContactChange(req, res) {
  const details = requestDetails(req, res);
  if (!details) return;
  const { field, value, email, identity, version, scope, purpose, duplicate } = details;
  const { otp } = req.body;
  if (typeof otp !== 'string' || !/^\d{6}$/.test(otp.trim())) return res.status(400).json({ message: badOtp });
  const filter = { _id: req.user.id, role: req.user.role, email: req.user.email,
    $and: [matchSessionVersion(version), matchCustomerSession(identity)] };
  try {
    const status = await mongoose.connection.transaction(async session => {
      if (!await User.exists(filter).session(session)) return 401;
      if (await contactInUse(details, session)) return 409;
      if (!await consumeDeliveredOtp(email, otp, purpose, { scope, session })) return 400;
      const updated = await User.updateOne(filter, {
        $set: { [field]: value, retainedSessionId: identity.jti },
        $inc: { sessionVersion: 1 },
        ...(field === 'email' && { $unset: { googleSubject: 1, facebookSubject: 1 } }),
      }, { session, runValidators: true });
      if (updated.modifiedCount !== 1) throw new Error('Account changed during confirmation');
      await mongoose.connection.collection('account_contact_audits').insertOne({
        userId: new mongoose.Types.ObjectId(req.user.id), action: field === 'phone' ? 'PHONE_CHANGED' : 'EMAIL_CHANGED', at: new Date(),
        previous: fingerprint(req.user[field] || ''), current: fingerprint(value), sessionVersion: version + 1,
      }, { session });
      return 200;
    });
    if (status === 200) return res.set('Cache-Control', 'no-store').json({ [field]: value });
    return res.status(status).json({ message: status === 409 ? duplicate : status === 400 ? badOtp : 'Phiên đăng nhập đã thay đổi.' });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: duplicate });
    return res.status(503).json({ message: 'Chưa thể cập nhật thông tin. Vui lòng thử lại.' });
  }
}
