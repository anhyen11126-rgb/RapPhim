import { INTENTS, normalizeGenZVietnamese } from './intentService.js';
import { redactAvenText } from './privacy.js';

const questionWords = new Set('cho minh toi tui em biet hoi muon can gi co la cua mot cac nhung nao hay the vay khong duoc o rap phim voi va thi giup'.split(' '));
const words = text => new Set(normalizeGenZVietnamese(text).split(/[^a-z0-9]+/).filter(word=>word.length>1&&!questionWords.has(word)));

function findPublicFaq(message, faqs) {
  const query = words(message);
  if (query.size < 3) return null;
  const matches = faqs.flatMap(faq=>{
    const terms=words(faq.question);
    const overlap=[...terms].filter(term=>query.has(term)).length;
    const coverage=overlap/Math.max(query.size,terms.size);
    return overlap>=3&&coverage>=0.8?[{faq,coverage}]:[];
  }).sort((a,b)=>b.coverage-a.coverage);
  return matches[0] && (!matches[1] || matches[0].coverage-matches[1].coverage>=0.15) ? matches[0].faq : null;
}

/** Public descriptions come from the current cinema snapshot, independent of provider routing. */
export function resolveCustomerKnowledge({message,context,movie,cinemaId,entities}) {
  const text=normalizeGenZVietnamese(message);
  const pricingOrAction=/\b(?:gia ve|bao gia|ngan sach|giu ghe|nhan qr|huy ve|doi ve|hoan tien|tra cuu don|dat ngay|con ghe|ghe trong|con suat|co suat|lich chieu|gio chieu)\b/.test(text);
  if (pricingOrAction || entities?.bookingLookupMode || entities?.ticketChangeType) return null;

  if (/\b(?:diem danh gia|luot danh gia|duoc may sao|bao nhieu sao|nguoi cham)\b/.test(text)) {
    if (!movie) return {intent:INTENTS.MOVIE_DETAIL,reply:'Bạn muốn mình kiểm tra đánh giá của phim nào?'};
    const count=movie.verifiedRatingCount;
    if (!Number.isSafeInteger(count)||count<=0||!Number.isFinite(movie.rating)) {
      return {intent:INTENTS.MOVIE_DETAIL,reply:movie.title+' chưa có điểm đánh giá từ lượt chấm đã xác minh.'};
    }
    const rating=new Intl.NumberFormat('vi-VN',{maximumFractionDigits:2}).format(movie.rating);
    const sampleNote=count===1?' Mới có một lượt chấm nên chưa đủ để kết luận đây là phim hay nhất.':'';
    return {intent:INTENTS.MOVIE_DETAIL,reply:movie.title+' có điểm trung bình '+rating+' từ '+count+' lượt chấm.'+sampleNote};
  }

  const roomCount=/\b(?:bao nhieu|may|tong so)\s+(?:loai\s+)?(?:phong chieu|phong vat ly|phong)\b/.test(text) ||
    /\bphan biet\b.*\bloai phong\b.*\bphong vat ly\b/.test(text);
  if (roomCount && !entities?.dateFilter && !entities?.timeFilter) {
    const cinema=(context.cinemas||[]).find(item=>String(item._id)===String(cinemaId))||context.primaryCinema;
    const rooms=(context.rooms||[]).filter(room=>String(room.cinemaId)===String(cinema?._id));
    if (!rooms.length) return {intent:INTENTS.ROOM_INFO,reply:'Mình chưa xác minh được danh mục phòng của rạp này.'};
    const types=Map.groupBy(rooms,room=>room.roomType);
    const breakdown=[...types].map(([type,items])=>type+': '+items.length+' phòng').join(' · ');
    return {intent:INTENTS.ROOM_INFO,reply:cinema.name+' có '+rooms.length+' phòng vật lý thuộc '+types.size+
      ' loại. '+breakdown+'. Loại phòng là nhóm, còn mỗi phòng vật lý có lịch và tồn ghế riêng.'};
  }

  if (entities?.matchedMovie || entities?.dateFilter || entities?.timeFilter ||
      /\b(?:ghe|suat|ve|combo|khuyen mai|voucher|gia|uu dai|thanh toan|tai khoan|otp|qr)\b/.test(text)) return null;
  const faq=findPublicFaq(message,context.systemFaqs||[]);
  return faq ? {intent:INTENTS.GENERAL_CHAT,reply:redactAvenText(faq.answer)} : null;
}
