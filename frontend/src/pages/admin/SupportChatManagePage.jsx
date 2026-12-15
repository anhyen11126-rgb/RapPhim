import React, { useState, useEffect, useRef, useCallback, useSyncExternalStore } from 'react';
import {
  Headphones,
  Send,
  CheckCircle2,
  RotateCcw,
  UserCheck,
  Search,
  MessageSquare,
  FileText,
  Sparkles,
  Clock,
  Mail,
  Phone,
} from 'lucide-react';
import SidebarAdmin from '../../components/admin/SidebarAdmin';
import TopbarAdmin from '../../components/admin/TopbarAdmin';
import ChatCustomerAvatar from '../../components/chat/ChatCustomerAvatar';
import api from '../../services/api';

const QUICK_STAFF_REPLIES = [
  "Xin chào bạn! Mình là chuyên viên CSKH D'AVENOR Thanh Khê Plaza, mình có thể hỗ trợ gì cho bạn ạ?",
  'Bạn vui lòng cho mình xin Mã đặt vé (VD: DAV-...) hoặc Số điện thoại đặt vé để mình kiểm tra ngay nhé!',
  'Mình đã kiểm tra trên hệ thống và xử lý xong yêu cầu của bạn. Bạn kiểm tra lại giúp mình nhé!',
  "Cảm ơn bạn đã liên hệ D'AVENOR CINEMA! Chúc bạn có trải nghiệm xem phim thật tuyệt vời tại rạp nhé!",
];

const STATUS_META = {
  WAITING: {
    label: 'Chờ tiếp nhận',
    cls: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
    dot: 'bg-amber-400 animate-pulse',
  },
  ACTIVE: {
    label: 'Đang hỗ trợ',
    cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
    dot: 'bg-emerald-400',
  },
  RESOLVED: {
    label: 'Đã hoàn tất',
    cls: 'bg-slate-700/50 text-slate-300 border-slate-600/60',
    dot: 'bg-slate-400',
  },
};

