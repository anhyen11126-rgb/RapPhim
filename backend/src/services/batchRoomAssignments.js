import BatchMonthlyRoom from '../models/BatchMonthlyRoom.js';
import Showtime from '../models/Showtime.js';
import Room from '../models/Room.js';
import mongoose from 'mongoose';
import { businessDate, getReleaseMonthBounds } from './bookingPolicy.js';
import { resolveCanonicalRoomType } from '../utils/roomLayoutConfig.js';

function invalid(message) {
  throw Object.assign(new Error(message), { code: 'INVALID_ROOM_ASSIGNMENT' });
}

export function validateBatchAssignments(input, movies, rooms, eligibleMonths) {
  const assignments = input ?? (movies.length === 1
    ? rooms.map(room => ({ roomId: String(room._id), movieId: movies[0] })) : []);
  if (!Array.isArray(assignments) || !assignments.length) invalid('Chọn phim cho mỗi phòng.');
  const roomIndex = new Map(rooms.map(room => [String(room._id), room]));
  const mapping = new Map(), pairs = new Set(), assignedRooms = new Set(), assignedMovies = new Set();
  for (const assignment of assignments) {
    const { roomId, movieId } = assignment || {};
    const room = roomIndex.get(roomId);
    if (!room || !movies.includes(movieId)) invalid('Phòng hoặc phim không hợp lệ.');
    const pair = String(room.cinemaId) + '/' + movieId + '/' + resolveCanonicalRoomType(room);
    if (pairs.has(pair)) invalid('Mỗi phim chỉ chọn một phòng cho mỗi loại.');
    for (const month of eligibleMonths.get(movieId) || []) {
      const key = month + '/' + roomId;
      if (mapping.has(key)) invalid('Mỗi phòng chỉ được gán một phim trong cùng tháng.');
      mapping.set(key, movieId);
    }
    pairs.add(pair);
    assignedRooms.add(roomId);
    assignedMovies.add(movieId);
  }
  if (assignedRooms.size !== rooms.length) invalid('Mỗi phòng đã chọn cần ít nhất một phim.');
  if (assignedMovies.size !== movies.length) invalid('Mỗi phim đã chọn cần ít nhất một phòng.');
  return mapping;
}

const filmKey = item => [item.cinemaId, item.month, item.movieId, item.roomType].join('/');
const roomKey = item => [item.cinemaId, item.month, item.roomId].join('/');
const pairKey = item => roomKey(item) + '/' + item.movieId;
const id = String;

async function readAssignments(cinemaIds, startDate, endDate, session) {
  const fromMonth = startDate.slice(0, 7), toMonth = endDate.slice(0, 7);
  const where = { cinemaId: { $in: cinemaIds } };
  const knownRooms = await Room.find(where).session(session || null).lean();
  const roomIndex = new Map(knownRooms.map(room => [id(room._id), room]));
  const names = new Map(knownRooms.flatMap(room => [room.name, room.shortName].filter(Boolean)
    .map(name => [id(room.cinemaId) + '/' + name, room])));
  const stored = await BatchMonthlyRoom.find({ ...where, month: { $gte: fromMonth, $lte: toMonth } }).session(session || null).lean();
  const monthScope = { ...where, startTime: {
    $gte: new Date(getReleaseMonthBounds(fromMonth).start + 'T00:00:00+07:00'),
    $lte: new Date(getReleaseMonthBounds(toMonth).end + 'T23:59:59.999+07:00'),
  } };
  const showtimes = await Showtime.find(monthScope)
    .select('roomId roomName movieId cinemaId startTime cancelledAt lifecycleStatus replacesShowtimeId')
    .session(session || null).lean();
  const cancelledIds = showtimes.filter(slot => !slot.replacesShowtimeId &&
    (slot.cancelledAt || slot.lifecycleStatus === 'CANCELLED')).map(slot => slot._id);
  const replacements = cancelledIds.length
    ? await Showtime.distinct('replacesShowtimeId', { ...where, replacesShowtimeId: { $in: cancelledIds } }).session(session || null)
    : [];
  const replaced = new Set(replacements.map(id));
  const migrationGroups = new Map();
  for (const row of stored) {
    if (!row.migrationId || !row.historicalCutoff) continue;
    const key = [row.cinemaId, row.month, row.migrationId, +row.historicalCutoff].join('/');
    if (!migrationGroups.has(key)) migrationGroups.set(key, []);
    migrationGroups.get(key).push(row);
  }
  const historicalCutoffs = new Map();
  for (const group of migrationGroups.values()) {
    if (group.length === 9) historicalCutoffs.set([group[0].cinemaId, group[0].month].join('/'), +group[0].historicalCutoff);
  }
  const pairs = new Map();
  for (const item of [...stored, ...showtimes]) {
    if (item.replacesShowtimeId || !item.movieId || (item.startTime &&
      (item.cancelledAt || item.lifecycleStatus === 'CANCELLED') && !replaced.has(id(item._id)))) continue;
    const room = roomIndex.get(id(item.roomId)) || names.get(id(item.cinemaId) + '/' + item.roomName);
    if (!room && !item.month) continue;
    if (item.startTime) {
      const cutoff = historicalCutoffs.get([item.cinemaId, businessDate(item.startTime).slice(0, 7)].join('/'));
      if (cutoff && +item.startTime < cutoff) continue;
    }
    const entry = { cinemaId: id(item.cinemaId), month: item.month || businessDate(item.startTime).slice(0, 7),
      movieId: id(item.movieId), roomType: item.roomType || resolveCanonicalRoomType(room), roomId: id(room?._id || item.roomId), roomName: room?.name || id(item.roomId) };
    pairs.set(pairKey(entry), entry);
  }
  const byFilm = new Map(), byRoom = new Map();
  for (const item of pairs.values()) {
    for (const [map, key] of [[byFilm, filmKey(item)], [byRoom, roomKey(item)]]) {
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(item);
    }
  }
  return { pairs, byFilm, byRoom };
}

