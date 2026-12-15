import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import AdminUser from '../models/AdminUser.js';
import User from '../models/User.js';
import SocialLoginGrant from '../models/SocialLoginGrant.js';
import { phoneVariants, resolveUserTier } from './authController.js';
import { customerSessionFields, sessionVersion } from '../services/customerSession.js';
import { consumeDeliveredOtp, generateAndSendEmailOtp, isOtpEmail, respondOtpSendError } from '../services/emailOtpService.js';
import { authorizationUrl, providerConfig, providers, verifiedIdentity } from '../services/socialOAuth.js';

const audience = 'davenor-social-oauth-state';
const stateKey = () => createHmac('sha256', process.env.JWT_SECRET).update(audience).digest();
const opaque = value => typeof value === 'string' && /^[\w-]{43}$/.test(value);
const secret = () => randomBytes(32).toString('base64url');
const digest = value => createHash('sha256').update(value).digest('base64url');
const subjectField = provider => provider + 'Subject';
const customer = user => ['CUSTOMER', 'VIP'].includes(user?.role);
const cookieName = provider => 'davenor_oauth_' + provider;
const cookieOptions = (provider, config) => ({
  httpOnly: true, secure: config.secure, sameSite: 'lax',
  path: '/api/auth/social/' + provider + '/callback',
});

export function socialStatus(req, res) {
  res.set('Cache-Control', 'no-store');
  res.json(Object.fromEntries(providers.map(provider => [provider, Boolean(providerConfig(provider))])));
}

export function startSocialLogin(req, res) {
  const { provider } = req.params;
  const config = providerConfig(provider);
  if (!config || !opaque(req.query.challenge)) {
    return res.status(400).send('Phương thức đăng nhập chưa được cấu hình hoặc phiên không hợp lệ.');
  }
  const state = secret();
  const verifier = secret();
  const nonce = secret();
  const flow = jwt.sign({ provider, state, verifier, nonce, browserChallenge: req.query.challenge },
    stateKey(), { audience, expiresIn: '10m' });
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  res.cookie(cookieName(provider), flow, { ...cookieOptions(provider, config), maxAge: 600000 });
  return res.redirect(302, authorizationUrl(provider, config, state, digest(verifier), nonce));
}

export async function socialCallback(req, res) {
  const { provider } = req.params;
  const config = providerConfig(provider);
  if (!config) return res.sendStatus(404);
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  res.clearCookie(cookieName(provider), cookieOptions(provider, config));
  const returnToLogin = (key, value) => res.redirect(303,
    config.frontend + '/login#' + new URLSearchParams({ [key]: value }).toString());
  try {
    const cookie = req.headers.cookie?.split(';').map(entry => entry.trim())
      .find(entry => entry.startsWith(cookieName(provider) + '='));
    const flow = jwt.verify(cookie?.split('=')[1], stateKey(), { audience, algorithms: ['HS256'] });
    if (flow.provider !== provider || !opaque(req.query.state) ||
        !timingSafeEqual(Buffer.from(flow.state), Buffer.from(req.query.state))) {
      return returnToLogin('social_error', 'state');
    }
    if (req.query.error === 'access_denied') return returnToLogin('social_error', 'cancelled');
    if (typeof req.query.code !== 'string' || !req.query.code || req.query.code.length > 4096) {
      return returnToLogin('social_error', 'failed');
    }
    const profile = await verifiedIdentity(provider, config, req.query.code, flow.verifier, flow.nonce);
    const code = secret();
    await SocialLoginGrant.create({
      ...profile, digest: digest(code), provider, browserChallenge: flow.browserChallenge,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
    });
    return returnToLogin('social_code', code);
  } catch {
    return returnToLogin('social_error', 'failed');
  }
}

function issueSession(res, user, rememberMe) {
  if (!customer(user)) return res.status(403).json({ message: 'Phương thức này chỉ dành cho khách hàng.' });
  const identity = {
    id: user.id, name: user.name, email: user.email, phone: user.phone || '', role: user.role,
  };
  return res.json({
    token: jwt.sign({ ...identity, sv: sessionVersion(user) }, process.env.JWT_SECRET, { jwtid: randomBytes(16).toString('hex'), expiresIn: rememberMe === true ? '30d' : '8h' }),
    user: { ...identity, tier: resolveUserTier(user), points: user.points ?? 0, avatar: user.avatar || '' },
  });
}

