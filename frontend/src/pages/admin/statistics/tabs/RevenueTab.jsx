import React, { useState, useEffect, useCallback, useRef } from 'react';
import FilmBusinessReport from './FilmBusinessReport';
import { cinemaDate } from '../../../../utils/cinemaCalendar';
import statisticsApi from '../services/statisticsApi';
import { formatCurrency } from '../utils/statisticsFormatter';

const EXPENSE_TYPES = [
  { value: 'MOVIE_LICENSE', label: 'Chi phí bản quyền phim', isDirect: true },
  { value: 'REVENUE_SHARE', label: 'Chia sẻ doanh thu nhà phát hành', isDirect: true },
  { value: 'MARKETING', label: 'Chi phí Marketing & Quảng bá', isDirect: true },
  { value: 'ELECTRICITY_WATER', label: 'Chi phí điện nước & điều hòa', isDirect: false },
  { value: 'STAFF', label: 'Chi phí nhân sự & vận hành ca', isDirect: false },
  { value: 'CLEANING', label: 'Chi phí vệ sinh phòng chiếu', isDirect: false },
  { value: 'MAINTENANCE', label: 'Chi phí bảo trì thiết bị & phòng chiếu', isDirect: false },
  { value: 'CONCESSION_COGS', label: 'Chi phí nguyên liệu bắp nước', isDirect: false },
  { value: 'OTHER', label: 'Chi phí khác', isDirect: false },
];

const EXPENSE_TYPE_LABELS = {
  MOVIE_LICENSE: 'Chi phí bản quyền phim',
  REVENUE_SHARE: 'Chia sẻ doanh thu nhà phát hành',
  DIRECT_MOVIE: 'Bản quyền & Chia sẻ doanh thu phim',
  MARKETING: 'Chi phí Marketing & Quảng bá',
  ELECTRICITY_WATER: 'Chi phí điện nước & điều hòa',
  UTILITY: 'Điện nước & Tiện ích',
  STAFF: 'Chi phí nhân sự & vận hành ca',
  CLEANING: 'Chi phí vệ sinh phòng chiếu',
  MAINTENANCE: 'Chi phí bảo trì thiết bị & phòng chiếu',
  OPERATIONAL_CINEMA: 'Vận hành cụm rạp',
  CONCESSION_COGS: 'Chi phí nguyên liệu bắp nước',
  OTHER: 'Chi phí khác',
};


