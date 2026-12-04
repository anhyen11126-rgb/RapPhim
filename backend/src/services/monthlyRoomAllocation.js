import MonthlyRoomAllocation from '../models/MonthlyRoomAllocation.js';
import { businessDate } from './bookingPolicy.js';

export const allocationKey = (cinema, month) => String(cinema) + '/' + month;
const contains = (entry, roomId) => [entry.fromRoomId, entry.toRoomId].some(id => String(id) === String(roomId));
const until = entry => Math.min(+entry.until, entry.restoredFrom ? +entry.restoredFrom : Infinity);

export async function loadRoomAllocations(rooms, days, session) {
  const months = new Set(days.map(day => day.slice(0, 7)));
  const following = new Map();
  for (const day of days) {
    const midnight = +new Date(day + 'T00:00:00+07:00') + 86400000;
    const month = businessDate(new Date(midnight)).slice(0, 7);
    if (!months.has(month)) following.set(month, midnight);
  }
  const cinemas = [...new Set(rooms.filter(room => room.cinemaId).map(room => String(room.cinemaId)))];
  if (!cinemas.length || !months.size) return new Map();
  const query = MonthlyRoomAllocation.find({ cinemaId: { $in: cinemas }, month: { $in: [...months, ...following.keys()] } }).lean();
  if (session) query.session(session);
  const plans = await query;
  // Opt a cinema into fixed scheduling from its first published month onward.
  const firstQuery = MonthlyRoomAllocation.aggregate([
    { $match: { cinemaId: { $in: rooms.filter(room => room.cinemaId).map(room => room.cinemaId) }, publishedAt: { $type: 'date' } } },
    { $group: { _id: '$cinemaId', month: { $min: '$month' } } },
  ]);
  if (session) firstQuery.session(session);
  const adopted = await firstQuery;
  const relevant = plans.filter(plan => months.has(plan.month) || plan.transfers.some(entry =>
    +entry.from < following.get(plan.month) + 120 * 60000 && until(entry) > following.get(plan.month)));
  const result = new Map(relevant.map(plan => [allocationKey(plan.cinemaId, plan.month), plan]));
  for (const { _id, month: first } of adopted) {
    for (const month of months) {
      const key = allocationKey(_id, month);
      if (month >= first && !result.has(key)) result.set(key, { _id: key, revision: 0 });
    }
  }
  return result;
}

export const allocationSignature = plans => [...plans.values()]
  .map(plan => String(plan._id) + ':' + plan.revision).sort().join(',');

export function allowedRoomMovies(plans, room, day) {
  const plan = plans.get(allocationKey(room.cinemaId, day.slice(0, 7)));
  if (!plan) return null; // Preserve existing scheduling for months that have never entered this workflow.
  if (!plan.publishedAt) return new Set();
  const start = +new Date(day + 'T00:00:00+07:00');
  const base = plan.assignments.find(item => String(item.roomId) === String(room._id));
  return new Set([base?.movieId, ...plan.transfers.filter(entry => String(entry.toRoomId) === String(room._id)
    && +entry.from < start + 86400000 && until(entry) > start).map(entry => entry.movieId)].filter(Boolean).map(String));
}

export function roomAllocationIssue(plans, room, movieId, start, end) {
  const month = businessDate(new Date(start)).slice(0, 7);
  const plan = plans.get(allocationKey(room.cinemaId, month));
  const endMonth = businessDate(new Date(+end - 1)).slice(0, 7);
  const next = endMonth !== month && plans.get(allocationKey(room.cinemaId, endMonth));
  if (next?.transfers?.some(entry => contains(entry, room._id) && +entry.from < +end && until(entry) > +start)) {
    return 'Suất qua nửa đêm giao khoảng điều chuyển tháng kế tiếp.';
  }
  if (!plan) return null;
  if (!plan.publishedAt) return 'Tháng này chưa công bố phân bổ phòng.';
  const overlaps = plan.transfers.filter(entry => contains(entry, room._id) && +entry.from < +end && until(entry) > +start);
  if (overlaps.length) {
    const [entry] = overlaps;
    if (overlaps.length === 1 && String(entry.toRoomId) === String(room._id) && String(entry.movieId) === String(movieId)
      && +entry.from <= +start && until(entry) >= +end) return null;
    return 'Suất chiếu không phù hợp với khoảng điều chuyển phòng.';
  }
  const base = plan.assignments.find(item => String(item.roomId) === String(room._id));
  return String(base?.movieId || '') === String(movieId) ? null : 'Phim không được gán cho phòng này trong tháng.';
}

export function allocationMetadata(plans, room, start) {
  const plan = plans.get(allocationKey(room.cinemaId, businessDate(new Date(start)).slice(0, 7)));
  return plan?.publishedAt ? { allocationId: plan._id, allocationRevision: plan.revision } : {};
}
