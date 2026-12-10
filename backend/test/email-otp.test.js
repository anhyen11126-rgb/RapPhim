import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { after, before, test } from 'node:test';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import OtpSendLimit from '../src/models/OtpSendLimit.js';
import OtpVerification from '../src/models/OtpVerification.js';
import SocialLoginGrant from '../src/models/SocialLoginGrant.js';
import User from '../src/models/User.js';
import authRoutes from '../src/routes/authRoutes.js';
import { getOtpEmailConfig, sendOtpEmail } from '../src/services/emailService.js';

let mongo, http, base;
let rejectDelivery = 0;
let rejectRefresh = false;
let refreshAttempts = 0;
const scopes = 'https://www.googleapis.com/auth/gmail.send';
const messages = [];

before(async t => {
  Object.assign(process.env, {
    JWT_SECRET: 'isolated-otp-test-key',
    OTP_EMAIL_PROVIDER: 'gmail',
    GMAIL_FROM_EMAIL: 'sender@example.invalid',
    GMAIL_OAUTH_CLIENT_ID: 'fixture-gmail-client',
    GMAIL_OAUTH_CLIENT_SECRET: 'fixture-gmail-secret',
    GMAIL_OAUTH_REFRESH_TOKEN: 'fixture-gmail-refresh',
    GMAIL_OAUTH_SCOPE: scopes,
    BREVO_SENDER_EMAIL: 'backup@example.invalid',
    BREVO_API_KEY: 'fixture-mail-key',
    SOCIAL_AUTH_API_ORIGIN: 'http://localhost:5000',
    SOCIAL_AUTH_FRONTEND_ORIGIN: 'http://localhost:5173',
    GOOGLE_CLIENT_ID: 'test-oauth-client',
    GOOGLE_CLIENT_SECRET: 'isolated-oauth-test-key',
  });
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri('davenor_email_otp_test'));
  await Promise.all([OtpVerification.init(), OtpSendLimit.init(), SocialLoginGrant.init(), User.init()]);
  const realFetch = globalThis.fetch;
  assert.equal(mongoose.connection.name, 'davenor_email_otp_test');
  t.mock.method(globalThis, 'fetch', (url, options) => {
    if (url === 'https://oauth2.googleapis.com/token') {
      refreshAttempts += 1;
      assert.equal(options.method, 'POST');
      assert.equal(options.body.get('grant_type'), 'refresh_token');
      assert.equal(options.body.get('refresh_token'), process.env.GMAIL_OAUTH_REFRESH_TOKEN);
      return rejectRefresh ? Response.json({ error: 'invalid_grant' }, { status: 400 })
        : Response.json({ access_token: 'fixture-gmail-access', expires_in: 3600, scope: scopes });
    }
    if (url === 'https://api.brevo.com/v3/smtp/email' || url === 'https://api.mailjet.com/v3.1/send') {
      assert.fail('An OTP request must not automatically use a backup provider');
    }
    if (url !== 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send') return realFetch(url, options);
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.Authorization, 'Bearer fixture-gmail-access');
    const mime = Buffer.from(JSON.parse(options.body).raw, 'base64url').toString('utf8');
    const [headers, body] = mime.split('\r\n\r\n');
    assert.match(headers, /From: .*<sender@example\.invalid>/);
    assert.match(headers, /Content-Type: text\/html; charset=UTF-8/);
    const payload = {
      email: headers.match(/^To: (.+)$/m)?.[1],
      subject: Buffer.from(headers.match(/Subject: =\?UTF-8\?B\?([^?]+)/)?.[1], 'base64').toString('utf8'),
      htmlContent: Buffer.from(body, 'base64').toString('utf8'),
    };
    if (rejectDelivery) return new Response(null, { status: rejectDelivery });
    messages.push(payload);
    return Response.json({ id: 'fixture-' + messages.length });
  });
  http = express().set('trust proxy', 'loopback').use(express.json()).use('/auth', authRoutes).listen(0, '127.0.0.1');
  await once(http, 'listening');
  base = 'http://127.0.0.1:' + http.address().port + '/auth';
});

after(async () => {
  if (http) await new Promise(resolve => http.close(resolve));
  await mongoose.disconnect();
  await mongo?.stop();
});

async function post(path, body) {
  const response = await fetch(base + path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Forwarded-For': body.email === registerEmail ? '192.0.2.1' : '192.0.2.2',
    },
    body: JSON.stringify(body),
  });
  return { status: response.status, retryAfter: response.headers.get('Retry-After'), body: await response.json() };
}

const send = (email, type) => post('/send-email-otp', { email, type });
const verify = (email, otp, type) => post('/verify-email-otp', { email, otp, type });
function deliveredCode() {
  const otp = messages.at(-1)?.htmlContent.match(/(?<=\n)\s*(\d{6})\s*(?=\n)/)?.[1];
  assert.ok(otp, 'Gmail message contains a six-digit OTP');
  return otp;
}

