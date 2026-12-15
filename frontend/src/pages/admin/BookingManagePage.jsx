import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { CalendarDays, ChevronDown, Eye, MoreVertical, Copy, FileSpreadsheet, RefreshCw, Search } from 'lucide-react';
import AdminSectionTabs from '../../components/admin/AdminSectionTabs';
import SidebarAdmin from '../../components/admin/SidebarAdmin';
import TopbarAdmin from '../../components/admin/TopbarAdmin';
import BookingDetailDrawer from './BookingDetailDrawer';
import StatisticsCalendar from './statistics/components/StatisticsCalendar';
import api from '../../services/api';
import { cinemaDate } from '../../utils/cinemaCalendar';
import { formatBookingDate, orderLabels, paymentLabels, paymentMethods } from './bookingDisplay';

const money = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });
const vnShortDt = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const fmtShort = (val) => (val && Number.isFinite(+new Date(val)) ? vnShortDt.format(new Date(val)).replace(',', '') : '—');

const datePeriods = [
  ['day', 'Theo ngày'],
  ['by_month', 'Theo tháng'],
  ['this_year', 'Theo năm'],
  ['', 'Tất cả thời gian'],
];
const roomGroups = ['IMAX Laser', 'Dolby Atmos', 'Gold Class'];
const filterClass = 'min-w-0 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-white';
const menuItemClass = 'w-full px-3 py-1.5 text-left hover:bg-slate-800 text-slate-200';

function bookingFilterParams(filters) {
  const { axis, period, customStart, year, month, movieIds, ...values } = filters;
  const params = Object.fromEntries(Object.entries(values).filter(([, value]) => value));
  if (movieIds !== null) params.movieIds = movieIds.length ? movieIds.join(',') : 'none';
  if (!period) return params;

  const yearLabel = String(year).padStart(4, '0');
  const monthLabel = yearLabel + '-' + String(month).padStart(2, '0');
  const monthEnd = new Date(0);
  monthEnd.setUTCFullYear(year, month, 0);
  const ranges = { day: [customStart, customStart],
    by_month: [monthLabel + '-01', monthEnd.toISOString().slice(0, 10)],
    this_year: [yearLabel + '-01-01', yearLabel + '-12-31'] };
  [params[axis + 'From'], params[axis + 'To']] = ranges[period];
  return params;
}

