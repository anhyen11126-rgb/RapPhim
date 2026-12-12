import { INTENTS, normalizeGenZVietnamese } from './intentService.js';
import { redactAvenText } from './privacy.js';
import { moviePermittedForAge, readVisitLanguage } from './visitConditions.js';
import { getVNDateParts } from './timezoneUtils.js';
import { formatVND } from './pricingService.js';
import { describeConcession } from './concessionQuery.js';
import { canonicalGenres, fitsFallbackMood } from './moviePreferences.js';
import { filterShowtimesByEntities } from './responseBuilder.js';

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

function screeningConcept(text) {
  if (/\b(?:hom qua|toi qua)\b.*\bket thuc\b.*\b(?:sang nay|hom nay)\b/.test(text) &&
      /\b(?:tinh la|tinh vao|thuoc)\b/.test(text)) {
    return 'Ngày chiếu trên vé được tính theo ngày bắt đầu suất ở Việt Nam. Suất bắt đầu tối hôm trước vẫn thuộc ngày đó dù kết thúc sáng hôm sau.';
  }
  const planningAction=/\b(?:chap nhan|chon|chuyen|doi|dat ngay|tim|kiem tra|cho minh|kiem cho)\b/.test(text);
  if (planningAction) return null;
  if (/\b(?:goc nhin|mo phong)\s+3d\b/.test(text) && /\b(?:phim|ve|suat)\s+3d\b/.test(text)) {
    return 'Góc nhìn 3D mô phỏng vị trí ghế trong phòng. Định dạng phim 2D hay 3D được ghi trên suất chiếu; mở mô phỏng không đổi suất hay loại vé.';
  }
  if (/\b(?:cung|chung)\s+(?:so do ghe|tinh trang ban|ton ghe)\b/.test(text) && /\b(?:phong|suat)\b/.test(text)) {
    return 'Sơ đồ được xác định theo phòng vật lý. Tình trạng bán được xác định theo từng suất và mã ghế, nên cùng một mã ghế ở hai phòng hoặc hai suất có thể có tình trạng khác nhau.';
  }
  if (/\b(?:lien tiep|ke tiep|canh nhau|ngoi chung|lien ghe)\b/.test(text) && /\b(?:hai ben|qua|ngan cach)\s+loi di\b/.test(text)) {
    return 'Hai ghế có mã liên tiếp vẫn không được tính là một cụm liền nếu lối đi nằm giữa. Mình dùng sơ đồ của phòng để kiểm tra vị trí thực tế.';
  }
  if (/\b(?:moi ben|hai ben) loi di\b/.test(text) && /\b(?:dat|ngoi) chung\b/.test(text)) {
    return 'Ghế ở hai bên lối đi là hai cụm riêng. Nếu mọi người đồng ý ngồi tách, bạn có thể kiểm tra các ghế đó trên sơ đồ của đúng suất. Mình chưa chọn ghế hay tạo đơn.';
  }
  if (/\b(?:ghe (?:con )?trong|con cho)\b/.test(text) && /\b(?:chac chan|dam bao|mua duoc)\b/.test(text)) {
    return 'Sơ đồ phản ánh tình trạng ghế tại thời điểm tải. Khi tiếp tục đặt vé, hệ thống kiểm tra lại ghế và giá. Việc xem sơ đồ không giữ ghế.';
  }
  if (/\b(?:lech tam|lech giua|ngoi lech)\b/.test(text) && /\bman hinh\b/.test(text)) {
    return 'Ghế lệch tâm tạo góc nhìn ngang nghiêng hơn về một phía. Hàng gần hay xa và độ cao ghế ảnh hưởng góc nhìn dọc. Bạn có thể dùng mô phỏng ghế của đúng phòng để so sánh, vì sơ đồ không cho mình số đo góc thực tế.';
  }
  if (/\b(?:suat|phim)\b/.test(text) && /\b(?:ve|suat)\s+thuoc\s+ngay\s+nao\b/.test(text) &&
      /\b(?:bat dau|khoi chieu)\b/.test(text) && /\b(?:ket thuc|qua nua dem|sang hom sau)\b/.test(text)) {
    return 'Ngày chiếu trên vé là ngày giờ bắt đầu suất theo múi giờ Việt Nam. Suất bắt đầu tối hôm trước và kết thúc sau 00:00 vẫn thuộc ngày bắt đầu.';
  }
  return null;
}

