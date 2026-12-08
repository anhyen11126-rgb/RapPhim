import { createHash, randomInt } from 'node:crypto';
import mongoose from 'mongoose';
import SupportConversation from '../models/SupportConversation.js';
import {
  registerAuthenticatedUserStream,
  authorizeStream,
  disconnectAuthenticatedUserStreams,
  notifyAuthenticatedUser,
  registerEphemeralGuestStream,
  notifyAllStaff,
} from '../services/supportChatEvents.js';
import { clearMatchingCskhCookie, revokeJwtToken } from '../middleware/cskhChatSecurity.js';

const MAX_MESSAGE_LENGTH = 1000;
const DEFAULT_PAGE_LIMIT = 30;
const MAX_PAGE_LIMIT = 50;
const FIRST_MESSAGE_AUTO_GREETING =
  "Cảm ơn bạn đã liên hệ bộ phận CSKH D'AVENOR! Hệ thống đã tiếp nhận tin nhắn của bạn, mong bạn vui lòng chờ trong giây lát, nhân viên trực sẽ phản hồi bạn ngay nhé!";

/**
 * Làm sạch chuỗi tin nhắn thuần (loại bỏ ký tự điều khiển độc hại, chuẩn hóa xuống dòng)
 */
const sanitizePlainContent = (raw = '') => {
  return String(raw ?? '')
    .replace(/\r\n/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim();
};

/**
 * Chuyển đổi sang DTO tối giản 5 trường bắt buộc (Mục 4.7):
 * TUYỆT ĐỐI không lộ email/ID nhân viên, ghi chú nội bộ hoặc thông tin hệ thống.
 */
export const toCustomerMessageDto = (msg) => ({
  id: String(msg._id || msg.id || ''),
  sender_type: msg.senderRole === 'STAFF' ? 'STAFF' : 'CUSTOMER',
  sender_display_name: msg.senderRole === 'STAFF' ? 'Nhân viên CSKH' : 'Khách',
  content: String(msg.text || ''),
  created_at: new Date(msg.createdAt || Date.now()).toISOString(),
});

const encodeMessageCursor = (msg) => {
  const ts = new Date(msg.createdAt || 0).getTime();
  const id = String(msg._id || msg.id || '');
  return Buffer.from(`${ts}|${id}`, 'utf8').toString('base64url');
};

const decodeMessageCursor = (cursorStr = '') => {
  const raw = String(cursorStr || '').trim();
  if (!raw) return null;

  try {
    const decoded = Buffer.from(raw, 'base64url').toString('utf8');
    const [tsPart, idPart] = decoded.split('|');
    const ts = Number(tsPart);
    if (Number.isFinite(ts) && ts > 0 && idPart) {
      return { ts, id: idPart };
    }
  } catch {
    // Fallback bên dưới nếu truyền ISO date
  }

  const parsedDate = Date.parse(raw);
  if (!Number.isNaN(parsedDate)) {
    return { ts: parsedDate, id: '' };
  }

  if (mongoose.isObjectIdOrHexString(raw)) {
    return { ts: null, id: raw };
  }

  return null;
};

const formatAdminStaffPayload = (doc) => {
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
          id: String(m._id || m.id),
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
  for (let i = 0; i < 5; i++) {
    const code = `CSKH-${randomInt(100000, 999999)}`;
    const exists = await SupportConversation.exists({ conversationCode: code });
    if (!exists) return code;
  }
  return `CSKH-${Date.now().toString().slice(-6)}`;
};

/**
 * Tìm thread CSKH DUY NHẤT thuộc về user đang đăng nhập (owner = req.user.id).
 */
const findOwnerSingleThread = async (userId) => {
  const ownerObjectId = new mongoose.Types.ObjectId(String(userId));
  return SupportConversation.findOne({ userId: ownerObjectId }).sort({ createdAt: 1 });
};

// ============================================================================
// 1. GET /chat/cskh/messages?before=<cursor>&limit=30
// ============================================================================
export const getCskhMessages = async (req, res) => {
  try {
    const rawLimit = Number(req.query.limit);
    const limit = Number.isFinite(rawLimit)
      ? Math.min(MAX_PAGE_LIMIT, Math.max(1, Math.floor(rawLimit)))
      : DEFAULT_PAGE_LIMIT;

    const beforeParam = req.query.before ? String(req.query.before) : '';
    const parsedCursor = beforeParam ? decodeMessageCursor(beforeParam) : null;
    if (beforeParam && !parsedCursor) {
      return res.status(400).json({ message: 'Tham số con trỏ phân trang (before) không hợp lệ.' });
    }

    const conv = await findOwnerSingleThread(req.user.id);
    if (!conv || !Array.isArray(conv.messages) || conv.messages.length === 0) {
      return res.json({
        messages: [],
        next_cursor: null,
        has_more: false,
      });
    }

    // Chỉ lấy tin nhắn giữa Khách và Nhân viên CSKH (loại bỏ hoàn toàn SYSTEM / ghi chú nội bộ)
    const visibleMessages = conv.messages
      .filter((m) => m.senderRole === 'CUSTOMER' || m.senderRole === 'STAFF')
      .sort((a, b) => {
        const diff = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        if (diff !== 0) return diff;
        return String(a._id).localeCompare(String(b._id));
      });

    let eligible = visibleMessages;
    if (parsedCursor) {
      if (parsedCursor.ts !== null) {
        eligible = visibleMessages.filter((m) => {
          const mTs = new Date(m.createdAt).getTime();
          if (mTs < parsedCursor.ts) return true;
          if (mTs === parsedCursor.ts && parsedCursor.id) {
            return String(m._id) < parsedCursor.id;
          }
          return false;
        });
      } else if (parsedCursor.id) {
        const idx = visibleMessages.findIndex((m) => String(m._id) === parsedCursor.id);
        eligible = idx > 0 ? visibleMessages.slice(0, idx) : [];
      }
    }

    const hasMore = eligible.length > limit;
    const pageItems = hasMore ? eligible.slice(eligible.length - limit) : eligible;
    const nextCursor = hasMore && pageItems.length > 0 ? encodeMessageCursor(pageItems[0]) : null;

    return res.json({
      messages: pageItems.map(toCustomerMessageDto),
      status: conv.status,
      updatedAt: conv.updatedAt,
      next_cursor: nextCursor,
      has_more: hasMore,
    });
  } catch (error) {
    return res.status(500).json({ message: 'Không thể tải lịch sử trò chuyện CSKH.' });
  }
};

// ============================================================================
// 2. POST /chat/cskh/messages (Gửi tin nhắn vào thread duy nhất của khách đã đăng nhập)
// ============================================================================
export const postCskhMessage = async (req, res) => {
  try {
    const rawInput = req.body?.content ?? req.body?.text ?? '';
    if (typeof rawInput !== 'string') {
      return res.status(400).json({ message: 'Nội dung tin nhắn không hợp lệ.' });
    }

    const cleanContent = sanitizePlainContent(rawInput);
    if (!cleanContent) {
      return res.status(400).json({ message: 'Vui lòng nhập nội dung tin nhắn.' });
    }
    if (cleanContent.length > MAX_MESSAGE_LENGTH) {
      return res.status(400).json({
        message: `Tin nhắn không được vượt quá ${MAX_MESSAGE_LENGTH} ký tự.`,
      });
    }

    const ownerObjectId = new mongoose.Types.ObjectId(String(req.user.id));
    const now = new Date();
    const aiContext =
      typeof req.body?.ai_context === 'string'
        ? sanitizePlainContent(req.body.ai_context).slice(0, 2000)
        : '';

    let conv = await findOwnerSingleThread(req.user.id);
    let shouldSendAutoWaitReply = false;

    if (!conv) {
      shouldSendAutoWaitReply = true;
      const conversationCode = await generateUniqueConversationCode();
      const autoReplyTime = new Date(now.getTime() + 1);
      conv = new SupportConversation({
        conversationCode,
        userId: ownerObjectId,
        guestTokenHash: '',
        customerName: req.user.name || 'Khách hàng',
        customerEmail: req.user.email || '',
        customerPhone: req.user.phone || '',
        status: 'WAITING',
        unreadByStaff: 1,
        unreadByCustomer: 0,
        customer_last_read_at: autoReplyTime,
        aiContextSummary: aiContext,
        lastMessageText: cleanContent,
        lastMessageSender: 'CUSTOMER',
        lastMessageAt: now,
        messages: [
          {
            senderRole: 'CUSTOMER',
            senderId: req.user.id,
            senderName: req.user.name || 'Khách hàng',
            text: cleanContent,
            createdAt: now,
          },
          {
            senderRole: 'STAFF',
            senderId: 'AUTO_WELCOME',
            senderName: 'Nhân viên CSKH',
            text: FIRST_MESSAGE_AUTO_GREETING,
            createdAt: autoReplyTime,
          },
        ],
      });

      try {
        await conv.save();
      } catch (saveErr) {
        // Nếu có 2 request đồng thời cùng khởi tạo lần đầu, dùng lại đúng thread vừa được tạo
        if (saveErr.code === 11000) {
          conv = await findOwnerSingleThread(req.user.id);
          shouldSendAutoWaitReply = false;
        } else {
          throw saveErr;
        }
      }
    }

    if (conv && !shouldSendAutoWaitReply) {
      const wasEmptyOrResolved =
        !Array.isArray(conv.messages) || conv.messages.length === 0 || conv.status === 'RESOLVED';

      conv.customerName = req.user.name || conv.customerName;
      conv.customerEmail = req.user.email || conv.customerEmail;
      conv.customerPhone = req.user.phone || conv.customerPhone;
      if (aiContext && !conv.aiContextSummary) {
        conv.aiContextSummary = aiContext;
      }
      if (conv.status === 'RESOLVED') {
        conv.status = 'WAITING';
      }

      conv.messages.push({
        senderRole: 'CUSTOMER',
        senderId: req.user.id,
        senderName: req.user.name || 'Khách hàng',
        text: cleanContent,
        createdAt: now,
      });

      if (wasEmptyOrResolved) {
        shouldSendAutoWaitReply = true;
        conv.messages.push({
          senderRole: 'STAFF',
          senderId: 'AUTO_WELCOME',
          senderName: 'Nhân viên CSKH',
          text: FIRST_MESSAGE_AUTO_GREETING,
          createdAt: new Date(now.getTime() + 1),
        });
      }

      conv.unreadByStaff = Number(conv.unreadByStaff || 0) + 1;
      conv.unreadByCustomer = 0;
      conv.customer_last_read_at = new Date(now.getTime() + 1);
      conv.lastMessageText = cleanContent;
      conv.lastMessageSender = 'CUSTOMER';
      conv.lastMessageAt = now;

      await conv.save();
    }

    const customerMsgDoc = shouldSendAutoWaitReply
      ? conv.messages[conv.messages.length - 2]
      : conv.messages[conv.messages.length - 1];
    const autoReplyDoc = shouldSendAutoWaitReply
      ? conv.messages[conv.messages.length - 1]
      : null;

    const dto = toCustomerMessageDto(customerMsgDoc);
    const autoReplyDto = autoReplyDoc ? toCustomerMessageDto(autoReplyDoc) : null;

    // Đẩy realtime sang trang Admin CSKH (giữ nguyên cấu trúc Admin đang dùng)
    notifyAllStaff('conversation_updated', {
      conversation: formatAdminStaffPayload(conv),
    });

    // Đẩy realtime tới đúng kênh riêng của chính user này (nếu khách mở nhiều tab)
    notifyAuthenticatedUser(req.user.id, 'cskh_message', {
      message: dto,
      status: conv.status,
      updatedAt: conv.updatedAt,
      unread_count: 0,
    });
    if (autoReplyDto) {
      notifyAuthenticatedUser(req.user.id, 'cskh_message', {
        message: autoReplyDto,
        unread_count: 0,
      });
    }

    return res.status(201).json({
      message: dto,
      status: conv.status,
      updatedAt: conv.updatedAt,
      ...(autoReplyDto ? { auto_reply: autoReplyDto } : {}),
    });
  } catch (error) {
    return res.status(500).json({ message: 'Không thể gửi tin nhắn lúc này.' });
  }
};

// ============================================================================
// 3. POST /chat/cskh/read (Đánh dấu đã đọc toàn bộ tin của nhân viên)
// ============================================================================
export const markCskhRead = async (req, res) => {
  try {
    const now = new Date();
    const conv = await findOwnerSingleThread(req.user.id);

    if (conv) {
      const hadUnread = Number(conv.unreadByCustomer || 0) > 0;
      conv.unreadByCustomer = 0;
      conv.customer_last_read_at = now;
      await conv.save();

      if (hadUnread) {
        notifyAuthenticatedUser(req.user.id, 'unread_updated', { unread_count: 0 });
      }
    }

    return res.json({
      unread_count: 0,
      read_at: now.toISOString(),
    });
  } catch (error) {
    return res.status(500).json({ message: 'Không thể cập nhật trạng thái đã đọc.' });
  }
};

// ============================================================================
// 4. GET /chat/cskh/unread-count (Lấy số tin chưa đọc của khách đang đăng nhập)
// ============================================================================
export const getCskhUnreadCount = async (req, res) => {
  try {
    const ownerObjectId = new mongoose.Types.ObjectId(String(req.user.id));
    const conv = await SupportConversation.findOne({ userId: ownerObjectId })
      .sort({ createdAt: 1 })
      .select('unreadByCustomer customer_last_read_at')
      .lean();

    return res.json({
      unread_count: Math.max(0, Number(conv?.unreadByCustomer || 0)),
    });
  } catch (error) {
    return res.status(500).json({ message: 'Không thể lấy số tin nhắn chưa đọc.' });
  }
};

// ============================================================================
// 5. GET /chat/cskh/stream (Kênh SSE xác thực bằng Bearer Token / Cookie gắn chặt với req.user.id)
// ============================================================================
export const streamAuthenticatedCskh = async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Connection', 'keep-alive');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  const ownerObjectId = new mongoose.Types.ObjectId(String(req.user.id));
  const conv = await SupportConversation.findOne({ userId: ownerObjectId })
    .sort({ createdAt: 1 })
    .select('unreadByCustomer')
    .lean()
    .catch(() => null);

  if (res.destroyed || res.writableEnded) return;
  const deliver = authorizeStream(req, res);
  if (res.writableEnded) return;
  deliver('connected', { unread_count: Math.max(0, Number(conv?.unreadByCustomer || 0)) });
  registerAuthenticatedUserStream(req.user.id, res);
};

