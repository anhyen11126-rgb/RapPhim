import Room from '../models/Room.js';
import { computeShowtimeLifecycle } from './showtimeLifecycleService.js';

export function roomUnavailable(room, start, end) {
  if (room?.status === 'MAINTENANCE') return true;
  const window = room?.maintenance;
  return Boolean(window?.startTime && +new Date(start) < (window.endTime ? +new Date(window.endTime) : Infinity)
    && +new Date(end) > +new Date(window.startTime));
}

export async function roomAllowsSale(showtime, session) {
  const room = session
    ? await Room.findOneAndUpdate({ _id: showtime.roomId }, { $inc: { scheduleRevision: 1 } },
      { session, returnDocument: 'after' }).lean()
    : await Room.findById(showtime.roomId).lean();
  const slot = computeShowtimeLifecycle(showtime);
  return Boolean(room && !roomUnavailable(room, slot.startTime, slot.cleaningEndTime));
}
