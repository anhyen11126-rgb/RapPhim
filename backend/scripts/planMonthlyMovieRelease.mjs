import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { fileURLToPath } from 'node:url';
import { configureOptionalDnsServers } from '../src/config/db.js';
import { businessDate, getReleaseMonthBounds, isReleaseMonth } from '../src/services/bookingPolicy.js';

const [firstMonth, lastMonth] = process.argv.slice(2);
if (!isReleaseMonth(firstMonth) || !isReleaseMonth(lastMonth) || firstMonth > lastMonth) {
  process.exitCode = 1;
  console.error('Cách dùng: node backend/scripts/planMonthlyMovieRelease.mjs YYYY-MM YYYY-MM');
} else {
  dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)), quiet: true });
  configureOptionalDnsServers();
  const deadline = setTimeout(() => {
    console.error('Hết thời gian chờ đọc MongoDB.');
    process.exit(1);
  }, 20000);
  try {
    await mongoose.connect(process.env.MONGODB_LIVE_URI || process.env.MONGODB_URI, {
      dbName: 'movietix_db', autoCreate: false, autoIndex: false, serverSelectionTimeoutMS: 7000,
    });
    const db = mongoose.connection.db;
    const start = new Date(firstMonth + '-01T00:00:00+07:00');
    const end = new Date(getReleaseMonthBounds(lastMonth).end + 'T23:59:59.999+07:00');
    const movies = await db.collection('movies').find({ releaseDate: { $gte: start, $lte: end } }, {
      projection: { slug: 1, releaseDate: 1, releaseEndDate: 1, releaseMonths: 1 },
    }).sort({ releaseDate: 1, slug: 1 }).toArray();
    const slots = await db.collection('showtimes').find({ movieId: { $in: movies.map(movie => movie._id) } }, {
      projection: { movieId: 1, startTime: 1 },
    }).toArray();
    const bookingsBySlot = await db.collection('bookings').aggregate([
      { $match: { showtimeId: { $in: slots.map(slot => slot._id) } } },
      { $group: { _id: '$showtimeId', count: { $sum: 1 } } },
    ]).toArray();
    const bookingCounts = new Map(bookingsBySlot.map(row => [String(row._id), row.count]));
    const plan = movies.map(movie => {
      const oldStart = businessDate(movie.releaseDate);
      const month = oldStart.slice(0, 7);
      const matching = slots.filter(slot => String(slot.movieId) === String(movie._id));
      return {
        movieId: String(movie._id), slug: movie.slug, oldStart,
        oldEnd: movie.releaseEndDate ? businessDate(movie.releaseEndDate) : null,
        plannedWindow: getReleaseMonthBounds(month),
        existingReleaseMonths: movie.releaseMonths ?? [],
        slots: matching.length,
        // Count booking records. One booking can include multiple seats.
        bookingCount: matching.reduce((count, slot) => count + (bookingCounts.get(String(slot._id)) ?? 0), 0),
        slotsOutsideMonth: matching.filter(slot => !businessDate(slot.startTime).startsWith(month)).length,
      };
    });
    const firstMonthSlots = await db.collection('showtimes').countDocuments({
      startTime: { $gte: start, $lte: new Date(getReleaseMonthBounds(firstMonth).end + 'T23:59:59.999+07:00') },
      cancelledAt: null,
    });
    console.log(JSON.stringify({ database: db.databaseName, firstMonthSlots, plan }, null, 2));
  } catch (error) {
    console.error('Không đọc được phương án đổi đợt chiếu.', error.name, error.code ?? '');
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
    clearTimeout(deadline);
  }
}
