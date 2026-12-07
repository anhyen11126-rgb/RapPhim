import api from '../../../../services/api';

const withSystemFinance = (params) => ({ ...params, financeMode: 'SYSTEM' });

/**
 * Service API gọi backend thống kê & báo cáo D'AVENOR CINEMA
 */
export const statisticsApi = {
  // 1. Tổng hợp (KPIs, Biểu đồ doanh thu, Công suất 9 phòng, Loại phòng, Top phim, Khung giờ)
  getOverview: (params = {}, signal) => api.get('/admin/statistics/overview', { params: withSystemFinance(params), signal }),

  // 2. Phân tích Doanh thu & Chi phí - Lợi nhuận toàn rạp và từng phim
  getRevenue: (params = {}, signal) => api.get('/admin/statistics/revenue', { params: withSystemFinance(params), signal }),

  // 3. Thống kê Phim (Tỷ lệ bán vé, Công suất, Doanh thu, Chi phí, Lợi nhuận từng phim)
  getMovies: (params = {}, signal) => api.get('/admin/statistics/movies', { params: withSystemFinance(params), signal }),
  getMovieDetail: (id, params = {}, signal) => api.get(`/admin/statistics/movies/${id}`, { params: withSystemFinance(params), signal }),

  // 4. Thống kê Suất chiếu
  getShowtimes: (params = {}, signal) => api.get('/admin/statistics/showtimes', { params: withSystemFinance(params), signal }),
  getShowtimeDetail: (id, config = {}) => api.get(`/admin/statistics/showtimes/${id}`, { ...config, params: withSystemFinance(config.params) }),

  // 5. Thống kê Khách hàng
  getCustomers: (params = {}) => api.get('/admin/statistics/customers', { params }),

  // 6. Thống kê Đánh giá
  getReviews: (params = {}) => api.get('/admin/statistics/reviews', { params }),

  // 7. Xuất file Báo cáo CSV / Excel (Blob download)
  exportReport: async (type = 'revenue', params = {}) => {
    const res = await api.get(type==='revenue'?'/admin/statistics/film-business/export':'/admin/statistics/export', {
      params: withSystemFinance({ ...params, type }),
      responseType: 'blob',
    });
    return res;
  },

  // 8. Quản lý chi phí rạp & phim (Expense CRUD)
  getExpenses: (params = {}, signal) => api.get('/admin/statistics/expenses', { params, signal }),
  createExpense: (data, basis) => api.post('/admin/statistics/expenses', data, { params: { basis } }),
  updateExpense: (id, data, basis) => api.put(`/admin/statistics/expenses/${id}`, data, { params: { basis } }),
  deleteExpense: (id, basis) => api.delete(`/admin/statistics/expenses/${id}`, { params: { basis } }),

  // 9. Danh mục hỗ trợ lọc theo kỳ báo cáo (Chỉ lấy các phim có hoạt động thực tế trong kỳ & phạm vi phòng)
  getFilterMovies: (params = {}, signal) =>
    api.get('/admin/statistics/filter-movies', { params: withSystemFinance(params), signal }),
  getCinemas: () => api.get('/cinemas'),
  getRooms: (signal) => api.get('/rooms', { signal }),
};

export default statisticsApi;
