import { createHash, randomBytes, randomInt } from 'node:crypto';
import mongoose from 'mongoose';
import Faq from '../models/Faq.js';
import SupportTicket from '../models/SupportTicket.js';
import SupportConversation from '../models/SupportConversation.js';
import User from '../models/User.js';
import {
  registerCustomerStream,
  registerStaffStream,
  authorizeStream,
  notifyCustomerConversation,
  notifyAllStaff,
} from '../services/supportChatEvents.js';

const hashGuestToken = (rawToken = '') => {
  const clean = String(rawToken || '').trim();
  if (clean.length < 10) return '';
  return createHash('sha256').update(`davenor_cskh:${clean}`).digest('hex');
};

const formatConversationPayload = (doc) => {
  if (!doc) return null;
  const plain = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  return {
    id: String(plain._id || plain.id),
    conversationCode: plain.conversationCode,
    userId: plain.userId ? String(plain.userId) : null,
    isMember: Boolean(plain.userId),
    customerName: plain.customerName || 'Khách hàng',
    customerEmail: plain.customerEmail || '',
    customerPhone: plain.customerPhone || '',
    status: plain.status || 'WAITING',
    assignedStaffId: plain.assignedStaffId || '',
    assignedStaffName: plain.assignedStaffName || '',
    unreadByStaff: Number(plain.unreadByStaff || 0),
    unreadByCustomer: Number(plain.unreadByCustomer || 0),
    aiContextSummary: plain.aiContextSummary || '',
    lastMessageText: plain.lastMessageText || '',
    lastMessageSender: plain.lastMessageSender || '',
    lastMessageAt: plain.lastMessageAt || plain.updatedAt || plain.createdAt,
    createdAt: plain.createdAt,
    updatedAt: plain.updatedAt,
    messages: Array.isArray(plain.messages)
      ? plain.messages.map((m) => ({
          id: String(m._id || m.id || `${m.senderRole}-${new Date(m.createdAt).getTime()}`),
          senderRole: m.senderRole,
          senderId: m.senderId || '',
          senderName: m.senderName || '',
          text: m.text || '',
          createdAt: m.createdAt,
        }))
      : [],
  };
};

const generateUniqueConversationCode = async () => {
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = `CSKH-${randomInt(100000, 999999)}`;
    const exists = await SupportConversation.exists({ conversationCode: code });
    if (!exists) return code;
  }
  return `CSKH-${Date.now().toString().slice(-6)}`;
};

const findCustomerConversation = async ({ authUser, guestTokenHash, conversationId = '' }) => {
  if (conversationId && mongoose.isObjectIdOrHexString(conversationId)) {
    const byId = await SupportConversation.findById(conversationId);
    if (byId) {
      const ownsAsUser = authUser?.id && byId.userId && String(byId.userId) === String(authUser.id);
      const ownsAsGuest = guestTokenHash && byId.guestTokenHash && byId.guestTokenHash === guestTokenHash;
      if (ownsAsUser || ownsAsGuest) return byId;
    }
  }

  const orConditions = [];
  if (authUser?.id && mongoose.isObjectIdOrHexString(authUser.id)) {
    orConditions.push({ userId: new mongoose.Types.ObjectId(authUser.id) });
  }
  if (guestTokenHash) {
    orConditions.push({ guestTokenHash });
  }
  if (orConditions.length === 0) return null;

  return SupportConversation.findOne({ $or: orConditions }).sort({ lastMessageAt: -1, updatedAt: -1 });
};

// ============================================================================
// 1. FAQ & PHIẾU YÊU CẦU HỖ TRỢ (/support)
// ============================================================================

export const getFaqs = async (req, res) => {
  try {
    const { category, search } = req.query;
    const filter = {};

    if (category && category !== 'ALL') {
      filter.category = category;
    }

    if (search) {
      filter.$or = [
        { question: { $regex: search, $options: 'i' } },
        { answer: { $regex: search, $options: 'i' } },
      ];
    }

    const faqs = await Faq.find(filter).sort({ order: 1, createdAt: 1 }).lean();

    res.json(faqs.map((f) => ({ ...f, id: f._id.toString() })));
  } catch (error) {
    res.status(500).json({ message: 'Lỗi khi lấy danh sách FAQ', error: error.message });
  }
};

