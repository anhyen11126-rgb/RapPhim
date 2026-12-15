import { removeVietnameseTones } from './intentService.js';
import { canonicalGenres, moodGenres, moviePreferenceScore, viewerGenreLabel, violatesMoviePreference } from './moviePreferences.js';
import { moviePermittedForAge } from './visitConditions.js';
import { isValidShowtimeForBooking } from './cinemaContextService.js';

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

export function referencesMovieListFit(message) {
  const text=removeVietnameseTones(message);
  const list=/\b(?:trong|giua)\b[^.!?]*\b(?:phim|bo|danh sach|lua chon)\b|\b(?:phim|bo|lua chon)\s+(?:vua (?:ke|noi|nhac|goi y|liet ke)|do|ay)\b|\b(?:among|out of|of)\s+(?:those|these|them|the (?:listed|ones))\b|\b(?:those|these)\s+(?:films?|movies?|options?)\b/;
  const fit=/\b(?:hop (?:voi|nhat|tam trang|hon)|phu hop|nen (?:xem|chon)|chon bo nao|goi y|best (?:for|fit|match)|suits?|recommend|right for|would you (?:pick|watch))\b/;
  return list.test(text) && fit.test(text);
}

export function recommendFromMovieList({movies, preferences, moods, age, matchesScreening, now, language, rankedIds=[]}) {
  const en=language==='en';
  const genresForMood=moods.flatMap(mood=>moodGenres[mood] || []);
  const matchForMood=genre=>genresForMood.includes(genre);
  const eligible=movies.flatMap(movie=>{
    if (!moviePermittedForAge(movie,age) || violatesMoviePreference(movie,preferences)) return [];
    const slots=(movie.showtimes || []).filter(slot=>matchesScreening(slot) && isValidShowtimeForBooking(slot,movie._id,now));
    if (!slots.length) return [];
    const genres=canonicalGenres(movie.genre);
    const hasMusic=/\b(?:am nhac|nhac kich|music|musical)\b/.test(removeVietnameseTones(movie.genre || ''));
    const explicit=preferences.filter(preference=>moviePreferenceScore(movie,[preference])>0 ||
      preference.key==='music' && preference.direction==='prefer' && hasMusic);
    const moodMatches=genres.filter(matchForMood);
    const gentle=moods.some(mood=>['stressed','tired','sad','heartbroken','lonely'].includes(mood));
    const intense=genres.some(genre=>['action','thriller','horror'].includes(genre));
    const score=explicit.length*4+moodMatches.length-(gentle && intense ? 2 : 0);
    const rank=rankedIds.indexOf(String(movie._id));
    return [{movie,slots,score,explicit,moodMatches,rank:rank<0?movies.length:rank}];
  }).sort((a,b)=>b.score-a.score || a.rank-b.rank);
  const winner=eligible[0];
  if (!winner) return {reply:en?'I couldn’t verify an available screening from that list that meets your preferences and viewing requirements. Which constraint would you like to relax?':
    'Mình chưa tìm được suất đang mở bán trong danh sách đáp ứng sở thích và điều kiện xem của bạn. Bạn muốn nới điều kiện nào?'};
  const {movie,slots,explicit,moodMatches}=winner;
  const themes={music:['music','âm nhạc'],friendship:['friendship','tình bạn'],uplifting:['an uplifting tone','không khí vui tươi'],
    intensity:['an intense story','câu chuyện kịch tính'],melancholic:['a bittersweet tone','màu sắc man mác']};
  const matchedThemes=explicit.flatMap(({key})=>themes[key]?.[en?0:1] || []);
  const matchedGenres=explicit.map(({key})=>viewerGenreLabel(key,en)).filter(Boolean).join(en?' and ':', ');
  const relaxed=moodMatches.length && moods.includes('stressed');
  const tasteContext=matchedThemes.length ? (en?` It matches your interest in ${matchedThemes.join(', ')}.`:
    ` Phim có nét hợp với sở thích ${matchedThemes.join(', ')} của bạn.`) : matchedGenres ?
    (en?` It fits your interest in ${matchedGenres}.`:` Phim thuộc nhóm ${matchedGenres} bạn thích.`) :
    moodMatches.length ? (en?' Its genre is a good starting point for the mood you described.':' Thể loại này là một lựa chọn hợp với tâm trạng bạn vừa chia sẻ.') : '';
  const context=tasteContext+(relaxed ? (en?' Since you’re feeling stressed, I’d start with this genre for a change of pace.':
    ' Khi đang căng thẳng, bạn có thể thử thể loại này để đổi không khí.') : '');
  const fields=[en ? canonicalGenres(movie.genre).map(key=>key.replaceAll('_',' ')).join(', ') : movie.genre,movie.verifiedAgeRating].filter(Boolean).join(' · ');
  const synopsis=!en || !/[^\u0000-\u007f]/.test(movie.description || '') ? movie.description?.trim().split(/(?<=[.!?])\s+/)[0]?.slice(0,220) : null;
  const reason=en?`I’d suggest **${movie.title}**. ${fields}.${context}`:`Mình nghiêng về **${movie.title}**. ${fields}.${context}`;
  const prompt=en?'Would you like to see its showtimes?':'Bạn có muốn xem các suất chiếu của phim này không?';
  const availability=en ? `I found ${slots.length} screening${slots.length===1?'':'s'} on sale within those constraints.` :
    `Mình tìm được ${slots.length} suất đang mở bán theo các điều kiện này.`;
  return {movieId:String(movie._id),reply:[reason,synopsis,`${availability} ${prompt}`].filter(Boolean).join('\n\n')};
}

export function referToRecommendation(text, plan, previous, explicitMovie, focusedMovieId) {
  if (explicitMovie || !previous?.candidateIds?.length) return {};
  const normalized = removeVietnameseTones(text);
  const asksForOptions = /\b(?:goi y|de xuat|chon)\s+(?:(?:cho |giup )?(?:minh|toi|tui)\s+)?(?:bo\s+)?phim\s+(?:gi|nao)\b/.test(normalized);
  const winner = !asksForOptions &&
    /\b(?:ban|aven)\s+(?:goi y|de xuat|chon)|\b(?:you recommended|your (?:pick|recommendation))\b/.test(normalized);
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
