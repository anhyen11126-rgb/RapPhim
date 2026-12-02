import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import mongoose from 'mongoose';

// Import Mongoose Models for Health Check
import Movie from './models/Movie.js';
import Showtime from './models/Showtime.js';
import Booking from './models/Booking.js';

// Import Routes
import movieRoutes from './routes/movieRoutes.js';
import showtimeRoutes from './routes/showtimeRoutes.js';
import concessionRoutes from './routes/concessionRoutes.js';
import bookingRoutes from './routes/bookingRoutes.js';
import vnpayRoutes from './routes/vnpayRoutes.js';
import { ensureSandboxIndexes, processSandboxPayments } from './services/payment/sandboxBooking.js';
import { sandboxAvailable } from './services/payment/vnpay.js';
import adminRoutes from './routes/adminRoutes.js';
import aiRoutes from './routes/aiRoutes.js';
import cinemaRoutes from './routes/cinemaRoutes.js';
import promotionRoutes from './routes/promotionRoutes.js';
import supportRoutes from './routes/supportRoutes.js';
import cskhChatRoutes from './routes/cskhChatRoutes.js';
import authRoutes from './routes/authRoutes.js';
import roomRoutes from './routes/roomRoutes.js';
import pricingRoutes from './routes/pricingRoutes.js';
import statisticsRoutes from './routes/statisticsRoutes.js';
import connectDB from './config/db.js';
import { getActiveDbMode } from './config/db.js';
import { checkoutMode } from './services/payment/paymentMode.js';
import { startShowtimeLifecycleScheduler } from './services/showtimeLifecycleService.js';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;

// Middleware
app.use(
  cors({
    origin: true,
    credentials: true,
  })
);
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ limit: '10mb', extended: true }));
app.use('/api', (req, res, next) => {
  if (req.path === '/health' || mongoose.connection.readyState === 1) return next();
  return res.set('Retry-After', '2').status(503).json({ code: 'DATABASE_UNAVAILABLE', message: 'MongoDB chưa sẵn sàng.' });
});

// Gắn các API Routes chính
app.use('/api/movies', movieRoutes);
app.use('/api/showtimes', showtimeRoutes);
app.use('/api/concessions', concessionRoutes);
app.use('/api/bookings', bookingRoutes);
app.use('/api/payments/vnpay', vnpayRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/cinemas', cinemaRoutes);
app.use('/api/promotions', promotionRoutes);
app.use('/api/support', supportRoutes);
app.use('/api/chat/cskh', cskhChatRoutes);
app.use('/chat/cskh', cskhChatRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/rooms', roomRoutes);
app.use('/api/admin/rooms', roomRoutes);
app.use('/api/pricing', pricingRoutes);
app.use('/api/admin/statistics', statisticsRoutes);

// Health Check API
app.get('/api/health', async (req, res) => {
  try {
    const isConnected = mongoose.connection.readyState === 1;
    let movieCount = 0;
    let showtimeCount = 0;
    let bookingCount = 0;

    if (isConnected) {
      movieCount = await Movie.countDocuments();
      showtimeCount = await Showtime.countDocuments();
      bookingCount = await Booking.countDocuments();
    }

    res.json({
      status: isConnected ? 'OK' : 'DISCONNECTED',
      dbMode: getActiveDbMode(),
      paymentMode: process.env.PAYMENT_MODE || null,
      checkoutMode: isConnected ? checkoutMode() : null,
      message: isConnected
        ? "D'AVENOR CINEMA Backend API (MongoDB Atlas) đang hoạt động bình thường"
        : 'Chưa kết nối được tới MongoDB Database',
      database: {
        type: 'MongoDB Atlas',
        connected: isConnected,
        name: isConnected ? mongoose.connection.name : null,
        movies: movieCount,
        showtimes: showtimeCount,
        bookings: bookingCount,
      },
    });
  } catch (error) {
    res.status(500).json({ status: 'ERROR', error: error.message });
  }
});

let stopping = false;
const server = app.listen(PORT, async () => {
  let mongo;
  try {
    ({ connection: mongo } = await connectDB());
    if (stopping) return;
    startShowtimeLifecycleScheduler(60000, { writes: process.env.PAUSE_SHOWTIME_LIFECYCLE_WRITES !== 'true' });
    if (sandboxAvailable()) {
      await ensureSandboxIndexes();
      if (stopping) return;
      let busy = false;
      setInterval(async () => {
        if (busy || stopping) return;
        busy = true;
        try { await processSandboxPayments(); }
        catch { console.warn('Sandbox reconciliation will retry.'); }
        finally { busy = false; }
      }, 15000).unref();
    }
  } catch (error) {
    if (!stopping) {
      console.error('Database startup failed.', error.code || error.cause?.code || error.name);
      void shutdown(1);
    }
    return;
  }

  console.log(`🚀 D'AVENOR CINEMA Backend chạy thành công tại http://localhost:${PORT}`);
  console.log(`🎬 API Phim: http://localhost:${PORT}/api/movies`);
  console.log(`🍿 API Bắp nước: http://localhost:${PORT}/api/concessions`);
  console.log(`🤖 API Trợ lý ảo AI: http://localhost:${PORT}/api/ai/chat`);
  console.log(`🍃 [MongoDB - ${getActiveDbMode()} MODE] Đã kết nối thành công: ${mongo.host}/${mongo.name}`);
});

async function shutdown(exitCode = 0) {
  if (stopping) return;
  stopping = true;
  process.exitCode = exitCode;
  const deadline = setTimeout(() => process.exit(exitCode), 5000).unref();
  try {
    await new Promise(resolve => server.close(resolve));
    await mongoose.disconnect();
  } catch {
    console.error('Backend shutdown failed.');
    process.exitCode = 1;
  } finally {
    clearTimeout(deadline);
  }
}

server.on('error', error => {
  if (error.code === 'EADDRINUSE') {
    console.error(`Cổng ${PORT} đang được sử dụng (EADDRINUSE). Kiểm tra tiến trình đang nghe cổng; nếu đó là backend của dự án, dừng nó trước khi chạy lại npm run dev.`);
  } else {
    console.error(`Không thể mở cổng ${PORT}: ${error.message}`);
  }
  void shutdown(1);
});

process.once('SIGINT', () => void shutdown());
process.once('SIGTERM', () => void shutdown());