const TICKET_STATUS_META = {
  PENDING: { label: 'Chờ xử lý', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' },
  PROCESSING: { label: 'Đang xử lý', cls: 'bg-sky-500/15 text-sky-300 border-sky-500/30' },
  RESOLVED: { label: 'Đã phản hồi', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' },
};

const formatTimeShort = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const sameDay =
    d.getDate() === now.getDate() &&
    d.getMonth() === now.getMonth() &&
    d.getFullYear() === now.getFullYear();
  return sameDay
    ? d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
};

const SupportChatManagePage = () => {
  const [mainTab, setMainTab] = useState('LIVE_CHAT'); // 'LIVE_CHAT' | 'TICKETS'

  // Live Chat States
  const [conversations, setConversations] = useState([]);
  const [stats, setStats] = useState({
    waiting: 0,
    active: 0,
    resolved: 0,
    unreadConversations: 0,
  });
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [selectedConv, setSelectedConv] = useState(null);
  const [replyText, setReplyText] = useState('');
  const [sendingReply, setSendingReply] = useState(false);
  const [loadingList, setLoadingList] = useState(true);
  const [showAiContext, setShowAiContext] = useState(false);
  const [customerAvatar, setCustomerAvatar] = useState(null);

  // Support Form Tickets States
  const [tickets, setTickets] = useState([]);
  const [ticketFilter, setTicketFilter] = useState('ALL');
  const [selectedTicket, setSelectedTicket] = useState(null);
  const [ticketReplyText, setTicketReplyText] = useState('');
  const [savingTicket, setSavingTicket] = useState(false);

  const messagesBoxRef = useRef(null);
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;
  const refreshAvatarRef = useRef(null);
  const avatarConversationId = selectedConv?.id;
  const avatarCustomerId = selectedConv?.userId;
  const activeCustomerAvatar = customerAvatar?.id === avatarConversationId &&
    customerAvatar?.userId === avatarCustomerId ? customerAvatar?.avatar : '';

  useEffect(() => {
    if (!avatarConversationId || !avatarCustomerId) return;
    let request;
    function refresh(userId) {
      if (userId && userId !== avatarCustomerId) return;
      request?.abort();
      const current = new AbortController();
      request = current;
      api.get(`/support/admin/conversations/${encodeURIComponent(avatarConversationId)}/avatar`, { signal: current.signal })
        .then(({ data }) => {
          if (!current.signal.aborted) {
            setCustomerAvatar(previous => (
              previous?.id === avatarConversationId && previous.userId === avatarCustomerId && previous.avatar === data.avatar
                ? previous : { id: avatarConversationId, userId: avatarCustomerId, avatar: data.avatar }
            ));
          }
        })
        .catch(() => { /* Temporary network errors preserve the current appearance. */ });
    }
    refreshAvatarRef.current = refresh;
    refresh();
    return () => {
      refreshAvatarRef.current = null;
      request?.abort();
    };
  }, [avatarConversationId, avatarCustomerId]);

  const scrollChatToBottom = useCallback(() => {
    if (messagesBoxRef.current) {
      messagesBoxRef.current.scrollTo({
        top: messagesBoxRef.current.scrollHeight,
        behavior: 'smooth',
      });
    }
  }, []);

  const fetchConversations = useCallback(
    async (silent = false) => {
      try {
        if (!silent) setLoadingList(true);
        const res = await api.get('/support/admin/conversations', {
          params: {
            status: statusFilter,
            search: searchQuery.trim() || undefined,
          },
        });
        if (res.data) {
          const list = Array.isArray(res.data.conversations) ? res.data.conversations : [];
          setConversations(list);
          if (res.data.stats) setStats(res.data.stats);
          window.dispatchEvent(new Event('cskhSummaryChanged'));

          if (selectedIdRef.current) {
            const updatedCurrent = list.find((c) => c.id === selectedIdRef.current);
            if (updatedCurrent) {
              setSelectedConv(updatedCurrent);
            }
          } else if (list.length > 0 && !selectedIdRef.current) {
            setSelectedId(list[0].id);
            setSelectedConv(list[0]);
          }
        }
      } catch (err) {
        console.error('Lỗi tải danh sách chat CSKH:', err);
      } finally {
        if (!silent) setLoadingList(false);
      }
    },
    [statusFilter, searchQuery]
  );

  const fetchTickets = useCallback(async () => {
    try {
      const res = await api.get('/support/admin/tickets', {
        params: { status: ticketFilter },
      });
      if (res.data?.tickets) {
        setTickets(res.data.tickets);
      }
    } catch (err) {
      console.error('Lỗi tải danh sách phiếu hỗ trợ:', err);
    }
  }, [ticketFilter]);

  useEffect(() => {
    fetchConversations();
  }, [fetchConversations]);

  useEffect(() => {
    if (mainTab === 'TICKETS') {
      fetchTickets();
    }
  }, [mainTab, fetchTickets]);

  // Mở chi tiết 1 cuộc trò chuyện & đánh dấu đã đọc bên phía nhân viên
  const handleSelectConversation = async (conv) => {
    setSelectedId(conv.id);
    setSelectedConv(conv);
    setShowAiContext(false);

    if (conv.unreadByStaff > 0) {
      try {
        const res = await api.get(`/support/admin/conversations/${conv.id}`);
        if (res.data?.conversation) {
          setSelectedConv(res.data.conversation);
          setConversations((prev) =>
            prev.map((item) => (item.id === conv.id ? res.data.conversation : item))
          );
          window.dispatchEvent(new Event('cskhSummaryChanged'));
        }
      } catch {
        // Bỏ qua lỗi mạng tạm thời
      }
    }
  };

  // Kết nối luồng SSE thời gian thực cho Nhân viên CSKH + đồng bộ dự phòng 5s
  useEffect(() => {
    const controller = new AbortController();
    let reconnectTimer;

    function handleEvent(event, payload) {
      if (event === 'customer_avatar_changed') {
        try { refreshAvatarRef.current?.(JSON.parse(payload).userId); } catch { /* Invalid frame. */ }
        return;
      }
      if (event === 'conversation_updated') {
        try {
          const data = JSON.parse(payload || '{}');
          const updated = data.conversation;
          if (!updated) return;

          setConversations((prev) => {
            const exists = prev.some((c) => c.id === updated.id);
            const next = exists
              ? prev.map((c) => (c.id === updated.id ? updated : c))
              : [updated, ...prev];
            return [...next].sort(
              (a, b) => new Date(b.lastMessageAt || 0) - new Date(a.lastMessageAt || 0)
            );
          });

          if (selectedIdRef.current === updated.id) {
            setSelectedConv(updated);
            if (updated.unreadByStaff > 0) {
              api.get(`/support/admin/conversations/${updated.id}`).catch(() => {});
            }
          }
          fetchConversations(true);
        } catch {
          // Bỏ qua lỗi parse
        }
      }

      if (event === 'ticket_updated') {
        fetchTickets();
        window.dispatchEvent(new Event('cskhSummaryChanged'));
      }
    }

    async function connect() {
      const token = localStorage.getItem('token') || sessionStorage.getItem('token');
      if (!token || controller.signal.aborted) return;
      const current = () => !controller.signal.aborted && readToken() === token;
      let terminal = false;
      try {
        const response = await fetch(api.defaults.baseURL + '/support/admin/chat/stream', {
          headers: { Accept: 'text/event-stream', Authorization: 'Bearer ' + token },
          credentials: 'omit', signal: controller.signal,
        });
        terminal = [401, 403].includes(response.status);
        if (!response.ok || !response.body) return;
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let pending = '';
        try {
          while (current()) {
            const { value, done } = await reader.read();
            if (done || !current()) break;
            pending += decoder.decode(value, { stream: true });
            const frames = pending.split(/\r?\n\r?\n/);
            pending = frames.pop();
            for (const frame of frames) {
              const lines = frame.split(/\r?\n/);
              const event = lines.find((line) => line.startsWith('event:'))?.slice(6).trim();
              const data = lines.filter((line) => line.startsWith('data:'))
                .map((line) => line.slice(5).replace(/^ /, '')).join('\n');
              handleEvent(event, data);
            }
          }
        } finally {
          reader.releaseLock();
        }
      } catch {
        // Polling remains available during a stream outage.
      } finally {
        if (!terminal && current()) reconnectTimer = setTimeout(connect, 3000);
      }
    }

    connect();
    const fallbackInterval = setInterval(() => {
      fetchConversations(true);
      refreshAvatarRef.current?.();
    }, 5000);

    return () => {
      controller.abort();
      clearTimeout(reconnectTimer);
      clearInterval(fallbackInterval);
    };
  }, [fetchConversations, fetchTickets]);

  useEffect(() => {
    scrollChatToBottom();
  }, [selectedConv?.messages?.length, selectedId, scrollChatToBottom]);

  // Nhân viên bấm Tiếp nhận cuộc trò chuyện
  const handleClaimConversation = async () => {
    if (!selectedConv) return;
    try {
      const res = await api.post(`/support/admin/conversations/${selectedConv.id}/claim`);
      if (res.data?.conversation) {
        setSelectedConv(res.data.conversation);
        fetchConversations(true);
      }
    } catch (err) {
      alert('Không thể tiếp nhận cuộc trò chuyện: ' + (err.response?.data?.message || err.message));
    }
  };

  // Nhân viên gửi tin nhắn phản hồi trực tiếp cho khách hàng
  const handleSendReply = async (e, presetText = null) => {
    if (e) e.preventDefault();
    const textToSend = (presetText ?? replyText).trim();
    if (!textToSend || !selectedConv || sendingReply) return;

    try {
      setSendingReply(true);
      if (!presetText) setReplyText('');
      const res = await api.post(`/support/admin/conversations/${selectedConv.id}/reply`, {
        text: textToSend,
      });
      if (res.data?.conversation) {
        setSelectedConv(res.data.conversation);
        setConversations((prev) =>
          prev.map((c) => (c.id === selectedConv.id ? res.data.conversation : c))
        );
        fetchConversations(true);
      }
    } catch (err) {
      alert('Lỗi gửi tin nhắn phản hồi: ' + (err.response?.data?.message || err.message));
    } finally {
      setSendingReply(false);
    }
  };

  // Đổi trạng thái Hoàn tất / Mở lại phiên
  const handleChangeStatus = async (nextStatus) => {
    if (!selectedConv) return;
    try {
      const res = await api.put(`/support/admin/conversations/${selectedConv.id}/status`, {
        status: nextStatus,
      });
      if (res.data?.conversation) {
        setSelectedConv(res.data.conversation);
        fetchConversations(true);
      }
    } catch (err) {
      alert('Không thể cập nhật trạng thái: ' + (err.response?.data?.message || err.message));
    }
  };

  // Phản hồi phiếu hỗ trợ từ trang /support
  const handleSaveTicketReply = async (e) => {
    e.preventDefault();
    if (!selectedTicket || savingTicket) return;
    try {
      setSavingTicket(true);
      const res = await api.put(`/support/admin/tickets/${selectedTicket.id}/reply`, {
        staffReply: ticketReplyText,
        status: 'RESOLVED',
      });
      if (res.data?.ticket) {
        setSelectedTicket(res.data.ticket);
        fetchTickets();
        window.dispatchEvent(new Event('cskhSummaryChanged'));
      }
    } catch (err) {
      alert('Lỗi lưu phản hồi phiếu: ' + (err.response?.data?.message || err.message));
    } finally {
      setSavingTicket(false);
    }
  };

  return (
    <div className="flex min-h-screen bg-slate-950 text-white">
      <SidebarAdmin />
      <div className="flex-1 flex flex-col min-w-0 h-screen overflow-hidden">
        <TopbarAdmin />

        <main className="p-4 sm:p-6 flex-1 flex flex-col min-h-0 gap-4 overflow-hidden">
          {/* Header & Thống kê nhanh */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 shrink-0">
            <div>
              <h1 className="text-xl sm:text-2xl font-black flex items-center gap-2.5">
                <Headphones className="text-cyan-400" size={24} />
                <span>Trung Tâm Trực Tuyến CSKH & Phản Hồi Khách Hàng</span>
              </h1>
              <p className="text-xs text-slate-400 mt-0.5">
                Nhận tin nhắn trực tiếp từ cửa sổ Chat của khách hàng và phản hồi hai chiều theo thời gian thực.
              </p>
            </div>

            {/* Chuyển đổi giữa Chat trực tiếp & Phiếu hỗ trợ */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setMainTab('LIVE_CHAT')}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 border transition-all cursor-pointer ${
                  mainTab === 'LIVE_CHAT'
                    ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/50 shadow-lg shadow-cyan-500/10'
                    : 'bg-slate-900 text-slate-400 hover:text-white border-slate-800'
                }`}
              >
                <MessageSquare size={15} />
                <span>Chat trực tiếp CSKH</span>
                {stats.unreadConversations > 0 && (
                  <span className="px-1.5 py-0.5 text-[10px] font-black rounded-full bg-rose-500 text-white">
                    {stats.unreadConversations}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setMainTab('TICKETS')}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 border transition-all cursor-pointer ${
                  mainTab === 'TICKETS'
                    ? 'bg-violet-500/20 text-violet-200 border-violet-400/50 shadow-lg shadow-violet-500/10'
                    : 'bg-slate-900 text-slate-400 hover:text-white border-slate-800'
                }`}
              >
                <FileText size={15} />
                <span>Phiếu yêu cầu hỗ trợ (/support)</span>
              </button>
            </div>
          </div>

          {/* ==================== TAB 1: LIVE CHAT 2 CHIỀU CSKH ==================== */}
          {mainTab === 'LIVE_CHAT' && (
            <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-4 min-h-0 overflow-hidden">
              {/* CỘT TRÁI (4 cols): DANH SÁCH HỘI THOẠI KHÁCH HÀNG */}
              <div className="lg:col-span-4 bg-slate-900/95 border border-slate-800 rounded-2xl flex flex-col min-h-0 overflow-hidden">
                {/* Bộ lọc trạng thái & ô tìm kiếm */}
                <div className="p-3.5 border-b border-slate-800 space-y-2.5 shrink-0">
                  <div className="grid grid-cols-4 gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800 text-[11px] font-bold">
                    {[
                      { key: 'ALL', label: 'Tất cả' },
                      { key: 'WAITING', label: `Chờ (${stats.waiting || 0})` },
                      { key: 'ACTIVE', label: `Đang chat (${stats.active || 0})` },
                      { key: 'RESOLVED', label: `Đã xong` },
                    ].map((f) => (
                      <button
                        key={f.key}
                        type="button"
                        onClick={() => setStatusFilter(f.key)}
                        className={`py-1.5 px-1.5 rounded-lg truncate transition-all cursor-pointer ${
                          statusFilter === f.key
                            ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>

                  <div className="relative">
                    <Search
                      size={14}
                      className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500"
                    />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Tìm tên khách, SĐT, email, mã CSKH..."
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-8 pr-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500/50"
                    />
                  </div>
                </div>

                {/* Danh sách phiên chat */}
                <div className="flex-1 overflow-y-auto divide-y divide-slate-800/70">
                  {loadingList ? (
                    <div className="p-8 text-center text-xs text-slate-400">
                      Đang tải danh sách tin nhắn khách hàng...
                    </div>
                  ) : conversations.length === 0 ? (
                    <div className="p-8 text-center space-y-2">
                      <div className="text-2xl">🎧</div>
                      <p className="text-xs font-semibold text-slate-300">
                        Chưa có cuộc trò chuyện nào trong mục này
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Khi khách hàng nhắn tin ở tab "Nhân viên CSKH" ngoài trang chủ, tin nhắn sẽ hiện ngay tại đây.
                      </p>
                    </div>
                  ) : (
                    conversations.map((conv) => {
                      const isSelected = selectedConv?.id === conv.id;
                      const stMeta = STATUS_META[conv.status] || STATUS_META.WAITING;
                      return (
                        <button
                          key={conv.id}
                          type="button"
                          onClick={() => handleSelectConversation(conv)}
                          className={`w-full text-left p-3.5 transition-all flex items-start gap-3 cursor-pointer ${
                            isSelected
                              ? 'bg-cyan-500/10 border-l-2 border-l-cyan-400'
                              : 'hover:bg-slate-800/50'
                          }`}
                        >
                          <div className="relative w-9 h-9 rounded-full bg-gradient-to-br from-cyan-500/25 to-violet-500/25 border border-cyan-400/30 flex items-center justify-center text-xs font-black text-cyan-200 shrink-0 mt-0.5">
                            {(conv.customerName || 'K')[0].toUpperCase()}
                            <span
                              className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-slate-900 ${stMeta.dot}`}
                            />
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-extrabold text-white truncate">
                                {conv.customerName}
                              </span>
                              <span className="text-[10px] text-slate-500 shrink-0">
                                {formatTimeShort(conv.lastMessageAt)}
                              </span>
                            </div>

                            <div className="flex items-center gap-1.5 mt-0.5">
                              <span className="text-[10px] font-mono text-slate-400">
                                {conv.conversationCode}
                              </span>
                              <span
                                className={`text-[9px] font-bold px-1.5 py-0.2 rounded border ${stMeta.cls}`}
                              >
                                {stMeta.label}
                              </span>
                              {conv.isMember && (
                                <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-violet-500/15 text-violet-300 border border-violet-500/30">
                                  Thành viên
                                </span>
                              )}
                            </div>

                            <div className="flex items-center justify-between gap-2 mt-1.5">
                              <p
                                className={`text-xs truncate ${
                                  conv.unreadByStaff > 0
                                    ? 'font-bold text-white'
                                    : 'text-slate-400'
                                }`}
                              >
                                {conv.lastMessageSender === 'STAFF' ? 'Bạn: ' : ''}
                                {conv.lastMessageText || 'Đã mở phiên hỗ trợ'}
                              </p>
                              {conv.unreadByStaff > 0 && (
                                <span className="shrink-0 min-w-5 h-5 px-1.5 rounded-full bg-rose-500 text-white text-[10px] font-black flex items-center justify-center">
                                  {conv.unreadByStaff}
                                </span>
                              )}
                            </div>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              {/* CỘT PHẢI (8 cols): KHUNG CHAT PHẢN HỒI TRỰC TIẾP VỚI KHÁCH */}
              <div className="lg:col-span-8 bg-slate-900/95 border border-slate-800 rounded-2xl flex flex-col min-h-0 overflow-hidden">
                {!selectedConv ? (
                  <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-slate-400 space-y-2">
                    <Headphones size={38} className="text-slate-600" />
                    <p className="text-sm font-bold text-slate-300">
                      Chọn một cuộc trò chuyện ở cột bên trái để bắt đầu phản hồi khách hàng
                    </p>
                  </div>
                ) : (
                  <>
                    {/* Thanh tiêu đề thông tin khách hàng & nút thao tác */}
                    <div className="px-4 py-3 border-b border-slate-800 bg-slate-900 flex flex-wrap items-center justify-between gap-3 shrink-0">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-sm font-black text-white">
                            {selectedConv.customerName}
                          </h2>
                          <span className="text-[11px] font-mono text-cyan-300 bg-cyan-500/10 border border-cyan-500/25 px-2 py-0.5 rounded">
                            {selectedConv.conversationCode}
                          </span>
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                              (STATUS_META[selectedConv.status] || STATUS_META.WAITING).cls
                            }`}
                          >
                            {(STATUS_META[selectedConv.status] || STATUS_META.WAITING).label}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400 mt-1">
                          {selectedConv.customerEmail && (
                            <span className="inline-flex items-center gap-1">
                              <Mail size={12} className="text-slate-500" />
                              {selectedConv.customerEmail}
                            </span>
                          )}
                          {selectedConv.customerPhone && (
                            <span className="inline-flex items-center gap-1">
                              <Phone size={12} className="text-slate-500" />
                              {selectedConv.customerPhone}
                            </span>
                          )}
                          {selectedConv.assignedStaffName && (
                            <span className="text-emerald-400 font-semibold">
                              • Phụ trách: {selectedConv.assignedStaffName}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        {selectedConv.aiContextSummary && (
                          <button
                            type="button"
                            onClick={() => setShowAiContext((v) => !v)}
                            className="px-2.5 py-1.5 rounded-xl text-xs font-bold bg-violet-500/15 hover:bg-violet-500/25 text-violet-300 border border-violet-500/30 flex items-center gap-1.5 cursor-pointer"
                          >
                            <Sparkles size={13} />
                            <span>{showAiContext ? 'Ẩn ngữ cảnh AI' : 'Xem ngữ cảnh AI'}</span>
                          </button>
                        )}

                        {selectedConv.status === 'WAITING' && (
                          <button
                            type="button"
                            onClick={handleClaimConversation}
                            className="px-3 py-1.5 rounded-xl text-xs font-bold bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-400/40 flex items-center gap-1.5 cursor-pointer"
                          >
                            <UserCheck size={14} />
                            <span>Tiếp nhận ngay</span>
                          </button>
                        )}

                        {selectedConv.status !== 'RESOLVED' ? (
                          <button
                            type="button"
                            onClick={() => handleChangeStatus('RESOLVED')}
                            className="px-3 py-1.5 rounded-xl text-xs font-bold bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/35 flex items-center gap-1.5 cursor-pointer"
                          >
                            <CheckCircle2 size={14} />
                            <span>Hoàn tất</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleChangeStatus('ACTIVE')}
                            className="px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 flex items-center gap-1.5 cursor-pointer"
                          >
                            <RotateCcw size={14} />
                            <span>Mở lại phiên</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Khung tóm tắt lịch sử chat với AI trước khi chuyển sang CSKH (nếu có) */}
                    {showAiContext && selectedConv.aiContextSummary && (
                      <div className="px-4 py-2.5 bg-violet-950/35 border-b border-violet-500/25 text-xs text-violet-200 max-h-32 overflow-y-auto shrink-0">
                        <div className="font-bold text-violet-300 mb-1">
                          🤖 Nội dung khách vừa trao đổi với Trợ lý AI trước đó:
                        </div>
                        <div className="whitespace-pre-line text-[11px] text-slate-300 leading-relaxed">
                          {selectedConv.aiContextSummary}
                        </div>
                      </div>
                    )}

                    {/* Danh sách tin nhắn hai chiều */}
                    <div
                      ref={messagesBoxRef}
                      className="flex-1 p-4 overflow-y-auto space-y-3 bg-slate-950/60"
                    >
                      {(selectedConv.messages || []).map((msg) => {
                        if (msg.senderRole === 'SYSTEM') {
                          return (
                            <div key={msg.id} className="text-center my-1">
                              <span className="inline-block text-[11px] text-slate-400 bg-slate-900/90 border border-slate-800 px-3 py-1 rounded-full">
                                {msg.text}
                              </span>
                            </div>
                          );
                        }

                        const isStaff = msg.senderRole === 'STAFF';
                        return (
                          <div
                            key={msg.id}
                            className={`flex items-end gap-2 ${
                              isStaff ? 'justify-end' : 'justify-start'
                            }`}
                          >
                            {msg.senderRole === 'CUSTOMER' && (
                              <ChatCustomerAvatar staffView avatar={selectedConv.userId &&
                                (!msg.senderId || msg.senderId === selectedConv.userId) ? activeCustomerAvatar : ''} />
                            )}

                            <div className="max-w-[75%]">
                              <div
                                className={`text-[10px] text-slate-400 mb-0.5 ${
                                  isStaff ? 'text-right' : 'text-left'
                                }`}
                              >
                                {isStaff
                                  ? `🎧 ${msg.senderName || 'Nhân viên CSKH'}`
                                  : `👤 ${msg.senderName || selectedConv.customerName}`}{' '}
                                • {formatTimeShort(msg.createdAt)}
                              </div>

                              <div
                                className={`px-3.5 py-2.5 rounded-2xl text-xs sm:text-[13px] whitespace-pre-line leading-relaxed shadow ${
                                  isStaff
                                    ? 'bg-gradient-to-r from-cyan-500 to-blue-600 text-white font-medium rounded-br-xs'
                                    : 'bg-slate-800/95 border border-slate-700 text-slate-100 rounded-bl-xs'
                                }`}
                              >
                                {msg.text}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Hàng câu trả lời nhanh 1 chạm + Khung nhập phản hồi của Nhân viên CSKH */}
                    <div className="p-3 bg-slate-900 border-t border-slate-800 space-y-2 shrink-0">
                      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 custom-scrollbar">
                        <span className="text-[10px] font-bold text-slate-500 shrink-0">
                          Mẫu nhanh:
                        </span>
                        {QUICK_STAFF_REPLIES.map((sample, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => setReplyText(sample)}
                            className="text-[11px] bg-slate-950 hover:bg-slate-800 text-slate-300 hover:text-cyan-300 border border-slate-800 px-2.5 py-1 rounded-lg truncate max-w-[240px] shrink-0 transition-colors cursor-pointer"
                            title={sample}
                          >
                            {sample}
                          </button>
                        ))}
                      </div>

                      <form onSubmit={handleSendReply} className="flex items-center gap-2">
                        <input
                          type="text"
                          value={replyText}
                          onChange={(e) => setReplyText(e.target.value)}
                          placeholder={`Nhập phản hồi gửi trực tiếp tới ${selectedConv.customerName}... (Nhấn Enter để gửi)`}
                          className="flex-1 bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
                        />
                        <button
                          type="submit"
                          disabled={sendingReply || !replyText.trim()}
                          className="bg-gradient-to-r from-cyan-500 to-blue-600 hover:brightness-110 disabled:opacity-40 text-white font-bold px-4 py-2.5 rounded-xl text-xs sm:text-sm flex items-center gap-1.5 shadow-lg shadow-cyan-500/20 cursor-pointer shrink-0"
                        >
                          <Send size={15} />
                          <span>{sendingReply ? 'Đang gửi...' : 'Gửi phản hồi'}</span>
                        </button>
                      </form>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          {/* ==================== TAB 2: QUẢN LÝ & PHẢN HỒI PHIẾU HỖ TRỢ (/support) ==================== */}
          {mainTab === 'TICKETS' && (
            <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-4 min-h-0 overflow-hidden">
              <div className="lg:col-span-5 bg-slate-900 border border-slate-800 rounded-2xl flex flex-col min-h-0 overflow-hidden">
                <div className="p-3.5 border-b border-slate-800 flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-300">Danh sách phiếu hỗ trợ</span>
                  <div className="flex gap-1">
                    {['ALL', ...Object.keys(TICKET_STATUS_META)].map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setTicketFilter(st)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                          ticketFilter === st
                            ? 'bg-violet-500/20 text-violet-300 border border-violet-500/35'
                            : 'bg-slate-950 text-slate-400'
                        }`}
                      >
                        {TICKET_STATUS_META[st]?.label || 'Tất cả'}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto divide-y divide-slate-800">
                  {tickets.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500">
                      Chưa có phiếu yêu cầu hỗ trợ nào.
                    </div>
                  ) : (
                    tickets.map((tk) => {
                      const badge = TICKET_STATUS_META[tk.status] || TICKET_STATUS_META.PENDING;
                      return (
                        <button
                          key={tk.id}
                          type="button"
                          onClick={() => {
                            setSelectedTicket(tk);
                            setTicketReplyText(tk.staffReply || '');
                          }}
                          className={`w-full text-left p-3.5 hover:bg-slate-800/50 transition-colors cursor-pointer ${
                            selectedTicket?.id === tk.id ? 'bg-violet-500/10 border-l-2 border-l-violet-400' : ''
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-white">{tk.fullName}</span>
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded border ${badge.cls}`}>
                              {badge.label}
                            </span>
                          </div>
                          <div className="text-[11px] text-violet-300 font-mono mt-0.5">
                            #{tk.ticketCode} • {tk.category}
                          </div>
                          <p className="text-xs text-slate-400 line-clamp-2 mt-1">{tk.content}</p>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="lg:col-span-7 bg-slate-900 border border-slate-800 rounded-2xl p-5 overflow-y-auto">
                {!selectedTicket ? (
                  <div className="h-full flex flex-col items-center justify-center text-slate-500 text-xs gap-2">
                    <Clock size={30} />
                    <span>Chọn một phiếu hỗ trợ bên trái để xem chi tiết và ghi phản hồi</span>
                  </div>
                ) : (
                  <form onSubmit={handleSaveTicketReply} className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                      <div>
                        <h3 className="text-base font-black text-white">
                          Phiếu #{selectedTicket.ticketCode}
                        </h3>
                        <p className="text-xs text-slate-400 mt-0.5">
                          Khách hàng: <strong className="text-white">{selectedTicket.fullName}</strong> • Liên hệ:{' '}
                          <strong className="text-cyan-300">{selectedTicket.contact}</strong>
                          {selectedTicket.bookingCode ? ` • Mã vé: ${selectedTicket.bookingCode}` : ''}
                        </p>
                      </div>
                      <span className="text-xs text-slate-400">
                        {formatTimeShort(selectedTicket.createdAt)}
                      </span>
                    </div>

                    <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-1">
                      <span className="text-[11px] font-bold text-slate-400 uppercase">
                        Nội dung yêu cầu ({selectedTicket.category}):
                      </span>
                      <p className="text-xs sm:text-sm text-slate-200 whitespace-pre-line leading-relaxed">
                        {selectedTicket.content}
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-slate-300 block">
                        Nội dung phản hồi của Nhân viên CSKH (khách có thể tra cứu trực tiếp theo mã phiếu):
                      </label>
                      <textarea
                        rows={4}
                        value={ticketReplyText}
                        onChange={(e) => setTicketReplyText(e.target.value)}
                        placeholder="Nhập hướng giải quyết / kết quả xử lý cho khách hàng..."
                        className="w-full bg-slate-950 border border-slate-700 rounded-xl p-3 text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-none focus:border-violet-400"
                      />
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={savingTicket || !ticketReplyText.trim()}
                        className="bg-violet-600 hover:bg-violet-500 disabled:opacity-40 text-white font-bold px-5 py-2.5 rounded-xl text-xs sm:text-sm cursor-pointer"
                      >
                        {savingTicket ? 'Đang lưu...' : '✔ Gửi phản hồi & Đánh dấu Hoàn tất'}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
};

const readToken = () => localStorage.getItem('token') || sessionStorage.getItem('token') || '';
const subscribe = listener => {
  window.addEventListener('storage', listener);
  window.addEventListener('authChange', listener);
  return () => {
    window.removeEventListener('storage', listener);
    window.removeEventListener('authChange', listener);
  };
};
export default function StaffSupport() {
  const token = useSyncExternalStore(subscribe, readToken);
  return <SupportChatManagePage key={token} />;
}
