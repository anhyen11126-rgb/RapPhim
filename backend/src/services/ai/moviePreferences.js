import { removeVietnameseTones } from './intentService.js';

const genreAliases = {
  action: ['action', 'hanh dong'], adventure: ['adventure', 'phieu luu'],
  animation: ['animation', 'animated', 'hoat hinh'], comedy: ['comedy', 'hai', 'hai huoc'],
  drama: ['drama', 'chinh kich', 'tam ly'], horror: ['horror', 'kinh di'],
  romance: ['romance', 'romantic', 'tinh cam', 'lang man'],
  family: ['family', 'gia dinh'], fantasy: ['fantasy', 'ky ao'],
  science_fiction: ['science fiction', 'sci fi', 'vien tuong'],
  thriller: ['thriller', 'giat gan'], musical: ['musical', 'nhac kich'],
};

export const preferenceKeys = [...Object.keys(genreAliases), 'violence', 'uplifting', 'intensity', 'music', 'friendship'];

export function canonicalGenres(value) {
  const normalized = removeVietnameseTones(String(value || '')).replace(/[^a-z0-9]+/g, ' ');
  return Object.entries(genreAliases).filter(([, aliases]) =>
    aliases.some(alias => (' ' + normalized.trim() + ' ').includes(' ' + alias + ' '))).map(([genre]) => genre);
}

export function matchesGenre(movie, requested) {
  const keys = canonicalGenres(requested);
  return keys.length ? canonicalGenres(movie.genre).some(key => keys.includes(key)) :
    removeVietnameseTones(movie.genre || '').includes(removeVietnameseTones(requested));
}

export function fallbackGenreExclusions(message) {
  const text = removeVietnameseTones(message);
  return text.split(/[,.;!?]|\b(?:nhung|but)\b/).flatMap(clause => {
    const negated = /\b(?:khong(?: thich| muon| xem)?|tranh|bo qua|no|without|avoid|not|don'?t like)\s+(.+)/.exec(clause);
    if (!negated) return [];
    return canonicalGenres(negated[1]).map(key => ({ key, direction: 'avoid', strength: 'normal' }));
  });
}

export function reduceMoviePreferences(previous = [], updates = []) {
  const values = new Map(previous.map(preference => [preference.key, preference]));
  for (const { key, direction, strength } of updates) {
    if (direction === 'clear') values.delete(key);
    else values.set(key, { key, direction, strength });
  }
  return [...values.values()].slice(-8);
}

export function violatesMoviePreference(movie, preferences = []) {
  const genres = canonicalGenres(movie.genre);
  return preferences.some(({ key, direction, strength }) => {
    if (direction === 'prefer') return strength === 'strict' && key in genreAliases && !genres.includes(key);
    if (key in genreAliases) return strength !== 'mild' && genres.includes(key);
    // Genre and synopsis provide warning signals, never a verified violence score.
    const synopsis = removeVietnameseTones(movie.description || '');
    if (key === 'violence' || key === 'intensity') {
      return strength !== 'mild' && (genres.includes('action') || genres.includes('horror') ||
        /\b(danh nhau|doi dau|chien dau|bao luc|truy duoi|violent|violence|combat|fight(?:ing)?|chase|battle)\b/.test(synopsis));
    }
    return false;
  });
}
