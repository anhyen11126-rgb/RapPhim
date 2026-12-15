import { analyzeRoomIncident, applyRoomIncident, handoffRoomIncident } from '../services/roomIncident.js';
import { roomUnavailable } from '../services/roomMaintenance.js';
﻿import crypto from 'node:crypto';
import mongoose from 'mongoose';
import Room from '../models/Room.js';
import Movie from '../models/Movie.js';
import Showtime from '../models/Showtime.js';
import Booking from '../models/Booking.js';
import ShowtimeSeat from '../models/ShowtimeSeat.js';
import ShowtimeRoomTransfer from '../models/ShowtimeRoomTransfer.js';
import { resolveCanonicalRoomType } from '../utils/roomLayoutConfig.js';
import { businessDate, isMovieInReleaseWindow } from '../services/bookingPolicy.js';
import { computeShowtimeLifecycle } from '../services/showtimeLifecycleService.js';
import { calculatePricesFromConfig } from '../services/pricingConfigService.js';
import { getPricingConfigReadOnly, scheduleInRoom, ScheduleConflict } from './adminController.js';

const oid = mongoose.isObjectIdOrHexString;
const active = { cancelledAt: null, lifecycleStatus: { $ne: 'CANCELLED' } };
const DAY = 86400000;
const equals = (a, b) => String(a) === String(b);
const conflict = message => { throw new ScheduleConflict(message); };
const invalid = message => { throw Object.assign(new Error(message), { status: 400 }); };

const wrap = handler => async (req, res) => {
  try { res.json(await handler(req)); }
  catch (error) {
    const status = error.status || (error instanceof ScheduleConflict ? 409 : 500);
    if (status === 500) console.error('Showtime room transfer:', error.name);
    res.status(status).json({ message: status === 500 ? 'Không thể xử lý điều chuyển.' : error.message });
  }
};

function parseDay(text) {
  if (typeof text !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(text)) invalid('Ngày điều chuyển không hợp lệ.');
  const date = new Date(text + 'T00:00:00+07:00');
  if (!Number.isFinite(+date) || businessDate(date) !== text) invalid('Ngày điều chuyển không hợp lệ.');
  return date;
}

async function readChange(body, session) {
  const { mode, toRoomId, showtimeId } = body;
  const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason : '';
  if (!['SINGLE', 'RANGE', 'FUTURE'].includes(mode) || !oid(toRoomId) || !reason || reason.length > 300) {
    invalid('Chọn phạm vi, phòng đích và lý do điều chuyển.');
  }
  let fromRoomId = body.fromRoomId;
  let filter = {};
  if (mode === 'SINGLE') {
    if (!oid(showtimeId)) invalid('Chọn đúng suất chiếu.');
    const slot = await Showtime.findById(showtimeId).select('roomId').session(session || null).lean();
    if (!slot?.roomId) invalid('Không tìm thấy suất có phòng vật lý.');
    fromRoomId = String(slot.roomId);
    filter = { _id: showtimeId };
  } else if (mode === 'RANGE') {
    const start = parseDay(body.startDate), end = parseDay(body.endDate);
    if (start > end) invalid('Ngày kết thúc phải từ ngày bắt đầu.');
    filter = { startTime: { $gte: start, $lt: new Date(+end + DAY) } };
  }
  if (!oid(fromRoomId) || equals(fromRoomId, toRoomId)) invalid('Phòng nguồn và phòng đích phải khác nhau.');
  return { mode, fromRoomId, toRoomId, showtimeId, filter, reason, maintenanceOnly: body.maintenanceOnly === true, allowDifferentType: body.allowDifferentType === true };
}

async function getRooms(change, session) {
  const rooms = [];
  for (const id of [change.fromRoomId, change.toRoomId].sort()) {
    const query = session
      ? Room.findByIdAndUpdate(id, { $inc: { scheduleRevision: 1 } }, { session, returnDocument: 'after' })
      : Room.findById(id);
    const room = await query.lean();
    if (!room) invalid('Không tìm thấy phòng đã chọn.');
    rooms.push(room);
  }
  const source = rooms.find(room => equals(room._id, change.fromRoomId));
  const target = rooms.find(room => equals(room._id, change.toRoomId));
  if (!equals(source.cinemaId, target.cinemaId)) invalid('Hai phòng phải thuộc cùng rạp.');
  if (target.status !== 'ACTIVE') conflict('Phòng đích đang bảo trì.');
  return { source, target };
}

