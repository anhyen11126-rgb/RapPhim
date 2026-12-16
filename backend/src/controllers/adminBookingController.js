import mongoose from 'mongoose';
import ExcelJS from 'exceljs';
import Booking from '../models/Booking.js';
import Showtime from '../models/Showtime.js';
import Movie from '../models/Movie.js';
import Room from '../models/Room.js';
import PaymentIntent from '../models/PaymentIntent.js';
import PaymentRefund from '../models/PaymentRefund.js';
import { bookingSalesStages } from '../services/bookingSalesService.js';
import { isMovieInReleaseWindow } from '../services/bookingPolicy.js';

const LIMIT = 30;
const SORT = { createdAt: -1, _id: -1 };
const ORDER_STATUSES = ['PENDING', 'PAID', 'CANCELLED', 'EXCHANGED'];
const PAYMENT_STATUSES = ['PENDING', 'SIMULATED', 'SANDBOX', 'VERIFIED', 'FAILED', 'LEGACY_UNVERIFIED'];
const METHODS = ['MOMO', 'VNPAY', 'CASH', 'ATM', 'VISA'];
const roomDisplayNames = new Map([
  ['6b01b798fe378d805c7c1799', 'IMAX 01'],
  ['6b01b798fe378d805c7c179a', 'IMAX 02'],
  ['6b01b798fe378d805c7c179b', 'IMAX 03'],
  ['6b01b798fe378d805c7c179c', 'Dolby 01'],
  ['6b01b798fe378d805c7c179d', 'Dolby 02'],
  ['6b01b798fe378d805c7c179e', 'Dolby 03'],
  ['6b01b798fe378d805c7c179f', 'Gold 01'],
  ['6b01b798fe378d805c7c17a0', 'Gold 02'],
  ['6b01b798fe378d805c7c17a1', 'Gold 03'],
]);
const dateFormat = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

class InvalidBookingFilter extends Error {}

function dateBoundary(value) {
  if (!value) return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new InvalidBookingFilter('Ngày không hợp lệ.');
  const parsed = new Date(value + 'T00:00:00+07:00');
  if (!Number.isFinite(+parsed) || new Date(+parsed + 7 * 3600000).toISOString().slice(0, 10) !== value) {
    throw new InvalidBookingFilter('Ngày không hợp lệ.');
  }
  return parsed;
}

function dateRange(from, to) {
  const first = dateBoundary(from);
  const last = dateBoundary(to);
  if (first && last && first > last) throw new InvalidBookingFilter('Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.');
  if (!first && !last) return null;
  return { ...(first && { $gte: first }), ...(last && { $lt: new Date(+last + 86400000) }) };
}

function optionalEnum(filter, field, value, values) {
  if (!value) return;
  if (!values.includes(value)) throw new InvalidBookingFilter('Giá trị bộ lọc không hợp lệ.');
  filter[field] = value;
}

function optionalId(filter, field, value) {
  if (!value) return;
  if (typeof value !== 'string' || !mongoose.isObjectIdOrHexString(value)) {
    throw new InvalidBookingFilter('Mã tham chiếu không hợp lệ.');
  }
  filter[field] = new mongoose.Types.ObjectId(value);
}

function lookup(model, localField, as, projection) {
  return [
    { $lookup: { from: model.collection.name, localField, foreignField: '_id', as, pipeline: [{ $project: projection }] } },
    { $set: { [as]: { $first: '$' + as } } },
  ];
}

