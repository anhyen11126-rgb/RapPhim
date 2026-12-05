import React, { useState, useEffect, useCallback } from 'react';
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

const AdminAiCopilotPanel = () => {
  const [query, setQuery] = useState('');
  const [days, setDays] = useState(7);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [report, setReport] = useState(null);

  const runCopilot = useCallback(async (promptText, windowDays) => {
    setLoading(true);
    setError('');
    try {
      const res = await api.post('/ai/admin/copilot', {
        message: promptText || 'Tổng quan vận hành 7 ngày qua',
        days: windowDays,
      });
      if (res.data?.success) {
        setReport(res.data);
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
    runCopilot('Tổng quan vận hành 7 ngày qua', days);
  }, [days, runCopilot]);

  const handleSubmit = (e) => {
    e.preventDefault();
    runCopilot(query.trim() || 'Tổng quan vận hành', days);
  };

  return (
    <div className="space-y-5">
      {/* Header & Thanh truy vấn */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-extrabold text-white">AI Copilot Phân tích Vận hành</h2>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-cyan-500/15 border border-cyan-400/40 text-cyan-300">
                READ-ONLY • CHỈ ĐỌC & ĐỀ XUẤT
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-1">
              Tổng hợp trực tiếp từ Room, Showtime, ShowtimeSeat (BOOKED) và Booking (tách VERIFIED / SIMULATED).
              Không tự thay đổi lịch chiếu hay dữ liệu.
            </p>
          </div>

          <div className="flex items-center gap-1.5">
            {[7, 14, 30].map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDays(d)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                  days === d
                    ? 'bg-red-600 text-white'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                {d} ngày
              </button>
            ))}
          </div>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Hỏi Copilot (VD: Tỷ lệ lấp đầy IMAX, doanh thu 7 ngày, khung giờ vắng...)"
            className="flex-1 bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
          />
          <button
            type="submit"
            disabled={loading}
            className="px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white text-sm font-bold cursor-pointer transition-colors"
          >
            {loading ? 'Đang phân tích...' : 'Phân tích'}
          </button>
        </form>

        <div className="flex flex-wrap gap-2">
          {QUICK_PROMPTS.map((chip) => (
            <button
              key={chip.label}
              type="button"
              disabled={loading}
              onClick={() => {
                setQuery(chip.query);
                runCopilot(chip.query, days);
              }}
              className="px-3 py-1 rounded-full bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs text-slate-200 font-semibold cursor-pointer transition-colors"
            >
              {chip.label}
            </button>
          ))}
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/40 text-xs text-rose-300">
            {error}
          </div>
        )}
      </div>

      {/* Trạng thái loading */}
      {loading && !report && (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-8 text-center text-sm text-slate-400">
          Đang tổng hợp số liệu vận hành thực tế...
        </div>
      )}

      {/* Kết quả Copilot */}
      {report && (
        <div className="space-y-5">
          {/* Cửa sổ thời gian & Nhận xét tổng hợp */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
              <span>Cửa sổ thống kê: <strong className="text-slate-200">{report.window?.label}</strong></span>
              {report.isSmallSample && (
                <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-400/40 text-amber-300 font-bold text-[11px]">
                  ⚠ Mẫu dữ liệu nhỏ ({report.occupancy?.totalShowtimes || 0} suất)
                </span>
              )}
            </div>
            <div className="text-xs sm:text-sm text-slate-200 whitespace-pre-line leading-relaxed">
              {report.reply}
            </div>
          </div>

          {/* 4 KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            {(report.kpiCards || []).map((card) => (
              <div
                key={card.id}
                className={`rounded-2xl border p-4 space-y-1 ${TONE_CLASSES[card.tone] || 'border-slate-800 bg-slate-900 text-white'}`}
              >
                <div className="text-[11px] font-bold uppercase tracking-wide opacity-85">
                  {card.label}
                </div>
                <div className="text-xl font-black text-white">{card.formatted}</div>
                <div className="text-[11px] text-slate-300">{card.subtext}</div>
              </div>
            ))}
          </div>

          {/* Thanh % lấp đầy theo dòng phòng & theo phòng */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-extrabold text-white">Tỷ lệ lấp đầy theo dòng phòng</h3>
              {(report.occupancy?.byRoomType || []).length === 0 ? (
                <p className="text-xs text-slate-400">Chưa có dữ liệu suất chiếu trong khoảng thời gian này.</p>
              ) : (
                <div className="space-y-3">
                  {report.occupancy.byRoomType.map((item) => (
                    <div key={item.roomType} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-slate-200">{item.roomType}</span>
                        <span className="text-slate-400">
                          {item.bookedSeats}/{item.sellableSeats} ghế ({item.showtimesCount} suất) •{' '}
                          <strong className="text-cyan-300">{item.occupancyRate}%</strong>
                        </span>
                      </div>
                      <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-cyan-500 to-emerald-400"
                          style={{ width: `${Math.min(100, Math.max(0, item.occupancyRate))}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-extrabold text-white">
                Tỷ lệ lấp đầy theo phòng ({report.occupancy?.totalRoomsInDb || 0} phòng trong DB)
              </h3>
              {(report.occupancy?.byRoom || []).length === 0 ? (
                <p className="text-xs text-slate-400">Chưa có dữ liệu suất chiếu theo phòng.</p>
              ) : (
                <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
                  {report.occupancy.byRoom.map((room) => (
                    <div key={room.roomId || room.roomName} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-200 truncate">
                          {room.roomName} <span className="text-slate-500">({room.physicalSeats} ghế)</span>
                        </span>
                        <span className="text-cyan-300 font-bold shrink-0">{room.occupancyRate}%</span>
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
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold text-white">Đề xuất điều chỉnh lịch chiếu (Action Preview)</h3>
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 border border-amber-400/40 text-amber-300">
                Chỉ xem trước — không tự thay đổi dữ liệu
              </span>
            </div>

            {(report.actionPreviews || []).length === 0 ? (
              <p className="text-xs text-slate-400">
                Chưa phát hiện khung giờ vắng khách cần đề xuất điều chỉnh trong cửa sổ hiện tại.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {report.actionPreviews.map((preview, idx) => (
                  <div
                    key={`${preview.timeBucket}-${idx}`}
                    className="rounded-xl bg-slate-950 border border-slate-800 p-3.5 space-y-1.5"
                  >
                    <div className="text-xs font-extrabold text-amber-300">{preview.title}</div>
                    <div className="text-[11px] text-slate-300 leading-relaxed">
                      {preview.recommendation}
                    </div>
                    <div className="text-[10px] text-slate-500 pt-1 border-t border-slate-800">
                      Trạng thái: Bản xem trước (Read-only)
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminAiCopilotPanel;
