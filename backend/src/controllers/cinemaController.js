import { roomUnavailable } from '../services/roomMaintenance.js';
import mongoose from 'mongoose';
import Cinema from '../models/Cinema.js';
import Showtime from '../models/Showtime.js';
import ShowtimeSeat from '../models/ShowtimeSeat.js';
import Movie from '../models/Movie.js';
import TicketPricingConfig from '../models/TicketPricingConfig.js';
import {
  ensurePricingConfig,
  calculatePricesFromConfig,
  detectFormatKey,
} from '../services/pricingConfigService.js';
import { ACTIVE_CINEMA_ROOM_TYPES, resolveCanonicalRoomType } from '../utils/roomLayoutConfig.js';
import { computeShowtimeLifecycle } from '../services/showtimeLifecycleService.js';
import { bookingOpenTime, getBookingPolicy, businessDate, getMovieReleaseStatus, isMovieInReleaseWindow, isMoviePublic, startsAfterPublicMonth, isBeforeSalesWindow } from '../services/bookingPolicy.js';
import { summarizeReviews, verifyMovieReviewAttendance } from '../services/reviewSummary.js';

export const DEFAULT_CINEMA_BANNER = '/images/cinemas/davenor-flagship-cinema.jpg';

export const resolveCinemaImage = (imageUrl = '') => {
  const clean = String(imageUrl || '').trim();
  if (!clean || clean.includes('photo-1517604931442') || clean.includes('images.unsplash.com')) {
    return DEFAULT_CINEMA_BANNER;
  }
  return clean;
};

export const syncCinemaBanners = async (_req, res) => {
  try {
    const result = await Cinema.updateMany(
      {
        $or: [
          { image: { $exists: false } },
          { image: '' },
          { image: { $regex: 'images\\.unsplash\\.com', $options: 'i' } },
        ],
      },
      { $set: { image: DEFAULT_CINEMA_BANNER } }
    );
    return res.json({ modifiedCount: result.modifiedCount });
  } catch (err) {
    return res.status(500).json({ message: 'Không thể đồng bộ ảnh cụm rạp.' });
  }
};

// Lấy danh sách rạp (kèm lọc theo thành phố, quận huyện, công nghệ, tìm kiếm)
export const getCinemas = async (req, res) => {
  try {
    const { city, district, tech, search } = req.query;
    const filter = { archivedAt: null };

    if (city && city !== 'Tất cả khu vực' && city !== 'Tất cả quận') {
      filter.city = { $regex: new RegExp(`^${city.trim()}$`, 'i') };
    }

    if (district && district !== 'Tất cả quận' && district !== 'Tất cả khu vực' && district !== 'Tất cả') {
      filter.district = { $regex: new RegExp(district.trim(), 'i') };
    }

    if (tech && tech !== 'Tất cả' && !ACTIVE_CINEMA_ROOM_TYPES.includes(tech)) {
      filter.tags = tech;
    }

    if (search) {
      filter.$or = [
        { name: { $regex: search, $options: 'i' } },
        { address: { $regex: search, $options: 'i' } },
        { district: { $regex: search, $options: 'i' } },
      ];
    }

    const cinemas = await Cinema.find(filter).sort({ isFlagship: -1, createdAt: 1 }).lean();

    // Khử trùng lặp theo tên cụm rạp (ưu tiên cụm rạp Flagship chính nếu DB còn bản ghi dư)
    const seenNames = new Set();
    const uniqueCinemas = [];
    for (const c of cinemas) {
      const key = `${(c.name || '').trim().toLowerCase()}|${(c.city || '').trim().toLowerCase()}`;
      if (seenNames.has(key)) continue;
      seenNames.add(key);
      uniqueCinemas.push(c);
    }

    const formatted = uniqueCinemas.map((c) => ({
      ...c,
      tags: [...ACTIVE_CINEMA_ROOM_TYPES],
      image: resolveCinemaImage(c.image),
      id: c._id.toString(),
    }));

    res.json(formatted);
  } catch (error) {
    res.status(500).json({ message: 'Lỗi khi lấy danh sách rạp', error: error.message });
  }
};

