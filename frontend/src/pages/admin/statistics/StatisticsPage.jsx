import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import SidebarAdmin from '../../../components/admin/SidebarAdmin';
import TopbarAdmin from '../../../components/admin/TopbarAdmin';
import StatisticsHeader from './components/StatisticsHeader';
import StatisticsFilter from './components/StatisticsFilter';
import ShowtimePicker from './components/ShowtimePicker';
import OverviewTab from './tabs/OverviewTab';
import AnnualFinanceOverview from './tabs/AnnualFinanceOverview';
import RevenueTab from './tabs/RevenueTab';
import MoviesTab from './tabs/MoviesTab';
import ShowtimesTab from './tabs/ShowtimesTab';
import MovieDetailDrawer from './drawers/MovieDetailDrawer';
import ShowtimeDetailDrawer from './drawers/ShowtimeDetailDrawer';
import statisticsApi from './services/statisticsApi';
import { formatExactCurrency } from './utils/statisticsFormatter';

const TABS = [
  { id: 'overview', label: 'Tổng hợp', icon: '📊' },
  { id: 'revenue', label: 'Doanh thu & Chi phí', icon: '💳' },
  { id: 'efficiency', label: 'Hiệu suất', icon: '🎬' },
];

const roomsForMovie = (catalog, movieId) => {
  const ids = new Set(catalog.showtimes.filter(slot => movieId === 'ALL' || slot.movieId === movieId).map(slot => slot.roomId));
  return catalog.rooms.filter(room => ids.has(room.id));
};

const roomsForFilter = (catalog, movieId) => {
  const ids = new Set(catalog.movies.filter(movie => movieId === 'ALL' || movie.id === movieId)
    .flatMap(movie => movie.roomIds ?? []));
  return catalog.rooms.filter(room => ids.has(room.id));
};

const showtimesForFilters = (catalog, filters) => {
  const roomIds = new Set(roomsForMovie(catalog, filters.movieId)
    .filter(room => (filters.roomId === 'ALL' || room.id === filters.roomId)
      && (filters.roomType === 'ALL' || room.roomType === filters.roomType)).map(room => room.id));
  return catalog.showtimes.filter(slot => roomIds.has(slot.roomId)
    && (filters.movieId === 'ALL' || slot.movieId === filters.movieId));
};

const periodKeyFor = ({ timeRange, month, quarter, year, customStart, customEnd }) =>
  JSON.stringify([timeRange, month, quarter, year, customStart, customEnd]);
const efficiencyScopeFor = ({ movieId, roomId, roomType }, periodKey) =>
  JSON.stringify([periodKey, movieId, roomId, roomType]);

function normalizeFilters(filters, catalog) {
  const movieId = catalog.movies.some(movie => movie.id === filters.movieId) ? filters.movieId : 'ALL';
  const rooms = roomsForFilter(catalog, movieId);
  const roomId = rooms.some(room => room.id === filters.roomId) ? filters.roomId : 'ALL';
  const roomType = rooms.some(room => room.roomType === filters.roomType) ? filters.roomType : 'ALL';
  if (movieId === filters.movieId && roomId === filters.roomId && roomType === filters.roomType) return filters;
  return { ...filters, movieId, roomId, roomType, page: 1 };
}