export const voteFaq = async (req, res) => {
  try {
    const { id } = req.params;
    const { type } = req.body;

    const updateField = type === 'like' ? { $inc: { likes: 1 } } : { $inc: { dislikes: 1 } };
    const updated = await Faq.findByIdAndUpdate(id, updateField, { new: true }).lean();

    if (!updated) {
      return res.status(404).json({ message: 'Không tìm thấy câu hỏi' });
    }

    res.json({
      success: true,
      likes: updated.likes,
      dislikes: updated.dislikes,
    });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi khi đánh giá câu trả lời', error: error.message });
  }
};

export const submitSupportTicket = async (req, res) => {
  try {
    const { fullName, contact, bookingCode, category, content } = req.body || {};

    if (![fullName, contact, content].every(value => typeof value === 'string' && value.trim()) ||
        [bookingCode, category].some(value => value != null && typeof value !== 'string')) {
      return res.status(400).json({ message: 'Vui lòng điền đầy đủ các thông tin bắt buộc (*)' });
    }

    const ticketCode = `SPT-${randomInt(100000, 1000000)}-VN`;
    const guestKey = req.user ? null : randomBytes(24).toString('hex');

    const ticket = await SupportTicket.create({
      ticketCode,
      ...(guestKey ? { guestLookupHash: hashGuestToken(guestKey) } : { ownerId: req.user.id }),
      fullName: fullName.trim(),
      contact: contact.trim(),
      bookingCode: bookingCode ? bookingCode.trim() : '',
      category: category || 'Khác',
      content: content.trim(),
    });

    notifyAllStaff('ticket_updated', {
      ticket: {
        ...ticket.toObject({ transform: (_doc, fields) => { delete fields.guestLookupHash; return fields; } }),
        id: ticket._id.toString(),
      },
    });

    res.status(201).json({
      success: true,
      message: 'Gửi yêu cầu hỗ trợ thành công! Chuyên viên sẽ phản hồi bạn sớm nhất.',
      ticket: {
        id: ticket._id.toString(),
        ticketCode: ticket.ticketCode,
        ...(guestKey && { guestKey }),
      },
    });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi khi gửi yêu cầu hỗ trợ', error: error.message });
  }
};

export const lookupSupportTicket = async (req, res) => {
  try {
    const code = typeof req.query.ticketCode === 'string' ? req.query.ticketCode.trim().toUpperCase() : '';
    if (!code) {
      return res.status(400).json({ message: 'Vui lòng nhập mã phiếu hỗ trợ (VD: SPT-123456-VN).' });
    }

    res.set('Cache-Control', 'private, no-store');
    const guestKey = req.get('x-ticket-key') || '';
    const unavailable = { message: 'Không tìm thấy phiếu cho thông tin tra cứu này. Với phiếu cũ, vui lòng liên hệ CSKH.' };
    if (!guestKey && !req.user) return res.status(404).json(unavailable);
    const owner = guestKey
      ? { ownerId: null, guestLookupHash: hashGuestToken(guestKey) }
      : { ownerId: req.user.id };
    const ticket = await SupportTicket.findOne({ ticketCode: code, ...owner }).lean();
    if (!ticket) {
      return res.status(404).json(unavailable);
    }

    res.json({
      success: true,
      ticket: {
        id: ticket._id.toString(),
        ticketCode: ticket.ticketCode,
        fullName: ticket.fullName,
        category: ticket.category,
        bookingCode: ticket.bookingCode || '',
        content: ticket.content,
        status: ticket.status,
        staffReply: ticket.staffReply || '',
        repliedBy: ticket.repliedBy || '',
        repliedAt: ticket.repliedAt || null,
        createdAt: ticket.createdAt,
      },
    });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi khi tra cứu phiếu hỗ trợ', error: error.message });
  }
};

// ============================================================================
// 2. LIVE CHAT KHÁCH HÀNG ↔ NHÂN VIÊN CSKH (PHÍA KHÁCH HÀNG)
// ============================================================================

