import { analyzeShowtimeIncident, confirmShowtimeIncident, handoffShowtimeIncident, getShowtimeRoomOptions, listShowtimeRoomTransfers, previewShowtimeRoomTransfer, confirmShowtimeRoomTransfer } from '../controllers/showtimeRoomTransferController.js';
import { getBatchRoomSuggestions } from '../services/batchRoomAssignments.js';
import { exportAdminBookings, getAdminBookingDetail, getAdminBookingFilters, getAdminBookings } from '../controllers/adminBookingController.js';
import { getAdminBookingPolicy, updateAdminBookingPolicy } from '../controllers/bookingPolicyController.js';
import {
  previewBulkDeleteShowtimes,
  commitBulkDeleteShowtimes,
  getBulkDeleteShowtimesStatus,
  queryShowtimesByCondition,
  deleteShowtimeSafe,
} from '../controllers/bulkShowtimeController.js';
import express from 'express';
import { getBatchScheduleJob } from '../services/batchScheduleJobs.js';
import { getMovies } from '../controllers/movieController.js';
import { readMovieLicenses, writeMovieLicense } from '../controllers/filmBusinessController.js';
import { getMovieMetadata, searchMovieMetadata } from '../controllers/movieMetadataController.js';
import { syncCinemaBanners } from '../controllers/cinemaController.js';
import {
  adminLogin,
  getDashboardStats,
  createMovie,
  updateMovie,
  changeMovieReleaseMonth,
  getReleaseCoverage,
  deleteMovie,
  createShowtime,
  updateShowtime,
  getAdminShowtimes,
  getAvailableShowtimeSlots,
  batchScheduleShowtimes,
  getBatchMovies,
  previewRecurringShowtimes,
  commitRecurringShowtimes,
  getAdminPricingConfig,
  updateAdminPricingConfig,
  updateBookingStatus,
  getAdminCinemas,
  createCinema,
  updateCinema,
  deleteCinema,
  getAdminUsers,
  deleteAdminUser,
  getAdminConcessions,
  createConcession,
  updateConcession,
  deleteConcession,
  getAdminPromotions,
  createPromotion,
  updateVoucherLimits,
  deletePromotion,
  getAdminOtps,
  sendAdminTestOtp,
  deleteAdminOtp,
  clearExpiredAdminOtps,
  getAdminChatbotData,
  updateAdminChatbotConfig,
  addAdminChatbotFaq,
  updateAdminChatbotFaq,
  deleteAdminChatbotFaq,
  deleteAdminChatLog,
  clearAdminChatLogs,
  getShowtimeOccupancyAnalytics,
  toggleShowtimeLock,
  getShowtimeBookings,
  getMovieAnalytics,
} from '../controllers/adminController.js';
import { authenticateAdmin } from '../middleware/authMiddleware.js';
import statisticsRoutes from './statisticsRoutes.js';
import roomRoutes from './roomRoutes.js';

const router = express.Router();


// Public route: Đăng nhập
router.post('/login', adminLogin);

// Module Thống kê & Báo cáo hoàn chỉnh D'AVENOR CINEMA
router.use('/statistics', statisticsRoutes);

// Quản lý Phòng chiếu (Mounted trực tiếp tại /api/admin/rooms)
router.use('/rooms', roomRoutes);

// Protected routes (cần Bearer Token)
router.get('/dashboard/stats', authenticateAdmin, getDashboardStats);

// Quản lý Phim & Thống kê Chi tiết Phim từ Database
router.get('/movie-analytics/:id', authenticateAdmin, getMovieAnalytics);
router.get('/movies', authenticateAdmin, (req, res) => {
  res.locals.adminMovieCatalog = true;
  return getMovies(req, res);
});
router.post('/movies', authenticateAdmin, createMovie);
router.get('/movies/:id/licenses', authenticateAdmin, readMovieLicenses);
router.put('/movies/:id/licenses', authenticateAdmin, writeMovieLicense);
router.post('/movies/:id/release-months', authenticateAdmin, changeMovieReleaseMonth);
router.get('/movie-release-coverage', authenticateAdmin, getReleaseCoverage);
router.get('/movie-metadata', authenticateAdmin, searchMovieMetadata);
router.get('/movie-metadata/:sourceId', authenticateAdmin, getMovieMetadata);
router.put('/movies/:id', authenticateAdmin, updateMovie);
router.delete('/movies/:id', authenticateAdmin, deleteMovie);

// Quản lý Cụm rạp
router.get('/cinemas', authenticateAdmin, getAdminCinemas);
router.post('/cinemas/sync-banners', authenticateAdmin, syncCinemaBanners);
router.post('/cinemas', authenticateAdmin, createCinema);
router.put('/cinemas/:id', authenticateAdmin, updateCinema);
router.delete('/cinemas/:id', authenticateAdmin, deleteCinema);

