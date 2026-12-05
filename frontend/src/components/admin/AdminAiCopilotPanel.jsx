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
 * Parse chuỗi có **in đậm** thành React nodes an toàn (KHÔNG dùng dangerouslySetInnerHTML).
 */
const renderSafeCopilotText = (text = '') => {
  const lines = String(text || '').split('\n');
  return lines.map((line, lineIdx) => {
    const parts = line.split(/(\*\*[^*]+\*\*)/g);
    return (
      <div key={lineIdx} className={lineIdx > 0 ? 'mt-1' : ''}>
        {parts.map((part, pIdx) => {
          if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
            return (
              <strong key={pIdx} className="font-extrabold text-white">
                {part.slice(2, -2)}
              </strong>
            );
          }
          return <React.Fragment key={pIdx}>{part}</React.Fragment>;
        })}
      </div>
    );
  });
};

const AdminAiCopilotPanel = () => {
  const [query, setQuery] = useState('');
  const [days, setDays] = useState(7);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [report, setReport] = useState(null);
  const [messages, setMessages] = useState([]);
  const [activeIntent, setActiveIntent] = useState('OVERVIEW_BRIEFING');
  const chatEndRef = useRef(null);
  const isFirstLoadRef = useRef(true);

  const runCopilot = useCallback(async (promptText, windowDays, { appendUserMsg = true, systemNotice = '' } = {}) => {
    const cleanPrompt = String(promptText || '').trim() || `Tổng quan vận hành ${windowDays} ngày qua`;
    const nowTime = new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });

    setMessages((prev) => {
      const next = [...prev];
      if (systemNotice) {
        next.push({
          id: `sys-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          role: 'system',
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

    setLoading(true);
    setError('');
    try {
      const res = await api.post('/ai/admin/copilot', {
        message: cleanPrompt,
        days: windowDays,
      });
      if (res.data?.success) {
        setReport(res.data);
        setActiveIntent(res.data.intent || 'OVERVIEW_BRIEFING');
        const hasGeminiNote = typeof res.data.reply === 'string' && res.data.reply.includes('💡');
        setMessages((prev) => [
          ...prev,
          {
            id: `b-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            role: 'bot',
            text: res.data.reply || '',
            sourceLabel: hasGeminiNote ? 'Backend Analytics + Gemini' : 'Backend Analytics',
            windowLabel: res.data.window?.label || `${windowDays} ngày`,
            time: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
          },
        ]);
      } else {
        setError(res.data?.message || 'Không thể tải dữ liệu AI Copilot.');
      }
    } catch (err) {
      setError(
        err.response?.data?.message ||
          'Không thể kết nối AI Copilot. Vui lòng kiểm tra quyền Admin hoặc thử lại.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isFirstLoadRef.current) {
      isFirstLoadRef.current = false;
      runCopilot('Tổng quan vận hành 7 ngày qua', 7, { appendUserMsg: false });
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
      systemNotice: `Đã chuyển cửa sổ thống kê sang ${nextDays} ngày gần nhất.`,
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

  const highlightClass = (intents) =>
    intents.includes(activeIntent)
      ? 'ring-1 ring-cyan-400/60 border-cyan-400/50 transition-all'
      : 'border-slate-800 transition-all';

  return (
    <div className="space-y-4">
      {/* Thanh tiêu đề & chọn cửa sổ 7/14/30 ngày */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 shadow-xl flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-extrabold text-white">AI Copilot Phân tích Vận hành</h2>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-cyan-500/15 border border-cyan-400/40 text-cyan-300">
              READ-ONLY • CHỈ ĐỌC & ĐỀ XUẤT
            </span>
          </div>
          <p className="text-xs text-slate-400 mt-0.5">
            Hội thoại trực tiếp bên trái — KPI, biểu đồ 4 khung giờ và Action Preview cập nhật bên phải.
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {[7, 14, 30].map((d) => (
            <button
              key={d}
              type="button"
              disabled={loading}
              onClick={() => handleChangeDays(d)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors disabled:opacity-50 ${
                days === d
                  ? 'bg-red-600 text-white shadow-md shadow-red-600/25'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              {d} ngày
            </button>
          ))}
        </div>
      </div>

      {/* Bố cục 2 khung: Trái 5 cột (Chat nhiều lượt) — Phải 7 cột (KPI + Đồ thị + Action Preview) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* KHUNG TRÁI: CHAT HỘI THOẠI (5 CỘT) */}
        <div className="lg:col-span-5 bg-slate-900 border border-slate-800 rounded-2xl shadow-xl flex flex-col h-[560px] lg:h-[680px] overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between gap-2 bg-slate-950/60">
            <span className="text-xs font-extrabold text-slate-200">Hội thoại Copilot (Phiên hiện tại)</span>
            {report?.window?.label && (
              <span className="text-[10px] text-slate-400 truncate">{report.window.label}</span>
            )}
          </div>

          {/* Danh sách tin nhắn */}
          <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
            {messages.map((msg) => {
              if (msg.role === 'system') {
                return (
                  <div key={msg.id} className="text-center">
                    <span className="inline-block px-3 py-1 rounded-full bg-slate-800/80 border border-slate-700 text-[10px] text-slate-300 font-semibold">
                      {msg.text}
                    </span>
                  </div>
                );
              }

              const isUser = msg.role === 'user';
              return (
                <div key={msg.id} className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}>
                  <div
                    className={`max-w-[92%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed break-words ${
                      isUser
                        ? 'bg-red-600 text-white rounded-tr-xs font-semibold'
                        : 'bg-slate-950 border border-slate-800 text-slate-200 rounded-tl-xs'
                    }`}
                  >
                    {isUser ? msg.text : renderSafeCopilotText(msg.text)}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 mt-1 px-1 text-[10px] text-slate-500">
                    <span>{msg.time}</span>
                    {!isUser && msg.sourceLabel && (
                      <span className="px-1.5 py-0.2 rounded bg-cyan-500/10 border border-cyan-500/30 text-cyan-300 font-semibold">
                        {msg.sourceLabel}
                      </span>
                    )}
                    {!isUser && msg.windowLabel && (
                      <span className="text-slate-500">• {msg.windowLabel}</span>
                    )}
                  </div>
                </div>
              );
            })}

            {loading && (
              <div className="flex items-start">
                <div className="px-3.5 py-2 rounded-2xl bg-slate-950 border border-slate-800 text-xs text-slate-400">
                  Đang tổng hợp số liệu vận hành...
                </div>
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          {error && (
            <div className="mx-3.5 mb-2 p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/40 text-[11px] text-rose-300">
              {error}
            </div>
          )}

          {/* Chip hỏi nhanh + Ô nhập câu hỏi */}
          <div className="p-3 border-t border-slate-800 bg-slate-950/60 space-y-2.5">
            <div className="flex flex-wrap gap-1.5">
              {QUICK_PROMPTS.map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  disabled={loading}
                  onClick={() => runCopilot(chip.query, days, { appendUserMsg: true })}
                  className="px-2.5 py-1 rounded-full bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] text-slate-200 font-semibold cursor-pointer transition-colors disabled:opacity-50"
                >
                  {chip.label}
                </button>
              ))}
            </div>

            <form onSubmit={handleSubmit} className="flex gap-2">
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Hỏi Copilot (VD: Khung giờ vắng, doanh thu...)"
                className="flex-1 min-w-0 bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
              />
              <button
                type="submit"
                disabled={loading || !query.trim()}
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white text-xs font-bold cursor-pointer transition-colors shrink-0"
              >
                Gửi
              </button>
            </form>
          </div>
        </div>

        {/* KHUNG PHẢI: KPI + ĐỒ THỊ + ACTION PREVIEW (7 CỘT) */}
        <div className="lg:col-span-7 space-y-4 min-w-0">
          {!report && loading ? (
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-10 text-center text-sm text-slate-400">
              Đang tải bảng điều khiển số liệu...
            </div>
          ) : report ? (
            <>
              {/* 4 KPI Cards */}
              <div
                className={`grid grid-cols-1 sm:grid-cols-2 gap-3 p-1 rounded-2xl ${
                  activeIntent === 'REVENUE_7D' || activeIntent === 'COMBO_PERFORMANCE'
                    ? 'ring-1 ring-cyan-400/50'
                    : ''
                }`}
              >
                {(report.kpiCards || []).map((card) => (
                  <div
                    key={card.id}
                    className={`rounded-2xl border p-3.5 space-y-1 ${
                      TONE_CLASSES[card.tone] || 'border-slate-800 bg-slate-900 text-white'
                    }`}
                  >
                    <div className="text-[10px] font-bold uppercase tracking-wide opacity-85">
                      {card.label}
                    </div>
                    <div className="text-lg font-black text-white">{card.formatted}</div>
                    <div className="text-[11px] text-slate-300">{card.subtext}</div>
                  </div>
                ))}
              </div>

              {/* Biểu đồ cột 4 khung giờ (dữ liệu từ backend occupancy.byTimeBucket) */}
              <div
                className={`bg-slate-900 border rounded-2xl p-4 space-y-3 ${highlightClass([
                  'LOW_TRAFFIC_SLOTS',
                  'OCCUPANCY_REPORT',
                ])}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs sm:text-sm font-extrabold text-white">
                    Biểu đồ tỷ lệ lấp đầy theo 4 khung giờ (Giờ VN)
                  </h3>
                  {report.isSmallSample && (
                    <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-400/40 text-amber-300 font-bold text-[10px]">
                      ⚠ Mẫu dữ liệu nhỏ ({report.occupancy?.totalShowtimes || 0} suất)
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-4 gap-2 sm:gap-3 items-end h-36 pt-4 px-1">
                  {timeBuckets.map((b) => {
                    const rate = Number.isFinite(Number(b.occupancyRate)) ? Number(b.occupancyRate) : 0;
                    const barHeightPct = maxBucketRate > 0 ? Math.max(4, Math.round((rate / maxBucketRate) * 100)) : 4;
                    const isLow = b.showtimes > 0 && rate < 35;

                    return (
                      <div key={b.bucket} className="flex flex-col items-center h-full justify-end gap-1.5">
                        <span className={`text-[11px] font-black ${isLow ? 'text-amber-300' : 'text-cyan-300'}`}>
                          {b.showtimes > 0 ? `${rate}%` : '0%'}
                        </span>
                        <div className="w-full max-w-[44px] h-24 bg-slate-800/80 rounded-t-lg flex items-end overflow-hidden border border-slate-700/60">
                          <div
                            className={`w-full rounded-t-md transition-all duration-300 ${
                              isLow
                                ? 'bg-gradient-to-t from-amber-600 to-amber-400'
                                : 'bg-gradient-to-t from-cyan-600 to-emerald-400'
                            }`}
                            style={{ height: `${barHeightPct}%` }}
                          />
                        </div>
                        <div className="text-center leading-tight">
                          <div className="text-[10px] font-bold text-slate-200">{b.bucket}</div>
                          <div className="text-[9px] text-slate-500">{b.showtimes} suất</div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Thanh % lấp đầy theo dòng phòng & theo từng phòng */}
              <div
                className={`grid grid-cols-1 md:grid-cols-2 gap-4 bg-slate-900 border rounded-2xl p-4 ${highlightClass([
                  'OCCUPANCY_REPORT',
                ])}`}
              >
                <div className="space-y-2.5">
                  <h3 className="text-xs font-extrabold text-white">Theo dòng phòng</h3>
                  {(report.occupancy?.byRoomType || []).length === 0 ? (
                    <p className="text-xs text-slate-400">Chưa có dữ liệu suất chiếu.</p>
                  ) : (
                    report.occupancy.byRoomType.map((item) => (
                      <div key={item.roomType} className="space-y-1">
                        <div className="flex items-center justify-between text-[11px] gap-2">
                          <span className="font-bold text-slate-200 truncate">{item.roomType}</span>
                          <span className="text-cyan-300 font-bold shrink-0">{item.occupancyRate}%</span>
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-cyan-500 to-emerald-400"
                            style={{ width: `${Math.min(100, Math.max(0, item.occupancyRate))}%` }}
                          />
                        </div>
                      </div>
                    ))
                  )}
                </div>

                <div className="space-y-2.5">
                  <h3 className="text-xs font-extrabold text-white">
                    Theo phòng ({report.occupancy?.totalRoomsInDb || 0} phòng)
                  </h3>
                  {(report.occupancy?.byRoom || []).length === 0 ? (
                    <p className="text-xs text-slate-400">Chưa có dữ liệu theo phòng.</p>
                  ) : (
                    <div className="space-y-2 max-h-44 overflow-y-auto pr-1">
                      {report.occupancy.byRoom.map((room) => (
                        <div key={room.roomId || room.roomName} className="space-y-1">
                          <div className="flex items-center justify-between text-[11px] gap-2">
                            <span className="text-slate-200 truncate">
                              {room.roomName} <span className="text-slate-500">({room.physicalSeats})</span>
                            </span>
                            <span className="text-purple-300 font-bold shrink-0">{room.occupancyRate}%</span>
                          </div>
                          <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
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
                className={`bg-slate-900 border rounded-2xl p-4 space-y-3 ${highlightClass([
                  'LOW_TRAFFIC_SLOTS',
                ])}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs sm:text-sm font-extrabold text-white">
                    Đề xuất điều chỉnh lịch chiếu (Action Preview)
                  </h3>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 border border-amber-400/40 text-amber-300">
                    Chỉ xem trước — không tự thay đổi dữ liệu
                  </span>
                </div>

                {(report.actionPreviews || []).length === 0 ? (
                  <p className="text-xs text-slate-400">
                    Chưa phát hiện khung giờ vắng khách cần đề xuất điều chỉnh trong cửa sổ hiện tại.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {report.actionPreviews.map((preview, idx) => (
                      <div
                        key={`${preview.timeBucket}-${idx}`}
                        className="rounded-xl bg-slate-950 border border-slate-800 p-3 space-y-1"
                      >
                        <div className="text-xs font-extrabold text-amber-300">{preview.title}</div>
                        <div className="text-[11px] text-slate-300 leading-relaxed">
                          {preview.recommendation}
                        </div>
                        <div className="text-[10px] text-slate-500 pt-1 border-t border-slate-800">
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
    </div>
  );
};

export default AdminAiCopilotPanel;