export const getCustomerSupportSession = async (req, res) => {
  try {
    const guestToken = req.get('x-guest-token') || req.query.guestToken || '';
    const guestTokenHash = hashGuestToken(guestToken);

    const conv = await findCustomerConversation({
      authUser: req.user || null,
      guestTokenHash,
      conversationId: req.query.conversationId || '',
    });

    if (!conv) {
      return res.json({ success: true, conversation: null });
    }

    // Tự động gắn userId nếu khách vãng lai vừa đăng nhập vào tài khoản
    let dirty = false;
    if (req.user?.id && !conv.userId) {
      conv.userId = new mongoose.Types.ObjectId(req.user.id);
      conv.customerName = req.user.name || conv.customerName;
      conv.customerEmail = req.user.email || conv.customerEmail;
      conv.customerPhone = req.user.phone || conv.customerPhone;
      dirty = true;
    }

    if (req.query.markRead === '1' && conv.unreadByCustomer > 0) {
      conv.unreadByCustomer = 0;
      dirty = true;
    }

    if (dirty) {
      await conv.save();
    }

    res.json({
      success: true,
      conversation: formatConversationPayload(conv),
    });
  } catch (error) {
    res.status(500).json({ message: 'Không thể tải phiên trò chuyện CSKH', error: error.message });
  }
};

export const sendCustomerSupportMessage = async (req, res) => {
  try {
    const rawText = String(req.body?.text || '').trim();
    if (!rawText) {
      return res.status(400).json({ message: 'Vui lòng nhập nội dung tin nhắn gửi tới nhân viên CSKH.' });
    }
    const cleanText = rawText.slice(0, 2000);

    const guestToken = req.get('x-guest-token') || req.body?.guestToken || '';
    const guestTokenHash = hashGuestToken(guestToken);

    if (!req.user && !guestTokenHash) {
      return res.status(400).json({ message: 'Thiếu mã định danh phiên trò chuyện của khách hàng.' });
    }

    const inputName = String(req.body?.customerName || '').trim().slice(0, 80);
    const inputContact = String(req.body?.customerContact || '').trim().slice(0, 100);
    const aiContext = String(req.body?.aiContextSummary || '').trim().slice(0, 2500);

    const resolvedName = req.user?.name || inputName || 'Khách vãng lai';
    const resolvedEmail =
      req.user?.email || (inputContact.includes('@') ? inputContact.toLowerCase() : '');
    const resolvedPhone =
      req.user?.phone || (!inputContact.includes('@') ? inputContact : '');

    let conv = await findCustomerConversation({
      authUser: req.user || null,
      guestTokenHash,
      conversationId: req.body?.conversationId || '',
    });

    const now = new Date();

    if (!conv) {
      const conversationCode = await generateUniqueConversationCode();
      conv = new SupportConversation({
        conversationCode,
        userId: req.user?.id ? new mongoose.Types.ObjectId(req.user.id) : null,
        guestTokenHash,
        customerName: resolvedName,
        customerEmail: resolvedEmail,
        customerPhone: resolvedPhone,
        status: 'WAITING',
        unreadByStaff: 1,
        unreadByCustomer: 0,
        aiContextSummary: aiContext,
        lastMessageText: cleanText,
        lastMessageSender: 'CUSTOMER',
        lastMessageAt: now,
        messages: [
          {
            senderRole: 'SYSTEM',
            senderName: 'Hệ thống CSKH',
            text: `Đã kết nối hàng đợi CSKH D'AVENOR (Mã phiên: ${conversationCode}). Nhân viên trực sẽ tiếp nhận và phản hồi bạn ngay tại đây!`,
            createdAt: now,
          },
          {
            senderRole: 'CUSTOMER',
            senderId: req.user?.id || '',
            senderName: resolvedName,
            text: cleanText,
            createdAt: now,
          },
        ],
      });
    } else {
      if (req.user?.id && !conv.userId) {
        conv.userId = new mongoose.Types.ObjectId(req.user.id);
      }
      if (guestTokenHash && !conv.guestTokenHash) {
        conv.guestTokenHash = guestTokenHash;
      }
      if (req.user?.name || (inputName && conv.customerName === 'Khách vãng lai')) {
        conv.customerName = req.user?.name || inputName;
      }
      if (resolvedEmail && !conv.customerEmail) conv.customerEmail = resolvedEmail;
      if (resolvedPhone && !conv.customerPhone) conv.customerPhone = resolvedPhone;
      if (aiContext && !conv.aiContextSummary) conv.aiContextSummary = aiContext;

      if (conv.status === 'RESOLVED') {
        conv.status = 'WAITING';
        conv.messages.push({
          senderRole: 'SYSTEM',
          senderName: 'Hệ thống CSKH',
          text: 'Khách hàng đã mở lại cuộc trò chuyện và gửi yêu cầu hỗ trợ mới.',
          createdAt: now,
        });
      }

      conv.messages.push({
        senderRole: 'CUSTOMER',
        senderId: req.user?.id || '',
        senderName: conv.customerName || resolvedName,
        text: cleanText,
        createdAt: now,
      });

      // Giới hạn tối đa 200 tin nhắn gần nhất trong 1 phiên để giữ tốc độ tối ưu
      if (conv.messages.length > 200) {
        conv.messages = conv.messages.slice(-200);
      }

      conv.unreadByStaff = Number(conv.unreadByStaff || 0) + 1;
      conv.unreadByCustomer = 0;
      conv.lastMessageText = cleanText;
      conv.lastMessageSender = 'CUSTOMER';
      conv.lastMessageAt = now;
    }

    await conv.save();

    const formatted = formatConversationPayload(conv);
    notifyAllStaff('conversation_updated', { conversation: formatted });
    notifyCustomerConversation(conv._id, 'conversation_updated', { conversation: formatted });

    res.status(201).json({
      success: true,
      conversation: formatted,
    });
  } catch (error) {
    res.status(500).json({ message: 'Không thể gửi tin nhắn tới CSKH', error: error.message });
  }
};