const registerEmail = 'register@example.invalid';
const password = 'Isolated-password-1!';

test('registration delivers one email, checks the code and consumes the OTP once', async () => {
  const beforeCount = messages.length;
  const sends = await Promise.all([send(registerEmail), send(registerEmail)]);
  assert.deepEqual(sends.map(result => result.status).sort(), [200, 429]);
  assert.ok(Number(sends.find(result => result.status === 429).retryAfter) > 0);
  assert.equal(messages.length, beforeCount + 1);
  const otp = deliveredCode();
  assert.equal(sends.some(result => JSON.stringify(result.body).includes(otp)), false);
  const record = await OtpVerification.findOne({ email: registerEmail }).select('+code +gmailMessageId');
  assert.equal(record.code === otp, false);
  assert.ok(record.gmailMessageId);
  assert.equal(messages.at(-1).email, registerEmail);
  assert.match(messages.at(-1).subject, /Xác thực kích hoạt tài khoản/);
  assert.equal(sends.some(result => JSON.stringify(result.body).includes(record.gmailMessageId)), false);
  assert.equal(await OtpVerification.countDocuments({ email: registerEmail }), 1);
  assert.equal((await verify(registerEmail, '000000')).status, 400);
  assert.equal((await verify(registerEmail, otp, 'reset_password')).status, 400);
  assert.equal((await verify(registerEmail, otp)).status, 200);
  assert.equal((await verify(registerEmail, otp)).status, 400);
  const input = { email: registerEmail, name: 'Isolated Customer', phone: '0901234567', password, otp };
  const registrations = await Promise.all([post('/register', input), post('/register', input)]);
  assert.equal(registrations.filter(result => result.status === 201).length, 1);
  assert.equal(await User.countDocuments({ email: registerEmail }), 1);
  assert.equal(await OtpVerification.exists({ email: registerEmail, status: 'USED' }) !== null, true);
});

test('recovery expires and replaces old codes, caps sending and changes the password once', async () => {
  await OtpSendLimit.deleteMany({});
  assert.equal((await send(registerEmail, 'reset_password')).status, 200);
  const expired = deliveredCode();
  await OtpVerification.updateOne({ email: registerEmail, type: 'reset_password' }, { $set: { expiresAt: new Date(0) } });
  assert.equal((await verify(registerEmail, expired, 'reset_password')).status, 400);
  const allowResend = async () => {
    const state = await OtpSendLimit.findOne();
    state.sentAt = state.sentAt.map(date => new Date(+date - 61_000));
    await state.save();
  };
  await allowResend();
  assert.equal((await send(registerEmail, 'reset_password')).status, 200);
  const replaced = deliveredCode();
  await allowResend();
  assert.equal((await send(registerEmail, 'reset_password')).status, 200);
  const current = deliveredCode();
  assert.equal(current === replaced, false);
  await allowResend();
  assert.equal((await send(registerEmail, 'reset_password')).status, 429);
  assert.equal((await verify(registerEmail, replaced, 'reset_password')).status, 400);
  assert.equal((await verify(registerEmail, current, 'reset_password')).status, 200);
  const change = { email: registerEmail, otp: current, newPassword: 'Isolated-password-2!' };
  assert.equal((await post('/reset-password', change)).status, 200);
  assert.equal((await post('/reset-password', change)).status, 400);
  assert.equal((await post('/login', { identifier: registerEmail, password })).status, 401);
  assert.equal((await post('/login', { identifier: registerEmail, password: change.newPassword })).status, 200);
  assert.match(messages.at(-1).subject, /Khôi phục mật khẩu/);
  assert.equal(refreshAttempts, 1);
});

test('social enrollment uses the emailed OTP and preserves the customer role', async () => {
  const email = 'social@example.invalid';
  const code = randomBytes(32).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  const digest = value => createHash('sha256').update(value).digest('base64url');
  await SocialLoginGrant.create({
    provider: 'google', subject: 'isolated-provider-subject', name: 'Social Fixture', email,
    digest: digest(code), browserChallenge: digest(verifier), expiresAt: new Date(Date.now() + 60_000),
  });
  const complete = (action, extra) => post('/social/complete', { code, verifier, action, ...extra });
  assert.equal((await complete('send-otp')).status, 200);
  assert.equal(messages.at(-1).email, email);
  const otp = deliveredCode();
  const phone = '0901234568';
  assert.equal((await complete('enroll', { phone, otp: '000000' })).status, 400);
  const enrolled = await complete('enroll', { phone, otp });
  assert.equal(enrolled.status, 200);
  assert.equal(enrolled.body.user.role, 'CUSTOMER');
  assert.equal((await complete('enroll', { phone, otp })).status, 400);
});