// ============================================================================
// 6. POST /chat/cskh/logout (Thu hồi token, đóng kết nối realtime & xoá cookie HttpOnly)
// ============================================================================
export const logoutCskhSession = async (req, res) => {
  if (req.rawAuthToken) {
    revokeJwtToken(req.rawAuthToken, req.tokenExp);
  }
  if (req.user?.id) {
    disconnectAuthenticatedUserStreams(req.user.id);
  }
  clearMatchingCskhCookie(req, res, req.rawAuthToken);
  return res.json({ logged_out: true });
};

// ============================================================================
// 7. KÊNH TẠM THỜI TRONG BỘ NHỚ CHO KHÁCH CHƯA ĐĂNG NHẬP (KHÔNG CÓ ENDPOINT ĐỌC LỊCH SỬ)
// ============================================================================
const hashEphemeralNonce = (nonce = '') => {
  const clean = String(nonce || '').trim();
  if (clean.length < 16 || clean.length > 128) return '';
  return createHash('sha256').update(`ephemeral_cskh:${clean}`).digest('hex');
};

export const postEphemeralGuestMessage = async (req, res) => {
  try {
    const nonce = req.get('x-ephemeral-session') || '';
    const sessionHash = hashEphemeralNonce(nonce);
    if (!sessionHash) {
      return res.status(400).json({ message: 'Phiên trò chuyện tạm thời không hợp lệ.' });
    }

    const rawInput = req.body?.content ?? req.body?.text ?? '';
    const cleanContent = sanitizePlainContent(rawInput);
    if (!cleanContent || cleanContent.length > MAX_MESSAGE_LENGTH) {
      return res.status(400).json({
        message: `Vui lòng nhập tin nhắn từ 1 đến ${MAX_MESSAGE_LENGTH} ký tự.`,
      });
    }

    const now = new Date();
    let conv = await SupportConversation.findOne({
      userId: null,
      guestTokenHash: sessionHash,
    });

    let shouldSendAutoWaitReply = false;

    if (!conv) {
      shouldSendAutoWaitReply = true;
      const conversationCode = await generateUniqueConversationCode();
      conv = new SupportConversation({
        conversationCode,
        userId: null,
        guestTokenHash: sessionHash,
        customerName: 'Khách vãng lai (Phiên tạm)',
        status: 'WAITING',
        unreadByStaff: 1,
        unreadByCustomer: 0,
        lastMessageText: cleanContent,
        lastMessageSender: 'CUSTOMER',
        lastMessageAt: now,
        messages: [
          {
            senderRole: 'CUSTOMER',
            senderName: 'Khách vãng lai',
            text: cleanContent,
            createdAt: now,
          },
          {
            senderRole: 'STAFF',
            senderId: 'AUTO_WELCOME',
            senderName: 'Nhân viên CSKH',
            text: FIRST_MESSAGE_AUTO_GREETING,
            createdAt: new Date(now.getTime() + 1),
          },
        ],
      });
    } else {
      const wasResolved = conv.status === 'RESOLVED';
      if (wasResolved) conv.status = 'WAITING';
      conv.messages.push({
        senderRole: 'CUSTOMER',
        senderName: 'Khách vãng lai',
        text: cleanContent,
        createdAt: now,
      });
      if (wasResolved) {
        shouldSendAutoWaitReply = true;
        conv.messages.push({
          senderRole: 'STAFF',
          senderId: 'AUTO_WELCOME',
          senderName: 'Nhân viên CSKH',
          text: FIRST_MESSAGE_AUTO_GREETING,
          createdAt: new Date(now.getTime() + 1),
        });
      }
      conv.unreadByStaff = Number(conv.unreadByStaff || 0) + 1;
      conv.lastMessageText = cleanContent;
      conv.lastMessageSender = 'CUSTOMER';
      conv.lastMessageAt = now;
    }

    await conv.save();
    const customerMsgDoc = shouldSendAutoWaitReply
      ? conv.messages[conv.messages.length - 2]
      : conv.messages[conv.messages.length - 1];
    const autoReplyDoc = shouldSendAutoWaitReply
      ? conv.messages[conv.messages.length - 1]
      : null;

    notifyAllStaff('conversation_updated', {
      conversation: formatAdminStaffPayload(conv),
    });

    return res.status(201).json({
      message: toCustomerMessageDto(customerMsgDoc),
      status: conv.status,
      updatedAt: conv.updatedAt,
      ...(autoReplyDoc ? { auto_reply: toCustomerMessageDto(autoReplyDoc) } : {}),
    });
  } catch {
    return res.status(500).json({ message: 'Không thể gửi tin nhắn lúc này.' });
  }
};

export const streamEphemeralGuest = async (req, res) => {
  const nonce = req.get('x-ephemeral-session') || '';
  const sessionHash = hashEphemeralNonce(nonce);
  if (!sessionHash) {
    return res.status(401).json({ message: 'Phiên tạm thời không hợp lệ.' });
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Connection', 'keep-alive');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  // TUYỆT ĐỐI KHÔNG gửi lịch sử cũ — chỉ nhận tin mới phát sinh từ thời điểm mở kết nối
  res.write(`event: connected\n`);
  res.write(`data: ${JSON.stringify({ ephemeral: true })}\n\n`);

  registerEphemeralGuestStream(sessionHash, res);
};