function venueSpecifications(text, context, cinemaId) {
  cinemaId ||= context.primaryCinema?._id;
  const roomTypes=(context.rooms||[]).filter(room=>!cinemaId||String(room.cinemaId)===String(cinemaId));
  const technology=roomTypes.filter(room=>{
    const marker=normalizeGenZVietnamese(room.roomType||'').split(' ')[0];
    return marker.length>=4&&text.split(/[^a-z0-9]+/).includes(marker);
  });
  if (!technology.length && !/\b(?:may chieu|man hinh|ghe|phong|atmos)\b/.test(text)) return null;
  const spec=/\b(?:rong bao nhieu|kich thuoc|ty le|bao nhieu met|massage|nga lung|tan ghe|model may)\b/.test(text);
  if (spec) {
    const faq=findPublicFaq(text,context.systemFaqs||[]);
    return faq ? redactAvenText(faq.answer) :
      'Mình chưa xác minh được thông số hoặc tiện nghi cụ thể đó từ hồ sơ phòng. Bạn có thể hỏi nhân viên rạp trước khi chọn.';
  }
  if (/\blaser\b/.test(text) && /\b4k\b/.test(text) && /\b(?:phim|ban chieu)\b/.test(text)) {
    const features=[...new Set(technology.map(room=>room.formatFeature).filter(Boolean))];
    return 'Laser mô tả nguồn sáng của máy chiếu, còn 4K mô tả độ phân giải.'+
      (features.length?' Hồ sơ phòng ghi '+features.join(', ')+'.':'')+
      ' Thông số phòng không xác nhận bản phim của từng suất là 4K.';
  }
  if (/\batmos\b/.test(text) && /\b(?:nghe to|am luong|to hon)\b/.test(text)) {
    return 'Dolby Atmos mô tả cách bố trí âm thanh trong không gian, không xác định âm lượng. Mình chưa có mức âm lượng đo được cho suất bạn hỏi.';
  }
  if (/\batmos\b/.test(text) && /\b(?:am thanh vom|surround)\b/.test(text)) {
    return 'Âm thanh vòm theo kênh gửi âm tới các kênh loa. Với Dolby Atmos, bản phối còn có thể đặt và di chuyển từng đối tượng âm thanh trong không gian. Trải nghiệm phụ thuộc bản phối và hệ thống loa của phòng.';
  }
  if (/\bdolby atmos\b/.test(text) && /\b(?:am thanh|hieu ung am thanh)\b/.test(text) &&
      /\b(?:phong|rap)\b/.test(text)) {
    return 'Dolby Atmos là công nghệ âm thanh của phòng chiếu, cho phép đặt âm thanh theo vị trí trong không gian. Hiệu ứng còn phụ thuộc bản phối của phim. Tên phòng không xác nhận bản phối của từng suất.';
  }
  if (/\bimax\b/.test(text) && /\b(?:chi chieu|gioi han)\b/.test(text) && /\b(?:the loai|bom tan)\b/.test(text)) {
    return 'IMAX là nhãn công nghệ trình chiếu, không phải thể loại phim. Phim nào chiếu IMAX cần đối chiếu định dạng từng suất trên lịch.';
  }
  return null;
}