function bookingMovieScope(query) {
  if (query.movieRoomPairs != null) {
    const raw = query.movieRoomPairs;
    if (typeof raw !== 'string' || raw.length > 12000 || query.movieId || query.movieIds) {
      throw new InvalidBookingFilter('Danh sách phim và phòng không hợp lệ.');
    }
    if (raw === 'none') return [{ $match: { _id: { $in: [] } } }];
    const pairs = new Map();
    for (const value of new Set(raw.split(','))) {
      const [movie, room, extra] = value.split(':');
      if (extra !== undefined || !mongoose.isObjectIdOrHexString(movie) || !mongoose.isObjectIdOrHexString(room)) {
        throw new InvalidBookingFilter('Cặp phim và phòng không hợp lệ.');
      }
      if (!pairs.has(movie)) pairs.set(movie, []);
      pairs.get(movie).push(new mongoose.Types.ObjectId(room));
    }
    return [{ $match: { $or: [...pairs].map(([movie, rooms]) => ({ movieRef: new mongoose.Types.ObjectId(movie), roomRef: { $in: rooms } })) } }];
  }
  const filter = {};
  if (query.movieIds == null) optionalId(filter, 'movieRef', query.movieId);
  else {
    if (query.movieId || typeof query.movieIds !== 'string' || query.movieIds.length > 2500) throw new InvalidBookingFilter('Danh sách phim không hợp lệ.');
    const ids = query.movieIds === 'none' ? [] : [...new Set(query.movieIds.split(','))];
    if (ids.length > 100 || !ids.every(mongoose.isObjectIdOrHexString)) throw new InvalidBookingFilter('Danh sách phim không hợp lệ.');
    filter.movieRef = { $in: ids.map(id => new mongoose.Types.ObjectId(id)) };
  }
  return Object.keys(filter).length ? [{ $match: filter }] : [];
}

const bookingMovieOptions = [
  { $match: { 'movieDoc._id': { $ne: null } } },
  { $group: { _id: '$movieDoc._id', title: { $first: '$movieDoc.title' } } },
  { $sort: { title: 1, _id: 1 } },
];

function bookingPipeline(query, includeMovieScope = true) {
  const early = {};
  const related = {};
  optionalId(early, '_id', query.id);
  optionalEnum(early, 'status', query.status, ORDER_STATUSES);
  optionalEnum(early, 'paymentStatus', query.paymentStatus, PAYMENT_STATUSES);
  optionalEnum(early, 'paymentMethod', query.paymentMethod, METHODS);
  const booked = dateRange(query.bookedFrom, query.bookedTo);
  const screening = dateRange(query.showFrom, query.showTo);
  const cancellation = dateRange(query.cancelFrom, query.cancelTo);
  if (booked) early.createdAt = booked;
  if (screening) related.showtimeStart = screening;
  if (cancellation) {
    early.cancelledAt = cancellation;
    early.$and = [{ status: 'CANCELLED' }];
  }
  optionalId(related, 'roomRef', query.roomId);
  optionalEnum(related, 'roomDoc.roomType', query.roomType, Room.schema.path('roomType').enumValues);
  if (query.search && typeof query.search !== 'string') throw new InvalidBookingFilter('Từ khóa không hợp lệ.');
  const search = query.search?.trim().slice(0, 120);
  if (search) {
    const phrase = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    related.$or = ['bookingCode', 'customerName', 'customerPhone', 'customerEmail', 'movieDoc.title']
      .map(field => ({ [field]: phrase }));
  }

  return [
    { $match: early },
    ...lookup(Showtime, 'showtimeId', 'slot', { movieId: 1, roomId: 1, roomName: 1, startTime: 1, endTime: 1, cancelledAt: 1 }),
    { $set: {
      movieRef: { $ifNull: ['$movieId', '$slot.movieId'] },
      roomRef: { $ifNull: ['$roomId', '$slot.roomId'] },
    } },
    ...lookup(Movie, 'movieRef', 'movieDoc', { title: 1, posterUrl: 1, poster: 1 }),
    ...lookup(Room, 'roomRef', 'roomDoc', { name: 1, roomType: 1 }),
    ...lookup(PaymentIntent, 'paymentIntentId', 'intent', {
      reference: 1, status: 1, amount: 1, transactionNo: 1, createdAt: 1, 'ticket.showtimeId': 1, 'ticket.showtimeStart': 1,
    }),
    { $set: {
      showtimeStart: { $cond: [
        { $and: [
          { $eq: ['$intent.ticket.showtimeId', '$showtimeId'] },
          { $eq: [{ $size: { $ifNull: ['$exchangeHistory', []] } }, 0] },
          { $eq: [{ $type: '$intent.ticket.showtimeStart' }, 'date'] },
        ] },
        '$intent.ticket.showtimeStart', '$slot.startTime',
      ] },
    } },
    { $match: related },
    ...(includeMovieScope ? bookingMovieScope(query) : []),
  ];
}