// Quản lý Suất chiếu & Thống kê Tỷ lệ lấp đầy
router.get('/showtimes', authenticateAdmin, getAdminShowtimes);
router.get('/showtimes/available-slots', authenticateAdmin, getAvailableShowtimeSlots);
router.post('/showtimes/room-suggestions', authenticateAdmin, getBatchRoomSuggestions);
router.get('/showtimes/batch-movies', authenticateAdmin, getBatchMovies);
router.get('/showtimes/room-transfers', authenticateAdmin, listShowtimeRoomTransfers);
router.post('/showtimes/room-transfers/incident/analyze', authenticateAdmin, analyzeShowtimeIncident);
router.post('/showtimes/room-transfers/incident/handoff', authenticateAdmin, handoffShowtimeIncident);
router.post('/showtimes/room-transfers/incident/confirm', authenticateAdmin, confirmShowtimeIncident);
router.post('/showtimes/room-transfers/options', authenticateAdmin, getShowtimeRoomOptions);
router.post('/showtimes/room-transfers/preview', authenticateAdmin, previewShowtimeRoomTransfer);
router.post('/showtimes/room-transfers/confirm', authenticateAdmin, confirmShowtimeRoomTransfer);
router.post('/showtimes/schedule-batch', authenticateAdmin, batchScheduleShowtimes);
router.get('/showtimes/schedule-batch/:requestId', authenticateAdmin, getBatchScheduleJob);
router.post('/showtimes/recurring/preview', authenticateAdmin, previewRecurringShowtimes);
router.post('/showtimes/recurring/commit', authenticateAdmin, commitRecurringShowtimes);
router.get('/showtimes-occupancy', authenticateAdmin, getShowtimeOccupancyAnalytics);
router.put('/showtimes/:id/toggle-lock', authenticateAdmin, toggleShowtimeLock);
router.get('/showtimes/:id/bookings', authenticateAdmin, getShowtimeBookings);
router.post('/showtimes', authenticateAdmin, createShowtime);
router.put('/showtimes/:id', authenticateAdmin, updateShowtime);
router.post('/showtimes/bulk-delete/preview', authenticateAdmin, previewBulkDeleteShowtimes);
router.post('/showtimes/bulk-delete/commit', authenticateAdmin, commitBulkDeleteShowtimes);
router.get('/showtimes/bulk-delete/status/:requestId', authenticateAdmin, getBulkDeleteShowtimesStatus);
router.post('/showtimes/query-condition', authenticateAdmin, queryShowtimesByCondition);
router.delete('/showtimes/:id', authenticateAdmin, deleteShowtimeSafe);

// Quản lý Bảng giá vé (Cấu hình động từ MongoDB)
router.get('/pricing', authenticateAdmin, getAdminPricingConfig);
router.put('/pricing', authenticateAdmin, updateAdminPricingConfig);
router.get('/booking-policy', authenticateAdmin, getAdminBookingPolicy);
router.put('/booking-policy', authenticateAdmin, updateAdminBookingPolicy);

// Quản lý Đặt vé
router.get('/bookings', authenticateAdmin, getAdminBookings);
router.get('/bookings/filters', authenticateAdmin, getAdminBookingFilters);
router.get('/bookings/export', authenticateAdmin, exportAdminBookings);
router.get('/bookings/:id', authenticateAdmin, getAdminBookingDetail);
router.put('/bookings/:id/status', authenticateAdmin, updateBookingStatus);

// Quản lý Khách hàng & Thành viên
router.get('/users', authenticateAdmin, getAdminUsers);
router.delete('/users/:id', authenticateAdmin, deleteAdminUser);

// Quản lý Bắp nước
router.get('/concessions', authenticateAdmin, getAdminConcessions);
router.post('/concessions', authenticateAdmin, createConcession);
router.put('/concessions/:id', authenticateAdmin, updateConcession);
router.delete('/concessions/:id', authenticateAdmin, deleteConcession);

// Quản lý Khuyến mãi & Voucher
router.get('/promotions', authenticateAdmin, getAdminPromotions);
router.post('/promotions', authenticateAdmin, createPromotion);
router.patch('/promotions/:id/limits', authenticateAdmin, updateVoucherLimits);
router.delete('/promotions/:id', authenticateAdmin, deletePromotion);

// Quản lý Mã xác thực OTP (Database & Email)
router.get('/otps', authenticateAdmin, getAdminOtps);
router.post('/otps', authenticateAdmin, sendAdminTestOtp);
router.delete('/otps/:id', authenticateAdmin, deleteAdminOtp);
router.delete('/otps-cleanup/expired', authenticateAdmin, clearExpiredAdminOtps);

// Quản lý Trợ lý ảo Chatbot AI (Database, Kho tri thức FAQ & Lịch sử Chat)
router.get('/chatbot', authenticateAdmin, getAdminChatbotData);
router.put('/chatbot/config', authenticateAdmin, updateAdminChatbotConfig);
router.post('/chatbot/faqs', authenticateAdmin, addAdminChatbotFaq);
router.put('/chatbot/faqs/:faqId', authenticateAdmin, updateAdminChatbotFaq);
router.delete('/chatbot/faqs/:faqId', authenticateAdmin, deleteAdminChatbotFaq);
router.delete('/chatbot/logs/:id', authenticateAdmin, deleteAdminChatLog);
router.delete('/chatbot/logs-cleanup/all', authenticateAdmin, clearAdminChatLogs);

export default router;