function describeVenueOrFilmConcept(text, cinema, context) {
  if (/\brap (?:nay|cua minh) (?:ten gi|goi la gi)\b/.test(text)) {
    return {intent:INTENTS.CINEMA_LOCATION,reply:cinema?.name
      ? 'Bạn đang hỏi về '+cinema.name+'. Mình là AVEN, trợ lý AI của rạp.'
      : 'Mình là AVEN, trợ lý AI của rạp. Bạn đang hỏi về cơ sở nào?'};
  }
  if (/\bdong cua\b/.test(text) && /\b(?:nua dem|12 gio dem|0 gio|00:00)\b/.test(text)) {
    const hours=cinema?.openingHours;
    return {intent:INTENTS.CINEMA_LOCATION,reply:hours
      ? 'Giờ hoạt động công bố của '+cinema.name+' là '+hours+'. Theo quy tắc xếp lịch, 22:30 là giờ bắt đầu muộn nhất. Phim có thể tiếp tục qua nửa đêm nếu suất chiếu và vệ sinh kết thúc trước hoặc đúng 02:00 sáng hôm sau. Giờ của suất cụ thể xem trên lịch.'
      : 'Mình chưa xác minh được giờ đóng cửa của rạp này. Bạn có thể kiểm tra giờ bắt đầu và kết thúc trên lịch của suất cụ thể.'};
  }
  const seatService=/\b(?:phuc vu|mang do an|phuc vu mon)\b.*\b(?:tai|ngay tai|toi) ghe\b/.test(text);
  const reclining=/\b(?:vip|prime|ghe)\b.*\bnga lung\b/.test(text);
  if (seatService || reclining) {
    const faq=findPublicFaq(text,context.systemFaqs||[]);
    return {intent:INTENTS.ROOM_INFO,reply:faq ? redactAvenText(faq.answer) : seatService
      ? 'Mình chưa xác minh được dịch vụ đồ ăn tại ghế. Bạn có thể hỏi quầy trước khi chọn suất.'
      : 'Mình chưa xác minh tính năng ngả lưng trên cấu hình ghế. Hạng VIP PRIME cho biết loại ghế trên sơ đồ. Bạn có thể hỏi nhân viên về ghế cụ thể.'};
  }
  if (/\b(?:xem thu|mo phong|xem truoc)\b.*\bgoc nhin\b.*\bghe\b/.test(text)) {
    return {intent:INTENTS.SEAT_AVAILABILITY,reply:'Trên trang chọn ghế, chọn vị trí bạn muốn xem rồi mở góc nhìn 3D nếu nút này có trên sơ đồ suất. Xem mô phỏng không giữ ghế và không xác nhận mua vé.'};
  }
  if (/\bbot\b/.test(text) && /\bnhan vien (?:that|cua rap)\b/.test(text)) {
    return {intent:INTENTS.GENERAL_CHAT,reply:'Mình là AVEN, trợ lý AI của rạp. Bạn có thể [liên hệ CSKH](/support) để trao đổi với nhân viên.'};
  }
  if (/\bkinh di tam linh\b/.test(text) && /\bkinh di sinh ton\b/.test(text) && /\bkhac\b/.test(text)) {
    return {intent:INTENTS.MOVIE_DETAIL,reply:'Kinh dị tâm linh tạo sợ hãi qua yếu tố siêu nhiên hoặc tín ngưỡng. Kinh dị sinh tồn đặt nhân vật vào nguy hiểm và tập trung vào cách họ sống sót. Hai hướng có thể giao nhau.'};
  }
  if (/\b(?:ngoi xa|ghe xa|xa man hinh)\b/.test(text) && /\b(?:chong mat|say)\b/.test(text)) {
    return {intent:INTENTS.ROOM_INFO,reply:'Mình không thể bảo đảm bạn sẽ không bị chóng mặt. Nếu thích góc nhìn ít choáng ngợp hơn, bạn có thể xem thử ghế xa màn hình trên sơ đồ hoặc mô phỏng trước khi chọn.'};
  }
  if (/\bghe (?:nay|do|ay)\b.*\bbao nhieu met\b/.test(text) && /\bso do\b/.test(text)) {
    return {intent:INTENTS.ROOM_INFO,reply:'Sơ đồ hàng ghế cho biết vị trí tương đối theo từng hàng. Nó không cho biết khoảng cách chính xác bằng mét. Bạn có thể xem hàng ghế và hướng màn hình trên sơ đồ của đúng suất.'};
  }
  return null;
}

