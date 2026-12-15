import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import Room from '../models/Room.js';
import Movie from '../models/Movie.js';
import Showtime from '../models/Showtime.js';
import Booking from '../models/Booking.js';
import ShowtimeSeat from '../models/ShowtimeSeat.js';
import ShowtimeIncidentCase from '../models/ShowtimeIncidentCase.js';
import ShowtimeRoomTransfer from '../models/ShowtimeRoomTransfer.js';
import { businessDate, isMovieInReleaseWindow } from './bookingPolicy.js';
import { computeShowtimeLifecycle } from './showtimeLifecycleService.js';
import { roomUnavailable } from './roomMaintenance.js';
import { resolveCanonicalRoomType } from '../utils/roomLayoutConfig.js';
import { calculatePricesFromConfig } from './pricingConfigService.js';
import { getPricingConfigReadOnly, scheduleInRoom, ScheduleConflict } from '../controllers/adminController.js';

const dayMs = 86400000;
const minute = 60000;
const active = { cancelledAt: null, lifecycleStatus: { $ne: 'CANCELLED' } };
const roomType = resolveCanonicalRoomType;
const textId = String;
const key = value => textId(value._id);
const midnight = value => +new Date(businessDate(new Date(value)) + 'T00:00:00+07:00');
const overlaps = (a, b) => a.start < b.end && b.start < a.end;
const fail = message => { throw new ScheduleConflict(message); };

function day(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) fail('Ngày điều phối không hợp lệ.');
  const result = +new Date(value + 'T00:00:00+07:00');
  if (!Number.isFinite(result) || businessDate(new Date(result)) !== value) fail('Ngày điều phối không hợp lệ.');
  return result;
}

async function inventory(rows, now, session) {
  const ids = rows.map(row => row._id);
  const bookingIds = await Booking.distinct('showtimeId', { showtimeId: { $in: ids } }).session(session || null);
  const seats = await ShowtimeSeat.aggregate([
    { $match: { showtimeId: { $in: ids }, $or: [{ status: 'BOOKED' }, { bookingId: { $ne: null } },
      { status: 'HOLDING', holdExpiresAt: { $gt: now } }] } },
    { $group: { _id: '$showtimeId', sold: { $sum: { $cond: [{ $eq: ['$status', 'BOOKED'] }, 1, 0] } } } },
  ]).session(session || null);
  const intents = await mongoose.connection.db.collection('paymentintents').distinct('ticket.showtimeId',
    { 'ticket.showtimeId': { $in: [...ids, ...ids.map(textId)] } }, session ? { session } : {});
  return { sold: new Map(seats.map(row => [key(row), row.sold])),
    protectedIds: new Set([...bookingIds, ...seats.map(row => row._id), ...intents].map(textId)),
    paymentIds: new Set(intents.map(textId)), bookingIds: new Set(bookingIds.map(textId)) };
}

const canCoordinate = (slot, life, now, protectedIds) => Boolean(slot.roomId && slot.movieId?.duration > 0
  && life.lifecycleStatus === 'UPCOMING' && life.startTime > now && !protectedIds.has(key(slot)));

export async function readIncidentEligibility(slots, lifecycles, now) {
  const candidates = slots.filter(slot => lifecycles.get(key(slot))?.lifecycleStatus === 'UPCOMING');
  if (!candidates.length) return new Set();
  const { protectedIds } = await inventory(candidates, now);
  return new Set(candidates.filter(slot => canCoordinate(slot, lifecycles.get(key(slot)), now, protectedIds)).map(key));
}

