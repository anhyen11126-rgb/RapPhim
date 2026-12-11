import { INTENTS, normalizeGenZVietnamese } from './intentService.js';
import { redactAvenText } from './privacy.js';
import { moviePermittedForAge, readVisitLanguage } from './visitConditions.js';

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

  if (movie && /\b(?:xem duoc|duoc xem|phu hop|hop voi|vao duoc)\b/.test(text)) {
    const ages=readVisitLanguage(message).childAges;
    if (ages?.length && !entities?.dateFilter && !entities?.timeFilter) {
      const age=Math.min(...ages);
      const rating=movie.verifiedAgeRating;
      if (!rating || !/^(?:P|T(?:11|13|16|18))$/.test(rating)) {
        return {intent:INTENTS.MOVIE_DETAIL,reply:'Mình chưa xác minh được điều kiện độ tuổi cho '+movie.title+'.'};
      }
      if (moviePermittedForAge(movie,age)) {
        return {intent:INTENTS.MOVIE_DETAIL,reply:movie.title+' có nhãn '+rating+', phù hợp với độ tuổi bạn nêu.'};
      }
      const choices=(context.movies||[]).filter(candidate=>candidate._id!==movie._id&&moviePermittedForAge(candidate,age)&&
        candidate.showtimes?.some(slot=>slot.bookingLink && slot.availableSeats>0)).slice(0,3);
      const alternatives=choices.length?' Có thể xem thêm '+choices.map(choice=>choice.title).join(' hoặc ')+'.':
        ' Bạn muốn mình tìm phim phù hợp với bé không?';
      return {intent:INTENTS.MOVIE_DETAIL,reply:movie.title+' có nhãn '+rating+' nên bé '+age+' tuổi chưa đủ tuổi xem.'+alternatives};
    }
  }

  if (/\b(?:gui xe|do xe|giu xe|bai xe)\b/.test(text) && /\b(?:mien phi|phi|gia)\b/.test(text)) {
    const faq=findPublicFaq(message,context.systemFaqs||[]);
    return {intent:INTENTS.CINEMA_LOCATION,reply:faq ? redactAvenText(faq.answer) :
      'Mình chưa có thông tin xác minh phí gửi xe. Bạn có thể hỏi quầy thông tin của rạp trước khi đến.'};
  }

  if (/\b(?:diem danh gia|luot danh gia|duoc may sao|bao nhieu sao|nguoi cham|chua ai danh gia|chua co danh gia)\b/.test(text)) {
    if (!movie) return {intent:INTENTS.MOVIE_DETAIL,reply:'Bạn muốn mình kiểm tra đánh giá của phim nào?'};
    const count=movie.verifiedRatingCount;
    if (!Number.isSafeInteger(count)||count<=0||!Number.isFinite(movie.rating)) {
      const description=typeof movie.description==='string' ? redactAvenText(movie.description).split(/(?<=[.!?])\s+/)[0] : '';
      const detail=/\b(?:dang xem|nen xem|chua ai danh gia|chua co danh gia)\b/.test(text)&&description&&description.length<=280
        ? ' Mô tả công khai: '+description : '';
      return {intent:INTENTS.MOVIE_DETAIL,reply:movie.title+' chưa có điểm đánh giá từ lượt chấm đã xác minh.'+detail};
    }
    const rating=new Intl.NumberFormat('vi-VN',{maximumFractionDigits:2}).format(movie.rating);
    const sampleNote=count===1?' Mới có một lượt chấm nên chưa đủ để kết luận đây là phim hay nhất.':'';
    return {intent:INTENTS.MOVIE_DETAIL,reply:movie.title+' có điểm trung bình '+rating+' từ '+count+' lượt chấm.'+sampleNote};
  }

  const roomCount=/\b(?:bao nhieu|may|tong so)\s+(?:loai\s+)?(?:phong chieu|phong vat ly|phong)\b/.test(text) ||
    /\bloai phong\b.*\b(?:nghia la|chi co|phong vat ly)\b/.test(text) ||
    /\b(?:mo them|them|mo moi)\s+phong\s+thu\s+\d+\b/.test(text);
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
