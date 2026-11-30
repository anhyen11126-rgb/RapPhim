/**
 * Bộ điều phối sự kiện thời gian thực (Server-Sent Events - SSE)
 * - Phía Admin: nhận sự kiện cập nhật danh sách hội thoại (`staffStreams`).
 * - Phía Khách hàng đã đăng nhập: CHỈ cho phép subscribe vào kênh gắn chặt với `userId` lấy từ JWT (`authenticatedUserStreams`).
 * - Phía Khách chưa đăng nhập (chỉ trong phiên bộ nhớ hiện tại): nhận phản hồi trực tiếp qua kênh phiên tạm (`ephemeralGuestStreams`).
 */

// Map userId (từ JWT đã xác thực) -> Set<res>
const authenticatedUserStreams = new Map();

// Map ephemeralSessionHash (chỉ trong RAM cho khách chưa đăng nhập đang mở khung chat) -> Set<res>
const ephemeralGuestStreams = new Map();

// Set<res> cho toàn bộ nhân viên CSKH / Admin đang mở trang trực
const staffStreams = new Set();

const safeWriteSse = (res, eventName, payload) => {
  try {
    res.write(`event: ${eventName}\n`);
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
    return true;
  } catch {
    return false;
  }
};

const attachStreamToMap = (targetMap, key, res) => {
  const strKey = String(key || '');
  if (!strKey) return () => {};

  if (!targetMap.has(strKey)) {
    targetMap.set(strKey, new Set());
  }
  targetMap.get(strKey).add(res);

  const heartbeat = setInterval(() => {
    safeWriteSse(res, 'ping', { ts: Date.now() });
  }, 25000);

  const cleanup = () => {
    clearInterval(heartbeat);
    const group = targetMap.get(strKey);
    if (group) {
      group.delete(res);
      if (group.size === 0) {
        targetMap.delete(strKey);
      }
    }
  };

  res.on('close', cleanup);
  res.on('error', cleanup);
  return cleanup;
};

export const registerAuthenticatedUserStream = (userId, res) => {
  return attachStreamToMap(authenticatedUserStreams, userId, res);
};

export const disconnectAuthenticatedUserStreams = (userId) => {
  const strKey = String(userId || '');
  const group = authenticatedUserStreams.get(strKey);
  if (!group) return;
  for (const res of group) {
    try {
      safeWriteSse(res, 'session_revoked', { reason: 'LOGGED_OUT' });
      res.end();
    } catch {
      // ignore
    }
  }
  authenticatedUserStreams.delete(strKey);
};

export const notifyAuthenticatedUser = (userId, eventName, payload) => {
  const strKey = String(userId || '');
  if (!strKey) return;
  const group = authenticatedUserStreams.get(strKey);
  if (!group || group.size === 0) return;

  for (const res of group) {
    const ok = safeWriteSse(res, eventName, payload);
    if (!ok) group.delete(res);
  }
};

export const registerEphemeralGuestStream = (guestHash, res) => {
  return attachStreamToMap(ephemeralGuestStreams, guestHash, res);
};

export const notifyEphemeralGuest = (guestHash, eventName, payload) => {
  const strKey = String(guestHash || '');
  if (!strKey) return;
  const group = ephemeralGuestStreams.get(strKey);
  if (!group || group.size === 0) return;

  for (const res of group) {
    const ok = safeWriteSse(res, eventName, payload);
    if (!ok) group.delete(res);
  }
};

// Giữ tương thích ngược cho Admin controller gọi khi nhân viên phản hồi
export const registerCustomerStream = (conversationId, res) => {
  return attachStreamToMap(ephemeralGuestStreams, `conv:${conversationId}`, res);
};

export const notifyCustomerConversation = (conversationId, eventName, payload) => {
  const conv = payload?.conversation;
  if (!conv) return;

  const latestRawMsg = Array.isArray(conv.messages) && conv.messages.length > 0
    ? conv.messages[conv.messages.length - 1]
    : null;

  // Chỉ phát ra DTO tối giản 5 trường (loại bỏ hoàn toàn SYSTEM, email/ID nhân viên, aiContextSummary)
  const sanitizedLatestMessage =
    latestRawMsg && (latestRawMsg.senderRole === 'CUSTOMER' || latestRawMsg.senderRole === 'STAFF')
      ? {
          id: String(latestRawMsg.id || latestRawMsg._id || ''),
          sender_type: latestRawMsg.senderRole,
          sender_display_name:
            latestRawMsg.senderRole === 'STAFF' ? 'Nhân viên CSKH' : 'Khách',
          content: String(latestRawMsg.text || ''),
          created_at: new Date(latestRawMsg.createdAt || Date.now()).toISOString(),
        }
      : null;

  const safeEventPayload = {
    unread_count: Number(conv.unreadByCustomer || 0),
    message: sanitizedLatestMessage,
  };

  if (conv.userId) {
    notifyAuthenticatedUser(conv.userId, 'cskh_message', safeEventPayload);
  }
  if (conv.guestSessionHash) {
    notifyEphemeralGuest(conv.guestSessionHash, 'cskh_message', safeEventPayload);
  }
};

export const registerStaffStream = (res) => {
  staffStreams.add(res);

  const heartbeat = setInterval(() => {
    safeWriteSse(res, 'ping', { ts: Date.now() });
  }, 25000);

  const cleanup = () => {
    clearInterval(heartbeat);
    staffStreams.delete(res);
  };

  res.on('close', cleanup);
  res.on('error', cleanup);
  return cleanup;
};

export const notifyAllStaff = (eventName, payload) => {
  if (staffStreams.size === 0) return;
  for (const res of staffStreams) {
    const ok = safeWriteSse(res, eventName, payload);
    if (!ok) staffStreams.delete(res);
  }
};
