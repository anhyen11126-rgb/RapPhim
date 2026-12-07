import React from 'react';
import { ChartNoAxesCombined, Receipt, Wallet } from 'lucide-react';
import StatisticCard from '../components/StatisticCard';
import RevenueChart from '../components/RevenueChart';
import OccupancyChart from '../components/OccupancyChart';
import { formatExactCurrency, formatNumber, formatPercent } from '../utils/statisticsFormatter';
import { financeBasis } from './AnnualFinanceOverview';

const formatGrowthComparison = (comparison) => {
  const growth = comparison?.growth;
  if (growth != null) return (growth > 0 ? '+' : '') + growth + '%';
  return comparison?.previous === 0 ? 'Kỳ trước bằng 0' : 'Chưa đủ dữ liệu';
};

const ROOM_TYPE_COLORS = {
  'IMAX Laser': {
    badge: 'bg-cyan-950/70 text-cyan-300 border-cyan-500/40',
    bar: 'bg-cyan-400',
    text: 'text-cyan-300',
  },
  'Dolby Atmos': {
    badge: 'bg-purple-950/70 text-purple-300 border-purple-500/40',
    bar: 'bg-purple-400',
    text: 'text-purple-300',
  },
  'Gold Class': {
    badge: 'bg-amber-950/70 text-amber-300 border-amber-500/40',
    bar: 'bg-amber-400',
    text: 'text-amber-300',
  },
};

const ROOM_TYPE_SHORT_LABELS = {
  'IMAX Laser': 'IMAX',
  'Dolby Atmos': 'Dolby',
  'Gold Class': 'Gold',
};

const getShortRoomTypeLabel = (roomType = '') => {
  if (ROOM_TYPE_SHORT_LABELS[roomType]) return ROOM_TYPE_SHORT_LABELS[roomType];
  const lower = String(roomType).toLowerCase();
  if (lower.includes('imax')) return 'IMAX';
  if (lower.includes('dolby')) return 'Dolby';
  if (lower.includes('gold')) return 'Gold';
  return roomType;
};

function FinanceCard({ title, amount, missingLabel, detail, icon: Icon, accent, valueColor, loading }) {
  return (
    <article aria-busy={loading}
      className={`flex min-h-40 min-w-0 flex-col gap-4 rounded-2xl border bg-gradient-to-br p-4 shadow-lg sm:p-5 lg:min-h-44 lg:p-6 ${accent}`}>
      <div className="flex items-center gap-3">
        <span className="rounded-xl border border-white/10 bg-white/5 p-2 text-slate-200">
          <Icon aria-hidden="true" className="h-5 w-5" />
        </span>
        <h3 className="text-sm font-semibold text-slate-200">{title}</h3>
      </div>
      {loading ? (
        <span className="h-9 w-3/4 animate-pulse rounded-lg bg-white/10" aria-hidden="true" />
      ) : (
        <p className={`break-words font-black leading-tight tracking-tight tabular-nums ${amount == null ? 'text-xl lg:text-2xl' : 'text-2xl lg:text-4xl'} ${valueColor}`}>
          {amount == null ? missingLabel : formatExactCurrency(amount)}
        </p>
      )}
      {!loading && detail && <p className="mt-auto text-xs leading-relaxed text-slate-400">{detail}</p>}
    </article>
  );
}