// Hàm hỗ trợ tự động khởi tạo và lưu trực tiếp suất chiếu vào MongoDB Atlas nếu ngày đó chưa có lịch
const autoSeedCinemaShowtimes = async (cinema, targetDate) => {
  try {
    const movies = await Movie.find({});
    if (!movies || movies.length === 0) return;

    const dayOfWeek = targetDate.getDay();
    const isWeekend = dayOfWeek === 0 || dayOfWeek === 5 || dayOfWeek === 6;

    // Ưu tiên lấy các bộ phim đang được kích hoạt chiếu (NOW_SHOWING) trong cơ sở dữ liệu
    const nowShowingMovies = movies.filter((m) => m.status === 'NOW_SHOWING');
    const selectedMovies = nowShowingMovies.length >= 3 ? nowShowingMovies : movies.slice(0, 5);

    // Chuẩn hóa 3 phòng chiếu đặc quyền duy nhất: IMAX Laser, Dolby Atmos, Gold Class
    const roomConfigs = [
      {
        roomName: 'Phòng IMAX Laser',
        formatFeature: 'IMAX Laser 2D • Màn hình cong khổ lớn 4K Laser',
        formatType: 'imax',
        slots: [
          { hour: 9, minute: 30 },
          { hour: 10, minute: 30 },
          { hour: 14, minute: 0 },
          { hour: 16, minute: 30 },
          { hour: 19, minute: 30 },
          { hour: 22, minute: 50 },
        ],
      },
      {
        roomName: 'Phòng Dolby Atmos',
        formatFeature: '2D Dolby Atmos • Hệ thống âm thanh vòm 360°',
        formatType: '2d',
        slots: [
          { hour: 9, minute: 30 },
          { hour: 10, minute: 30 },
          { hour: 14, minute: 0 },
          { hour: 16, minute: 30 },
          { hour: 19, minute: 30 },
          { hour: 22, minute: 20 },
        ],
      },
      {
        roomName: 'Phòng Gold Class',
        formatFeature: 'Gold Class Luxury • Ghế Da Recliner & Dịch Vụ VIP',
        formatType: 'gold_class',
        slots: [
          { hour: 9, minute: 30 },
          { hour: 10, minute: 30 },
          { hour: 14, minute: 0 },
          { hour: 16, minute: 30 },
          { hour: 19, minute: 30 },
          { hour: 22, minute: 15 },
        ],
      },
    ];

    const standardRows = ['A', 'B', 'C', 'D'];
    const vipRows = ['E', 'F', 'G'];
    const vipRowHSeats = [
      { row: 'H', col: 1, seatNumber: 'H1-2' },
      { row: 'H', col: 3, seatNumber: 'H3-4' },
      { row: 'H', col: 5, seatNumber: 'H5-6' },
      { row: 'H', col: 7, seatNumber: 'H7-8' },
    ];

    const pricingConfig = await ensurePricingConfig();

    for (let rIdx = 0; rIdx < roomConfigs.length; rIdx++) {
      const room = roomConfigs[rIdx];
      const assignedMovie = selectedMovies[rIdx % selectedMovies.length];

      for (const slot of room.slots) {
        const startTime = new Date(targetDate);
        startTime.setHours(slot.hour, slot.minute, 0, 0);

        const calculatedPrice = calculatePricesFromConfig(
          {
            roomName: room.roomName,
            formatFeature: room.formatFeature,
            startTime,
          },
          pricingConfig,
          { preferRuleMatrix: true }
        ).priceStandard;

        const showtime = await Showtime.create({
          cinemaId: cinema._id,
          movieId: assignedMovie._id,
          roomName: room.roomName,
          formatFeature: room.formatFeature,
          startTime,
          price: calculatedPrice,
        });

        const seats = [];
        for (const row of standardRows) {
          for (let col = 1; col <= 12; col++) {
            seats.push({
              showtimeId: showtime._id,
              seatNumber: `${row}${col}`,
              row,
              col,
              type: 'STANDARD',
              status: (col === 4 && row === 'C') ? 'BOOKED' : 'AVAILABLE',
            });
          }
        }
        for (const row of vipRows) {
          for (let col = 1; col <= 12; col++) {
            seats.push({
              showtimeId: showtime._id,
              seatNumber: `${row}${col}`,
              row,
              col,
              type: 'VIP',
              status: (col === 8 && row === 'E') ? 'BOOKED' : 'AVAILABLE',
            });
          }
        }
        for (const vipSeat of vipRowHSeats) {
          seats.push({
            showtimeId: showtime._id,
            seatNumber: vipSeat.seatNumber,
            row: vipSeat.row,
            col: vipSeat.col,
            type: 'VIP',
            status: 'AVAILABLE',
          });
        }
        await ShowtimeSeat.insertMany(seats);
      }
    }
  } catch (err) {
    console.warn('⚠️ [AutoSeed] Lỗi khi tạo lịch chiếu rạp:', err.message);
  }
};

