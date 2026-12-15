import React, { useState } from 'react';
import SeatScope from '../components/SeatScope';
import SoldOutCount from '../components/SoldOutCount';
import { formatNumber } from '../utils/statisticsFormatter';

const SORT_OPTIONS = [
  { value: 'ticketsSold:desc', label: 'Bán nhiều vé nhất' },
  { value: 'openedOccupancyRate:desc', label: 'Bán ghế trên suất đã mở bán cao nhất' },
  { value: 'completedOccupancyRate:desc', label: 'Lấp đầy suất hoàn tất cao nhất' },
  { value: 'showtimesCount:desc', label: 'Nhiều suất chiếu nhất' },
  { value: 'lowestPerformance:asc', label: 'Hiệu suất thấp nhất' },
];

const MoviesTab = ({
  moviesData,
  loading,
  error,
  onRetry,
  onSelectMovie,
  onPageChange,
  onSearch,
  onSortChange,
  currentSort = 'ticketsSold:desc',
}) => {
  const [searchInput, setSearchInput] = useState('');

  if (!loading && error) {
    return (
      <div
        role="alert"
        className="bg-rose-950/40 border border-rose-500/40 rounded-3xl p-8 text-center space-y-4 shadow-xl"
      >
        <div className="w-12 h-12 rounded-2xl bg-rose-500/20 border border-rose-500/40 flex items-center justify-center mx-auto text-2xl">
          ⚠️
        </div>
        <h3 className="text-base sm:text-lg font-bold text-white">Không tải được thống kê hiệu suất phim</h3>
        <p className="text-xs text-rose-200/80 max-w-md mx-auto">{error}</p>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="px-4 py-2 rounded-xl cinema-action text-white text-xs font-bold shadow-lg cursor-pointer"
          >
            Thử lại ngay
          </button>
        )}
      </div>
    );
  }

  const items = moviesData?.items || [];
  const total = moviesData?.total || 0;
  const page = moviesData?.page || 1;
  const totalPages = moviesData?.totalPages || 1;

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    if (onSearch) onSearch(searchInput);
  };

  const renderPerformanceBadge = (m) => {
    if (m.performanceStatus === 'HIGH') {
      return (
        <span className="inline-block whitespace-nowrap text-[10px] font-bold px-2 py-0.5 rounded-full border bg-emerald-950/70 text-emerald-400 border-emerald-500/40">
          {m.performanceLabel}
        </span>
      );
    }
    if (m.performanceStatus === 'MEDIUM') {
      return (
        <span className="inline-block whitespace-nowrap text-[10px] font-bold px-2 py-0.5 rounded-full border bg-cyan-950/70 text-cyan-300 border-cyan-500/40">
          {m.performanceLabel}
        </span>
      );
    }
    if (m.performanceStatus === 'LOW') {
      return (
        <span className="inline-block whitespace-nowrap text-[10px] font-bold px-2 py-0.5 rounded-full border bg-amber-950/70 text-amber-300 border-amber-500/40">
          {m.performanceLabel}
        </span>
      );
    }
    if (m.performanceStatus === 'ZERO_SALES') {
      return (
        <span className="inline-block whitespace-nowrap text-[10px] font-bold px-2 py-0.5 rounded-full border bg-rose-950/70 text-rose-300 border-rose-500/40">
          {m.performanceLabel}
        </span>
      );
    }
    return (
      <span className="inline-block whitespace-nowrap text-[10px] font-bold px-2 py-0.5 rounded-full border bg-slate-800/80 text-slate-400 border-slate-700">
        {m.performanceLabel || 'Chưa có suất chiếu'}
      </span>
    );
  };


  return (
    <div className="space-y-6">
      <SeatScope scope={moviesData?.summary?.seatScope}/>
      {moviesData&&<p className="text-xs text-slate-400">
        {moviesData.timeRangeLabel && <>{moviesData.timeRangeLabel} · </>}
        Vé giao dịch theo ngày mua. Ghế đã bán và công suất theo ngày chiếu.
        {' '}Suất bán hết vé: <SoldOutCount sold={moviesData.summary?.totalSoldOutShowtimes} total={moviesData.summary?.totalShowtimes} />.
      </p>}
      {/* Bảng hiệu suất từng phim */}
      <div className="bg-[var(--bg-secondary)] border border-[var(--border-default)] rounded-3xl p-6 space-y-5 shadow-xl">
        {/* Tiêu đề và bộ sắp xếp */}
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 border-b border-[var(--border-default)]/80 pb-4">
          <div className="flex flex-wrap items-center gap-3">
            <div>
              <h3 className="text-base sm:text-lg font-bold text-white">
                Hiệu suất vé và công suất từng phim
              </h3>
              <p className="text-xs text-slate-400">Chọn phim để xem các suất chiếu, phòng và ghế đã bán
              </p>
            </div>

          </div>
          {/* Bộ sắp xếp & Thanh tìm kiếm phim */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center space-x-1.5 bg-[var(--bg-surface)] border border-slate-700 rounded-xl px-3 py-1.5 text-xs">
              <span className="text-slate-400">Sắp xếp:</span>
              <select
                aria-label="Sắp xếp danh sách phim"
                value={currentSort}
                onChange={(e) => {
                  const [sortBy, sortOrder] = e.target.value.split(':');
                  if (onSortChange) onSortChange(sortBy, sortOrder, e.target.value);
                }}
                className="bg-transparent text-white font-semibold outline-none cursor-pointer text-xs"
              >
                {SORT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value} className="bg-[var(--bg-secondary)] text-white">
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <form onSubmit={handleSearchSubmit} className="flex items-center space-x-2">
              <input
                type="text"
                placeholder="Tìm tên tác phẩm..."
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                className="bg-[var(--bg-surface)] border border-slate-700 rounded-xl px-3 py-1.5 text-xs text-white placeholder-slate-500 outline-none focus:border-cyan-400 w-44 sm:w-52"
              />
              <button
                type="submit"
                className="px-3.5 py-1.5 cinema-action text-white rounded-xl text-xs font-bold transition-all shadow cursor-pointer"
              >
                Tìm
              </button>
            </form>
          </div>
        </div>

        {/* Tỷ lệ bán vé và công suất */}
        {(
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-300">
              <thead className="bg-[var(--bg-surface)]/80 text-slate-400 font-bold uppercase text-[10px] tracking-wider border-b border-slate-700">
                <tr>
                  <th className="py-3 px-2.5 text-center">STT</th>
                  <th className="py-3 px-3 min-w-[220px]">Bộ phim & Thể loại</th>
                  <th className="py-3 px-2.5 text-center">Số suất chiếu</th>
                  <th className="py-3 px-2.5 text-center">Ghế theo suất</th>
                  <th className="py-3 px-2.5 text-center font-bold text-cyan-300">Vé giao dịch</th>
                  <th className="py-3 px-2.5 text-center">Ghế trống</th>
                  <th className="py-3 px-2.5 text-center">Suất bán hết vé</th>
                  <th className="py-3 px-3 min-w-[140px]">Bán ghế trên suất đã mở bán</th>
                  <th className="py-3 px-3 text-center">Trạng thái</th>
                  <th className="py-3 px-2.5 text-right">Chi tiết</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800 font-medium">
                {loading ? (
                  <tr>
                    <td colSpan="10" className="py-16 text-center">
                      <div className="w-8 h-8 border-2 border-cyan-400 border-t-transparent rounded-full animate-spin mx-auto mb-2"></div>
                      <span className="text-slate-400 text-xs">Đang nạp dữ liệu thống kê phim...</span>
                    </td>
                  </tr>
                ) : items.length > 0 ? (
                  items.map((m, idx) => {
                    const stt = (page - 1) * 20 + idx + 1;
                    return (
                      <tr key={m.id} className="hover:bg-[var(--bg-surface)]/40 transition-colors">
                        <td className="py-3 px-2.5 text-center font-mono text-slate-400">{stt}</td>

                        {/* Poster, Tên phim, Thể loại */}
                        <td className="py-3 px-3">
                          <div className="flex items-center space-x-3">
                            <img
                              src={m.poster || undefined}
                              alt={m.title}
                              className="w-10 h-14 rounded-lg object-cover shrink-0 border border-slate-700 shadow"
                              onError={(e) => {
                                e.target.src = 'https://images.unsplash.com/photo-1534447677768-be436bb09401?w=300&auto=format&fit=crop';
                              }}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center space-x-1.5 mb-0.5">
                                <span className="bg-violet-500/20 text-violet-300 border border-violet-500/40 text-[9px] font-black px-1.5 py-0.5 rounded">
                                  {m.ageRating}
                                </span>
                                <span className="text-[10px] text-slate-400">{m.duration} phút</span>
                              </div>
                              <h4
                                onClick={() => onSelectMovie && onSelectMovie(m.id)}
                                className="text-xs font-bold text-white hover:text-cyan-300 cursor-pointer transition-colors line-clamp-2"
                              >
                                {m.title}
                              </h4>
                              <span className="text-[10px] text-slate-400 block truncate">{m.genre}</span>
                            </div>
                          </div>
                        </td>

                        {/* Số suất chiếu (Đã chiếu / Sắp chiếu) */}
                        <td className="py-3 px-2.5 text-center">
                          <strong className="text-white block">{formatNumber(m.showtimesCount)} suất</strong>
                          {m.showtimesCount > 0 && (
                            <span className="text-[10px] text-slate-400 block">
                              Đã chiếu: {m.completedShowtimesCount || 0} · Đang chiếu/dọn phòng: {(m.nowShowingShowtimesCount || 0) + (m.cleaningShowtimesCount || 0)} · Sắp: {m.upcomingShowtimesCount || 0}
                            </span>
                          )}
                        </td>

                        {/* Ghế theo suất */}
                        <td className="py-3 px-2.5 text-center font-semibold text-slate-200">
                          {formatNumber(m.totalSellableSeats)}
                        </td>

                        {/* Số vé đã bán */}
                        <td className="py-3 px-2.5 text-center font-black text-cyan-300 text-sm">
                          {formatNumber(m.transactionTicketsSold)}
                          <span className="block text-[10px] font-normal text-slate-400">Ghế bán theo ngày chiếu: {formatNumber(m.showtimeBookedSeats)}</span>
                        </td>

                        {/* Số ghế chưa bán (Tách rõ Đã chiếu không bán được vs Sắp chiếu còn đặt được) */}
                        <td className="py-3 px-2.5 text-center">
                          <strong className="text-slate-300 block">{formatNumber(m.availableSeats)}</strong>
                          {m.showtimesCount > 0 && (
                            <span className="text-[10px] text-slate-500 block">
                              Đóng bán: {formatNumber(m.closedUnsoldSeats)} • Chưa mở: {formatNumber(m.unopenedSeats)} • Còn đặt: {formatNumber(m.upcomingAvailableSeats)}
                            </span>
                          )}
                        </td>

                        <td className="py-3 px-2.5 text-center">
                          <strong className={m.soldOutShowtimesCount > 0 ? 'text-amber-400' : 'text-slate-400'}>
                            <SoldOutCount sold={m.soldOutShowtimesCount} total={m.showtimesCount} />
                          </strong>
                        </td>

                        {/* Bán ghế trên suất đã mở bán */}
                        <td className="py-3 px-3">
                          <div className="space-y-1">
                            <div className="flex items-center justify-between text-[11px]">
                              <strong className="text-cyan-300 font-bold">
                                {m.openedOccupancyRate==null?'—':m.openedOccupancyRate.toLocaleString('vi-VN',{maximumFractionDigits:2})+'%'}
                              </strong>
                              <span className="text-[9px] text-slate-500">
                                {formatNumber(m.openedSold)}/{formatNumber(m.openedCapacity)}
                              </span>
                            </div>
                            <div className="h-2 bg-[var(--bg-surface)] rounded-full overflow-hidden">
                              <div
                                className="h-full rounded-full bg-cyan-400"
                                style={{ width: `${m.openedOccupancyRate??0}%` }}
                              ></div>
                            </div>
                            <div className="text-[9px] text-slate-400 flex items-center justify-between">
                              <span>Đặt trước: {m.seatScope?.upcoming.capacity&&!m.seatScope.upcoming.missingShowtimes?m.upcomingOccupancyRate+'%':'—'}</span>
                            </div>
                            <div className="text-[9px] text-slate-400">
                              Bán ghế toàn kỳ: {m.totalSellableSeats&&
                                !Object.values(m.seatScope??{}).some(bucket=>bucket.missingShowtimes)?m.occupancyRate+'%':'—'}
                            </div>
                            <div className="text-[9px] text-slate-400">
                              Lấp đầy suất hoàn tất: {m.completedOccupancyRate==null?'—':m.completedOccupancyRate+'%'}
                            </div>
                          </div>
                        </td>

                        {/* Trạng thái hiệu suất */}
                        <td className="py-3 px-3 text-center">{renderPerformanceBadge(m)}</td>

                        {/* Thao tác */}
                        <td className="py-3 px-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => onSelectMovie && onSelectMovie(m.id)}
                            className="px-2.5 py-1 bg-[var(--bg-surface)] hover:bg-violet-600 hover:text-white text-slate-300 rounded-lg text-xs font-semibold border border-slate-700 transition-all cursor-pointer"
                          >
                            Suất chiếu
                          </button>
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td colSpan="10" className="py-12 text-center text-slate-500">
                      Không tìm thấy bộ phim nào phù hợp.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* Phân trang */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between pt-4 border-t border-[var(--border-default)] text-xs text-slate-400">
            <span>
              Trang {page} / {totalPages} (Tổng {total} phim)
            </span>
            <div className="flex items-center space-x-1">
              <button
                type="button"
                disabled={page === 1}
                onClick={() => onPageChange && onPageChange(page - 1)}
                className="px-2.5 py-1 rounded bg-[var(--bg-surface)] hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
              >
                ‹
              </button>
              {Array.from({ length: totalPages }).map((_, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => onPageChange && onPageChange(i + 1)}
                  className={`px-2.5 py-1 rounded font-bold cursor-pointer ${
                    page === i + 1 ? 'cinema-action text-white' : 'bg-[var(--bg-surface)] text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  {i + 1}
                </button>
              ))}
              <button
                type="button"
                disabled={page === totalPages}
                onClick={() => onPageChange && onPageChange(page + 1)}
                className="px-2.5 py-1 rounded bg-[var(--bg-surface)] hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
              >
                ›
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default MoviesTab;
