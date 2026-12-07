import express from 'express';
import { exportFilmBusiness, previewFilmBusiness, readFilmBusinessConfig, readFilmBusinessYear, writeCinemaCashConfig,
  writeCinemaCashEntry, writeFilmBusinessConfig } from '../controllers/filmBusinessController.js';
import {
  getFilterMovies,
  getOverview,
  getRevenue,
  getMovies,
  getMovieDetail,
  getShowtimes,
  getShowtimeDetail,
  getCustomers,
  getReviews,
  exportReport,
} from '../controllers/statisticsController.js';
import {
  getExpenses,
  createExpense,
  updateExpense,
  deleteExpense,
} from '../controllers/expenseController.js';
import { authenticateAdmin } from '../middleware/authMiddleware.js';

const router = express.Router();

router.get('/filter-movies', authenticateAdmin, getFilterMovies);
router.get('/overview', authenticateAdmin, getOverview);
router.post('/film-business/preview', authenticateAdmin, previewFilmBusiness);
router.get('/film-business/config', authenticateAdmin, readFilmBusinessConfig);
router.get('/film-business/year', authenticateAdmin, readFilmBusinessYear);
router.get('/film-business/export', authenticateAdmin, exportFilmBusiness);
router.put('/film-business/config', authenticateAdmin, writeFilmBusinessConfig);
router.put('/film-business/cash/config', authenticateAdmin, writeCinemaCashConfig);
router.post('/film-business/cash/entries', authenticateAdmin, writeCinemaCashEntry);
router.get('/revenue', authenticateAdmin, getRevenue);
router.get('/movies', authenticateAdmin, getMovies);
router.get('/movies/:id', authenticateAdmin, getMovieDetail);
router.get('/showtimes', authenticateAdmin, getShowtimes);
router.get('/showtimes/:id', authenticateAdmin, getShowtimeDetail);
router.get('/customers', authenticateAdmin, getCustomers);
router.get('/reviews', authenticateAdmin, getReviews);
router.get('/export', authenticateAdmin, exportReport);

// Quản lý chi phí rạp & phim (Expense Management)
router.get('/expenses', authenticateAdmin, getExpenses);
router.post('/expenses', authenticateAdmin, createExpense);
router.put('/expenses/:id', authenticateAdmin, updateExpense);
router.delete('/expenses/:id', authenticateAdmin, deleteExpense);

export default router;