let hasSynced3D = false;

export const ensure3DShowtimesSynced = async () => {
  return;
};

// Lấy chi tiết 1 rạp kèm toàn bộ lịch chiếu & số ghế trống thực tế
export const getCinemaShowtimes = async (req, res) => {
  try {
    const policy = await getBookingPolicy();
    const published = req.query.view === 'published';
    const { id } = req.params;
    const { date } = req.query; // YYYY-MM-DD (tùy chọn)

    let cinema = null;
    if (mongoose.Types.ObjectId.isValid(id)) {
      cinema = await Cinema.findById(id).lean();
    } else {
      cinema = await Cinema.findOne({ slug: id }).lean();
      if (!cinema) {
        const slugClean = id.replace(/^cinema-danang-/, '');
        cinema = await Cinema.findOne({
          $or: [
            { slug: { $regex: slugClean, $options: 'i' } },
            { name: { $regex: slugClean, $options: 'i' } },
          ],
        }).lean();
      }
    }

    if (!cinema) {
      return res.status(404).json({ message: 'Không tìm thấy cụm rạp yêu cầu' });
    }
    if (cinema.archivedAt) {
      cinema = await Cinema.findOne({ _id: cinema.canonicalCinemaId, archivedAt: null, isFlagship: true }).lean();
      if (!cinema) return res.sendStatus(404);
    } else if (!cinema.isFlagship) {
      const flagship = await Cinema.findOne({ isFlagship: true, name: cinema.name, city: cinema.city })
        .sort({ createdAt: 1, _id: 1 }).lean();
      if (flagship) cinema = flagship;
    }

    // Xác định khoảng thời gian của ngày cần xem lịch chiếu chuẩn theo giờ địa phương
    let startOfDay, endOfDay;
    if (date) {
      const parts = date.split('-').map(Number);
      if (parts.length === 3 && !isNaN(parts[0]) && !isNaN(parts[1]) && !isNaN(parts[2])) {
        startOfDay = new Date(parts[0], parts[1] - 1, parts[2], 0, 0, 0, 0);
        endOfDay = new Date(parts[0], parts[1] - 1, parts[2], 23, 59, 59, 999);
      } else {
        startOfDay = new Date(date);
        startOfDay.setHours(0, 0, 0, 0);
        endOfDay = new Date(date);
        endOfDay.setHours(23, 59, 59, 999);
      }
    } else {
      startOfDay = new Date();
      startOfDay.setHours(0, 0, 0, 0);
      endOfDay = new Date();
      endOfDay.setDate(endOfDay.getDate() + 3); // Lấy 3 ngày tới nếu chưa chọn ngày
      endOfDay.setHours(23, 59, 59, 999);
    }

    if (published && date) {
      const localStart = new Date(date + 'T00:00:00+07:00');
      if (!Number.isFinite(localStart.getTime()) || localStart.toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }) !== date) return res.sendStatus(400);
      startOfDay = localStart;
      endOfDay = new Date(localStart.getTime() + 86400000 - 1);
    }
    if (startsAfterPublicMonth(startOfDay)) return res.sendStatus(404);

    // Truy vấn song song suất chiếu, cấu hình giá và phim trong tháng (loại bỏ 2*N truy vấn tuần tự)
    const now = new Date();
    const monthQueryPromise =
      published && date
        ? (() => {
            const monthStart = new Date(date.slice(0, 7) + '-01T00:00:00+07:00');
            const nextMonth = new Date(monthStart.getTime() + 32 * 86400000);
            const nextKey = nextMonth.toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).slice(0, 7);
            const monthEnd = new Date(nextKey + '-01T00:00:00+07:00');
            return Showtime.find({
              cinemaId: cinema._id,
              startTime: { $gte: monthStart, $lt: monthEnd },
              cancelledAt: null,
              isLocked: { $ne: true },
            }).select('movieId startTime').lean().then(async (monthlyShowtimes) => {
              const byMovie = new Map();
              for (const slot of monthlyShowtimes) {
                const key = String(slot.movieId);
                if (!byMovie.has(key)) byMovie.set(key, []);
                byMovie.get(key).push(slot);
              }
              const monthMovies = await Movie.find({
                status: { $ne: 'ENDED' },
                $or: [{ releaseMonths: date.slice(0, 7) }, { releaseMonths: { $exists: false }, releaseDate: { $gte: monthStart, $lt: monthEnd } }],
              })
                .select('title releaseDate releaseEndDate releaseMonths status')
                .sort({ releaseDate: 1, title: 1 })
                .lean();
              return monthMovies.map(movie => ({
                ...movie,
                releaseStatus: getMovieReleaseStatus(movie, byMovie.get(String(movie._id)) || [], now),
              })).filter(movie => isMoviePublic(movie, movie.releaseStatus, now));
            });
          })()
        : Promise.resolve(undefined);

    const [rawShowtimes, pricingConfig, monthMovies] = await Promise.all([
      Showtime.find({
        cinemaId: cinema._id,
        startTime: { $gte: startOfDay, $lte: endOfDay },
        cancelledAt: null,
        isLocked: { $ne: true },
      })
        .sort({ startTime: 1 })
        .select('_id movieId roomId roomName formatFeature startTime endTime cleaningMinutes cleaningEndTime lifecycleStatus price')
        .populate('movieId', 'title slug ageRating posterUrl poster duration genre releaseDate releaseEndDate releaseMonths status reviews')
        .populate('roomId', 'name shortName roomType formatFeature totalSeats status maintenance.startTime maintenance.endTime')
        .lean(),
      TicketPricingConfig.findOne({ configKey: 'MAIN_PRICING_CONFIG' }).lean(),
      monthQueryPromise,
    ]);

    const showtimes = rawShowtimes.filter(st => {
      const slot = computeShowtimeLifecycle(st, now);
      return slot.lifecycleStatus === 'UPCOMING' && !roomUnavailable(st.roomId, slot.startTime, slot.cleaningEndTime);
    });

    // Gom đếm ghế trống (tính cả HOLDING đã hết hạn) bằng 1 truy vấn aggregate duy nhất thay vì 2*N countDocuments
    const showtimeIds = showtimes.map((st) => st._id);
    const seatCountsRaw = showtimeIds.length
      ? await ShowtimeSeat.aggregate([
          { $match: { showtimeId: { $in: showtimeIds } } },
          {
            $group: {
              _id: '$showtimeId',
              total: { $sum: 1 },
              available: {
                $sum: {
                  $cond: [
                    {
                      $or: [
                        { $eq: ['$status', 'AVAILABLE'] },
                        {
                          $and: [
                            { $eq: ['$status', 'HOLDING'] },
                            {
                              $or: [
                                { $eq: ['$holdExpiresAt', null] },
                                { $lte: ['$holdExpiresAt', now] },
                              ],
                            },
                          ],
                        },
                      ],
                    },
                    1,
                    0,
                  ],
                },
              },
            },
          },
        ])
      : [];
    const seatCountsMap = new Map(seatCountsRaw.map((row) => [String(row._id), row]));

    // Nhóm các suất chiếu theo từng Phim
    const moviesMap = new Map();
    const scheduledMovies = new Map(showtimes.filter(st => st.movieId).map(st => [String(st.movieId._id), st.movieId]));
    const verifiedMovies = await verifyMovieReviewAttendance([...scheduledMovies.values()]);
    const verifiedMovieById = new Map(verifiedMovies.map(movie => [String(movie._id), movie]));

    for (const st of showtimes) {
      if (!st.movieId) continue;

      const movie = verifiedMovieById.get(String(st.movieId._id));
      if (published && !isMovieInReleaseWindow(movie, businessDate(st.startTime))) continue;
      const movieIdStr = movie._id.toString();

      if (!moviesMap.has(movieIdStr)) {
        const releaseStatus = getMovieReleaseStatus(movie, [st], now);
        if (!isMoviePublic(movie, releaseStatus, now)) continue;
        const { rating, ratingCount } = summarizeReviews(movie.reviews);
        moviesMap.set(movieIdStr, {
          id: movieIdStr,
          title: movie.title,
          releaseDate: movie.releaseDate,
          releaseStatus,
          originalTitle: movie.slug || movie.title,
          ageRating: movie.ageRating || 'P',
          poster: movie.posterUrl || movie.poster,
          duration: `${movie.duration || 120} phút`,
          genre: movie.genre || 'Hành động',
          rating,
          ratingCount,
          roomsMap: new Map(),
        });
      }

      const seatStat = seatCountsMap.get(String(st._id));
      const availableSeatsCount = seatStat?.available ?? 0;
      const totalSeatsCount = seatStat?.total ?? st.roomId?.totalSeats ?? 88;

      const movieEntry = moviesMap.get(movieIdStr);
      const roomName = st.roomId?.name || st.roomName || 'Phòng 01 - Tiêu chuẩn';
      const canonicalRoomType = resolveCanonicalRoomType(st);
      const stPrices = calculatePricesFromConfig(
        {
          ...st,
          room: st.roomId,
          roomId: st.roomId,
          roomType: canonicalRoomType,
          roomName,
        },
        pricingConfig
      );

      if (!movieEntry.roomsMap.has(roomName)) {
        movieEntry.roomsMap.set(roomName, {
          roomId: st.roomId?._id?.toString() || null,
          name: roomName,
          roomType: canonicalRoomType,
          feature: st.formatFeature || st.roomId?.formatFeature || 'Âm thanh vòm Dolby Atmos',
          priceText: '',
          showtimes: [],
        });
      }

      const timeStr = new Date(st.startTime).toLocaleTimeString('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Asia/Ho_Chi_Minh',
      });
      const opensLater = isBeforeSalesWindow(st.startTime, now, policy);

      movieEntry.roomsMap.get(roomName).showtimes.push({
        id: st._id.toString(),
        time: timeStr,
        price: stPrices.priceStandard,
        priceStandard: stPrices.priceStandard,
        priceVip: stPrices.priceVip,
        availableSeats: availableSeatsCount,
        totalSeats: totalSeatsCount,
        opensLater,
        saleStatus: opensLater ? 'COMING_SOON' : 'OPEN_FOR_SALE',
        bookingOpenTime: bookingOpenTime(st.startTime, policy),
        seatText: opensLater ? 'Sắp mở bán' : `còn ${availableSeatsCount} chỗ`,
        statusColor: availableSeatsCount <= 10 ? 'text-amber-400' : 'text-emerald-400',
      });
    }

    // Chuyển cấu trúc Map thành Array cho Frontend render (đồng bộ mô tả khoảng giá thực tế của các suất trong phòng)
    const formattedMovies = Array.from(moviesMap.values()).map((m) => {
      const rooms = Array.from(m.roomsMap.values()).map((room) => {
        const stdPrices = room.showtimes.map((s) => s.priceStandard).filter(Number.isFinite);
        const vipPrices = room.showtimes.map((s) => s.priceVip).filter(Number.isFinite);
        const minStd = stdPrices.length ? Math.min(...stdPrices) : 45000;
        const maxStd = stdPrices.length ? Math.max(...stdPrices) : minStd;
        const minVip = vipPrices.length ? Math.min(...vipPrices) : minStd + 20000;
        const maxVip = vipPrices.length ? Math.max(...vipPrices) : minVip;

        const stdText =
          minStd === maxStd
            ? `${minStd.toLocaleString('vi-VN')}đ`
            : `${minStd.toLocaleString('vi-VN')}đ - ${maxStd.toLocaleString('vi-VN')}đ`;
        const vipText =
          minVip === maxVip
            ? `${minVip.toLocaleString('vi-VN')}đ`
            : `${minVip.toLocaleString('vi-VN')}đ - ${maxVip.toLocaleString('vi-VN')}đ`;

        return {
          ...room,
          priceText: `Tiêu chuẩn: ${stdText} • VIP: ${vipText}`,
        };
      });

      return {
        id: m.id,
        title: m.title,
        releaseDate: m.releaseDate,
        releaseStatus: m.releaseStatus,
        originalTitle: m.originalTitle,
        ageRating: m.ageRating,
        poster: m.poster,
        duration: m.duration,
        genre: m.genre,
        rating: m.rating,
        ratingCount: m.ratingCount,
        rooms,
      };
    });

    res.set('Cache-Control', 'no-store');
    res.json({
      cinema: {
        ...cinema,
        image: resolveCinemaImage(cinema.image),
        id: cinema._id.toString(),
      },
      movies: formattedMovies,
      ...(published && { monthMovies }),
    });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi khi lấy lịch chiếu của rạp', error: error.message });
  }
};

// Tạo rạp mới (Admin)
export const createCinema = async (req, res) => {
  try {
    const data = req.body;
    if (!data.name || !data.address) {
      return res.status(400).json({ message: 'Tên và địa chỉ rạp là bắt buộc' });
    }

    const slug =
      data.name
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^\w\s-]/g, '')
        .replace(/[\s_-]+/g, '-') +
      '-' +
      Date.now();

    const cinema = await Cinema.create({
      ...data,
      slug,
    });

    res.status(201).json({
      ...cinema.toObject(),
      id: cinema._id.toString(),
    });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi tạo rạp mới', error: error.message });
  }
};