function viewBooking(row, includeDetail = false) {
  const seats = typeof row.seats === 'string' ? row.seats.split(',').map(seat => seat.trim()).filter(Boolean) : [];
  const seatCodes = seats.length ? seats : (row.priceSnapshot?.tickets ?? []).map(seat => seat.seatNumber).filter(Boolean);
  const sameRoom = row.roomRef && String(row.roomRef) === String(row.slot?.roomId);
  const booking = {
    id: String(row._id), bookingCode: row.bookingCode, customerName: row.customerName,
    customerPhone: row.customerPhone, customerEmail: row.customerEmail, createdAt: row.createdAt ?? null,
    cancelledAt: row.cancelledAt ?? null,
    status: row.status, paymentStatus: row.paymentStatus, paymentMethod: row.paymentMethod, paymentMode: row.paymentMode,
    seatCodes, totalAmount: row.totalAmount ?? null, refundStatus: row.refundStatus, refundAmount: row.refundAmount,
    salesNet: row.salesNet ?? null,
    showtime: {
      id: row.showtimeId ? String(row.showtimeId) : null,
      startTime: row.showtimeStart ?? null,
      endTime: +new Date(row.showtimeStart) === +new Date(row.slot?.startTime) ? row.slot?.endTime ?? null : null,
      cancelledAt: row.slot?.cancelledAt ?? null,
      movie: row.movieDoc ? { id: String(row.movieDoc._id), title: row.movieDoc.title, poster: row.movieDoc.posterUrl || row.movieDoc.poster } : null,
      roomId: row.roomRef ? String(row.roomRef) : null,
      roomName: roomDisplayNames.get(String(row.roomRef))
        || (sameRoom && row.slot?.roomName) || row.roomDoc?.name || null,
      roomType: row.roomDoc?.roomType ?? null,
    },
    hasTransactions: Boolean(row.intent || row.exchangeHistory?.length || (row.refundStatus && row.refundStatus !== 'NONE')),
    canPrint: row.status === 'PAID' && typeof row.qrToken === 'string' && Boolean(row.qrToken)
      && ['VERIFIED', 'SIMULATED', 'SANDBOX'].includes(row.paymentStatus),
  };
  if (!includeDetail) return booking;
  return {
    ...booking,
    paidAt: row.paidAt ?? null,
    cancelReason: row.cancelReason ?? null,
    cancelledByRole: row.cancelledByRole ?? null,
    checkedInAt: row.checkedInAt ?? null,
    concessions: row.concessions,
    priceSnapshot: row.priceSnapshot,
    exchangeHistory: row.exchangeHistory ?? [],
    transaction: row.intent ?? null,
    qrToken: booking.canPrint ? row.qrToken : null,
  };
}

function requestFailed(res, error) {
  if (res.headersSent) { res.destroy(); return; }
  if (error instanceof InvalidBookingFilter) { res.status(400).json({ message: error.message }); return; }
  console.error('Admin booking read failed:', error.name);
  res.status(500).json({ message: 'Không thể tải dữ liệu đặt vé.' });
}

