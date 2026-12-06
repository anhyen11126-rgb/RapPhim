import React, { useState, useEffect, useCallback, useRef } from 'react';
import api from '../../services/api';

const QUICK_PROMPTS = [
  { label: 'Tổng quan 7 ngày', query: 'Tổng quan vận hành 7 ngày qua' },
  { label: 'Lấp đầy theo phòng', query: 'Tỷ lệ lấp đầy theo phòng và dòng phòng' },
  { label: 'Hiệu quả Combo', query: 'Hiệu quả bán combo bắp nước' },
  { label: 'Khung giờ vắng khách', query: 'Khung giờ vắng khách và đề xuất điều chỉnh lịch' },
  { label: 'Doanh thu VERIFIED / SIMULATED', query: 'Đối chiếu doanh thu 7 ngày qua' },
];

const TONE_CLASSES = {
  emerald: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300',
  amber: 'border-amber-500/35 bg-amber-500/10 text-amber-300',
  cyan: 'border-cyan-500/35 bg-cyan-500/10 text-cyan-300',
  purple: 'border-purple-500/35 bg-purple-500/10 text-purple-300',
};

/**
 * Parse chuỗi có **in đậm** và *nghiêng* thành React nodes an toàn (KHÔNG dùng dangerouslySetInnerHTML).
 */
const renderSafeCopilotText = (text = '') => {
  const lines = String(text || '').split('\n');
  return lines.map((line, lineIdx) => {
    const parts = line.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g);
    return (
      <div key={lineIdx} className={lineIdx > 0 ? 'mt-1.5' : ''}>
        {parts.map((part, pIdx) => {
          if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
            return (
              <strong key={pIdx} className="font-bold text-white">
                {part.slice(2, -2)}
              </strong>
            );
          }
          if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
            return (
              <em key={pIdx} className="italic text-slate-300">
                {part.slice(1, -1)}
              </em>
            );
          }
          return <React.Fragment key={pIdx}>{part}</React.Fragment>;
        })}
      </div>
    );
  });
};

const FRIENDLY_SOURCE_LABELS = Object.freeze({
  RULE_BASED: 'Số liệu hệ thống',
  GEMINI_VERIFIED: 'Số liệu hệ thống • AI diễn giải',
  GEMINI_GUARD_FALLBACK: 'Số liệu hệ thống',
  CLARIFICATION: 'Làm rõ yêu cầu',
  OUT_OF_SCOPE_READONLY: 'Chế độ chỉ đọc',
});

const getFriendlySourceLabel = (replySource) =>
  FRIENDLY_SOURCE_LABELS[replySource] || 'Số liệu hệ thống';

const INSIGHT_SEVERITY_STYLE = Object.freeze({
  high: 'border-rose-500/40 bg-rose-500/10 text-rose-200',
  medium: 'border-amber-500/40 bg-amber-500/10 text-amber-200',
  info: 'border-cyan-500/35 bg-cyan-500/10 text-cyan-200',
});

const createGreetingMessage = () => ({
  id: `welcome-${Date.now()}`,
  role: 'bot',
  isWelcome: true,
  text: 'Xin chào Quản lý! Mình là **Trợ lý AVEN**. Quản lý cần mình phân tích **doanh thu (VERIFIED / SIMULATED)**, **tỷ lệ lấp đầy phòng chiếu**, **khung giờ cháy vé / vắng khách** hay **hiệu quả combo** cứ nhắn mình nhé!',
  time: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
});

const formatCompactVnd = (amount = 0) => `${Math.round(Number(amount) || 0).toLocaleString('vi-VN')}đ`;