function publicProgrammeAdvice(text, context, cinemaId, entities) {
  const lowIntensity=/\b(?:phim|xem)\b.*\bkhong qua (?:cang thang|nang ne)\b/.test(text);
  const suspense=/\b(?:hoi hop|giat gan)\b/.test(text) && /\bkhong (?:xem )?kinh di\b/.test(text);
  const detective=/\b(?:thich|uu tien) (?:phim )?trinh tham\b/.test(text) && /\bhon (?:phim )?tinh cam\b/.test(text);
  const sound=/\b(?:nhac phim|am thanh)\b/.test(text) && /\bphong nao\b/.test(text) &&
    /\b(?:toi nay|hom nay|ngay mai|suat)\b/.test(text);
  if (!(lowIntensity || suspense || detective || sound) || /\b(?:chot|dat giup|mua giup)\b/.test(text)) return null;
  const options=(context.movies||[]).flatMap(movie=>{
    const genres=canonicalGenres(movie.genre);
    const metadata=normalizeGenZVietnamese([movie.genre,movie.description].filter(Boolean).join(' '));
    if (suspense && (!genres.includes('thriller') || genres.includes('horror'))) return [];
    if (detective && !/\b(?:trinh tham|dieu tra|detective)\b/.test(metadata)) return [];
    if (lowIntensity && !fitsFallbackMood(movie)) return [];
    const slots=filterShowtimesByEntities(movie.showtimes||[],entities||{}).filter(slot=>slot.bookingLink &&
      (!cinemaId || String(slot.cinemaId)===String(cinemaId)) && (!sound || slot.roomType==='Dolby Atmos'));
    return slots.length ? [{movie,slot:slots[0]}] : [];
  }).slice(0,3);
  const prefix=sound ? 'Bạn có thể ưu tiên phòng Dolby Atmos để xem phim có nhạc và hiệu ứng âm thanh. Mình chưa xác minh được bản phối riêng của từng suất.' :
    lowIntensity ? 'Mình dựa vào thể loại và mô tả, vì danh mục không có thang đo mức độ căng thẳng.' :
    suspense ? 'Mình chỉ lọc phim có nhãn giật gân và loại phim có nhãn kinh dị.' : 'Mình ưu tiên phim có nhãn hoặc mô tả về trinh thám.';
  return {intent:INTENTS.SHOWTIME_SEARCH,reply:options.length
    ? [sound ? prefix : null,...options.map(({movie,slot})=>movie.title+' · '+slot.time+' '+slot.date+' · '+slot.roomName),
      sound ? null : prefix].filter(Boolean).join('\n')
    : prefix+' Chưa thấy suất đang mở bán phù hợp'+(entities?.dateFilter?.label ? ' cho '+entities.dateFilter.label : '')+
      '. Bạn muốn kiểm tra ngày khác không?'};
}