function BookingPeriodPicker({ filters, onChange }) {
  const [open, setOpen] = useState(false);
  const container = useRef(null);
  const trigger = useRef(null);
  const id = useId();
  const { period, year, month, customStart } = filters;
  useEffect(() => {
    if (!open) return;
    const closeOutside = event => { if (!container.current?.contains(event.target)) setOpen(false); };
    const escape = event => {
      if (event.key === 'Escape') { setOpen(false); trigger.current?.focus(); }
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  const label = { day: customStart.split('-').reverse().join('/'),
    by_month: `Tháng ${month}/${year}`, this_year: `Năm ${year}` }[period];
  const [dayYear, dayMonth] = customStart.split('-').map(Number);
  const calendarFilters = period === 'day' ? { ...filters, year: dayYear, month: dayMonth } : filters;
  return <div ref={container} className="flex min-w-0 flex-wrap gap-2 sm:flex-nowrap">
    <select aria-label="Kỳ lọc" value={period} className={filterClass}
      onChange={event => { setOpen(false); onChange({ period: event.target.value }); }}>
      {datePeriods.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
    </select>
    {period && <div className="relative min-w-0">
      <button ref={trigger} type="button" className={filterClass + ' inline-flex items-center gap-2'}
        aria-label={`Thời gian: ${label}`} aria-expanded={open} aria-controls={open ? id : undefined}
        onClick={() => setOpen(value => !value)}><CalendarDays size={15} aria-hidden="true" />{label}</button>
      {open && <StatisticsCalendar id={id} mode={period} filters={calendarFilters} onSelect={selection => {
        onChange({ year: selection.year, ...(selection.month && { month: selection.month }),
          ...(selection.date && { customStart: selection.date }) });
        setOpen(false);
        trigger.current?.focus();
      }} />}
    </div>}
  </div>;
}

function BookingMovieFilter({ movies, value, onChange, loading }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef(null);
  const selected = new Set(value ?? movies.map(movie => movie._id));
  const count = movies.filter(movie => selected.has(movie._id)).length;
  const label = value === null ? `Tất cả phim (${movies.length})`
    : count === 1 ? movies.find(movie => selected.has(movie._id)).title : `${count} phim đã chọn`;

  return (
    <div
      className="relative min-w-0"
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
      onKeyDown={event => {
        if (event.key !== 'Escape' || !open) return;
        setOpen(false);
        trigger.current.focus();
      }}
    >
      <button ref={trigger} type="button" aria-label={`Lọc phim: ${label}`}
        aria-expanded={open} aria-controls={open ? 'booking-movie-options' : undefined}
        className={`${filterClass} flex h-full w-full items-center justify-between gap-2 text-left`}
        onClick={() => setOpen(!open)}>
        <span className="truncate">{label}</span>
        <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0" />
      </button>
      {open && (
        <div id="booking-movie-options" role="group" aria-label="Danh sách phim"
          className="absolute inset-x-0 top-full z-30 mt-1 max-h-64 overflow-y-auto overscroll-contain rounded-lg border border-slate-700 bg-slate-900 py-1 shadow-xl">
          <div className="flex flex-wrap gap-1 border-b border-slate-700 px-2 pb-1">
            <button type="button" className="rounded px-1 text-cyan-200" onClick={() => onChange(null)}>Chọn tất cả</button>
            <button type="button" className="rounded px-1 text-slate-300" onClick={() => onChange([])}>Bỏ chọn tất cả</button>
          </div>
          {movies.map(movie => <label key={movie._id} className={`${menuItemClass} flex items-start gap-2 break-words`}>
            <input type="checkbox" checked={selected.has(movie._id)} onChange={event => {
              const next = new Set(movies.filter(item => selected.has(item._id)).map(item => item._id));
              if (event.target.checked) next.add(movie._id); else next.delete(movie._id);
              onChange([...next]);
            }} />{movie.title}
          </label>)}
          {!movies.length && <p role="status" className="px-3 py-2 text-slate-400">
            {loading ? 'Đang tải phim…' : 'Không có phim có đơn trong phạm vi này.'}
          </p>}
        </div>
      )}
    </div>
  );
}

function positionMenu(anchor, menu) {
  const rect = anchor.getBoundingClientRect();
  const { innerWidth, innerHeight } = window;
  const gap = 6;
  const below = innerHeight - rect.bottom - gap;
  const above = rect.top - gap;
  const opensUp = below < menu.scrollHeight && above > below;
  const height = Math.min(menu.scrollHeight + 2, Math.max(0, (opensUp ? above : below) - gap));
  menu.style.maxHeight = height + 'px';
  menu.style.top = (opensUp ? rect.top - gap - height : rect.bottom + gap) + 'px';
  const width = menu.offsetWidth;
  const left = rect.right + width + 2 * gap <= innerWidth ? rect.right + gap : rect.left - width - gap;
  menu.style.left = Math.max(gap, Math.min(left, innerWidth - width - gap)) + 'px';
}

const statusBadge = {
  PAID: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  PENDING: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  CANCELLED: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  EXCHANGED: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
};

export default function BookingManagePage() {
  const [filters, setFilters] = useState(() => {
    const customStart = cinemaDate();
    const [year, month] = customStart.split('-').map(Number);
    return {
      search: '',
      axis: 'booked',
      period: 'day',
      customStart, year, month,
      movieIds: null,
      roomId: '',
      roomType: '',
      status: '',
      paymentStatus: '',
    };
  });
  const queryParams = useMemo(() => bookingFilterParams(filters), [filters]);
  const [filterOptions, setFilterOptions] = useState({ rooms: [], roomTypes: [] });
  const movieOptionsKey = JSON.stringify(Object.fromEntries(Object.entries(queryParams).filter(([key]) => key !== 'movieIds')));
  const [page, setPage] = useState(1);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [copiedId, setCopiedId] = useState('');
  const [openMenu, setOpenMenu] = useState(null);
  const menuRef = useRef(null);
  const [detailId, setDetailId] = useState(null);
  const [detailResult, setDetailResult] = useState(null);
  const detail = detailResult?.id === detailId ? detailResult : null;

  useLayoutEffect(() => {
    if (!openMenu) return;
    const { anchor } = openMenu;
    const menu = menuRef.current;
    positionMenu(anchor, menu);
    const close = () => setOpenMenu(null);
    const onPointerDown = (event) => {
      if (!menu.contains(event.target) && !anchor.contains(event.target)) close();
    };
    const onKeyDown = (event) => {
      if (event.key !== 'Escape') return;
      close();
      anchor.focus({ preventScroll: true });
    };
    const onScroll = (event) => {
      if (!menu.contains(event.target)) close();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', close);
    };
  }, [openMenu]);

  useEffect(() => {
    if (!detailId) return;
    const controller = new AbortController();
    api.get(`/admin/bookings/${detailId}`, { signal: controller.signal })
      .then(({ data }) => {
        if (!controller.signal.aborted) setDetailResult({ id: detailId, booking: data });
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setDetailResult({ id: detailId, error: err?.response?.data?.message || 'Không tải được chi tiết đơn đặt vé.' });
        }
      });
    return () => controller.abort();
  }, [detailId]);

  useEffect(() => {
    api.get('/admin/bookings/filters', { params: { options: 'rooms' } }).then(({ data }) => {
      setFilterOptions({
        rooms: data.rooms || [],
        roomTypes: data.roomTypes || [],
      });
    }).catch(() => {});
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let timeout;
    const refresh = async (initial = false) => {
      try {
        if (initial) setLoading(true);
        const params = { ...queryParams, page };
        const { data } = await api.get('/admin/bookings', { params, signal: controller.signal });
        if (!controller.signal.aborted) {
          setResult({ ...data, queryParams, movieOptionsKey });
          setError('');
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(err?.response?.data?.message || 'Không tải được đơn đặt vé.');
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          timeout = setTimeout(refresh, 5000);
        }
      }
    };
    timeout = setTimeout(() => refresh(true), 200);
    return () => { clearTimeout(timeout); controller.abort(); };
  }, [queryParams, movieOptionsKey, page, retry]);

  const updateFilter = (key, value) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
    setPage(1);
  };

  const updateRoom = (value) => {
    const [kind, ...parts] = value.split(':');
    const selected = parts.join(':');
    setFilters((prev) => ({
      ...prev,
      roomId: kind === 'room' ? selected : '',
      roomType: kind === 'type' ? selected : '',
    }));
    setPage(1);
  };

  const handleCopy = (code) => {
    if (!code) return;
    navigator.clipboard?.writeText(code);
    setCopiedId(code);
    setTimeout(() => setCopiedId(''), 1500);
  };

  const handleOpenDetail = (id) => {
    setOpenMenu(null);
    setDetailResult(null);
    setDetailId(id);
  };

  const handleExport = async (singleId = '') => {
    const params = new URLSearchParams(singleId ? { id: singleId } : queryParams);
    const { data } = await api.get(`/admin/bookings/export?${params.toString()}`, { responseType: 'blob' });
    const url = URL.createObjectURL(data);
    const a = document.createElement('a');
    a.href = url;
    a.download = singleId ? `don-${singleId}.xlsx` : 'don-dat-ve.xlsx';
    a.click();
    URL.revokeObjectURL(url);
  };

  const scopedResult = result?.queryParams === queryParams ? result : null;
  const movieOptions = result?.movieOptionsKey === movieOptionsKey ? result.movies || [] : [];
  const stats = scopedResult?.stats;
  const bookings = scopedResult?.page === page ? scopedResult.bookings : [];
  const menuBooking = bookings.find((booking) => booking.id === openMenu?.id);
  const selectedRoom = filters.roomId ? `room:${filters.roomId}` : filters.roomType ? `type:${filters.roomType}` : '';
  const otherRoomTypes = filterOptions.roomTypes.filter((type) => !roomGroups.includes(type));
  const totalPages = Math.max(1, Math.ceil((scopedResult?.total || 0) / (scopedResult?.limit || 30)));

  return (
    <div className="flex min-h-screen bg-[var(--bg-main)] text-[var(--text-main)]">
      <SidebarAdmin />
      <div className="min-w-0 flex-1">
        <TopbarAdmin />
        <main className="space-y-5 p-4 sm:p-6">
          <AdminSectionTabs />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-bold text-white">Quản lý đơn đặt vé</h1>
              <p className="text-xs text-slate-400 mt-0.5">Theo dõi đơn hàng, đối soát doanh thu và xuất Excel</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setRetry((n) => n + 1)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-200 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Làm mới
              </button>
              <button
                type="button"
                onClick={() => handleExport()}
                disabled={loading || result?.queryParams !== queryParams}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-xs font-semibold text-emerald-300 cursor-pointer disabled:opacity-50"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" /> Xuất Excel
              </button>
              <Link to="/admin/concessions" className="px-3 py-2 text-xs text-cyan-300 hover:underline">Combo</Link>
              <Link to="/admin/promotions" className="px-3 py-2 text-xs text-cyan-300 hover:underline">Ưu đãi</Link>
            </div>
          </div>

          {/* Thẻ thống kê */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="rounded-xl border border-slate-800 bg-[#11152F]/80 p-3.5">
              <div className="text-[11px] text-slate-400">Tổng đơn</div>
              <div className="text-xl font-black text-white mt-1">{stats?.total ?? '—'}</div>
            </div>
            <div className="rounded-xl border border-emerald-500/25 bg-emerald-950/20 p-3.5">
              <div className="text-[11px] text-emerald-300">Đã thanh toán</div>
              <div className="text-xl font-black text-emerald-400 mt-1">{stats?.paid ?? '—'}</div>
            </div>
            <button type="button" aria-label="Lọc đơn đã hủy" aria-pressed={filters.status === 'CANCELLED'}
              onClick={() => updateFilter('status', filters.status === 'CANCELLED' ? '' : 'CANCELLED')}
              className="rounded-xl border border-rose-500/25 bg-rose-950/20 p-3.5 text-left hover:border-rose-400 aria-pressed:border-rose-400">
              <div className="text-[11px] text-rose-300">Đã hủy</div>
              <div className="text-xl font-black text-rose-400 mt-1">{stats?.cancelled ?? '—'}</div>
            </button>
            <div className="rounded-xl border border-cyan-500/25 bg-cyan-950/20 p-3.5">
              <div className="text-[11px] text-cyan-300">Doanh thu đã xác minh</div>
              <div className="text-lg font-black text-cyan-300 mt-1 font-mono">{stats ? money.format(stats.verifiedRevenue) : '—'}</div>
              <p className="mt-1 text-[10px] text-slate-400">Đơn đã thanh toán và được xác minh.</p>
            </div>
            <div className="rounded-xl border border-amber-500/25 bg-amber-950/20 p-3.5">
              <div className="text-[11px] text-amber-300">Doanh thu mô phỏng</div>
              <div className="text-lg font-black text-amber-300 mt-1 font-mono">{stats ? money.format(stats.simulatedRevenue) : '—'}</div>
              <p className="mt-1 text-[10px] text-slate-400">Đơn hợp lệ trong chế độ mô phỏng.</p>
            </div>
          </div>

          {/* Bộ lọc */}
          <div className="rounded-xl border border-slate-800 bg-[#11152F]/70 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
            <div className="relative lg:col-span-2">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={filters.search}
                onChange={(e) => updateFilter('search', e.target.value)}
                placeholder="Tìm mã vé, khách hàng, SĐT, email, phim..."
                className="w-full rounded-lg border border-slate-700 bg-slate-900 pl-8 pr-3 py-2 text-white focus:outline-none focus:border-cyan-400"
              />
            </div>
            <BookingMovieFilter movies={movieOptions} value={filters.movieIds}
              onChange={ids => updateFilter('movieIds', ids)} loading={loading} />
            <select aria-label="Nhóm hoặc phòng chiếu" value={selectedRoom} onChange={(e) => updateRoom(e.target.value)} className={filterClass}>
              <option value="">Tất cả phòng</option>
              {[...roomGroups, ...otherRoomTypes].map((type) => (
                <optgroup key={type} label={type}>
                  <option value={`type:${type}`}>Tất cả phòng {type}</option>
                  {filterOptions.rooms.filter((room) => room.roomType === type).map((room) => (
                    <option key={room._id} value={`room:${room._id}`}>{room.displayName || room.name}</option>
                  ))}
                </optgroup>
              ))}
              {filterOptions.rooms.filter((room) => !room.roomType).map((room) => (
                <option key={room._id} value={`room:${room._id}`}>{room.displayName || room.name}</option>
              ))}
            </select>

            <select aria-label="Lọc theo ngày" value={filters.axis} onChange={(e) => updateFilter('axis', e.target.value)} className={filterClass}>
              <option value="booked">Ngày đặt</option>
              <option value="show">Ngày chiếu</option>
              <option value="cancel">Ngày hủy</option>
            </select>
            <BookingPeriodPicker filters={filters} onChange={selection => {
              setFilters(previous => ({ ...previous, ...selection }));
              setPage(1);
            }} />
            <select aria-label="Trạng thái đơn" value={filters.status} onChange={(e) => updateFilter('status', e.target.value)} className={filterClass}>
              <option value="">Trạng thái đơn</option>
              {Object.entries(orderLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            {filters.axis === 'cancel' && filters.period && <p className="col-span-full text-slate-400">
              Đơn cũ thiếu ngày hủy có thể tra bằng Tất cả thời gian và trạng thái Đã hủy.
            </p>}
            <select aria-label="Trạng thái thanh toán" value={filters.paymentStatus} onChange={(e) => updateFilter('paymentStatus', e.target.value)} className={filterClass}>
              <option value="">Tất cả thanh toán</option>
              <option value="SIMULATED">Mô phỏng</option>
              <option value="VERIFIED">Thanh toán thật đã xác minh</option>
            </select>
          </div>

          {error ? (
            <p role="alert" className="text-rose-300 text-sm">{error}</p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-800 bg-[#11152F]/60" aria-busy={loading}>
              <table className="w-full min-w-[1100px] text-left text-xs">
                <thead className="bg-slate-900/90 text-slate-300 uppercase text-[11px]">
                  <tr>
                    <th className="p-3">STT</th>
                    <th className="p-3">Mã vé</th>
                    <th className="p-3">Khách hàng</th>
                    <th className="p-3">Phim</th>
                    <th className="p-3">Đặt vé (VN)</th>
                    <th className="p-3">Suất chiếu</th>
                    <th className="p-3">Phòng</th>
                    <th className="p-3">Ghế</th>
                    <th className="p-3 text-right">Tổng tiền</th>
                    <th className="p-3">Thanh toán</th>
                    <th className="p-3">Trạng thái</th>
                    <th className="p-3 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {bookings.map((b, idx) => {
                    const seats = b.seatCodes || [];
                    const shownSeats = seats.slice(0, 4);
                    const extraSeats = Math.max(0, seats.length - 4);
                    return (
                      <tr key={b.id} className="hover:bg-slate-800/30">
                        <td className="p-3 text-slate-400">{(page - 1) * (result?.limit || 30) + idx + 1}</td>
                        <td className="p-3">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-bold text-cyan-300">{b.bookingCode}</span>
                            <button
                              type="button"
                              onClick={() => handleCopy(b.bookingCode)}
                              className="p-1 rounded hover:bg-slate-700 text-slate-400 hover:text-white cursor-pointer"
                              title="Sao chép mã vé"
                            >
                              <Copy className="w-3 h-3" />
                            </button>
                            {copiedId === b.bookingCode && <span className="text-[10px] text-emerald-400">Đã chép</span>}
                          </div>
                        </td>
                        <td className="p-3">
                          <div className="font-semibold text-white">{b.customerName || '—'}</div>
                          <div className="text-[11px] text-slate-400">{b.customerPhone || b.customerEmail || '—'}</div>
                        </td>
                        <td className="p-3">
                          <div className="flex items-center gap-2">
                            {b.showtime?.movie?.poster && (
                              <img src={b.showtime.movie.poster} alt="" className="w-7 h-10 object-cover rounded border border-slate-700 shrink-0" />
                            )}
                            <span className="font-medium text-white line-clamp-2 max-w-[160px]">{b.showtime?.movie?.title || '—'}</span>
                          </div>
                        </td>
                        <td className="p-3 font-mono text-slate-300 whitespace-nowrap">{formatBookingDate(b.createdAt)}</td>
                        <td className="p-3 font-mono text-cyan-200 whitespace-nowrap">{fmtShort(b.showtime?.startTime)}</td>
                        <td className="p-3">
                          <div className="text-white font-medium">{b.showtime?.roomName || '—'}</div>
                          {b.showtime?.roomType && <div className="text-[10px] text-amber-300">{b.showtime.roomType}</div>}
                        </td>
                        <td className="p-3">
                          <div className="flex h-5 items-center gap-1 whitespace-nowrap">
                            {shownSeats.map((s) => (
                              <span key={s} className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] font-mono text-slate-200">{s}</span>
                            ))}
                            {extraSeats > 0 && (
                              <button type="button" onClick={() => handleOpenDetail(b.id)} aria-label={`Xem toàn bộ ${seats.length} ghế`} className="px-1.5 py-0.5 rounded bg-cyan-500/20 hover:bg-cyan-500/30 text-[10px] font-bold text-cyan-300 cursor-pointer">+{extraSeats}</button>
                            )}
                          </div>
                          <div className="text-[10px] text-slate-400 mt-0.5">{seats.length} ghế</div>
                        </td>
                        <td className="p-3 text-right font-mono font-bold text-white whitespace-nowrap">
                          {money.format(b.totalAmount || 0)}
                          {b.status === 'PAID' && ['VERIFIED','SIMULATED'].includes(b.paymentStatus) &&
                            b.salesNet != null && b.salesNet !== b.totalAmount &&
                            <div className="text-[10px] font-normal text-slate-400">Thuần: {money.format(b.salesNet)}</div>}
                        </td>
                        <td className="p-3">
                          <div className="text-slate-200">{paymentMethods[b.paymentMethod] || '—'}</div>
                          <div className="text-[10px] text-amber-300 whitespace-nowrap">{paymentLabels[b.paymentStatus] || '—'}</div>
                        </td>
                        <td className="p-3">
                          <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold whitespace-nowrap ${statusBadge[b.status] || 'bg-slate-800 text-slate-300 border-slate-700'}`}>
                            {orderLabels[b.status] || '—'}
                          </span>
                        </td>
                        <td className="p-3 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleOpenDetail(b.id)}
                              className="p-1.5 rounded-lg bg-slate-800 hover:bg-cyan-500/20 text-slate-300 hover:text-cyan-300 cursor-pointer"
                              title="Xem chi tiết"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={(event) => setOpenMenu(openMenu?.id === b.id ? null : { id: b.id, anchor: event.currentTarget })}
                              aria-expanded={openMenu?.id === b.id}
                              aria-controls={openMenu?.id === b.id ? 'booking-actions' : undefined}
                              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                              title="Thao tác khác"
                            >
                              <MoreVertical className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {!loading && bookings.length === 0 && (
                    <tr><td colSpan={12} className="p-8 text-center text-slate-400">Không có đơn đặt vé phù hợp bộ lọc.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          )}

          {/* Phân trang */}
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Trang {page} / {totalPages} • Tổng {result?.total || 0} đơn</span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-700 disabled:opacity-40 cursor-pointer"
              >
                Trước
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-700 disabled:opacity-40 cursor-pointer"
              >
                Sau
              </button>
            </div>
          </div>
        </main>
      </div>

      {menuBooking && createPortal(
        <div ref={menuRef} id="booking-actions" role="group" aria-label="Thao tác đơn đặt vé" className="fixed z-40 w-44 max-w-[calc(100vw-12px)] overflow-y-auto rounded-xl bg-[#11152F] border border-slate-700 shadow-xl py-1 text-xs">
          <button type="button" onClick={() => { handleCopy(menuBooking.bookingCode); setOpenMenu(null); }} className={menuItemClass}>Sao chép mã vé</button>
          <button type="button" onClick={() => handleOpenDetail(menuBooking.id)} className={menuItemClass}>Xem lịch sử giao dịch</button>
          <button type="button" onClick={() => { handleExport(menuBooking.id); setOpenMenu(null); }} className={menuItemClass}>Xuất đơn Excel</button>
        </div>,
        document.body,
      )}
      {detailId && <BookingDetailDrawer
        booking={detail?.booking}
        loading={!detail}
        error={detail?.error}
        onClose={() => setDetailId(null)}
        onCopy={handleCopy}
        onPrint={() => window.print()}
        onExportOne={(b) => handleExport(b.id)}
      />}
    </div>
  );
}