async function readIncident(scope, session) {
  const now = new Date();
  const { mode, showtimeId, fromRoomId, startDate, endDate, showtimeIds } = scope;
  const validId = mongoose.isObjectIdOrHexString;
  if (!['SINGLE', 'RANGE', 'FUTURE'].includes(mode) || !validId(mode === 'SINGLE' ? showtimeId : fromRoomId)) fail('Chọn nguồn sự cố.');
  if (showtimeIds != null && (mode !== 'RANGE' || !Array.isArray(showtimeIds) || !showtimeIds.length
    || showtimeIds.length > 250 || !showtimeIds.every(validId))) fail('Danh sách suất điều phối không hợp lệ.');
  const selected = mode === 'SINGLE' ? await Showtime.findById(showtimeId).session(session || null).lean() : null;
  const source = await Room.findById(selected?.roomId || fromRoomId).session(session || null).lean();
  if (!source) fail('Không tìm thấy phòng nguồn.');
  const filter = { ...active, $or: [{ roomId: source._id }, { roomId: null, cinemaId: source.cinemaId,
    roomName: { $in: [source.name, source.shortName].filter(Boolean) } }] };
  if (mode === 'SINGLE') filter._id = showtimeId;
  else if (mode === 'RANGE') {
    const start = day(startDate), end = day(endDate) + dayMs;
    if (start >= end || end - start > 31 * dayMs) fail('Chọn khoảng ngày hợp lệ, tối đa 31 ngày.');
    filter.startTime = { $gte: new Date(start), $lt: new Date(end) };
  } else {
    filter.startTime = { $gte: new Date(+now - dayMs) };
  }
  if (showtimeIds != null) filter._id = { $in: showtimeIds };
  let rooms = await Room.find({ cinemaId: source.cinemaId }).sort({ _id: 1 }).session(session || null).lean();
  if (session) {
    const locked = [];
    for (const room of rooms) locked.push(await Room.findByIdAndUpdate(room._id, { $inc: { scheduleRevision: 1 } },
      { session, returnDocument: 'after' }).lean());
    rooms = locked;
  }
  const roomMap = new Map(rooms.map(room => [key(room), room]));
  const currentSource = roomMap.get(key(source));
  const origin = (await Showtime.find(filter).sort({ startTime: 1, _id: 1 }).limit(251)
    .populate('movieId', 'title duration releaseDate releaseEndDate releaseMonths status').session(session || null).lean())
    .filter(slot => !scope.maintenanceOnly || roomUnavailable(currentSource, slot.startTime, computeShowtimeLifecycle(slot, now).cleaningEndTime))
    .filter(slot => mode !== 'FUTURE' || +computeShowtimeLifecycle(slot, now).cleaningEndTime > +now);
  if (showtimeIds != null && origin.length !== new Set(showtimeIds.map(String)).size) fail('Suất được chọn không còn thuộc phòng hoặc phạm vi điều phối.');
  if (!origin.length) fail('Không có suất thuộc phạm vi sự cố.');
  if (origin.length > 250) fail('Phạm vi vượt 250 suất. Chọn khoảng ngày ngắn hơn.');
  const before = midnight(origin[0].startTime) - dayMs;
  const after = midnight(origin.at(-1).startTime) + 9 * dayMs;
  const schedule = await Showtime.find({ ...active, cinemaId: source.cinemaId,
    startTime: { $gte: new Date(before), $lt: new Date(after) } })
    .populate('movieId', 'title duration releaseDate releaseEndDate releaseMonths status')
    .sort({ startTime: 1, _id: 1 }).session(session || null).lean();
  const parties = await inventory(schedule, now, session);
  const roomNames = new Map(rooms.flatMap(room => [room.name, room.shortName].filter(Boolean).map(name => [name, key(room)])));
  const slots = new Map(schedule.map(row => {
    const life = computeShowtimeLifecycle(row, now);
    const id = key(row);
    return [id, { id, row, movie: row.movieId, title: row.movieId?.title, cleaning: life.cleaningMinutes,
      start: +life.startTime, end: +life.cleaningEndTime, roomId: row.roomId ? textId(row.roomId) : roomNames.get(row.roomName),
      changeable: canCoordinate(row, life, now, parties.protectedIds),
      sold: parties.sold.get(id) || 0, payment: parties.paymentIds.has(id), hasBooking: parties.bookingIds.has(id), status: life.lifecycleStatus }];
  }));
  return { now: +now, mode, source: currentSource, rooms, roomMap, slots, restricted: showtimeIds != null,
    affected: origin.map(row => slots.get(key(row))) };
}

function placement(ctx, slot, room, start) {
  if (!slot.movie?.duration || !room || !Number.isFinite(start) || start <= ctx.now) return null;
  const dayStart = midnight(start);
  const end = start + (slot.movie.duration + slot.cleaning) * minute;
  if (start < dayStart + 480 * minute || start > dayStart + 1350 * minute || end > dayStart + 1560 * minute
    || !isMovieInReleaseWindow(slot.movie, businessDate(new Date(start))) || roomUnavailable(room, start, end)) return null;
  return { id: slot.id, roomId: key(room), start, end };
}

function conflicts(occupied, candidate) {
  return occupied.filter(other => other.roomId === candidate.roomId && overlaps(other, candidate));
}

function starts(slot, offset, occupied) {
  const dayStart = midnight(slot.start) + offset * dayMs;
  const original = slot.start + offset * dayMs;
  const boundaries = occupied.filter(item => item.end >= dayStart + 480 * minute && item.end <= dayStart + 1350 * minute)
    .map(item => Math.ceil(item.end / minute) * minute);
  return [...new Set([original, ...boundaries, ...Array.from({ length: 59 }, (_, index) => dayStart + (480 + index * 15) * minute)])]
    .sort((a, b) => Math.abs(a - original) - Math.abs(b - original) || a - b);
}