export const markCustomerConversationRead = async (req, res) => {
  try {
    const guestToken = req.get('x-guest-token') || req.body?.guestToken || '';
    const guestTokenHash = hashGuestToken(guestToken);
    const conv = await findCustomerConversation({
      authUser: req.user || null,
      guestTokenHash,
      conversationId: req.body?.conversationId || '',
    });

    if (conv && conv.unreadByCustomer > 0) {
      conv.unreadByCustomer = 0;
      await conv.save();
    }

    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ message: 'Không thể cập nhật trạng thái đã đọc', error: error.message });
  }
};

export const streamCustomerSupportChat = async (req, res) => {
  try {
    const guestToken = req.query.guestToken || req.get('x-guest-token') || '';
    const guestTokenHash = hashGuestToken(guestToken);
    const conv = await findCustomerConversation({
      authUser: req.user || null,
      guestTokenHash,
      conversationId: req.query.conversationId || '',
    });

    if (!conv) {
      return res.status(404).json({ message: 'Chưa có phiên trò chuyện CSKH.' });
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    if (typeof res.flushHeaders === 'function') res.flushHeaders();

    res.write(`event: connected\n`);
    res.write(`data: ${JSON.stringify({ conversation: formatConversationPayload(conv) })}\n\n`);

    registerCustomerStream(conv._id, res);
  } catch (error) {
    if (!res.headersSent) {
      res.status(500).json({ message: 'Lỗi kết nối luồng trực tuyến CSKH', error: error.message });
    }
  }
};

// ============================================================================
// 3. QUẢN TRỊ & PHẢN HỒI TRỰC TIẾP DÀNH CHO NHÂN VIÊN CSKH / ADMIN
// ============================================================================

export const getStaffUnreadSummary = async (req, res) => {
  try {
    const [waitingCount, activeCount, unreadConvCount, pendingTickets] = await Promise.all([
      SupportConversation.countDocuments({ status: 'WAITING' }),
      SupportConversation.countDocuments({ status: 'ACTIVE' }),
      SupportConversation.countDocuments({ unreadByStaff: { $gt: 0 } }),
      SupportTicket.countDocuments({ status: 'PENDING' }),
    ]);

    res.json({
      success: true,
      waitingCount,
      activeCount,
      unreadConversations: unreadConvCount,
      pendingTickets,
      badgeTotal: unreadConvCount + pendingTickets,
    });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi lấy thống kê CSKH', error: error.message });
  }
};

export const getStaffConversations = async (req, res) => {
  try {
    const { status = 'ALL', search = '' } = req.query;
    const filter = {};

    if (status && status !== 'ALL') {
      filter.status = status;
    }

    const q = String(search || '').trim();
    if (q) {
      const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [
        { customerName: { $regex: escaped, $options: 'i' } },
        { customerEmail: { $regex: escaped, $options: 'i' } },
        { customerPhone: { $regex: escaped, $options: 'i' } },
        { conversationCode: { $regex: escaped, $options: 'i' } },
        { lastMessageText: { $regex: escaped, $options: 'i' } },
      ];
    }

    const [docs, waiting, active, resolved, unreadConversations] = await Promise.all([
      SupportConversation.find(filter).sort({ lastMessageAt: -1, updatedAt: -1 }).limit(100),
      SupportConversation.countDocuments({ status: 'WAITING' }),
      SupportConversation.countDocuments({ status: 'ACTIVE' }),
      SupportConversation.countDocuments({ status: 'RESOLVED' }),
      SupportConversation.countDocuments({ unreadByStaff: { $gt: 0 } }),
    ]);

    res.json({
      success: true,
      conversations: docs.map(formatConversationPayload),
      stats: {
        waiting,
        active,
        resolved,
        unreadConversations,
      },
    });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi tải danh sách hội thoại CSKH', error: error.message });
  }
};

export async function getStaffConversationAvatar(req, res) {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) return res.sendStatus(400);
  const conversation = await SupportConversation.findById(req.params.id).select('userId').lean();
  if (!conversation) return res.sendStatus(404);
  const customer = conversation.userId
    ? await User.findOne({ _id: conversation.userId, role: { $in: ['CUSTOMER', 'VIP'] } }).select('avatar').lean()
    : null;
  return res.set('Cache-Control', 'no-store').json({ avatar: customer?.avatar || '' });
}

