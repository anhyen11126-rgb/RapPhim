const vietnamDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
});
export const BOOKING_WINDOW_MS = 168 * 60 * 60 * 1000;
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

export function opensMoreThanSevenDaysAhead(start, now = new Date()) {
  return +new Date(start) - +now > BOOKING_WINDOW_MS;
}

export function getMovieReleaseStatus(movie, showtimes, now = new Date()) {
  if (movie.status === 'ENDED') return 'ENDED';
  const today = businessDate(now);
  const release = movie.releaseDate ? businessDate(new Date(movie.releaseDate)) : null;
  const end = movie.releaseEndDate ? businessDate(new Date(movie.releaseEndDate)) : null;
  if ((end && today > end) || (release && today.slice(0, 7) > release.slice(0, 7))) return 'ENDED';
  if (release && today < release) return 'COMING_SOON';
  return showtimes.some(slot => {
    if (slot.cancelledAt || slot.isLocked || !slot.startTime) return false;
    const day = businessDate(new Date(slot.startTime));
    return (!release || (day >= release && day.slice(0, 7) === release.slice(0, 7))) && (!end || day <= end);
  }) ? 'NOW_SHOWING' : 'COMING_SOON';
}
