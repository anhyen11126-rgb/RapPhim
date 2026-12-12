import { removeVietnameseTones } from './intentService.js';

const genreAliases = {
  action: ['action', 'hanh dong'], adventure: ['adventure', 'phieu luu'],
  animation: ['animation', 'animated', 'hoat hinh', 'anime', 'cartoon'], comedy: ['comedy', 'hai', 'hai huoc'],
  drama: ['drama', 'chinh kich', 'tam ly'], horror: ['horror', 'kinh di', 'phim ma'],
  romance: ['romance', 'romantic', 'tinh cam', 'lang man'],
  family: ['family', 'gia dinh'], fantasy: ['fantasy', 'ky ao'],
  science_fiction: ['science fiction', 'sci fi', 'vien tuong'],
  thriller: ['thriller', 'giat gan'], musical: ['musical', 'nhac kich'],
};

export const preferenceKeys = [...Object.keys(genreAliases), 'violence', 'uplifting', 'intensity', 'music', 'friendship', 'melancholic'];

export function canonicalGenres(value) {
  const normalized = removeVietnameseTones(String(value || '')).replace(/[^a-z0-9]+/g, ' ');
  return Object.entries(genreAliases).filter(([, aliases]) =>
    aliases.some(alias => (' ' + normalized.trim() + ' ').includes(' ' + alias + ' '))).map(([genre]) => genre);
}

export function matchesGenre(movie, requested) {
  const keys = canonicalGenres(requested);
  if (keys.length) return canonicalGenres(movie.genre).some(key => keys.includes(key));
  const wanted = removeVietnameseTones(String(requested || '')).trim();
  return Boolean(wanted) && removeVietnameseTones(movie.genre || '')
    .split(/[,/;|]+/).some(label => label.trim() === wanted);
}

export function requestedMovieGenres(message) {
  const text = preferenceText(message);
  const genres = text.split(/[,;.!?]|\b(?:nhung|but)\b/).flatMap(clause => {
    if (preferenceNegation.test(clause)) return [];
    const request = /\b(?:the loai|genre|chi xem|only watch|muon xem|looking for|want to watch|goi y|tu van|de xuat|tim|show me|recommend|suggest|co phim|movies? (?:now showing|available))\b|\b(?:phim|movies?|films?)\b[^,;.!?]*\b(?:nao|which|available)\b/.test(clause);
    if (!request) return [];
    const subject = clause
      .replace(/\b(?:di |xem |watch )?(?:cung|voi|with) (?:ca |my |the )?(?:gia dinh|family)\b/g, '')
      .replace(/\b(?:minh|toi|tui|i) (?:rat |really )?(?:thich|like|prefer)\b.*?(?=\b(?:goi y|tim|recommend|suggest)\b|$)/g, '');
    return canonicalGenres(subject);
  });
  return [...new Set(genres)];
}

// Keep the accented affirmation "đúng" distinct from "đừng" when normalizing Vietnamese.
const preferenceText = message => removeVietnameseTones(message.normalize('NFC').replace(/(?<!\p{L})đúng(?!\p{L})/giu, ''));
const preferenceNegation = /\b(?:khong(?!\s+chi\b)|dung|tranh|han che|bo qua|no|without|avoid|not(?!\s+only\b)|don'?t)\s+(.+)/;

const uplifting = /\b(vui ve|vui tuoi|vui nhon|vui vui|lac quan|yeu doi|thu gian|thoai mai|nhe nhang|feel good|uplifting|cheerful|lighthearted|relaxing)\b/;
const themeSignals = {
  uplifting,
  intensity: /\b(?:gay can|kich tinh|hoi hop|nghet tho|cang thang|day kich tinh|intense|suspenseful|gripping|edge of (?:my|your) seat)\b/,
  melancholic: /\b(?:buon|tram buon|man mac|melancholy|bittersweet)\b/,
  music: /\b(am nhac|nhieu nhac|nhac kich|bai hat|music|musical|songs?)\b/,
  violence: /\b(bao luc|danh nhau|chien dau|violence|violent|fight(?:ing)?|battle|combat)\b/,
  friendship: /\b(tinh ban|ban be|friendship|friends?)\b/,
};

export function fallbackMoviePreferences(message) {
  const text = preferenceText(message);
  return text.split(/[,.;!?]|\b(?:nhung|but)\b/).flatMap(clause => {
    const negated = preferenceNegation.exec(clause);
    const themeText = negated?.[1] || clause;
    const themes = Object.entries(themeSignals).filter(([key,pattern]) => pattern.test(themeText) &&
      (key!=='melancholic' || /\b(?:phim|film|movie|cau chuyen|story)\b/.test(clause)))
      .map(([key]) => ({ key, direction: negated ? 'avoid' : 'prefer', strength: 'normal' }));
    const genres = canonicalGenres(themeText);
    const statedGenre = negated || /\b(?:the loai|uu tien|thich|chi xem|prefer|only watch|genre)\b/.test(clause);
    return statedGenre ? [...themes, ...genres.map(key => ({
      key, direction: negated ? 'avoid' : 'prefer',
      strength: !negated && /\b(?:chi xem|only watch)\b/.test(clause) ? 'strict' : 'normal',
    }))] : themes;
  });
}

export function asksForMovieContent(message) {
  const text = removeVietnameseTones(message);
  const request = /\b(?:(?:muon|can|tim|chon|goi y|tu van)(?: mot| vai| xem| giup| cho minh| cho toi| cho tui)*\s+(?:phim|bo phim)|(?:want|recommend|suggest|find|looking for)\b[^.!?]*\b(?:film|movie))\b/;
  return request.test(text) && fallbackMoviePreferences(message).some(preference =>
    preference.direction === 'prefer' && preference.key in themeSignals);
}

export function moviePreferenceScore(movie, preferences = []) {
  const synopsis = removeVietnameseTones(movie.description || '');
  const genres = canonicalGenres(movie.genre);
  return preferences.reduce((score, { key, direction }) => {
    if (direction !== 'prefer') return score;
    return score + (genres.includes(key) || themeSignals[key]?.test(synopsis) ||
      (key === 'intensity' && genres.some(genre => ['thriller', 'action', 'horror'].includes(genre))) ||
      (key === 'uplifting' && fitsFallbackMood(movie)) ? 1 : 0);
  }, 0);
}

export function fitsFallbackMood(movie) {
  if (violatesMoviePreference(movie, [{ key: 'intensity', direction: 'avoid', strength: 'normal' }])) return false;
  return canonicalGenres(movie.genre).some(genre => ['adventure', 'animation', 'comedy', 'family', 'musical'].includes(genre)) ||
    uplifting.test(removeVietnameseTones(movie.description || ''));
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
