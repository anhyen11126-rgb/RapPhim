import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { after, before, test } from 'node:test';
import bcrypt from 'bcryptjs';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import User from '../src/models/User.js';
import authRoutes from '../src/routes/authRoutes.js';

const originalPassword = 'ProfileFixture-1';
let mongo, server, base, customer, other, admin, passwordCustomer;

before(async () => {
  const fixtureSigningKey = randomBytes(32).toString('hex');
  process.env.JWT_SECRET = fixtureSigningKey;
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri('davenor_customer_profile_test'));
  assert.equal(mongoose.connection.name, 'davenor_customer_profile_test');
  const password = await bcrypt.hash(originalPassword, 10);
  [customer, other, admin, passwordCustomer] = await User.create(['CUSTOMER', 'VIP', 'ADMIN', 'CUSTOMER']
    .map((role, i) => ({ name: `Tài khoản fixture ${i}`, email: `profile-${i}@example.test`,
      phone: `090000300${i}`, role, password, points: 15 })));
  server = express().use(express.json()).use('/api/auth', authRoutes).listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}/api/auth`;
});

after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  await mongoose.disconnect();
  await mongo?.stop();
});

const tokenFor = user => jwt.sign({ id: String(user._id), role: user.role }, process.env.JWT_SECRET, { expiresIn: '5m' });
const request = (path, { token, method = 'GET', body } = {}) => fetch(base + path, {
  method, headers: {
    ...(token && { Authorization: `Bearer ${token}` }),
    ...(body && { 'Content-Type': 'application/json' }),
  },
  body: body && JSON.stringify(body),
});

test('profile endpoints authorize the current customer without exposing account fields', async () => {
  assert.equal((await request('/profile')).status, 401);
  assert.equal((await request('/profile', { token: 'invalid' })).status, 401);
  const adminToken = tokenFor(admin);
  assert.equal((await request('/profile', { token: adminToken })).status, 403);
  assert.equal((await request('/profile', { token: adminToken, method: 'PATCH', body: { name: 'Denied' } })).status, 403);
  assert.equal((await request('/profile/password', { token: adminToken, method: 'PUT',
    body: { currentPassword: originalPassword, newPassword: 'ProfileFixture-2' } })).status, 403);
  const token = tokenFor(customer);
  assert.equal((await request('/profile/' + other._id, { token })).status, 404);
  const response = await request('/profile?userId=' + other._id, { token });
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), {
    id: String(customer._id), name: customer.name, email: customer.email, phone: customer.phone,
    avatar: '', dateOfBirth: '', gender: '', address: '',
  });
  assert.equal((await request('/profile', { token: tokenFor(other) })).status, 200);
});

test('validated profile updates persist and cannot change identity, contact or privileges', async () => {
  const token = tokenFor(customer);
  for (const field of [
    { userId: String(other._id) }, { _id: String(other._id) }, { email: 'different@example.test' },
    { phone: '0900003999' }, { role: 'ADMIN' }, { points: 5000 }, { tier: 'DIAMOND' },
    { dateOfBirth: '2020-02-31' }, { dateOfBirth: '2999-01-01' }, { gender: 'INVALID' },
    { name: '   ' }, { address: 'a'.repeat(301) },
  ]) {
    assert.equal((await request('/profile', { token, method: 'PATCH', body: { name: 'Invalid update', ...field } })).status, 400);
  }

  const patch = { name: '  Nguyễn Minh Anh  ', dateOfBirth: '2000-02-29', gender: 'OTHER', address: ' Đà Nẵng ' };
  const response = await request('/profile', { token, method: 'PATCH', body: patch });
  assert.equal(response.status, 200);
  const saved = await response.json();
  assert.deepEqual(saved, {
    id: String(customer._id), name: 'Nguyễn Minh Anh', email: customer.email, phone: customer.phone,
    avatar: '', dateOfBirth: '2000-02-29', gender: 'OTHER', address: 'Đà Nẵng',
  });
  assert.deepEqual(await (await request('/profile', { token })).json(), saved);
  const stored = await User.findById(customer._id).lean();
  assert.equal(stored.role, 'CUSTOMER');
  assert.equal(stored.points, 15);
  assert.equal(stored.customerProfile, undefined);
  const untouched = await (await request('/profile', { token: tokenFor(other) })).json();
  assert.equal(untouched.name, other.name);
  assert.equal(untouched.address, '');
});

test('direct profile password requests without OTP cannot update the password', async () => {
  const token = tokenFor(passwordCustomer);
  const newPassword = 'ProfileFixture-2';
  const change = (currentPassword, replacement) => request('/profile/password', {
    token, method: 'PUT', body: { currentPassword, newPassword: replacement },
  });
  assert.equal((await change('wrong-password', newPassword)).status, 400);
  assert.equal((await change(originalPassword, originalPassword)).status, 400);
  assert.equal((await change(originalPassword, 'ắ'.repeat(25))).status, 400);
  assert.equal((await change(originalPassword, newPassword)).status, 400);
  assert.equal((await request('/profile', { token })).status, 200);
  const login = password => request('/login', { method: 'POST', body: { identifier: passwordCustomer.email, password } });
  assert.equal((await login(originalPassword)).status, 200);
  assert.equal((await login(newPassword)).status, 401);
});