export async function checkBatchMonthlyRooms(rooms, slots, startDate, endDate, session) {
  const roomIndex = new Map(rooms.map(room => [id(room._id), room]));
  const { byFilm, byRoom } = await readAssignments([...new Set(rooms.map(room => id(room.cinemaId)))], startDate, endDate, session);
  const planned = new Map();
  for (const slot of slots) {
    const room = roomIndex.get(id(slot.roomId));
    const entry = { cinemaId: id(room.cinemaId), month: slot.date.slice(0, 7), movieId: id(slot.movieId),
      roomType: resolveCanonicalRoomType(room), roomId: id(room._id) };
    if (planned.has(pairKey(entry))) continue;
    const film = byFilm.get(filmKey(entry)) || [];
    const physical = byRoom.get(roomKey(entry)) || [];
    if (film.length > 1 || physical.length > 1) {
      throw Object.assign(new Error('Lịch cũ đang luân phiên ở tháng ' + entry.month + '. Cần đối soát trước khi bổ sung cho phim hoặc phòng này.'), { code: 'MONTHLY_ROOM_CONFLICT' });
    }
    if (film.some(item => item.roomId !== entry.roomId) || physical.some(item => item.movieId !== entry.movieId)) {
      throw Object.assign(new Error('Phòng ' + room.name + ' hoặc phim đã có phân bố khác trong tháng ' + entry.month + '.'), { code: 'MONTHLY_ROOM_CONFLICT' });
    }
    planned.set(pairKey(entry), entry);
  }
  if (session && planned.size) {
    const writes = [...planned.values()].map(entry => ({ updateOne: {
      filter: entry, update: { $setOnInsert: entry }, upsert: true,
    } }));
    await BatchMonthlyRoom.bulkWrite(writes, { session });
  }
}

export async function getBatchRoomSuggestions(req, res) {
  const { cinemaId, movieIds, startDate, endDate } = req.body || {};
  const validDate = day => typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)
    && Number.isFinite(+new Date(day + 'T00:00:00+07:00')) && businessDate(new Date(day + 'T00:00:00+07:00')) === day;
  if (!mongoose.isObjectIdOrHexString(cinemaId) || !Array.isArray(movieIds) || movieIds.length > 20
    || !movieIds.every(mongoose.isObjectIdOrHexString) || !validDate(startDate) || !validDate(endDate)
    || +new Date(endDate) - +new Date(startDate) > 30 * 86400000 || endDate < startDate) {
    return res.status(400).json({ message: 'Rạp, phim hoặc kỳ lịch không hợp lệ.' });
  }
  try {
    const { pairs, byFilm, byRoom } = await readAssignments([cinemaId], startDate, endDate);
    const occupancy = [...pairs.values()];
    const preferences = occupancy.filter(item => movieIds.includes(item.movieId)).map(item => ({
      ...item, legacyConflict: byFilm.get(filmKey(item)).length > 1 || byRoom.get(roomKey(item)).length > 1,
    }));
    return res.json({ preferences, occupancy });
  } catch (error) {
    console.error('Batch room suggestions:', error.name);
    return res.status(500).json({ message: 'Không tải được phân bố phòng.' });
  }
}
