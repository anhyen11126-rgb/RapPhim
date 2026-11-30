/**
 * Kiểm thử Bảo mật, Phân trang Cursor (30 tin/lần), Realtime SSE & Thu hồi phiên đăng xuất
 * cho tính năng Khách hàng đã đăng nhập xem lại lịch sử CSKH.
 * Chạy: node backend/scripts/testCskhHistorySecurity.js
 */
import assert from 'node:assert/strict';
import dns from 'node:dns';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import AdminUser from '../src/models/AdminUser.js';
import User from '../src/models/User.js';
import SupportConversation from '../src/models/SupportConversation.js';
import CskhSecurityLog from '../src/models/CskhSecurityLog.js';
import supportRoutes from '../src/routes/supportRoutes.js';
import cskhChatRoutes from '../src/routes/cskhChatRoutes.js';

dns.setServers(['8.8.8.8', '1.1.1.1']);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const run = async () => {
  await mongoose.connect(process.env.MONGODB_URI);

  const app = express();
  app.use(express.json());
  app.use('/api/support', supportRoutes);
  app.use('/api/chat/cskh', cskhChatRoutes);

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = server.address().port;
  const apiBase = `http://127.0.0.1:${port}/api`;

  const reqJson = async (urlPath, { method = 'GET', headers = {}, body } = {}) => {
    const res = await fetch(`${apiBase}${urlPath}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data, headers: res.headers };
  };

  const rand = Date.now().toString().slice(-6);
  let userA = null;
  let userB = null;
  let tempAdmin = null;

  try {
    userA = await User.create({
      name: 'Khách Hàng A',
      email: `khach.a.${rand}@davenor.vn`,
      phone: `091${rand.padStart(7, '0').slice(-7)}`,
      password: 'hashed_password_a',
      role: 'CUSTOMER',
    });

    userB = await User.create({
      name: 'Khách Hàng B',
      email: `khach.b.${rand}@davenor.vn`,
      phone: `092${rand.padStart(7, '0').slice(-7)}`,
      password: 'hashed_password_b',
      role: 'CUSTOMER',
    });

    let adminDoc = await AdminUser.findOne().lean();
    if (!adminDoc) {
      tempAdmin = await AdminUser.create({
        name: 'Admin CSKH Test',
        email: `admin.sec.${rand}@davenor.vn`,
        password: 'hashed_password_admin',
        role: 'ADMIN',
      });
      adminDoc = tempAdmin;
    }

    const tokenA = jwt.sign({ id: String(userA._id), role: 'CUSTOMER' }, process.env.JWT_SECRET, {
      expiresIn: '1h',
    });
    const tokenB = jwt.sign({ id: String(userB._id), role: 'CUSTOMER' }, process.env.JWT_SECRET, {
      expiresIn: '1h',
    });
    const expiredTokenA = jwt.sign(
      { id: String(userA._id), role: 'CUSTOMER' },
      process.env.JWT_SECRET,
      { expiresIn: -10 }
    );
    const adminToken = jwt.sign({ id: String(adminDoc._id), role: 'ADMIN' }, process.env.JWT_SECRET);

    // -------------------------------------------------------------------------
    // 1. Chưa đăng nhập & Token hết hạn -> Bắt buộc trả 401 & Ghi log bảo mật
    // -------------------------------------------------------------------------
    const unauthGet = await reqJson('/chat/cskh/messages');
    assert.equal(unauthGet.status, 401);

    const unauthUnread = await reqJson('/chat/cskh/unread-count');
    assert.equal(unauthUnread.status, 401);

    const expiredGet = await reqJson('/chat/cskh/messages', {
      headers: { Authorization: `Bearer ${expiredTokenA}` },
    });
    assert.equal(expiredGet.status, 401);

    const guestParamProbe = await reqJson('/chat/cskh/messages?guest_token=fake1234567890', {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(guestParamProbe.status, 403, 'Truyền guest_token phải bị chặn 403');
    console.log('✅ Test 1 PASS: Chưa đăng nhập / Token hết hạn trả 401; truyền guest_token trả 403.');

    // -------------------------------------------------------------------------
    // 2. Mỗi khách chỉ có DUY NHẤT 1 thread liên tục & DTO chỉ đúng 5 trường
    // -------------------------------------------------------------------------
    const emptyHistoryA = await reqJson('/chat/cskh/messages?limit=30', {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(emptyHistoryA.status, 200);
    assert.deepEqual(emptyHistoryA.data, { messages: [], next_cursor: null, has_more: false });

    // Tạo 42 tin nhắn của Khách A + 3 tin phản hồi của Admin (tổng 45 tin hiển thị + 1 SYSTEM nội bộ)
    for (let i = 1; i <= 42; i++) {
      const sendRes = await reqJson('/chat/cskh/messages', {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokenA}` },
        body: { content: `Tin nhắn số ${i} của Khách A` },
      });
      assert.equal(sendRes.status, 201);
    }

    const threadsCountA = await SupportConversation.countDocuments({ userId: userA._id });
    assert.equal(threadsCountA, 1, 'Khách A chỉ được có DUY NHẤT 1 thread CSKH');

    const convA = await SupportConversation.findOne({ userId: userA._id });
    // Admin claim (tạo 1 SYSTEM message nội bộ) và gửi 3 phản hồi
    await reqJson(`/support/admin/conversations/${convA._id}/claim`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    for (let r = 1; r <= 3; r++) {
      const admReply = await reqJson(`/support/admin/conversations/${convA._id}/reply`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: { text: `Phản hồi số ${r} từ nhân viên CSKH` },
      });
      assert.equal(admReply.status, 201);
    }

    // Kiểm tra số tin chưa đọc của Khách A = 3
    const unreadBeforeRead = await reqJson('/chat/cskh/unread-count', {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(unreadBeforeRead.data.unread_count, 3);

    // Trang 1: 30 tin gần nhất
    const page1 = await reqJson('/chat/cskh/messages?limit=30', {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(page1.status, 200);
    assert.equal(page1.data.messages.length, 30);
    assert.equal(page1.data.has_more, true);
    assert.ok(page1.data.next_cursor, 'Phải có next_cursor để cuộn tải thêm');

    // Xác minh DTO nghiêm ngặt chỉ có đúng 5 field (không lộ SYSTEM, không lộ email/ID nhân viên)
    for (const m of page1.data.messages) {
      assert.deepEqual(
        Object.keys(m).sort(),
        ['content', 'created_at', 'id', 'sender_display_name', 'sender_type']
      );
      assert.ok(['CUSTOMER', 'STAFF'].includes(m.sender_type));
      assert.ok(['Khách', 'Nhân viên CSKH'].includes(m.sender_display_name));
    }

    // Trang 2 (cuộn lên đầu): 16 tin cũ còn lại (42 tin khách + 1 tin tự động hẹn chờ câu đầu + 3 tin Admin = 46 tin; SYSTEM message đã bị lọc bỏ!)
    const page2 = await reqJson(
      `/chat/cskh/messages?before=${encodeURIComponent(page1.data.next_cursor)}&limit=30`,
      { headers: { Authorization: `Bearer ${tokenA}` } }
    );
    assert.equal(page2.status, 200);
    assert.equal(page2.data.messages.length, 16);
    assert.equal(page2.data.has_more, false);
    assert.equal(page2.data.next_cursor, null);
    assert.equal(page2.data.messages[0].content, 'Tin nhắn số 1 của Khách A');
    assert.ok(
      page2.data.messages[1].content.includes('chờ trong giây lát'),
      'Ngay sau câu đầu tiên của khách phải có tin nhắn tự động mong khách chờ trong giây lát'
    );
    console.log('✅ Test 2 PASS: 1 thread duy nhất, phân trang cursor 30 + 15 chính xác & DTO đúng 5 trường.');

    // -------------------------------------------------------------------------
    // 3. Cách ly chéo giữa Khách B và Khách A (chặn đọc trộm REST + chặn subscribe SSE)
    // -------------------------------------------------------------------------
    const historyB = await reqJson('/chat/cskh/messages?limit=30', {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.equal(historyB.status, 200);
    assert.equal(historyB.data.messages.length, 0, 'Khách B không thấy bất kỳ tin nào của Khách A');

    const tamperUserB = await reqJson(`/chat/cskh/messages?user_id=${userA._id}`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.equal(tamperUserB.status, 403, 'Khách B truyền user_id của A phải bị từ chối 403');

    const tamperThreadB = await reqJson(`/chat/cskh/messages?thread_id=${convA._id}`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.equal(tamperThreadB.status, 403, 'Khách B truyền thread_id của A phải bị từ chối 403');

    const tamperStreamB = await reqJson(`/chat/cskh/stream?channel=${userA._id}`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.equal(tamperStreamB.status, 403, 'Khách B cố subscribe channel của A phải bị từ chối 403');
    console.log('✅ Test 3 PASS: Khách B tuyệt đối không xem hay subscribe được dữ liệu của Khách A.');

    // -------------------------------------------------------------------------
    // 4. Realtime SSE khi Admin trả lời + Đánh dấu đã đọc
    // -------------------------------------------------------------------------
    const abortA = new AbortController();
    const abortB = new AbortController();
    const receivedEventsA = [];
    const receivedEventsB = [];

    const startReader = async (token, targetArr, abortCtrl) => {
      const res = await fetch(`${apiBase}/chat/cskh/stream`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: abortCtrl.signal,
      });
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          const parts = buf.split('\n\n');
          buf = parts.pop() || '';
          for (const p of parts) {
            if (p.includes('event: cskh_message')) {
              const dataLine = p.split('\n').find((l) => l.startsWith('data:'));
              if (dataLine) targetArr.push(JSON.parse(dataLine.slice(5).trim()));
            }
          }
        }
      } catch {
        // aborted cleanly
      }
    };

    const streamPromiseA = startReader(tokenA, receivedEventsA, abortA);
    const streamPromiseB = startReader(tokenB, receivedEventsB, abortB);
    await new Promise((r) => setTimeout(r, 150));

    await reqJson(`/support/admin/conversations/${convA._id}/reply`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { text: 'Tin nhắn realtime mới nhất từ Admin!' },
    });
    await new Promise((r) => setTimeout(r, 150));

    assert.equal(receivedEventsA.length, 1, 'Khách A phải nhận ngay sự kiện realtime khi Admin trả lời');
    assert.equal(receivedEventsA[0].message.content, 'Tin nhắn realtime mới nhất từ Admin!');
    assert.equal(receivedEventsA[0].unread_count, 4);
    assert.equal(receivedEventsB.length, 0, 'Khách B không nhận được sự kiện realtime của Khách A');

    const readRes = await reqJson('/chat/cskh/read', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(readRes.status, 200);
    assert.equal(readRes.data.unread_count, 0);

    abortA.abort();
    abortB.abort();
    await Promise.allSettled([streamPromiseA, streamPromiseB]);
    console.log('✅ Test 4 PASS: Realtime SSE đẩy đúng kênh riêng của Khách A & cập nhật unread_count chính xác.');

    // -------------------------------------------------------------------------
    // 5. Thu hồi Token khi Đăng xuất & Kiểm tra CskhSecurityLog ghi nhận 401/403
    // -------------------------------------------------------------------------
    const logoutRes = await reqJson('/chat/cskh/logout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(logoutRes.status, 200);

    const afterLogout = await reqJson('/chat/cskh/messages', {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(afterLogout.status, 401, 'Token sau khi đăng xuất phải bị thu hồi ngay lập tức');

    // Đợi log bất đồng bộ lưu xong và kiểm tra CskhSecurityLog
    await new Promise((r) => setTimeout(r, 200));
    const securityLogsCount = await CskhSecurityLog.countDocuments({
      statusCode: { $in: [401, 403] },
    });
    assert.ok(securityLogsCount >= 4, 'Phải ghi log đầy đủ các truy cập bị từ chối 401/403');
    console.log('✅ Test 5 PASS: Đăng xuất thu hồi token thành công & ghi đầy đủ log bảo mật 401/403.');

    console.log('\n🎉 HOÀN TẤT: TẤT CẢ 5/5 NHÓM KIỂM THỬ BẢO MẬT & LỊCH SỬ CSKH ĐẠT 100%!');
  } finally {
    if (userA) {
      await SupportConversation.deleteMany({ userId: userA._id });
      await CskhSecurityLog.deleteMany({ userId: { $in: [String(userA._id), String(userB?._id || '')] } });
      await User.findByIdAndDelete(userA._id);
    }
    if (userB) {
      await SupportConversation.deleteMany({ userId: userB._id });
      await User.findByIdAndDelete(userB._id);
    }
    if (tempAdmin) {
      await AdminUser.findByIdAndDelete(tempAdmin._id);
    }
    server.close();
    await mongoose.disconnect();
  }
};

run().catch((err) => {
  console.error('❌ TEST CSKH SECURITY FAILED:', err);
  process.exit(1);
});
