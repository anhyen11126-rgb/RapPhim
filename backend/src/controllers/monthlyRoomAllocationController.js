import crypto from 'node:crypto';
import mongoose from 'mongoose';
import MonthlyRoomAllocation from '../models/MonthlyRoomAllocation.js';
import Room from '../models/Room.js';
import Movie from '../models/Movie.js';
import Showtime from '../models/Showtime.js';
import Booking from '../models/Booking.js';
import ShowtimeSeat from '../models/ShowtimeSeat.js';
import { ACTIVE_CINEMA_ROOM_TYPES, resolveCanonicalRoomType } from '../utils/roomLayoutConfig.js';
import { businessDate, getReleaseMonthBounds, isMovieInReleaseWindow, isReleaseMonth } from '../services/bookingPolicy.js';
import { computeShowtimeLifecycle } from '../services/showtimeLifecycleService.js';
import { calculatePricesFromConfig } from '../services/pricingConfigService.js';
import { getPricingConfigReadOnly, scheduleInRoom, ScheduleConflict } from './adminController.js';

const oid = mongoose.isObjectIdOrHexString;
const key = String;
const DAY = 86400000;
const active = { cancelledAt: null, lifecycleStatus: { $ne: 'CANCELLED' } };
const conflict = message => { throw new ScheduleConflict(message); };
const reject = message => { throw Object.assign(new Error(message), { status: 400 }); };

function scope(req) {
  const { cinemaId, month } = req.params;
  if (!oid(cinemaId) || !isReleaseMonth(month)) reject('Rạp hoặc tháng không hợp lệ.');
  return { cinemaId, month };
}

function monthWindow(month) {
  const { start, end } = getReleaseMonthBounds(month);
  return { from: new Date(start + 'T00:00:00+07:00'), until: new Date(+new Date(end + 'T00:00:00+07:00') + DAY) };
}

function guardRevision(plan, revision) {
  if (!Number.isSafeInteger(revision) || revision < 0) reject('Phiên bản phân bổ không hợp lệ.');
  if ((plan?.revision || 0) !== revision) conflict('Phân bổ đã thay đổi. Vui lòng tải lại.');
}

async function readRooms(cinemaId, session) {
  const rows = await Room.find({ cinemaId }).sort({ roomNumber: 1 }).session(session || null).lean();
  return rows.map(room => ({ ...room, roomType: resolveCanonicalRoomType(room) }))
    .filter(room => ACTIVE_CINEMA_ROOM_TYPES.includes(room.roomType));
}

async function lockRooms(rooms, session) {
  const locked = [];
  for (const id of [...new Set(rooms.map(key))].sort()) {
    const room = await Room.findByIdAndUpdate(id, { $inc: { scheduleRevision: 1 } },
      { returnDocument: 'after', session }).lean();
    if (!room) conflict('Danh mục phòng đã thay đổi.');
    locked.push({ ...room, roomType: resolveCanonicalRoomType(room) });
  }
  return locked;
}

const wrap = fn => async (req, res) => {
  try { res.json(await fn(req)); }
  catch (error) {
    const status = error.status || (error instanceof ScheduleConflict || error.code === 11000 ? 409 : 500);
    if (status === 500) console.error('Monthly room allocation:', error.name);
    res.status(status).json({ message: status === 500 ? 'Không thể xử lý phân bổ phòng.' : error.message });
  }
};

function eligible(movie, month) {
  const period = monthWindow(month);
  const firstDay = getReleaseMonthBounds(month).start;
  const release = movie.releaseDate ? businessDate(movie.releaseDate) : firstDay;
  return Number(movie.duration) > 0 && (movie.releaseMonths
    ? isMovieInReleaseWindow(movie, firstDay)
    : new Date(release + 'T00:00:00+07:00') < period.until && isMovieInReleaseWindow(movie, release > firstDay ? release : firstDay));
}

export const getMonthlyRoomAllocation = wrap(async req => {
  const query = scope(req);
  const period = monthWindow(query.month);
  const [plan, rooms, movies, showtimes] = await Promise.all([
    MonthlyRoomAllocation.findOne(query).lean(),
    readRooms(query.cinemaId),
    Movie.find({ $or: [{ releaseMonths: query.month }, { releaseDate: { $gte: period.from, $lt: period.until } }] })
      .select('title duration status releaseDate releaseEndDate releaseMonths').sort({ title: 1 }).lean(),
    Showtime.countDocuments({ cinemaId: query.cinemaId, startTime: { $gte: period.from, $lt: period.until }, ...active }),
  ]);
  return { plan, rooms, movies: movies.filter(movie => eligible(movie, query.month)), showtimes };
});