export async function completeSocialLogin(req, res) {
  res.set('Cache-Control', 'no-store');
  const { code, verifier, action, rememberMe, identifier, password, phone, otp, email } = req.body || {};
  if (!opaque(code) || !opaque(verifier) || !['inspect', 'link', 'send-otp', 'enroll'].includes(action)) {
    return res.status(400).json({ message: 'Yêu cầu đăng nhập không hợp lệ.' });
  }
  const grantQuery = { digest: digest(code), browserChallenge: digest(verifier), expiresAt: { $gt: new Date() } };
  const expired = () => res.status(400).json({ message: 'Phiên đăng nhập đã hết hạn. Vui lòng thử lại.' });
  try {
    const grant = await SocialLoginGrant.findOne(grantQuery);
    const config = grant && providerConfig(grant.provider);
    if (!config || (req.get('Origin') && req.get('Origin') !== config.frontend)) return expired();
    const consume = () => SocialLoginGrant.findOneAndDelete({ ...grantQuery, expiresAt: { $gt: new Date() } });
    const allowProofAttempt = () => SocialLoginGrant.findOneAndUpdate(
      { ...grantQuery, proofAttempts: { $lt: 8 }, expiresAt: { $gt: new Date() } },
      { $inc: { proofAttempts: 1 } },
    );
    const field = subjectField(grant.provider);
    const linked = await User.findOne({ [field]: grant.subject }).select(customerSessionFields);
    if (linked) return await consume() ? issueSession(res, linked, rememberMe) : expired();
    const recipient = grant.email || (typeof email === 'string' ? email.trim().toLowerCase() : '');
    if (!isOtpEmail(recipient)) {
      if (!grant.email && action === 'inspect') return res.json({ step: 'enroll', email: '' });
      return res.status(400).json({ message: 'Vui lòng nhập email hợp lệ để nhận mã xác minh.' });
    }
    const account = await User.findOne({ email: recipient }).select('+' + field);
    const adminEmails = [recipient, recipient.replace(/@davenor\.vn$/, '@movietix.vn'),
      recipient.replace(/@movietix\.vn$/, '@davenor.vn')];
    if ((account && !customer(account)) || await AdminUser.exists({ email: { $in: adminEmails } })) {
      return res.status(403).json({ message: 'Phương thức này chỉ dành cho khách hàng.' });
    }
    if (account) {
      if (!grant.email) {
        return res.status(409).json({ message: 'Email đã có tài khoản. Hãy đăng nhập bằng phương thức đã đăng ký.' });
      }
      if (action === 'inspect') return res.json({ step: 'link', email: grant.email });
      if (action !== 'link') {
        return res.status(409).json({ message: 'Email đã có tài khoản. Hãy bắt đầu lại và xác minh bằng mật khẩu hiện tại.' });
      }
      if (!await allowProofAttempt()) return expired();
      if (typeof identifier !== 'string' || identifier.trim().toLowerCase() !== grant.email ||
          typeof password !== 'string' || !password || !await bcrypt.compare(password, account.password)) {
        return res.status(400).json({ message: 'Vui lòng nhập đúng email và mật khẩu của tài khoản cần liên kết.' });
      }
      if (account[field] && account[field] !== grant.subject) {
        return res.status(409).json({ message: 'Tài khoản đã liên kết với một danh tính khác của nhà cung cấp này.' });
      }
      await User.init();
      if (!await consume()) return expired();
      const updated = await User.findOneAndUpdate({
        _id: account._id, email: grant.email, role: { $in: ['CUSTOMER', 'VIP'] },
        password: account.password, [field]: { $exists: false },
      }, { $set: { [field]: grant.subject } }, { new: true }).select(customerSessionFields);
      return updated ? issueSession(res, updated, rememberMe) : expired();
    }
    if (action === 'inspect') return res.json({ step: 'enroll', email: grant.email });
    const scope = grant.digest;
    if (action === 'send-otp') {
      try {
        if (!await allowProofAttempt()) return expired();
        await generateAndSendEmailOtp({ email: recipient, type: 'social_register', scope });
        return res.json({ sent: true });
      } catch (error) {
        return respondOtpSendError(res, error);
      }
    }
    if (action !== 'enroll') return expired();
    if (typeof password !== 'string' || password.length < 6 || Buffer.byteLength(password) > 72) {
      return res.status(400).json({ message: 'Nhập mật khẩu từ 6 ký tự, tối đa 72 byte.' });
    }
    const phones = typeof phone === 'string' && phone.length <= 32 ? phoneVariants(phone) : [];
    if (!/^(0|\+84)(3|5|7|8|9)\d{8}$/.test(phones[0] || '')) {
      return res.status(400).json({ message: 'Vui lòng nhập số điện thoại Việt Nam hợp lệ.' });
    }
    if (await User.exists({ phone: { $in: phones } })) {
      return res.status(409).json({ message: 'Số điện thoại đã được sử dụng.' });
    }
    await User.init();
    if (!await allowProofAttempt()) return expired();
    if (typeof otp !== 'string' || !await consumeDeliveredOtp(recipient, otp, 'social_register', { scope })) {
      return res.status(400).json({ message: 'Mã xác minh không đúng hoặc đã hết hạn.' });
    }
    if (!await consume()) return expired();
    const user = await User.create({
      name: grant.name || recipient.split('@')[0], email: recipient, phone: phones[0],
      password: await bcrypt.hash(password, 10), role: 'CUSTOMER', [field]: grant.subject,
    });
    return issueSession(res, user, rememberMe);
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({ message: 'Thông tin tài khoản đã được dùng. Vui lòng bắt đầu lại.' });
    }
    return res.status(503).json({ message: 'Không thể hoàn tất đăng nhập. Vui lòng thử lại.' });
  }
}