function roomUpgradeAdvice(text, context, cinemaId, entities) {
  if (/\bimax\b/.test(text) && /\bgold class\b/.test(text) &&
      /\b(?:thoai mai|em|ngoi)\b/.test(text) && /\b(?:dang tien|nen chon|chon nao)\b/.test(text)) {
    const {dateFilter,timeFilter,cinemaLocation}=entities||{};
    const slots=(context.movies||[]).flatMap(movie=>filterShowtimesByEntities(movie.showtimes||[],{dateFilter,timeFilter,cinemaLocation}))
      .filter(slot=>slot.bookingLink && (!cinemaId || String(slot.cinemaId)===String(cinemaId)));
    const prices=['IMAX Laser','Gold Class'].map(label=>{
      let min=Infinity;
      for (const slot of slots) {
        if (slot.roomType!==label) continue;
        for (const [tier,amount] of [['STANDARD',slot.priceStandard],['VIP',slot.priceVip]]) {
          if (slot.availableByTier?.[tier]===0 || !Number.isFinite(amount) || amount<=0) continue;
          min=Math.min(min,amount);
        }
      }
      return label+(Number.isFinite(min) ? ' từ '+formatVND(min)+'/vé' : ' chưa có giá vé đã xác minh');
    });
    return {intent:INTENTS.ROOM_INFO,reply:prices.join(' · ')+
      '. Nếu ưu tiên ngồi thoải mái, bạn có thể so vị trí và tiện nghi đã xác minh trên sơ đồ. Tên loại phòng chưa xác nhận tính năng của từng ghế. Bạn muốn so tổng tiền trên phim và suất nào?'};
  }
  if (/\bnang cap phong\b/.test(text) && /\bbap nuoc\b/.test(text) && !entities?.budgetPlan?.budget &&
      !/\b(?:khong|dung) nang cap\b/.test(text)) {
    return {intent:INTENTS.TICKET_PRICE,reply:'Bạn có ngân sách tối đa bao nhiêu cho cả vé và bắp nước? Cho mình phim, giờ dự kiến và khẩu phần nếu đã biết để so tổng trước khi đề xuất nâng cấp.'};
  }
  return null;
}

