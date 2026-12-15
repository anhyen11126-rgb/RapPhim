import { ChartNoAxesCombined, Film, Receipt, Wallet } from 'lucide-react';
import StatisticCard from '../components/StatisticCard';
import FinanceHint from '../components/FinanceHint';
import { formatNumber, formatPercent } from '../utils/statisticsFormatter';
import { currency, financeBasis, financeTone, percent, ProfitReconciliation } from './AnnualFinanceOverview';
import LiveFinanceChart from './LiveFinanceChart';

const periodDate = value => value?.split('-').reverse().join('/');

function RevenueRanking({ report, periodMovies, limit, loading, onInspectSales }) {
  const posters = new Map((periodMovies ?? []).map(movie => [movie.movieId, movie.poster]));
  const ranked = report?.revenueRanking?.[report.source] ?? [];

  return (
    <section className="min-w-0 space-y-3 rounded-2xl border border-[var(--border-default)] bg-[var(--bg-secondary)] p-4"
      aria-labelledby="overview-revenue-ranking">
      <h2 id="overview-revenue-ranking" className="font-semibold text-white">Top {limit} phim theo doanh thu bán thuần</h2>
      {loading ? <p role="status" className="text-sm text-slate-400">Đang tải xếp hạng…</p>
        : ranked.length === 0 ? <p className="text-sm text-slate-400">Chưa có doanh thu phim trong kỳ.</p>
          : <div className="overflow-x-auto">
            <table className="w-full min-w-[34rem] text-left text-sm">
              <thead className="text-xs text-slate-400">
                <tr>
                  <th scope="col" className="pb-2 pr-3">Hạng</th>
                  <th scope="col" className="pb-2 pr-3">Phim</th>
                  <th scope="col" className="pb-2 pr-3 text-right">Doanh thu theo ngày mua</th>
                  <th scope="col" className="w-1/5 pb-2 pr-3" title="Doanh thu thuần của phim chia cho tổng doanh thu thuần của tất cả phim trong phạm vi lọc">Đóng góp doanh thu (%)</th>
                  <th scope="col" className="pb-2 text-right">Lợi nhuận trước khấu hao</th>
                </tr>
              </thead>
              <tbody>
                {ranked.slice(0, limit).map((movie, index) => {
                  const poster = posters.get(movie.id);
                  const { share } = movie;
                  return <tr key={movie.id} className="border-t border-[var(--border-default)] tabular-nums">
                    <td className="py-2 pr-3 font-semibold text-cyan-300">{index + 1}</td>
                    <th scope="row" className="py-2 pr-3 font-medium text-white">
                      <div className="flex items-center gap-2.5">
                        <span className="grid h-10 w-7 shrink-0 place-items-center overflow-hidden rounded bg-slate-800">
                          {poster ? <img src={poster} alt="" loading="lazy" className="h-full w-full object-cover" />
                            : <Film aria-hidden="true" className="h-4 w-4 text-slate-400" />}
                        </span>
                        <button type="button" className="text-left hover:underline" onClick={() => onInspectSales(movie, report.period)}>
                          {movie.title}
                        </button>
                      </div>
                    </th>
                    <td className="whitespace-nowrap pr-3 text-right">
                      <button type="button" className="hover:underline" onClick={() => onInspectSales(movie, report.period)}
                        aria-label={`Xem suất đóng góp doanh thu của ${movie.title}`}>{currency(movie.revenue)}</button>
                    </td>
                    <td className="pr-3">
                      <div className="mb-1 text-xs text-slate-300">{percent(share)}</div>
                      <div aria-hidden="true" className="h-1.5 rounded-full bg-slate-800">
                        <div className="h-full rounded-full bg-cyan-400" style={{ width: `${(share ?? 0) * 100}%` }} />
                      </div>
                    </td>
                    <td className={`whitespace-nowrap text-right ${financeTone(movie.profit)}`}>{currency(movie.profit)}</td>
                  </tr>;
                })}
              </tbody>
            </table>
          </div>}
    </section>
  );
}

function FinanceCard({ title, amount, missingLabel, detail, icon: Icon, accent, valueColor, loading, topic }) {
  return (
    <article aria-busy={loading}
      className={`flex min-h-40 min-w-0 flex-col gap-4 rounded-2xl border bg-gradient-to-br p-4 shadow-lg sm:p-5 lg:min-h-44 lg:p-6 ${accent}`}>
      <div className="flex items-center gap-3">
        <span className="rounded-xl border border-white/10 bg-white/5 p-2 text-slate-200">
          <Icon aria-hidden="true" className="h-5 w-5" />
        </span>
        <h3 className="text-sm font-semibold text-slate-200">{title}<FinanceHint label={title} topic={topic} /></h3>
      </div>
      {loading ? (
        <span className="h-9 w-3/4 animate-pulse rounded-lg bg-white/10" aria-hidden="true" />
      ) : (
        <p className={`break-words font-black leading-tight tracking-tight tabular-nums ${amount == null ? 'text-xl lg:text-2xl' : 'text-2xl lg:text-4xl'} ${valueColor}`}>
          {amount == null ? missingLabel : currency(amount)}
        </p>
      )}
      {!loading && detail && <p className="mt-auto text-xs leading-relaxed text-slate-400">{detail}</p>}
    </article>
  );
}