export const getStaffConversationDetail = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isObjectIdOrHexString(id)) {
      return res.status(400).json({ message: 'Mã cuộc trò chuyện không hợp lệ.' });
    }

    const conv = await SupportConversation.findById(id);
    if (!conv) {
      return res.status(404).json({ message: 'Không tìm thấy cuộc trò chuyện.' });
    }

    if (conv.unreadByStaff > 0) {
      conv.unreadByStaff = 0;
      await conv.save();
      notifyAllStaff('conversation_read', { conversationId: String(conv._id) });
    }

    res.json({
      success: true,
      conversation: formatConversationPayload(conv),
    });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi tải chi tiết hội thoại CSKH', error: error.message });
  }
};

export const claimStaffConversation = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isObjectIdOrHexString(id)) {
      return res.status(400).json({ message: 'Mã cuộc trò chuyện không hợp lệ.' });
    }

    const conv = await SupportConversation.findById(id);
    if (!conv) {
      return res.status(404).json({ message: 'Không tìm thấy cuộc trò chuyện.' });
    }

    const staffName = req.staff?.name || 'Nhân viên CSKH';
    const now = new Date();

    conv.status = 'ACTIVE';
    conv.assignedStaffId = req.staff?.id || '';
    conv.assignedStaffName = staffName;
    conv.unreadByStaff = 0;

    conv.messages.push({
      senderRole: 'SYSTEM',
      senderId: req.staff?.id || '',
      senderName: staffName,
      text: `🎧 Chuyên viên CSKH ${staffName} đã tiếp nhận hỗ trợ cuộc trò chuyện của bạn.`,
      createdAt: now,
    });
    conv.lastMessageAt = now;

    await conv.save();

    const formatted = formatConversationPayload(conv);
    notifyCustomerConversation(conv._id, 'conversation_updated', { conversation: { ...formatted, guestSessionHash: conv.guestTokenHash } });
    notifyAllStaff('conversation_updated', { conversation: formatted });

    res.json({
      success: true,
      conversation: formatted,
    });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi tiếp nhận hội thoại CSKH', error: error.message });
  }
};

export const replyStaffConversation = async (req, res) => {
  try {
    const { id } = req.params;
    const rawText = String(req.body?.text || '').trim();

    if (!mongoose.isObjectIdOrHexString(id)) {
      return res.status(400).json({ message: 'Mã cuộc trò chuyện không hợp lệ.' });
    }
    if (!rawText) {
      return res.status(400).json({ message: 'Vui lòng nhập nội dung phản hồi cho khách hàng.' });
    }

    const conv = await SupportConversation.findById(id);
    if (!conv) {
      return res.status(404).json({ message: 'Không tìm thấy cuộc trò chuyện.' });
    }

    const staffName = req.staff?.name || 'Nhân viên CSKH';
    const cleanText = rawText.slice(0, 2000);
    const now = new Date();

    if (conv.status === 'WAITING' || conv.status === 'RESOLVED') {
      conv.status = 'ACTIVE';
    }
    conv.assignedStaffId = req.staff?.id || conv.assignedStaffId || '';
    conv.assignedStaffName = staffName;
    conv.unreadByStaff = 0;
    conv.unreadByCustomer = Number(conv.unreadByCustomer || 0) + 1;

    conv.messages.push({
      senderRole: 'STAFF',
      senderId: req.staff?.id || '',
      senderName: staffName,
      text: cleanText,
      createdAt: now,
    });

    conv.lastMessageText = cleanText;
    conv.lastMessageSender = 'STAFF';
    conv.lastMessageAt = now;

    await conv.save();

    const formatted = formatConversationPayload(conv);
    notifyCustomerConversation(conv._id, 'conversation_updated', {
      conversation: {
        ...formatted,
        guestSessionHash: conv.guestTokenHash || '',
      },
    });
    notifyAllStaff('conversation_updated', { conversation: formatted });

    res.status(201).json({
      success: true,
      conversation: formatted,
    });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi gửi phản hồi CSKH', error: error.message });
  }
};

