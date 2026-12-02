const vietnamDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' });

export function cinemaDate(value = Date.now()) {
  if (value == null || value === '') return '';
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? vietnamDate.format(date) : '';
}

export function releaseMonth(movie) {
  return cinemaDate(movie?.releaseDate ?? null).slice(0, 7);
}

export function canScheduleMovieInRange(movie, startDate, endDate, today = cinemaDate()) {
  if (movie.releaseMonths) {
    const first = startDate > today ? startDate : today;
    return Boolean(startDate && endDate && first <= endDate && movie.status !== 'ENDED'
      && Number.isFinite(Number(movie.duration)) && Number(movie.duration) > 0
      && movie.releaseMonths.some(month => month >= first.slice(0, 7) && month <= endDate.slice(0, 7)));
  }
  const release = cinemaDate(movie.releaseDate ?? null);
  const releaseEnd = cinemaDate(movie.releaseEndDate ?? null);
  if (!startDate || !endDate || !release || movie.status === 'ENDED'
    || !(Number(movie.duration) > 0 && Number.isFinite(Number(movie.duration)))
    || (movie.releaseEndDate != null && !releaseEnd)) return false;
  const firstEligibleDay = [startDate, today, release].sort().at(-1);
  return firstEligibleDay <= endDate
    && firstEligibleDay.slice(0, 7) === releaseMonth(movie)
    && (!releaseEnd || firstEligibleDay <= releaseEnd);
}

export function releaseMonths(movie) {
  return movie.releaseMonths ?? [releaseMonth(movie)].filter(Boolean);
}

export function monthLabel(month) {
  return month ? 'Tháng ' + month.slice(5, 7) + '/' + month.slice(0, 4) : '';
}

