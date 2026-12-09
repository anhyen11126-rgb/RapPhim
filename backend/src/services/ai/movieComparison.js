import { removeVietnameseTones } from './intentService.js';
import { violatesMoviePreference } from './moviePreferences.js';

export function asksMovieComparison(text) {
  return /\b(so sanh|tot nhat|hop hon|phu hop nhat|nen chon|nen xem|chon (?:mot|bo nao|phim nao)|(?:bo|phim) nao (?:chieu )?(?:dai|lau|ngan) hon|compare|pick one|best (?:pick|fit|choice|option)|which (?:one|movie|film) (?:would|is better|is longer|is shorter|runs longer|runs shorter))\b/.test(removeVietnameseTones(text));
}

export function comparisonMovies(text, movies, previousIds = []) {
  const input = removeVietnameseTones(text);
  const inputTitles = movies.map(movie => ({ movie, title: removeVietnameseTones(movie.title) }))
    .filter(({ title }) => title).sort((a, b) => b.title.length - a.title.length);
  let remaining = input;
  const matched = inputTitles.flatMap(({ movie, title }) => {
    const pattern = new RegExp('(^|[^\\p{L}\\p{N}])' + RegExp.escape(title) + '(?=$|[^\\p{L}\\p{N}])', 'u');
    const match = pattern.exec(remaining);
    if (!match || (title.length < 4 && !/\b(?:phim|film|movie)\b/.test(input))) return [];
    remaining = remaining.replace(pattern, value => ' '.repeat(value.length));
    return [{ movie, index: match.index }];
  }).sort((a, b) => a.index - b.index).map(({ movie }) => movie);
  return matched.length ? matched : previousIds.flatMap(id => movies.filter(movie => String(movie._id) === String(id)));
}

export function referToRecommendation(text, plan, previous, explicitMovie, focusedMovieId) {
  if (explicitMovie || !previous?.candidateIds?.length) return {};
  const normalized = removeVietnameseTones(text);
  const winner = /\b(?:ban|aven)\s+(?:goi y|de xuat|chon)|\b(?:you recommended|your (?:pick|recommendation))\b/.test(normalized);
  const demonstrative = /\b(?:phim|bo|suat|phuong an)\s+(?:do|ay|nay)|\b(?:that|this) (?:one|film|movie|showtime)\b/.test(normalized);
  if (winner) {
    return previous.movieId ? { movieId: previous.movieId, showtimeId: previous.showtimeId } : { ambiguous: true };
  }
  if (demonstrative || plan?.referenceTarget === 'ambiguous') {
    if (previous.candidateIds.includes(focusedMovieId)) return { movieId: focusedMovieId };
    return previous.candidateIds.length === 1 ? { movieId: previous.candidateIds[0] } : { ambiguous: true };
  }
  if (plan?.referenceTarget === 'recommended') {
    return previous.movieId ? { movieId: previous.movieId, showtimeId: previous.showtimeId } : { ambiguous: true };
  }
  if (plan?.referenceMovieId) return { movieId: plan.referenceMovieId };
  return {};
}

export function buildMovieComparison({ movies, preferences, rankedIds, language, shortest, longest }) {
  const en = language === 'en';
  const candidates = movies.slice(0, 4);
  if (!candidates.length) return null;
  const qualified = candidates.filter(movie => !violatesMoviePreference(movie, preferences));
  const timed = qualified.filter(movie => Number(movie.duration) > 0)
    .sort((a, b) => Number(a.duration) - Number(b.duration));
  const ranked = preferences?.length ? (rankedIds || []).flatMap(id =>
    qualified.filter(movie => String(movie._id) === id)) : [];
  const winner = longest ? timed.at(-1) : shortest ? timed[0] : qualified.length === 1 ? qualified[0] : ranked[0] || timed[0];
  const rows = candidates.map(movie => {
    const details = [movie.genre, Number(movie.duration) > 0 && `${movie.duration} ${en ? 'min' : 'phút'}`].filter(Boolean);
    return `• **${movie.title}**${details.length ? ' · ' + details.join(' · ') : ''}`;
  });
  if (!winner) return { reply: rows.join('\n') + '\n\n' + (en ? 'I don’t have enough information to pick one for you.' :
    'Mình chưa có đủ dữ liệu để chọn một phim phù hợp cho bạn.'), candidateIds: candidates.map(movie => String(movie._id)) };
  const tied = timed.filter(movie => Number(movie.duration) === Number(winner.duration)).length > 1;
  const reason = longest && timed.length > 1
    ? en ? 'it has the longest listed runtime among these options' : 'phim có thời lượng dài nhất trong các lựa chọn này'
    : shortest && candidates.length > 1 || (!ranked.length && qualified.length > 1)
    ? tied ? en ? 'it is among the shortest eligible options' : 'phim thuộc nhóm có thời lượng ngắn nhất trong các lựa chọn phù hợp'
      : en ? 'it has the shortest listed runtime among the eligible options' : 'phim có thời lượng ngắn nhất trong các lựa chọn phù hợp'
    : qualified.length === 1
      ? en ? 'it is the only option that passes the filters we can check' : 'đây là lựa chọn duy nhất qua các điều kiện mình kiểm tra được'
      : en ? 'its synopsis is the closest match to the preferences you gave' : 'tóm tắt phim sát nhất với sở thích bạn đã nêu';
  const pick = en ? `I’d pick **${winner.title}** because ${reason}.` : `Mình chọn **${winner.title}** vì ${reason}.`;
  const synopsis = !shortest && (ranked.length || candidates.length === 1) ? winner.description?.trim().slice(0, 150) : '';
  return { movieId: String(winner._id), candidateIds: candidates.map(movie => String(movie._id)),
    reply: rows.join('\n') + '\n\n' + pick + (synopsis ? '\n' + synopsis : '') };
}
