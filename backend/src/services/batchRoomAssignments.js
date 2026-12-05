import Showtime from '../models/Showtime.js';
import Room from '../models/Room.js';
import mongoose from 'mongoose';
import { businessDate, getReleaseMonthBounds } from './bookingPolicy.js';
import { resolveCanonicalRoomType } from '../utils/roomLayoutConfig.js';

function invalid(message) {
  throw Object.assign(new Error(message), { code: 'INVALID_ROOM_ASSIGNMENT' });
}

export function validateBatchAssignments(input, movies, rooms) {
  if (input == null && movies.length === 1) return new Map(rooms.map(room => [String(room._id), movies[0]]));
  if (!Array.isArray(input) || input.length !== rooms.length) invalid('Chọn đúng một phim cho mỗi phòng.');
  const roomIndex = new Map(rooms.map(room => [String(room._id), room]));
  const mapping = new Map(), pairs = new Set();
  for (const { roomId, movieId } of input) {
    const room = roomIndex.get(roomId);
    if (!room || !movies.includes(movieId) || mapping.has(roomId)) invalid('Phòng hoặc phim bị trùng hoặc không hợp lệ.');
    const pair = movieId + '/' + resolveCanonicalRoomType(room);
    if (pairs.has(pair)) invalid('Mỗi phim chỉ chọn một phòng cho mỗi loại.');
    mapping.set(roomId, movieId);
    pairs.add(pair);
  }
  if (new Set(mapping.values()).size !== movies.length) invalid('Mỗi phim đã chọn cần ít nhất một phòng.');
  return mapping;
}

export async function batchRoomPreferences(rooms, movies, startDate, endDate, session) {
  const ids = [...new Set(rooms.map(room => String(room.cinemaId)))];
  const from = getReleaseMonthBounds(startDate.slice(0, 7)).start;
  const until = getReleaseMonthBounds(endDate.slice(0, 7)).end;
  const list = await Showtime.find({ cinemaId: { $in: ids },
    movieId: { $in: movies.map(movie => movie._id) },
    startTime: { $gte: new Date(from + 'T00:00:00+07:00'), $lte: new Date(until + 'T23:59:59.999+07:00') },
    cancelledAt: null, lifecycleStatus: { $ne: 'CANCELLED' },
  }).select('roomId movieId cinemaId startTime').sort({ startTime: -1, _id: -1 }).session(session || null).lean();
  const knownRooms = await Room.find({ cinemaId: { $in: ids } }).session(session || null).lean();
  const byId = new Map(knownRooms.map(room => [String(room._id), room]));
  const result = new Map();
  for (const item of list) {
    const room = byId.get(String(item.roomId));
    if (!room) continue;
    const roomType = resolveCanonicalRoomType(room), movieId = String(item.movieId);
    const key = String(item.cinemaId) + '/' + movieId + '/' + roomType;
    if (!result.has(key)) result.set(key, { cinemaId: String(item.cinemaId), movieId, roomType,
      roomId: String(item.roomId), roomName: room.name, lastDate: businessDate(item.startTime) });
  }
  return [...result.values()];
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
    return res.json({ preferences: await batchRoomPreferences([{ cinemaId }], movieIds.map(_id => ({ _id })), startDate, endDate) });
  } catch (error) {
    console.error('Batch room suggestions:', error.name);
    return res.status(500).json({ message: 'Không tải được gợi ý phòng.' });
  }
}