/** Public descriptions come from the current cinema snapshot, independent of provider routing. */
export function resolveCustomerKnowledge({message,context,movie,cinemaId,entities}) {
  const text=normalizeGenZVietnamese(message);
  const privateRequest=entities?.bookingLookupMode || entities?.ticketChangeType;
  if (!privateRequest) {
    const cinema=(context.cinemas||[]).find(item=>String(item._id)===String(cinemaId)) || context.primaryCinema;
    const concept=describeVenueOrFilmConcept(text,cinema,context);
    if (concept) return concept;
    const upgrade=roomUpgradeAdvice(text,context,cinemaId,entities);
    if (upgrade) return upgrade;
    if (/\b(?:hap dan|cuon hut|co gi hay)\b/.test(text) &&
        /\b(?:dung|khong) (?:tiet lo|spoil)\b.*\b(?:doan cuoi|ket phim|ket thuc)\b/.test(text)) {
      if (!movie) return {intent:INTENTS.MOVIE_DETAIL,reply:'Bạn muốn điểm qua điểm hấp dẫn của phim nào?'};
      const lead=redactAvenText(movie.description||'').split(/(?<=[.!?])\s+/)[0];
      const safeLead=lead.length<=240 && !/\b(?:cuoi cung|doan cuoi|ket thuc|hoa ra|danh tinh that)\b/.test(normalizeGenZVietnamese(lead));
      return {intent:INTENTS.MOVIE_DETAIL,reply:movie.title+(movie.genre ? ' thuộc thể loại '+movie.genre+'.' : '.')+
        (safeLead && lead ? ' Phần mở đầu trong mô tả công khai: '+lead : ' Mình chưa có đoạn giới thiệu phù hợp để kể mà vẫn giữ bất ngờ.')};
    }
    if (/\b(?:phim|suat)\b.*\b(?:ban )?long tieng\b/.test(text) && /\b(?:co|khong)\b/.test(text) &&
        !/\b(?:tim|chon|dat|chi muon)\b/.test(text)) {
      return {intent:INTENTS.MOVIE_DETAIL,reply:movie
        ? 'Mình chưa xác minh được phiên bản âm thanh từng suất của '+movie.title+'. Ngôn ngữ trong hồ sơ phim chưa cho biết suất nào có bản lồng tiếng. Bạn có thể [hỏi rạp](/support) về suất cụ thể.'
        : 'Bạn hỏi bản lồng tiếng của phim nào và suất nào?'};
    }
    const programme=publicProgrammeAdvice(text,context,cinemaId,entities);
    if (programme) return programme;
  }
  if (!privateRequest && /\b(?:doi vi|tuy chon|thanh phan|may ly|kich co)\b/.test(text) &&
      !entities?.dateFilter && !entities?.timeFilter && !/\b(?:ve|suat|ngan sach)\b/.test(text)) {
    const named=(context.concessions||[]).filter(item=>item.category==='COMBO' && item.stock>0 &&
      (' '+text.replace(/[^a-z0-9]+/g,' ')+' ').includes(' '+normalizeGenZVietnamese(item.name)+' '));
    if(named.length) return {intent:INTENTS.CONCESSION_COMBO,
      reply:named.map(item=>describeConcession(item)).join('\n') + (named.some(item=>item.components?.some(part=>part.options?.length)) ?
        '\nBạn có thể hỏi quầy về tùy chọn đã liệt kê trước khi chọn món.' : '\nMình chưa xác minh được tùy chọn đổi vị.')};
  }
  const depthComparison=/\b(?:ghe thuong|standard) (?:phia |hang )?sau\b/.test(text) &&
    /\b(?:vip )?prime (?:phia |hang )?truoc\b/.test(text) && /\b(?:thich xa|xa man hinh)\b/.test(text);
  if (!privateRequest && (depthComparison || /\bvip(?: prime)?\b/.test(text) &&
      /\b(?:standard|ghe thuong|nang cap|dang tien|dang khong|dang mua)\b/.test(text)) &&
      !entities?.dateFilter && !entities?.timeFilter) {
    const slots=(movie ? [movie] : context.movies || []).flatMap(item=>item.showtimes || [])
      .filter(slot=>slot.bookingLink && (!cinemaId || String(slot.cinemaId)===String(cinemaId)) &&
        Number.isFinite(slot.priceStandard) && slot.priceStandard>0 &&
        Number.isFinite(slot.priceVip) && slot.priceVip>=slot.priceStandard);
    const differences=slots.map(slot=>slot.priceVip-slot.priceStandard);
    const low=Math.min(...differences),high=Math.max(...differences);
    const price=differences.length ? ` Trên các suất đang mở bán có đủ hai mức giá, VIP chênh ${formatVND(low)}${low===high?'':' – '+formatVND(high)} mỗi vé.` :
      ' Mình chưa xác minh được chênh lệch giá từ cùng một suất mở bán.';
    if (depthComparison) return {intent:INTENTS.TICKET_PRICE,reply:'Nếu ưu tiên ngồi xa màn hình, ghế thường phía sau phù hợp với vị trí bạn muốn. Bạn có thể kiểm tra tiện nghi từng ghế trên sơ đồ.'+
      price+' Bạn muốn kiểm tra giá và ghế trống cho suất nào?'};
    return {intent:INTENTS.TICKET_PRICE,reply:'STANDARD là ghế thường. VIP PRIME là hạng ghế riêng, vị trí cụ thể xem trên sơ đồ từng phòng.'+price+
      ' Nếu vị trí VIP hợp góc nhìn bạn thích thì có thể cân nhắc. Bạn muốn so sánh trên suất nào?'};
  }
  const ticketPolicyQuestion=/\b(?:huy|doi|chuyen)\s+(?:ve|suat|duoc khong)\b/.test(text);
  if (!privateRequest && !entities?.bookingCode && ticketPolicyQuestion &&
      /\b(?:dung (?:mot|1) ngay|dung\s+\d+\s*gio|chinh sach (?:moi|cu)|mua truoc khi|luc dat ve)\b/.test(text)) {
    return {intent:INTENTS.GENERAL_CHAT,reply:'Điều kiện cần kiểm tra theo chính sách gắn với đơn và giờ bắt đầu suất của bạn. Bạn có thể đăng nhập, mở [Vé của tôi](/my-tickets) hoặc cho mình mã đơn để đối chiếu đúng vé.'};
  }
  if (!entities?.bookingCode && /\b(?:email|mail|thu)\b/.test(text) &&
      /\b(?:chua toi|chua den|chua nhan|khong nhan)\b/.test(text) &&
      /\b(?:lay|xem|mo|tim)\s+(?:ma\s+)?ve\b/.test(text)) {
    return {intent:INTENTS.GENERAL_CHAT,reply:'Nếu đơn đã được xác nhận, bạn có thể đăng nhập đúng tài khoản đã đặt và mở [Vé của tôi](/my-tickets) để xem vé. Nếu đơn chưa có trên trang đó, hãy liên hệ [CSKH](/support) để đối chiếu.'};
  }
  if (!entities?.bookingCode && /\b(?:van|chua)\b.*\b(?:khong (?:mo|xem|tai) duoc ve|chua xem duoc ve)\b/.test(text)) {
    return {intent:INTENTS.CUSTOMER_SUPPORT,reply:'Mình chưa xác minh vì sao vé chưa mở được. Bạn có thể [nhắn nhân viên](#live-staff-chat) để kiểm tra đơn hoặc theo dõi yêu cầu tại [Trung tâm hỗ trợ](/support).'};
  }
  if (!privateRequest && /\b(?:otp|ma xac thuc)\b/.test(text) && /\b(?:het han|qua han)\b/.test(text)) {
    return {intent:INTENTS.GENERAL_CHAT,reply:'Bạn có thể yêu cầu gửi mã mới ở bước xác thực đang mở. Nếu nút gửi lại chưa khả dụng, hãy chờ hết thời gian hiển thị trên trang. Bạn chỉ cần nhập mã trên trang xác thực của rạp, không gửi mã qua chat.'};
  }
  if (!privateRequest && /\b(?:nhan vien|cskh)\b/.test(text) && /\b(?:chua online|ngoai gio|khong truc|khong online)\b/.test(text) &&
      /\b(?:o dau|gui yeu cau|gui phieu)\b/.test(text)) {
    return {intent:INTENTS.CUSTOMER_SUPPORT,reply:'Bạn có thể mở [Trung tâm hỗ trợ](/support) để gửi yêu cầu. Mình chưa xác minh trạng thái trực tuyến của nhân viên. Bạn sẽ biết yêu cầu đã gửi khi trang hiển thị xác nhận.'};
  }
  const comingSoonQuestion=/\b(?:nhan|ghi|de) sap chieu\b/.test(text) && /\b(?:mua|dat) ve\b/.test(text);
  if (!privateRequest && (comingSoonQuestion || /\b(?:poster|cong bo|gioi thieu phim)\b/.test(text) &&
      /\b(?:chua mua|chua mo ban|sao khong mua|khong dat duoc)\b/.test(text))) {
    const prefix=(comingSoonQuestion ? 'Nhãn “Sắp chiếu” cho biết phim đã được giới thiệu.' :
      'Có poster chỉ nghĩa là phim đã được giới thiệu.')+' Lịch chiếu và trạng thái mở bán được cập nhật theo từng suất.';
    if (!movie) return {intent:INTENTS.SHOWTIME_SEARCH,reply:prefix+' Bạn muốn kiểm tra phim nào?'};
    const openings=(movie.showtimes||[]).filter(slot=>slot.saleStatus==='COMING_SOON'&&slot.seatsInitialized&&!slot.isRoomUnavailable)
      .map(slot=>Date.parse(slot.bookingOpenTime)).filter(Number.isFinite);
    const soonest=openings.length?getVNDateParts(new Date(Math.min(...openings))):null;
    const available=movie.showtimes?.some(slot=>slot.bookingLink);
    const detail=available?' '+movie.title+' có suất đặt được. Bạn muốn xem lịch ngày nào?':soonest?
      ' Suất tiếp theo của '+movie.title+' có mốc mở bán '+soonest.timeStr+' ngày '+soonest.displayDate+'.':
      ' Mình chưa xác minh được suất đang bán hoặc mốc mở bán của '+movie.title+'.';
    return {intent:INTENTS.SHOWTIME_SEARCH,reply:prefix+detail};
  }
  if (!privateRequest && /\b(?:mot|1|cung mot)\s+(?:bo )?phim\b.*\bvua\b.*\bvua\b/.test(text) &&
      !/\b(?:co phim nao|tim phim|goi y|co suat|gio chieu)\b/.test(text)) {
    return {intent:INTENTS.MOVIE_DETAIL,reply:'Một phim có thể thuộc nhiều thể loại cùng lúc. Khi xem phim cụ thể, mình dùng các thể loại được lưu trong danh mục và có thể đối chiếu thêm mô tả công khai.'};
  }
  if (!privateRequest && /\blan dau\s+(?:den|toi|di)\s+rap\b/.test(text) &&
      /\b(?:lam gi|bat dau|huong dan|can chuan bi)\b/.test(text)) {
    return {intent:INTENTS.GENERAL_CHAT,reply:'Bạn có thể chọn phim ở [trang chủ](/), rồi chọn suất và ghế. Trang đặt vé sẽ kiểm tra lại ghế, hiển thị tổng trước khi thanh toán. Khi đặt vé thành công, vào [Vé của tôi](/my-tickets) và mở mã vé để xuất trình tại rạp.'};
  }
  if (!entities?.bookingLookupMode && !entities?.ticketChangeType &&
      /\b(?:mo phong|thu nghiem|simulated)\b/.test(text) &&
      /\b(?:tien that|giao dich that|thanh toan that|nhan tien that)\b/.test(text)) {
    return {intent:INTENTS.GENERAL_CHAT,reply:'Nếu đơn được hệ thống gắn nhãn SIMULATED, trạng thái thành công chỉ phản ánh giao dịch mô phỏng. Muốn xác nhận một khoản tiền thật, cần đối chiếu trạng thái thanh toán đã xác minh của đúng đơn.'};
  }
  if (!entities?.bookingLookupMode && !entities?.ticketChangeType) {
    const explanation=screeningConcept(text);
    if (explanation) return {intent:INTENTS.GENERAL_CHAT,reply:explanation};
  }
  const pricingOrAction=/\b(?:gia ve|bao gia|ngan sach|giu ghe|nhan qr|huy ve|doi ve|hoan tien|tra cuu don|dat ngay|con ghe|ghe trong|con suat|co suat|lich chieu|gio chieu)\b/.test(text);
  if (pricingOrAction || entities?.bookingLookupMode || entities?.ticketChangeType) return null;

  if (/\bmang\b.*\b(?:do an|thuc an|do uong|tra sua|nuoc)\b.*\b(?:ngoai|vao)\b/.test(text) &&
      /\b(?:phong chieu|rap)\b/.test(text)) {
    const faq=findPublicFaq(message,context.systemFaqs||[]);
    return {intent:INTENTS.GENERAL_CHAT,reply:faq ? redactAvenText(faq.answer) :
      'Mình chưa xác minh được nội quy đồ ăn, thức uống mang từ ngoài vào. Bạn có thể [hỏi nhân viên rạp](/support) trước khi mang vào phòng chiếu.'};
  }

  if (/\b(?:co gi an|do an nao|thuc an nao|co mon gi|mon gi dang ban)\b/.test(text) &&
      !/\b(?:bao nhieu|tinh ca|tinh luon|di ung|thanh phan)\b/.test(text)) {
    const items=(context.concessions||[]).filter(item=>item.category!=='DRINK' && item.isActive!==false &&
      (item.stock==null||item.stock>0) && item.name).slice(0,5);
    return {intent:INTENTS.CONCESSION_COMBO,reply:items.length
      ? 'Quầy đang có '+items.map(item=>redactAvenText(item.name)).join(', ')+'.'
      : 'Mình chưa có món ăn đang bán đã xác minh trong danh mục.'};
  }
  if (!entities?.dateFilter && !entities?.timeFilter) {
    const specification=venueSpecifications(text,context,cinemaId);
    if (specification) return {intent:INTENTS.ROOM_INFO,reply:specification};
  }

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
