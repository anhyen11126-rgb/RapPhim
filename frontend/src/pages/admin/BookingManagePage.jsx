import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Eye, MoreVertical, Copy, FileSpreadsheet, RefreshCw, Search } from 'lucide-react';
import AdminSectionTabs from '../../components/admin/AdminSectionTabs';
import SidebarAdmin from '../../components/admin/SidebarAdmin';
import TopbarAdmin from '../../components/admin/TopbarAdmin';
import BookingDetailDrawer from './BookingDetailDrawer';
import api from '../../services/api';

const money = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });
const vnDateTime = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});
const vnShortDt = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const fmtDt = (val) => (val && Number.isFinite(+new Date(val)) ? vnDateTime.format(new Date(val)).replace(',', '') : '—');
const fmtShort = (val) => (val && Number.isFinite(+new Date(val)) ? vnShortDt.format(new Date(val)).replace(',', '') : '—');

const paymentLabels = {
  SIMULATED: 'Mô phỏng',
  VERIFIED: 'Đã xác minh',
  SANDBOX: 'Sandbox',
  PENDING: 'Chờ thanh toán',
  FAILED: 'Thất bại',
  LEGACY_UNVERIFIED: 'Chưa đối soát',
};

const statusBadge = {
  PAID: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  PENDING: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  CANCELLED: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  EXCHANGED: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
};