async function validateDraft(input, rooms, month, session) {
  if (!Array.isArray(input) || input.length > rooms.length) reject('Danh sách phân bổ không hợp lệ.');
  const byRoom = new Map(rooms.map(room => [key(room._id), room]));
  const byType = new Set(), used = new Set();
  const draft = input.map(item => {
    const room = byRoom.get(key(item.roomId));
    if (!room || !oid(item.movieId) || used.has(key(room._id))) reject('Phòng hoặc phim không hợp lệ, hoặc phòng bị trùng.');
    const pairing = key(item.movieId) + '/' + room.roomType;
    if (byType.has(pairing)) reject('Mỗi phim chỉ được gán một phòng thuộc mỗi loại.');
    used.add(key(room._id));
    byType.add(pairing);
    return { roomId: room._id, movieId: item.movieId, roomType: room.roomType };
  });
  const ids = [...new Set(draft.map(item => key(item.movieId)))].sort();
  const movies = [];
  for (const id of ids) {
    const movie = await Movie.findByIdAndUpdate(id, { $inc: { releaseScheduleRevision: 1 } },
      { session, returnDocument: 'after' }).lean();
    if (!movie || !eligible(movie, month)) reject('Có phim không đủ điều kiện phát hành trong tháng.');
    movies.push(movie);
  }
  return { draft, movies };
}

export const saveMonthlyRoomDraft = wrap(async req => {
  const query = scope(req);
  return mongoose.connection.transaction(async session => {
    const catalog = await readRooms(query.cinemaId, session);
    const rooms = await lockRooms(catalog.map(room => room._id), session);
    if (!rooms.length) reject('Rạp chưa có danh mục phòng.');
    const plan = await MonthlyRoomAllocation.findOne(query).session(session).lean();
    guardRevision(plan, req.body.expectedRevision);
    const { draft } = await validateDraft(req.body.assignments, rooms, query.month, session);
    return MonthlyRoomAllocation.findOneAndUpdate(query, { $set: { draft }, $inc: { revision: 1 } },
      { upsert: true, returnDocument: 'after', session }).lean();
  });
});

export const publishMonthlyRoomAllocation = wrap(async req => {
  const query = scope(req);
  const period = monthWindow(query.month);
  return mongoose.connection.transaction(async session => {
    const catalog = await readRooms(query.cinemaId, session);
    const rooms = await lockRooms(catalog.map(room => room._id), session);
    const plan = await MonthlyRoomAllocation.findOne(query).session(session);
    guardRevision(plan, req.body.expectedRevision);
    if (!plan?.draft) reject('Hãy lưu phương án nháp trước khi công bố.');
    if (plan.transfers.length) conflict('Tháng đã có lịch sử điều chuyển; giữ nguyên phương án gốc.');
    const { draft, movies } = await validateDraft(plan.draft, rooms, query.month, session);
    if (movies.length !== 3 || rooms.length !== 9 || draft.length !== rooms.length
      || ACTIVE_CINEMA_ROOM_TYPES.some(type => rooms.filter(room => room.roomType === type).length !== 3)) {
      reject('Cần đủ 9 phòng và 3 phim; mỗi phim có một phòng IMAX, Dolby và Gold.');
    }
    const byRoom = new Map(draft.map(item => [key(item.roomId), key(item.movieId)]));
    const history = await Showtime.find({ cinemaId: query.cinemaId, ...active,
      startTime: { $gte: period.from, $lt: period.until } }).select('roomId movieId').session(session).lean();
    if (history.some(slot => byRoom.get(key(slot.roomId)) !== key(slot.movieId))) {
      conflict('Tháng có lịch hiện hữu lệch phân bổ. Không thay đổi các suất đã có qua thao tác công bố.');
    }
    plan.assignments = draft;
    plan.publishedAt = new Date();
    plan.publishedBy = req.admin._id;
    plan.revision++;
    await plan.save({ session });
    return plan;
  });
});