function propose(ctx, strategy) {
  const changes = [];
  const moving = ctx.affected.filter(slot => slot.changeable);
  let occupied = [...ctx.slots.values()].filter(slot => !moving.includes(slot));
  const all = ctx.rooms.filter(room => key(room) !== key(ctx.source));
  for (const slot of moving) {
    const same = all.filter(room => roomType(room) === roomType(ctx.roomMap.get(slot.roomId)));
    const different = all.filter(room => !same.includes(room));
    const allowed = strategy <= 2 ? same : [...same, ...different];
    const times = strategy === 1 ? [slot.start] : starts(slot, 0, occupied);
    if (strategy === 5) for (let offset = 1; offset <= 7; offset++) times.push(...starts(slot, offset, occupied));
    let chosen;
    for (const start of times) {
      for (const room of allowed) {
        const candidate = placement(ctx, slot, room, start);
        if (!candidate) continue;
        const collisions = conflicts(occupied, candidate);
        if (!collisions.length) { chosen = [candidate]; break; }
        const [other] = collisions;
        if (ctx.restricted || strategy !== 4 || collisions.length !== 1 || !other.changeable) continue;
        for (const spare of all.filter(item => key(item) !== other.roomId)) {
          const alternative = placement(ctx, other, spare, other.start);
          if (alternative && !conflicts([...occupied, candidate], alternative).length) {
            occupied = occupied.filter(item => item.id !== other.id);
            chosen = [candidate, alternative];
            break;
          }
        }
        if (chosen) break;
      }
      if (chosen) break;
    }
    if (!chosen) {
      if (strategy !== 6) return null;
      changes.push({ id: slot.id, roomId: null, start: null });
    } else {
      changes.push(...chosen);
      occupied.push(...chosen);
    }
  }
  return changes.length ? changes : null;
}

function summarize(ctx, strategy, changes) {
  const rows = changes.map(change => {
    const slot = ctx.slots.get(change.id);
    const target = ctx.roomMap.get(change.roomId);
    const source = ctx.roomMap.get(slot.roomId);
    return { id: slot.id, title: slot.title, sold: slot.sold,
      before: { roomId: slot.roomId, room: source.name, roomNumber: source.roomNumber, start: new Date(slot.start), end: new Date(slot.end) },
      after: target ? { roomId: change.roomId, room: target.name, roomNumber: target.roomNumber, start: new Date(change.start), end: new Date(change.end) } : null,
      capacityLost: Math.max(0, (source.totalSeats || 0) - (target?.totalSeats || 0)) };
  });
  const signature = createHash('sha256').update(JSON.stringify([strategy, rows])).digest('hex');
  return { strategy, signature, changes: rows, sold: rows.reduce((n, item) => n + item.sold, 0),
    capacityLost: rows.reduce((n, item) => n + item.capacityLost, 0), conflicts: 0,
    timingChanges: rows.filter(item => !item.after || +item.after.start !== +item.before.start).length };
}

function plans(ctx) {
  const signatures = new Set();
  return [1, 2, 3, 4, 5, 6].flatMap(strategy => {
    const result = propose(ctx, strategy);
    if (!result) return [];
    const fingerprint = JSON.stringify(result);
    if (signatures.has(fingerprint)) return [];
    signatures.add(fingerprint);
    return [summarize(ctx, strategy, result)];
  }).sort((a, b) => a.sold - b.sold || a.strategy - b.strategy || a.changes.length - b.changes.length || a.timingChanges - b.timingChanges);
}

const incidentKind = slot => slot.sold || slot.payment || slot.hasBooking ? 'CUSTOMER' : 'OPERATIONS';
const caseDetails = (record, slot) => ({
  showtimeId: slot.id, code: 'SC-' + key(record).toUpperCase(),
  reason: record.reason, status: record.status, kind: record.kind || incidentKind(slot),
});