export default function BookingManagePage() {
  const [filters, setFilters] = useState({
    search: '',
    bookedFrom: '',
    bookedTo: '',
    showFrom: '',
    showTo: '',
    movieId: '',
    roomId: '',
    roomType: '',
    status: '',
    paymentStatus: '',
  });
  const [filterOptions, setFilterOptions] = useState({ movies: [], rooms: [], roomTypes: [] });
  const [page, setPage] = useState(1);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [copiedId, setCopiedId] = useState('');
  const [openMenuId, setOpenMenuId] = useState('');
  const [drawerBooking, setDrawerBooking] = useState(null);
  const [drawerLoading, setDrawerLoading] = useState(false);

  useEffect(() => {
    api.get('/admin/bookings/filters').then(({ data }) => {
      setFilterOptions({
        movies: data.movies || [],
        rooms: data.rooms || [],
        roomTypes: data.roomTypes || [],
      });
    }).catch(() => {});
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(async () => {
      try {
        setLoading(true);
        const params = { page };
        Object.entries(filters).forEach(([k, v]) => {
          if (v) params[k] = v;
        });
        const { data } = await api.get('/admin/bookings', { params, signal: controller.signal });
        if (!controller.signal.aborted) {
          setResult(data);
          setError('');
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(err?.response?.data?.message || 'Không tải được đơn đặt vé.');
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 200);
    return () => { clearTimeout(timeout); controller.abort(); };
  }, [filters, page, retry]);

  const updateFilter = (key, value) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
    setPage(1);
  };

  const handleCopy = (code) => {
    if (!code) return;
    navigator.clipboard?.writeText(code);
    setCopiedId(code);
    setTimeout(() => setCopiedId(''), 1500);
  };

  const handleOpenDetail = async (id) => {
    setOpenMenuId('');
    setDrawerLoading(true);
    setDrawerBooking({});
    try {
      const { data } = await api.get(`/admin/bookings/${id}`);
      setDrawerBooking(data);
    } catch {
      setDrawerBooking(null);
    } finally {
      setDrawerLoading(false);
    }
  };

  const handleExport = async (singleId = '') => {
    const params = new URLSearchParams();
    if (singleId) {
      params.set('id', singleId);
    } else {
      Object.entries(filters).forEach(([k, v]) => {
        if (v) params.set(k, v);
      });
    }
    const { data } = await api.get(`/admin/bookings/export?${params.toString()}`, { responseType: 'blob' });
    const url = URL.createObjectURL(data);
    const a = document.createElement('a');
    a.href = url;
    a.download = singleId ? `don-${singleId}.xlsx` : 'don-dat-ve.xlsx';
    a.click();
    URL.revokeObjectURL(url);
  };

  const stats = result?.stats || { total: 0, paid: 0, cancelled: 0, verifiedRevenue: 0, simulatedRevenue: 0 };
  const bookings = result?.bookings || [];
  const totalPages = Math.max(1, Math.ceil((result?.total || 0) / (result?.limit || 30)));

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
              <p className="text-xs text-slate-400 mt-0.5">Theo dõi đơn hàng, đối soát doanh thu VERIFIED / SIMULATED và xuất Excel</p>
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
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-xs font-semibold text-emerald-300 cursor-pointer"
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
              <div className="text-xl font-black text-white mt-1">{stats.total}</div>
            </div>
            <div className="rounded-xl border border-emerald-500/25 bg-emerald-950/20 p-3.5">
              <div className="text-[11px] text-emerald-300">Đã thanh toán</div>
              <div className="text-xl font-black text-emerald-400 mt-1">{stats.paid}</div>
            </div>
            <div className="rounded-xl border border-rose-500/25 bg-rose-950/20 p-3.5">
              <div className="text-[11px] text-rose-300">Đã hủy</div>
              <div className="text-xl font-black text-rose-400 mt-1">{stats.cancelled}</div>
            </div>
            <div className="rounded-xl border border-cyan-500/25 bg-cyan-950/20 p-3.5">
              <div className="text-[11px] text-cyan-300">Doanh thu VERIFIED</div>
              <div className="text-lg font-black text-cyan-300 mt-1 font-mono">{money.format(stats.verifiedRevenue || 0)}</div>
            </div>
            <div className="rounded-xl border border-amber-500/25 bg-amber-950/20 p-3.5">
              <div className="text-[11px] text-amber-300">Doanh thu SIMULATED</div>
              <div className="text-lg font-black text-amber-300 mt-1 font-mono">{money.format(stats.simulatedRevenue || 0)}</div>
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
            <select value={filters.movieId} onChange={(e) => updateFilter('movieId', e.target.value)} className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-white">
              <option value="">Tất cả phim</option>
              {filterOptions.movies.map((m) => <option key={m._id} value={m._id}>{m.title}</option>)}
            </select>
            <select value={filters.roomId} onChange={(e) => updateFilter('roomId', e.target.value)} className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-white">
              <option value="">Tất cả phòng</option>
              {filterOptions.rooms.map((r) => <option key={r._id} value={r._id}>{r.name}</option>)}
            </select>
            <select value={filters.roomType} onChange={(e) => updateFilter('roomType', e.target.value)} className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-white">
              <option value="">Tất cả loại phòng</option>
              {filterOptions.roomTypes.map((rt) => <option key={rt} value={rt}>{rt}</option>)}
            </select>

            <input type="date" value={filters.bookedFrom} onChange={(e) => updateFilter('bookedFrom', e.target.value)} title="Đặt từ ngày" className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-white" />
            <input type="date" value={filters.bookedTo} onChange={(e) => updateFilter('bookedTo', e.target.value)} title="Đặt đến ngày" className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-white" />
            <input type="date" value={filters.showFrom} onChange={(e) => updateFilter('showFrom', e.target.value)} title="Chiếu từ ngày" className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-white" />
            <select value={filters.status} onChange={(e) => updateFilter('status', e.target.value)} className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-white">
              <option value="">Trạng thái đơn</option>
              <option value="PAID">PAID</option>
              <option value="PENDING">PENDING</option>
              <option value="CANCELLED">CANCELLED</option>
              <option value="EXCHANGED">EXCHANGED</option>
            </select>
            <select value={filters.paymentStatus} onChange={(e) => updateFilter('paymentStatus', e.target.value)} className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-white">
              <option value="">Thanh toán</option>
              <option value="VERIFIED">VERIFIED</option>
              <option value="SIMULATED">SIMULATED</option>
              <option value="SANDBOX">SANDBOX</option>
              <option value="PENDING">PENDING</option>
              <option value="FAILED">FAILED</option>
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
                      <tr key={b._id} className="hover:bg-slate-800/30">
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
                            {b.showtime?.movie?.posterUrl && (
                              <img src={b.showtime.movie.posterUrl} alt="" className="w-7 h-10 object-cover rounded border border-slate-700 shrink-0" />
                            )}
                            <span className="font-medium text-white line-clamp-2 max-w-[160px]">{b.showtime?.movie?.title || '—'}</span>
                          </div>
                        </td>
                        <td className="p-3 font-mono text-slate-300 whitespace-nowrap">{fmtDt(b.createdAt)}</td>
                        <td className="p-3 font-mono text-cyan-200 whitespace-nowrap">{fmtShort(b.showtime?.startTime)}</td>
                        <td className="p-3">
                          <div className="text-white font-medium">{b.showtime?.roomName || '—'}</div>
                          {b.showtime?.roomType && <div className="text-[10px] text-amber-300">{b.showtime.roomType}</div>}
                        </td>
                        <td className="p-3">
                          <div className="flex flex-wrap gap-1 max-w-[150px]">
                            {shownSeats.map((s) => (
                              <span key={s} className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] font-mono text-slate-200">{s}</span>
                            ))}
                            {extraSeats > 0 && <span className="px-1.5 py-0.5 rounded bg-cyan-500/20 text-[10px] font-bold text-cyan-300">+{extraSeats}</span>}
                          </div>
                          <div className="text-[10px] text-slate-400 mt-0.5">{seats.length} ghế</div>
                        </td>
                        <td className="p-3 text-right font-mono font-bold text-white whitespace-nowrap">{money.format(b.totalAmount || 0)}</td>
                        <td className="p-3">
                          <div className="text-slate-200">{b.paymentMethod || '—'}</div>
                          <div className="text-[10px] text-amber-300">{paymentLabels[b.paymentStatus] || b.paymentStatus}</div>
                        </td>
                        <td className="p-3">
                          <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${statusBadge[b.status] || 'bg-slate-800 text-slate-300 border-slate-700'}`}>
                            {b.status}
                          </span>
                        </td>
                        <td className="p-3 text-right">
                          <div className="inline-flex items-center gap-1 relative">
                            <button
                              type="button"
                              onClick={() => handleOpenDetail(b._id)}
                              className="p-1.5 rounded-lg bg-slate-800 hover:bg-cyan-500/20 text-slate-300 hover:text-cyan-300 cursor-pointer"
                              title="Xem chi tiết"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setOpenMenuId(openMenuId === b._id ? '' : b._id)}
                              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                              title="Thao tác khác"
                            >
                              <MoreVertical className="w-3.5 h-3.5" />
                            </button>
                            {openMenuId === b._id && (
                              <div className="absolute right-0 top-full mt-1 w-44 rounded-xl bg-[#11152F] border border-slate-700 shadow-xl z-20 py-1 text-left">
                                <button type="button" onClick={() => { handleCopy(b.bookingCode); setOpenMenuId(''); }} className="w-full px-3 py-1.5 hover:bg-slate-800 text-slate-200">Sao chép mã vé</button>
                                <button type="button" onClick={() => handleOpenDetail(b._id)} className="w-full px-3 py-1.5 hover:bg-slate-800 text-slate-200">Xem lịch sử giao dịch</button>
                                <button type="button" onClick={() => { handleExport(b._id); setOpenMenuId(''); }} className="w-full px-3 py-1.5 hover:bg-slate-800 text-slate-200">Xuất đơn Excel</button>
                              </div>
                            )}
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

      <BookingDetailDrawer
        booking={drawerBooking}
        loading={drawerLoading}
        onClose={() => setDrawerBooking(null)}
        onCopy={handleCopy}
        onPrint={() => window.print()}
        onExportOne={(b) => handleExport(b._id)}
      />
    </div>
  );
}