function transferInput(plan, body, now) {
  if (!plan?.publishedAt) conflict('Tháng chưa công bố phân bổ.');
  const period = monthWindow(plan.month);
  const parse = input => {
    if (typeof input !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(input)) reject('Thời gian phải theo giờ Việt Nam.');
    const date = new Date(input + ':00+07:00');
    if (!Number.isFinite(+date) || new Date(+date + 25200000).toISOString().slice(0, 16) !== input) reject('Ngày giờ không hợp lệ.');
    return date;
  };
  const from = parse(body.from);
  if (from <= now || from < period.from || from >= period.until) reject('Mốc phải ở tương lai và trong tháng.');
  if (body.restoreId) {
    if (!oid(body.restoreId)) reject('Mã điều chuyển không hợp lệ.');
    const old = plan.transfers.find(item => key(item._id) === key(body.restoreId));
    if (!old || old.restoredFrom || from <= old.from || from >= old.until) conflict('Không thể khôi phục tại mốc này.');
    return { fromRoomId: old.toRoomId, toRoomId: old.fromRoomId, movieId: old.movieId, from, until: old.until, reason: old.reason, restoreId: old._id };
  }
  const original = plan.assignments.find(item => key(item.roomId) === key(body.fromRoomId));
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  const until = body.untilMonthEnd === true ? period.until : parse(body.until);
  if (!original || !oid(body.toRoomId) || key(body.toRoomId) === key(original.roomId)
    || until <= from || until > period.until || !reason || reason.length > 300) reject('Phòng, khoảng điều chuyển hoặc lý do không hợp lệ.');
  return { fromRoomId: original.roomId, toRoomId: new mongoose.Types.ObjectId(body.toRoomId), movieId: original.movieId,
    from, until, reason, allowDifferentType: body.allowDifferentType === true };
}

async function transferImpact(plan, change, rooms, now, session) {
  const origin = rooms.find(room => key(room._id) === key(change.fromRoomId));
  const target = rooms.find(room => key(room._id) === key(change.toRoomId));
  if (!origin || !target || [origin, target].some(room => key(room.cinemaId) !== key(plan.cinemaId))
    || !ACTIVE_CINEMA_ROOM_TYPES.includes(target.roomType)) reject('Phòng đích phải thuộc cùng rạp.');
  if (target.status !== 'ACTIVE') conflict('Phòng đích đang bảo trì.');
  const differentType = origin.roomType !== target.roomType;
  if (!change.restoreId && differentType && !change.allowDifferentType) {
    conflict('Ưu tiên cùng loại phòng. Nếu dùng loại khác, cần xác nhận.');
  }
  const movedRooms = [origin._id, target._id];
  if (plan.transfers.some(t => key(t._id) !== key(change.restoreId)
    && +t.from < +change.until && Math.min(+t.until, t.restoredFrom ? +t.restoredFrom : Infinity) > +change.from
    && [t.fromRoomId, t.toRoomId].some(id => movedRooms.some(room => key(room) === key(id))))) {
    conflict('Phòng đã có điều chuyển trùng thời gian.');
  }

  const slots = await Showtime.find({ cinemaId: plan.cinemaId, ...active,
    $or: [{ roomId: { $in: movedRooms } }, { roomId: null, roomName: { $in: [origin.name, origin.shortName, target.name, target.shortName].filter(Boolean) } }],
    startTime: { $gte: new Date(+change.from - DAY), $lt: change.until } })
    .populate('movieId', 'duration releaseDate releaseEndDate releaseMonths status').sort({ startTime: 1, _id: 1 }).session(session || null).lean();
  const intervals = slots.map(slot => ({ slot, life: computeShowtimeLifecycle(slot, now) }))
    .filter(({ life }) => life.cleaningEndTime > change.from);
  const source = intervals.filter(({ slot }) => key(slot.roomId) === key(origin._id));
  const occupied = intervals.filter(({ slot }) => key(slot.roomId) === key(target._id));
  const ids = source.map(({ slot }) => slot._id);
  const bookingIds = await Booking.distinct('showtimeId', { showtimeId: { $in: ids } }).session(session || null);
  const seatIds = await ShowtimeSeat.distinct('showtimeId', { showtimeId: { $in: ids },
    $or: [{ status: 'BOOKED' }, { bookingId: { $ne: null } }, { status: 'HOLDING', holdExpiresAt: { $gt: now } }] }).session(session || null);
  const intentIds = await mongoose.connection.db.collection('paymentintents').distinct('ticket.showtimeId',
    { 'ticket.showtimeId': { $in: [...ids, ...ids.map(key)] } }, session ? { session } : {});
  const protectedIds = new Set([...bookingIds, ...seatIds, ...intentIds].map(key));
  const blockers = intervals.filter(({ slot }) => !slot.roomId).map(({ slot }) => ({ id: slot._id, reason: 'Suất cũ thiếu Room ID.', startTime: slot.startTime }));
  for (const { slot, life } of occupied) {
    if (key(slot.movieId?._id) !== key(change.movieId) || life.startTime < change.from || life.cleaningEndTime > change.until) {
      blockers.push({ id: slot._id, startTime: slot.startTime, reason: 'Phòng đích đã có lịch phim khác hoặc suất giao ranh giới điều chuyển.' });
    }
  }
  const pricing = await getPricingConfigReadOnly(session);
  const move = [];
  for (const { slot, life } of source) {
    let reason;
    if (life.lifecycleStatus !== 'UPCOMING' || life.startTime < change.from || life.cleaningEndTime > change.until) {
      reason = 'Suất đã bắt đầu hoặc giao ranh giới điều chuyển.';
    } else if (key(slot.movieId?._id) !== key(change.movieId)) {
      reason = 'Suất nguồn thuộc phim khác.';
    } else if (protectedIds.has(key(slot._id))) {
      reason = 'Có đơn, ghế đã đặt/giữ hoặc payment intent. Cần xử lý riêng.';
    } else if (!slot.movieId || !isMovieInReleaseWindow(slot.movieId, businessDate(slot.startTime))
      || +life.endTime - +life.startTime !== Number(slot.movieId.duration) * 60000) {
      reason = 'Kỳ phát hành hoặc thời lượng hiện tại khác lịch đã lưu.';
    } else if (occupied.some(o => o.life.startTime < life.cleaningEndTime && o.life.cleaningEndTime > life.startTime)
      || move.some(o => +o.startTime < +life.cleaningEndTime && +o.cleaningEndTime > +life.startTime)) {
      reason = 'Giờ chiếu hoặc dọn phòng chồng lịch tại phòng đích.';
    }
    if (reason) blockers.push({ id: slot._id, startTime: slot.startTime, reason });
    else move.push({ id: slot._id, startTime: slot.startTime, cleaningMinutes: life.cleaningMinutes,
      cleaningEndTime: life.cleaningEndTime, price: calculatePricesFromConfig({ ...target, roomName: target.name,
        startTime: slot.startTime }, pricing, { preferRuleMatrix: true }).priceStandard });
  }
  const signature = crypto.createHash('sha256')
    .update(JSON.stringify([key(plan._id), plan.revision, change, differentType, move, blockers])).digest('hex');
  return { signature, move, blockers, differentType, pricing };
}

