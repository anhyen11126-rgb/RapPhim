import express from 'express';
import { authenticateAdmin, authenticateCustomer } from '../middleware/authMiddleware.js';
import {
  checkoutBooking,
  getBookingByCode,
  getMyBookings,
  cancelBooking,
  exchangeBooking,
  checkInBooking,
} from '../controllers/bookingController.js';

const router = express.Router();

const retiredHold = (_req, res) => res.status(410).json({
  success: false,
  message: 'Luồng giữ ghế đã ngừng. Vui lòng tải lại trang để tiếp tục.',
});
router.post('/hold', authenticateCustomer, retiredHold);
router.get('/hold/:holdId', authenticateCustomer, retiredHold);
router.delete('/hold/:holdId', authenticateCustomer, retiredHold);
router.post('/checkout', authenticateCustomer, checkoutBooking);
router.get('/my-bookings', authenticateCustomer, getMyBookings);
router.post('/check-in', authenticateAdmin, checkInBooking);
router.post('/:id/cancel', authenticateCustomer, cancelBooking);
router.post('/:id/exchange', authenticateCustomer, exchangeBooking);
router.get('/:code', authenticateCustomer, getBookingByCode);

export default router;

