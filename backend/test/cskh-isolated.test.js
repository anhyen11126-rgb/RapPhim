import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';

import cskhChatRoutes from '../src/routes/cskhChatRoutes.js';
import supportRoutes from '../src/routes/supportRoutes.js';
import AdminUser from '../src/models/AdminUser.js';
import CskhSecurityLog from '../src/models/CskhSecurityLog.js';
import SupportConversation from '../src/models/SupportConversation.js';
import SupportTicket from '../src/models/SupportTicket.js';
import User from '../src/models/User.js';

let mongo;
let server;
let baseUrl;
let userA;
let userB;
let vipUser;
let staffAdmin;

const modulePath = process.env.DAVENOR_TEST_MONGO_MODULE || 'mongodb-memory-server';

function signToken(account, extra = {}, expiresIn = '1h') {
  return jwt.sign(
    {
      id: String(account._id),
      email: account.email,
      name: account.name,
      role: account.role,
      ...extra,
    },
    process.env.JWT_SECRET,
    { expiresIn }
  );
}

async function reqJson(path, { token = '', method = 'GET', body = null, headers = {} } = {}) {
  const reqHeaders = { 'content-type': 'application/json', ...headers };
  if (token) reqHeaders.authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: reqHeaders,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

before(async () => {
  process.env.JWT_SECRET = 'isolated-cskh-test-secret';

  const { MongoMemoryReplSet } = createRequire(import.meta.url)(modulePath);
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  const uri = mongo.getUri('davenor_cskh_isolated_test');
  const parsedUri = new URL(uri);
  assert.ok(
    parsedUri.hostname === '127.0.0.1' || parsedUri.hostname === 'localhost',
    `Unexpected test Mongo host: ${parsedUri.hostname}`
  );

  await mongoose.connect(uri);
  assert.equal(mongoose.connection.name, 'davenor_cskh_isolated_test');
  assert.notEqual(mongoose.connection.name, 'movietix_db');
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));

  const passwordHash = await bcrypt.hash('cskh-test-pass', 4);
  [userA, userB, vipUser] = await User.create([
    { name: 'Khách A', email: 'cskh.a@test.local', phone: '0901111111', role: 'CUSTOMER', password: passwordHash },
    { name: 'Khách B', email: 'cskh.b@test.local', phone: '0902222222', role: 'CUSTOMER', password: passwordHash },
    { name: 'Khách VIP', email: 'cskh.vip@test.local', phone: '0903333333', role: 'VIP', password: passwordHash },
  ]);
  staffAdmin = await AdminUser.create({
    name: 'Nhân viên CSKH Test',
    email: 'staff.cskh@test.local',
    role: 'ADMIN',
    password: passwordHash,
  });

  const app = express();
  app.use(express.json());
  app.use('/api/chat/cskh', cskhChatRoutes);
  app.use('/api/support', supportRoutes);

  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}/api`;
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
  if (mongoose.connection.readyState) await mongoose.disconnect();
  if (mongo) await mongo.stop();
});

test('Nhóm A: Cô lập dữ liệu khách hàng A & B và chặn tham số giả mạo', async () => {
  const tokenA = signToken(userA, { jti: 'sse-a' });
  const tokenB = signToken(userB, { jti: 'sse-b' });

  const sendA = await reqJson('/chat/cskh/messages', {
    token: tokenA,
    method: 'POST',
    body: { content: 'Tin nhắn riêng tư của Khách A: mã đơn bí mật A-999' },
  });
  assert.equal(sendA.status, 201);

  const sendB = await reqJson('/chat/cskh/messages', {
    token: tokenB,
    method: 'POST',
    body: { content: 'Tin nhắn riêng tư của Khách B: mã đơn bí mật B-888' },
  });
  assert.equal(sendB.status, 201);

  const histA = await reqJson('/chat/cskh/messages?limit=30', { token: tokenA });
  assert.equal(histA.status, 200);
  const textsA = (histA.data.messages || []).map((m) => m.content).join('\n');
  assert.ok(textsA.includes('A-999'));
  assert.ok(!textsA.includes('B-888'), 'Khách A không được thấy tin nhắn của Khách B');

  const histB = await reqJson('/chat/cskh/messages?limit=30', { token: tokenB });
  assert.equal(histB.status, 200);
  const textsB = (histB.data.messages || []).map((m) => m.content).join('\n');
  assert.ok(textsB.includes('B-888'));
  assert.ok(!textsB.includes('A-999'), 'Khách B không được thấy tin nhắn của Khách A');

  const convA = await SupportConversation.findOne({ userId: userA._id }).lean();
  assert.ok(convA);

  for (const probePath of [
    `/chat/cskh/messages?userId=${userA._id}`,
    `/chat/cskh/messages?user_id=${userA._id}`,
    `/chat/cskh/messages?thread_id=${convA._id}`,
    `/chat/cskh/messages?channel=${userA._id}`,
    `/chat/cskh/messages?guest_token=fake_guest_12345`,
  ]) {
    const res = await reqJson(probePath, { token: tokenB });
    assert.ok(res.status === 400 || res.status === 403, `Probe ${probePath} phải bị từ chối, nhận ${res.status}`);
    assert.ok(!JSON.stringify(res.data || {}).includes('A-999'));
  }
});

test('Nhóm B: Xác thực JWT, thu hồi phiên khi logout và ghi CskhSecurityLog', async () => {
  const noAuth = await reqJson('/chat/cskh/messages');
  assert.equal(noAuth.status, 401);

  const badJwt = await reqJson('/chat/cskh/messages', { token: 'invalid.jwt.token' });
  assert.equal(badJwt.status, 401);

  const expiredJwt = signToken(userA, {}, '-10s');
  const expiredRes = await reqJson('/chat/cskh/messages', { token: expiredJwt });
  assert.equal(expiredRes.status, 401);

  const freshToken = signToken(userA);
  const logoutRes = await reqJson('/chat/cskh/logout', { token: freshToken, method: 'POST' });
  assert.equal(logoutRes.status, 200);

  const afterLogout = await reqJson('/chat/cskh/messages', { token: freshToken });
  assert.equal(afterLogout.status, 401);

  // Đợi nhẹ để CskhSecurityLog.create(...) bất đồng bộ hoàn tất ghi vào MongoMemoryReplSet
  await new Promise((r) => setTimeout(r, 80));
  const logsCount = await CskhSecurityLog.countDocuments({});
  assert.ok(logsCount > 0, 'CskhSecurityLog phải ghi nhận các truy cập bị từ chối');
});

test('Nhóm C & F: Phân quyền nhân viên, claim/reply, trạng thái WAITING/ACTIVE/RESOLVED và SupportTicket', async () => {
  const tokenCustomer = signToken(userA, { jti: 'cust-c' });
  const tokenVip = signToken(vipUser);
  const tokenStaff = signToken(staffAdmin);

  // CUSTOMER & VIP không thể gọi API admin
  const custAdmin = await reqJson('/support/admin/conversations', { token: tokenCustomer });
  assert.ok(custAdmin.status === 401 || custAdmin.status === 403);

  const vipAdmin = await reqJson('/support/admin/conversations', { token: tokenVip });
  assert.ok(vipAdmin.status === 401 || vipAdmin.status === 403);

  const noStaffAuth = await reqJson('/support/admin/conversations');
  assert.equal(noStaffAuth.status, 401);

  const convA = await SupportConversation.findOne({ userId: userA._id }).lean();
  assert.ok(convA);

  // Nhân viên claim hội thoại -> trạng thái chuyển sang ACTIVE
  const claimRes = await reqJson(`/support/admin/conversations/${convA._id}/claim`, {
    token: tokenStaff,
    method: 'POST',
  });
  assert.equal(claimRes.status, 200);
  assert.equal(claimRes.data.conversation.status, 'ACTIVE');

  // Nhân viên reply -> lưu đúng hội thoại
  const replyRes = await reqJson(`/support/admin/conversations/${convA._id}/reply`, {
    token: tokenStaff,
    method: 'POST',
    body: { text: 'Chào Khách A, nhân viên CSKH đã tiếp nhận yêu cầu.' },
  });
  assert.equal(replyRes.status, 201);

  const histA = await reqJson('/chat/cskh/messages?limit=30', { token: tokenCustomer });
  assert.ok((histA.data.messages || []).some((m) => m.content.includes('nhân viên CSKH đã tiếp nhận')));

  // Đổi trạng thái RESOLVED -> khách nhắn lại tự mở lại WAITING
  const resolveRes = await reqJson(`/support/admin/conversations/${convA._id}/status`, {
    token: tokenStaff,
    method: 'PUT',
    body: { status: 'RESOLVED' },
  });
  assert.equal(resolveRes.status, 200);
  assert.equal(resolveRes.data.conversation.status, 'RESOLVED');
  assert.equal((await reqJson('/chat/cskh/messages', { token: tokenCustomer })).data.status, 'RESOLVED');

  const reopenRes = await reqJson('/chat/cskh/messages', {
    token: tokenCustomer,
    method: 'POST',
    body: { content: 'Mình cần hỏi thêm một vấn đề nữa.' },
  });
  assert.equal(reopenRes.status, 201);
  assert.equal(reopenRes.data.status, 'WAITING');
  const convAfter = await SupportConversation.findById(convA._id).lean();
  assert.equal(convAfter.status, 'WAITING');

  // Tạo và phản hồi SupportTicket
  const ticketRes = await reqJson('/support/tickets', {
    token: tokenCustomer,
    method: 'POST',
    body: {
      fullName: 'Khách A',
      contact: '0901111111',
      category: 'Hỗ trợ vé',
      content: 'Cần kiểm tra mã vé test.',
    },
  });
  assert.equal(ticketRes.status, 201);
  const ticketId = ticketRes.data.ticket?._id || ticketRes.data.ticket?.id;
  assert.ok(ticketId);
  const lookup = '/support/tickets/lookup?ticketCode=' + ticketRes.data.ticket.ticketCode;
  assert.equal((await reqJson(lookup, { token: signToken(userB) })).status, 404);
  assert.equal((await reqJson(lookup)).status, 404);
  assert.equal((await reqJson(lookup, { token: tokenCustomer })).data.ticket.status, 'PENDING');
  await reqJson(`/support/admin/tickets/${ticketId}/reply`, {
    token: tokenStaff, method: 'PUT', body: { status: 'PROCESSING' },
  });
  assert.equal((await reqJson(lookup, { token: tokenCustomer })).data.ticket.status, 'PROCESSING');

  const staffReplyTicket = await reqJson(`/support/admin/tickets/${ticketId}/reply`, {
    token: tokenStaff,
    method: 'PUT',
    body: { staffReply: 'Đã xử lý phiếu hỗ trợ.' },
  });
  assert.equal(staffReplyTicket.status, 200);
  const resolved = (await reqJson(lookup, { token: tokenCustomer })).data.ticket;
  assert.equal(resolved.staffReply, 'Đã xử lý phiếu hỗ trợ.');
  assert.equal(resolved.status, 'RESOLVED');
});

test('Phiếu vãng lai cần khóa tra cứu riêng, phiếu cũ thiếu chủ sở hữu chuyển qua CSKH', async () => {
  const body = { fullName: 'Fixture', contact: 'guest@test.local', content: 'Phiếu thử' };
  const created = await reqJson('/support/tickets', { method: 'POST', body });
  assert.equal(created.status, 201);
  const { ticketCode, guestKey } = created.data.ticket;
  assert.ok(guestKey);
  assert.match(guestKey, /^[a-f0-9]{48}$/);
  const stored = await SupportTicket.findOne({ ticketCode }).select('+guestLookupHash').lean();
  assert.equal(JSON.stringify(stored).includes(guestKey), false);
  assert.match(stored.guestLookupHash, /^[a-f0-9]{64}$/);
  const lookup = '/support/tickets/lookup?ticketCode=' + ticketCode;
  assert.equal((await reqJson(lookup)).status, 404);
  assert.equal((await reqJson(lookup, { headers: { 'x-ticket-key': 'incorrect-fixture-key' } })).status, 404);
  assert.equal((await reqJson(lookup, { token: signToken(userB) })).status, 404);
  assert.equal((await reqJson(lookup, { headers: { 'x-ticket-key': guestKey } })).data.ticket.content, body.content);
  await SupportTicket.create({ ...body, ticketCode: 'SPT-LEGACY' });
  assert.equal((await reqJson('/support/tickets/lookup?ticketCode=SPT-LEGACY', {
    headers: { 'x-ticket-key': guestKey },
  })).status, 404);
});

test('GĐ18 private streams close at JWT expiry and before the next event after role loss', async () => {
  const { notifyAllStaff } = await import('../src/services/supportChatEvents.js');
  const open = (route, token) => fetch(baseUrl + route, {
    headers: { authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(6000),
  });
  const customer = await open('/chat/cskh/stream', signToken(userB, { jti: 'expiry-fixture' }, '2s'));
  const customerReader = customer.body.getReader();
  await customerReader.read();
  assert.equal((await customerReader.read()).done, true);
  const staff = await open('/support/admin/chat/stream', signToken(staffAdmin));
  const reader = staff.body.getReader();
  await reader.read();
  try {
    await AdminUser.updateOne({ _id: staffAdmin._id }, { role: 'CUSTOMER' });
    notifyAllStaff('ticket_updated', { ticket: { content: 'PRIVATE_FIXTURE' } });
    assert.equal((await reader.read()).done, true);
    assert.equal((await reqJson('/support/admin/tickets', { token: signToken(staffAdmin) })).status, 403);
  } finally {
    await AdminUser.updateOne({ _id: staffAdmin._id }, { role: 'ADMIN' });
    await reader.cancel();
  }
});

test('Nhóm D: Ephemeral guest tách biệt theo x-ephemeral-session và không đọc được lịch sử thành viên', async () => {
  const resGuest1 = await reqJson('/chat/cskh/ephemeral/messages', {
    method: 'POST',
    headers: { 'x-ephemeral-session': 'guest_session_alpha_123456' },
    body: { content: 'Tin nhắn khách vãng lai Alpha' },
  });
  assert.equal(resGuest1.status, 201);

  const resGuest2 = await reqJson('/chat/cskh/ephemeral/messages', {
    method: 'POST',
    headers: { 'x-ephemeral-session': 'guest_session_beta_654321' },
    body: { content: 'Tin nhắn khách vãng lai Beta' },
  });
  assert.equal(resGuest2.status, 201);

  // Guest không có API đọc lịch sử thành viên (/messages trả 401)
  const guestReadMember = await reqJson('/chat/cskh/messages', {
    headers: { 'x-ephemeral-session': 'guest_session_alpha_123456' },
  });
  assert.equal(guestReadMember.status, 401);
});

test('Nhóm E: SSE realtime đẩy đúng tin nhắn nhân viên cho Khách A, không rò rỉ sang Khách B', async () => {
  const tokenA = signToken(userA, { jti: 'sse-a' });
  const tokenB = signToken(userB, { jti: 'sse-b' });
  const tokenStaff = signToken(staffAdmin);
  const convA = await SupportConversation.findOne({ userId: userA._id }).lean();

  const acA = new AbortController();
  const acB = new AbortController();
  const timeout = setTimeout(() => {
    acA.abort();
    acB.abort();
  }, 4000);

  try {
    const [streamResA, streamResB] = await Promise.all([
      fetch(`${baseUrl}/chat/cskh/stream`, { headers: { authorization: `Bearer ${tokenA}` }, signal: acA.signal }),
      fetch(`${baseUrl}/chat/cskh/stream`, { headers: { authorization: `Bearer ${tokenB}` }, signal: acB.signal }),
    ]);
    assert.equal(streamResA.status, 200);
    assert.equal(streamResB.status, 200);

    const readerA = streamResA.body.getReader();
    const readerB = streamResB.body.getReader();
    const decoder = new TextDecoder();

    // Đọc handshake ban đầu
    await readerA.read();
    await readerB.read();

    // Nhân viên phản hồi vào hội thoại của Khách A
    const replyRes = await reqJson(`/support/admin/conversations/${convA._id}/reply`, {
      token: tokenStaff,
      method: 'POST',
      body: { text: 'SSE_EVENT_FOR_A_ONLY' },
    });
    assert.equal(replyRes.status, 201);

    const chunkA = await readerA.read();
    const textA = decoder.decode(chunkA.value || new Uint8Array());
    assert.ok(textA.includes('SSE_EVENT_FOR_A_ONLY'), 'Khách A phải nhận được sự kiện SSE từ nhân viên');
    assert.match(textA, /"status":"ACTIVE"/);

    // Khách B không được nhận sự kiện của Khách A trong cửa sổ ngắn
    const raceB = await Promise.race([
      readerB.read().then((r) => decoder.decode(r.value || new Uint8Array())),
      new Promise((resolve) => setTimeout(() => resolve('NO_EVENT_FOR_B'), 200)),
    ]);
    assert.equal(raceB, 'NO_EVENT_FOR_B');
  } finally {
    clearTimeout(timeout);
    acA.abort();
    acB.abort();
  }
});

test('Staff SSE requires a staff bearer header and delivers events over that connection', async () => {
  const path = '/support/admin/chat/stream';
  const token = signToken(staffAdmin);
  assert.equal((await reqJson(path + '?token=' + encodeURIComponent(token))).status, 401);
  assert.equal((await reqJson(path, { token: signToken(userA, { jti: 'staff-sse-role-check' }) })).status, 403);
  assert.equal((await reqJson(path, { token: signToken(staffAdmin, {}, '-10s') })).status, 401);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4000);
  try {
    const stream = await fetch(baseUrl + path, {
      headers: { Authorization: 'Bearer ' + token },
      signal: controller.signal,
    });
    assert.equal(stream.status, 200);
    assert.match(stream.headers.get('content-type'), /text\/event-stream/);
    const reader = stream.body.getReader();
    const decoder = new TextDecoder();
    let payload = '';
    while (!payload.includes('event: connected')) {
      const { value, done } = await reader.read();
      assert.equal(done, false);
      payload += decoder.decode(value, { stream: true });
    }
    const conv = await SupportConversation.findOne({ userId: userA._id }).lean();
    const reply = await reqJson('/support/admin/conversations/' + conv._id + '/reply', {
      token,
      method: 'POST',
      body: { text: 'STAFF_HEADER_SSE' },
    });
    assert.equal(reply.status, 201);
    while (!payload.includes('STAFF_HEADER_SSE')) {
      const { value, done } = await reader.read();
      assert.equal(done, false);
      payload += decoder.decode(value, { stream: true });
    }
    assert.match(payload, /event: conversation_updated/);
  } finally {
    clearTimeout(timeout);
    controller.abort();
  }
});
