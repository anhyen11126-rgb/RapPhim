import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { after, before, test } from 'node:test';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import OtpSendLimit from '../src/models/OtpSendLimit.js';
import OtpVerification from '../src/models/OtpVerification.js';
import AdminUser from '../src/models/AdminUser.js';
import SocialLoginGrant from '../src/models/SocialLoginGrant.js';
import User from '../src/models/User.js';
import authRoutes from '../src/routes/authRoutes.js';
import bcrypt from 'bcryptjs';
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

test('signed-in password change verifies Gmail OTP and revokes all customer sessions', async () => {
  const email = 'profile-password-otp@example.invalid';
  const currentPassword = 'Fixture-password-original';
  const newPassword = 'Fixture-password-updated';
  const details = { currentPassword, newPassword, confirmPassword: newPassword };
  const account = await User.create({ name: 'Password OTP fixture', email, phone: '0900004451',
    password: await bcrypt.hash(currentPassword, 10) });
  const request = (path, method, body, token) => fetch(base + path, {
    method, headers: { 'X-Forwarded-For': '192.0.2.55',
      ...(body && { 'Content-Type': 'application/json' }), ...(token && { Authorization: 'Bearer ' + token }) },
    body: body && JSON.stringify(body),
  });
  const login = password => request('/login', 'POST', { identifier: email, password });
  const first = (await (await login(currentPassword)).json()).token;
  const other = (await (await login(currentPassword)).json()).token;
  const send = body => request('/profile/password/otp', 'POST', body, first);
  const confirm = (body, token = first) => request('/profile/password', 'PUT', body, token);
  const originalStillValid = async () => {
    const user = await User.findById(account._id).lean();
    assert.equal(user.password, account.password);
  };

  const before = messages.length;
  assert.equal((await send({ ...details, confirmPassword: 'mismatch' })).status, 400);
  assert.equal((await send({ ...details, currentPassword: 'wrong-password' })).status, 400);
  assert.equal((await send({ currentPassword, newPassword: currentPassword, confirmPassword: currentPassword })).status, 400);
  assert.equal((await send({ currentPassword, newPassword: 'ắ'.repeat(25), confirmPassword: 'ắ'.repeat(25) })).status, 400);
  assert.equal(messages.length, before);
  assert.equal((await confirm(details)).status, 400);
  const sent = await send(details);
  assert.equal(sent.status, 200);
  const { challenge } = await sent.json();
  assert.equal(messages.at(-1).email, email);
  assert.match(messages.at(-1).subject, /OTP đổi mật khẩu/);
  const otp = deliveredCode();
  assert.equal((await send(details)).status, 429);
  await originalStillValid();
  assert.equal((await confirm({ ...details, challenge, otp }, other)).status, 400);
  assert.equal((await confirm({ ...details, newPassword: 'Different-password', confirmPassword: 'Different-password', challenge, otp })).status, 400);
  for (let attempt = 0; attempt < 5; attempt++) {
    assert.equal((await confirm({ ...details, challenge, otp: '000000' })).status, 400);
  }
  assert.equal((await confirm({ ...details, challenge, otp })).status, 400);
  await originalStillValid();

  const limits = [email, 'change-password:' + account._id].map(value =>
    createHash('sha256').update(JSON.stringify([value, 'send-limit'])).digest('hex'));
  await OtpSendLimit.deleteMany({ _id: { $in: limits } });
  const resent = await send(details);
  assert.equal(resent.status, 200);
  const second = { ...details, challenge: (await resent.json()).challenge, otp: deliveredCode() };
  const newer = await OtpVerification.findOne({ email, type: 'change_password', attempts: 0 });
  await OtpVerification.updateOne({ _id: newer._id }, { expiresAt: new Date(Date.now() - 1000) });
  assert.equal((await confirm(second)).status, 400);
  await originalStillValid();
  await OtpSendLimit.deleteMany({ _id: { $in: limits } });

  const finalSend = await send(details);
  assert.equal(finalSend.status, 200);
  const final = { ...details, challenge: (await finalSend.json()).challenge, otp: deliveredCode() };
  assert.equal((await confirm(final)).status, 204);
  assert.equal((await confirm(final)).status, 401);
  assert.equal((await request('/profile', 'GET', undefined, first)).status, 401);
  assert.equal((await request('/profile', 'GET', undefined, other)).status, 401);
  assert.equal((await login(currentPassword)).status, 401);
  assert.equal((await login(newPassword)).status, 200);
});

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

