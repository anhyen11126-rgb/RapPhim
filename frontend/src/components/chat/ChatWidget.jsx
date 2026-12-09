import React, { useState, useRef, useEffect, useLayoutEffect, useCallback } from 'react';
import { useNavigate, useLocation, useMatch } from 'react-router-dom';
import api, { invalidateStoredSession } from '../../services/api';

import { createChatSession } from './chatSession';

const isCskhCustomer = role => role === 'CUSTOMER' || role === 'VIP';

const getStoredAuth = () => {
  try {
    const token = localStorage.getItem('token') || sessionStorage.getItem('token') || '';
    const rawUser =
      localStorage.getItem('user') ||
      sessionStorage.getItem('user') ||
      localStorage.getItem('adminUser') ||
      sessionStorage.getItem('adminUser') ||
      '{}';
    const user = JSON.parse(rawUser);
    return {
      token,
      user: token && user && (user.id || user._id || user.email) ? user : null,
    };
  } catch {
    return { token: '', user: null };
  }
};

const purgeLegacyChatStorage = () => {
  const legacyKeys = [
    'davenor_chat_messages_v1',
    'davenor_chat_messages_v2',
    'davenor_chat_context_v1',
    'davenor_chat_context_v2',
    'davenor_cskh_guest_token_v1',
  ];
  for (const k of legacyKeys) {
    try {
      localStorage.removeItem(k);
      sessionStorage.removeItem(k);
    } catch {
      // ignore storage errors
    }
  }
};

const createEphemeralNonce = () => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `ephem_${crypto.randomUUID().replace(/-/g, '')}`;
  }
  return `ephem_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 14)}`;
};

const AVEN_AVATAR_URL = '/aven-avatar.jpg';

const DEFAULT_WELCOME_TEMPLATE =
  "Chào {name}! Mình là AVEN. Mình có thể giúp gì cho bạn hôm nay?";

const formatWelcomeMessage = (template, user) => {
  const displayName = user?.name ? user.name.trim() : 'bạn';
  const oldDefault = /Tôi là trợ lý ảo D.AVENOR CINEMA tại Đà Nẵng|Mình là trợ lý tư vấn tại D.AVENOR Thanh Khê Plaza|Mình là \*\*AVEN AI\*\*, trợ lý AI của D.AVENOR Thanh Khê Plaza/i.test(template || '');
  return String(oldDefault ? DEFAULT_WELCOME_TEMPLATE : template || DEFAULT_WELCOME_TEMPLATE).replace(/\{name\}/gi, displayName);
};

/**
 * Định dạng nhãn mốc ngày chuẩn múi giờ Việt Nam: "Hôm nay" / "Hôm qua" / "dd/mm/yyyy"
 */
const getDateSeparatorLabel = (isoStr) => {
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return '';

  const fmtKey = (dateObj) =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(dateObj);

  const now = new Date();
  const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);

  const targetKey = fmtKey(d);
  if (targetKey === fmtKey(now)) return 'Hôm nay';
  if (targetKey === fmtKey(yesterday)) return 'Hôm qua';

  const [yyyy, mm, dd] = targetKey.split('-');
  return `${dd}/${mm}/${yyyy}`;
};

