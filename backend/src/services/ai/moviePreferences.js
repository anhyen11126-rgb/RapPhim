import { removeVietnameseTones } from './intentService.js';

const genreAliases = {
  action: ['action', 'hanh dong'], adventure: ['adventure', 'adventures', 'phieu luu'],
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
    const request = /\b(?:the loai|genre|chi xem|only watch|muon xem|muon doi khong khi bang|looking for|want to watch|goi y|tu van|de xuat|tim|show me|recommend|suggest|co phim|movies? (?:now showing|available))\b|\b(?:phim|movies?|films?)\b[^,;.!?]*\b(?:nao|which|available)\b/.test(clause);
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
const preferenceNegation = /\b(?:khong(?!\s+(?:chi|khi)\b)|dung|tranh|han che|bo qua|no|without|avoid|not(?!\s+only\b)|don'?t)\s+(.+)/;

const uplifting = /\b(vui ve|vui tuoi|vui nhon|vui vui|lac quan|yeu doi|thu gian|thoai mai|nhe nhang|am ap|feel good|uplifting|cheerful|heartwarming|lighthearted|relaxing)\b/;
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
  const request = /\b(?:(?:muon|can|tim|chon|goi y|tu van)(?: mot| vai| xem| giup| cho minh| cho toi| cho tui)*\s+(?:phim|bo phim)|co (?:bo )?phim\b[^.!?]*\b(?:nao|gi)|(?:want|recommend|suggest|find|looking for|any|which|what)\b[^.!?]*\b(?:films?|movies?))\b/;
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

export function animalThemeMatch(movie, message) {
  return /\b(?:dong vat|thu vat|muong thu|animal(?:s| characters)?)\b/.test(removeVietnameseTones(message)) &&
    /\b(?:dong vat|muong thu|su tu|animal|wildlife|lion|lioness)\b/.test(
      removeVietnameseTones([movie.title,movie.description].filter(Boolean).join(' ')));
}

export function fitsFallbackMood(movie) {
  if (violatesMoviePreference(movie, [{ key: 'intensity', direction: 'avoid', strength: 'normal' }])) return false;
  return canonicalGenres(movie.genre).some(genre => ['adventure', 'animation', 'comedy', 'family', 'musical'].includes(genre)) ||
    uplifting.test(removeVietnameseTones(movie.description || ''));
}

const moodSignals = {
  heartbroken:/\b(?:that tinh|moi chia tay|heartbroken|breakup|broke up)\b/,
  lonely:/\b(?:co don|lac long|le loi|lonely|isolated)\b/,
  stressed:/\b(?:cang thang|ap luc|qua tai|cang nhu (?:day dan|day cung)|stress(?:ed)?|overwhelmed|on edge)\b/,
  tired:/\b(?:met moi|met qua|duoi suc|duoi vi|kiet suc|tired|exhausted|drained)\b/,
  sad:/\b(?:buon|tut mood|chan nan|sad|feeling down|low mood)\b/,
  excited:/\b(?:hao hung|phan khich|nong long|excited|thrilled|pumped|looking forward to|can.t wait)\b/,
  happy:/\b(?:vui ve|vui qua|rat vui|phan khoi|happy|in a good mood|cheerful)\b/,
};

export const moodGenres = {
  heartbroken:['comedy','adventure','animation'], lonely:['family','comedy','animation'],
  stressed:['comedy','animation','family'], tired:['comedy','animation','family'],
  sad:['comedy','family','animation'], excited:['adventure','action','fantasy','musical'],
  happy:['comedy','musical','adventure','animation'],
};

export function readViewerTaste(message, previous = {}, childAge) {
  const clauses=preferenceText(message).split(/[,.;!?]|\b(?:nhung|but)\b|\b(?:va|and)\s+(?=(?:tranh|khong|avoid|prefer|thich|enjoy)\b)/);
  const personal=clauses.filter(clause=>(/\b(?:minh|toi|tui|em|i|im|my|ive|we|hom nay|dao nay|today|lately)\b/.test(clause) ||
      /^\s*(?:hoi|dang|rat|cam thay|feeling)\b/.test(clause)) &&
    (!/\b(?:phim|films?|movies?|nhan vat|characters?|cau chuyen|story)\b/.test(clause) ||
      /\b(?:i.m|i am|we.re|we are)\s+(?:really\s+)?looking forward to\b/.test(clause)));
  const moods=personal.flatMap(clause=>Object.entries(moodSignals).filter(([,signal])=>signal.test(clause) &&
    !/\b(?:khong(?: con)?|het|not|no longer)\s+(?:thay |feeling )?\w+/.test(clause)).map(([mood])=>mood));
  const updates=clauses.filter(clause=>!/\b(?:doi ve|dat ve|hoan tien|my tickets?|refund)\b/.test(clause)).flatMap(clause=>{
    if (/\b(?:xin kieu|xin mien|pass on|not for me)\b/.test(clause)) {
      return canonicalGenres(clause).map(key=>({key,direction:'avoid',strength:'normal'}));
    }
    if (!/\b(?:thich|uu tien|me la|tranh|khong (?:thich|xem|muon)|prefer|like|enjoy|avoid|only watch|don.t (?:like|want))\b/.test(clause)) return [];
    return fallbackMoviePreferences(clause.replace(/\bme la\b/g,'thich').replace(/\benjoy\b/g,'like')
      .replace(/\blike\b/g,'prefer'));
  });
  if (!moods.length && !updates.length && childAge===undefined) return previous;
  return {moods:moods.length?[...new Set(moods)]:previous.moods,
    preferences:reduceMoviePreferences(previous.preferences,updates),childAge:childAge ?? previous.childAge};
}

export function isViewerTasteStatement(text, taste) {
  if (!taste.moods?.length && !taste.preferences?.length) return false;
  if (/[?]/.test(text) || /\b(?:goi y|de xuat|tim giup|cho xem|chon giup|ke ten|liet ke|danh sach|recommend|suggest|show me|looking for|which|what|find me|lich chieu|suat|showtimes?|bao gia|dat ve|ticket price)\b/.test(preferenceText(text))) return false;
  const textNoTone=preferenceText(text);
  return /^\s*(?:minh|toi|tui|i|we)\s+(?:rat |really )?(?:thich|uu tien|like|prefer|enjoy)\b/.test(textNoTone) ||
    /\b(?:minh|toi|tui)\s+(?:rat\s+)?me la\b|\b(?:xin kieu|xin mien|not for me)\b/.test(textNoTone) ||
    /\b(?:cang nhu|on edge|looking forward to|can.t wait)\b/.test(textNoTone);
}

export const viewerGenreLabel=(key,en)=>en ? genreAliases[key]?.[0] : {
  adventure:'phiêu lưu',family:'gia đình',horror:'kinh dị',action:'hành động',animation:'hoạt hình',comedy:'hài',
  drama:'chính kịch',musical:'nhạc kịch',romance:'lãng mạn',fantasy:'kỳ ảo',science_fiction:'viễn tưởng',thriller:'giật gân',
}[key];

export function acknowledgeViewerTaste(taste, language) {
  if (!taste.moods?.some(mood=>['excited','stressed'].includes(mood)) && !taste.preferences?.length) return null;
  const en=language==='en';
  const labels={music:['âm nhạc','music'],friendship:['tình bạn','friendship']};
  const list=direction=>(taste.preferences || []).filter(row=>row.direction===direction).map(({key})=>
    labels[key]?.[Number(en)] || viewerGenreLabel(key,en)).filter(Boolean).join(', ');
  const prefer=list('prefer'), avoid=list('avoid');
  const mood=taste.moods?.includes('excited') ? (en?'Sounds like you’re excited and looking forward to it.':'Nghe bạn đang hào hứng với buổi đi xem.') :
    taste.moods?.includes('stressed') ? (en?'That sounds stressful. I’m here if you want to talk.':'Nghe có vẻ bạn đang căng thẳng. Nếu muốn chia sẻ thêm, mình nghe đây.') : '';
  const preference=prefer && (en?`I’ll keep your interest in ${prefer} in mind.`:`Mình ghi nhớ bạn thích ${prefer}.`);
  const exclusion=avoid && (en?`I’ll leave out ${avoid} in my suggestions.`:`Khi gợi ý, mình sẽ tránh ${avoid}.`);
  return [mood,preference,exclusion].filter(Boolean).join(' ') || null;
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