export async function getAdminBookingFilters(req, res) {
  try {
    const { bookedFrom, bookedTo, showFrom, showTo, options } = req.query;
    const period = { bookedFrom, bookedTo, showFrom, showTo };
    const date = dateRange(showFrom ?? bookedFrom, showTo ?? bookedTo);
    const [movies, rooms, slots, orders] = await Promise.all([
      options === 'rooms' || options === 'pairs' ? [] : Booking.aggregate([...bookingPipeline(req.query, false), ...bookingMovieOptions]).allowDiskUse(true),
      Room.find().select('name roomNumber roomType').sort({ roomNumber: 1, name: 1, _id: 1 }).lean(),
      options === 'rooms' ? [] : Showtime.aggregate([
        { $match: { cancelledAt: null, lifecycleStatus: { $ne: 'CANCELLED' }, ...(date && { startTime: date }) } },
        { $group: { _id: { movie: '$movieId', room: '$roomId' }, dates: { $addToSet: {
          $dateToString: { date: '$startTime', format: '%Y-%m-%d', timezone: 'Asia/Ho_Chi_Minh' },
        } } } },
        ...lookup(Movie, '_id.movie', 'movieDoc', { title: 1, releaseDate: 1, releaseEndDate: 1, releaseMonths: 1 }),
      ]),
      options === 'rooms' ? [] : Booking.aggregate([
        ...bookingPipeline(period, false),
        { $group: { _id: { movie: '$movieRef', room: '$roomRef' }, movieDoc: { $first: '$movieDoc' } } },
      ]).allowDiskUse(true),
    ]);
    const roomOrder = new Map(rooms.map((room, index) => [String(room._id), { room, index }]));
    const catalogue = new Map();
    for (const { _id, movieDoc, dates } of [...slots, ...orders]) {
      const room = roomOrder.get(String(_id.room))?.room;
      if (!movieDoc || !room || (dates && !dates.some(day => day && isMovieInReleaseWindow(movieDoc, day)))) continue;
      const movieId = String(movieDoc._id);
      if (!catalogue.has(movieId)) catalogue.set(movieId, { _id: movieId, title: movieDoc.title, rooms: new Map() });
      catalogue.get(movieId).rooms.set(String(room._id), room);
    }
    res.json({
      movies,
      movieRooms: [...catalogue.values()].map(movie => ({ ...movie,
        rooms: [...movie.rooms.values()].sort((a, b) => roomOrder.get(String(a._id)).index - roomOrder.get(String(b._id)).index),
      })).sort((a, b) => a.title.localeCompare(b.title, 'vi') || a._id.localeCompare(b._id)),
      rooms: rooms.map(room => ({ ...room, displayName: roomDisplayNames.get(String(room._id)) || room.name })),
      roomTypes: [...new Set(rooms.map(room => room.roomType).filter(Boolean))],
    });
  } catch (error) { requestFailed(res, error); }
}

export async function getAdminBookings(req, res) {
  try {
    const page = Math.min(100000, Math.max(1, parseInt(req.query.page, 10) || 1));
    const sum = (condition, value = 1) => ({ $sum: { $cond: [condition, value, 0] } });
    const revenue = status => sum({ $eq: ['$paymentStatus', status] }, '$salesNet');
    const scope = bookingMovieScope(req.query);
    const [result] = await Booking.aggregate([
      ...bookingPipeline(req.query, false),
      ...bookingSalesStages(),
      { $facet: {
        movies: bookingMovieOptions,
        page: [...scope, { $sort: SORT }, { $skip: (page - 1) * LIMIT }, { $limit: LIMIT }],
        stats: [...scope, { $group: {
          _id: null, total: { $sum: 1 }, paid: sum({ $eq: ['$status', 'PAID'] }),
          cancelled: sum({ $eq: ['$status', 'CANCELLED'] }),
          verifiedRevenue: revenue('VERIFIED'), simulatedRevenue: revenue('SIMULATED'),
        } }],
      } },
    ]).allowDiskUse(true);
    const { total, paid, cancelled, verifiedRevenue, simulatedRevenue } = result.stats[0] ?? {
      total: 0, paid: 0, cancelled: 0, verifiedRevenue: 0, simulatedRevenue: 0,
    };
    res.json({ bookings: result.page.map(row => viewBooking(row)), movies: result.movies, page, limit: LIMIT, total,
      stats: { total, paid, cancelled, verifiedRevenue, simulatedRevenue } });
  } catch (error) { requestFailed(res, error); }
}