const formatMessageClock = (isoStr) => {
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const BudgetPlanRichCard = ({ richCard, onNavigateBooking }) => {
  if (!richCard || richCard.type !== 'BUDGET_PLAN') return null;

  const miniRows = Array.isArray(richCard.miniSeatMap?.rows) ? richCard.miniSeatMap.rows : [];
  const aisleAfterCol = richCard.miniSeatMap?.aisleAfterCol ?? null;
  const suggestedSeats = Array.isArray(richCard.seats?.suggested) ? richCard.seats.suggested : [];

  return (
    <div className="mt-3 rounded-xl bg-[#0B1026] border border-[#42DFFF]/35 p-3 space-y-2.5 text-[11px] text-[#E6E9FF]">
      {/* Header: Phim & trạng thái ngân sách */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-extrabold text-[#F8F7FF] text-xs truncate">
            🎬 {richCard.movie?.title}
          </div>
          <div className="text-[10px] text-[#BEC5E5] mt-0.5">
            {richCard.showtime?.time} • {richCard.showtime?.date} • {richCard.showtime?.roomName}
            {richCard.showtime?.format ? ` (${richCard.showtime.format})` : ''}
          </div>
        </div>
        <span
          className={`shrink-0 px-2 py-0.5 rounded-full text-[9px] font-black border ${
            richCard.withinBudget
              ? 'bg-emerald-500/15 border-emerald-400/45 text-emerald-300'
              : 'bg-amber-500/15 border-amber-400/45 text-amber-300'
          }`}
        >
          {richCard.withinBudget ? '✓ Trong ngân sách' : '⚠ Tiết kiệm nhất'}
        </span>
      </div>

      {/* Bảng chi phí chi tiết */}
      <div className="rounded-lg bg-[#11152F] border border-[#AA9BFF]/20 p-2 space-y-1 text-[10px]">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[#BEC5E5]">
            💺 Vé ({richCard.headcount} × {richCard.seats?.unitPriceFormatted} • {richCard.seats?.seatType})
          </span>
          <span className="font-bold text-[#F8F7FF]">{richCard.seats?.totalFormatted}</span>
        </div>
        <div className="text-[10px] text-[#42DFFF] font-bold">
          Ghế gợi ý: {suggestedSeats.join(', ')}
        </div>
        {richCard.combo ? (
          <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#AA9BFF]/15">
            <span className="text-[#BEC5E5] truncate">
              🍿 {richCard.combo.name} <span className="text-[#929ABD]">(chọn ở bước thanh toán)</span>
            </span>
            <span className="font-bold text-[#F8F7FF] shrink-0">{richCard.combo.priceFormatted}</span>
          </div>
        ) : (
          <div className="text-[#929ABD] pt-1 border-t border-[#AA9BFF]/15">
            🍿 Không kèm combo (có thể thêm ở bước thanh toán)
          </div>
        )}
        <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[#AA9BFF]/25">
          <span className="font-extrabold text-[#F8F7FF]">Tổng dự kiến</span>
          <span className="font-black text-xs text-[#42DFFF]">{richCard.totalCostFormatted}</span>
        </div>
        <div className="flex items-center justify-between text-[10px] text-[#929ABD]">
          <span>Ngân sách: {richCard.budgetFormatted}</span>
          <span className={richCard.withinBudget ? 'text-emerald-300 font-bold' : 'text-amber-300 font-bold'}>
            {richCard.withinBudget
              ? `Dư ${richCard.remainingBudgetFormatted}`
              : `Vượt ${richCard.remainingBudgetFormatted}`}
          </span>
        </div>
      </div>

      {/* Ghi chú nới điều kiện (nếu có) */}
      {Array.isArray(richCard.relaxedNotes) && richCard.relaxedNotes.length > 0 && (
        <div className="rounded-lg bg-amber-500/10 border border-amber-400/30 px-2 py-1.5 text-[10px] text-amber-200">
          ℹ️ {richCard.relaxedNotes.join(' • ')}
        </div>
      )}

      {/* Mini Seat Map gọn, có nhãn mã ghế (không chỉ dựa vào màu) */}
      {miniRows.length > 0 && (
        <div className="rounded-lg bg-[#080C1E] border border-[#AA9BFF]/20 p-2 space-y-1.5">
          <div className="text-center">
            <div className="mx-auto w-3/4 h-1 rounded-full bg-gradient-to-r from-transparent via-[#42DFFF]/70 to-transparent" />
            <div className="text-[9px] uppercase tracking-widest text-[#929ABD] mt-0.5 font-bold">
              Màn hình • Sơ đồ ghế thu gọn
            </div>
          </div>

          <div className="overflow-x-auto pb-1">
            <div className="inline-flex flex-col gap-1 min-w-full">
              {miniRows.map((rowObj) => (
                <div key={rowObj.row} className="flex items-center justify-center gap-1">
                  <span className="w-3.5 text-[9px] font-black text-[#929ABD] text-center shrink-0">
                    {rowObj.row}
                  </span>
                  <div className="flex items-center gap-0.5">
                    {rowObj.seats.map((seat) => {
                      const isSuggested = seat.status === 'SUGGESTED';
                      const isUnavailable = seat.status === 'BOOKED' || seat.status === 'HOLDING';
                      const isVip = seat.type === 'VIP';
                      const addAisleGap = aisleAfterCol !== null && seat.col === aisleAfterCol;

                      const seatClasses = isSuggested
                        ? 'bg-emerald-400 text-[#071022] border-emerald-200 font-black ring-1 ring-emerald-300/80'
                        : isUnavailable
                          ? 'bg-[#1A1E3A] text-[#5B6285] border-[#2A3056] line-through'
                          : isVip
                            ? 'bg-[#241B4D] text-[#D8B4FE] border-[#A855F7]/60'
                            : 'bg-[#13193A] text-[#C8D0F0] border-[#42DFFF]/25';

                      return (
                        <React.Fragment key={seat.code}>
                          <span
                            title={`${seat.code} (${seat.type}) - ${seat.status}`}
                            className={`inline-flex items-center justify-center min-w-[20px] h-[18px] px-0.5 rounded-[4px] border text-[8px] leading-none select-none ${seatClasses}`}
                          >
                            {isUnavailable ? '×' : seat.code}
                          </span>
                          {addAisleGap && <span className="w-1.5 shrink-0" aria-hidden="true" />}
                        </React.Fragment>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-[9px] text-[#BEC5E5] pt-1 border-t border-[#AA9BFF]/15">
            <span className="inline-flex items-center gap-1">
              <span className="inline-block w-2.5 h-2.5 rounded-[3px] bg-emerald-400 border border-emerald-200" />
              Ghế gợi ý ({suggestedSeats.join(', ')})
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="inline-block w-2.5 h-2.5 rounded-[3px] bg-[#13193A] border border-[#42DFFF]/40" />
              Trống
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="inline-block w-2.5 h-2.5 rounded-[3px] bg-[#241B4D] border border-[#A855F7]/60" />
              VIP
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="inline-flex items-center justify-center w-2.5 h-2.5 rounded-[3px] bg-[#1A1E3A] border border-[#2A3056] text-[8px] text-[#7A82A8]">
                ×
              </span>
              Đã đặt/giữ
            </span>
          </div>
        </div>
      )}

      {/* Lưu ý minh bạch */}
      {Array.isArray(richCard.disclaimers) && richCard.disclaimers.length > 0 && (
        <div className="text-[9px] text-[#929ABD] leading-snug space-y-0.5">
          {richCard.disclaimers.map((note, idx) => (
            <div key={idx}>• {note}</div>
          ))}
        </div>
      )}

      {/* Nút điều hướng sang trang chọn ghế (chỉ gợi ý UI qua router state, không khóa ghế) */}
      {richCard.bookingLink && (
        <button
          type="button"
          onClick={() => onNavigateBooking(richCard.bookingLink, suggestedSeats)}
          className="w-full py-2 px-3 rounded-lg bg-gradient-to-r from-[#F4A5FF] via-[#A855F7] via-[#42DFFF] to-[#83F5FF] text-[#0B1026] text-xs font-black shadow-md hover:brightness-110 transition-all cursor-pointer flex items-center justify-center gap-1.5"
        >
          <span>{richCard.ctaLabel || 'Tiếp tục chọn vé'}</span>
          <span>➔</span>
        </button>
      )}
    </div>
  );
};

/**
 * Chống XSS nghiêm ngặt (Mục 4.5):
 * Render văn bản thuần bằng React Text Node (KHÔNG dùng innerHTML / dangerouslySetInnerHTML).
 * Chỉ cho phép liên kết bắt đầu bằng http:// hoặc https:// đã kiểm định giao thức và gắn rel="noopener noreferrer".
 */
const renderSafePlainCskhContent = (rawContent = '') => {
  const text = String(rawContent ?? '');
  const urlRegex = /(https?:\/\/[^\s<>"']+)/gi;
  const segments = text.split(urlRegex);

  return (
    <div className="whitespace-pre-line break-words leading-relaxed text-xs sm:text-[13px]">
      {segments.map((part, idx) => {
        if (/^https?:\/\//i.test(part)) {
          try {
            const parsed = new URL(part);
            if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
              return (
                <a
                  key={idx}
                  href={parsed.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline text-[#83F5FF] hover:text-white break-all"
                >
                  {part}
                </a>
              );
            }
          } catch {
            // URL không hợp lệ -> hiển thị dạng text thuần
          }
        }
        return <React.Fragment key={idx}>{part}</React.Fragment>;
      })}
    </div>
  );
};

const mergeUniqueSortedMessages = (existing = [], incoming = []) => {
  const byId = new Map();
  for (const m of existing) {
    if (m?.id) byId.set(String(m.id), m);
  }
  for (const m of incoming) {
    if (m?.id) byId.set(String(m.id), m);
  }
  return [...byId.values()].sort((a, b) => {
    const diff = new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
    if (diff !== 0) return diff;
    return String(a.id).localeCompare(String(b.id));
  });
};

const PAGE_LIMIT = 30;

const DEFAULT_PAGE_SUGGESTIONS = {
  'movie-detail': [
    { label: '🕒 Suất tối nay', query: 'Phim này có suất tối nay không?' },
    { label: '🎟️ Giá vé phim này', query: 'Giá vé phim này bao nhiêu?' },
    { label: '💺 Còn ghế đẹp không?', query: 'Phim này còn ghế đẹp không?' },
    { label: '🎬 Thời lượng & Độ tuổi', query: 'Phim này dài bao nhiêu phút và giới hạn độ tuổi thế nào?' },
  ],
  'seat-selection': [
    { label: '💺 Hàng ghế nào đẹp?', query: 'Hàng ghế nào đẹp?' },
    { label: '👫 2 ghế trống cạnh nhau', query: 'Suất này còn 2 ghế trống liền nhau không?' },
    { label: '🍿 Combo bắp nước', query: 'Có combo bắp nước nào cho 2 người không?' },
    { label: '🎁 Mã giảm giá hôm nay', query: 'Hôm nay có mã giảm giá hay ưu đãi gì không?' },
  ],
  'my-bookings': [
    { label: '🔄 Vé này đổi suất được không?', query: 'Vé này đổi suất được không?' },
    { label: '❌ Vé này hủy được không?', query: 'Vé này hủy được không?' },
    { label: '🎟️ Kiểm tra vé sắp xem', query: 'Kiểm tra vé của mình' },
    { label: '🕒 Đi trễ 15 phút', query: 'Đi trễ 15 phút có được vào rạp không?' },
  ],
  other: [
    { label: '🎬 Phim chiếu tối nay', query: 'Tối nay rạp có những phim gì đang chiếu?' },
    { label: '👓 Suất chiếu IMAX / 3D', query: 'Có suất chiếu IMAX hoặc 3D nào đang mở bán không?' },
    { label: '🎟️ Bảng giá vé', query: 'Bảng giá vé các loại phòng chiếu thế nào?' },
    { label: '🍿 Combo & Khuyến mãi', query: 'Hôm nay có combo bắp nước và ưu đãi gì?' },
  ],
};

const getDefaultSuggestionsForPage = (page = 'other', adminQuickChips = []) => {
  if (page === 'other' && Array.isArray(adminQuickChips)) {
    const valid = adminQuickChips
      .filter((c) => c && c.label && c.query)
      .slice(0, 4)
      .map((c) => ({ label: String(c.label).trim(), query: String(c.query).trim() }));
    if (valid.length >= 2) return valid;
  }
  return DEFAULT_PAGE_SUGGESTIONS[page] || DEFAULT_PAGE_SUGGESTIONS.other;
};

const ChatWidget = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const movieDetailMatch = useMatch('/movie/:id');
  const moviesDetailFallbackMatch = useMatch('/movies/:id');
  const seatSelectionMatch = useMatch('/booking/seat/:showtimeId');
  const myTicketsMatch = useMatch('/my-tickets');
  const isSeatSelection = Boolean(seatSelectionMatch);

  const matchedMovieId = movieDetailMatch?.params?.id || moviesDetailFallbackMatch?.params?.id || null;
  const matchedShowtimeId = seatSelectionMatch?.params?.showtimeId || null;
  const currentPageContext = matchedMovieId
    ? { page: 'movie-detail', movieId: String(matchedMovieId), showtimeId: null }
    : matchedShowtimeId
      ? { page: 'seat-selection', movieId: null, showtimeId: String(matchedShowtimeId) }
      : myTicketsMatch
        ? { page: 'my-bookings', movieId: null, showtimeId: null }
        : { page: 'other', movieId: null, showtimeId: null };

  const initialAuth = getStoredAuth();
  const [authState, setAuthState] = useState(initialAuth);
  const currentUser = authState.user;
  const authToken = authState.token;
  const isLoggedIn = Boolean(authToken && isCskhCustomer(currentUser?.role));
  const [verifiedCskhToken, setVerifiedCskhToken] = useState('');
  const cskhReady = isLoggedIn && verifiedCskhToken === authToken;

  const [isOpen, setIsOpen] = useState(false);
  const [isMinimized, setIsMinimized] = useState(false);
  const [chatMode, setChatMode] = useState('AI'); // 'AI' | 'STAFF'
  const [input, setInput] = useState('');
  const [loadingAi, setLoadingAi] = useState(false);
  const [isListening, setIsListening] = useState(false);

  // Bộ nhớ tạm trong RAM cho Trợ lý AI (KHÔNG lưu localStorage / sessionStorage)
  const [sessionContext, setSessionContext] = useState(null);
  const [sessionStartedTime] = useState(() =>
    new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
  );
  const [botConfig, setBotConfig] = useState({
    botName: "AVEN AI",
    botVersion: '4.0',
    welcomeMessage: DEFAULT_WELCOME_TEMPLATE,
    isEnabled: true,
    quickChips: [],
  });
  const [activeQuickReplies, setActiveQuickReplies] = useState(() =>
    getDefaultSuggestionsForPage(currentPageContext.page, [])
  );
  const [aiMessages, setAiMessages] = useState(() => [
    {
      id: 'welcome-1',
      sender: 'bot',
      time: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
      text: formatWelcomeMessage(DEFAULT_WELCOME_TEMPLATE, initialAuth.user),
    },
  ]);

  // Bộ nhớ tạm trong RAM cho lịch sử CSKH của khách đã đăng nhập (chỉ giữ khi widget mở)
  const [cskhMessages, setCskhMessages] = useState([]);
  const [supportProgress, setSupportProgress] = useState(null);
  const updateProgress = useCallback(({ status, updatedAt }) => {
    if (status && updatedAt) setSupportProgress(prev =>
      prev && prev.updatedAt > updatedAt ? prev : { status, updatedAt });
  }, []);
  const [nextCursor, setNextCursor] = useState(null);
  const [hasMoreHistory, setHasMoreHistory] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [sendingCskh, setSendingCskh] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);

  // Bộ nhớ phiên tạm trong RAM cho khách CHƯA đăng nhập (tự mất khi đóng/tải lại trang)
  const ephemeralNonceRef = useRef(createEphemeralNonce());
  const [ephemeralMessages, setEphemeralMessages] = useState([]);

  // Refs quản lý cuộn, chống nhảy vị trí khi cuộn tải tin cũ & đóng kết nối SSE khi logout
  const messagesContainerRef = useRef(null);
  const messagesEndRef = useRef(null);
  const inputRef = useRef(null);
  const [session, setSession] = useState(() => createChatSession(authToken, () => getStoredAuth().token));
  const sessionRef = useRef(session);
  const pendingAi = useRef(null);
  const prevAuthTokenRef = useRef(initialAuth.token);
  const prevAuthRoleRef = useRef(initialAuth.user?.role);
  const sseAbortRef = useRef(null);
  const ephemeralSseAbortRef = useRef(null);
  const prependScrollRestoreRef = useRef(null);
  const shouldScrollBottomRef = useRef(false);

  const isOpenRef = useRef(isOpen);
  const isMinimizedRef = useRef(isMinimized);
  const chatModeRef = useRef(chatMode);
  isOpenRef.current = isOpen;
  isMinimizedRef.current = isMinimized;
  chatModeRef.current = chatMode;

  // Kích thước & vị trí kéo thả cửa sổ Chat
  const getDefaultChatSize = () => {
    if (typeof window === 'undefined') return { width: 420, height: 630 };
    return {
      width: Math.min(window.innerWidth < 640 ? 360 : 420, window.innerWidth - 24),
      height: Math.min(window.innerWidth < 640 ? 580 : 630, window.innerHeight - 24),
    };
  };

  const [chatSize, setChatSize] = useState(getDefaultChatSize);
  const [isResizing, setIsResizing] = useState(false);
  const [position, setPosition] = useState(null);
  const [isDragging, setIsDragging] = useState(false);
  const dragInfoRef = useRef({
    isDown: false,
    startX: 0,
    startY: 0,
    elemStartX: 0,
    elemStartY: 0,
    hasMoved: false,
  });
  const containerRef = useRef(null);
  const justDraggedRef = useRef(false);

  // Xóa sạch mọi dữ liệu cache lịch sử cũ trong localStorage/sessionStorage ngay khi khởi tạo
  useEffect(() => {
    purgeLegacyChatStorage();
  }, []);

  const scrollToBottom = useCallback((behavior = 'smooth') => {
    if (messagesContainerRef.current) {
      messagesContainerRef.current.scrollTo({
        top: messagesContainerRef.current.scrollHeight,
        behavior,
      });
    }
  }, []);

  // Khôi phục chính xác vị trí thanh cuộn khi tải thêm 30 tin nhắn cũ ở đầu khung chat
  useLayoutEffect(() => {
    const el = messagesContainerRef.current;
    if (prependScrollRestoreRef.current && el) {
      const { prevScrollHeight, prevScrollTop } = prependScrollRestoreRef.current;
      const heightDiff = el.scrollHeight - prevScrollHeight;
      el.scrollTop = heightDiff + prevScrollTop;
      prependScrollRestoreRef.current = null;
      return;
    }

    if (shouldScrollBottomRef.current && el) {
      el.scrollTop = el.scrollHeight;
      shouldScrollBottomRef.current = false;
    }
  }, [cskhMessages]);

  useEffect(() => {
    if (isOpen && !isMinimized && chatMode === 'AI') {
      scrollToBottom('smooth');
    }
  }, [aiMessages, chatMode, isOpen, isMinimized, scrollToBottom]);

  useEffect(() => {
    if (isOpen && !isMinimized && chatMode === 'STAFF' && !isLoggedIn) {
      scrollToBottom('smooth');
    }
  }, [ephemeralMessages, chatMode, isOpen, isMinimized, isLoggedIn, scrollToBottom]);

  // Đóng widget -> Xóa lịch sử CSKH khỏi bộ nhớ RAM (chỉ giữ số lượng chưa đọc cho badge)
  const closeWidgetSecurely = useCallback(() => {
    setIsOpen(false);
    setIsMinimized(false);
    setPosition(null);
    setChatSize(getDefaultChatSize());
    setCskhMessages([]);
    setNextCursor(null);
    setHasMoreHistory(false);
    setHistoryError('');
  }, []);

  // Đánh dấu đã đọc tin nhắn CSKH trên server
  const markCskhReadNow = useCallback(async () => {
    if (!cskhReady) return;
    try {
      await session.post('/chat/cskh/read');
      if (session.current()) setUnreadCount(0);
    } catch {
      // Bỏ qua lỗi mạng tạm thời
    }
  }, [session, cskhReady]);

  // Tải trang đầu tiên (30 tin gần nhất) của thread CSKH duy nhất thuộc khách đang đăng nhập
  const loadInitialCskhHistory = useCallback(async () => {
    if (!cskhReady) return;
    try {
      setLoadingHistory(true);
      setHistoryError('');
      const res = await session.get('/chat/cskh/messages', {
        params: { limit: PAGE_LIMIT },
      });
      if (!session.current()) return;
      const items = Array.isArray(res.data?.messages) ? res.data.messages : [];
      shouldScrollBottomRef.current = true;
      setCskhMessages(prev => mergeUniqueSortedMessages(prev, items));
      updateProgress(res.data);
      setNextCursor(res.data?.next_cursor || null);
      setHasMoreHistory(Boolean(res.data?.has_more));
      setUnreadCount(0);
      session.post('/chat/cskh/read').catch(() => {});
    } catch (err) {
      if (!session.current()) return;
      if (err.response?.status === 401) {
        setCskhMessages([]);
        setNextCursor(null);
        setHasMoreHistory(false);
      } else {
        setHistoryError('Không tải được lịch sử');
      }
    } finally {
      if (session.current()) setLoadingHistory(false);
    }
  }, [session, cskhReady, updateProgress]);

  // Tải thêm 30 tin nhắn cũ hơn khi khách cuộn lên đầu khung chat (Cursor Pagination)
  const loadOlderCskhHistory = useCallback(async () => {
    if (!cskhReady || !hasMoreHistory || !nextCursor || loadingOlder || loadingHistory) return;
    const el = messagesContainerRef.current;
    const prevScrollHeight = el ? el.scrollHeight : 0;
    const prevScrollTop = el ? el.scrollTop : 0;

    try {
      setLoadingOlder(true);
      setHistoryError('');
      const res = await session.get('/chat/cskh/messages', {
        params: {
          before: nextCursor,
          limit: PAGE_LIMIT,
        },
      });
      if (!session.current()) return;
      const olderItems = Array.isArray(res.data?.messages) ? res.data.messages : [];
      prependScrollRestoreRef.current = { prevScrollHeight, prevScrollTop };
      setCskhMessages((prev) => mergeUniqueSortedMessages(olderItems, prev));
      setNextCursor(res.data?.next_cursor || null);
      setHasMoreHistory(Boolean(res.data?.has_more));
    } catch (err) {
      if (!session.current()) return;
      if (err.response?.status !== 401) {
        setHistoryError('Không tải được lịch sử');
      }
    } finally {
      if (session.current()) setLoadingOlder(false);
    }
  }, [session, cskhReady, hasMoreHistory, nextCursor, loadingOlder, loadingHistory]);

  const handleMessagesScroll = (e) => {
    if (chatMode !== 'STAFF' || !isLoggedIn) return;
    const el = e.currentTarget;
    if (el.scrollTop <= 32 && hasMoreHistory && !loadingOlder && !loadingHistory && !historyError) {
      loadOlderCskhHistory();
    }
  };

  // Khi mở chế độ CSKH (đã đăng nhập) -> Tự động tải lịch sử thread của khách
  useEffect(() => {
    if (isOpen && !isMinimized && chatMode === 'STAFF' && cskhReady) {
      loadInitialCskhHistory();
    }
  }, [isOpen, isMinimized, chatMode, cskhReady, loadInitialCskhHistory]);

  // Tải cấu hình Chatbot & Lắng nghe Đăng nhập / Đăng xuất (Bảo mật Mục 4.3 & 4.8)
  useEffect(() => {
    let mounted = true;
    const loadAiConfig = async () => {
      try {
        const res = await session.get('/ai/config');
        if (mounted && session.current() && res.data) {
          setBotConfig((prev) => ({
            ...prev,
            botName: res.data.botName || prev.botName,
            botVersion: res.data.botVersion || prev.botVersion,
            welcomeMessage: res.data.welcomeMessage || prev.welcomeMessage,
            isEnabled: res.data.isEnabled !== undefined ? res.data.isEnabled : prev.isEnabled,
            quickChips: Array.isArray(res.data.quickChips) ? res.data.quickChips : prev.quickChips,
          }));
          const latest = getStoredAuth();
          setAiMessages((prev) => {
            if (prev.length === 1 && prev[0].id === 'welcome-1') {
              return [
                {
                  ...prev[0],
                  text: formatWelcomeMessage(res.data.welcomeMessage, latest.user),
                },
              ];
            }
            return prev;
          });
        }
      } catch {
        // Giữ cấu hình mặc định
      }
    };

    loadAiConfig();

    return () => { mounted = false; };
  }, [session]);

  useEffect(() => {
    const startSession = token => {
      sessionRef.current.close();
      sessionRef.current = createChatSession(token, () => getStoredAuth().token);
      setSession(sessionRef.current);
    };
    if (!sessionRef.current.current()) startSession(getStoredAuth().token);
    const handleAuthSync = (event) => {
      const nextAuth = getStoredAuth();
      const outgoingToken = prevAuthTokenRef.current;

      // Nếu người dùng vừa ĐĂNG XUẤT hoặc đổi tài khoản:
      // 1) Hủy ngay kết nối realtime SSE, 2) Thu hồi token cũ trên server, 3) Xóa sạch bộ nhớ chat & storage!
      if (outgoingToken !== nextAuth.token) {
        startSession(nextAuth.token);
        setLoadingOlder(false);
        setLoadingHistory(false);
        setSendingCskh(false);
        setIsListening(false);
        prependScrollRestoreRef.current = null;
        ephemeralSseAbortRef.current?.abort();
        pendingAi.current?.abort();
        pendingAi.current = null;
        setLoadingAi(false);
        setInput('');
        setActiveQuickReplies([]);
        if (sseAbortRef.current) {
          sseAbortRef.current.abort();
          sseAbortRef.current = null;
        }
        if (outgoingToken && !event.detail?.invalidated && isCskhCustomer(prevAuthRoleRef.current)) {
          fetch(`${api.defaults.baseURL}/chat/cskh/logout`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${outgoingToken}` },
            credentials: 'include',
          }).catch(() => {});
        }

        setVerifiedCskhToken('');
        setSupportProgress(null);
        purgeLegacyChatStorage();
        setCskhMessages([]);
        setEphemeralMessages([]);
        ephemeralNonceRef.current = createEphemeralNonce();
        setNextCursor(null);
        setHasMoreHistory(false);
        setHistoryError('');
        setUnreadCount(0);
        setSessionContext(null);
        // Keep the selected support channel while clearing account-specific data.
        setAiMessages([
          {
            id: 'welcome-1',
            sender: 'bot',
            time: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
            text: formatWelcomeMessage(DEFAULT_WELCOME_TEMPLATE, nextAuth.user),
          },
        ]);
      }

      prevAuthTokenRef.current = nextAuth.token;
      prevAuthRoleRef.current = nextAuth.user?.role;
      setAuthState(nextAuth);
    };

    window.addEventListener('authChange', handleAuthSync);
    window.addEventListener('storage', handleAuthSync);
    return () => {
      sessionRef.current.close();
      pendingAi.current?.abort();
      window.removeEventListener('authChange', handleAuthSync);
      window.removeEventListener('storage', handleAuthSync);
    };
  }, []);

  // Lắng nghe sự kiện mở cửa sổ Chat từ trang khác (VD: trang /support)
  useEffect(() => {
    const handleExternalOpen = (evt) => {
      setIsOpen(true);
      setIsMinimized(false);
      if (evt?.detail?.mode === 'STAFF' || evt?.detail?.mode === 'AI') {
        setChatMode(evt.detail.mode);
      }
    };
    window.addEventListener('openChatWidget', handleExternalOpen);
    return () => window.removeEventListener('openChatWidget', handleExternalOpen);
  }, []);

  // Kênh Realtime SSE xác thực bằng Bearer Header (KHÔNG lộ JWT trên URL, chỉ nhận kênh của chính user hiện tại)
  useEffect(() => {
    if (!isLoggedIn || !authToken) {
      setUnreadCount(0);
      return undefined;
    }

    let cancelled = false;
    let reconnectTimer = null;
    const abortController = new AbortController();
    sseAbortRef.current = abortController;

    const connectAuthenticatedStream = async () => {
      try {
        const { data } = await session.get('/chat/cskh/unread-count', { signal: abortController.signal });
        if (!session.current() || cancelled || abortController.signal.aborted) return;
        setUnreadCount(data?.unread_count ?? 0);
        setVerifiedCskhToken(authToken);
        const response = await fetch(`${api.defaults.baseURL}/chat/cskh/stream`, {
          method: 'GET',
          headers: {
            Accept: 'text/event-stream',
            Authorization: `Bearer ${authToken}`,
          },
          credentials: 'omit',
          signal: abortController.signal,
        });

        if (!session.current() || cancelled) return;
        if (response.status === 401 || response.status === 403) {
          setVerifiedCskhToken('');
          if (response.status === 401) invalidateStoredSession(authToken);
          setCskhMessages([]);
          setUnreadCount(0);
          return;
        }
        if (!response.ok || !response.body) {
          throw new Error('SSE_CONNECT_FAILED');
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let buffer = '';

        while (!cancelled) {
          const { value, done } = await reader.read();
          if (done || cancelled || !session.current()) break;
          buffer += decoder.decode(value, { stream: true });

          const blocks = buffer.split('\n\n');
          buffer = blocks.pop() || '';

          for (const block of blocks) {
            let eventName = 'message';
            let dataStr = '';
            for (const line of block.split('\n')) {
              if (line.startsWith('event:')) eventName = line.slice(6).trim();
              else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
            }
            if (!dataStr) continue;

            try {
              const payload = JSON.parse(dataStr);
              if (eventName === 'session_revoked') {
                invalidateStoredSession(authToken);
                setCskhMessages([]);
                setUnreadCount(0);
                abortController.abort();
                return;
              }
              if (eventName === 'unread_updated' && typeof payload.unread_count === 'number') {
                setUnreadCount(payload.unread_count);
              }
              if (eventName === 'cskh_message') {
                updateProgress(payload);
                const isViewingCskh =
                  isOpenRef.current && !isMinimizedRef.current && chatModeRef.current === 'STAFF';

                if (payload.message && isOpenRef.current) {
                  shouldScrollBottomRef.current = isViewingCskh;
                  setCskhMessages((prev) => mergeUniqueSortedMessages(prev, [payload.message]));
                }

                if (isViewingCskh) {
                  setUnreadCount(0);
                  if (payload.message?.sender_type === 'STAFF') {
                    session.post('/chat/cskh/read').catch(() => {});
                  }
                } else if (typeof payload.unread_count === 'number') {
                  setUnreadCount(payload.unread_count);
                }
              }
            } catch {
              // ignore malformed SSE chunk
            }
          }
        }
      } catch (err) {
        if (!session.current() || cancelled || abortController.signal.aborted) return;
        if ([401, 403].includes(err.response?.status)) {
          setVerifiedCskhToken('');
          return;
        }
        reconnectTimer = setTimeout(connectAuthenticatedStream, 4000);
      }
    };

    connectAuthenticatedStream();

    return () => {
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      abortController.abort();
      if (sseAbortRef.current === abortController) {
        sseAbortRef.current = null;
      }
    };
  }, [session, isLoggedIn, authToken]);

  // Kênh Realtime tạm thời trong bộ nhớ cho khách CHƯA đăng nhập khi đang mở chế độ CSKH
  useEffect(() => {
    if (isLoggedIn || !isOpen || chatMode !== 'STAFF') {
      return undefined;
    }

    let cancelled = false;
    const abortController = new AbortController();
    ephemeralSseAbortRef.current = abortController;

    const connectEphemeral = async () => {
      try {
        const response = await fetch(`${api.defaults.baseURL}/chat/cskh/ephemeral/stream`, {
          method: 'GET',
          headers: {
            Accept: 'text/event-stream',
            'x-ephemeral-session': ephemeralNonceRef.current,
          },
          credentials: 'omit',
          signal: abortController.signal,
        });
        if (!response.ok || !response.body) return;

        const reader = response.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let buffer = '';

        while (!cancelled) {
          const { value, done } = await reader.read();
          if (done || cancelled || !session.current()) break;
          buffer += decoder.decode(value, { stream: true });

          const blocks = buffer.split('\n\n');
          buffer = blocks.pop() || '';

          for (const block of blocks) {
            let eventName = 'message';
            let dataStr = '';
            for (const line of block.split('\n')) {
              if (line.startsWith('event:')) eventName = line.slice(6).trim();
              else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
            }
            if (eventName === 'cskh_message' && dataStr) {
              try {
                const payload = JSON.parse(dataStr);
                updateProgress(payload);
                if (payload.message) {
                  setEphemeralMessages((prev) => mergeUniqueSortedMessages(prev, [payload.message]));
                }
              } catch {
                // ignore
              }
            }
          }
        }
      } catch {
        // ignore abort
      }
    };

    connectEphemeral();
    return () => {
      cancelled = true;
      abortController.abort();
    };
  }, [session, isLoggedIn, isOpen, chatMode]);

  // Chuyển sang xem lịch sử CSKH & cuộn tới tin gần nhất
  const handleOpenCskhHistory = () => {
    setChatMode('STAFF');
    shouldScrollBottomRef.current = true;
    if (cskhMessages.length > 0) {
      setTimeout(() => session.current() && scrollToBottom('smooth'), 60);
      markCskhReadNow();
    } else {
      loadInitialCskhHistory();
    }
  };

  // Gửi tin nhắn tới Nhân viên CSKH
  const handleSendCskhMessage = async (e) => {
    if (e) e.preventDefault();
    const cleanText = input.trim();
    if (!cleanText || sendingCskh || (isLoggedIn && !cskhReady)) return;

    setInput('');
    setSendingCskh(true);

    try {
      if (isLoggedIn) {
        let aiContext = '';
        if (cskhMessages.length === 0 && aiMessages.length > 1) {
          aiContext = aiMessages
            .slice(-6)
            .filter((m) => m.id !== 'welcome-1')
            .map((m) => `${m.sender === 'user' ? 'Khách' : 'AI'}: ${String(m.text || '').slice(0, 200)}`)
            .join('\n');
        }

        const res = await session.post('/chat/cskh/messages', {
          content: cleanText,
          ...(aiContext ? { ai_context: aiContext } : {}),
        });

        if (!session.current()) return;
        updateProgress(res.data);
        if (res.data?.message) {
          shouldScrollBottomRef.current = true;
          const incomingBatch = res.data.auto_reply
            ? [res.data.message, res.data.auto_reply]
            : [res.data.message];
          setCskhMessages((prev) => mergeUniqueSortedMessages(prev, incomingBatch));
        }
      } else {
        // Chưa đăng nhập: chỉ gửi và giữ trong bộ nhớ phiên hiện tại
        const res = await session.post(
          '/chat/cskh/ephemeral/messages',
          { content: cleanText },
          { headers: { 'x-ephemeral-session': ephemeralNonceRef.current } }
        );
        if (!session.current()) return;
        if (res.data?.message) {
          updateProgress(res.data);
          const incomingBatch = res.data.auto_reply
            ? [res.data.message, res.data.auto_reply]
            : [res.data.message];
          setEphemeralMessages((prev) => mergeUniqueSortedMessages(prev, incomingBatch));
        }
      }
    } catch (err) {
      if (!session.current()) return;
      setInput(cleanText);
      if (err.response?.data?.message) {
        setHistoryError(err.response.data.message);
      }
    } finally {
      if (session.current()) setSendingCskh(false);
    }
  };

  // Gửi câu hỏi tới Trợ lý AI
  const handleSendAi = async (e, customText = null) => {
    if (e) e.preventDefault();
    const textToSend = customText || input.trim();
    if (!textToSend || pendingAi.current || authToken !== getStoredAuth().token) return;
    const controller = new AbortController();
    pendingAi.current = controller;
    const isCurrent = () => !controller.signal.aborted && session.current();

    const currentTime = new Date().toLocaleTimeString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
    });

    const newUserMsg = {
      id: `u-${Date.now()}`,
      sender: 'user',
      time: currentTime,
      text: textToSend,
    };

    setAiMessages((prev) => [...prev, newUserMsg]);
    setInput('');
    setLoadingAi(true);

    try {
      const res = await session.post('/ai/chat', {
        message: textToSend,
        userName: currentUser?.name || 'Khách vãng lai',
        userEmail: currentUser?.email || '',
        sessionContext,
        pageContext: currentPageContext,
        history: aiMessages.slice(-10).map((m) => ({
          role: m.sender === 'user' ? 'user' : 'model',
          text: m.text,
          movieCard: m.movieCard || null,
          movieCards: Array.isArray(m.movieCards)
            ? m.movieCards.map((c) => ({
                movieId: c.movieId,
                title: c.title,
                showtimeId: c.showtimeId,
              }))
            : [],
        })),
      }, { signal: controller.signal });
      if (!isCurrent()) return;

      const botReply = res.data.reply || 'Mình đã tiếp nhận yêu cầu của bạn.';
      const movieCard = res.data.movieCard || null;
      const movieCards = Array.isArray(res.data.movieCards)
        ? res.data.movieCards
        : movieCard
          ? [movieCard]
          : [];

      if (res.data.sessionContext && typeof res.data.sessionContext === 'object') {
        setSessionContext(res.data.sessionContext);
      }

      if (Array.isArray(res.data.quickReplies)) {
        setActiveQuickReplies(
          res.data.quickReplies
            .filter((item) => item && item.label && item.query)
            .slice(0, 4)
        );
      }

      setAiMessages((prev) => [
        ...prev,
        {
          id: `b-${Date.now()}`,
          messageId: res.data.messageId || null,
          intent: res.data.intent || null,
          feedbackRating: null,
          feedbackSubmitting: false,
          sender: 'bot',
          time: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
          text: botReply,
          movieCard,
          movieCards,
          richCard: res.data.richCard || null,
        },
      ]);
    } catch (err) {
      if (!isCurrent()) return;
      const fallbackText =
        err.response?.data?.reply ||
        err.response?.data?.message ||
        'Hiện tại mình chưa thể tải được thông tin từ hệ thống. Bạn vui lòng thử lại sau ít phút nhé!';

      setAiMessages((prev) => [
        ...prev,
        {
          id: `b-err-${Date.now()}`,
          sender: 'bot',
          time: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
          text: fallbackText,
          movieCard: null,
          movieCards: [],
        },
      ]);
    } finally {
      if (pendingAi.current === controller) {
        pendingAi.current = null;
        if (isCurrent()) setLoadingAi(false);
      }
    }
  };

  const handleSubmitFeedback = async (msg, rating) => {
    if (!msg?.messageId || msg.feedbackRating || msg.feedbackSubmitting) return;

    setAiMessages((prev) =>
      prev.map((m) => (m.id === msg.id ? { ...m, feedbackSubmitting: true } : m))
    );

    try {
      const payload = {
        messageId: msg.messageId,
        rating,
        page: currentPageContext.page,
      };
      if (!authToken) {
        payload.clientKey = ephemeralNonceRef.current;
      }

      const res = await session.post('/ai/feedback', payload);
      if (!session.current()) return;
      if (res.data?.success) {
        setAiMessages((prev) =>
          prev.map((m) =>
            m.id === msg.id
              ? { ...m, feedbackRating: rating, feedbackSubmitting: false }
              : m
          )
        );
      } else {
        setAiMessages((prev) =>
          prev.map((m) => (m.id === msg.id ? { ...m, feedbackSubmitting: false } : m))
        );
      }
    } catch {
      if (!session.current()) return;
      setAiMessages((prev) =>
        prev.map((m) => (m.id === msg.id ? { ...m, feedbackSubmitting: false } : m))
      );
    }
  };

  useEffect(() => {
    setActiveQuickReplies(getDefaultSuggestionsForPage(currentPageContext.page, botConfig.quickChips));
  }, [currentPageContext.page, botConfig.quickChips]);

  const handleResetAiChat = () => {
    pendingAi.current?.abort();
    pendingAi.current = null;
    setLoadingAi(false);
    setSessionContext(null);
    sessionRef.current.resetAi();
    setActiveQuickReplies(getDefaultSuggestionsForPage(currentPageContext.page, botConfig.quickChips));
    setAiMessages([
      {
        id: 'welcome-1',
        sender: 'bot',
        time: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
        text: formatWelcomeMessage(botConfig.welcomeMessage, currentUser),
      },
    ]);
  };

  const handleResetCskhChat = () => {
    setHistoryError('');
    setInput('');
    if (isLoggedIn) {
      loadInitialCskhHistory();
    } else {
      if (ephemeralSseAbortRef.current) {
        ephemeralSseAbortRef.current.abort();
      }
      ephemeralNonceRef.current = createEphemeralNonce();
      setSupportProgress(null);
      setEphemeralMessages([]);
    }
  };

  const handleToggleVoice = () => {
    if (!('webkitSpeechRecognition' in window || 'SpeechRecognition' in window)) {
      inputRef.current?.focus();
      return;
    }
    try {
      const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
      const recognition = new SpeechRecognition();
      recognition.lang = 'vi-VN';
      recognition.interimResults = false;
      recognition.onstart = () => session.current() && setIsListening(true);
      recognition.onend = () => session.current() && setIsListening(false);
      recognition.onerror = () => session.current() && setIsListening(false);
      recognition.onresult = (event) => {
        if (!session.current()) return;
        setInput(event.results[0][0].transcript);
      };
      if (!isListening) recognition.start();
    } catch {
      setIsListening(false);
    }
  };

  // Kéo thả & Thu phóng cửa sổ Chat
  const handleResetToDefault = (e) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    setPosition(null);
    setChatSize(getDefaultChatSize());
  };

  const isExpanded =
    typeof window !== 'undefined' &&
    (chatSize.width >= Math.min(680, window.innerWidth - 48) ||
      chatSize.height >= Math.min(760, window.innerHeight - 48));

  const handleToggleExpand = () => {
    if (typeof window === 'undefined') return;
    if (isExpanded) {
      setChatSize(getDefaultChatSize());
    } else {
      setChatSize({
        width: Math.min(720, window.innerWidth - 32),
        height: Math.min(820, window.innerHeight - 32),
      });
    }
  };

  const handleResizeStart = (direction) => (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    const startX = e.clientX ?? e.touches?.[0]?.clientX;
    const startY = e.clientY ?? e.touches?.[0]?.clientY;
    if (startX === undefined || startY === undefined) return;

    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const startW = rect.width;
    const startH = rect.height;
    const startLeft = rect.left;
    const startTop = rect.top;
    const wasPositioned = Boolean(position);

    const MIN_W = 320;
    const MIN_H = 420;
    const MAX_W = Math.max(MIN_W, window.innerWidth - 24);
    const MAX_H = Math.max(MIN_H, window.innerHeight - 24);

    setIsResizing(true);

    const onMove = (moveEvt) => {
      const curX = moveEvt.clientX ?? moveEvt.touches?.[0]?.clientX;
      const curY = moveEvt.clientY ?? moveEvt.touches?.[0]?.clientY;
      if (curX === undefined || curY === undefined) return;
      if (moveEvt.cancelable) moveEvt.preventDefault();

      const dx = curX - startX;
      const dy = curY - startY;

      let nextW = startW;
      let nextH = startH;
      let nextLeft = startLeft;
      let nextTop = startTop;

      if (direction.includes('e')) nextW = Math.max(MIN_W, Math.min(MAX_W, startW + dx));
      if (direction.includes('w')) {
        const clampedW = Math.max(MIN_W, Math.min(MAX_W, startW - dx));
        nextLeft = startLeft + (startW - clampedW);
        nextW = clampedW;
      }
      if (direction.includes('s')) nextH = Math.max(MIN_H, Math.min(MAX_H, startH + dy));
      if (direction.includes('n')) {
        const clampedH = Math.max(MIN_H, Math.min(MAX_H, startH - dy));
        nextTop = startTop + (startH - clampedH);
        nextH = clampedH;
      }

      setChatSize({ width: Math.round(nextW), height: Math.round(nextH) });

      if (wasPositioned) {
        const safeLeft = Math.max(12, Math.min(window.innerWidth - nextW - 12, nextLeft));
        const safeTop = Math.max(12, Math.min(window.innerHeight - nextH - 12, nextTop));
        setPosition({ x: Math.round(safeLeft), y: Math.round(safeTop) });
      }
    };

    const onUp = () => {
      setIsResizing(false);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onUp);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('touchmove', onMove, { passive: false });
    window.addEventListener('touchend', onUp);
  };

  useEffect(() => {
    const handleResize = () => {
      setChatSize((prev) => ({
        width: Math.max(320, Math.min(prev.width, window.innerWidth - 24)),
        height: Math.max(420, Math.min(prev.height, window.innerHeight - 24)),
      }));
      setPosition((prev) => {
        if (!prev) return null;
        const el = containerRef.current;
        const width = el?.offsetWidth || 150;
        const height = el?.offsetHeight || 50;
        return {
          x: Math.max(12, Math.min(window.innerWidth - width - 12, prev.x)),
          y: Math.max(12, Math.min(window.innerHeight - height - 12, prev.y)),
        };
      });
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const handleDragStart = (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    const clientX = e.clientX ?? e.touches?.[0]?.clientX;
    const clientY = e.clientY ?? e.touches?.[0]?.clientY;
    if (clientX === undefined || clientY === undefined) return;

    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();

    dragInfoRef.current = {
      isDown: true,
      startX: clientX,
      startY: clientY,
      elemStartX: rect.left,
      elemStartY: rect.top,
      hasMoved: false,
    };

    const onMove = (moveEvt) => {
      if (!dragInfoRef.current.isDown) return;
      const curX = moveEvt.clientX ?? moveEvt.touches?.[0]?.clientX;
      const curY = moveEvt.clientY ?? moveEvt.touches?.[0]?.clientY;
      if (curX === undefined || curY === undefined) return;

      const dx = curX - dragInfoRef.current.startX;
      const dy = curY - dragInfoRef.current.startY;

      if (!dragInfoRef.current.hasMoved && Math.hypot(dx, dy) > 4) {
        dragInfoRef.current.hasMoved = true;
        setIsDragging(true);
      }

      if (dragInfoRef.current.hasMoved) {
        if (moveEvt.cancelable) moveEvt.preventDefault();
        const width = el.offsetWidth || 150;
        const height = el.offsetHeight || 50;
        setPosition({
          x: Math.max(12, Math.min(window.innerWidth - width - 12, dragInfoRef.current.elemStartX + dx)),
          y: Math.max(12, Math.min(window.innerHeight - height - 12, dragInfoRef.current.elemStartY + dy)),
        });
      }
    };

    const onUp = () => {
      dragInfoRef.current.isDown = false;
      if (dragInfoRef.current.hasMoved) {
        justDraggedRef.current = true;
        setTimeout(() => {
          justDraggedRef.current = false;
        }, 150);
      }
      setIsDragging(false);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onUp);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('touchmove', onMove, { passive: false });
    window.addEventListener('touchend', onUp);
  };

  const getContainerStyle = () => {
    if (!position) return undefined;
    if (!isOpen) {
      return {
        left: `${position.x}px`,
        top: `${position.y}px`,
        right: 'auto',
        bottom: 'auto',
      };
    }
    const chatWidth = chatSize.width;
    const chatHeight = isMinimized ? 64 : chatSize.height;

    let left = position.x;
    if (left + chatWidth > window.innerWidth - 12) {
      left = Math.max(12, window.innerWidth - chatWidth - 12);
    }
    if (left < 12) left = 12;

    let top = position.y;
    if (top + chatHeight > window.innerHeight - 12) {
      top = Math.max(12, window.innerHeight - chatHeight - 12);
    }
    if (top < 12) top = 12;

    return {
      left: `${left}px`,
      top: `${top}px`,
      right: 'auto',
      bottom: 'auto',
    };
  };

  // Render nội dung phản hồi của AI (chỉ cho phép điều hướng nội bộ bắt đầu bằng "/" hoặc "#live-staff-chat")
  const renderAiMessageContent = (text, hasCards = false, historical = false) => {
    const linkRegex = /\[(.*?)\]\((.*?)\)/g;
    const parts = [];
    let lastIndex = 0;
    let match;

    while ((match = linkRegex.exec(text)) !== null) {
      if (match.index > lastIndex) {
        parts.push(text.substring(lastIndex, match.index));
      }
      const cleanLabel = match[1].replace(/\*\*/g, '').trim();
      const url = match[2].trim();
      const isAllowedInternalUrl = url === '#live-staff-chat' || (/^\/(?![\/\\])/.test(url) && !/[\\\s]/.test(url));

      if (isAllowedInternalUrl && !(historical && url.startsWith('/booking/'))) {
        parts.push(
          <button
            key={match.index}
            type="button"
            onClick={() => {
              if (url === '#live-staff-chat') {
                setChatMode('STAFF');
                shouldScrollBottomRef.current = true;
                return;
              }
              navigate(url);
              closeWidgetSecurely();
            }}
            className={
              url === '#live-staff-chat'
                ? 'inline-flex items-center gap-1.5 my-1.5 px-3.5 py-2 bg-gradient-to-r from-emerald-400 to-cyan-400 hover:brightness-110 text-[#0B1026] font-extrabold text-xs rounded-xl shadow-md transition-all cursor-pointer'
                : hasCards
                  ? 'inline-flex items-center gap-1 mx-0.5 my-0.5 px-2 py-0.5 bg-blue-500/15 hover:bg-blue-500/30 text-blue-300 hover:text-white font-bold text-[11px] rounded-md border border-blue-500/35 transition-colors cursor-pointer'
                  : 'inline-flex items-center gap-1.5 my-1.5 px-3 py-1.5 bg-[#2563eb] hover:bg-blue-500 text-white font-bold text-xs rounded-xl shadow-md transition-all cursor-pointer border border-blue-400/40'
            }
          >
            <span>{cleanLabel}</span>
            {!cleanLabel.includes('➔') && <span>➔</span>}
          </button>
        );
      } else {
        parts.push(cleanLabel);
      }
      lastIndex = linkRegex.lastIndex;
    }

    if (lastIndex < text.length) {
      parts.push(text.substring(lastIndex));
    }

    return (
      <div className="whitespace-pre-line leading-relaxed text-xs sm:text-[13px]">
        {parts.map((p, idx) => {
          if (typeof p !== 'string') return p;
          const boldParts = p.split(/(\*\*.*?\*\*)/g);
          return (
            <span key={idx}>
              {boldParts.map((bp, bidx) => {
                if (bp.startsWith('**') && bp.endsWith('**')) {
                  return (
                    <strong key={bidx} className="font-extrabold text-white">
                      {bp.slice(2, -2)}
                    </strong>
                  );
                }
                return <React.Fragment key={bidx}>{bp}</React.Fragment>;
              })}
            </span>
          );
        })}
      </div>
    );
  };

  const activeCskhList = isLoggedIn ? cskhMessages : ephemeralMessages;

  return (
    <div
      ref={containerRef}
      style={getContainerStyle()}
      className={`fixed select-none ${isSeatSelection ? 'z-40' : 'z-50'} ${
        !position ? (isSeatSelection ? 'bottom-36 right-6' : 'bottom-6 right-6') : ''
      } ${
        isDragging || isResizing ? 'transition-none' : 'transition-all duration-300 ease-out'
      }`}
    >
      {/* 1. NÚT MỞ WIDGET NỔI (Thu gọn dạng tròn, rê chuột vào mở rộng sang trái: chữ bên trái, logo AI bên phải) */}
      {!isOpen && (
        <div className="w-[50px] h-[50px] flex items-center justify-end">
          <button
            type="button"
            data-chat-toggle="true"
            onMouseDown={handleDragStart}
            onTouchStart={handleDragStart}
            onDoubleClick={handleResetToDefault}
            onClick={() => {
              if (justDraggedRef.current) return;
              setIsOpen(true);
              setIsMinimized(false);
            }}
            className={`group relative shrink-0 origin-right bg-[#11152F]/95 hover:bg-[#20204B] border border-[#AA9BFF]/45 hover:border-[#42DFFF]/65 text-[#F8F7FF] rounded-full hover:rounded-[28px] p-1.5 hover:pl-4 shadow-[0_0_18px_rgba(66,223,255,0.32)] hover:shadow-[0_0_28px_rgba(66,223,255,0.5)] flex items-center backdrop-blur-xl transition-all duration-300 ease-out ${
              isDragging
                ? 'cursor-grabbing scale-105 shadow-[0_0_30px_rgba(168,85,247,0.6)] ring-2 ring-[#42DFFF]/60'
                : 'cursor-grab hover:scale-105'
            }`}
            title="Kéo thả để di chuyển • Bấm để trò chuyện"
          >
            <div className="max-w-0 opacity-0 overflow-hidden whitespace-nowrap group-hover:max-w-[185px] group-hover:opacity-100 group-hover:mr-2.5 text-right transition-all duration-300 ease-out">
              <span className="text-xs font-black text-[#F8F7FF] tracking-wide block">
                AVEN AI
              </span>
              <span className="text-[10px] text-[#42DFFF] font-semibold block leading-tight">
                {isLoggedIn && unreadCount > 0
                  ? `${unreadCount} tin nhắn CSKH mới`
                  : 'Trợ lý AI & CSKH'}
              </span>
            </div>

            <div className="relative w-9 h-9 shrink-0 rounded-full bg-[#0B1026] ring-2 ring-[#42DFFF]/70 shadow-[0_0_12px_rgba(66,223,255,0.45)] flex items-center justify-center group-hover:scale-105 transition-transform duration-300">
              <img
                src={AVEN_AVATAR_URL}
                alt="AVEN AI"
                draggable={false}
                className="w-full h-full rounded-full object-cover"
              />
              <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 border-2 border-[#11152F] animate-pulse" />
            </div>

            {isLoggedIn && unreadCount > 0 && (
              <span
                data-testid="cskh-widget-unread-badge"
                className="absolute -top-1.5 -right-1 min-w-5 h-5 px-1.5 rounded-full bg-rose-500 border-2 border-[#0B1026] text-white text-[10px] font-black flex items-center justify-center shadow-lg animate-bounce"
              >
                {unreadCount > 99 ? '99+' : unreadCount}
              </span>
            )}
          </button>
        </div>
      )}

      {/* 2. MỘT KHUNG CHAT DUY NHẤT (KHÔNG TÁCH NHIỀU TAB) */}
      {isOpen && (
        <div
          style={{
            width: `${chatSize.width}px`,
            height: isMinimized ? '64px' : `${chatSize.height}px`,
            maxWidth: 'calc(100vw - 24px)',
            maxHeight: 'calc(100vh - 24px)',
          }}
          className={`relative bg-[#0B1026]/98 backdrop-blur-2xl border border-[#AA9BFF]/30 rounded-3xl shadow-[0_20px_50px_rgba(0,0,0,0.85),0_0_25px_rgba(66,223,255,0.15)] flex flex-col overflow-hidden ${
            isResizing ? 'transition-none ring-2 ring-[#42DFFF]/50' : 'transition-all duration-200'
          }`}
        >
          {/* Vùng kéo thu phóng 4 cạnh & 4 góc */}
          {!isMinimized && (
            <>
              <div onMouseDown={handleResizeStart('n')} onTouchStart={handleResizeStart('n')} className="absolute top-0 left-4 right-4 h-2 cursor-ns-resize z-30" />
              <div onMouseDown={handleResizeStart('s')} onTouchStart={handleResizeStart('s')} className="absolute bottom-0 left-4 right-4 h-2 cursor-ns-resize z-30" />
              <div onMouseDown={handleResizeStart('w')} onTouchStart={handleResizeStart('w')} className="absolute top-4 bottom-4 left-0 w-2 cursor-ew-resize z-30" />
              <div onMouseDown={handleResizeStart('e')} onTouchStart={handleResizeStart('e')} className="absolute top-4 bottom-4 right-0 w-2 cursor-ew-resize z-30" />
              <div onMouseDown={handleResizeStart('nw')} onTouchStart={handleResizeStart('nw')} className="absolute top-0 left-0 w-4 h-4 cursor-nwse-resize z-40" />
              <div onMouseDown={handleResizeStart('ne')} onTouchStart={handleResizeStart('ne')} className="absolute top-0 right-0 w-4 h-4 cursor-nesw-resize z-40" />
              <div onMouseDown={handleResizeStart('sw')} onTouchStart={handleResizeStart('sw')} className="absolute bottom-0 left-0 w-4 h-4 cursor-nesw-resize z-40" />
              <div onMouseDown={handleResizeStart('se')} onTouchStart={handleResizeStart('se')} className="absolute bottom-0 right-0 w-4 h-4 cursor-nwse-resize z-40" />
            </>
          )}

          {/* HEADER */}
          <div
            onMouseDown={handleDragStart}
            onTouchStart={handleDragStart}
            onDoubleClick={handleResetToDefault}
            className="bg-[#11152F] border-b border-[#AA9BFF]/20 px-4 py-3 flex items-center justify-between text-[#F8F7FF] shadow-md cursor-grab active:cursor-grabbing select-none shrink-0"
          >
            <div className="flex items-center space-x-2.5 min-w-0">
              <div
                className={`relative w-9 h-9 rounded-2xl flex items-center justify-center text-base shrink-0 ${
                  chatMode === 'STAFF'
                    ? 'bg-gradient-to-br from-emerald-500/20 via-cyan-500/20 to-[#20204B] border border-emerald-400/50 shadow-[0_0_14px_rgba(52,211,153,0.28)]'
                    : 'bg-[#20204B] border border-[#AA9BFF]/40 shadow-[0_0_14px_rgba(66,223,255,0.22)]'
                }`}
              >
                {chatMode === 'STAFF' ? (
                  <svg
                    className="w-5 h-5 text-emerald-300"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M12 2l7 3v5c0 5-3.5 9.2-7 11-3.5-1.8-7-6-7-11V5l7-3z" />
                    <path d="M9.5 12l2 2 3.5-3.5" />
                  </svg>
                ) : (
                  <img
                    src={AVEN_AVATAR_URL}
                    alt="AVEN AI"
                    draggable={false}
                    className="w-full h-full rounded-2xl object-cover"
                  />
                )}
                <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-500 border-2 border-[#11152F]" />
              </div>

              <div className="min-w-0">
                <div className="flex items-center space-x-1.5">
                  <h4 className="font-extrabold text-xs sm:text-sm text-[#F8F7FF] truncate">
                    {chatMode === 'STAFF'
                      ? 'Nhân viên CSKH D\'AVENOR'
                      : "AVEN AI"}
                  </h4>
                  <span className="text-[10px] font-bold text-[#83F5FF] bg-[#20204B] border border-[#AA9BFF]/30 px-1.5 py-0.2 rounded shrink-0">
                    {chatMode === 'STAFF' ? ({ WAITING: 'Chờ tiếp nhận', ACTIVE: 'Đã tiếp nhận', RESOLVED: 'Đã giải quyết' }[supportProgress?.status] || 'CSKH') : 'Trực tuyến'}
                  </span>
                </div>
                <p className="text-[10px] text-[#BEC5E5] truncate mt-0.5">
                  {chatMode === 'STAFF'
                    ? isLoggedIn
                      ? 'Kênh hỗ trợ trực tiếp theo tài khoản của bạn'
                      : 'Phiên trò chuyện tạm thời'
                    : 'Trực tuyến • Đồng bộ dữ liệu thời gian thực'}
                </p>
              </div>
            </div>

            <div className="flex items-center space-x-1 text-slate-400 shrink-0" onMouseDown={(e) => e.stopPropagation()}>
              {/* Nút nhỏ "🕘 Lịch sử CSKH" ngay trên Header (chỉ hiện khi đã đăng nhập và đang ở chế độ AI) */}
              {chatMode === 'AI' && isLoggedIn && (
                <button
                  type="button"
                  onClick={handleOpenCskhHistory}
                  className="px-2 py-1 rounded-lg bg-[#20204B] hover:bg-[#2a2a60] text-[#83F5FF] border border-[#42DFFF]/35 text-[10px] font-bold flex items-center gap-1 transition-colors cursor-pointer mr-0.5"
                  title="Xem lại lịch sử trò chuyện với nhân viên CSKH"
                >
                  <span>🕘 Lịch sử CSKH</span>
                  {unreadCount > 0 && (
                    <span className="px-1.5 py-0.1 rounded-full bg-rose-500 text-white text-[9px] font-black">
                      {unreadCount}
                    </span>
                  )}
                </button>
              )}

              {/* Ở khung CSKH: thêm icon AI AVEN (để quay lại Trợ lý AI) ngay cạnh nút Reset & Thu phóng */}
              {chatMode === 'STAFF' && (
                <button
                  type="button"
                  onClick={() => setChatMode('AI')}
                  className="p-1 hover:bg-[#20204B] rounded-lg border border-transparent hover:border-[#42DFFF]/40 transition-colors cursor-pointer"
                  title="Quay lại AVEN AI"
                >
                  <img
                    src={AVEN_AVATAR_URL}
                    alt="AVEN AI"
                    draggable={false}
                    className="w-5 h-5 rounded-full object-cover ring-1 ring-[#42DFFF]/60"
                  />
                </button>
              )}

              {/* Nút Reset cho cả khung AI lẫn khung CSKH */}
              <button
                type="button"
                onClick={chatMode === 'STAFF' ? handleResetCskhChat : handleResetAiChat}
                className="p-1.5 hover:bg-slate-800 rounded-lg hover:text-white transition-colors cursor-pointer"
                title={
                  chatMode === 'STAFF'
                    ? isLoggedIn
                      ? 'Làm mới lịch sử CSKH'
                      : 'Làm mới phiên trò chuyện CSKH'
                    : 'Làm mới cuộc trò chuyện AI'
                }
              >
                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67" />
                </svg>
              </button>

              <button
                type="button"
                onClick={handleToggleExpand}
                className="p-1.5 hover:bg-slate-800 rounded-lg hover:text-white transition-colors cursor-pointer"
                title={isExpanded ? 'Thu về kích thước mặc định' : 'Phóng to khung chat'}
              >
                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="15 3 21 3 21 9" />
                  <polyline points="9 21 3 21 3 15" />
                  <line x1="21" y1="3" x2="14" y2="10" />
                  <line x1="3" y1="21" x2="10" y2="14" />
                </svg>
              </button>

              <button
                type="button"
                onClick={closeWidgetSecurely}
                className="p-1.5 hover:bg-red-500/20 rounded-lg hover:text-red-400 transition-colors cursor-pointer"
                title="Đóng cửa sổ chat"
              >
                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>
          </div>

          {!isMinimized && (
            <>

              {/* LỜI NHẮC ĐĂNG NHẬP CHO KHÁCH CHƯA ĐĂNG NHẬP Ở CHẾ ĐỘ CSKH */}
              {chatMode === 'STAFF' && !isLoggedIn && (
                <div className="px-3.5 py-2.5 bg-amber-500/10 border-b border-amber-400/25 flex items-center justify-between gap-2.5 shrink-0">
                  <span className="text-[11px] text-amber-200 leading-snug">
                    Đăng nhập để lưu và xem lại lịch sử trò chuyện
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      closeWidgetSecurely();
                      navigate('/login', {
                        state: { from: location.pathname + location.search },
                      });
                    }}
                    className="shrink-0 px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-[#0B1026] text-[11px] font-black transition-colors cursor-pointer"
                  >
                    Đăng nhập
                  </button>
                </div>
              )}

              {/* KHUNG NỘI DUNG TIN NHẮN DUY NHẤT */}
              <div
                ref={messagesContainerRef}
                onScroll={handleMessagesScroll}
                className="flex-1 p-4 overflow-y-auto space-y-4 bg-[#0B1026] scroll-smooth"
              >
                {chatMode === 'STAFF' ? (
                  <>
                    {/* Trạng thái đang tải thêm tin cũ (Infinite Scroll) */}
                    {isLoggedIn && loadingOlder && (
                      <div className="text-center py-1">
                        <span className="text-[11px] text-[#83F5FF] bg-[#11152F] px-3 py-1 rounded-full border border-[#42DFFF]/30">
                          Đang tải thêm tin nhắn cũ...
                        </span>
                      </div>
                    )}

                    {/* Báo lỗi mạng kèm nút Thử lại */}
                    {historyError && (
                      <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-400/35 flex items-center justify-between gap-2 text-xs text-rose-200">
                        <span>{historyError}</span>
                        <button
                          type="button"
                          onClick={() => {
                            if (cskhMessages.length === 0) loadInitialCskhHistory();
                            else loadOlderCskhHistory();
                          }}
                          className="shrink-0 px-2.5 py-1 rounded-lg bg-rose-500 hover:bg-rose-400 text-white text-[11px] font-bold cursor-pointer"
                        >
                          Thử lại
                        </button>
                      </div>
                    )}

                    {isLoggedIn && loadingHistory ? (
                      <div className="py-10 text-center text-xs text-[#BEC5E5]">
                        Đang tải lịch sử trò chuyện CSKH...
                      </div>
                    ) : activeCskhList.length === 0 && !historyError ? (
                      <div className="p-4 rounded-2xl bg-[#11152F] border border-[#AA9BFF]/25 text-center space-y-1.5">
                        <p className="text-xs font-bold text-[#F8F7FF]">
                          {isLoggedIn
                            ? 'Bạn chưa có cuộc trò chuyện nào với nhân viên CSKH.'
                            : 'Chào bạn! Hãy nhập nội dung bên dưới để trò chuyện với nhân viên CSKH trong phiên hiện tại.'}
                        </p>
                        <p className="text-[11px] text-[#BEC5E5]">
                          Nhắn tin bất kỳ lúc nào bên dưới, chuyên viên trực sẽ tiếp nhận và phản hồi bạn ngay tại đây.
                        </p>
                      </div>
                    ) : (
                      activeCskhList.map((msg, idx) => {
                        const curDateLabel = getDateSeparatorLabel(msg.created_at);
                        const prevDateLabel =
                          idx > 0 ? getDateSeparatorLabel(activeCskhList[idx - 1].created_at) : '';
                        const showDateHeader = curDateLabel && curDateLabel !== prevDateLabel;
                        const isCustomer = msg.sender_type === 'CUSTOMER';
                        const senderLabel = isCustomer
                          ? 'Khách'
                          : msg.sender_display_name || 'Nhân viên CSKH';

                        return (
                          <React.Fragment key={msg.id || idx}>
                            {showDateHeader && (
                              <div className="text-center my-2">
                                <span className="text-[10px] font-bold text-[#BEC5E5] bg-[#11152F] px-3 py-1 rounded-full border border-[#AA9BFF]/20">
                                  {curDateLabel}
                                </span>
                              </div>
                            )}

                            <div
                              className={`flex items-start gap-2.5 ${
                                isCustomer ? 'justify-end' : 'justify-start'
                              }`}
                            >
                              {!isCustomer && (
                                <div className="w-7 h-7 rounded-xl bg-gradient-to-br from-emerald-500/20 to-cyan-500/20 border border-emerald-400/45 text-emerald-300 flex items-center justify-center shrink-0 mt-0.5 shadow-sm">
                                  <svg
                                    className="w-3.5 h-3.5 text-emerald-300"
                                    viewBox="0 0 24 24"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="2.2"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                  >
                                    <path d="M12 2l7 3v5c0 5-3.5 9.2-7 11-3.5-1.8-7-6-7-11V5l7-3z" />
                                    <path d="M9.5 12l2 2 3.5-3.5" />
                                  </svg>
                                </div>
                              )}

                              <div className="max-w-[82%]">
                                <div
                                  className={`text-[10px] font-bold mb-1 ${
                                    isCustomer
                                      ? 'text-right text-[#C5B8FF]'
                                      : 'text-left text-emerald-300'
                                  }`}
                                >
                                  {senderLabel}
                                </div>

                                <div
                                  className={`p-3 shadow-md ${
                                    isCustomer
                                      ? 'bg-gradient-to-r from-[#F4A5FF] via-[#A855F7] via-[#42DFFF] to-[#83F5FF] text-[#0B1026] rounded-2xl rounded-tr-xs font-bold'
                                      : 'bg-[#11152F] border border-emerald-400/35 text-[#F8F7FF] rounded-2xl rounded-tl-xs'
                                  }`}
                                >
                                  {renderSafePlainCskhContent(msg.content)}
                                </div>

                                <div
                                  className={`text-[10px] text-[#929ABD] mt-1 ${
                                    isCustomer ? 'text-right' : 'text-left'
                                  }`}
                                >
                                  {formatMessageClock(msg.created_at)}
                                </div>
                              </div>

                              {isCustomer && (
                                <div className="w-7 h-7 rounded-full bg-[#A855F7]/20 border border-[#A855F7]/40 text-[#F4A5FF] flex items-center justify-center text-xs shrink-0 mt-0.5">
                                  👤
                                </div>
                              )}
                            </div>
                          </React.Fragment>
                        );
                      })
                    )}
                    <div ref={messagesEndRef} />
                  </>
                ) : (
                  <>
                    <div className="text-center">
                      <span className="text-[11px] font-medium text-[#BEC5E5] bg-[#11152F] px-3 py-1 rounded-full border border-[#AA9BFF]/20">
                        Hôm nay, {sessionStartedTime}
                      </span>
                    </div>

                    {aiMessages.map((msg, messageIndex) => (
                      <div
                        key={msg.id}
                        className={`flex items-start gap-2.5 ${
                          msg.sender === 'user' ? 'justify-end' : 'justify-start'
                        }`}
                      >
                        {msg.sender === 'bot' && (
                          <div className="w-7 h-7 rounded-xl overflow-hidden bg-[#0B1026] border border-[#AA9BFF]/45 flex items-center justify-center shrink-0 shadow-sm mt-0.5">
                            <img
                              src={AVEN_AVATAR_URL}
                              alt="AVEN AI"
                              draggable={false}
                              className="w-full h-full object-cover"
                            />
                          </div>
                        )}

                        {(() => {
                          const historical = msg.sender === 'bot' && messageIndex < aiMessages.length - 1;
                          const hasBudgetRichCard = msg.richCard?.type === 'BUDGET_PLAN';
                          const cardsToRender = hasBudgetRichCard
                            ? []
                            : Array.isArray(msg.movieCards) && msg.movieCards.length > 0
                              ? msg.movieCards
                              : msg.movieCard && msg.movieCard.showtimeId
                                ? [msg.movieCard]
                                : [];
                          const hasCards = cardsToRender.length > 0;
                          const isWideGrid = chatSize.width >= 580 && cardsToRender.length > 1;

                          return (
                            <div className={isWideGrid ? 'max-w-[92%] w-full' : 'max-w-[85%]'}>
                              <div
                                className={`p-3.5 shadow-md ${
                                  msg.sender === 'user'
                                    ? 'bg-gradient-to-r from-[#F4A5FF] via-[#A855F7] via-[#42DFFF] to-[#83F5FF] text-[#0B1026] rounded-2xl rounded-tr-xs font-bold'
                                    : 'bg-[#11152F] border border-[#AA9BFF]/20 text-[#F8F7FF] rounded-2xl rounded-tl-xs'
                                }`}
                              >
                                {historical && (hasCards || msg.richCard) && msg.id !== 'welcome-1' && (
                                  <small className="block mb-1">Thông tin tại thời điểm trả lời • {msg.time}</small>
                                )}
                                {!historical && hasCards && (
                                  <div className="flex items-center space-x-1.5 text-emerald-400 font-extrabold text-xs mb-2">
                                    <span>{cardsToRender.length > 1 ? '🎬' : '✔'}</span>
                                    <span>
                                      {cardsToRender.length > 1
                                        ? 'Chọn phim hoặc bấm giờ chiếu để đặt vé'
                                        : 'Suất chiếu phù hợp từ hệ thống'}
                                    </span>
                                  </div>
                                )}

                                {renderAiMessageContent(msg.text, hasCards, historical)}
                                {!historical && (hasCards || hasBudgetRichCard || msg.text?.includes('/booking/seat/')) && (
                                  <small className="block mt-2">Giá tạm tính. Ghế chưa được giữ. Kiểm tra lại khi chọn ghế.</small>
                                )}

                                {!historical && hasBudgetRichCard && (
                                  <BudgetPlanRichCard
                                    richCard={msg.richCard}
                                    onNavigateBooking={(bookingLink, suggestedSeats) => {
                                      navigate(bookingLink, {
                                        state:
                                          Array.isArray(suggestedSeats) && suggestedSeats.length > 0
                                            ? { draftSeats: suggestedSeats }
                                            : undefined,
                                      });
                                      closeWidgetSecurely();
                                    }}
                                  />
                                )}

                                {!historical && hasCards && (
                                  <div className={isWideGrid ? 'grid grid-cols-2 gap-2.5 mt-3' : 'space-y-2 mt-3'}>
                                    {cardsToRender.map((card, cIdx) => {
                                      const slots =
                                        Array.isArray(card.showtimes) && card.showtimes.length > 0
                                          ? card.showtimes
                                          : card.showtimeId
                                            ? [
                                                {
                                                  showtimeId: card.showtimeId,
                                                  time: card.time,
                                                  room: card.room,
                                                  format: card.format || '',
                                                  price: card.price || '',
                                                  availableSeats: card.availableSeats,
                                                },
                                              ]
                                            : [];

                                      return (
                                        <div
                                          key={`${card.movieId || card.title}-${cIdx}`}
                                          className="bg-[#0B1026] border border-[#AA9BFF]/25 hover:border-[#42DFFF]/60 rounded-xl p-2.5 transition-all"
                                        >
                                          <div className="flex items-center justify-between gap-2.5">
                                            <div
                                              onClick={() => {
                                                const targetUrl = card.movieId
                                                  ? `/movie/${card.movieId}`
                                                  : card.showtimeId
                                                    ? `/booking/seat/${card.showtimeId}`
                                                    : null;
                                                if (targetUrl) {
                                                  navigate(targetUrl);
                                                  closeWidgetSecurely();
                                                }
                                              }}
                                              className="flex items-center space-x-2.5 cursor-pointer group min-w-0 flex-1"
                                            >
                                              <img
                                                src={card.poster}
                                                alt={card.title}
                                                className="w-10 h-14 rounded-lg object-cover border border-[#AA9BFF]/25 shrink-0"
                                              />
                                              <div className="min-w-0 flex-1">
                                                <span className="font-extrabold text-[#F8F7FF] text-xs block truncate group-hover:text-[#42DFFF] transition-colors">
                                                  {card.title}
                                                </span>
                                                <div className="flex flex-wrap items-center gap-1.5 mt-1">
                                                  {card.ageRating && (
                                                    <span className="px-1.5 py-0.5 rounded bg-[#20204B] border border-[#AA9BFF]/25 text-[9px] font-black text-[#F8F7FF]">
                                                      {card.ageRating}
                                                    </span>
                                                  )}
                                                  {card.rating != null && <div className="inline-flex items-center space-x-0.5 bg-cyan-500/15 border border-[#42DFFF]/30 px-1.5 py-0.2 rounded text-[10px] text-[#42DFFF] font-bold">
                                                    <span>★</span>
                                                    <span>{card.rating}</span>
                                                  </div>}
                                                </div>
                                              </div>
                                            </div>

                                            {card.movieId && (
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  navigate(`/movie/${card.movieId}`);
                                                  closeWidgetSecurely();
                                                }}
                                                className="shrink-0 bg-[#20204B] hover:bg-[#25234D] text-[#F8F7FF] px-2 py-1.5 rounded-lg text-[10px] font-bold border border-[#AA9BFF]/25 cursor-pointer"
                                              >
                                                Chi tiết
                                              </button>
                                            )}
                                          </div>

                                          {slots.length > 0 && (
                                            <div className="flex flex-wrap gap-1.5 mt-2 pt-2 border-t border-[#AA9BFF]/20">
                                              {slots.map((slot) => (
                                                <button
                                                  key={slot.showtimeId}
                                                  type="button"
                                                  onClick={() => {
                                                    navigate(`/booking/seat/${slot.showtimeId}`);
                                                    closeWidgetSecurely();
                                                  }}
                                                  className="inline-flex items-center gap-1 px-2.5 py-1 bg-gradient-to-r from-[#F4A5FF] via-[#A855F7] via-[#42DFFF] to-[#83F5FF] text-[#0B1026] text-[10px] font-black rounded-lg shadow-sm hover:scale-[1.02] cursor-pointer"
                                                >
                                                  <span>
                                                    Đặt {slot.time}
                                                    {slot.format ? ` • ${slot.format}` : ''}
                                                    {slot.price ? ` • ${slot.price}` : ''}
                                                  </span>
                                                  <span>➔</span>
                                                </button>
                                              ))}
                                            </div>
                                          )}
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>

                              <div
                                className={`flex items-center space-x-1.5 mt-1 text-[10px] text-[#929ABD] ${
                                  msg.sender === 'user' ? 'justify-end' : 'justify-start'
                                }`}
                              >
                                {msg.sender === 'user' && (
                                  <span className="text-[#42DFFF] font-bold">✔✔</span>
                                )}
                                <span>{msg.time}</span>
                                {msg.sender === 'bot' && msg.messageId && (
                                  <div className="inline-flex items-center gap-1 ml-1">
                                    <button
                                      type="button"
                                      disabled={Boolean(msg.feedbackRating) || msg.feedbackSubmitting}
                                      onClick={() => handleSubmitFeedback(msg, 'UP')}
                                      title="Câu trả lời hữu ích"
                                      className={`px-1.5 py-0.5 rounded border text-[10px] transition-colors ${
                                        msg.feedbackRating === 'UP'
                                          ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300'
                                          : msg.feedbackRating
                                            ? 'opacity-35 border-transparent cursor-not-allowed'
                                            : 'border-[#AA9BFF]/20 hover:border-emerald-400/50 hover:text-emerald-300 cursor-pointer'
                                      }`}
                                    >
                                      👍
                                    </button>
                                    <button
                                      type="button"
                                      disabled={Boolean(msg.feedbackRating) || msg.feedbackSubmitting}
                                      onClick={() => handleSubmitFeedback(msg, 'DOWN')}
                                      title="Câu trả lời chưa tốt"
                                      className={`px-1.5 py-0.5 rounded border text-[10px] transition-colors ${
                                        msg.feedbackRating === 'DOWN'
                                          ? 'bg-rose-500/20 border-rose-400/50 text-rose-300'
                                          : msg.feedbackRating
                                            ? 'opacity-35 border-transparent cursor-not-allowed'
                                            : 'border-[#AA9BFF]/20 hover:border-rose-400/50 hover:text-rose-300 cursor-pointer'
                                      }`}
                                    >
                                      👎
                                    </button>
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })()}

                        {msg.sender === 'user' && (
                          <div className="w-7 h-7 rounded-full bg-[#A855F7]/20 border border-[#A855F7]/40 text-[#F4A5FF] flex items-center justify-center text-xs shrink-0 mt-0.5">
                            👤
                          </div>
                        )}
                      </div>
                    ))}

                    {loadingAi && (
                      <div className="flex items-start gap-2.5">
                        <div className="w-7 h-7 rounded-xl overflow-hidden bg-[#0B1026] border border-[#42DFFF]/50 flex items-center justify-center shrink-0 shadow-sm">
                          <img
                            src={AVEN_AVATAR_URL}
                            alt="AVEN AI"
                            draggable={false}
                            className="w-full h-full object-cover"
                          />
                        </div>
                        <div className="bg-[#11152F] border border-[#AA9BFF]/25 rounded-2xl rounded-tl-xs px-4 py-3 text-[#BEC5E5] text-xs flex items-center space-x-2">
                          <span className="w-2 h-2 rounded-full bg-[#42DFFF] animate-bounce" />
                          <span className="w-2 h-2 rounded-full bg-[#A855F7] animate-bounce [animation-delay:0.2s]" />
                          <span className="w-2 h-2 rounded-full bg-[#F4A5FF] animate-bounce [animation-delay:0.4s]" />
                          <span className="text-[11px] font-medium pl-1">
                            AVEN AI đang tra cứu dữ liệu thời gian thực...
                          </span>
                        </div>
                      </div>
                    )}
                    <div ref={messagesEndRef} />
                  </>
                )}
              </div>

              {/* Ô NHẬP TIN NHẮN CHUNG (Tự chuyển xử lý theo chế độ AI hoặc CSKH) */}
              <div className="p-3 bg-[#11152F] border-t border-[#AA9BFF]/20 shrink-0">
                <form
                  onSubmit={chatMode === 'STAFF' ? handleSendCskhMessage : handleSendAi}
                  className={`bg-[#0B1026] border rounded-2xl flex items-center px-3 py-1.5 transition-all ${
                    chatMode === 'STAFF'
                      ? 'border-emerald-400/35 focus-within:border-emerald-400'
                      : 'border-[#AA9BFF]/30 focus-within:border-[#42DFFF]'
                  }`}
                >
                  <input
                    ref={inputRef}
                    type="text"
                    maxLength={1000}
                    placeholder={
                      chatMode === 'STAFF'
                        ? 'Nhập tin nhắn gửi nhân viên CSKH...'
                        : 'Nhập câu hỏi của bạn (Tiếng Việt / English)...'
                    }
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    className="flex-1 bg-transparent text-xs sm:text-[13px] text-[#F8F7FF] placeholder-[#BEC5E5]/50 focus:outline-none"
                  />

                  {chatMode === 'AI' && (
                    <button
                      type="button"
                      onClick={handleToggleVoice}
                      className={`p-1.5 rounded-lg transition-colors cursor-pointer mr-1.5 ${
                        isListening
                          ? 'text-red-400 bg-red-500/20 animate-pulse'
                          : 'text-[#BEC5E5] hover:text-[#F8F7FF] hover:bg-[#20204B]'
                      }`}
                      title="Nhập bằng giọng nói"
                    >
                      <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
                        <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                        <line x1="12" y1="19" x2="12" y2="23" />
                        <line x1="8" y1="23" x2="16" y2="23" />
                      </svg>
                    </button>
                  )}

                  <button
                    type="submit"
                    disabled={(chatMode === 'STAFF' ? sendingCskh || (isLoggedIn && !cskhReady) : loadingAi) || !input.trim()}
                    className={`w-8 h-8 rounded-xl flex items-center justify-center transition-all shadow-md shrink-0 ${
                      chatMode === 'STAFF'
                        ? 'bg-gradient-to-r from-emerald-400 to-cyan-400 text-[#0B1026]'
                        : 'bg-gradient-to-r from-[#F4A5FF] via-[#A855F7] via-[#42DFFF] to-[#83F5FF] text-[#0B1026]'
                    } ${
                      (chatMode === 'STAFF' ? sendingCskh : loadingAi) || !input.trim()
                        ? 'opacity-40 cursor-not-allowed'
                        : 'hover:brightness-110 hover:scale-105 cursor-pointer'
                    }`}
                    title="Gửi tin nhắn"
                  >
                    <svg className="w-4 h-4 text-[#0B1026] -rotate-45 ml-0.5" viewBox="0 0 24 24" fill="currentColor">
                      <path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z" />
                    </svg>
                  </button>
                </form>

                <div className="flex items-center justify-between text-[10px] pt-2 px-1 text-[#929ABD]">
                  <span className={chatMode === 'STAFF' ? 'text-emerald-300 font-medium' : 'text-[#42DFFF] font-medium'}>
                    {chatMode === 'STAFF'
                      ? '🔒 Kết nối CSKH được mã hóa & bảo vệ theo tài khoản'
                      : 'AVEN AI'}
                  </span>
                  <span>Nhấn Enter để gửi</span>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};

export default ChatWidget;
