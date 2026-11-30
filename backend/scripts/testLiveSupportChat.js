/**
 * Kiểm thử tự động toàn diện luồng Chat trực tiếp 2 chiều Khách hàng <-> Nhân viên CSKH
 * & Phản hồi Phiếu hỗ trợ (/support) trên MongoDB thực tế (tự dọn sạch dữ liệu test sau khi chạy).
 * Chạy: node backend/scripts/testLiveSupportChat.js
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
import SupportTicket from '../src/models/SupportTicket.js';
import supportRoutes from '../src/routes/supportRoutes.js';

dns.setServers(['8.8.8.8', '1.1.1.1']);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const run = async () => {
  await mongoose.connect(process.env.MONGODB_URI);

  const app = express();
  app.use(express.json());
  app.use('/api/support', supportRoutes);

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}/api/support`;

  const reqJson = async (urlPath, { method = 'GET', headers = {}, body } = {}) => {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data };
  };

  let createdStaffId = null;
  let createdConvId = null;
  let createdTicketId = null;

  try {
    const randSuffix = Date.now().toString().slice(-6);
    const staffDoc = await User.create({
      name: 'Trần Thu Hà (CSKH)',
      email: `cskh.test.${randSuffix}@davenor.vn`,
      phone: `098${randSuffix.padStart(7, '0').slice(-7)}`,
      password: 'hashed_password_test',
      role: 'STAFF',
    });
    createdStaffId = staffDoc._id;

    let adminDoc = await AdminUser.findOne().lean();
    let tempAdminId = null;
    if (!adminDoc) {
      const createdAdmin = await AdminUser.create({
        name: 'Quản Trị Viên Test',
        email: `admin.test.${randSuffix}@davenor.vn`,
        password: 'hashed_password_test',
        role: 'ADMIN',
      });
      adminDoc = createdAdmin;
      tempAdminId = createdAdmin._id;
    }

    const staffToken = jwt.sign({ id: String(staffDoc._id), role: 'STAFF' }, process.env.JWT_SECRET);
    const adminToken = jwt.sign({ id: String(adminDoc._id), role: 'ADMIN' }, process.env.JWT_SECRET);
    const guestTokenA = `guest_customer_session_alpha_${randSuffix}_123456`;
    const guestTokenStranger = `guest_stranger_session_beta_${randSuffix}_999999`;

    try {
      // 1. Khách hàng gửi tin nhắn đầu tiên tới CSKH (kèm ngữ cảnh vừa hỏi AI)
      const send1 = await reqJson('/chat/messages', {
        method: 'POST',
        headers: { 'x-guest-token': guestTokenA },
        body: {
          text: 'Chào shop, mình muốn đổi suất chiếu vé DAV-8899 từ 19:00 sang 22:00 tối nay được không?',
          customerName: 'Nguyễn Văn An (Test)',
          customerContact: '0905111222',
          aiContextSummary: 'Khách: Tôi muốn đổi giờ chiếu\nAI: Chuyển sang nhân viên CSKH hỗ trợ',
        },
      });
      assert.equal(send1.status, 201);
      assert.equal(send1.data.conversation.status, 'WAITING');
      assert.equal(send1.data.conversation.unreadByStaff, 1);
      assert.ok(send1.data.conversation.conversationCode.startsWith('CSKH-'));
      createdConvId = send1.data.conversation.id;
      console.log('✅ Bước 1 PASS: Khách hàng gửi tin nhắn tạo phiên CSKH thành công.');

      // 2. Bảo mật: Khách lạ dùng guestToken khác không thể đọc trộm phiên chat của Nguyễn Văn An
      const strangerSession = await reqJson(`/chat/my-session?conversationId=${createdConvId}`, {
        headers: { 'x-guest-token': guestTokenStranger },
      });
      assert.equal(strangerSession.status, 200);
      assert.equal(strangerSession.data.conversation, null, 'Khách lạ không được xem phiên của người khác');

      const unauthStaff = await reqJson('/admin/conversations');
      assert.equal(unauthStaff.status, 401);
      console.log('✅ Bước 2 PASS: Phân quyền bảo mật giữa các khách hàng và cổng CSKH chặt chẽ.');

      // 3. Nhân viên CSKH xem thống kê chưa đọc & danh sách hội thoại chờ
      const summary1 = await reqJson('/admin/unread-summary', {
        headers: { Authorization: `Bearer ${staffToken}` },
      });
      assert.equal(summary1.status, 200);
      assert.ok(summary1.data.unreadConversations >= 1);
      assert.ok(summary1.data.waitingCount >= 1);

      const list1 = await reqJson(`/admin/conversations?search=${encodeURIComponent(send1.data.conversation.conversationCode)}`, {
        headers: { Authorization: `Bearer ${staffToken}` },
      });
      assert.equal(list1.data.conversations.length, 1);
      assert.equal(list1.data.conversations[0].customerName, 'Nguyễn Văn An (Test)');
      assert.ok(list1.data.conversations[0].aiContextSummary.includes('đổi giờ chiếu'));
      console.log('✅ Bước 3 PASS: Nhân viên CSKH nhận ngay hội thoại mới kèm ngữ cảnh AI.');

      // 4. Nhân viên CSKH bấm Tiếp nhận & Gửi phản hồi lại cho khách hàng
      const claimRes = await reqJson(`/admin/conversations/${createdConvId}/claim`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${staffToken}` },
      });
      assert.equal(claimRes.status, 200);
      assert.equal(claimRes.data.conversation.status, 'ACTIVE');
      assert.equal(claimRes.data.conversation.assignedStaffName, 'Trần Thu Hà (CSKH)');

      const replyRes = await reqJson(`/admin/conversations/${createdConvId}/reply`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${staffToken}` },
        body: {
          text: 'Chào anh An! Em đã kiểm tra mã vé DAV-8899 và hỗ trợ đổi sang suất 22:00 thành công cho mình rồi ạ!',
        },
      });
      assert.equal(replyRes.status, 201);
      assert.equal(replyRes.data.conversation.unreadByStaff, 0);
      assert.equal(replyRes.data.conversation.unreadByCustomer, 1);
      console.log('✅ Bước 4 PASS: Nhân viên CSKH tiếp nhận và gửi tin nhắn phản hồi thành công.');

      // 5. Khách hàng nhận được tin nhắn của nhân viên CSKH và đánh dấu đã đọc
      const custPoll = await reqJson('/chat/my-session?markRead=1', {
        headers: { 'x-guest-token': guestTokenA },
      });
      assert.equal(custPoll.status, 200);
      assert.equal(custPoll.data.conversation.unreadByCustomer, 0);
      const staffMsgs = custPoll.data.conversation.messages.filter((m) => m.senderRole === 'STAFF');
      assert.equal(staffMsgs.length, 1);
      assert.ok(staffMsgs[0].text.includes('đổi sang suất 22:00 thành công'));
      assert.equal(staffMsgs[0].senderName, 'Trần Thu Hà (CSKH)');
      console.log('✅ Bước 5 PASS: Khách hàng nhận chính xác phản hồi của Nhân viên CSKH.');

      // 6. Admin/CSKH đánh dấu Hoàn tất -> Khách nhắn thêm tự động mở lại phiên WAITING
      const resolveRes = await reqJson(`/admin/conversations/${createdConvId}/status`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: { status: 'RESOLVED' },
      });
      assert.equal(resolveRes.data.conversation.status, 'RESOLVED');

      const reopenMsg = await reqJson('/chat/messages', {
        method: 'POST',
        headers: { 'x-guest-token': guestTokenA },
        body: { text: 'Cảm ơn bạn, cho mình hỏi thêm quầy bắp nước ở tầng mấy ạ?' },
      });
      assert.equal(reopenMsg.data.conversation.status, 'WAITING');
      assert.equal(reopenMsg.data.conversation.unreadByStaff, 1);
      console.log('✅ Bước 6 PASS: Đóng phiên và tự động mở lại khi khách nhắn tin tiếp.');

      // 7. Gửi phiếu hỗ trợ từ trang /support -> CSKH phản hồi -> Khách tra cứu mã phiếu thấy câu trả lời
      const ticketCreate = await reqJson('/tickets', {
        method: 'POST',
        body: {
          fullName: 'Lê Thị Bình (Test)',
          contact: 'binh.test@gmail.com',
          bookingCode: 'DAV-5566',
          category: 'Thanh toán & Hoàn tiền',
          content: 'Nhờ kiểm tra giúp giao dịch VNPAY lúc 14:00.',
        },
      });
      assert.equal(ticketCreate.status, 201);
      const tCode = ticketCreate.data.ticket.ticketCode;
      createdTicketId = ticketCreate.data.ticket.id;

      const ticketReply = await reqJson(`/admin/tickets/${createdTicketId}/reply`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${staffToken}` },
        body: {
          staffReply: 'Giao dịch VNPAY của chị Bình đã được xác nhận và mã QR đã gửi vào mục Vé của tôi ạ!',
          status: 'RESOLVED',
        },
      });
      assert.equal(ticketReply.status, 200);

      const lookupRes = await reqJson(`/tickets/lookup?ticketCode=${encodeURIComponent(tCode)}`);
      assert.equal(lookupRes.status, 200);
      assert.equal(lookupRes.data.ticket.status, 'RESOLVED');
      assert.ok(lookupRes.data.ticket.staffReply.includes('đã được xác nhận'));
      console.log('✅ Bước 7 PASS: Phản hồi phiếu hỗ trợ (/support) & khách tra cứu thành công.');

      console.log('\n🎉 TẤT CẢ 7/7 KỊCH BẢN CHAT TRỰC TIẾP CSKH 2 CHIỀU ĐẠT 100%!');
    } finally {
      if (tempAdminId) await AdminUser.findByIdAndDelete(tempAdminId);
    }
  } finally {
    if (createdConvId) await SupportConversation.findByIdAndDelete(createdConvId);
    if (createdTicketId) await SupportTicket.findByIdAndDelete(createdTicketId);
    if (createdStaffId) await User.findByIdAndDelete(createdStaffId);
    server.close();
    await mongoose.disconnect();
  }
};

run().catch((err) => {
  console.error('❌ TEST LIVE SUPPORT CHAT FAILED:', err);
  process.exit(1);
});
