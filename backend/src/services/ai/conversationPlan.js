import { INTENTS, normalizeGenZVietnamese } from './intentService.js';

export const READ_ONLY_QUESTIONS = new Set([
  INTENTS.MOVIE_SEARCH, INTENTS.MOVIE_DETAIL, INTENTS.MOVIE_RECOMMENDATION,
  INTENTS.SHOWTIME_SEARCH, INTENTS.SHOWTIME_3D, INTENTS.ROOM_INFO,
  INTENTS.TICKET_PRICE, INTENTS.SEAT_AVAILABILITY, INTENTS.CINEMA_LOCATION,
  INTENTS.CONCESSION_COMBO, INTENTS.PROMOTION_VOUCHER,
]);

const CINEMA_VOCABULARY = new Set(
  'phim movie movies film films xem watch vui hay suggest recommend ghế seat seats trống available lịch chiếu showtime showtimes giờ tonight tối giá price vé ticket tickets combo popcorn'.split(' ')
);

export function cinemaVocabularyHints(query) {
  return (query.toLowerCase().match(/\p{L}+/gu) || []).filter(word => CINEMA_VOCABULARY.has(word)).slice(0, 24);
}

export function splitIndependentQuestions(message) {
  return message.split(/;\s*|\?\s+|\.\s+(?=also\b|separately\b|ngoài ra\b|đồng thời\b|riêng\b)|\s+(?:and\s+(?=what\b|when\b|how\b|where\b)|và\s+(?=mấy\b|bao\b|khi\b|ở\b))/iu)
    .map((question) => question.trim()).filter(Boolean);
}

export function needsSemanticRouting(query, intent, entities) {
  if (entities.unmatchedMovieTitle || entities.movieDetailAspect === 'SPOILER_REQUEST') return false;
  const text = normalizeGenZVietnamese(query);
  const domain = /\b(phim|ve|rap|suat|ghe|combo|imax|dolby|cinema|movie|film|ticket|seat|showtime|screening|popcorn)\w*\b/;
  const reasoning = /\b(so sanh|uu tien|phuong an|neu .+ thi|can nhac|giua .+ va|danh doi|compare|depending on|trade.?off|weigh|versus|prefer|prioriti[sz]e|factor in|given that)\b/;
  return (intent === INTENTS.UNKNOWN || READ_ONLY_QUESTIONS.has(intent)) &&
    domain.test(text) && reasoning.test(text) && text.split(/\s+/).length >= 8;
}

export function parseIntentPlan(text) {
  try {
    const values = JSON.parse(text);
    return Array.isArray(values) && values.length <= 2 && values.every((value) => READ_ONLY_QUESTIONS.has(value))
      ? [...new Set(values)]
      : null;
  } catch {
    return null;
  }
}