test('social enrollment fills a missing email, binds OTP to the grant and sets a verified login password', async () => {
  const email = 'social@example.invalid';
  const code = randomBytes(32).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  const digest = value => createHash('sha256').update(value).digest('base64url');
  await SocialLoginGrant.create({
    provider: 'google', subject: 'isolated-provider-subject', name: 'Social Fixture',
    digest: digest(code), browserChallenge: digest(verifier), expiresAt: new Date(Date.now() + 60_000),
  });
  const complete = (action, extra) => post('/social/complete', { code, verifier, action, ...extra });
  assert.deepEqual((await complete('inspect')).body, { step: 'enroll', email: '' });
  assert.equal((await complete('send-otp', { email: registerEmail })).status, 409);
  assert.equal((await complete('send-otp', { email })).status, 200);
  assert.equal(messages.at(-1).email, email);
  const otp = deliveredCode();
  const phone = '0901234568';
  const password = 'SocialProfileFixture';
  assert.equal((await complete('enroll', { email, phone, otp })).status, 400);
  assert.equal((await complete('enroll', { email, phone, password, otp: '000000' })).status, 400);
  const enrolled = await complete('enroll', { email, phone, password, otp });
  assert.equal(enrolled.status, 200);
  assert.equal(enrolled.body.user.role, 'CUSTOMER');
  assert.equal((await post('/login', { identifier: email, password })).body.user.id, enrolled.body.user.id);
  assert.equal((await complete('enroll', { email, phone, password, otp })).status, 400);
});