async function impact(change, { source, target }, session) {
  const now = new Date();
  const differentType = resolveCanonicalRoomType(source) !== resolveCanonicalRoomType(target);
  if (differentType && !change.allowDifferentType) conflict('Ưu tiên cùng loại phòng; xác nhận nếu dùng loại khác.');
  const fromRoom = { $or: [{ roomId: source._id }, { roomId: null, cinemaId: source.cinemaId,
    roomName: { $in: [source.name, source.shortName].filter(Boolean) } }] };
  const candidates = await Showtime.find({ ...active, ...fromRoom, ...change.filter,
    startTime: { ...change.filter.startTime, $gt: now } }).populate('movieId', 'title duration releaseDate releaseEndDate releaseMonths status')
    .sort({ startTime: 1, _id: 1 }).session(session || null).lean();
  const origin = change.maintenanceOnly ? candidates.filter(slot =>
    roomUnavailable(source, slot.startTime, computeShowtimeLifecycle(slot, now).cleaningEndTime)) : candidates;
  if (!origin.length) conflict('Không có suất tương lai đủ phạm vi để xem trước.');
  const ids = origin.map(slot => slot._id);
  const booked = await Booking.distinct('showtimeId', { showtimeId: { $in: ids } }).session(session || null);
  const seats = await ShowtimeSeat.distinct('showtimeId', { showtimeId: { $in: ids },
    $or: [{ status: 'BOOKED' }, { bookingId: { $ne: null } }, { status: 'HOLDING', holdExpiresAt: { $gt: now } }] }).session(session || null);
  const intents = await mongoose.connection.db.collection('paymentintents').distinct('ticket.showtimeId',
    { 'ticket.showtimeId': { $in: [...ids, ...ids.map(String)] } }, session ? { session } : {});
  const protectedIds = new Set([...booked, ...seats, ...intents].map(String));
  const existing = await Showtime.find({ ...active,
    $or: [{ roomId: target._id }, { roomId: null, cinemaId: target.cinemaId, roomName: { $in: [target.name, target.shortName].filter(Boolean) } }],
    startTime: { $gte: new Date(+origin[0].startTime - DAY), $lt: new Date(+origin.at(-1).startTime + DAY) },
  }).populate('movieId', 'title duration').session(session || null).lean();
  const occupied = existing.map(slot => ({ ...computeShowtimeLifecycle(slot, now), id: slot._id, title: slot.movieId?.title }));
  const pricing = await getPricingConfigReadOnly(session);
  const move = [], blockers = [];
  for (const slot of origin) {
    const life = computeShowtimeLifecycle(slot, now);
    const day = new Date(businessDate(slot.startTime) + 'T00:00:00+07:00');
    const mins = (+slot.startTime - +day) / 60000;
    const overlap = occupied.find(other => other.startTime < life.cleaningEndTime && other.cleaningEndTime > life.startTime);
    let reason;
    if (!slot.roomId) reason = 'Suất cũ thiếu Room ID.';
    else if (protectedIds.has(String(slot._id))) reason = 'Có đơn, ghế đã đặt/giữ hoặc payment intent. Cần xử lý vé riêng.';
    else if (life.lifecycleStatus !== 'UPCOMING' || mins < 480 || mins > 1350 || (+life.cleaningEndTime - +day) / 60000 > 1560) {
      reason = 'Suất không còn thuộc khung giờ có thể thay thế.';
    } else if (!slot.movieId || !isMovieInReleaseWindow(slot.movieId, businessDate(slot.startTime))
      || +life.endTime - +life.startTime !== Number(slot.movieId.duration) * 60000) reason = 'Kỳ chiếu hoặc thời lượng phim đã đổi.';
    else if ([...occupied, ...move].some(other => other.startTime < life.cleaningEndTime && other.cleaningEndTime > life.startTime)) {
      reason = 'Suất chiếu hoặc thời gian dọn phòng chồng lịch phòng đích.';
    }
    const maintenance = roomUnavailable(target, life.startTime, life.cleaningEndTime);
    if (maintenance || overlap || reason) blockers.push({ id: slot._id, title: slot.movieId?.title, startTime: slot.startTime,
      status: maintenance ? 'MAINTENANCE' : overlap ? 'CONFLICT' : 'PROTECTED',
      conflict: overlap && { id: overlap.id, title: overlap.title, startTime: overlap.startTime, endTime: overlap.cleaningEndTime },
      reason: maintenance ? 'Phòng đích bảo trì trong khung giờ này.' : reason });
    else move.push({ id: slot._id, title: slot.movieId.title, movieId: slot.movieId._id, startTime: slot.startTime,
      cleaningMinutes: life.cleaningMinutes, cleaningEndTime: life.cleaningEndTime,
      price: calculatePricesFromConfig({ ...target, roomName: target.name, startTime: slot.startTime }, pricing, { preferRuleMatrix: true }).priceStandard });
  }
  const signature = crypto.createHash('sha256').update(JSON.stringify([change, differentType, move, blockers])).digest('hex');
  const suggestions = [];
  if (!session && origin.length === 1 && blockers.some(item => item.conflict || item.status === 'MAINTENANCE')) {
    const slot = origin[0];
    const day = +new Date(businessDate(slot.startTime) + 'T00:00:00+07:00');
    const duration = +computeShowtimeLifecycle(slot, now).cleaningEndTime - +slot.startTime;
    for (let minute = 480; minute <= 1350 && suggestions.length < 3; minute += 15) {
      const start = day + minute * 60000;
      if (start <= +now || start + duration > day + 1560 * 60000 || roomUnavailable(target, start, start + duration)
        || occupied.some(other => +other.startTime < start + duration && +other.cleaningEndTime > start)) continue;
      suggestions.push(new Date(start));
    }
  }
  return { move, blockers, differentType, signature, pricing, suggestions };

}

