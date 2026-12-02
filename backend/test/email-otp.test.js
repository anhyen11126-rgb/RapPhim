import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import net from 'node:net';
import { after, before, test } from 'node:test';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import nodemailer from 'nodemailer';
import OtpSendLimit from '../src/models/OtpSendLimit.js';
import OtpVerification from '../src/models/OtpVerification.js';
import SocialLoginGrant from '../src/models/SocialLoginGrant.js';
import User from '../src/models/User.js';
import authRoutes from '../src/routes/authRoutes.js';

let mongo, http, smtp, base;
let rejectDelivery = false;
const messages = [];

function smtpConnection(socket) {
  let buffer = '';
  let data = null;
  socket.setEncoding('utf8');
  socket.write('220 loopback test SMTP\r\n');
  socket.on('data', chunk => {
    buffer += chunk;
    const lines = buffer.split('\r\n');
    buffer = lines.pop();
    for (const line of lines) {
      if (data !== null) {
        if (line === '.') {
          messages.push(data);
          data = null;
          socket.write('250 message accepted\r\n');
        } else {
          data += line + '\n';
        }
      } else if (line.startsWith('EHLO ')) {
        socket.write('250 loopback\r\n');
      } else if (line.startsWith('RCPT TO:') && rejectDelivery) {
        socket.write('550 recipient rejected\r\n');
      } else if (line === 'DATA') {
        data = '';
        socket.write('354 send message\r\n');
      } else if (line === 'QUIT') {
        socket.end('221 goodbye\r\n');
      } else {
        socket.write('250 OK\r\n');
      }
    }
  });
}

before(async t => {
  Object.assign(process.env, {
    JWT_SECRET: 'isolated-otp-test-key',
    EMAIL_USER: 'sender@example.invalid',
    EMAIL_PASS: 'fixture-mail-key',
    SOCIAL_AUTH_API_ORIGIN: 'http://localhost:5000',
    SOCIAL_AUTH_FRONTEND_ORIGIN: 'http://localhost:5173',
    GOOGLE_CLIENT_ID: 'test-oauth-client',
    GOOGLE_CLIENT_SECRET: 'isolated-oauth-test-key',
  });
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri('davenor_email_otp_test'));
  await Promise.all([OtpVerification.init(), OtpSendLimit.init(), SocialLoginGrant.init(), User.init()]);
  smtp = net.createServer(smtpConnection).listen(0, '127.0.0.1');
  await once(smtp, 'listening');
  const createTransport = nodemailer.createTransport;
  t.mock.method(nodemailer, 'createTransport', options => {
    assert.equal(options.secure, true);
    return createTransport({ host: '127.0.0.1', port: smtp.address().port, ignoreTLS: true });
  });
  http = express().set('trust proxy', 'loopback').use(express.json()).use('/auth', authRoutes).listen(0, '127.0.0.1');
  await once(http, 'listening');
  base = 'http://127.0.0.1:' + http.address().port + '/auth';
});

after(async () => {
  for (const server of [http, smtp]) {
    if (server) await new Promise(resolve => server.close(resolve));
  }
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
  const otp = messages.at(-1)?.match(/(?<=\n)\s*(\d{6})\s*(?=\n)/)?.[1];
  assert.ok(otp, 'SMTP message contains a six-digit OTP');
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
  const record = await OtpVerification.findOne({ email: registerEmail }).select('+code');
  assert.equal(record.code === otp, false);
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
  const otp = deliveredCode();
  const phone = '0901234568';
  assert.equal((await complete('enroll', { phone, otp: '000000' })).status, 400);
  const enrolled = await complete('enroll', { phone, otp });
  assert.equal(enrolled.status, 200);
  assert.equal(enrolled.body.user.role, 'CUSTOMER');
  assert.equal((await complete('enroll', { phone, otp })).status, 400);
});

test('SMTP refusal and DB errors fail closed without a second delivery attempt', async t => {
  const email = 'rejected@example.invalid';
  rejectDelivery = true;
  try {
    const result = await send(email);
    assert.equal(result.status, 502);
    assert.equal(result.body.emailSent, false);
    assert.equal(await OtpVerification.exists({ email, emailSent: false, status: 'EXPIRED' }) !== null, true);
  } finally {
    rejectDelivery = false;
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