const AdminAiCopilotPanel = () => {
  const [query, setQuery] = useState('');
  const [days, setDays] = useState(7);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [report, setReport] = useState(null);
  const [messages, setMessages] = useState(() => [createGreetingMessage()]);
  const [activeIntent, setActiveIntent] = useState('OVERVIEW_BRIEFING');
  const sessionContextRef = useRef(null);
  const messagesRef = useRef(messages);
  const chatEndRef = useRef(null);
  const isFirstLoadRef = useRef(true);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  const runCopilot = useCallback(async (promptText, windowDays, { appendUserMsg = true, appendBotMsg = true, systemNotice = '' } = {}) => {
    const cleanPrompt = String(promptText || '').trim() || `Tổng quan vận hành ${windowDays} ngày qua`;
    const nowTime = new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });

    // Chuẩn bị tối đa 6 lượt hội thoại gần nhất (không tính lời chào hay thông báo hệ thống)
    const historyPayload = (messagesRef.current || [])
      .filter((m) => (m.role === 'user' || m.role === 'bot') && !m.isWelcome)
      .slice(-6)
      .map((m) => ({
        role: m.role,
        text: String(m.text || '').slice(0, 300),
      }));

    if (systemNotice || appendUserMsg) {
      setMessages((prev) => {
        // Thông báo đổi cửa sổ chỉ giữ đúng 1 dòng gần nhất (thay thế dòng cũ)
        const next = systemNotice ? prev.filter((m) => !m.isWindowNotice) : [...prev];
        if (systemNotice) {
          next.push({
            id: `sys-window-${Date.now()}`,
            role: 'system',
            isWindowNotice: true,
            text: systemNotice,
            time: nowTime,
          });
        }
        if (appendUserMsg) {
          next.push({
            id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            role: 'user',
            text: cleanPrompt,
            time: nowTime,
          });
        }
        return next;
      });
    }

    setLoading(true);
    setError('');
    try {
      const res = await api.post(
        '/ai/admin/copilot',
        {
          message: cleanPrompt,
          days: windowDays,
          history: historyPayload,
          sessionContext: sessionContextRef.current,
        },
        { timeout: 20000 }
      );
      if (res.data?.success) {
        setReport(res.data);
        setActiveIntent(res.data.intent || 'OVERVIEW_BRIEFING');
        if (res.data.sessionContext && typeof res.data.sessionContext === 'object') {
          sessionContextRef.current = res.data.sessionContext;
        }
        if (appendBotMsg) {
          setMessages((prev) => [
            ...prev,
            {
              id: `b-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              role: 'bot',
              text: res.data.reply || '',
              sourceLabel: getFriendlySourceLabel(res.data.replySource),
              windowLabel: res.data.window?.label || `${windowDays} ngày`,
              followUpSuggestions: Array.isArray(res.data.followUpSuggestions)
                ? res.data.followUpSuggestions.slice(0, 3)
                : [],
              time: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
            },
          ]);
        }
      } else {
        setError(res.data?.message || 'Không thể tải dữ liệu AI Copilot.');
      }
    } catch (err) {
      setError(
        err.code === 'ECONNABORTED'
          ? 'Yêu cầu tổng hợp số liệu quá thời gian chờ. Quản lý vui lòng thử lại ạ.'
          : err.response?.data?.message ||
              'Không thể kết nối AI Copilot. Vui lòng kiểm tra quyền Admin hoặc thử lại.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isFirstLoadRef.current) {
      isFirstLoadRef.current = false;
      runCopilot('Tổng quan vận hành 7 ngày qua', 7, { appendUserMsg: false, appendBotMsg: false });
    }
  }, [runCopilot]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  const handleChangeDays = (nextDays) => {
    if (nextDays === days || loading) return;
    setDays(nextDays);
    runCopilot(`Tổng quan vận hành ${nextDays} ngày qua`, nextDays, {
      appendUserMsg: false,
      appendBotMsg: false,
      systemNotice: `Đã chuyển cửa sổ thống kê sang ${nextDays} ngày gần nhất.`,
    });
  };

  const handleResetChat = () => {
    if (loading) return;
    setQuery('');
    setError('');
    sessionContextRef.current = null;
    setActiveIntent('OVERVIEW_BRIEFING');
    setMessages([createGreetingMessage()]);
    runCopilot(`Tổng quan vận hành ${days} ngày qua`, days, {
      appendUserMsg: false,
      appendBotMsg: false,
    });
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const trimmed = query.trim();
    if (!trimmed || loading) return;
    setQuery('');
    runCopilot(trimmed, days, { appendUserMsg: true });
  };

  const timeBuckets = Array.isArray(report?.occupancy?.byTimeBucket) ? report.occupancy.byTimeBucket : [];
  const maxBucketRate = Math.max(25, ...timeBuckets.map((b) => Number(b.occupancyRate) || 0));
  const peakBucketObj =
    timeBuckets
      .filter((b) => b.showtimes > 0 && Number(b.occupancyRate) > 0)
      .sort((a, b) => b.occupancyRate - a.occupancyRate)[0] || null;

  const rev = report?.revenue || {};
  const totalGrossRev = (Number(rev.verifiedRevenue) || 0) + (Number(rev.simulatedRevenue) || 0);
  const verifiedPct = totalGrossRev > 0 ? Math.round(((Number(rev.verifiedRevenue) || 0) / totalGrossRev) * 100) : 0;
  const simulatedPct = totalGrossRev > 0 ? 100 - verifiedPct : 0;
  const totalComboRev = Number(rev.totalComboRevenue) || 0;
  const totalTicketRev = Math.max(0, totalGrossRev - totalComboRev);
  const ticketPct = totalGrossRev > 0 ? Math.round((totalTicketRev / totalGrossRev) * 100) : 0;
  const comboPct = totalGrossRev > 0 ? 100 - ticketPct : 0;
  const topCombos = Array.isArray(rev.topCombos) ? rev.topCombos : [];
  const maxComboRev = Math.max(1, ...topCombos.map((c) => Number(c.totalRevenue) || 0));

  const highlightClass = (intents) =>
    intents.includes(activeIntent)
      ? 'ring-1 ring-cyan-400/60 border-cyan-400/50 transition-all'
      : 'border-slate-800 transition-all';

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 flex-1 min-h-0 lg:h-full lg:overflow-hidden">
      {/* KHUNG TRÁI: TRỢ LÝ THỐNG KÊ HỘI THOẠI (5 CỘT — CỐ ĐỊNH NHƯ MESSENGER, CHỈ CUỘN TIN NHẮN BÊN TRONG) */}
      <div className="lg:col-span-5 bg-slate-900 border border-slate-800 rounded-2xl shadow-xl flex flex-col h-[620px] lg:h-full min-h-0 overflow-hidden">
        {/* Header gọn của khung chat */}
        <div className="px-4 py-3.5 border-b border-slate-800 flex items-center justify-between gap-2 bg-slate-950/70">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/aven-avatar.jpg"
              alt="AVEN AI Copilot"
              draggable={false}
              className="w-8 h-8 rounded-xl object-cover border border-cyan-400/50 shadow-sm shrink-0"
            />
            <div className="min-w-0">
              <div className="text-sm font-extrabold text-white truncate">Trợ lý AVEN</div>
              <div className="text-[11px] text-cyan-300 font-semibold">Admin Copilot • Chỉ đọc & đề xuất</div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {[7, 14, 30].map((d) => (
              <button
                key={d}
                type="button"
                disabled={loading}
                onClick={() => handleChangeDays(d)}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold cursor-pointer transition-colors disabled:opacity-50 ${
                  days === d
                    ? 'bg-red-600 text-white shadow-sm'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                {d}N
              </button>
            ))}
            <button
              type="button"
              disabled={loading}
              onClick={handleResetChat}
              title="Làm mới cuộc trò chuyện"
              aria-label="Làm mới cuộc trò chuyện"
              className="ml-1 p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700/80 transition-colors cursor-pointer disabled:opacity-50"
            >
              <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 2v6h-6" />
                <path d="M21 13a9 9 0 1 1-3-7.7L21 8" />
              </svg>
            </button>
          </div>
        </div>

        {/* Luồng tin nhắn */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {(() => {
            const lastBotIdx = messages.reduce((acc, m, idx) => (m.role === 'bot' ? idx : acc), -1);
            return messages.map((msg, idx) => {
              if (msg.role === 'system') {
                return (
                  <div key={msg.id} className="text-center">
                    <span className="inline-block px-3 py-1 rounded-full bg-slate-800/80 border border-slate-700 text-xs text-slate-300 font-semibold">
                      {msg.text}
                    </span>
                  </div>
                );
              }

              const isUser = msg.role === 'user';
              const isLatestBot = !isUser && idx === lastBotIdx;
              const followUps = isLatestBot && Array.isArray(msg.followUpSuggestions) ? msg.followUpSuggestions : [];

              return (
                <div key={msg.id} className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}>
                  <div
                    className={`max-w-[94%] rounded-2xl px-4 py-3 text-sm leading-relaxed break-words ${
                      isUser
                        ? 'bg-red-600 text-white rounded-tr-xs font-semibold shadow-md'
                        : 'bg-slate-950 border border-slate-800 text-slate-100 rounded-tl-xs shadow-sm'
                    }`}
                  >
                    {isUser ? msg.text : renderSafeCopilotText(msg.text)}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 mt-1.5 px-1 text-[11px] text-slate-400">
                    <span>{msg.time}</span>
                    {!isUser && msg.sourceLabel && (
                      <span className="px-2 py-0.5 rounded bg-cyan-500/10 border border-cyan-500/30 text-cyan-300 font-semibold">
                        {msg.sourceLabel}
                      </span>
                    )}
                    {!isUser && msg.windowLabel && (
                      <span className="text-slate-500 break-all">• {msg.windowLabel}</span>
                    )}
                  </div>

                  {followUps.length > 0 && !loading && (
                    <div className="flex flex-wrap gap-1.5 mt-2 max-w-[96%]">
                      {followUps.map((chip) => (
                        <button
                          key={chip.label}
                          type="button"
                          disabled={loading}
                          onClick={() => runCopilot(chip.query, days, { appendUserMsg: true })}
                          className="px-2.5 py-1 rounded-full bg-slate-800/90 hover:bg-slate-700 border border-slate-700 hover:border-cyan-400/50 text-xs text-slate-200 font-semibold cursor-pointer transition-colors disabled:opacity-50"
                        >
                          {chip.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            });
          })()}

          {loading && (
            <div className="flex items-start">
              <div className="px-4 py-2.5 rounded-2xl bg-slate-950 border border-slate-800 text-sm text-slate-300 flex items-center gap-2">
                <span className="inline-flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-bounce" />
                  <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-bounce [animation-delay:0.15s]" />
                  <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-bounce [animation-delay:0.3s]" />
                </span>
                <span>Trợ lý AVEN đang gõ...</span>
              </div>
            </div>
          )}
          <div ref={chatEndRef} />
        </div>

        {error && (
          <div className="mx-4 mb-2 p-3 rounded-xl bg-rose-500/10 border border-rose-500/40 text-xs text-rose-300">
            {error}
          </div>
        )}

        {/* Ô nhập */}
        <div className="p-3.5 border-t border-slate-800 bg-slate-950/70">
          <form onSubmit={handleSubmit} className="flex gap-2">
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Nhắn cho Trợ lý AVEN (VD: Đề xuất khung giờ cháy vé?)"
              className="flex-1 min-w-0 bg-slate-900 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-400 focus:outline-none focus:border-cyan-400"
            />
            <button
              type="submit"
              disabled={loading || !query.trim()}
              className="px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white text-sm font-bold cursor-pointer transition-colors shrink-0"
            >
              Gửi
            </button>
          </form>
        </div>
      </div>

      {/* KHUNG PHẢI: KPI + BIỂU ĐỒ LỚN + ACTION PREVIEW (7 CỘT — CUỘN ĐỘC LẬP NHƯ MESSENGER) */}
      <div className="lg:col-span-7 space-y-4 min-w-0 lg:h-full lg:min-h-0 lg:overflow-y-auto lg:pr-1.5 pb-1">
        {!report && loading ? (
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-12 text-center text-sm text-slate-300">
            Đang tải bảng điều khiển số liệu...
          </div>
        ) : report ? (
          <>
            {/* Cảnh báo giới hạn dữ liệu (truncated / mẫu nhỏ) & Điểm đáng chú ý gọn */}
            {(report.comparison?.truncated || report.isSmallSample) && (
              <div className="flex flex-wrap items-center gap-2 px-3.5 py-2.5 rounded-xl bg-amber-500/10 border border-amber-400/35 text-xs text-amber-200">
                {report.comparison?.truncated && (
                  <span>⚠ Dữ liệu chạm giới hạn quét tối đa — tạm ẩn so sánh kỳ trước để tránh sai lệch.</span>
                )}
                {report.isSmallSample && (
                  <span>⚠ Mẫu dữ liệu nhỏ ({report.occupancy?.totalShowtimes || 0} suất) — nhận định chỉ mang tính tham khảo.</span>
                )}
              </div>
            )}

            {Array.isArray(report.insights) && report.insights.length > 0 && (
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-extrabold text-white">Điểm đáng chú ý</h3>
                  <span className="text-[11px] text-slate-400 font-semibold">Phát hiện tự động từ số liệu thật</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {report.insights.slice(0, 4).map((item) => (
                    <div
                      key={item.id}
                      className={`rounded-xl border p-3 space-y-1 min-w-0 ${
                        INSIGHT_SEVERITY_STYLE[item.severity] || INSIGHT_SEVERITY_STYLE.info
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-extrabold break-words">{item.title}</span>
                        {item.confidence === 'LOW_SAMPLE' && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-200 text-[10px] font-bold shrink-0">
                            Mẫu nhỏ
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-200 leading-relaxed break-words">{item.evidence}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 4 KPI Cards chữ lớn dễ nhìn */}
            <div
              className={`grid grid-cols-1 sm:grid-cols-2 gap-3.5 p-1 rounded-2xl ${
                activeIntent === 'REVENUE_7D' || activeIntent === 'COMBO_PERFORMANCE'
                  ? 'ring-1 ring-cyan-400/50'
                  : ''
              }`}
            >
              {(report.kpiCards || []).map((card) => (
                <div
                  key={card.id}
                  className={`rounded-2xl border p-4 space-y-1.5 ${
                    TONE_CLASSES[card.tone] || 'border-slate-800 bg-slate-900 text-white'
                  }`}
                >
                  <div className="text-xs font-bold uppercase tracking-wide opacity-90">
                    {card.label}
                  </div>
                  <div className="text-2xl font-black text-white">{card.formatted}</div>
                  <div className="text-xs text-slate-200">{card.subtext}</div>
                </div>
              ))}
            </div>

            {/* Biểu đồ cột 4 khung giờ (dữ liệu từ backend occupancy.byTimeBucket) */}
            <div
              className={`bg-slate-900 border rounded-2xl p-5 space-y-4 ${highlightClass([
                'LOW_TRAFFIC_SLOTS',
                'OCCUPANCY_REPORT',
              ])}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-extrabold text-white">
                    Biểu đồ tỷ lệ lấp đầy theo 4 khung giờ (Giờ VN)
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">{report.window?.label}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <span className="inline-flex items-center gap-1 text-slate-300">
                    <span className="w-2.5 h-2.5 rounded-sm bg-emerald-400" />
                    ≥ 35% ổn định
                  </span>
                  <span className="inline-flex items-center gap-1 text-slate-300">
                    <span className="w-2.5 h-2.5 rounded-sm bg-amber-400" />
                    &lt; 35% vắng khách
                  </span>
                  {report.isSmallSample && (
                    <span className="px-2 py-0.5 rounded-lg bg-amber-500/15 border border-amber-400/40 text-amber-300 font-bold">
                      ⚠ Mẫu nhỏ ({report.occupancy?.totalShowtimes || 0} suất)
                    </span>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-4 gap-3 sm:gap-5 items-end h-52 pt-4 px-2">
                {timeBuckets.map((b) => {
                  const rate = Number.isFinite(Number(b.occupancyRate)) ? Number(b.occupancyRate) : 0;
                  const barHeightPct = maxBucketRate > 0 ? Math.max(6, Math.round((rate / maxBucketRate) * 100)) : 6;
                  const isLow = b.showtimes > 0 && rate < 35;
                  const isPeak = Boolean(peakBucketObj && peakBucketObj.bucket === b.bucket);

                  return (
                    <div
                      key={b.bucket}
                      title={`${b.bucket}: ${rate}% (${b.bookedSeats || 0}/${b.sellableSeats || 0} ghế • ${b.showtimes} suất)`}
                      className="flex flex-col items-center h-full justify-end gap-1.5"
                    >
                      {isPeak ? (
                        <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 border border-cyan-400/40 text-[10px] font-bold text-cyan-300">
                          Cao điểm
                        </span>
                      ) : (
                        <span className="h-[18px]" />
                      )}
                      <span className={`text-sm font-black ${isPeak ? 'text-cyan-300' : isLow ? 'text-amber-300' : 'text-emerald-300'}`}>
                        {b.showtimes > 0 ? `${rate}%` : '0%'}
                      </span>
                      <div className={`w-full max-w-[64px] h-28 bg-slate-800/80 rounded-t-xl flex items-end overflow-hidden border ${isPeak ? 'border-cyan-400/60 shadow-[0_0_12px_rgba(34,211,238,0.18)]' : 'border-slate-700/70'}`}>
                        <div
                          className={`w-full rounded-t-lg transition-all duration-300 ${
                            isPeak
                              ? 'bg-gradient-to-t from-cyan-600 via-cyan-400 to-emerald-300'
                              : isLow
                                ? 'bg-gradient-to-t from-amber-600 to-amber-400'
                                : 'bg-gradient-to-t from-cyan-600 to-emerald-400'
                          }`}
                          style={{ height: `${barHeightPct}%` }}
                        />
                      </div>
                      <div className="text-center leading-snug">
                        <div className="text-xs font-bold text-slate-100">{b.bucket}</div>
                        <div className="text-[11px] text-slate-400">
                          {b.showtimes} suất • {b.bookedSeats || 0} ghế
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Biểu đồ Cơ cấu Doanh thu (Vé vs Combo & VERIFIED vs SIMULATED) + Top Combo bán chạy */}
            <div
              className={`grid grid-cols-1 md:grid-cols-2 gap-5 bg-slate-900 border rounded-2xl p-5 ${highlightClass([
                'REVENUE_7D',
                'COMBO_PERFORMANCE',
              ])}`}
            >
              <div className="space-y-4">
                <h3 className="text-sm font-extrabold text-white">Cơ cấu doanh thu ({days} ngày)</h3>
                {totalGrossRev <= 0 ? (
                  <p className="text-xs text-slate-400">Chưa phát sinh doanh thu trong giai đoạn này.</p>
                ) : (
                  <div className="space-y-3.5">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-slate-200">Vé vs. Combo bắp nước</span>
                        <span className="text-slate-400">{ticketPct}% / {comboPct}%</span>
                      </div>
                      <div className="w-full h-3 rounded-full bg-slate-800 overflow-hidden flex">
                        <div
                          className="h-full bg-gradient-to-r from-cyan-500 to-blue-500"
                          style={{ width: `${ticketPct}%` }}
                          title={`Doanh thu vé: ${formatCompactVnd(totalTicketRev)}`}
                        />
                        <div
                          className="h-full bg-gradient-to-r from-purple-500 to-fuchsia-400"
                          style={{ width: `${comboPct}%` }}
                          title={`Doanh thu combo: ${formatCompactVnd(totalComboRev)}`}
                        />
                      </div>
                      <div className="flex flex-wrap justify-between gap-2 text-[11px] text-slate-300">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-full bg-cyan-400" />
                          Vé: <strong>{formatCompactVnd(totalTicketRev)}</strong>
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-full bg-purple-400" />
                          Combo: <strong>{formatCompactVnd(totalComboRev)}</strong>
                        </span>
                      </div>
                    </div>

                    <div className="space-y-1.5 pt-2 border-t border-slate-800/80">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-slate-200">Thực (VERIFIED) vs. Mô phỏng (SIMULATED)</span>
                        <span className="text-slate-400">{verifiedPct}% / {simulatedPct}%</span>
                      </div>
                      <div className="w-full h-3 rounded-full bg-slate-800 overflow-hidden flex">
                        <div
                          className="h-full bg-gradient-to-r from-emerald-500 to-teal-400"
                          style={{ width: `${verifiedPct}%` }}
                          title={`VERIFIED: ${formatCompactVnd(rev.verifiedRevenue)}`}
                        />
                        <div
                          className="h-full bg-gradient-to-r from-amber-500 to-orange-400"
                          style={{ width: `${simulatedPct}%` }}
                          title={`SIMULATED: ${formatCompactVnd(rev.simulatedRevenue)}`}
                        />
                      </div>
                      <div className="flex flex-wrap justify-between gap-2 text-[11px] text-slate-300">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-full bg-emerald-400" />
                          Thực: <strong>{formatCompactVnd(rev.verifiedRevenue)}</strong>
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-full bg-amber-400" />
                          Mô phỏng: <strong>{formatCompactVnd(rev.simulatedRevenue)}</strong>
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-extrabold text-white">Top Combo bán chạy</h3>
                  <span className="text-[11px] font-bold text-purple-300">
                    {rev.comboAttachRate || 0}% đơn kèm combo
                  </span>
                </div>
                {topCombos.length === 0 ? (
                  <p className="text-xs text-slate-400">Chưa có giao dịch combo trong giai đoạn này.</p>
                ) : (
                  <div className="space-y-2.5">
                    {topCombos.slice(0, 5).map((combo, idx) => {
                      const pct = Math.max(8, Math.round(((Number(combo.totalRevenue) || 0) / maxComboRev) * 100));
                      return (
                        <div key={`${combo.name}-${idx}`} className="space-y-1">
                          <div className="flex items-center justify-between text-xs gap-2">
                            <span className="text-slate-100 font-semibold truncate">
                              {combo.name} <span className="text-slate-400">({combo.quantity} phần)</span>
                            </span>
                            <span className="text-purple-300 font-extrabold shrink-0">
                              {formatCompactVnd(combo.totalRevenue)}
                            </span>
                          </div>
                          <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-purple-500 to-pink-400"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Thanh % lấp đầy theo dòng phòng & theo từng phòng */}
            <div
              className={`grid grid-cols-1 md:grid-cols-2 gap-5 bg-slate-900 border rounded-2xl p-5 ${highlightClass([
                'OCCUPANCY_REPORT',
              ])}`}
            >
              <div className="space-y-3">
                <h3 className="text-sm font-extrabold text-white">Lấp đầy theo dòng phòng</h3>
                {(report.occupancy?.byRoomType || []).length === 0 ? (
                  <p className="text-xs text-slate-400">Chưa có dữ liệu suất chiếu.</p>
                ) : (
                  report.occupancy.byRoomType.map((item) => (
                    <div key={item.roomType} className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs gap-2">
                        <span className="font-bold text-slate-100 truncate">{item.roomType}</span>
                        <span className="text-cyan-300 font-extrabold shrink-0">{item.occupancyRate}%</span>
                      </div>
                      <div className="w-full h-2.5 rounded-full bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-cyan-500 to-emerald-400"
                          style={{ width: `${Math.min(100, Math.max(0, item.occupancyRate))}%` }}
                        />
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="space-y-3">
                <h3 className="text-sm font-extrabold text-white">
                  Lấp đầy theo phòng ({report.occupancy?.totalRoomsInDb || 0} phòng)
                </h3>
                {(report.occupancy?.byRoom || []).length === 0 ? (
                  <p className="text-xs text-slate-400">Chưa có dữ liệu theo phòng.</p>
                ) : (
                  <div className="space-y-2.5 max-h-52 overflow-y-auto pr-1">
                    {report.occupancy.byRoom.map((room) => (
                      <div key={room.roomId || room.roomName} className="space-y-1">
                        <div className="flex items-center justify-between text-xs gap-2">
                          <span className="text-slate-100 font-medium truncate">
                            {room.roomName} <span className="text-slate-400">({room.physicalSeats})</span>
                          </span>
                          <span className="text-purple-300 font-extrabold shrink-0">{room.occupancyRate}%</span>
                        </div>
                        <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-purple-500"
                            style={{ width: `${Math.min(100, Math.max(0, room.occupancyRate))}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Action Preview (CHỈ XEM TRƯỚC — KHÔNG có nút Áp dụng/Thực thi) */}
            <div
              className={`bg-slate-900 border rounded-2xl p-5 space-y-3 ${highlightClass([
                'LOW_TRAFFIC_SLOTS',
              ])}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-extrabold text-white">
                  Đề xuất điều chỉnh lịch chiếu (Action Preview)
                </h3>
                <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-500/15 border border-amber-400/40 text-amber-300">
                  Chỉ xem trước — không tự thay đổi dữ liệu
                </span>
              </div>

              {(report.actionPreviews || []).length === 0 ? (
                <p className="text-xs text-slate-400">
                  Chưa phát hiện khung giờ vắng khách cần đề xuất điều chỉnh trong cửa sổ hiện tại.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {report.actionPreviews.map((preview, idx) => (
                    <div
                      key={`${preview.timeBucket}-${idx}`}
                      className="rounded-xl bg-slate-950 border border-slate-800 p-3.5 space-y-1.5"
                    >
                      <div className="text-xs font-extrabold text-amber-300">{preview.title}</div>
                      <div className="text-xs text-slate-200 leading-relaxed">
                        {preview.recommendation}
                      </div>
                      <div className="text-[11px] text-slate-500 pt-1.5 border-t border-slate-800">
                        Bản xem trước (Read-only)
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
};

export default AdminAiCopilotPanel;