export const updateStaffConversationStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (!['WAITING', 'ACTIVE', 'RESOLVED'].includes(status)) {
      return res.status(400).json({ message: 'Trạng thái phiên hỗ trợ không hợp lệ.' });
    }

    const conv = await SupportConversation.findById(id);
    if (!conv) {
      return res.status(404).json({ message: 'Không tìm thấy cuộc trò chuyện.' });
    }

    const staffName = req.staff?.name || 'Nhân viên CSKH';
    const now = new Date();

    conv.status = status;
    conv.unreadByStaff = 0;

    if (status === 'RESOLVED') {
      conv.messages.push({
        senderRole: 'SYSTEM',
        senderId: req.staff?.id || '',
        senderName: staffName,
        text: `✔ Nhân viên ${staffName} đã đánh dấu hoàn tất phiên hỗ trợ. Nếu cần hỗ trợ thêm, bạn chỉ cần nhắn tin vào khung chat này bất kỳ lúc nào nhé!`,
        createdAt: now,
      });
      conv.lastMessageAt = now;
    } else if (status === 'ACTIVE') {
      conv.assignedStaffId = req.staff?.id || conv.assignedStaffId || '';
      conv.assignedStaffName = staffName;
      conv.messages.push({
        senderRole: 'SYSTEM',
        senderId: req.staff?.id || '',
        senderName: staffName,
        text: `🔄 Nhân viên ${staffName} đã mở lại phiên hỗ trợ.`,
        createdAt: now,
      });
      conv.lastMessageAt = now;
    }

    await conv.save();

    const formatted = formatConversationPayload(conv);
    notifyCustomerConversation(conv._id, 'conversation_updated', { conversation: { ...formatted, guestSessionHash: conv.guestTokenHash } });
    notifyAllStaff('conversation_updated', { conversation: formatted });

    res.json({
      success: true,
      conversation: formatted,
    });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi cập nhật trạng thái hội thoại', error: error.message });
  }
};

export const streamStaffSupportChat = async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-transform, private');
  res.setHeader('Connection', 'keep-alive');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  const deliver = authorizeStream(req, res);
  if (res.writableEnded) return;
  deliver('connected', { staffName: req.staff?.name || 'CSKH', ts: Date.now() });
  registerStaffStream(res);
};

export const getStaffSupportTickets = async (req, res) => {
  try {
    const { status = 'ALL' } = req.query;
    const filter = status && status !== 'ALL' ? { status } : {};
    const tickets = await SupportTicket.find(filter).sort({ createdAt: -1 }).limit(100).lean();

    res.json({
      success: true,
      tickets: tickets.map((t) => ({ ...t, id: t._id.toString() })),
    });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi tải danh sách phiếu hỗ trợ', error: error.message });
  }
};

export const replyStaffSupportTicket = async (req, res) => {
  try {
    const { id } = req.params;
    const { staffReply = '', status = 'RESOLVED' } = req.body;

    if (!mongoose.isObjectIdOrHexString(id)) {
      return res.status(400).json({ message: 'Mã phiếu hỗ trợ không hợp lệ.' });
    }

    const ticket = await SupportTicket.findById(id);
    if (!ticket) {
      return res.status(404).json({ message: 'Không tìm thấy phiếu hỗ trợ.' });
    }

    if (typeof staffReply === 'string' && staffReply.trim()) {
      ticket.staffReply = staffReply.trim();
      ticket.repliedBy = req.staff?.name || 'Nhân viên CSKH';
      ticket.repliedAt = new Date();
    }

    if (['PENDING', 'PROCESSING', 'RESOLVED'].includes(status)) {
      ticket.status = status;
    }

    await ticket.save();

    const payload = { ...ticket.toObject(), id: ticket._id.toString() };
    notifyAllStaff('ticket_updated', { ticket: payload });

    res.json({
      success: true,
      message: 'Đã cập nhật phản hồi phiếu hỗ trợ thành công!',
      ticket: payload,
    });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi phản hồi phiếu hỗ trợ', error: error.message });
  }
};