export const previewShowtimeRoomTransfer = wrap(async req => {
  const change = await readChange(req.body || {});
  const { pricing, ...result } = await impact(change, await getRooms(change));
  return result;
});

export const confirmShowtimeRoomTransfer = wrap(async req => mongoose.connection.transaction(async session => {
  const change = await readChange(req.body || {}, session);
  const rooms = await getRooms(change, session);
  const result = await impact(change, rooms, session);
  const same = result.signature === req.body.signature;
  if (!same || result.blockers.length || !result.move.length) conflict('Tác động đã đổi hoặc có suất cần xử lý riêng. Hãy xem trước lại.');
  const movies = new Map(), replacements = [];
  for (const id of [...new Set(result.move.map(item => String(item.movieId)))].sort()) {
    const movie = await Movie.findByIdAndUpdate(id, { $inc: { releaseScheduleRevision: 1 } }, { session, returnDocument: 'after' });
    if (!movie) conflict('Phim không còn khả dụng.');
    movies.set(id, movie);
  }
  for (const item of result.move) {
    const original = await Showtime.findOneAndUpdate({ _id: item.id, ...active, startTime: { $gt: new Date() } }, {
      $set: { isLocked: true, cancelledAt: new Date(), lifecycleStatus: 'CANCELLED', cancelReason: change.reason },
      $inc: { bookingRevision: 1 },
    }, { session, returnDocument: 'after' });
    if (!original) conflict('Suất đã bắt đầu hoặc đã thay đổi.');
    const movie = movies.get(String(item.movieId));
    if (Number(movie.duration) * 60000 + item.cleaningMinutes * 60000 !== +item.cleaningEndTime - +item.startTime
      || !isMovieInReleaseWindow(movie, businessDate(item.startTime))) conflict('Phim đã thay đổi; hãy xem trước lại.');
    const replacement = await scheduleInRoom({ room: rooms.target, movie, start: item.startTime, price: item.price,
      cleaningMinutes: item.cleaningMinutes, pricing: result.pricing, session, createdBy: req.admin._id,
      replacesShowtimeId: original._id });
    replacements.push({ previousId: original._id, showtimeId: replacement._id,
      before: { roomId: rooms.source._id, room: rooms.source.name, start: original.startTime, end: original.endTime },
      after: { roomId: rooms.target._id, room: rooms.target.name, start: replacement.startTime, end: replacement.endTime } });
  }
  const [history] = await ShowtimeRoomTransfer.create([{ cinemaId: rooms.source.cinemaId, mode: change.mode,
    fromRoomId: rooms.source._id, toRoomId: rooms.target._id, reason: change.reason,
    createdBy: req.admin._id, replacements }], { session });
  return { history, replacements };
}));

export const listShowtimeRoomTransfers = wrap(async req => {
  if (!oid(req.query.cinemaId)) invalid('Chọn rạp để xem lịch sử.');
  return ShowtimeRoomTransfer.find({ cinemaId: req.query.cinemaId })
    .populate('fromRoomId toRoomId', 'name roomType').sort({ createdAt: -1 }).limit(50).lean();
});

export const getShowtimeRoomOptions = wrap(async req => {
  if (!oid(req.body?.mode === 'SINGLE' ? req.body.showtimeId : req.body?.fromRoomId)) invalid('Chọn nguồn điều chuyển.');
  const sourceId = req.body.mode === 'SINGLE'
    ? (await Showtime.findById(req.body.showtimeId).select('roomId').lean())?.roomId : req.body.fromRoomId;
  const source = sourceId && await Room.findById(sourceId).lean();
  if (!source) invalid('Không tìm thấy phòng nguồn.');
  const targets = await Room.find({ cinemaId: source.cinemaId, _id: { $ne: source._id } }).lean();
  return Promise.all(targets.map(async target => {
    const change = await readChange({ ...req.body, toRoomId: String(target._id), reason: 'Kiểm tra phòng', allowDifferentType: true });
    const { blockers, move, suggestions, differentType } = await impact(change, { source, target });
    return { roomId: target._id, differentType, blockers, move, suggestions, status:
      blockers.some(item => item.status === 'MAINTENANCE') ? 'MAINTENANCE' :
        blockers.some(item => item.status === 'CONFLICT') ? 'CONFLICT' : 'AVAILABLE' };
  }));
});

export const analyzeShowtimeIncident = wrap(req => analyzeRoomIncident(req.body || {}));
export const confirmShowtimeIncident = wrap(req => applyRoomIncident(req.body?.scope || {},
  req.body?.signature, req.body?.reason, req.admin._id));

export const handoffShowtimeIncident = wrap(req => handoffRoomIncident(req.body?.scope || {}, req.body?.reason, req.admin._id));