export async function getAdminBookingDetail(req, res) {
  try {
    const [row] = await Booking.aggregate([...bookingPipeline({ id: req.params.id }), ...bookingSalesStages()]);
    if (!row) return res.sendStatus(404);
    const booking = viewBooking(row, true);
    booking.refunds = row.paymentIntentId ? await PaymentRefund.find({ bookingId: row._id, intentId: row.paymentIntentId })
      .select('amount status transactionNo createdAt').sort({ createdAt: 1 }).lean() : [];
    res.json(booking);
  } catch (error) { requestFailed(res, error); }
}

const formatDate = value => {
  if (!value || !Number.isFinite(+new Date(value))) return null;
  return dateFormat.format(new Date(value)).replace(/[,]/g, '');
};

export async function exportAdminBookings(req, res) {
  try {
    const pipeline = bookingPipeline(req.query);
    const cursor = Booking.aggregate([...pipeline, ...bookingSalesStages(), { $sort: SORT }]).allowDiskUse(true).cursor({ batchSize: 200 });
    res.once('close', () => { void cursor.close().catch(() => {}); });
    res.attachment('don-dat-ve.xlsx');
    res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: res });
    workbook.creator = 'D’AVENOR CINEMA';
    const headers = ['STT', 'Mã vé', 'Khách hàng', 'Điện thoại', 'Email', 'Phim', 'Ngày đặt (VN)',
      'Giờ chiếu (VN)', 'Showtime ID', 'Phòng', 'Room ID', 'Loại phòng', 'Ghế', 'Số ghế', 'Combo', 'Tổng tiền (VND)',
      'Phương thức', 'Trạng thái đơn', 'Trạng thái thanh toán', 'Ngày hủy (VN)', 'Trạng thái hoàn tiền', 'Số tiền hoàn (VND)', 'Doanh thu bán thuần (VND)'];
    let index = 0;
    let sheet;
    let paid = 0, cancelled = 0, verifiedRevenue = 0, simulatedRevenue = 0;
    const nextSheet = () => {
      sheet?.commit();
      sheet = workbook.addWorksheet('Đơn vé ' + (Math.floor(index / 1048575) + 1));
      sheet.columns = headers.map(header => ({ header, width: header === 'Phim' || header === 'Ghế' ? 38 : 24 }));
    };
    nextSheet();
    for await (const row of cursor) {
      if (res.destroyed) return;
      if (index && index % 1048575 === 0) nextSheet();
      const b = viewBooking(row);
      if (b.status === 'CANCELLED') cancelled++;
      if (b.status === 'PAID') {
        paid++;
        if (b.paymentStatus === 'VERIFIED') verifiedRevenue += b.salesNet;
        if (b.paymentStatus === 'SIMULATED') simulatedRevenue += b.salesNet;
      }
      sheet.addRow([++index, b.bookingCode, b.customerName, b.customerPhone, b.customerEmail, b.showtime.movie?.title,
        formatDate(b.createdAt), formatDate(b.showtime.startTime), b.showtime.id, b.showtime.roomName,
        b.showtime.roomId, b.showtime.roomType, b.seatCodes.join(', '), b.seatCodes.length,
        row.concessions, b.totalAmount, b.paymentMethod, b.status, b.paymentStatus,
        formatDate(b.cancelledAt), b.refundStatus, b.refundAmount, b.salesNet]).commit();
    }
    sheet.commit();
    const summary = workbook.addWorksheet('Tổng hợp');
    summary.columns = [{ width: 36 }, { width: 24 }];
    for (const row of [['Tổng đơn', index], ['Đã thanh toán', paid], ['Đã hủy', cancelled],
      ['Doanh thu đã xác minh', verifiedRevenue], ['Doanh thu mô phỏng', simulatedRevenue]]) {
      summary.addRow(row).commit();
    }
    summary.commit();
    await workbook.commit();
  } catch (error) { requestFailed(res, error); }
}