test('Gmail refusal and DB errors fail closed without a second delivery attempt', async t => {
  const email = 'rejected@example.invalid';
  rejectDelivery = 403;
  try {
    const result = await send(email);
    assert.equal(result.status, 502);
    assert.equal(result.body.emailSent, false);
    assert.equal(await OtpVerification.exists({ email, emailSent: false, status: 'EXPIRED' }) !== null, true);
  } finally {
    rejectDelivery = 0;
  }
  const sentBefore = messages.length;
  const dbWrite = t.mock.method(OtpVerification, 'updateOne', async () => { throw new Error('Isolated DB outage'); });
  assert.equal((await send('db-error@example.invalid')).status, 503);
  assert.equal(dbWrite.mock.callCount(), 1);
  assert.equal(messages.length, sentBefore);
  dbWrite.mock.restore();
  const updateOne = OtpVerification.updateOne;
  t.mock.method(OtpVerification, 'updateOne', (filter, update, options) => {
    if (update.$set.emailSent === true) throw new Error('Isolated delivery-state outage');
    return updateOne.call(OtpVerification, filter, update, options);
  });
  const unrecorded = 'unrecorded@example.invalid';
  const result = await send(unrecorded);
  assert.equal(result.status, 503);
  assert.equal(result.body.emailSent, false);
  assert.equal(messages.length, sentBefore + 1);
  assert.equal((await verify(unrecorded, deliveredCode())).status, 400);
});

test('a valid OTP is blocked once the per-code guess limit is reached', async () => {
  const email = 'attempt-limit@example.invalid';
  assert.equal((await send(email)).status, 200);
  const otp = deliveredCode();
  for (let index = 0; index < 5; index++) {
    assert.equal((await verify(email, '000000')).status, 400);
  }
  assert.equal((await verify(email, otp)).status, 400);
});

test('expired access token refreshes before sending and a revoked refresh token fails closed', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(Date.now() + 3_700_000) });
  const originalAttempts = refreshAttempts;
  assert.equal((await send('after-token-expiry@example.invalid')).status, 200);
  assert.equal(refreshAttempts, originalAttempts + 1);
  assert.equal(messages.at(-1).email, 'after-token-expiry@example.invalid');

  rejectDelivery = 401;
  const sentBefore = messages.length;
  try {
    const denied = await send('access-denied@example.invalid');
    assert.equal(denied.status, 502);
    assert.equal(refreshAttempts, originalAttempts + 1);
    assert.equal(messages.length, sentBefore);
  } finally {
    rejectDelivery = 0;
  }
  rejectRefresh = true;
  try {
    const email = 'refresh-revoked@example.invalid';
    const denied = await send(email);
    assert.equal(denied.status, 502);
    assert.equal(denied.body.emailSent, false);
    assert.equal(refreshAttempts, originalAttempts + 2);
    assert.equal(messages.length, sentBefore);
    assert.ok(await OtpVerification.exists({ email, emailSent: false, status: 'EXPIRED' }));
  } finally {
    rejectRefresh = false;
  }
});

test('backup providers are usable only by explicit selection', async t => {
  assert.equal(getOtpEmailConfig({ BREVO_API_KEY: 'fixture', BREVO_SENDER_EMAIL: 'sender@example.invalid' }), null);
  const outbound = t.mock.method(globalThis, 'fetch', (url, options) => {
    const payload = JSON.parse(options.body);
    if (url === 'https://api.brevo.com/v3/smtp/email') {
      assert.equal(payload.to[0].email, 'customer@example.invalid');
      return Response.json({ messageId: 'brevo-fixture' }, { status: 201 });
    }
    assert.equal(url, 'https://api.mailjet.com/v3.1/send');
    assert.equal(payload.Messages[0].To[0].Email, 'customer@example.invalid');
    return Response.json({ Messages: [{ Status: 'success', To: [{ MessageUUID: 'mailjet-fixture' }] }] });
  });
  const env = { BREVO_API_KEY: 'fixture', BREVO_SENDER_EMAIL: 'sender@example.invalid', MAILJET_API_KEY: 'fixture',
    MAILJET_SECRET_KEY: 'fixture', MAILJET_FROM_EMAIL: 'sender@example.invalid' };
  for (const provider of ['brevo', 'mailjet']) {
    const config = getOtpEmailConfig({ ...env, OTP_EMAIL_PROVIDER: provider });
    assert.deepEqual(await sendOtpEmail({ email: 'customer@example.invalid', type: 'register', code: '987654', config }),
      { [provider + 'MessageId']: provider + '-fixture' });
  }
  assert.equal(outbound.mock.callCount(), 2);
});