const OverviewTab = ({
  financeMode,
  periodFinance,
  data,
  loading,
  error,
  onRetry,
  onSelectMovie,
  onSelectShowtime,
}) => {
  if (!loading && error) {
    return (
      <div
        role="alert"
        className="bg-rose-950/40 border border-rose-500/40 rounded-3xl p-8 text-center space-y-4 shadow-xl"
      >
        <div className="w-12 h-12 rounded-2xl bg-rose-500/20 border border-rose-500/40 flex items-center justify-center mx-auto text-2xl">
          ⚠️
        </div>
        <div className="space-y-1">
          <h3 className="text-base sm:text-lg font-bold text-white">Không tải được báo cáo tổng hợp</h3>
          <p className="text-xs text-rose-200/80 max-w-md mx-auto">
            {error || 'Đã xảy ra lỗi khi kết nối tới máy chủ thống kê. Hệ thống không hiển thị số 0 giả khi API gặp sự cố.'}
          </p>
        </div>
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

  const kpis = data?.kpis || {};
  const occupancy = data?.occupancy || {};
  const cinemaCapacity = data?.cinemaCapacity || {};
  const mom = data?.momComparison || {};
  const roomOccupancyBreakdown = data?.roomOccupancyBreakdown || [];
  const roomTypeBreakdown = data?.roomTypeBreakdown || [];
  const topRevenueMovies = data?.topRevenueMovies || [];
  const peakHours = (data?.peakHours || []).filter((slot) =>
    slot.key !== 'EARLY_MORNING' ||
    [slot.showtimesCount, slot.sellableSeats, slot.tickets, slot.bookings, slot.revenue].some(Boolean)
  );
  const upcomingShowtimes = data?.upcomingShowtimes || [];
  const periodSummary=financeBasis(periodFinance.data?.summary,periodFinance.data?.source);
  const planned = (periodFinance.data?.source??financeMode) === 'SIMULATED';
  const expenseLabel = planned ? 'Chi phí dự kiến' : 'Chi phí thực tế';

  const physicalRoomsCount = cinemaCapacity.physicalRoomsCount ?? occupancy.roomCount ?? 0;
  const totalPhysicalSeats = cinemaCapacity.totalPhysicalSeats ?? occupancy.totalPhysicalSeats ?? 0;

  const isSimulatedMode =
    data?.isSimulatedMode ??
    ((data?.paymentCounts?.SIMULATED || 0) > 0 && (data?.paymentCounts?.VERIFIED || 0) === 0);

  const revenueBadgeLabel =
    data?.revenueSourceBadge || 'Chưa phát sinh doanh thu';

  const profitValueColor = periodSummary?.profit==null
    ? 'text-amber-300'
    : periodSummary.profit<0
      ? 'text-rose-400'
      : 'text-emerald-400';

  const occupancyDisplayRate =
    occupancy.rate != null
      ? formatPercent(occupancy.rate, 2)
      : occupancy.totalSellable > 0
        ? formatPercent((occupancy.booked / occupancy.totalSellable) * 100, 2)
        : '0%';

  return (
    <div className="space-y-6">
      <section aria-label="KPI tài chính" className="grid gap-4 sm:grid-cols-3">
        <FinanceCard
          title="Tổng doanh thu"
          amount={periodSummary?.revenue}
          missingLabel="Chưa có dữ liệu"
          detail={planned ? 'Doanh thu mô phỏng (SIMULATED)' : 'Doanh thu đã xác minh (VERIFIED)'}
          icon={Wallet}
          accent="border-cyan-500/25 from-cyan-500/[0.12] via-[var(--bg-secondary)] to-[var(--bg-secondary)]"
          valueColor="text-cyan-200"
          loading={periodFinance.loading}
        />
        <FinanceCard
          title="Chi phí lũy kế"
          amount={periodSummary?.cost??periodSummary?.fixed}
          missingLabel="Chưa ghi nhận"
          detail={periodSummary?.cost==null&&periodSummary?.fixed!=null?'Chi phí cố định lũy kế đã xác định'
            :periodSummary?.target!=null?`Mục tiêu thu hồi cả kỳ: ${formatExactCurrency(periodSummary.target)}`:expenseLabel}
          icon={Receipt}
          accent="border-fuchsia-500/25 from-fuchsia-500/10 via-[var(--bg-secondary)] to-[var(--bg-secondary)]"
          valueColor="text-fuchsia-200"
          loading={periodFinance.loading}
        />
        <FinanceCard
          title="Lợi nhuận lũy kế"
          amount={periodSummary?.profit}
          missingLabel="Chưa xác định"
          detail={planned ? 'Doanh thu mô phỏng trừ chi phí dự kiến' : 'Doanh thu đã xác minh trừ chi phí thực tế'}
          icon={ChartNoAxesCombined}
          accent="border-violet-500/30 from-violet-500/[0.14] via-[var(--bg-secondary)] to-[var(--bg-secondary)]"
          valueColor={profitValueColor}
          loading={periodFinance.loading}
        />
      </section>
      {periodFinance.error&&<p role="alert" className="text-rose-300">{periodFinance.error}</p>}

      <section aria-labelledby="overview-operations" className="space-y-4">
        <h2 id="overview-operations" className="text-sm font-bold text-slate-200">Chỉ số vận hành</h2>

        {/* Thanh trạng thái đối soát giao dịch SIMULATED / VERIFIED & cấu hình 9 phòng vật lý */}
        {!loading && data && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-700/80 bg-[var(--bg-secondary)]/90 px-4 py-3 text-xs text-slate-300 shadow">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-bold text-cyan-300">
                Cấu hình rạp chuẩn: {physicalRoomsCount} phòng chiếu vật lý • {formatNumber(totalPhysicalSeats)} ghế vật lý
              </span>
              <span className="text-slate-600">|</span>
              <span>
                Kỳ báo cáo: <strong className="text-white">{data.timeRangeLabel}</strong>
              </span>
              {cinemaCapacity.missingSeatShowtimesCount > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-amber-950/80 border border-amber-500/40 text-amber-300 font-semibold">
                  Cảnh báo: {cinemaCapacity.missingSeatShowtimesCount} suất thiếu dữ liệu ShowtimeSeat
                </span>
              )}
            </div>
            {data.paymentCounts && (
              <div className="flex flex-wrap items-center gap-3 text-slate-400">
                <span>
                  {planned ? 'Mô phỏng (SIMULATED)' : 'Đã xác minh (VERIFIED)'}:{' '}
                  <strong className={planned ? 'text-purple-300' : 'text-emerald-400'}>
                    {data.paymentCounts[financeMode] ?? 0} đơn
                  </strong>
                </span>
              </div>
            )}
          </div>
        )}

        {/* Cảnh báo nghiệp vụ nếu kỳ báo cáo có > 3 bộ phim phát sinh lịch chiếu */}
        {!loading && data?.schedulePolicyWarning && (
          <div className="rounded-2xl border border-amber-500/30 bg-amber-950/25 px-4 py-3 text-xs text-amber-200 flex items-center justify-between">
            <span>⚠️ {data.schedulePolicyWarning}</span>
          </div>
        )}

        {/* Trạng thái Empty khi kỳ được chọn hoàn toàn chưa có dữ liệu */}
        {!loading && data && !data.hasActivityInPeriod && (
          <div className="rounded-2xl border border-amber-500/30 bg-amber-950/20 px-4 py-3 text-xs text-amber-200 flex items-center justify-between">
            <span>
              ℹ️ Chưa có dữ liệu giao dịch hoặc suất chiếu trong kỳ <strong>{data.timeRangeLabel}</strong>.
            </span>
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-3">
          {/* Vé Hợp Lệ Đã Bán */}
          <StatisticCard
            title="Vé giao dịch hợp lệ"
            value={`${formatNumber(data?.crossPeriodReconciliation?.transactionTicketsSoldInPeriod ?? 0)} vé`}
            exactValue={
              kpis.validTicketsSold
                ? `${formatNumber(kpis.validTicketsSold.successfulOrders || 0)} đơn hợp lệ`
                : ''
            }
            growth={kpis.validTicketsSold?.growth}
            subtitle={kpis.validTicketsSold?.subtitle}
            showGrowthNA={kpis.validTicketsSold?.growth === null && !kpis.validTicketsSold?.subtitle}
            tooltip={kpis.validTicketsSold?.tooltip}
            loading={loading}
            icon="🎟️"
            iconBg="bg-cyan-500/10 text-cyan-400"
          />

          {/* Phim Có Lịch Chiếu */}
          <StatisticCard
            title={kpis.distinctMovies?.title || 'Phim có lịch chiếu'}
            value={kpis.distinctMovies?.formatted || '0 phim'}
            exactValue={
              kpis.distinctMovies
                ? `${kpis.distinctMovies.screenedMoviesCount || 0} phim đã/đang chiếu trong kỳ`
                : ''
            }
            subtitle="Tính từ suất chiếu thực tế"
            tooltip={kpis.distinctMovies?.tooltip}
            loading={loading}
            icon="🎬"
            iconBg="bg-purple-500/10 text-purple-400"
          />

          {/* Suất Chiếu Hoạt Động */}
          <StatisticCard
            title={kpis.totalShowtimes?.title || 'Suất chiếu hoạt động'}
            value={kpis.totalShowtimes?.formatted || '0 suất'}
            exactValue={
              kpis.totalShowtimes
                ? `Sắp chiếu: ${kpis.totalShowtimes.upcomingCount} • Đang chiếu: ${kpis.totalShowtimes.nowShowingCount} • Đang dọn: ${kpis.totalShowtimes.cleaningCount} • Hoàn thành: ${kpis.totalShowtimes.completedCount} • Hủy: ${kpis.totalShowtimes.cancelledCount}`
                : ''
            }
            growth={kpis.totalShowtimes?.growth}
            subtitle={
              kpis.totalShowtimes?.cancelledCount > 0
                ? `Đã loại trừ ${kpis.totalShowtimes.cancelledCount} suất hủy`
                : kpis.totalShowtimes?.subtitle
            }
            showGrowthNA={kpis.totalShowtimes?.growth === null && !kpis.totalShowtimes?.subtitle}
            tooltip={kpis.totalShowtimes?.tooltip}
            loading={loading}
            icon="⏱️"
            iconBg="bg-amber-500/10 text-amber-400"
          />

        </div>
      </section>

      {/* 1.2 DÃY CHỈ SỐ BỔ SUNG THÁNG & SO SÁNH THÁNG TRƯỚC */}
      {!loading && data && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div className="bg-[var(--bg-secondary)] border border-[var(--border-default)] rounded-2xl p-4 flex items-center justify-between">
            <div>
              <span className="text-[11px] text-slate-400 font-semibold block">Doanh thu TB / Suất chiếu</span>
              <strong className="text-sm sm:text-base font-black text-white mt-0.5 block">
                {kpis.averages?.avgRevenuePerShowtimeFormatted || '0 ₫'}
              </strong>
              <span className="text-[10px] text-slate-500">
                Tính trên {formatNumber(kpis.totalShowtimes?.value || 0)} suất hoạt động
              </span>
            </div>
            <span className="text-lg">📽️</span>
          </div>

          <div className="bg-[var(--bg-secondary)] border border-[var(--border-default)] rounded-2xl p-4 flex items-center justify-between">
            <div>
              <span className="text-[11px] text-slate-400 font-semibold block">Doanh thu TB / Ngày trong kỳ</span>
              <strong className="text-sm sm:text-base font-black text-cyan-300 mt-0.5 block">
                {kpis.averages?.avgRevenuePerDayFormatted || '0 ₫'}
              </strong>
              <span className="text-[10px] text-slate-500">
                Vé: {formatExactCurrency(kpis.ticketRevenue?.value)} • Combo: {formatExactCurrency(kpis.concessionRevenue?.value)}
              </span>
            </div>
            <span className="text-lg">📅</span>
          </div>

          <div className="bg-[var(--bg-secondary)] border border-[var(--border-default)] rounded-2xl p-4 flex items-center justify-between">
            <div>
              <span className="text-[11px] text-slate-400 font-semibold block">Tổng sức chứa trong kỳ</span>
              <strong className="text-sm sm:text-base font-black text-white mt-0.5 block">
                {formatNumber(occupancy.totalSellable || 0)} ghế
              </strong>
              <span className="text-[10px] text-slate-500">
                Đã bán: {formatNumber(occupancy.booked || 0)} • Chưa bán: {formatNumber(occupancy.available || 0)}
              </span>
            </div>
            <span className="text-lg">🪑</span>
          </div>

          <div className="bg-[var(--bg-secondary)] border border-[var(--border-default)] rounded-2xl p-4 flex items-center justify-between">
            <div>
              <span className="text-[11px] text-slate-400 font-semibold block">
                {data.previousPeriodHasData === false
                  ? 'So sánh kỳ trước'
                  : `So sánh với ${mom.previousPeriodLabel || 'Kỳ trước'}`}
              </span>
              {data.previousPeriodHasData === false ? (
                <>
                  <strong className="text-xs sm:text-sm font-bold text-amber-300 mt-0.5 block">
                    Chưa đủ dữ liệu so sánh
                  </strong>
                  <span className="text-[10px] text-slate-400">
                    Chưa có kỳ trước để so sánh
                  </span>
                </>
              ) : (
                <>
                  <strong className="text-xs sm:text-sm font-bold text-slate-200 mt-0.5 block">
                    DT: {formatGrowthComparison(mom.revenue)} • Vé:{' '}
                    {formatGrowthComparison(mom.tickets)}
                  </strong>
                  <span className="text-[10px] text-slate-500">
                    Suất: {formatGrowthComparison(mom.showtimes)} • Lấp đầy:{' '}
                    {formatGrowthComparison(mom.occupancyRate)}
                  </span>
                </>
              )}
            </div>
            <span className="text-lg">📈</span>
          </div>
        </div>
      )}

      {(data?.missingRoomShowtimesCount > 0 || cinemaCapacity.missingSeatShowtimesCount > 0) &&
        <p role="status" className="text-xs text-amber-300">Một số suất chiếu thiếu dữ liệu phòng hoặc ghế.</p>}
      {/* 2. KHỐI BIỂU ĐỒ DIỄN BIẾN DOANH THU & DONUT TỶ LỆ BÁN VÉ / CÔNG SUẤT */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Cột trái (7 cols): Biểu đồ Diễn biến Doanh thu (Area + Line Chart) */}
        <div className="lg:col-span-7 min-w-0 bg-[var(--bg-secondary)] border border-[var(--border-default)] rounded-3xl p-6 space-y-4 shadow-xl">
          <div className="flex items-center justify-between border-b border-[var(--border-default)]/80 pb-3">
            <div>
              <h3 className="text-base sm:text-lg font-bold text-white">Diễn biến Doanh thu</h3>
              <p className="text-xs text-slate-400">
                Doanh thu vé xem phim và bắp nước qua các ngày ({data?.timeRangeLabel || ''})
              </p>
            </div>
            <span
              className={`text-xs font-semibold px-2.5 py-1 rounded-lg border ${
                isSimulatedMode
                  ? 'text-purple-300 bg-purple-950/60 border-purple-500/40'
                  : 'text-emerald-400 bg-emerald-950/60 border-emerald-500/30'
              }`}
            >
              {revenueBadgeLabel}
            </span>
          </div>

          {kpis.netRevenue?.revenueSplitWarning && <p role="status" className="text-xs text-amber-300">
            Chưa phân loại {formatExactCurrency(kpis.netRevenue.unclassifiedRevenue)} do thiếu chi tiết giá giao dịch.
          </p>}
          <RevenueChart data={data?.revenueChartData || []} loading={loading}
            financeMode={financeMode} expenseLabel={expenseLabel} />
        </div>

        {/* Cột phải (5 cols): Tỷ lệ bán vé trung bình & công suất phòng chiếu */}
        <div className="lg:col-span-5 min-w-0 bg-[var(--bg-secondary)] border border-[var(--border-default)] rounded-3xl p-6 space-y-4 shadow-xl flex flex-col justify-between">
          <div className="flex items-center justify-between border-b border-[var(--border-default)]/80 pb-3">
            <div>
              <h3 className="text-base sm:text-lg font-bold text-white">Tỷ Lệ Bán Vé & Công Suất</h3>
              <p className="text-xs text-slate-400">
                Tỷ lệ bán vé trên tổng ghế mở bán của các suất trong kỳ ({physicalRoomsCount} phòng • {formatNumber(totalPhysicalSeats)} ghế vật lý)
              </p>
            </div>
            <span className="text-xs font-semibold text-cyan-300 bg-cyan-950/60 border border-cyan-500/30 px-2.5 py-1 rounded-lg">
              Bán vé toàn kỳ: {occupancyDisplayRate}
            </span>
          </div>

          <OccupancyChart occupancy={{ ...occupancy, closedUnsoldSeats: cinemaCapacity.closedUnsoldSeats }} loading={loading} />

          <div className="pt-2 border-t border-[var(--border-default)]/60 text-[11px] text-slate-400 flex flex-wrap items-center justify-between gap-2">
            <span>
              Ghế đã bán: <strong className="text-cyan-300 font-bold">{formatNumber(occupancy.booked || 0)}</strong>
            </span>
            <span>
              Ghế chưa bán: <strong className="text-slate-300 font-bold">{formatNumber(occupancy.available || 0)}</strong>
            </span>
            <span>
              Tổng sức chứa trong kỳ:{' '}
              <strong className="text-white font-bold">{formatNumber(occupancy.totalSellable || 0)} ghế</strong>
            </span>
          </div>
        </div>
      </div>

      {/* 3. KHỐI THÔNG TIN BỔ SUNG: TOP 5 PHIM DOANH THU CAO NHẤT & KHUNG GIỜ CAO ĐIỂM */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Top Phim trong kỳ (6 cols) */}
        <div className="lg:col-span-6 min-w-0 self-start bg-[var(--bg-secondary)] border border-[var(--border-default)] rounded-3xl p-6 space-y-4 shadow-xl">
          <div className="flex items-center justify-between border-b border-[var(--border-default)]/80 pb-3">
            <div>
              <h3 className="text-base font-bold text-white">Top 5 Phim Doanh Thu Cao Nhất</h3>
              <p className="text-xs text-slate-400">Các tác phẩm đạt doanh số cao nhất trong kỳ đang chọn</p>
            </div>
            <span className="text-xs font-bold text-cyan-300">Bảng Xếp Hạng</span>
          </div>

          <div className="space-y-2.5">
            {topRevenueMovies.length > 0 ? (
              topRevenueMovies.map((m, idx) => (
                <div
                  key={m.movieId || idx}
                  onClick={() => onSelectMovie && onSelectMovie(m.movieId)}
                  className="flex items-center justify-between p-3 rounded-2xl bg-[var(--bg-surface)]/40 hover:bg-[var(--bg-surface)]/80 border border-slate-700/50 cursor-pointer transition-all group"
                >
                  <div className="flex items-center space-x-3 min-w-0">
                    <span
                      className={`w-6 h-6 rounded-lg text-xs font-bold flex items-center justify-center shrink-0 ${
                        idx === 0
                          ? 'bg-amber-500 text-slate-950 font-black'
                          : idx === 1
                          ? 'bg-slate-300 text-slate-950 font-black'
                          : idx === 2
                          ? 'bg-amber-700 text-white font-black'
                          : 'bg-[var(--bg-surface)] text-slate-400'
                      }`}
                    >
                      {idx + 1}
                    </span>
                    <img
                      src={m.poster || undefined}
                      alt={m.title}
                      className="w-9 h-12 rounded-lg object-cover shrink-0 border border-slate-700"
                      onError={(e) => {
                        e.target.src = 'https://images.unsplash.com/photo-1534447677768-be436bb09401?w=300&auto=format&fit=crop';
                      }}
                    />
                    <div className="min-w-0 flex-1">
                      <h4 className="text-xs font-bold text-white group-hover:text-cyan-300 transition-colors truncate">
                        {m.title}
                      </h4>
                      <p className="text-[10px] text-slate-400 mt-0.5">
                        <strong className="text-cyan-300">{formatNumber(m.tickets || 0)} vé đã bán</strong> •{' '}
                        {formatNumber(m.showtimesCount || 0)} suất ({formatPercent(m.occupancyRate || 0, 2)})
                      </p>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="text-xs font-bold text-emerald-400 block">{formatExactCurrency(m.revenue)}</span>
                    <span className="text-[10px] text-slate-500">Doanh thu thuần</span>
                  </div>
                </div>
              ))
            ) : (
              <div className="p-8 text-center text-xs text-slate-400">Chưa có số liệu phim trong kỳ này</div>
            )}
          </div>
        </div>

        {/* Hiệu suất theo Khung giờ chiếu & Suất chiếu sắp diễn ra (6 cols) */}
        <div className="lg:col-span-6 space-y-6">
          {/* Khung giờ cao điểm */}
          <div className="bg-[var(--bg-secondary)] border border-[var(--border-default)] rounded-3xl p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between border-b border-[var(--border-default)]/80 pb-3">
              <div>
                <h3 className="text-base font-bold text-white">Hiệu Suất Theo Khung Giờ Chiếu</h3>
                <p className="text-xs text-slate-400">{peakHours.length} nhóm phân tích suất chiếu, vé và doanh thu • Khung phân tích tách biệt khung tính giá vé</p>
              </div>
              <span className="text-xs font-bold text-amber-400">Ca chiếu</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {peakHours.map((slot) => (
                <div
                  key={slot.key || slot.slot}
                  className="bg-[var(--bg-surface)]/40 border border-slate-700/60 rounded-2xl p-3.5 flex items-center justify-between"
                >
                  <div>
                    <span className="text-xs font-bold text-white block">{slot.slot}</span>
                    <span className="text-[11px] text-slate-400 mt-0.5 block">
                      {formatNumber(slot.showtimesCount || 0)} suất • Lấp đầy {formatPercent(slot.occupancyRate || 0, 1)}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="text-sm font-black text-cyan-300 block">{formatNumber(slot.tickets)} vé</span>
                    <span className="text-[10px] text-emerald-400 font-semibold block">
                      {formatExactCurrency(slot.revenue)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Suất chiếu sắp diễn ra */}
          <div className="bg-[var(--bg-secondary)] border border-[var(--border-default)] rounded-3xl p-6 space-y-3.5 shadow-xl">
            <div className="flex items-center justify-between border-b border-[var(--border-default)]/80 pb-3">
              <h3 className="text-base font-bold text-white">Suất chiếu sắp bắt đầu · thời gian thực</h3>
              <span className="text-xs text-slate-400">Các suất tiếp theo tính từ thời điểm hiện tại.</span>
            </div>

            <div className="space-y-2">
              {upcomingShowtimes.length > 0 ? (
                upcomingShowtimes.slice(0, 4).map((st) => (
                  <div
                    key={st.id}
                    onClick={() => onSelectShowtime && onSelectShowtime(st.id)}
                    className="flex items-center justify-between p-2.5 rounded-xl bg-[var(--bg-surface)]/40 hover:bg-[var(--bg-surface)]/80 border border-slate-700/40 text-xs cursor-pointer transition-all"
                  >
                    <div className="flex items-center space-x-2.5 min-w-0">
                      <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
                      <div className="truncate">
                        <span className="font-bold text-white">{st.movieTitle}</span>
                        <span className="text-slate-400 ml-1.5 font-normal">({st.roomName})</span>
                      </div>
                    </div>
                    <span className="text-amber-400 font-semibold shrink-0 ml-2">
                      {new Date(st.startTime).toLocaleString('vi-VN', {
                        hour: '2-digit',
                        minute: '2-digit',
                        day: '2-digit',
                        month: '2-digit',
                      })}
                    </span>
                  </div>
                ))
              ) : (
                <div className="p-4 text-center text-xs text-slate-500">Không có suất chiếu sắp bắt đầu</div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* 4. HIỆU SUẤT THEO LOẠI PHÒNG (IMAX LASER / DOLBY ATMOS / GOLD CLASS) & 9 PHÒNG VẬT LÝ */}
      {roomOccupancyBreakdown.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Cột trái (4 cols): Cơ cấu theo 3 loại phòng */}
          <div className="lg:col-span-4 bg-[var(--bg-secondary)] border border-[var(--border-default)] rounded-3xl p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between border-b border-[var(--border-default)]/80 pb-3">
              <div>
                <h3 className="text-base font-bold text-white">Hiệu Suất Theo Loại Phòng</h3>
                <p className="text-xs text-slate-400">Tỷ trọng doanh thu & công suất 3 hạng phòng</p>
              </div>
              <span className="text-xs font-bold text-violet-400">3 Công nghệ</span>
            </div>

            <div className="space-y-3.5">
              {roomTypeBreakdown.map((rt) => {
                const style = ROOM_TYPE_COLORS[rt.roomType] || ROOM_TYPE_COLORS['IMAX Laser'];
                return (
                  <div
                    key={rt.roomType}
                    className="p-3.5 rounded-2xl bg-[var(--bg-surface)]/40 border border-slate-700/60 space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center space-x-2">
                        <span className={`text-xs font-bold px-2.5 py-0.5 rounded-lg border ${style.badge}`}>
                          {rt.roomType}
                        </span>
                        <span className="text-[11px] text-slate-400">
                          ({rt.roomsCount} phòng • {formatNumber(rt.physicalSeats)} ghế)
                        </span>
                      </div>
                      <strong className="text-xs font-black text-emerald-400">{rt.revenueFormatted}</strong>
                    </div>

                    <div className="grid grid-cols-3 gap-2 text-[11px] text-slate-300 pt-1">
                      <div>
                        <span className="text-slate-500 block">Suất chiếu</span>
                        <strong>{formatNumber(rt.showtimesCount)} suất</strong>
                      </div>
                      <div>
                        <span className="text-slate-500 block">Vé / Mở bán</span>
                        <strong>
                          {formatNumber(rt.soldSeats)} / {formatNumber(rt.totalSellableSeats)}
                        </strong>
                      </div>
                      <div className="text-right">
                        <span className="text-slate-500 block">Tỷ lệ lấp đầy</span>
                        <strong className={style.text}>{formatPercent(rt.occupancyRate, 2)}</strong>
                      </div>
                    </div>

                    <div className="h-1.5 bg-[var(--bg-surface)] rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-700 ${style.bar}`}
                        style={{ width: `${Math.min(100, Math.max(rt.soldSeats > 0 ? 4 : 0, rt.occupancyRate))}%` }}
                      ></div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Cột phải (8 cols): Bảng công suất 9 phòng chiếu vật lý */}
          <div className="lg:col-span-8 min-w-0 bg-[var(--bg-secondary)] border border-[var(--border-default)] rounded-3xl p-3 sm:p-4 space-y-4 shadow-xl">
            <div className="flex items-center justify-between border-b border-[var(--border-default)]/80 pb-3">
              <div>
                <h3 className="text-base font-bold text-white">Công Suất Phòng Chiếu Vật Lý</h3>
                <p className="text-xs text-slate-400">
                  Thống kê số suất chiếu, tổng sức chứa trong kỳ, ghế đã bán và doanh thu của từng phòng
                </p>
              </div>
              <span className="text-xs font-bold text-cyan-300">{physicalRoomsCount} phòng • {formatNumber(totalPhysicalSeats)} ghế</span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] text-left text-xs text-slate-300">
                <thead className="bg-[var(--bg-surface)]/80 text-slate-400 font-bold uppercase text-[10px] tracking-wider border-b border-slate-700">
                  <tr>
                    <th className="py-2.5 px-3 whitespace-nowrap">Phòng chiếu</th>
                    <th className="py-2.5 px-2 w-[58px] text-center whitespace-nowrap">Loại phòng</th>
                    <th className="py-2.5 px-2 text-center whitespace-nowrap">Ghế vật lý</th>
                    <th className="py-2.5 px-2 text-center whitespace-nowrap">Số suất</th>
                    <th className="py-2.5 px-1 text-center">Sức chứa kỳ</th>
                    <th className="py-2.5 px-1 text-center">Đã bán</th>
                    <th className="py-2.5 px-1 text-center">Chưa bán</th>
                    <th className="py-2.5 px-1 min-w-[52px]">Lấp đầy (%)</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">Doanh thu</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80 font-medium">
                  {roomOccupancyBreakdown.map((r) => {
                    const style = ROOM_TYPE_COLORS[r.roomType] || ROOM_TYPE_COLORS['IMAX Laser'];
                    const shortRoomType = getShortRoomTypeLabel(r.roomType);
                    return (
                      <tr key={r.roomId} className="hover:bg-[var(--bg-surface)]/40 transition-colors">
                        <td className="py-2.5 px-1 font-bold text-white whitespace-nowrap" title={r.roomName}>{r.roomNumber ? `Phòng ${String(r.roomNumber).padStart(2, '0')}` : r.roomName}</td>
                        <td className="py-2.5 px-2 w-[58px] text-center align-middle">
                          <span
                            className={`inline-flex items-center justify-center w-[52px] h-[22px] px-2.5 py-0.5 rounded-md border text-[10px] font-bold leading-none whitespace-nowrap ${style.badge}`}
                          >
                            {shortRoomType}
                          </span>
                        </td>
                        <td className="py-2.5 px-2 text-center text-slate-400">{r.physicalSeats}</td>
                        <td className="py-2.5 px-2 text-center font-bold text-slate-200">{formatNumber(r.showtimesCount)}</td>
                        <td className="py-2.5 px-2.5 text-center text-slate-300">{formatNumber(r.totalSellableSeats)}</td>
                        <td className="py-2.5 px-2.5 text-center font-bold text-cyan-300">{formatNumber(r.soldSeats)}</td>
                        <td className="py-2.5 px-2.5 text-center text-slate-400">{formatNumber(r.unsoldSeats)}</td>
                        <td className="py-2.5 px-3">
                          <div className="space-y-1">
                            <div className="flex items-center justify-between text-[10px]">
                              <span className={style.text}>{formatPercent(r.occupancyRate, 2)}</span>
                            </div>
                            <div className="h-1.5 bg-[var(--bg-surface)] rounded-full overflow-hidden">
                              <div
                                className={`h-full rounded-full ${style.bar}`}
                                style={{ width: `${Math.min(100, Math.max(r.soldSeats > 0 ? 5 : 0, r.occupancyRate))}%` }}
                              ></div>
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-bold text-emerald-400">{r.revenueFormatted}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default OverviewTab;