export async function analyzeRoomIncident(scope) {
  const ctx = await readIncident(scope);
  const affectedIds = new Set(ctx.affected.map(slot => slot.id));
  const recorded = await ShowtimeIncidentCase.find({ _id: { $in: [...affectedIds] } }).lean();
  const cases = new Map(recorded.map(record => [key(record), record]));
  const conflictsById = new Map();
  for (const slot of ctx.affected) {
    for (const other of ctx.slots.values()) {
      if (other.roomId === slot.roomId || affectedIds.has(other.id) || !overlaps(slot, other)) continue;
      const room = ctx.roomMap.get(other.roomId);
      if (room) conflictsById.set(other.id, { id: other.id, title: other.title, room: room.name,
        start: new Date(other.start), end: new Date(other.end) });
    }
  }
  return { count: ctx.affected.length, rooms: ctx.rooms.length, plans: plans(ctx), conflicts: [...conflictsById.values()],
    affected: ctx.affected.map(({ id, title, sold, status, start, changeable }) => ({ id, title, sold, status, start: new Date(start), changeable })),
    protected: ctx.affected.filter(slot => !slot.changeable).map(slot => {
      const { id, title, sold, payment, status, start } = slot;
      const record = cases.get(id);
      return { id, title, sold, payment, status, start: new Date(start), kind: incidentKind(slot),
        handedOff: Boolean(record), incidentCase: record ? caseDetails(record, slot) : null };
    }) };
}

export async function applyRoomIncident(scope, signature, reason, adminId) {
  if (typeof reason !== 'string' || !reason.trim() || reason.length > 300) fail('Nhập lý do sự cố.');
  return mongoose.connection.transaction(async session => {
    const ctx = await readIncident(scope, session);
    const plan = plans(ctx).find(item => item.signature === signature);
    if (!plan) fail('Lịch hoặc thanh toán đã thay đổi. Hãy phân tích lại.');
    const pricing = await getPricingConfigReadOnly(session);
    const movies = new Map();
    for (const movieId of [...new Set(plan.changes.map(change => key(ctx.slots.get(change.id).movie)))].sort()) {
      const movie = await Movie.findByIdAndUpdate(movieId, { $inc: { releaseScheduleRevision: 1 } }, { session, returnDocument: 'after' });
      if (!movie) fail('Phim không còn khả dụng.');
      movies.set(movieId, movie);
    }
    const replacements = [];
    for (const change of plan.changes) {
      const updated = await Showtime.updateOne({ _id: change.id, ...active, startTime: { $eq: change.before.start, $gt: new Date() } },
        { $set: { cancelledAt: new Date(), isLocked: true, lifecycleStatus: 'CANCELLED', cancelReason: reason },
          $inc: { bookingRevision: 1 } }, { session });
      if (!updated.modifiedCount) fail('Suất đã bắt đầu hoặc thay đổi.');
    }
    for (const change of plan.changes) {
      let showtimeId;
      if (change.after) {
        const slot = ctx.slots.get(change.id);
        const room = ctx.roomMap.get(change.after.roomId);
        const movie = movies.get(key(slot.movie));
        const start = change.after.start;
        if (+change.after.end !== +start + (movie.duration + slot.cleaning) * minute
          || !isMovieInReleaseWindow(movie, businessDate(start))) fail('Kỳ chiếu hoặc thời lượng phim đã thay đổi.');
        const price = calculatePricesFromConfig({ ...room, roomName: room.name, startTime: start }, pricing, { preferRuleMatrix: true }).priceStandard;
        showtimeId = (await scheduleInRoom({ room, movie, start, price, pricing, session,
          cleaningMinutes: slot.cleaning, createdBy: adminId, replacesShowtimeId: change.id }))._id;
      }
      replacements.push({ previousId: change.id, showtimeId, before: change.before, after: change.after });
    }
    await ShowtimeRoomTransfer.create([{ cinemaId: ctx.source.cinemaId, fromRoomId: ctx.source._id,
      toRoomId: plan.changes.find(item => item.after)?.after.roomId || ctx.source._id,
      mode: ctx.mode, reason, createdBy: adminId, replacements }], { session });
    return { replacements, plan };
  });
}

export async function handoffRoomIncident(scope, reason, adminId) {
  if (typeof reason !== 'string' || !reason.trim() || reason.length > 300) fail('Nhập lý do sự cố.');
  return mongoose.connection.transaction(async session => {
    const ctx = await readIncident(scope, session);
    const protectedSlots = ctx.affected.filter(slot => !slot.changeable);
    if (!protectedSlots.length) fail('Không có suất cần bàn giao.');
    const cases = [];
    for (const slot of protectedSlots) {
      const bookingIds = await Booking.distinct('_id', { showtimeId: slot.id }).session(session);
      const recorded = await ShowtimeIncidentCase.findOneAndUpdate({ _id: slot.id }, { $setOnInsert: {
        roomId: slot.roomId, createdBy: adminId, reason, status: 'NEEDS_REVIEW', kind: incidentKind(slot),
      }, $addToSet: { bookingIds: { $each: bookingIds } } }, { session, upsert: true, returnDocument: 'after' }).lean();
      cases.push(caseDetails(recorded, slot));
    }
    return { count: cases.length, cases };
  });
}