const RevenueTab = ({
  filters,
  financeMode,
  moviesList = [],
  roomsList = [],
  refreshRevision,
  periodFinance,
  onFinanceRefresh,
  onExpenseMutated,
}) => {
  const [expensesOpen, setExpensesOpen] = useState(false);
  const report=periodFinance.data;
  const planned = (report?.source??financeMode) === 'SIMULATED';
  const basis = planned ? 'PLANNED' : 'ACTUAL';
  const expenseLabel = planned ? 'Chi phí dự kiến' : 'Chi phí thực tế';
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 10;

  // State Quản lý Chi phí thực tế (CRUD Expense)
  const [expensesList, setExpensesList] = useState([]);
  const [loadingExpenses, setLoadingExpenses] = useState(false);
  const [expenseError, setExpenseError] = useState('');
  const expenseController = useRef(null);
  const [showExpenseModal, setShowExpenseModal] = useState(false);
  const [editingExpense, setEditingExpense] = useState(null);
  const [expenseForm, setExpenseForm] = useState({
    title: '',
    type: 'MOVIE_LICENSE',
    amount: '',
    movieId: '',
    roomId: '',
    date: new Date().toISOString().slice(0, 10),
    month: filters?.month || 11,
    year: filters?.year || new Date().getFullYear(),
    notes: '',
  });
  const [expenseFeedback, setExpenseFeedback] = useState('');

  // Tải danh sách chi phí thực tế theo bộ lọc kỳ hiện tại
  const fetchExpensesData = useCallback(async () => {
    expenseController.current?.abort();
    const controller = new AbortController();
    expenseController.current = controller;
    setExpenseError('');
    setLoadingExpenses(true);
    try {
      const response = await statisticsApi.getExpenses({ ...filters, basis, limit: 100 }, controller.signal);
      if (controller.signal.aborted) return;
      if (!Array.isArray(response.data?.data?.items)) throw new Error('Thiếu dữ liệu chứng từ');
      setExpensesList(response.data.data.items);
    } catch (err) {
      if (!controller.signal.aborted) setExpenseError(err.response?.data?.message || 'Không tải được chứng từ chi phí.');
    } finally {
      if (!controller.signal.aborted) setLoadingExpenses(false);
    }
  }, [filters, basis]);

  useEffect(() => {
    if (!financeMode || !expensesOpen) return;
    setExpensesList([]);
    fetchExpensesData();
    return () => expenseController.current?.abort();
  }, [fetchExpensesData, financeMode, refreshRevision, expensesOpen]);

  useEffect(() => {
    setCurrentPage(1);
  }, [filters?.movieId]);

  // Xử lý mở Modal thêm / sửa chi phí
  const handleOpenAddExpense = () => {
    setEditingExpense(null);
    const today = cinemaDate();
    const thisMonth = Number(today.slice(5, 7));
    const thisYear = Number(today.slice(0, 4));
    const month = { by_month: filters?.month, by_quarter: filters?.quarter * 3 - 2, this_year: 1 }[filters?.timeRange];
    const lengths = { by_month: 1, by_quarter: 3, this_year: 12 };
    const span = lengths[filters?.timeRange];
    const inSelectedPeriod = filters?.year === thisYear && thisMonth >= month && thisMonth < month + span;
    const defaultDate = filters?.timeRange === 'custom' ? filters.customStart
      : month && filters?.year && !inSelectedPeriod ? `${filters.year}-${String(month).padStart(2, '0')}-01` : today;
    setExpenseForm({
      title: '',
      type: 'MOVIE_LICENSE',
      amount: '',
      movieId: filters?.movieId && filters.movieId !== 'ALL' ? filters.movieId : '',
      roomId: filters?.roomId && filters.roomId !== 'ALL' ? filters.roomId : '',
      date: defaultDate,
      month: Number(defaultDate.slice(5, 7)),
      year: Number(defaultDate.slice(0, 4)),
      notes: '',
    });
    setShowExpenseModal(true);
  };

  const handleOpenEditExpense = (item) => {
    setEditingExpense(item);
    setExpenseForm({
      title: item.title,
      type: item.type,
      amount: item.amount,
      movieId: item.movieId?._id || item.movieId || '',
      roomId: item.roomId?._id || item.roomId || '',
      date: cinemaDate(item.date) || cinemaDate(),
      month: item.month || filters?.month || 11,
      year: item.year || filters?.year || new Date().getFullYear(),
      notes: item.notes || '',
    });
    setShowExpenseModal(true);
  };

  // Submit Form thêm / sửa
  const handleExpenseSubmit = async (e) => {
    e.preventDefault();
    if (!expenseForm.title || expenseForm.amount === '' || Number(expenseForm.amount) < 0) {
      setExpenseFeedback('✕ Vui lòng nhập đầy đủ Tên khoản chi và Số tiền hợp lệ!');
      return;
    }
    try {
      const payload = {
        ...expenseForm,
        amount: Number(expenseForm.amount),
      };
      if (editingExpense) {
        await statisticsApi.updateExpense(editingExpense._id || editingExpense.id, payload, basis);
        setExpenseFeedback('✓ Cập nhật khoản chi thành công! Số liệu lợi nhuận đã được tính lại.');
      } else {
        await statisticsApi.createExpense(payload, basis);
        setExpenseFeedback('✓ Thêm mới khoản chi thành công! Số liệu lợi nhuận đã được tính lại.');
      }
      setShowExpenseModal(false);
      await fetchExpensesData();
      if (onExpenseMutated) onExpenseMutated();
      setTimeout(() => setExpenseFeedback(''), 5000);
    } catch (err) {
      console.error('Lỗi lưu khoản chi:', err);
      setExpenseFeedback('✕ Lưu chi phí thất bại. Vui lòng kiểm tra lại!');
      setTimeout(() => setExpenseFeedback(''), 4000);
    }
  };

  // Xóa khoản chi
  const handleDeleteExpense = async (id) => {
    if (!window.confirm('Bạn có chắc chắn muốn xóa khoản chi phí này?')) return;
    try {
      await statisticsApi.deleteExpense(id, basis);
      setExpenseFeedback('✓ Đã xóa khoản chi thành công! Báo cáo lợi nhuận đã được cập nhật.');
      await fetchExpensesData();
      if (onExpenseMutated) onExpenseMutated();
      setTimeout(() => setExpenseFeedback(''), 4000);
    } catch (err) {
      console.error('Lỗi xóa chi phí:', err);
      setExpenseFeedback('✕ Không thể xóa khoản chi.');
      setTimeout(() => setExpenseFeedback(''), 4000);
    }
  };

  const totalPages=Math.max(1,Math.ceil(expensesList.length/pageSize));
  const page=Math.min(currentPage,totalPages);
  const paginatedItems=expensesList.slice((page-1)*pageSize,page*pageSize);

  return (
    <div className="space-y-4">
    <FilmBusinessReport filters={filters} report={periodFinance} onRefresh={onFinanceRefresh}/>
    <details className="rounded-2xl border border-[var(--border-default)] bg-[var(--bg-secondary)] p-4"
      onToggle={event=>setExpensesOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer font-semibold text-white">Quản lý chi phí · Sổ chi phí</summary>
      <div className="my-3 flex justify-end">
        <button type="button" className="cinema-action rounded-lg px-3 py-2 text-sm" onClick={handleOpenAddExpense}>Thêm khoản chi</button>
      </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-300">
              <thead className="bg-[var(--bg-surface)]/80 text-slate-400 font-bold uppercase text-[10px] tracking-wider border-b border-slate-700">
                <tr>
                  <th className="py-3 px-3">Mã chi phí</th>
                  <th className="py-3 px-3 min-w-[180px]">Tên khoản chi</th>
                  <th className="py-3 px-3">Loại chi phí</th>
                  <th className="py-3 px-3">Phim / Phòng gắn kết</th>
                  <th className="py-3 px-2 text-center">Kỳ áp dụng</th>
                  <th className="py-3 px-2 text-center">Ngày chi</th>
                  <th className="py-3 px-3 text-right font-black text-rose-400">Chi phí trong phạm vi (VNĐ)</th>
                  <th className="py-3 px-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800 font-medium">
                {loadingExpenses ? (
                  <tr>
                    <td colSpan="8" className="py-12 text-center text-slate-400">
                      Đang tải danh sách chi phí...
                    </td>
                  </tr>
                ) : expenseError ? (
                  <tr><td colSpan="8" className="p-4 text-center text-rose-300" role="alert">
                    {expenseError} <button type="button" className="ml-2 underline" onClick={fetchExpensesData}>Thử lại</button>
                  </td></tr>
                ) : paginatedItems.length > 0 ? (
                  paginatedItems.map((exp) => (
                    <tr key={exp._id || exp.id} className="hover:bg-[var(--bg-surface)]/40 transition-colors">
                      <td className="py-3 px-3 font-mono text-slate-400 font-bold">{exp.costCode}</td>
                      <td className="py-3 px-3">
                        <span className="font-bold text-white block">{exp.title}</span>
                        {exp.notes && <span className="text-[10px] text-slate-500 block">{exp.notes}</span>}
                      </td>
                      <td className="py-3 px-3">
                        <span className="bg-[var(--bg-surface)] text-slate-300 px-2 py-0.5 rounded text-[10px] border border-slate-700">
                          {EXPENSE_TYPE_LABELS[exp.type] || exp.type}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-slate-300">
                        {exp.movieId?.title ? (
                          <span className="text-cyan-300 font-semibold">🎬 {exp.movieId.title}</span>
                        ) : exp.roomId?.name ? (
                          <span className="text-purple-300 font-semibold">🏛️ {exp.roomId.name}</span>
                        ) : (
                          <span className="text-slate-400">Dùng chung toàn rạp</span>
                        )}
                      </td>
                      <td className="py-3 px-2 text-center text-slate-300 font-mono">
                        {exp.month && exp.year ? `T${exp.month}/${exp.year}` : '—'}
                      </td>
                      <td className="py-3 px-2 text-center text-slate-400 font-mono">
                        {new Date(exp.date).toLocaleDateString('vi-VN')}
                      </td>
                      <td className="py-3 px-3 text-right font-black text-rose-400">
                        {formatCurrency(exp.scopedAmount ?? exp.amount)}
                        {exp.scopedAmount != null && exp.scopedAmount !== exp.amount && (
                          <span className="block text-[10px] font-normal text-slate-400">Khoản chi gốc: {formatCurrency(exp.amount)}</span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right">
                        <div className="flex items-center justify-end space-x-1.5">
                          <button
                            type="button"
                            onClick={() => handleOpenEditExpense(exp)}
                            className="px-2.5 py-1 bg-[var(--bg-surface)] hover:bg-slate-700 text-slate-200 rounded text-[11px] cursor-pointer"
                          >
                            Sửa
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteExpense(exp._id || exp.id)}
                            className="px-2.5 py-1 bg-rose-950/60 hover:bg-rose-900 text-rose-300 rounded text-[11px] cursor-pointer"
                          >
                            Xóa
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan="8" className="py-12 text-center text-slate-500">
                      {expenseLabel} chưa ghi nhận trong kỳ.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
      {totalPages>1&&<div className="mt-3 flex items-center justify-end gap-3 text-sm">
        <button type="button" disabled={page===1} onClick={()=>setCurrentPage(page-1)}>Trước</button>
        <span>{page} / {totalPages}</span>
        <button type="button" disabled={page===totalPages} onClick={()=>setCurrentPage(page+1)}>Sau</button>
      </div>}
    </details>
    {expenseFeedback&&<p role="status">{expenseFeedback}</p>}
      {showExpenseModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-4 animate-fadeIn">
          <div className="bg-[var(--bg-secondary)] border border-[var(--border-default)] rounded-3xl p-6 sm:p-7 max-w-lg w-full space-y-4 shadow-2xl text-slate-200">
            <div className="flex items-center justify-between border-b border-[var(--border-default)] pb-3">
              <h3 className="text-base font-bold text-white">
                {editingExpense ? `Sửa ${expenseLabel.toLowerCase()}` : `Thêm ${expenseLabel.toLowerCase()}`}
              </h3>
              <button
                type="button"
                onClick={() => setShowExpenseModal(false)}
                className="w-7 h-7 rounded-full bg-[var(--bg-surface)] hover:bg-slate-700 flex items-center justify-center text-slate-300 hover:text-white cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleExpenseSubmit} className="space-y-3.5 text-xs">
              <div>
                <label className="text-slate-400 font-semibold block mb-1">Tên khoản chi *</label>
                <input
                  type="text"
                  required
                  placeholder="Ví dụ: Phí bản quyền phim Dune: Hành Tinh Cát - Phần 2..."
                  value={expenseForm.title}
                  onChange={(e) => setExpenseForm({ ...expenseForm, title: e.target.value })}
                  className="w-full bg-[var(--bg-surface)] border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-cyan-400"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-slate-400 font-semibold block mb-1">Loại chi phí *</label>
                  <select
                    value={expenseForm.type}
                    onChange={(e) => setExpenseForm({ ...expenseForm, type: e.target.value })}
                    className="w-full bg-[var(--bg-surface)] border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-cyan-400 cursor-pointer"
                  >
                    {EXPENSE_TYPES.map((t) => (
                      <option key={t.value} value={t.value} className="bg-[var(--bg-secondary)] text-white">
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-slate-400 font-semibold block mb-1">Số tiền (VNĐ) *</label>
                  <input
                    type="number"
                    required
                    min="0"
                    placeholder="10000000"
                    value={expenseForm.amount}
                    onChange={(e) => setExpenseForm({ ...expenseForm, amount: e.target.value })}
                    className="w-full bg-[var(--bg-surface)] border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-cyan-400 font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-slate-400 font-semibold block mb-1">Gắn với bộ phim (tùy chọn)</label>
                  <select
                    value={expenseForm.movieId}
                    onChange={(e) => setExpenseForm({ ...expenseForm, movieId: e.target.value })}
                    className="w-full bg-[var(--bg-surface)] border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-cyan-400 cursor-pointer"
                  >
                    <option value="">-- Chi phí chung toàn rạp (Phân bổ) --</option>
                    {moviesList.map((m) => (
                      <option key={m._id || m.id} value={m._id || m.id} className="bg-[var(--bg-secondary)] text-white">
                        {m.title}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-slate-400 font-semibold block mb-1">Gắn với phòng chiếu (tùy chọn)</label>
                  <select
                    value={expenseForm.roomId}
                    onChange={(e) => setExpenseForm({ ...expenseForm, roomId: e.target.value })}
                    className="w-full bg-[var(--bg-surface)] border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-cyan-400 cursor-pointer"
                  >
                    <option value="">-- Tất cả 9 phòng chiếu --</option>
                    {roomsList.map((r) => (
                      <option key={r._id || r.id} value={r._id || r.id} className="bg-[var(--bg-secondary)] text-white">
                        {r.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="text-slate-400 font-semibold block mb-1">{planned ? 'Ngày dự kiến' : 'Ngày chi'} *</label>
                  <input
                    type="date"
                    required
                    value={expenseForm.date}
                    onChange={(e) => {
                      const val = e.target.value;
                      const parts = val.split('-');
                      setExpenseForm({
                        ...expenseForm,
                        date: val,
                        year: parts[0] ? Number(parts[0]) : expenseForm.year,
                        month: parts[1] ? Number(parts[1]) : expenseForm.month,
                      });
                    }}
                    className="w-full bg-[var(--bg-surface)] border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-cyan-400 font-mono"
                  />
                </div>
                <div>
                  <label className="text-slate-400 font-semibold block mb-1">Tháng áp dụng</label>
                  <input
                    type="number"
                    min="1"
                    max="12"
                    readOnly={planned}
                    value={expenseForm.month}
                    onChange={(e) => setExpenseForm({ ...expenseForm, month: Number(e.target.value) })}
                    className="w-full bg-[var(--bg-surface)] border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-cyan-400 font-mono"
                  />
                </div>
                <div>
                  <label className="text-slate-400 font-semibold block mb-1">Năm áp dụng</label>
                  <input
                    type="number"
                    min="2020"
                    max="2035"
                    readOnly={planned}
                    value={expenseForm.year}
                    onChange={(e) => setExpenseForm({ ...expenseForm, year: Number(e.target.value) })}
                    className="w-full bg-[var(--bg-surface)] border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-cyan-400 font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="text-slate-400 font-semibold block mb-1">Ghi chú / Số hóa đơn chứng từ</label>
                <textarea
                  rows="2"
                  placeholder="Ghi chú hợp đồng bản quyền hoặc hóa đơn vận hành..."
                  value={expenseForm.notes}
                  onChange={(e) => setExpenseForm({ ...expenseForm, notes: e.target.value })}
                  className="w-full bg-[var(--bg-surface)] border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-cyan-400"
                ></textarea>
              </div>

              <div className="flex items-center justify-end space-x-2.5 pt-3 border-t border-[var(--border-default)]">
                <button
                  type="button"
                  onClick={() => setShowExpenseModal(false)}
                  className="px-4 py-2 bg-[var(--bg-surface)] hover:bg-slate-700 text-slate-300 font-bold rounded-xl transition-all cursor-pointer"
                >
                  Hủy bỏ
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 cinema-action text-white font-bold rounded-xl transition-all shadow-lg cursor-pointer"
                >
                  {editingExpense ? 'Lưu thay đổi' : 'Thêm khoản chi'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default RevenueTab;