const StatisticsPage = () => {
  const navigate = useNavigate();
  // Tab hiện tại
  const [activeTab, setActiveTab] = useState('overview');
  const [efficiency, setEfficiency] = useState('movies');
  const [efficiencySelection, setEfficiencySelection] = useState(null);
  const activeReport = activeTab === 'efficiency' ? efficiency : activeTab;

  const [filters, setFilters] = useState(() => {
    const parts = new Intl.DateTimeFormat('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: 'numeric',
    }).formatToParts(new Date());
    const rawMonth = Number(parts.find((part) => part.type === 'month').value);
    const rawYear = Number(parts.find((part) => part.type === 'year').value);
    return {
      timeRange: 'by_month',
      month: rawMonth,
      quarter: Math.ceil(rawMonth / 3),
      year: rawYear,
      customStart: '',
      customEnd: '',
      movieId: 'ALL',
      roomId: 'ALL',
      roomType: 'ALL',
      sortBy: 'ticketsSold',
      sortOrder: 'desc',
      status: 'ALL',
      page: 1,
    };
  });

  // Dữ liệu cho các Tabs chính
  const [financeMode, setFinanceMode] = useState(null);
  const [overviewData, setOverviewData] = useState(null);
  const [revenueData, setRevenueData] = useState(null);
  const [moviesData, setMoviesData] = useState(null);
  const [showtimesData, setShowtimesData] = useState(null);

  const [catalog, setCatalog] = useState({ movies: [], rooms: [], showtimes: [] });
  const [catalogError, setCatalogError] = useState('');
  const [catalogRevision, setCatalogRevision] = useState(0);
  const { timeRange, month, quarter, year, customStart, customEnd } = filters;
  const periodKey = periodKeyFor(filters);
  const [loadedPeriod, setLoadedPeriod] = useState('');
  const catalogReady = loadedPeriod === periodKey;
  const moviesList = catalogReady ? catalog.movies : catalog.movies.filter(movie => movie.id === filters.movieId);
  const roomsList = catalogReady ? roomsForFilter(catalog, filters.movieId) : [];
  const scopeKey = efficiencyScopeFor(filters, periodKey);
  const selection = efficiencySelection?.scopeKey === scopeKey ? efficiencySelection : null;
  const efficiencyFilters = useMemo(() => {
    if (!selection || !catalogReady) return filters;
    const candidate = { ...filters, movieId: selection.movieId };
    const options = showtimesForFilters(catalog, candidate);
    if (selection.showtimeId !== 'ALL') {
      return options.some(slot => slot.id === selection.showtimeId)
        ? { ...candidate, showtimeId: selection.showtimeId } : filters;
    }
    return selection.movieId === 'ALL' || options.length ? candidate : filters;
  }, [selection, catalogReady, catalog, filters]);
  const reportFilters = activeTab === 'efficiency' ? efficiencyFilters : filters;
  const showtimeOptions = activeTab === 'efficiency' && catalogReady ? showtimesForFilters(catalog, efficiencyFilters) : [];

  const requestControllerRef = useRef(null);
  const requestSeqRef = useRef(0);

  const requestKey = JSON.stringify([activeReport, reportFilters]);
  const [settledKey, setSettledKey] = useState('');
  const [loadError, setLoadError] = useState('');
  const [retryConnection, setRetryConnection] = useState(false);
  const [loading, setLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [lastUpdated, setLastUpdated] = useState('');
  const [notification, setNotification] = useState('');

  // Trạng thái Drawers xem chi tiết
  const [selectedMovieId, setSelectedMovieId] = useState(null);
  const [selectedShowtimeId, setSelectedShowtimeId] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    setCatalogError('');
    statisticsApi.getFilterMovies({ timeRange, month, quarter, year, customStart, customEnd, includeMovieRooms: true }, controller.signal)
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        const next = data.data;
        if (![next?.movies, next?.rooms, next?.showtimes].every(Array.isArray)) throw new Error('Invalid filter catalog');
        setCatalog(next);
        setFilters(current => normalizeFilters(current, next));
        setLoadedPeriod(periodKey);
      })
      .catch(() => {
        if (!controller.signal.aborted) setCatalogError('Không tải được danh mục phim và phòng trong kỳ.');
      });
    return () => controller.abort();
  }, [timeRange, month, quarter, year, customStart, customEnd, periodKey, catalogRevision]);

  // 2. Nạp dữ liệu theo Tab và Bộ lọc đang kích hoạt (Chống race-condition bằng requestSeqRef + AbortController)
  const fetchTabData = useCallback(
    async (isManualRefresh = false) => {
      if (!catalogReady) return;
      requestControllerRef.current?.abort();
      const controller = new AbortController();
      requestControllerRef.current = controller;
      const mySeq = ++requestSeqRef.current;

      setLoadError('');
      setRetryConnection(false);
      if (!isManualRefresh) {
        setOverviewData(null);
        setRevenueData(null);
        setMoviesData(null);
        setShowtimesData(null);
      }
      try {
        if (isManualRefresh) setIsRefreshing(true);
        else setLoading(true);

        const reports = {
          overview: [statisticsApi.getOverview, setOverviewData],
          revenue: [statisticsApi.getRevenue, setRevenueData],
          movies: [statisticsApi.getMovies, setMoviesData],
          showtimes: [statisticsApi.getShowtimes, setShowtimesData],
        };
        const [loadReport, setReport] = reports[activeReport];
        const response = await loadReport(reportFilters, controller.signal);
        if (controller.signal.aborted || mySeq !== requestSeqRef.current) return;
        if (!response.data?.data) throw new Error('Thiếu dữ liệu báo cáo');
        const report = response.data.data;
        setReport(report);
        if (report.finance?.mode) setFinanceMode(report.finance.mode);
        const now = new Date();
        setLastUpdated(
          now.toLocaleTimeString('vi-VN', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          })
        );
      } catch (err) {
        if (
          !controller.signal.aborted &&
          mySeq === requestSeqRef.current &&
          err?.name !== 'CanceledError' &&
          err?.code !== 'ERR_CANCELED'
        ) {
          if (err?.response?.status === 401) {
            navigate('/login', {
              replace: true,
              state: { from: '/admin/statistics', adminRequired: true, message: err.response.data?.message },
            });
            return;
          }
          const disconnected = err?.code === 'ERR_NETWORK';
          setRetryConnection(disconnected);
          const msg =
            err?.response?.data?.message ||
            'Không tải được báo cáo từ máy chủ thống kê. Vui lòng kiểm tra kết nối và thử lại.';
          setLoadError(msg);
        }
      } finally {
        if (!controller.signal.aborted && mySeq === requestSeqRef.current) {
          setSettledKey(requestKey);
          setLoading(false);
          setIsRefreshing(false);
        }
      }
    },
    [activeReport, catalogReady, reportFilters, navigate, requestKey]
  );

  const refreshReports = useCallback(() => {
    setCatalogRevision(value => value + 1);
    fetchTabData(true);
  }, [fetchTabData]);

  useEffect(() => {
    if (!retryConnection || loading || isRefreshing) return;
    const timer = window.setTimeout(refreshReports, 5000);
    return () => window.clearTimeout(timer);
  }, [retryConnection, loading, isRefreshing, refreshReports]);

  useEffect(() => {
    fetchTabData();
    return () => requestControllerRef.current?.abort();
  }, [fetchTabData]);

  useEffect(() => {
    if (activeReport !== 'overview' && activeReport !== 'revenue') return;

    // The API groups booking dates by the Vietnam calendar (UTC+07:00).
    const dayMs = 86_400_000;
    const vietnamClock = () => Date.now() + 7 * 3_600_000;
    let observedDay = Math.floor(vietnamClock() / dayMs);
    let timeout;
    const checkDay = () => {
      clearTimeout(timeout);
      const now = vietnamClock();
      const day = Math.floor(now / dayMs);
      if (day !== observedDay) {
        observedDay = day;
        fetchTabData(true);
      }
      timeout = setTimeout(checkDay, (day + 1) * dayMs - now + 50);
    };
    checkDay();
    document.addEventListener('visibilitychange', checkDay);
    return () => {
      clearTimeout(timeout);
      document.removeEventListener('visibilitychange', checkDay);
    };
  }, [activeReport, fetchTabData]);

  // Xử lý xuất báo cáo CSV / Excel
  const handleExportReport = async (exportType = 'revenue') => {
    if (!catalogReady) return;
    try {
      setIsExporting(true);
      const exportFilters = activeTab === 'efficiency' && ['movies', 'showtimes'].includes(exportType)
        ? efficiencyFilters : filters;
      const res = await statisticsApi.exportReport(exportType, exportFilters);
      const blob = new Blob([res.data], { type: 'text/csv;charset=utf-8;' });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute(
        'download',
        `Bao_Cao_${exportType.toUpperCase()}_${new Date().toISOString().slice(0, 10)}.csv`
      );
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);

      setNotification(`✓ Xuất file báo cáo ${exportType.toUpperCase()} thành công!`);
      setTimeout(() => setNotification(''), 4000);
    } catch (err) {
      console.error('Lỗi xuất file báo cáo:', err);
      setNotification('✕ Không thể xuất báo cáo. Vui lòng thử lại sau.');
      setTimeout(() => setNotification(''), 4000);
    } finally {
      setIsExporting(false);
    }
  };

  const currentRequest = settledKey === requestKey;
  const finance = currentRequest && activeTab === 'revenue' ? revenueData?.finance : null;
  const visibleLoading = !catalogReady ? !catalogError : loading || !currentRequest;
  const visibleError = !catalogReady ? catalogError : currentRequest ? loadError : '';
  const currentSortValue = `${filters.sortBy || 'ticketsSold'}:${filters.sortOrder || 'desc'}`;
  const setFinanceYear = year => setFilters(current=>({...current,year,timeRange:'this_year',page:1}));

  return (
    <div className="flex overflow-x-clip bg-[var(--bg-main)] min-h-screen text-slate-200 font-sans">
      {/* Sidebar Admin bên trái */}
      <SidebarAdmin />

      {/* Vùng nội dung chính */}
      <div className="flex-1 flex flex-col min-w-0">
        <TopbarAdmin />

        <main className="min-w-0 p-4 sm:p-6 lg:p-8 space-y-6 max-w-[1720px] mx-auto w-full">
          {/* 1. Header Trang Thống Kê & Báo Cáo */}
          <StatisticsHeader
            lastUpdated={lastUpdated}
            hasError={Boolean(loadError)}
            onRefresh={refreshReports}
            onExport={handleExportReport}
            isRefreshing={isRefreshing}
            isExporting={isExporting || !catalogReady || visibleLoading}
            activeTab={activeTab}
          />

          {/* Thông báo thao tác xuất file nếu có */}
          {notification && (
            <div className="p-3 bg-[var(--bg-secondary)] border border-slate-700 rounded-2xl text-xs font-semibold text-emerald-300 shadow-lg animate-fadeIn flex items-center justify-between">
              <span>{notification}</span>
              <button onClick={() => setNotification('')} className="text-slate-400 hover:text-white cursor-pointer">
                ✕
              </button>
            </div>
          )}

          {/* 2. Global Filter Bar dùng chung: Thời gian, Phim trong kỳ, Loại phòng, Phòng vật lý */}
          <StatisticsFilter
            filters={filters}
            onChange={(newFilters) => {
              const nextPeriod = periodKeyFor(newFilters);
              if (efficiencyScopeFor(newFilters, nextPeriod) !== scopeKey) {
                setEfficiencySelection(null);
              }
              setSelectedMovieId(null);
              setSelectedShowtimeId(null);
              setFilters(nextPeriod === periodKey && catalogReady
                ? normalizeFilters(newFilters, catalog) : newFilters);
            }}
            movies={moviesList}
            rooms={roomsList}
            catalogRooms={catalogReady ? catalog.rooms : []}
            catalogError={catalogError}
            allowQuarter={activeTab !== 'efficiency'}
          />

          {/* Điều hướng báo cáo */}
          <div className="flex items-center gap-2 border-b border-[var(--border-default)] pb-3 overflow-x-auto scrollbar-thin scrollbar-thumb-slate-800">
            {TABS.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    if (tab.id === 'efficiency' && timeRange === 'by_quarter') {
                      setFilters(current => ({ ...current, timeRange: 'by_month', month: current.quarter * 3 - 2, page: 1 }));
                    }
                    setActiveTab(tab.id);
                  }}
                  className={`flex items-center space-x-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-all whitespace-nowrap cursor-pointer ${
                    isActive
                      ? 'cinema-action text-white shadow-lg shadow-violet-700/30 ring-1 ring-[var(--violet)]'
                      : 'bg-[var(--bg-secondary)] text-slate-400 hover:text-white hover:bg-[var(--bg-surface)] border border-[var(--border-default)]'
                  }`}
                >
                  <span className="text-base">{tab.icon}</span>
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {finance && (
            <div className="grid gap-3" aria-label="Đối chiếu tài chính">
              {(finance.mode === 'SIMULATED'
                ? [['Mô phỏng · SIMULATED', 'Chi phí dự kiến', finance.simulated]]
                : [['Thực tế · VERIFIED', 'Chi phí thực tế', finance.actual]]).map(([source, costLabel, values]) => (
                <section key={source} aria-label={source} className="rounded-2xl border border-[var(--border-default)] bg-[var(--bg-secondary)] p-4">
                  <h3 className="mb-2 text-sm font-bold text-white">{source}</h3>
                  <dl className="grid grid-cols-3 gap-2 text-xs">
                    <div><dt className="text-slate-400">Doanh thu</dt><dd>{formatExactCurrency(values.revenue)}</dd></div>
                    <div><dt className="text-slate-400">{costLabel}</dt><dd>{values.cost == null ? 'Chưa ghi nhận' : formatExactCurrency(values.cost)}</dd></div>
                    <div><dt className="text-slate-400">Lợi nhuận tạm tính</dt><dd>{values.profit == null ? 'Chưa xác định' : formatExactCurrency(values.profit)}</dd></div>
                  </dl>
                </section>
              ))}
              <p className="text-xs text-slate-400 sm:col-span-2">
                Lợi nhuận tạm tính dựa trên chi phí của nguồn đang áp dụng trong kỳ. Chưa có chỉ số lợi nhuận ròng.
              </p>
            </div>
          )}

          {/* 4. Nội dung chi tiết của Tab đang chọn */}
          <div className="min-w-0 transition-all duration-300">
            {activeTab === 'overview' && (
              <div className="mb-6"><AnnualFinanceOverview filters={filters} revision={catalogRevision}
                onYear={setFinanceYear} financeMode={financeMode}/></div>
            )}
            {activeTab === 'overview' && (
              <OverviewTab
                data={currentRequest ? overviewData : null}
                loading={visibleLoading}
                error={visibleError}
                onRetry={refreshReports}
                onSelectMovie={(id) => setSelectedMovieId(id)}
                onSelectShowtime={(id) => setSelectedShowtimeId(id)}
                onOpenExpenseManager={() => setActiveTab('revenue')}
                financeMode={financeMode}
              />
            )}

            {activeTab === 'revenue' && (
              <RevenueTab
                key={financeMode}
                data={currentRequest ? revenueData : null}
                loading={visibleLoading}
                error={visibleError}
                onRetry={refreshReports}
                filters={filters}
                onFinanceYear={setFinanceYear}
                financeMode={financeMode}
                moviesList={moviesList}
                roomsList={roomsList}
                refreshRevision={catalogRevision}
                onSelectMovie={(id) => setSelectedMovieId(id)}
                onExpenseMutated={() => fetchTabData(true)}
              />
            )}

            {activeTab === 'efficiency' && (
              <div className="mb-4 flex flex-wrap items-end gap-2">
                {[
                  ['movies', 'Hiệu suất Phim & Lợi nhuận'],
                  ['showtimes', 'Chi tiết Suất chiếu & Ghế'],
                ].map(([key, label]) => (
                  <button
                    type="button"
                    key={key}
                    aria-pressed={efficiency === key}
                    onClick={() => {
                      setEfficiency(key);
                      setFilters((current) => ({ ...current, page: 1, search: '' }));
                    }}
                    className="rounded-xl border border-slate-700 px-3.5 py-2 text-xs sm:text-sm font-bold cursor-pointer transition-all aria-pressed:border-cyan-400 aria-pressed:bg-cyan-500/10 aria-pressed:text-cyan-300"
                  >
                    {label}
                  </button>
                ))}
                <div className="statistics-filter-field w-full sm:w-64">
                  <span>Suất chiếu</span>
                  <ShowtimePicker filters={efficiencyFilters} showtimes={showtimeOptions} movies={moviesList}
                    rooms={catalogReady ? catalog.rooms : []}
                    onChange={(movieId, showtimeId) => {
                      setSelectedMovieId(null);
                      setSelectedShowtimeId(null);
                      setEfficiencySelection({ scopeKey, movieId, showtimeId });
                      setFilters(current => ({ ...current, page: 1, search: '' }));
                    }} />
                </div>
              </div>
            )}

            {activeReport === 'movies' && (
              <MoviesTab
                moviesData={currentRequest ? moviesData : null}
                loading={visibleLoading}
                error={visibleError}
                onRetry={refreshReports}
                onSelectMovie={(id) => setSelectedMovieId(id)}
                onPageChange={(p) => setFilters({ ...filters, page: p })}
                onSearch={(term) => setFilters({ ...filters, search: term, page: 1 })}
                currentSort={currentSortValue}
                onSortChange={(sortBy, sortOrder) =>
                  setFilters({ ...filters, sortBy, sortOrder, page: 1 })
                }
              />
            )}

            {activeReport === 'showtimes' && (
              <ShowtimesTab
                showtimesData={currentRequest ? showtimesData : null}
                loading={visibleLoading}
                error={visibleError}
                onRetry={refreshReports}
                onSelectShowtime={(id) => setSelectedShowtimeId(id)}
                onPageChange={(p) => setFilters({ ...filters, page: p })}
                onSearch={(term) => setFilters({ ...filters, search: term, page: 1 })}
                currentStatus={filters.status || 'ALL'}
                onStatusFilter={(st) => setFilters({ ...filters, status: st, page: 1 })}
              />
            )}
          </div>
        </main>
      </div>

      {/* Slide-out Drawer: Chi tiết phim khi Admin click */}
      {selectedMovieId && (
        <MovieDetailDrawer
          movieId={selectedMovieId}
          filters={reportFilters}
          onClose={() => setSelectedMovieId(null)}
          onSelectShowtime={(stId) => setSelectedShowtimeId(stId)}
        />
      )}

      {/* Slide-out Drawer: Chi tiết suất chiếu & Sơ đồ 88 ghế thực tế khi Admin click */}
      {selectedShowtimeId && (
        <ShowtimeDetailDrawer
          showtimeId={selectedShowtimeId}
          onClose={() => setSelectedShowtimeId(null)}
        />
      )}
    </div>
  );
};

export default StatisticsPage;
