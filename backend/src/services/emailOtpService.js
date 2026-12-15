import { createHash, createHmac, randomInt, randomUUID } from 'node:crypto';
import OtpSendLimit from '../models/OtpSendLimit.js';
import OtpVerification from '../models/OtpVerification.js';
import { getOtpEmailConfig, isOtpEmail, sendOtpEmail } from './emailService.js';

const OTP_LIFETIME_MS = 5 * 60_000;
const SEND_WINDOW_MS = 10 * 60_000;
const RESEND_DELAY_MS = 60_000;
const MAX_SENDS = 3;
const MAX_ATTEMPTS = 5;
const scopedTypes = new Set(['change_email', 'change_phone', 'change_password']);
const OTP_TYPES = ['register', 'reset_password', 'social_register', ...scopedTypes];
export { isOtpEmail };
const normalize = email => email.trim().toLowerCase();
const otpKey = (email, type, scope) => createHash('sha256').update(JSON.stringify(scope ? [email, type, scope] : [email, type])).digest('hex');
const digest = (key, code) => createHmac('sha256', process.env.JWT_SECRET)
  .update(`email-otp:${key}:${code}`).digest('hex');

class OtpRateLimitError extends Error {
  constructor(ms = RESEND_DELAY_MS) {
    super('OTP rate limit');
    this.retryAfter = Math.max(1, Math.ceil(ms / 1000));
  }
}

class OtpDeliveryError extends Error {}

async function reserveDelivery(email, now) {
  const key = otpKey(email, 'send-limit');
  const previous = await OtpSendLimit.findById(key).lean();
  const recent = (previous?.sentAt ?? []).filter(date => +now - +date < SEND_WINDOW_MS);
  const retryMs = Math.max(0,
    recent.length ? +recent.at(-1) + RESEND_DELAY_MS - +now : 0,
    recent.length >= MAX_SENDS ? +recent[0] + SEND_WINDOW_MS - +now : 0);
  if (retryMs) throw new OtpRateLimitError(retryMs);

  const state = { sentAt: [...recent, now], expiresAt: new Date(+now + SEND_WINDOW_MS) };
  if (previous) {
    const result = await OtpSendLimit.updateOne({ _id: key, sentAt: previous.sentAt }, { $set: state });
    if (!result.matchedCount) throw new OtpRateLimitError();
  } else {
    try {
      await OtpSendLimit.create({ _id: key, ...state });
    } catch (error) {
      if (error.code === 11000) throw new OtpRateLimitError();
      throw error;
    }
  }
}

export async function generateAndSendEmailOtp({ email, type, scope, accountId }) {
  if (!isOtpEmail(email) || !OTP_TYPES.includes(type) || (scopedTypes.has(type) && (!scope || !accountId))) {
    throw new Error('Invalid OTP destination or purpose');
  }
  const config = getOtpEmailConfig();
  if (!config || !process.env.JWT_SECRET || (['change_phone', 'change_password'].includes(type) && config.provider !== 'gmail')) {
    console.error('[email-otp] Delivery configuration invalid');
    throw new OtpDeliveryError();
  }

  const recipient = normalize(email);
  const key = otpKey(recipient, type, scope);
  const id = key.slice(0, 24);
  const now = new Date();
  if (scopedTypes.has(type)) await reserveDelivery(`${type.replace('_', '-')}:${accountId}`, now);
  await reserveDelivery(recipient, now);
  const previous = await OtpVerification.findById(id).select('+code').lean();
  let code;
  let codeDigest;
  do {
    code = String(randomInt(100000, 1000000));
    codeDigest = digest(key, code);
  } while (codeDigest === previous?.code);

  const generation = randomUUID();
  const expiresAt = new Date(+now + OTP_LIFETIME_MS);
  await OtpVerification.updateOne({ _id: id, expiresAt: { $lt: expiresAt } }, {
    $set: {
      email: recipient, type, code: codeDigest, generation, status: 'PENDING', emailSent: false,
      attempts: 0, verifiedAt: null, senderEmail: '', errorMessage: '',
      expiresAt,
    },
    $unset: { smtpMessageId: 1, smtpResponse: 1, brevoMessageId: 1, gmailMessageId: 1, mailjetMessageId: 1 },
  }, { upsert: true, runValidators: true });

  let delivery;
  try {
    delivery = await sendOtpEmail({ email: recipient, type, code, config });
  } catch (error) {
    const responseCode = Number.isInteger(error.responseCode) ? error.responseCode : null;
    console.error('[email-otp] Submission failed', {
      provider: config.provider, responseCode,
      ...(error.reason === 'refresh_invalid_grant' && { reason: error.reason }),
    });
    await OtpVerification.updateOne({ _id: id, generation }, { $set: { status: 'EXPIRED' } });
    throw new OtpDeliveryError();
  }

  const delivered = await OtpVerification.updateOne(
    { _id: id, generation, expiresAt: { $gt: new Date() }, status: 'PENDING' },
    { $set: { emailSent: true, ...delivery } },
  );
  if (!delivered.matchedCount) throw new OtpDeliveryError();
}

async function checkOtp(email, code, type, consume, { scope, session = null } = {}) {
  const value = String(code ?? '').trim();
  if (!/^\d{6}$/.test(value) || !isOtpEmail(email) || !OTP_TYPES.includes(type) || !process.env.JWT_SECRET) return null;
  if (scopedTypes.has(type) && (!consume || !scope || !session)) return null;
  const key = otpKey(normalize(email), type, scope);
  const codeDigest = digest(key, value);
  const current = await OtpVerification.findOne({
    _id: key.slice(0, 24), emailSent: true,
    status: { $in: consume ? ['PENDING', 'VERIFIED'] : ['PENDING'] },
    expiresAt: { $gt: new Date() }, attempts: { $lt: MAX_ATTEMPTS },
  }).select('generation status').session(session).lean();
  if (!current) return null;

  const active = {
    _id: current._id, generation: current.generation, status: current.status,
    expiresAt: { $gt: new Date() }, attempts: { $lt: MAX_ATTEMPTS },
  };
  const result = await OtpVerification.updateOne(
    { ...active, code: codeDigest },
    { $set: { status: consume ? 'USED' : 'VERIFIED', verifiedAt: new Date() } }, { session },
  );
  if (result.modifiedCount) return true;
  await OtpVerification.updateOne({ ...active, code: { $ne: codeDigest } }, { $inc: { attempts: 1 } }, { session });
  return null;
}

export const verifyDeliveredOtp = (email, code, type) => checkOtp(email, code, type, false);
export const consumeDeliveredOtp = (email, code, type, options) => checkOtp(email, code, type, true, options);

export function respondOtpSendError(res, error) {
  if (error instanceof OtpRateLimitError) {
    return res.set('Retry-After', String(error.retryAfter)).status(429).json({
      success: false, emailSent: false, retryAfter: error.retryAfter,
      message: 'Bạn yêu cầu mã quá nhiều lần. Vui lòng thử lại sau.',
    });
  }
  if (!(error instanceof OtpDeliveryError)) console.error('[email-otp] OTP storage or request failed');
  return res.status(error instanceof OtpDeliveryError ? 502 : 503).json({
    success: false, emailSent: false, message: 'Chưa thể gửi mã xác thực qua email. Vui lòng thử lại sau.',
  });
}