export const previewMonthlyTransfer = wrap(async req => {
  const plan = await MonthlyRoomAllocation.findOne(scope(req)).lean();
  guardRevision(plan, req.body.expectedRevision);
  const now = new Date(), change = transferInput(plan, req.body, now);
  const { pricing, ...impact } = await transferImpact(plan, change, await readRooms(plan.cinemaId), now);
  return { ...impact, change, revision: plan.revision };
});

export const confirmMonthlyTransfer = wrap(async req => mongoose.connection.transaction(async session => {
  const query = scope(req);
  const inputPlan = await MonthlyRoomAllocation.findOne(query).session(session).lean();
  guardRevision(inputPlan, req.body.expectedRevision);
  const now = new Date(), change = transferInput(inputPlan, req.body, now);
  const rooms = await lockRooms([change.fromRoomId, change.toRoomId], session);
  const plan = await MonthlyRoomAllocation.findOne(query).session(session);
  guardRevision(plan, req.body.expectedRevision);
  const impact = await transferImpact(inputPlan, change, rooms, now, session);
  if (impact.signature !== req.body.signature || impact.blockers.length) conflict('Tác động đã thay đổi hoặc có suất cần xử lý riêng. Hãy xem trước lại.');
  const target = rooms.find(room => key(room._id) === key(change.toRoomId));
  if (change.restoreId) {
    const original = plan.transfers.id(change.restoreId);
    original.restoredAt = now;
    original.restoredFrom = change.from;
    original.restoredBy = req.admin._id;
  } else {
    plan.transfers.push({ ...change, confirmedAt: now, confirmedBy: req.admin._id });
  }
  plan.revision++;
  await plan.save({ session });
  const replacements = [];
  for (const item of impact.move) {
    const original = await Showtime.findOneAndUpdate({ _id: item.id, ...active, startTime: { $gt: new Date() } }, {
      $set: { isLocked: true, cancelledAt: now, lifecycleStatus: 'CANCELLED', cancelReason: change.reason },
      $inc: { bookingRevision: 1 },
    }, { session, returnDocument: 'after' });
    if (!original) conflict('Một suất đã bắt đầu hoặc đã thay đổi.');
    const movie = await Movie.findByIdAndUpdate(change.movieId, { $inc: { releaseScheduleRevision: 1 } }, { session, returnDocument: 'after' });
    if (!movie) conflict('Phim không còn khả dụng.');
    const replacement = await scheduleInRoom({ room: target, movie, start: item.startTime, price: item.price,
      cleaningMinutes: item.cleaningMinutes, pricing: impact.pricing, session, createdBy: req.admin._id,
      replacesShowtimeId: original._id });
    replacements.push({ previousId: original._id, showtimeId: replacement._id });
  }
  return { plan, replacements };
}));
