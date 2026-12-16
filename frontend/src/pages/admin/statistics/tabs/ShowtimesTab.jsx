import SeatScope from '../components/SeatScope';
import SoldOutCount from '../components/SoldOutCount';
import React, { useState } from 'react';
import { formatCurrency, formatNumber, formatPercent } from '../utils/statisticsFormatter';

const ShowtimesTab = ({
  showtimesData,
  operationalOnly=false,
  loading,
  error,
  onRetry,
  onSelectShowtime,
  onPageChange,
  onSearch,
  onStatusFilter,
  currentStatus = 'ALL',
  sortBy = '',
  onSort,
  seatScheduleSort = false,
  purchaseScope,
  onExitPurchase,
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
        <h3 className="text-base sm:text-lg font-bold text-white">Không tải được thống kê suất chiếu</h3>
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

  const items = showtimesData?.items || [];
  const showRevenue = !operationalOnly || Boolean(onSort);
  const columnCount = showRevenue ? 10 : 9;
  const total = showtimesData?.total || 0;
  const page = showtimesData?.page || 1;
  const totalPages = showtimesData?.totalPages || 1;
  const STATUS_OPTIONS = [
    { value: 'ALL', label: 'Tất cả trạng thái' },
    { value: 'COMPLETED', label: 'Đã chiếu' },
    { value: 'NOW_SHOWING', label: 'Đang chiếu' },
    { value: 'CLEANING', label: 'Đang dọn phòng' },
    { value: 'UPCOMING', label: 'Sắp chiếu' },
    { value: 'CANCELLED', label: 'Đã hủy' },
  ];

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    if (onSearch) onSearch(searchInput);
  };

  const renderLifecycleBadge = (st) => {
    const lc = st.lifecycleStatus || st.status;
    if (lc === 'CANCELLED') {
      return (
        <span className="whitespace-nowrap text-[10px] font-bold px-2 py-0.5 rounded-full border bg-rose-950/70 text-rose-400 border-rose-500/40">
          Đã hủy
        </span>
      );
    }
    if (lc === 'NOW_SHOWING') {
      return (
        <span className="whitespace-nowrap text-[10px] font-bold px-2 py-0.5 rounded-full border bg-cyan-950/70 text-cyan-300 border-cyan-500/40">
          Đang chiếu
        </span>
      );
    }
    if (lc === 'CLEANING') {
      return <span className="whitespace-nowrap rounded-full border border-amber-500/40 bg-amber-950/70 px-2 py-0.5 text-[10px] font-bold text-amber-300">Đang dọn phòng</span>;
    }
    if (lc === 'COMPLETED' || lc === 'FINISHED') {
      return (
        <span className="whitespace-nowrap text-[10px] font-bold px-2 py-0.5 rounded-full border bg-[var(--bg-surface)] text-slate-400 border-slate-700">
          Đã chiếu
        </span>
      );
    }
    return (
      <span className="whitespace-nowrap text-[10px] font-bold px-2 py-0.5 rounded-full border bg-emerald-950/60 text-emerald-400 border-emerald-500/30">
        Sắp chiếu
      </span>
    );
  };

  return (
    <div className="bg-[var(--bg-secondary)] border border-[var(--border-default)] rounded-3xl p-6 space-y-5 shadow-xl">
      {operationalOnly&&<SeatScope scope={showtimesData?.seatScope}/>}
      {showtimesData?.missingSeatShowtimesOnPage > 0 &&
        <p role="status" className="text-xs text-amber-300">{showtimesData.missingSeatShowtimesOnPage} suất trên trang thiếu dữ liệu ghế.</p>}
      {/* Header & Tìm kiếm */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-[var(--border-default)]/80 pb-4">
        <div>
          <h3 className="text-base sm:text-lg font-bold text-white">Thống Kê Chi Tiết Suất Chiếu ({formatNumber(total)} suất)</h3>
          <p className="text-xs text-slate-400">
            {purchaseScope ? `${purchaseScope.title} · Ngày mua ${purchaseScope.start} – ${purchaseScope.end}` :
              'Sức chứa, ghế đã bán, ghế trống và doanh thu theo suất chiếu'}
          </p>
          <p className="text-xs text-slate-400">
            {showtimesData?.timeRangeLabel && <>{showtimesData.timeRangeLabel} · </>}
            Suất bán hết vé: <SoldOutCount sold={showtimesData?.soldOutShowtimesCount} total={showtimesData?.soldOutScopeCount} />
            {' '}· Phạm vi tính chỉ gồm suất không hủy.
          </p>
          {purchaseScope && <button type="button" className="text-xs text-cyan-300 hover:underline" onClick={onExitPurchase}>
            Trở về thống kê theo ngày chiếu
          </button>}
        </div>

        {/* Bộ lọc phòng chiếu, trạng thái & Tìm kiếm */}
        <div className="flex flex-wrap items-center gap-2">
          {onSort && <label className="flex items-center gap-1.5 bg-[var(--bg-surface)] border border-slate-700 rounded-xl px-3 py-1.5 text-xs text-slate-400">
            Sắp xếp
            <select value={sortBy} onChange={event => onSort(event.target.value)} className="bg-[var(--bg-background)] text-white rounded">
              {seatScheduleSort ? <>
                <option value="time:asc">Giờ chiếu sớm nhất</option>
                <option value="time:desc">Giờ chiếu muộn nhất</option>
                <option value="occupancyRate:desc">Lấp đầy cao nhất</option>
              </> : <>
                <option value="">Giờ chiếu mới nhất</option>
                <option value="revenue">Doanh thu cao nhất</option>
                <option value="occupancyRate">Lấp đầy cao nhất</option>
              </>}
              <option value="occupancyRate:asc">Lấp đầy thấp nhất</option>
            </select>
          </label>}
          <div className="flex items-center space-x-1.5 bg-[var(--bg-surface)] border border-slate-700 rounded-xl px-3 py-1.5 text-xs">
            <span className="text-slate-400">Trạng thái:</span>
            <select
              value={currentStatus}
              onChange={(e) => onStatusFilter && onStatusFilter(e.target.value)}
              className="bg-transparent text-white font-semibold outline-none cursor-pointer text-xs"
            >
              {STATUS_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value} className="bg-[var(--bg-secondary)] text-white">
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <form onSubmit={handleSearchSubmit} className="flex items-center space-x-2">
            <input
              type="text"
              placeholder="Tìm theo phim, phòng..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="bg-[var(--bg-surface)] border border-slate-700 rounded-xl px-3 py-1.5 text-xs text-white placeholder-slate-500 outline-none focus:border-cyan-400 w-44 sm:w-52"
            />
            <button
              type="submit"
              className="px-3 py-1.5 cinema-action text-white rounded-xl text-xs font-bold transition-all shadow cursor-pointer"
            >
              Tìm
            </button>
          </form>
        </div>
      </div>

      {/* Bảng dữ liệu suất chiếu */}
      <div className="min-w-0 max-w-full overflow-x-auto" data-testid="statistics-showtimes-scroll">
        <table className="w-full text-left text-xs text-slate-300">
          <thead className="whitespace-nowrap bg-[var(--bg-surface)]/80 text-slate-400 font-bold uppercase text-[10px] tracking-wider border-b border-slate-700">
            <tr>
              <th className="py-3 px-4 min-w-[200px]">Phim & Rạp</th>
              <th className="py-3 px-3">Phòng chiếu</th>
              <th className="py-3 px-3">Loại phòng</th>
              <th className="py-3 px-3">Ngày & Giờ chiếu</th>
              <th className="py-3 px-2.5 text-center">Ghế đã bán</th>
              <th className="py-3 px-2.5 text-center">Ghế trống</th>
              <th className="py-3 px-3 min-w-[120px]">Lấp đầy (%)</th>
              {showRevenue && <th className="py-3 px-3 text-right">{purchaseScope ? 'Doanh thu ngày mua' : 'Doanh thu suất'}</th>}
              <th className="py-3 px-3 text-center">Trạng thái</th>
              <th className="py-3 px-3 text-right">Thao tác</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800 font-medium">
            {loading ? (
              <tr>
                <td colSpan={columnCount} className="py-16 text-center">
                  <div className="w-8 h-8 border-2 border-cyan-400 border-t-transparent rounded-full animate-spin mx-auto mb-2"></div>
                  <span className="text-slate-400 text-xs">Đang nạp danh sách suất chiếu...</span>
                </td>
              </tr>
            ) : items.length > 0 ? (
              items.map((st) => {
                const dateObj = new Date(st.startTime);
                const isHot = (st.occupancyRate || 0) >= 75;

                return (
                  <tr key={st.id} className="hover:bg-[var(--bg-surface)]/40 transition-colors">
                    {/* Phim & Poster */}
                    <td className="py-3 px-4">
                      <div className="flex items-center space-x-2.5">
                        <img
                          src={st.moviePoster || undefined}
                          alt={st.movieTitle}
                          className="w-8 h-11 rounded-md object-cover shrink-0 border border-slate-700"
                          onError={(e) => {
                            e.target.src = 'https://images.unsplash.com/photo-1534447677768-be436bb09401?w=300&auto=format&fit=crop';
                          }}
                        />
                        <div className="min-w-0">
                          <strong className="text-white block truncate">{st.movieTitle}</strong>
                          {st.movieStatus && <span className="block text-[10px] text-slate-400">
                            Phim: {{ NOW_SHOWING: 'Đang chiếu', COMING_SOON: 'Sắp chiếu', ENDED: 'Ngừng chiếu' }[st.movieStatus]}
                          </span>}
                          {(st.missingRoom || (!st.hasSeatRecords && st.lifecycleStatus !== 'CANCELLED')) &&
                            <span className="text-amber-300 text-[11px]">{st.missingRoom ? 'Thiếu phòng chiếu' : 'Thiếu dữ liệu ghế'}</span>}
                          <span className="text-[10px] text-slate-400">{st.cinemaName}</span>
                        </div>
                      </div>
                    </td>

                    {/* Phòng chiếu */}
                    <td className="py-3 px-3 font-semibold text-slate-200">{st.roomName}</td>

                    {/* Loại phòng */}
                    <td className="py-3 px-3">
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
                          st.roomType === 'IMAX Laser'
                            ? 'bg-cyan-950/70 text-cyan-300 border-cyan-500/40'
                            : st.roomType === 'Dolby Atmos'
                            ? 'bg-purple-950/70 text-purple-300 border-purple-500/40'
                            : 'bg-amber-950/70 text-amber-300 border-amber-500/40'
                        }`}
                      >
                        {{ 'IMAX Laser': 'IMAX', 'Dolby Atmos': 'Dolby', 'Gold Class': 'Gold' }[st.roomType] || '—'}
                      </span>
                    </td>

                    {/* Thời gian */}
                    <td className="py-3 px-3">
                      <span className="text-white font-semibold block">
                        {dateObj.toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit' })}
                      </span>
                      <span className="text-[10px] text-slate-400">
                        {dateObj.toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric' })}
                      </span>
                    </td>

                    {/* Ghế đã bán */}
                    <td data-testid="statistics-sold-seats" className="whitespace-nowrap py-3 px-2.5 text-center font-bold tabular-nums text-white">
                      {st.bookedSeats ?? 0}
                      <span className="text-[10px] text-slate-500 font-normal">
                        /{st.totalSeats ?? '—'}
                      </span>
                    </td>

                    {/* Còn trống */}
                    <td className="py-3 px-2.5 text-center text-emerald-400 font-semibold">
                      <span>{st.availableSeats ?? '—'}</span>
                      <span className="block whitespace-nowrap text-[10px] text-slate-400">
                        Đóng: {st.closedUnsoldSeats} · Đặt được: {st.bookableAvailableSeats} · Chưa mở: {st.unopenedSeats ?? 0}
                      </span>
                    </td>

                    {/* Tỷ lệ lấp đầy */}
                    <td className="py-3 px-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center justify-between text-[10px]">
                          <span className={isHot ? 'text-amber-400 font-bold' : 'text-cyan-300'}>
                            {formatPercent(st.occupancyRate || 0)}
                          </span>
                          {st.isSoldOut && (
                            <span className="whitespace-nowrap pl-1 text-[9px] font-black text-rose-400 uppercase">Bán hết vé</span>
                          )}
                        </div>
                        <div className="h-1.5 bg-[var(--bg-surface)] rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full ${isHot ? 'bg-amber-500' : 'bg-cyan-400'}`}
                            style={{ width: `${Math.min(100, Math.max((st.bookedSeats || 0) > 0 ? 4 : 0, st.occupancyRate || 0))}%` }}
                          ></div>
                        </div>
                      </div>
                    </td>

                    {showRevenue && (<td className="py-3 px-3 text-right font-bold text-emerald-400">
                      <details>
                        <summary className="cursor-pointer whitespace-nowrap">{formatCurrency(st.revenue)}</summary>
                        <div className="mt-1 space-y-1 whitespace-nowrap text-[10px] font-normal text-slate-300">
                          <div>Vé {formatCurrency(st.ticketRevenue)}</div>
                          <div>Bắp nước {formatCurrency(st.concessionRevenue)}</div>
                          {st.unclassifiedRevenue !== 0 && <div>Chưa tách {formatCurrency(st.unclassifiedRevenue)}</div>}
                        </div>
                      </details>
                    </td>)}
                    {/* Trạng thái */}
                    <td className="py-3 px-3 text-center">
                      {renderLifecycleBadge(st)}
                      {st.saleStatus && <span className="block whitespace-nowrap text-[10px] text-slate-400 mt-1">
                        Vé: {{ CLOSED: 'Đã đóng bán', UNAVAILABLE: 'Không mở bán', NOT_OPEN: 'Chưa mở bán', OPEN: 'Đang mở bán', SOLD_OUT: 'Hết vé' }[st.saleStatus]}
                      </span>}
                    </td>

                    {/* Thao tác */}
                    <td className="py-3 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => onSelectShowtime && onSelectShowtime(st.id)}
                        className="whitespace-nowrap px-2.5 py-1 bg-[var(--bg-surface)] hover:bg-violet-600 hover:text-white text-slate-300 rounded-lg text-xs font-semibold border border-slate-700 transition-all cursor-pointer"
                        title="Xem sơ đồ ghế và vé đã đặt"
                      >
                        Sơ đồ ghế
                      </button>
                    </td>
                  </tr>
                );
              })
            ) : (
              <tr>
                <td colSpan={columnCount} className="py-12 text-center text-slate-500">
                  Không tìm thấy suất chiếu nào phù hợp với bộ lọc hiện tại.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Phân trang */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between pt-4 border-t border-[var(--border-default)] text-xs text-slate-400">
          <span>
            Trang {page} / {totalPages} (Tổng {formatNumber(total)} suất chiếu)
          </span>
          <div className="flex items-center space-x-1 flex-wrap gap-y-1">
            <button
              type="button"
              disabled={page === 1}
              onClick={() => onPageChange && onPageChange(page - 1)}
              className="px-2.5 py-1 rounded bg-[var(--bg-surface)] hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
            >
              ‹
            </button>
            {Array.from({ length: Math.min(10, totalPages) }).map((_, i) => (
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
  );
};

export default ShowtimesTab;