test('a provider grant for an existing email links only with the current password and preserves the profile', async () => {
  const email = 'safe-link@example.invalid';
  const password = 'SocialLinkFixture';
  const avatar = 'https://example.invalid/existing.png';
  const user = await User.create({ name: 'Existing profile', email, avatar, phone: '0901234569', password: await bcrypt.hash(password, 10) });
  const code = randomBytes(32).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  const hash = value => createHash('sha256').update(value).digest('base64url');
  await SocialLoginGrant.create({
    provider: 'google', subject: 'isolated-link-subject', email, digest: hash(code),
    browserChallenge: hash(verifier), expiresAt: new Date(Date.now() + 60000),
  });
  const complete = (action, input) => post('/social/complete', { code, verifier, action, ...input });
  assert.deepEqual((await complete('inspect')).body, { step: 'link', email });
  assert.equal((await complete('link', { identifier: email, password: 'incorrect' })).status, 400);
  assert.equal(await User.exists({ googleSubject: 'isolated-link-subject' }), null);
  const result = await complete('link', { identifier: email, password });
  assert.equal(result.status, 200);
  assert.equal(result.body.user.id, user.id);
  assert.equal(result.body.user.avatar, avatar);
  assert.equal((await complete('link', { identifier: email, password })).status, 400);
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

test('contact change proves the new email, binds OTP to the initiating session and revokes other sessions', async () => {
  const oldEmail = 'contact-old@example.invalid';
  const email = 'contact-new@example.invalid';
  const password = 'contact-fixture-password';
  const customer = await User.create({
    name: 'Contact fixture', email: oldEmail, phone: '0900004439',
    password: await bcrypt.hash(password, 10), googleSubject: 'contact-old-provider-fixture', avatar: 'https://example.invalid/avatar.png',
  });
  const admin = await AdminUser.create({ name: 'Contact admin', email: 'contact-admin@movietix.vn',
    password: await bcrypt.hash(password, 10) });
  const request = (path, method = 'GET', body, bearer) => fetch(base + path, { method, headers: {
    ...(body && { 'Content-Type': 'application/json' }), ...(bearer && { Authorization: 'Bearer ' + bearer }),
  }, body: body && JSON.stringify(body) });
  const login = identifier => request('/login', 'POST', { identifier, password });
  const first = (await (await login(oldEmail)).json()).token;
  const second = (await (await login(oldEmail)).json()).token;
  const adminToken = (await (await login(admin.email)).json()).token;
  const send = '/profile/contact/email/otp';
  const confirm = '/profile/contact/email';
  assert.equal((await request(send, 'POST', { email })).status, 401);
  assert.equal((await request(send, 'POST', { email }, adminToken)).status, 403);
  assert.equal((await request(send, 'POST', { email: 'contact-admin@davenor.vn' }, first)).status, 409);
  assert.equal((await request(send, 'POST', { email }, first)).status, 200);
  assert.equal(messages.at(-1).email, email);
  assert.match(messages.at(-1).subject, /email mới/);
  const otp = messages.at(-1).htmlContent.match(/(?<=\n)\s*(\d{6})\s*(?=\n)/)[1];
  assert.equal((await request(send, 'POST', { email: 'different-contact@example.invalid' }, first)).status, 429);
  assert.equal((await request(confirm, 'PUT', { email, otp }, second)).status, 400);
  assert.equal((await request(confirm, 'PUT', { email, otp: '000000' }, first)).status, 400);
  assert.equal((await request(confirm, 'PUT', { email, otp }, first)).status, 200);
  assert.equal((await request(confirm, 'PUT', { email, otp }, first)).status, 400);
  assert.equal((await request('/profile', 'GET', undefined, second)).status, 401);
  assert.equal((await request('/me', 'GET', undefined, second)).status, 401);
  assert.equal((await request('/avatar', 'PUT', { avatar: '' }, second)).status, 401);
  assert.equal((await login(oldEmail)).status, 401);
  assert.equal((await login(email)).status, 200);
  assert.equal((await login(customer.phone)).status, 200);
  const saved = await (await request('/profile', 'GET', undefined, first)).json();
  assert.equal(saved.id, customer.id);
  assert.equal(saved.avatar, customer.avatar);
  assert.equal(saved.email, email);
  assert.equal(await User.exists({ googleSubject: 'contact-old-provider-fixture' }), null);
  const audit = await mongoose.connection.collection('account_contact_audits').findOne({ userId: customer._id });
  assert.equal(audit.action, 'EMAIL_CHANGED');
  assert.equal(audit.sessionVersion, 1);
  assert.ok(!JSON.stringify(audit).includes(email) && !JSON.stringify(audit).includes(oldEmail));
  const phone = '0900004440';
  const phoneEndpoint = '/profile/contact/phone';
  const customerBeforePhone = (await (await login(email)).json()).token;
  assert.equal((await request(phoneEndpoint + '/otp', 'POST', { phone: '+84901234568' }, first)).status, 409);
  assert.equal((await request(phoneEndpoint + '/otp', 'POST', { phone }, first)).status, 429);
  // Simulate an elapsed recipient cooldown on the isolated fixture.
  const limitId = createHash('sha256').update(JSON.stringify([email, 'send-limit'])).digest('hex');
  await OtpSendLimit.updateOne({ _id: limitId }, { $set: { sentAt: [new Date(Date.now() - 61000)] } });
  // Destination throttling also reserved the preceding per-account attempt.
  const phoneLimitId = createHash('sha256').update(JSON.stringify(['change-phone:' + customer.id, 'send-limit'])).digest('hex');
  await OtpSendLimit.updateOne({ _id: phoneLimitId }, { $set: { sentAt: [new Date(Date.now() - 61000)] } });
  assert.equal((await request(phoneEndpoint + '/otp', 'POST', { phone, email: oldEmail }, first)).status, 200);
  assert.equal(messages.at(-1).email, email);
  assert.match(messages.at(-1).subject, /đổi số điện thoại/);
  const phoneOtp = deliveredCode();
  assert.equal((await request(phoneEndpoint, 'PUT', { phone: '0900004441', otp: phoneOtp }, first)).status, 400);
  assert.equal((await request(phoneEndpoint, 'PUT', { phone, otp: phoneOtp }, customerBeforePhone)).status, 400);
  const changedPhone = await request(phoneEndpoint, 'PUT', { phone: '+84900004440', otp: phoneOtp }, first);
  assert.equal(changedPhone.status, 200);
  assert.deepEqual(await changedPhone.json(), { phone });
  assert.equal((await request('/profile', 'GET', undefined, customerBeforePhone)).status, 401);
  assert.equal((await login(customer.phone)).status, 401);
  assert.equal((await login('+84900004440')).status, 200);
  assert.equal(await mongoose.connection.collection('account_contact_audits').countDocuments({ userId: customer._id, action: 'PHONE_CHANGED' }), 1);
  assert.equal((await request('/logout', 'POST', undefined, first)).status, 204);
  assert.equal((await request('/profile', 'GET', undefined, first)).status, 401);
});