export default function OverviewTab({ data, loading, error, onRetry, financeMode, periodFinance, filters, onInspectSales }) {
  const report = periodFinance.data;
  const summary = financeBasis(report?.summary, report?.source);
  const yearly = filters.timeRange === 'this_year';
  const days = report?.daily?.filter(row => row.date <= (report.timelineThrough ?? report.asOf)) ?? [];
  const hourly = filters.timeRange === 'custom' && !report?.live && report?.hourly;
  const chartRows = yearly ? (report?.monthly ?? []).filter(row => row.month <= (report.timelineThrough ?? report.asOf)?.slice(0, 7))
    .map(row => ({ ...row, date: row.month, dateLabel: 'T' + Number(row.month.slice(5)) })) : hourly || days;
  const live = yearly ? report?.yearLive : report?.live;
  const source = report?.source ?? financeMode;
  const planned = source === 'SIMULATED';
  const period = report?.period;
  const start = periodDate(period?.start);
  const end = periodDate(period?.end);
  const occupancy = data?.occupancy;
  const ops = data?.kpis;
  const cards = [
    ['Tổng doanh thu', summary?.revenue, 'Bán thuần vé và combo · Theo ngày mua', Wallet, 'border-cyan-500/25 from-cyan-500/10', 'text-cyan-200', 'revenue'],
    ['Tổng chi phí', summary?.cost ?? summary?.fixed, summary?.cost == null && summary?.fixed != null
      ? 'Chi phí cố định đã xác định' : source ? planned ? 'Chi phí dự toán' : 'Chi phí thực tế' : null, Receipt, 'border-fuchsia-500/25 from-fuchsia-500/10', 'text-fuchsia-200',
    summary?.cost == null && summary?.fixed != null ? 'fixed' : 'cost'],
    ['Lợi nhuận', summary?.profit, 'Khai thác trước khấu hao, trước thuế', ChartNoAxesCombined,
      'border-violet-500/30 from-violet-500/10', financeTone(summary?.profit), 'profit'],
  ];
  return <div className="space-y-5">
    <section aria-label="KPI tài chính" className="space-y-3">
      {start && <p className="text-xs text-slate-300">
        KPI kỳ báo cáo {start === end ? start : `${start} – ${end}`}
        {report.asOf && period.end > report.asOf && ` · Số liệu đến ${periodDate(report.asOf)}`}
        {source && ` · ${planned ? 'Doanh thu mô phỏng' : 'Doanh thu đã xác minh'}`}
      </p>}
      <div className="grid gap-4 sm:grid-cols-3">
        {cards.map(([title, amount, detail, icon, accent, valueColor, topic]) => <FinanceCard key={title} title={title} amount={amount}
          detail={detail} icon={icon} topic={topic} accent={accent + ' via-[var(--bg-secondary)] to-[var(--bg-secondary)]'}
          valueColor={valueColor} loading={periodFinance.loading} missingLabel="Chưa đủ dữ liệu" />)}
      </div>
      <ProfitReconciliation values={summary} />
    </section>
    {periodFinance.error && <p role="alert" className="text-[#F87171]">{periodFinance.error}</p>}
    <section className="space-y-3 rounded-2xl border border-[var(--border-default)] bg-[var(--bg-secondary)] p-4">
      <h2 className="font-semibold text-white">{yearly ? 'Kết quả kinh doanh năm ' + filters.year : filters.timeRange === 'custom' ? 'Kết quả kinh doanh ngày' : 'Kết quả kinh doanh theo ngày trong tháng'}</h2>
      <p className="text-xs text-slate-400">Lợi nhuận tạm tính trước khấu hao · Doanh thu khai thác theo ngày chiếu {currency(report?.completedRevenue?.[source])}</p>
      {chartRows.length > 0 ? <LiveFinanceChart key={JSON.stringify([period?.start, period?.end, filters.movieId, filters.roomId, filters.roomType])}
        days={chartRows} live={live} source={report.source} monthlyLine={yearly} />
        : report && <p className="text-sm text-slate-400">Chưa có ngày hoạt động trong kỳ đã chọn.</p>}
      {yearly && summary && <p className="text-xs text-slate-300">Tháng đã kết thúc · {summary.profitMonths} lời / {summary.lossMonths} lỗ / {summary.breakEvenMonths} hòa vốn</p>}
    </section>
    <RevenueRanking report={report} periodMovies={data?.periodMovies} limit={yearly ? 5 : 3} loading={periodFinance.loading} onInspectSales={onInspectSales} />
    <section aria-label="Chỉ số vận hành" className="space-y-3">
      <h2 className="font-semibold text-white">Chỉ số vận hành</h2>
      {error && <p role="alert" className="text-[#F87171]">{error} <button type="button" onClick={onRetry} className="underline">Thử lại</button></p>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatisticCard title="Vé giao dịch hợp lệ" value={data ? formatNumber(data.crossPeriodReconciliation?.transactionTicketsSoldInPeriod ?? 0) : '—'}
          icon="🎟️" loading={loading} />
        <StatisticCard title="Phim có lịch chiếu" value={ops?.distinctMovies?.formatted ?? '—'} icon="🎬" loading={loading} />
        <StatisticCard title="Suất chiếu hoạt động" value={ops?.totalShowtimes?.formatted ?? '—'} icon="⏱️" loading={loading} />
        <StatisticCard title="Công suất ghế" value={occupancy?.rate != null ? formatPercent(occupancy.rate, 2) : '—'}
          exactValue={occupancy ? `${formatNumber(occupancy.booked ?? 0)} / ${formatNumber(occupancy.totalSellable ?? 0)} ghế` : undefined}
          icon="🪑" loading={loading} />
      </div>
      {data?.cinemaCapacity?.missingSeatShowtimesCount > 0 && <p role="status" className="text-xs text-[#FBBF24]">
        {data.cinemaCapacity.missingSeatShowtimesCount} suất thiếu dữ liệu ghế.
      </p>}
    </section>
  </div>;
}
