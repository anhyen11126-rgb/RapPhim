import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import SidebarAdmin from '../../components/admin/SidebarAdmin';
import TopbarAdmin from '../../components/admin/TopbarAdmin';
import api from '../../services/api';
import AdminAiCopilotPanel from '../../components/admin/AdminAiCopilotPanel';

const INTENT_LABELS = {
  GREETING: { label: '👋 Chào hỏi mở đầu', cls: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' },
  GRATITUDE: { label: '🥰 Cảm ơn / Phản hồi', cls: 'bg-pink-500/15 text-pink-400 border-pink-500/30' },
  GOODBYE: { label: '👋 Tạm biệt', cls: 'bg-slate-700/50 text-slate-300 border-slate-600' },
  BOT_IDENTITY: { label: '🤖 Hỏi thông tin Bot', cls: 'bg-blue-500/15 text-blue-300 border-blue-500/30' },
  COUPLE_DATING: { label: '💑 Tư vấn Hẹn hò / Cặp đôi', cls: 'bg-rose-500/15 text-rose-400 border-rose-500/30' },
  MOOD_THERAPY: { label: '🌈 Tâm sự / Xả stress', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' },
  PAYMENT_GUIDE: { label: '💳 Hướng dẫn Thanh toán', cls: 'bg-teal-500/15 text-teal-300 border-teal-500/30' },
  MEMBERSHIP_TIER: { label: '👑 Hạng thẻ & Tích điểm', cls: 'bg-yellow-500/15 text-yellow-400 border-yellow-500/30' },
  COMING_SOON: { label: '🍿 Phim sắp chiếu', cls: 'bg-orange-500/15 text-orange-400 border-orange-500/30' },
  GENRE_SEARCH: { label: '🎭 Tìm theo thể loại', cls: 'bg-violet-500/15 text-violet-400 border-violet-500/30' },
  CONVERSATIONAL_FOLLOWUP: { label: '💬 Trò chuyện tự nhiên', cls: 'bg-sky-500/15 text-sky-300 border-sky-500/30' },
  MOVIE_DETAIL: { label: '🎬 Tra cứu phim', cls: 'bg-blue-500/15 text-blue-400 border-blue-500/30' },
  SHOWTIME_3D: { label: '👓 Suất chiếu 3D', cls: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30' },
  PROMOTION_VOUCHER: { label: '🎁 Ưu đãi & Voucher', cls: 'bg-amber-500/15 text-amber-400 border-amber-500/30' },
  CONCESSION_COMBO: { label: '🍿 Bắp nước & Combo', cls: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' },
  PRICE_TICKET: { label: '🎟️ Giá vé', cls: 'bg-purple-500/15 text-purple-400 border-purple-500/30' },
  CINEMA_LOCATION: { label: '🏢 Cụm rạp Đà Nẵng', cls: 'bg-indigo-500/15 text-indigo-400 border-indigo-500/30' },
  KIDS_FAMILY_MOVIE: { label: '👨‍👩‍👧 Phim gia đình', cls: 'bg-pink-500/15 text-pink-400 border-pink-500/30' },
  TOP_RECOMMENDATION: { label: '✨ Tư vấn ghế & IMAX', cls: 'bg-rose-500/15 text-rose-400 border-rose-500/30' },
  GEMINI_RAG: { label: '🤖 Gemini AI RAG', cls: 'bg-blue-600/20 text-blue-300 border-blue-400/40' },
};

const VIEW_META = {
  COPILOT: {
    badge: 'Phân tích',
    subtitle: 'Trợ lý phân tích vận hành chỉ đọc • Biểu đồ & đề xuất thời gian thực',
  },
  CONFIG: {
    badge: 'Cấu hình & FAQ',
    subtitle: 'Quản lý danh tính AVEN, lời chào, gợi ý nhanh và Kho Tri Thức FAQ',
  },
  TEST: {
    badge: 'Kiểm thử phản hồi',
    subtitle: 'Live Sandbox kiểm tra trực tiếp phản hồi của AVEN trước khi vận hành',
  },
  LOGS: {
    badge: 'Lịch sử & Thống kê',
    subtitle: 'Theo dõi hội thoại AiChatLog và tỷ lệ hài lòng AI Feedback',
  },
};

const ChatbotManagePage = () => {
  const [activeTab, setActiveTab] = useState('COPILOT');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [config, setConfig] = useState({
    botName: "AVEN AI",
    botVersion: '4.0',
    welcomeMessage: '',
    systemPromptNote: '',
    isEnabled: true,
    quickChips: [],
    faqs: [],
  });
  const [logs, setLogs] = useState([]);
  const [feedbackStats, setFeedbackStats] = useState({
    total: 0,
    upCount: 0,
    downCount: 0,
    satisfactionRate: 0,
    byIntent: [],
  });
  const [selectedIntentFilter, setSelectedIntentFilter] = useState('ALL');
  const [ragStats, setRagStats] = useState({
    hasGeminiKey: false,
    engineMode: 'Database RAG Engine (Trực tiếp MongoDB)',
    movies: 0,
    showtimes: 0,
    concessions: 0,
    promotions: 0,
  });

  // Form thêm mới kịch bản FAQ
  const [faqForm, setFaqForm] = useState({
    title: '',
    keywords: '',
    category: 'POLICY',
    answer: '',
  });

  // Khung test nhanh Chatbot ngay tại trang Admin
  const [testQuestion, setTestQuestion] = useState('');
  const [testReply, setTestReply] = useState(null);
  const [testingBot, setTestingBot] = useState(false);
  const [searchLog, setSearchLog] = useState('');

  useEffect(() => {
    fetchChatbotData();
  }, []);

  const fetchChatbotData = async () => {
    try {
      setLoading(true);
      const res = await api.get('/admin/chatbot');
      if (res.data) {
        if (res.data.config) setConfig(res.data.config);
        if (Array.isArray(res.data.logs)) setLogs(res.data.logs);
        if (res.data.feedbackStats) {
          setFeedbackStats({
            total: Number(res.data.feedbackStats.total) || 0,
            upCount: Number(res.data.feedbackStats.upCount) || 0,
            downCount: Number(res.data.feedbackStats.downCount) || 0,
            satisfactionRate: Number(res.data.feedbackStats.satisfactionRate) || 0,
            byIntent: Array.isArray(res.data.feedbackStats.byIntent)
              ? res.data.feedbackStats.byIntent
              : [],
          });
        }
        if (res.data.ragStats) setRagStats(res.data.ragStats);
      }
    } catch (err) {
      console.error('Lỗi tải dữ liệu quản lý Chatbot AI:', err);
    } finally {
      setLoading(false);
    }
  };

  // Lưu cấu hình chung & Quick Chips
  const handleSaveConfig = async (e) => {
    if (e) e.preventDefault();
    try {
      setSaving(true);
      const res = await api.put('/admin/chatbot/config', {
        botName: config.botName,
        botVersion: config.botVersion,
        welcomeMessage: config.welcomeMessage,
        systemPromptNote: config.systemPromptNote,
        isEnabled: config.isEnabled,
        quickChips: config.quickChips,
      });
      alert(res.data?.message || 'Đã lưu cấu hình Chatbot AI thành công!');
      fetchChatbotData();
    } catch (err) {
      alert('Lỗi lưu cấu hình: ' + (err.response?.data?.message || err.message));
    } finally {
      setSaving(false);
    }
  };

  // Bật / Tắt nhanh trạng thái hoạt động của Chatbot
  const handleToggleBotEnabled = async () => {
    try {
      const nextState = !config.isEnabled;
      setConfig((prev) => ({ ...prev, isEnabled: nextState }));
      await api.put('/admin/chatbot/config', {
        ...config,
        isEnabled: nextState,
      });
    } catch (err) {
      alert('Không thể đổi trạng thái Chatbot: ' + (err.response?.data?.message || err.message));
    }
  };

  // Thêm kịch bản FAQ mới vào Kho tri thức DB
  const handleAddFaq = async (e) => {
    e.preventDefault();
    if (!faqForm.title.trim() || !faqForm.keywords.trim() || !faqForm.answer.trim()) {
      alert('Vui lòng điền đầy đủ Tiêu đề, Từ khóa nhận diện và Nội dung câu trả lời!');
      return;
    }

    try {
      setSaving(true);
      const res = await api.post('/admin/chatbot/faqs', faqForm);
      alert(res.data?.message || 'Đã thêm kịch bản hỏi đáp mới!');
      setFaqForm({ title: '', keywords: '', category: 'POLICY', answer: '' });
      fetchChatbotData();
    } catch (err) {
      alert('Lỗi thêm kịch bản: ' + (err.response?.data?.message || err.message));
    } finally {
      setSaving(false);
    }
  };

  const handleToggleFaqActive = async (faq) => {
    try {
      const faqId = faq._id || faq.id;
      await api.put(`/admin/chatbot/faqs/${faqId}`, {
        isActive: !faq.isActive,
      });
      fetchChatbotData();
    } catch (err) {
      alert('Lỗi cập nhật FAQ: ' + (err.response?.data?.message || err.message));
    }
  };

  const handleDeleteFaq = async (faqId) => {
    if (!window.confirm('Xóa kịch bản câu hỏi này khỏi Kho tri thức AI?')) return;
    try {
      await api.delete(`/admin/chatbot/faqs/${faqId}`);
      fetchChatbotData();
    } catch (err) {
      alert('Lỗi xóa FAQ: ' + (err.response?.data?.message || err.message));
    }
  };

  // Quản lý Quick Chips
  const handleChipChange = (index, field, value) => {
    const updated = [...(config.quickChips || [])];
    updated[index] = { ...updated[index], [field]: value };
    setConfig({ ...config, quickChips: updated });
  };

  const handleAddChip = () => {
    setConfig({
      ...config,
      quickChips: [
        ...(config.quickChips || []),
        { label: '✨ Gợi ý mới', query: 'Cho tôi hỏi thông tin về rạp D\'AVENOR Đà Nẵng' },
      ],
    });
  };

  const handleRemoveChip = (index) => {
    const updated = (config.quickChips || []).filter((_, i) => i !== index);
    setConfig({ ...config, quickChips: updated });
  };

  // Xóa lịch sử hội thoại
  const handleDeleteLog = async (id) => {
    try {
      await api.delete(`/admin/chatbot/logs/${id}`);
      setLogs((prev) => prev.filter((l) => l.id !== id));
    } catch (err) {
      alert('Không thể xóa bản ghi: ' + (err.response?.data?.message || err.message));
    }
  };

  const handleClearAllLogs = async () => {
    if (!window.confirm('Bạn có chắc muốn xóa toàn bộ lịch sử hội thoại khách hàng?')) return;
    try {
      const res = await api.delete('/admin/chatbot/logs-cleanup/all');
      alert(res.data?.message || 'Đã dọn dẹp lịch sử hội thoại!');
      fetchChatbotData();
    } catch (err) {
      alert('Lỗi dọn lịch sử chat: ' + (err.response?.data?.message || err.message));
    }
  };

  // Gửi câu hỏi test thử AI ngay tại trang Admin
  const handleTestBot = async (e) => {
    e.preventDefault();
    if (!testQuestion.trim() || testingBot) return;
    try {
      setTestingBot(true);
      const res = await api.post('/ai/chat', {
        message: testQuestion.trim(),
        userName: 'Admin (Test hệ thống)',
        userEmail: 'admin@davenor.vn',
      });
      setTestReply(res.data);
      fetchChatbotData();
    } catch (err) {
      alert('Lỗi test AI: ' + (err.response?.data?.message || err.message));
    } finally {
      setTestingBot(false);
    }
  };

  const availableIntents = Array.from(
    new Set([
      ...logs.map((l) => l.intent).filter(Boolean),
      ...(feedbackStats.byIntent || []).map((item) => item.intent).filter(Boolean),
    ])
  ).sort();

  const activeFeedbackSummary =
    selectedIntentFilter === 'ALL'
      ? feedbackStats
      : (feedbackStats.byIntent || []).find((item) => item.intent === selectedIntentFilter) || {
          total: 0,
          upCount: 0,
          downCount: 0,
          satisfactionRate: 0,
        };

  const filteredLogs = logs.filter((l) => {
    if (selectedIntentFilter !== 'ALL' && l.intent !== selectedIntentFilter) {
      return false;
    }
    const q = searchLog.toLowerCase().trim();
    if (!q) return true;
    return (
      (l.userMessage || '').toLowerCase().includes(q) ||
      (l.botReply || '').toLowerCase().includes(q) ||
      (l.userName || '').toLowerCase().includes(q) ||
      (l.intent || '').toLowerCase().includes(q)
    );
  });

  const toggleAdminView = (targetTab) => {
    setActiveTab((prev) => (prev === targetTab ? 'COPILOT' : targetTab));
  };

  const currentViewMeta = VIEW_META[activeTab] || VIEW_META.COPILOT;

  const isCopilotView = activeTab === 'COPILOT';

  return (
    <div
      className={`flex bg-slate-950 text-white ${
        isCopilotView ? 'min-h-screen lg:h-screen lg:overflow-hidden' : 'min-h-screen'
      }`}
    >
      <SidebarAdmin />
      <div
        className={`flex-1 flex flex-col min-w-0 ${
          isCopilotView ? 'lg:h-screen lg:overflow-hidden' : ''
        }`}
      >
        <TopbarAdmin />

        <main
          className={
            isCopilotView
              ? 'p-4 sm:p-5 flex-1 min-h-0 flex flex-col gap-4 overflow-y-auto lg:overflow-hidden'
              : 'p-5 sm:p-6 space-y-5 flex-1 overflow-y-auto'
          }
        >
          {/* Header gọn hiện đại: AVEN AI ở trung tâm + 3 icon quản trị tích hợp ngay trên thanh công cụ */}
          <div className="bg-slate-900/90 border border-slate-800 rounded-2xl px-4 py-3 shadow-lg flex flex-col xl:flex-row xl:items-center justify-between gap-3.5 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setActiveTab('COPILOT')}
                title="Về màn hình chính AVEN AI"
                className="relative w-10 h-10 rounded-2xl overflow-hidden border border-cyan-400/50 shadow-[0_0_16px_rgba(34,211,238,0.22)] shrink-0 cursor-pointer hover:scale-105 transition-transform"
              >
                <img
                  src="/aven-avatar.jpg"
                  alt="AVEN AI"
                  draggable={false}
                  className="w-full h-full object-cover"
                />
              </button>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-lg sm:text-xl font-black tracking-tight text-white truncate">
                    AVEN AI
                  </h1>
                  <span className="px-2 py-0.5 rounded-lg text-[11px] font-bold bg-cyan-500/15 text-cyan-300 border border-cyan-400/35">
                    {currentViewMeta.badge}
                  </span>
                  <span className="hidden md:inline-flex items-center gap-1.5 text-[11px] text-slate-400 bg-slate-950/80 border border-slate-800 px-2.5 py-0.5 rounded-lg">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                    {ragStats.movies} phim • {ragStats.showtimes} suất • {config.faqs?.length || 0} FAQ • {logs.length} log
                  </span>
                </div>
                <p className="text-xs text-slate-400 truncate mt-0.5">
                  {currentViewMeta.subtitle}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {/* Nút quay lại AVEN AI khi đang mở 1 trong 3 công cụ quản trị */}
              {activeTab !== 'COPILOT' && (
                <button
                  type="button"
                  onClick={() => setActiveTab('COPILOT')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-400/40 transition-all cursor-pointer"
                >
                  <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M19 12H5" />
                    <path d="M12 19l-7-7 7-7" />
                  </svg>
                  <span>AVEN AI</span>
                </button>
              )}

              {/* Cụm 3 icon chức năng quản trị ẩn gọn trên Header: Cấu hình & FAQ | Kiểm thử phản hồi | Lịch sử & Thống kê */}
              <div className="inline-flex items-center gap-1 bg-slate-950/90 border border-slate-800 p-1 rounded-xl">
                <button
                  type="button"
                  onClick={() => toggleAdminView('CONFIG')}
                  title="Cấu hình & FAQ"
                  aria-label="Cấu hình & FAQ"
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    activeTab === 'CONFIG'
                      ? 'bg-red-600 text-white shadow-md shadow-red-600/25'
                      : 'text-slate-300 hover:text-white hover:bg-slate-800'
                  }`}
                >
                  <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="3" />
                    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
                  </svg>
                  <span className="hidden 2xl:inline">Cấu hình & FAQ</span>
                </button>

                <button
                  type="button"
                  onClick={() => toggleAdminView('TEST')}
                  title="Kiểm thử phản hồi (Live Sandbox)"
                  aria-label="Kiểm thử phản hồi"
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    activeTab === 'TEST'
                      ? 'bg-red-600 text-white shadow-md shadow-red-600/25'
                      : 'text-slate-300 hover:text-white hover:bg-slate-800'
                  }`}
                >
                  <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
                  </svg>
                  <span className="hidden 2xl:inline">Kiểm thử</span>
                </button>

                <button
                  type="button"
                  onClick={() => toggleAdminView('LOGS')}
                  title="Lịch sử hội thoại & Thống kê Feedback"
                  aria-label="Lịch sử & Thống kê"
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    activeTab === 'LOGS'
                      ? 'bg-red-600 text-white shadow-md shadow-red-600/25'
                      : 'text-slate-300 hover:text-white hover:bg-slate-800'
                  }`}
                >
                  <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M3 3v18h18" />
                    <path d="M18 17V9" />
                    <path d="M13 17V5" />
                    <path d="M8 17v-3" />
                  </svg>
                  <span className="hidden 2xl:inline">Lịch sử</span>
                </button>
              </div>

              <span className="hidden sm:block w-px h-6 bg-slate-800" />

              {/* Nhóm điều khiển nhanh */}
              <Link
                to="/admin/support-chat"
                title="Mở Hộp thư Chat CSKH trực tiếp"
                className="inline-flex items-center gap-1.5 bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-300 px-3 py-2 rounded-xl text-xs font-bold border border-cyan-400/35 transition-all cursor-pointer"
              >
                <svg className="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 18v-6a9 9 0 0 1 18 0v6" />
                  <path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z" />
                </svg>
                <span>CSKH</span>
              </Link>

              <button
                type="button"
                onClick={handleToggleBotEnabled}
                title={config.isEnabled ? 'Chatbot đang bật ngoài trang chủ — bấm để tạm tắt' : 'Chatbot đang tạm tắt — bấm để bật lại'}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                  config.isEnabled
                    ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40 hover:bg-emerald-500/25'
                    : 'bg-rose-500/15 text-rose-400 border-rose-500/40 hover:bg-rose-500/25'
                }`}
              >
                <span className={`w-2 h-2 rounded-full ${config.isEnabled ? 'bg-emerald-400' : 'bg-rose-400'}`} />
                <span>{config.isEnabled ? 'Đang bật' : 'Đang tắt'}</span>
              </button>

              <button
                type="button"
                onClick={fetchChatbotData}
                title="Làm mới dữ liệu"
                aria-label="Làm mới dữ liệu"
                className="p-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl border border-slate-700 transition-all cursor-pointer"
              >
                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21 2v6h-6" />
                  <path d="M21 13a9 9 0 1 1-3-7.7L21 8" />
                </svg>
              </button>
            </div>
          </div>

          {/* Thanh thông số RAG gọn + nút xóa log (chỉ hiện khi mở 1 trong 3 công cụ quản trị) */}
          {activeTab !== 'COPILOT' && (
            <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-900/60 border border-slate-800/80 rounded-xl px-4 py-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-300">
                <span>
                  <span className="text-slate-500">Engine:</span>{' '}
                  <strong className="text-blue-400">{ragStats.engineMode}</strong>
                </span>
                <span>
                  <span className="text-slate-500">RAG DB:</span>{' '}
                  <strong className="text-white">{ragStats.movies}</strong> phim •{' '}
                  <strong className="text-white">{ragStats.showtimes}</strong> suất •{' '}
                  <strong className="text-white">{ragStats.concessions}</strong> combo •{' '}
                  <strong className="text-white">{ragStats.promotions}</strong> ưu đãi
                </span>
                <span>
                  <span className="text-slate-500">Kho FAQ:</span>{' '}
                  <strong className="text-amber-400">{config.faqs?.length || 0}</strong>
                </span>
                <span>
                  <span className="text-slate-500">Hội thoại:</span>{' '}
                  <strong className="text-emerald-400">{logs.length}</strong>
                </span>
              </div>

              {activeTab === 'LOGS' && logs.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearAllLogs}
                  className="text-xs bg-rose-600/20 hover:bg-rose-600 text-rose-300 hover:text-white px-3 py-1.5 rounded-lg font-bold border border-rose-500/30 transition-all cursor-pointer"
                >
                  🧹 Xóa toàn bộ lịch sử chat
                </button>
              )}
            </div>
          )}

          {activeTab === 'COPILOT' && <AdminAiCopilotPanel />}

          {activeTab === 'TEST' && <>
          {/* Khung Test nhanh phản hồi AI ngay trong Admin */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-xl space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <span>⚡</span>
                <span>Kiểm tra nhanh phản hồi của Trợ lý AI (Live Sandbox)</span>
              </h2>
              <div className="flex flex-wrap gap-1.5">
                {[
                  'Suất chiếu 3D lúc 21h-22h giá bao nhiêu?',
                  'Có mã voucher giảm giá hay combo bắp nước nào rẻ không?',
                  'Chính sách đổi trả vé của rạp thế nào?',
                ].map((sample, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => setTestQuestion(sample)}
                    className="text-[11px] bg-slate-800 hover:bg-slate-700 text-slate-300 px-2.5 py-1 rounded-lg border border-slate-700 cursor-pointer transition-colors"
                  >
                    {sample}
                  </button>
                ))}
              </div>
            </div>

            <form onSubmit={handleTestBot} className="flex flex-col sm:flex-row gap-2.5">
              <input
                type="text"
                value={testQuestion}
                onChange={(e) => setTestQuestion(e.target.value)}
                placeholder="Nhập câu hỏi đóng vai khách hàng để kiểm tra độ thông minh của Chatbot..."
                className="flex-1 bg-slate-950 border border-slate-700 rounded-xl px-4 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
              />
              <button
                type="submit"
                disabled={testingBot}
                className="bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-bold px-5 py-2.5 rounded-xl text-sm shadow-lg shadow-blue-600/20 cursor-pointer shrink-0"
              >
                {testingBot ? 'Đang suy nghĩ...' : '🤖 Hỏi thử AI'}
              </button>
            </form>

            {testReply && (
              <div className="p-4 rounded-xl bg-slate-950 border border-blue-500/30 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-blue-400">
                    Phản hồi từ AI ({testReply.source || 'DATABASE_RAG'} • Intent: {testReply.intent || 'GENERAL'}):
                  </span>
                  <button
                    type="button"
                    onClick={() => setTestReply(null)}
                    className="text-slate-500 hover:text-white"
                  >
                    ✕ Đóng
                  </button>
                </div>
                <div className="text-xs sm:text-sm text-slate-200 whitespace-pre-line leading-relaxed">
                  {testReply.reply}
                </div>
              </div>
            )}
          </div>

          </>}

          {/* ==================== TAB 1: LỊCH SỬ HỘI THOẠI KHÁCH HÀNG ==================== */}
          {activeTab === 'LOGS' && (
            <div className="space-y-4">
              {/* Khối Thống kê AI Feedback (👍 / 👎) cạnh AI Chat Logs */}
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 shadow-xl space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div>
                    <h3 className="text-sm font-bold text-white flex items-center gap-2">
                      <span>📊</span>
                      <span>Thống kê đánh giá AI Feedback</span>
                    </h3>
                    <p className="text-[11px] text-slate-400">
                      Tỷ lệ hài lòng của khách hàng trên các câu trả lời của Trợ lý AI (lọc theo Intent).
                    </p>
                  </div>

                  <select
                    value={selectedIntentFilter}
                    onChange={(e) => setSelectedIntentFilter(e.target.value)}
                    className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-1.5 text-xs text-white focus:outline-none focus:border-blue-500"
                  >
                    <option value="ALL">Tất cả Intent</option>
                    {availableIntents.map((intentKey) => (
                      <option key={intentKey} value={intentKey}>
                        {INTENT_LABELS[intentKey]?.label || intentKey}
                      </option>
                    ))}
                  </select>
                </div>

                {activeFeedbackSummary.total === 0 ? (
                  <div className="text-xs text-slate-500 bg-slate-950/70 border border-slate-800 rounded-xl px-4 py-3">
                    Chưa có lượt đánh giá 👍/👎 nào{selectedIntentFilter !== 'ALL' ? ` cho Intent ${selectedIntentFilter}` : ''}.
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
                      <div className="text-[11px] text-slate-400">Tổng đánh giá</div>
                      <div className="text-lg font-black text-white mt-0.5">{activeFeedbackSummary.total}</div>
                    </div>
                    <div className="bg-slate-950 border border-emerald-500/20 rounded-xl p-3">
                      <div className="text-[11px] text-emerald-400">👍 Hài lòng</div>
                      <div className="text-lg font-black text-emerald-300 mt-0.5">{activeFeedbackSummary.upCount}</div>
                    </div>
                    <div className="bg-slate-950 border border-rose-500/20 rounded-xl p-3">
                      <div className="text-[11px] text-rose-400">👎 Chưa tốt</div>
                      <div className="text-lg font-black text-rose-300 mt-0.5">{activeFeedbackSummary.downCount}</div>
                    </div>
                    <div className="bg-slate-950 border border-blue-500/20 rounded-xl p-3">
                      <div className="text-[11px] text-blue-400">Tỷ lệ hài lòng</div>
                      <div className="text-lg font-black text-blue-300 mt-0.5">{activeFeedbackSummary.satisfactionRate}%</div>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex justify-end">
                <input
                  type="text"
                  value={searchLog}
                  onChange={(e) => setSearchLog(e.target.value)}
                  placeholder="🔍 Tìm trong lịch sử câu hỏi của khách..."
                  className="w-full sm:w-80 bg-slate-900 border border-slate-800 rounded-xl px-3.5 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-slate-600"
                />
              </div>

              <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-xl">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm text-slate-300">
                    <thead className="bg-slate-800/90 text-slate-400 uppercase text-[11px]">
                      <tr>
                        <th className="px-4 py-3.5">Khách hàng</th>
                        <th className="px-4 py-3.5">Câu hỏi của khách</th>
                        <th className="px-4 py-3.5">Chủ đề (Intent)</th>
                        <th className="px-4 py-3.5">Câu trả lời của AI</th>
                        <th className="px-4 py-3.5">Thời gian</th>
                        <th className="px-4 py-3.5 text-right">Thao tác</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800">
                      {loading ? (
                        <tr>
                          <td colSpan="6" className="px-4 py-10 text-center text-slate-400">
                            Đang tải lịch sử hội thoại AI...
                          </td>
                        </tr>
                      ) : filteredLogs.length === 0 ? (
                        <tr>
                          <td colSpan="6" className="px-4 py-10 text-center text-slate-500">
                            Chưa có cuộc hội thoại nào được ghi nhận. Bạn có thể bấm "Hỏi thử AI" ở khung trên để kiểm tra!
                          </td>
                        </tr>
                      ) : (
                        filteredLogs.map((log) => {
                          const badge = INTENT_LABELS[log.intent] || {
                            label: log.intent || '💬 Tư vấn chung',
                            cls: 'bg-slate-800 text-slate-300 border-slate-700',
                          };
                          return (
                            <tr key={log.id} className="hover:bg-slate-800/40 transition-colors align-top">
                              <td className="px-4 py-3.5 whitespace-nowrap">
                                <div className="font-bold text-white text-xs">{log.userName || 'Khách vãng lai'}</div>
                                {log.userEmail && (
                                  <div className="text-[11px] text-slate-500">{log.userEmail}</div>
                                )}
                              </td>
                              <td className="px-4 py-3.5 max-w-xs">
                                <div className="text-xs font-semibold text-blue-300 leading-relaxed">
                                  {log.userMessage || 'Chỉ lưu thông tin lượt hỏi'}
                                </div>
                              </td>
                              <td className="px-4 py-3.5 whitespace-nowrap">
                                <span className={`text-[11px] font-bold px-2.5 py-1 rounded-lg border inline-block ${badge.cls}`}>
                                  {badge.label}
                                </span>
                                {log.feedbackRating && (
                                  <span
                                    className={`ml-1.5 text-[10px] font-bold px-2 py-0.5 rounded-md border inline-block ${
                                      log.feedbackRating === 'UP'
                                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                                        : 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                                    }`}
                                  >
                                    {log.feedbackRating === 'UP' ? '👍' : '👎'}
                                  </span>
                                )}
                                {log.recommendedMovie && (
                                  <div className="text-[10px] text-amber-400 font-semibold mt-1">
                                    ★ {log.recommendedMovie}
                                  </div>
                                )}
                              </td>
                              <td className="px-4 py-3.5 max-w-md">
                                <div className="text-xs text-slate-300 line-clamp-3 whitespace-pre-line leading-relaxed">
                                  {log.botReply || 'Không lưu nội dung trả lời'}
                                </div>
                              </td>
                              <td className="px-4 py-3.5 text-xs text-slate-400 whitespace-nowrap">
                                {log.createdAt ? new Date(log.createdAt).toLocaleString('vi-VN') : '---'}
                              </td>
                              <td className="px-4 py-3.5 text-right whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => handleDeleteLog(log.id)}
                                  className="text-xs bg-red-600/20 hover:bg-red-600 text-red-400 hover:text-white px-2.5 py-1.5 rounded-lg transition-colors cursor-pointer"
                                >
                                  🗑️ Xóa
                                </button>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* ==================== TAB 2: KHO TRI THỨC & KỊCH BẢN HỎI ĐÁP (FAQS) ==================== */}
          {activeTab === 'CONFIG' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Cột trái: Form thêm kịch bản trả lời mới */}
              <div className="lg:col-span-5 bg-slate-900 border border-slate-800 rounded-2xl p-5 h-fit space-y-4">
                <h3 className="text-base font-black text-white flex items-center gap-2">
                  <span>➕</span>
                  <span>Dạy thêm kịch bản trả lời mới cho AI</span>
                </h3>
                <p className="text-xs text-slate-400">
                  Khi câu hỏi của khách chứa bất kỳ từ khóa nào bên dưới, AI sẽ lập tức trả lời chính xác theo nội dung bạn cài đặt.
                </p>

                <form onSubmit={handleAddFaq} className="space-y-3.5">
                  <div>
                    <label className="block text-xs font-bold uppercase text-slate-400 mb-1">
                      Tên chủ đề / Câu hỏi
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="VD: Chính sách mang thú cưng hoặc đồ ăn ngoài"
                      value={faqForm.title}
                      onChange={(e) => setFaqForm({ ...faqForm, title: e.target.value })}
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-blue-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold uppercase text-slate-400 mb-1">
                      Từ khóa nhận diện (ngăn cách bằng dấu phẩy)
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="VD: đồ ăn ngoài, trà sữa, thú cưng, chó mèo"
                      value={faqForm.keywords}
                      onChange={(e) => setFaqForm({ ...faqForm, keywords: e.target.value })}
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-blue-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold uppercase text-slate-400 mb-1">
                      Phân nhóm
                    </label>
                    <select
                      value={faqForm.category}
                      onChange={(e) => setFaqForm({ ...faqForm, category: e.target.value })}
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-blue-500"
                    >
                      <option value="POLICY">📌 Quy định & Tiện ích rạp</option>
                      <option value="PRICING">🎟️ Chính sách giá vé</option>
                      <option value="PROMOTION">🎁 Khuyến mãi & Thành viên</option>
                      <option value="SHOWTIME">🕒 Suất chiếu & Phòng chiếu</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-bold uppercase text-slate-400 mb-1">
                      Nội dung AI sẽ trả lời khách (hỗ trợ in đậm **chữ**)
                    </label>
                    <textarea
                      rows="4"
                      required
                      placeholder="Nhập câu trả lời chi tiết mà bạn muốn Chatbot phản hồi..."
                      value={faqForm.answer}
                      onChange={(e) => setFaqForm({ ...faqForm, answer: e.target.value })}
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-blue-500"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={saving}
                    className="w-full bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white font-bold py-2.5 rounded-xl text-sm shadow-lg shadow-red-600/20 cursor-pointer transition-all"
                  >
                    {saving ? 'Đang lưu vào Database...' : '💾 Lưu vào Kho Tri Thức AI'}
                  </button>
                </form>
              </div>

              {/* Cột phải: Danh sách các kịch bản FAQ đang có trong DB */}
              <div className="lg:col-span-7 space-y-3">
                {(config.faqs || []).map((faq) => {
                  const faqId = faq._id || faq.id;
                  return (
                    <div
                      key={faqId}
                      className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-2.5 shadow-lg"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <h4 className="font-bold text-white text-sm">{faq.title}</h4>
                          <div className="flex flex-wrap items-center gap-1.5 mt-1">
                            <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-blue-500/15 text-blue-400 border border-blue-500/30">
                              Từ khóa: {faq.keywords}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleToggleFaqActive(faq)}
                            className={`text-xs font-bold px-2.5 py-1 rounded-lg border cursor-pointer ${
                              faq.isActive
                                ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                                : 'bg-slate-800 text-slate-400 border-slate-700'
                            }`}
                          >
                            {faq.isActive ? '✓ Đang kích hoạt' : 'Đã tắt'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteFaq(faqId)}
                            className="text-xs bg-red-600/20 hover:bg-red-600 text-red-400 hover:text-white px-2.5 py-1 rounded-lg cursor-pointer transition-colors"
                          >
                            🗑️ Xóa
                          </button>
                        </div>
                      </div>

                      <div className="text-xs text-slate-300 bg-slate-950/80 border border-slate-800 rounded-xl p-3 whitespace-pre-line leading-relaxed">
                        {faq.answer}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* ==================== TAB 3: CẤU HÌNH LỜI CHÀO & NÚT GỢI Ý NHANH ==================== */}
          {activeTab === 'CONFIG' && (
            <form onSubmit={handleSaveConfig} className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-5 shadow-xl">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold uppercase text-slate-400 mb-1">
                    Tên hiển thị của Chatbot
                  </label>
                  <input
                    type="text"
                    value={config.botName || ''}
                    onChange={(e) => setConfig({ ...config, botName: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase text-slate-400 mb-1">
                    Nhãn phiên bản (Badge)
                  </label>
                  <input
                    type="text"
                    value={config.botVersion || ''}
                    onChange={(e) => setConfig({ ...config, botVersion: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold uppercase text-slate-400 mb-1">
                  Lời chào mở đầu (Dùng biến {'{name}'} để tự động thay bằng tên tài khoản khách đang đăng nhập)
                </label>
                <textarea
                  rows="3"
                  value={config.welcomeMessage || ''}
                  onChange={(e) => setConfig({ ...config, welcomeMessage: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase text-slate-400 mb-1">
                  Chỉ thị điều hướng AI (System Prompt Note)
                </label>
                <textarea
                  rows="2"
                  value={config.systemPromptNote || ''}
                  onChange={(e) => setConfig({ ...config, systemPromptNote: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-blue-500"
                />
              </div>

              {/* Quản lý các nút gợi ý nhanh (Quick Suggestion Chips) */}
              <div className="space-y-3 pt-2 border-t border-slate-800">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold uppercase text-amber-400">
                    💊 Các nút gợi ý nhanh dưới khung Chat (Quick Suggestion Chips)
                  </label>
                  <button
                    type="button"
                    onClick={handleAddChip}
                    className="text-xs bg-blue-600/20 hover:bg-blue-600 text-blue-400 hover:text-white px-3 py-1.5 rounded-lg font-bold transition-colors cursor-pointer"
                  >
                    + Thêm nút gợi ý
                  </button>
                </div>

                <div className="space-y-2.5">
                  {(config.quickChips || []).map((chip, index) => (
                    <div key={index} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center bg-slate-950 p-3 rounded-xl border border-slate-800">
                      <div className="sm:col-span-4">
                        <input
                          type="text"
                          value={chip.label}
                          onChange={(e) => handleChipChange(index, 'label', e.target.value)}
                          placeholder="Nhãn nút (VD: 👓 Suất chiếu 3D)"
                          className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white"
                        />
                      </div>
                      <div className="sm:col-span-7">
                        <input
                          type="text"
                          value={chip.query}
                          onChange={(e) => handleChipChange(index, 'query', e.target.value)}
                          placeholder="Câu hỏi gửi đi khi khách bấm vào nút..."
                          className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white"
                        />
                      </div>
                      <div className="sm:col-span-1 text-right">
                        <button
                          type="button"
                          onClick={() => handleRemoveChip(index)}
                          className="text-xs text-red-400 hover:text-red-300 px-2 py-1 cursor-pointer"
                        >
                          ✕
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex justify-end pt-2">
                <button
                  type="submit"
                  disabled={saving}
                  className="bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white font-bold px-6 py-2.5 rounded-xl text-sm shadow-lg shadow-red-600/25 cursor-pointer transition-all"
                >
                  {saving ? 'Đang lưu cấu hình...' : '💾 Lưu Cấu Hình Chatbot AI'}
                </button>
              </div>
            </form>
          )}
        </main>
      </div>
    </div>
  );
};

export default ChatbotManagePage;

