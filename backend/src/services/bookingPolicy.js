import BookingPolicyConfig, { POLICY_ID } from '../models/BookingPolicyConfig.js';
import { computeShowtimeLifecycle } from './showtimeLifecycleService.js';

const vietnamDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
});
export const businessDate = date => vietnamDate.format(date);

export function permitsSimulatedCheckout(databaseName) {
  if (process.env.PAYMENT_MODE !== 'simulated'
    || [process.env.NODE_ENV, process.env.APP_ENV].some(value => value?.trim().toLowerCase() === 'production')) return false;
  const mode = (process.env.DB_MODE || 'LIVE').trim().toUpperCase();
  if (mode !== 'LIVE') return false;
  if (databaseName === 'movietix_db') {
    return process.env.BOOKING_SIMULATION_ENABLED === 'true';
  }
  return Boolean(process.env.NODE_TEST_CONTEXT && process.env.BOOKING_SIMULATION_ENABLED === 'true'
    && databaseName?.startsWith('davenor_'));
}

export function nextBusinessMonth(month) {
  const [year, number] = month.split('-').map(Number);
  return number === 12 ? String(year + 1).padStart(4, '0') + '-01' : month.slice(0, 5) + String(number + 1).padStart(2, '0');
}

const HOUR_MS = 3600000;

export const DEFAULT_BOOKING_POLICY = Object.freeze({
  salesLeadHours: 72, cancelCutoffHours: 24, exchangeCutoffHours: 24, version: 0,
});

export function policyValues(policy) {
  const { salesLeadHours, cancelCutoffHours, exchangeCutoffHours, version } = policy;
  return { salesLeadHours, cancelCutoffHours, exchangeCutoffHours, version };
}

export async function getBookingPolicy(session = null) {
  const policy = await BookingPolicyConfig.findById(POLICY_ID).session(session).lean();
  return policy ?? DEFAULT_BOOKING_POLICY;
}

export function isBeforeSalesWindow(start, now, policy = DEFAULT_BOOKING_POLICY) {
  return +now < +bookingOpenTime(start, policy);
}

export function bookingOpenTime(start, policy = DEFAULT_BOOKING_POLICY) {
  return new Date(+new Date(start) - policy.salesLeadHours * HOUR_MS);
}

export function bookingPolicySnapshot(policy, capturedAt) {
  return { ...policyValues(policy), capturedAt };
}

export function ticketChangeDeadline(start, cutoffHours) {
  return new Date(+new Date(start) - cutoffHours * HOUR_MS);
}

export function canChangeTicket(start, now, cutoffHours) {
  return +now < +new Date(start) && +now <= +ticketChangeDeadline(start, cutoffHours);
}

export function startsAfterPublicMonth(start, now = new Date()) {
  return businessDate(new Date(start)).slice(0, 7) > nextBusinessMonth(businessDate(now).slice(0, 7));
}

export function isMoviePublic(movie, releaseStatus, now = new Date()) {
  if (releaseStatus === 'ENDED') return false;
  if (releaseStatus === 'NOW_SHOWING') return true;
  const effective = getEffectiveReleaseDate(movie, now);
  const current = businessDate(now).slice(0, 7);
  return effective != null && businessDate(new Date(effective)).slice(0, 7) >= current;
}

export function isMovieInReleaseWindow(movie, day) {
  if (movie.status === 'ENDED') return false;
  if (movie.releaseMonths) return movie.releaseMonths.includes(day.slice(0, 7));
  const release = movie.releaseDate ? businessDate(new Date(movie.releaseDate)) : null;
  const end = movie.releaseEndDate ? businessDate(new Date(movie.releaseEndDate)) : null;
  return (!release || (day >= release && day.slice(0, 7) === release.slice(0, 7)))
    && (!end || day <= end);
}

export const isReleaseMonth = month => typeof month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(month);

export function getReleaseMonthBounds(month) {
  const [year, number] = month.split('-').map(Number);
  const date = new Date(0);
  date.setUTCFullYear(year, number, 0);
  const lastDay = date.getUTCDate();
  return { start: month + '-01', end: month + '-' + lastDay };
}

export function getEffectiveReleaseDate(movie, now = new Date()) {
  if (!movie.releaseMonths) return movie.releaseDate;
  const month = businessDate(now).slice(0, 7);
  const months = [...movie.releaseMonths].sort();
  const selected = months.find(value => value >= month) || months.at(-1);
  return selected ? new Date(selected + '-01T00:00:00+07:00') : null;
}

export function getMovieReleaseStatus(movie, showtimes, now = new Date()) {
  const today = businessDate(now);
  const overnight = showtimes.some(slot => {
    if (!slot.startTime || slot.cancelledAt || new Date(slot.startTime) >= now) return false;
    const day = businessDate(new Date(slot.startTime));
    return day !== today && computeShowtimeLifecycle({ ...slot, movieDuration: movie.duration }, now).cleaningEndTime > now;
  });
  if (overnight) return 'NOW_SHOWING';
  if (movie.status === 'ENDED') return 'ENDED';
  if (movie.releaseMonths) {
    const month = today.slice(0, 7);
    const scheduled = movie.releaseMonths.includes(month) && showtimes.some(slot =>
      !slot.cancelledAt && !slot.isLocked && slot.startTime
        && businessDate(new Date(slot.startTime)).slice(0, 7) === month);
    if (scheduled) return 'NOW_SHOWING';
    return movie.releaseMonths.some(value => value >= month) ? 'COMING_SOON' : 'ENDED';
  }
  const release = movie.releaseDate ? businessDate(new Date(movie.releaseDate)) : null;
  const end = movie.releaseEndDate ? businessDate(new Date(movie.releaseEndDate)) : null;
  if ((end && today > end) || (release && today.slice(0, 7) > release.slice(0, 7))) return 'ENDED';
  if (release && today < release) return 'COMING_SOON';
  return showtimes.some(slot => {
    if (slot.cancelledAt || slot.isLocked || !slot.startTime) return false;
    const day = businessDate(new Date(slot.startTime));
    return isMovieInReleaseWindow(movie, day);
  }) ? 'NOW_SHOWING' : 'COMING_SOON';
}
