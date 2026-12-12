import { NON_MOVIE_STOP_TOKENS, removeVietnameseTones } from './intentService.js';

const normalize = value => removeVietnameseTones(value).replace(/[^a-z0-9]+/g, ' ').trim();
const compact = value => value.replace(/ /g, '');
const timeWord = /^(?:mai|may|now|soon|mon|tue|wed|thu|fri|sat|sun)$/;

function editDistance(a, b) {
  const matrix = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  matrix[0] = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      matrix[i][j] = Math.min(matrix[i - 1][j] + 1, matrix[i][j - 1] + 1, matrix[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        matrix[i][j] = Math.min(matrix[i][j], matrix[i - 2][j - 2] + 1);
      }
    }
  }
  return matrix[a.length][b.length];
}

export function catalogueTitleSpan(message) {
  const text = String(message || '');
  const quoted = text.match(/["“]([^"”]{2,65})["”]/);
  const query = normalize(text);
  const named = /\b(?:phim (?:ten|goi la)|(?:movie|film) (?:called|named|titled))\b/.test(query);
  if (quoted) return { text: quoted[1], explicit: true, asserted: named ||
    /\b(?:phim|film|movie|xem|watch|suat|lich|showtimes?)\s*["“]/i.test(removeVietnameseTones(text)) ||
    /^["“]/.test(text.trim()) };
  const match = query.match(/\b(?:phim|film|movie)\s+(?:(?:ten|goi la|called|named|titled)\s+)?(.+?)(?=\s+(?:chieu|co suat|co lich|khi nao|bao gio|dai bao|thuoc|hom nay|ngay mai|toi mai|toi nay|ngay \d|tu \d|showtimes?|screenings?|tomorrow|tonight|about|at \d|is (?:playing|showing))\b|$)/);
  if (match) return { text: match[1].replace(/\s+(?:thi sao|co duoc khong|what about it)$/, ''), explicit: true, asserted: named };
  const screening = query.match(/^(?:(?:cho minh|kiem tra|tra|co|con)\s+)*(?:lich|suat|showtimes?)(?:\s+(?:chieu|cua|for))?\s+([a-z][a-z0-9 ]*?)(?=\s+(?:imax|dolby|gold class|hom nay|ngay mai|toi nay|luc|at|\d{1,2}\b)|$)/);
  if (screening) return { text: screening[1], explicit: false };
  const watch = query.match(/\b(?:muon xem|chon xem|di xem)\s+(.+?)(?=\s+(?:hom nay|ngay mai|toi mai|toi nay|ngay kia|vao|luc|tu \d|truoc \d|sau \d|nhom|ca nhom|cho \d)\b|$)/);
  if (watch) return { text: watch[1], explicit: false };
  const followUp = query.match(/^(?:(?:con|what about|how about)\s+)?(.+?)\s+(?:thi sao|co duoc khong|what about it)$/) ||
    query.match(/^(?:con|what about|how about)\s+(.+)$/);
  if (followUp) return { text: followUp[1], explicit: true };
  const subject = query.match(/^(.+?)\s+(?:chieu|co suat|co lich|khi nao|dai bao lau|thuoc the loai|showtimes?|runtime)\b/);
  if (subject) return { text: subject[1], explicit: false };
  if (query.split(' ').length <= 4 && !/[?]/.test(text)) return { text: query, explicit: false };
  return null;
}

export function findExplicitVisitTitle(message, movies) {
  const text=' '+normalize(message)+' ';
  const candidates=movies.flatMap(movie=>[movie.title,...(movie.alternateTitles||[])].flatMap(value=>{
    const term=normalize(value||'');
    const tokens=term.split(' ');
    if (tokens.length<2 || !tokens.some(token=>/[a-z]/.test(token)&&!NON_MOVIE_STOP_TOKENS.has(token))) return [];
    return text.includes(' '+term+' ') || (compact(term).length >= 5 && text.includes(' '+compact(term)+' '))
      ? [{movie,term}]:[];
  }));
  const distinct = candidates.filter(({term})=>!candidates.some(other=>other.term!==term&&
    (' '+other.term+' ').includes(' '+term+' ')));
  const titles=[...new Map(distinct.map(({movie})=>[String(movie._id),movie])).values()];
  return titles.length===1?titles[0]:null;
}

export function resolveCatalogueTitle(span, movies, { allowTypos = true } = {}) {
  const query = normalize(span?.text || '');
  const tokens = query.split(' ');
  const allStopWords = tokens.every(token => NON_MOVIE_STOP_TOKENS.has(token)) && !timeWord.test(query);
  if (!query || query.length > 65 || tokens.length > 8 ||
      (!span.explicit && timeWord.test(query)) ||
      (allStopWords && (!span.explicit || tokens.length < 2))) return {};
  const matches = movies.flatMap(movie => {
    const title = normalize(movie.title);
    if (!title) return [];
    if (title === query) return [{ movie, score: 1 }];
    if (compact(query).length >= 5 && compact(title) === compact(query)) return [{ movie, score: 0.98 }];
    const words = title.split(' ');
    const listedAliases = Array.isArray(movie.alternateTitles) ? movie.alternateTitles.map(normalize) : [];
    if (allStopWords && listedAliases.includes(query)) return [{ movie, score: 0.94 }];
    if (allStopWords) return [];
    const alternateForms = /\(([^()]*)\)|\[([^\[\]]*)\]/g;
    const forms = [movie.title.replace(alternateForms, ' '),
      ...Array.from(movie.title.matchAll(alternateForms), match => match[1] ?? match[2])];
    const segments = forms.flatMap(form =>
      [form, ...form.split(/[:–—,&|]|\s-\s|\b(?:and|và|x)\b/iu)]).map(normalize);
    const aliases = new Set([...listedAliases, ...segments, ...words.slice(0, -1).map((_, i) => words.slice(0, i + 1).join(' '))]);
    const acronym = words.map(word => word[0]).join('');
    if (span.explicit && acronym.length >= 3 && !timeWord.test(acronym)) aliases.add(acronym);
    aliases.delete(title);
    const validAliases = [...aliases].filter(alias => alias.length >= 4 ||
      (span.explicit && listedAliases.includes(alias) && alias.length >= 2) ||
      (span.explicit && alias === acronym && alias.length >= 3))
      .filter(alias => /[a-z]/.test(alias) && !alias.split(' ').every(token => NON_MOVIE_STOP_TOKENS.has(token)));
    if (validAliases.includes(query) || (compact(query).length >= 5 && validAliases.some(alias => compact(alias) === compact(query)))) {
      return [{ movie, score: 0.94 }];
    }
    if (!allowTypos || query.length < 5 || (!span.explicit && /^[a-z]{1,4}\b/.test(query))) return [];
    const score = Math.max(0, ...[title, ...validAliases].map(alias => {
      if (alias.split(' ').length !== tokens.length || alias.length < 5 || Math.abs(alias.length - query.length) > 2) return 0;
      const distance = editDistance(alias, query);
      return distance <= (alias.length >= 9 ? 2 : 1) ? 0.9 - distance / (2 * Math.max(alias.length, query.length)) : 0;
    }));
    return score >= 0.8 ? [{ movie, score }] : [];
  }).sort((a, b) => b.score - a.score);
  if (matches.length > 1 && matches[0].score - matches[1].score < 0.04) {
    return { ambiguous: matches.filter(entry => matches[0].score - entry.score < 0.04).slice(0, 3).map(entry => entry.movie) };
  }
  return { movie: matches[0]?.movie };
}
