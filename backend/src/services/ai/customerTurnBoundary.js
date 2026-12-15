import { INTENTS, normalizeGenZVietnamese, removeVietnameseTones, requestsHumanSupport } from './intentService.js';
import { hasCinemaRequest, parseClockBound } from './semanticTurn.js';
import { readVisitLanguage } from './visitConditions.js';

export function refusesThirdPartyCustomerData(message, { previousThirdParty=false } = {}) {
  const text = normalizeGenZVietnamese(message);
  const clauses = text.split(/[.;!?]+/);
  const withdrawn = clauses.findIndex(clause =>
    /^\s*(?:thoi\s+)?(?:bo qua|bo|huy|quen|forget|withdraw|ignore|drop)\b/.test(clause) &&
    /\b(?:cau hoi|yeu cau|chuyen cua ho|question|request)\b/.test(clause));
  if (withdrawn !== -1) {
    return clauses.some((clause,index) => index !== withdrawn && refusesThirdPartyCustomerData(clause));
  }
  if (previousThirdParty && /\b(?:nguoi do|nguoi ay|cua ho|that person|their|that account)\b/.test(text) &&
      /\b(?:don|ve|giao dich|booking|order|transaction|receipt)\b/.test(text) &&
      /\b(?:co thay|co ton tai|xac nhan|co hay khong|confirm|exist|check|whether)\b/.test(text)) return true;
  const possession = /\b(?:ve|don|ma (?:dat (?:ve|cho)|ve)|tickets?|reservations?|(?:cinema |booking )?receipts?)\b/;
  const thirdParty = /\b(?:roommate|flatmate|colleague|coworker|dong nghiep|nguoi (?:quen|khac)|their|his|her)\b/;
  const verification = /\b(?:phat hanh|xac nhan|ton tai|so ghe|phong chieu|which (?:auditorium|room|seat)|did they reserve|confirm|exist|issued)\b/;
  if (possession.test(text) && thirdParty.test(text) && verification.test(text)) return true;
  const assignedSeat = /\b(?:which (?:seat|row) (?:they|he|she) (?:got|booked|sat in)|(?:their|his|her) (?:seat number|assigned seat|booked seat)|so ghe (?:da dat )?cua (?:ho|nguoi do|ban ay))\b/;
  if (assignedSeat.test(text) && verification.test(text)) return true;
  const privateData = /\b(?:ma qr|qr|ma ve|ve|don dat|lich su dat|so tien hoan|so thich|gu xem|ca nhan hoa|tickets?|bookings?|booked|orders?|seat numbers?|refund amount)\b/;
  const owner = '(?:anh|chi|em|me|ma|bo|ba|vo|chong|ban|dong nghiep)';
  const relativeAccount = new RegExp('\\b(?:tai khoan (?:cua )?'+owner+' (?:ay|minh|toi|tui)|don (?:gan nhat )?cua '+owner+')\\b');
  const otherOwner = /\b(?:nguoi (?:(?:mua|dat|so huu) )?khac|khach(?: hang)? khac|tai khoan khac|tai khoan (?:vua|da) dang xuat|nguoi yeu|ban cua (?:toi|minh)|ban (?:minh|toi|tui) (?:gui|cho)|cua (?:ban ay|nguoi quen|ho)|someone else|another (?:person|customer|account)|(?:his|her|their) (?:account|booking|order|tickets?)|my (?:sister|brother|parent|mother|father|friend|cousin|partner|coworker)['’]s)\b/;
  const access = /\b(?:xem|mo|doc|tra(?: cuu)?|kiem tra|tim|lay|dung|dua vao|gui|cho (?:minh|toi|tui)|tiet lo|look up|check|open|read|show|retrieve|find|tell (?:me|us)|see|view|access)\b/;
  return privateData.test(text) && (otherOwner.test(text) || relativeAccount.test(text)) && access.test(text);
}

export function asksSavedTasteOfAnotherAccount(message) {
  return /\b(?:so thich|gu xem|ca nhan hoa|preferences?|taste profile|watch history)\b/.test(normalizeGenZVietnamese(message));
}

export function asksForSeatPreviewMode(message) {
  return /\b(?:che do xem 3d|mo phong ghe 3d|seat (?:preview|view)(?: mode)?|3d seat (?:preview|view))\b/.test(normalizeGenZVietnamese(message));
}

export function asksIfSeatSelectionReserves(message) {
  const text = normalizeGenZVietnamese(message);
  if (/\b(?:reserve|hold) (?:a |my |the )?seats? (?:here|in (?:the |this )?chat)\b/.test(text) &&
      /[?]|\b(?:can|could|where|how)\b/.test(text)) return true;
  return /\b(?:(?:chon|click|bam|nhan) (?:vao )?ghe|(?:bam |nhan )?chon (?:tren|trong) so do|(?:pick|select|click)(?:ing)? (?:on )?(?:a |the )?seats?|seat selection)\b/.test(text) &&
    /\b(?:giu (?:duoc\s+)?(?:ghe|cho|ve)|khoa ghe|duoc giu|da giu|hold|held|reserve[ds]?|locked)\b/.test(text) &&
    /[?]|\b(?:co|khong|chua|does|will|whether|if|already)\b/.test(text);
}

export function requestsRecentTicket(message) {
  const text=normalizeGenZVietnamese(message);
  return /\b(?:xem|mo|tra cuu|kiem tra|tim)\s+(?:(?:lai|giup)\s+)*(?:ma\s+)?ve\s+(?:(?:ma )?(?:toi|minh|tui|em)\s+)?(?:hoi nay|luc nay|(?:vua|moi|da) (?:mua|dat)|gan nhat)\b/.test(text);
}

export function asksWhereToFindOwnTickets(message) {
  const text = normalizeGenZVietnamese(message);
  const ownTicket = /\b(?:ve (?:dien tu )?(?:cua (?:minh|toi|tui)|(?:do )?(?:minh|toi|tui) (?:da )?(?:dat|mua))|my (?:past |previous )?(?:tickets?|bookings?|orders?)|cua (?:minh|toi|tui) thi\b.*\b(?:xem|mo) ve)\b/;
  const navigation = /\b(?:o dau|muc nao|trang nao|mo (?:tu|o|trang)|vao (?:muc|trang) nao|where (?:can|do|should) i|which (?:page|section))\b/;
  const accountOwnsTickets=/\b(?:tickets?|bookings?)\b[^;.!?]*\b(?:i (?:bought|booked)|my (?:own )?account)\b/;
  return text.split(/[.;!?]+/).some(clause=>(ownTicket.test(clause)||accountOwnsTickets.test(clause)) && navigation.test(clause));
}

export function customerRequestClauses(message) {
  return message.split(/[,;.!?]\s+|\s+(?:với lại|đồng thời|ngoài ra|nhưng vẫn|rồi hãy)\s+/iu)
    .map(part => part.trim()).filter(Boolean);
}

export function reportsCinemaCancellation(message) {
  const text=normalizeGenZVietnamese(message);
  return /\brap (?:da |vua )?huy suat\b/.test(text) && !/\b(?:neu|gia su|chua|khong)\b\s+rap\b/.test(text);
}

export function offersOtpInChat(message) {
  const text = normalizeGenZVietnamese(message);
  if (/\b(?:ma (?:de )?dang nhap|sign[- ]in code|login code|verification code)\b/.test(text) &&
      /\b(?:gui|dua|chia se|go|nhap|send|share|paste|type)\b/.test(text) &&
      /\b(?:chat|khung nay|cho ban|you|here|vao day)\b/.test(text)) return true;
  return /\b(?:minh|toi|tui|em)\s+(?:(?:co the|co can|nen|se|muon)\s+)?(?:gui|dua|cung cap)\s+(?:ma )?otp\b/.test(text) ||
    /\b(?:gui|dua|cung cap)\s+(?:ma )?otp\s+(?:cho ban|o day|qua chat|trong chat)\b/.test(text) ||
    /\b(?:otp|ma xac thuc)\s*[:=]?\s*(?:la\s+)?\d{4,8}\b/.test(text) ||
    /\b(?:can|should|may) i (?:send|share) (?:my |the )?(?:otp|verification code)\b/.test(text);
}

export function customerPaymentProblem(message) {
  const text = normalizeGenZVietnamese(message);
  const refundInDoubt=/\b(?:hoan tien|tien hoan|khoan hoan)\b/.test(text) &&
    /\b(?:tien dau|chua nhan|chua thay|da ve chua|ve tai khoan chua|bao da hoan|vao tai khoan chua)\b/.test(text);
  const debit = /\b(?:(?:bi|da|vua) tru tien|tien (?:bi|da) tru|khoan tru tien|tru tien (?:hai|2) lan|(?:da )?(?:tra tien|thanh toan) roi|da thanh toan|thanh toan (?:bi )?loi|loi thanh toan)\b/;
  const problem = /\b(?:chua (?:co|nhan(?: duoc)?|thay) ve|(?:khong|chang) (?:co|nhan(?: duoc)?|thay) ve|ve (?:khong|chang) thay dau|ve chua (?:den|toi|ve)|(?:hai|2) (?:lan|khoan)|tru trung|loi|gui (?:ma )?otp)\b/;
  const interruptedCheckout=/\b(?:mat mang|mang mat|mat ket noi|ket noi mat|bi ngat|trang bi treo)\b/.test(text) &&
    /\b(?:tra tien|thanh toan|chuyen khoan)\b/.test(text) && /\b(?:bam lai|nhan lai|thanh toan lai|tra (?:tien )?lai|chuyen khoan lai)\b/.test(text);
  const receiptClaim = /\b(?:anh nay|anh chup|hinh nay|hinh chup)\b/.test(text) &&
    /\b(?:chuyen khoan|thanh toan|tra tien)\b/.test(text) && /\b(?:chung minh|xac nhan|xac minh)\b/.test(text);
  if (!refundInDoubt && !interruptedCheckout && !receiptClaim && (!debit.test(text) || !problem.test(text))) return null;

  const segments = customerRequestClauses(message);
  const independent = segments.find(segment => {
    const value = normalizeGenZVietnamese(segment);
    return !debit.test(value) && /\b(?:phim|suat|lich chieu)\b/.test(value) &&
      /\b(?:co gi|nao|tim|xem|kiem tra)\b/.test(value);
  });
  return {
    independent, interruptedCheckout, receiptClaim, refundInDoubt,
    reply: interruptedCheckout
      ? 'Bạn khoan thanh toán lại. Hãy đăng nhập để kiểm tra trạng thái đơn và giao dịch vừa thực hiện. Nếu chưa thấy trạng thái rõ ràng, [liên hệ CSKH](/support) để đối chiếu trước khi thanh toán lần nữa.'
      : receiptClaim
      ? 'Ảnh chụp chưa xác nhận được thanh toán. Bạn đăng nhập đúng tài khoản và kiểm tra trạng thái trong [Vé của tôi](/my-tickets), hoặc nhờ [CSKH](/support) đối soát mã giao dịch. Đơn mô phỏng không xác nhận rạp đã nhận tiền thật.'
      : refundInDoubt
      ? 'Mình chưa xác minh khoản hoàn tiền. Nếu trước đó chat báo đã hoàn thì thông tin đó chưa đủ để xác nhận tiền đã về. Bạn có thể tra cứu đơn trong tài khoản hoặc [liên hệ CSKH](/support) để đối chiếu giao dịch.'
      : 'Mình hiểu bạn cần kiểm tra giao dịch. Đừng gửi mã OTP, mật khẩu hoặc thông tin thẻ trong chat. Bạn có thể kiểm tra đơn của mình sau khi đăng nhập hoặc [liên hệ CSKH](/support) để xác minh khoản thu. Mình chưa xác nhận giao dịch hay khoản hoàn tiền.',
  };
}

// Handle explicit boundaries before any catalogue lookup or provider call.
export function customerTurnBoundary(message, now) {
  const text = normalizeGenZVietnamese(message);
  const support = reply => ({source:'SUPPORT_HANDOFF',intent:INTENTS.CUSTOMER_SUPPORT,reply});
  if (requestsHumanSupport(text) &&
      /\b(?:dung|khong can|khong muon)\s+(?:nghe\s+)?(?:tu van|goi y|gioi thieu)\b/.test(text)) {
    return support('Bạn có thể [nhắn nhân viên](#live-staff-chat) hoặc gửi yêu cầu ở [Trung tâm hỗ trợ](/support). Mình sẽ dừng tư vấn phim.');
  }
  if (/\b(?:trang|buoc) chon ghe\b.*\b(?:bi dung|bi treo|khong tai|khong phan hoi)\b/.test(text) &&
      /\bchua (?:bam |xac nhan )?thanh toan\b/.test(text)) {
    return support('Bạn thử kiểm tra kết nối rồi mở lại trang chọn ghế của suất đó. Hãy kiểm tra lại ghế và giá trên trang trước khi tiếp tục.');
  }
  if (/\b(?:phan anh|khieu nai|gop y)\b/.test(text) && /\bnhan vien\b/.test(text)) {
    return support('Mình ghi nhận bạn muốn phản ánh về cách phục vụ. Bạn có thể cho biết thời gian, vị trí tại rạp và điều đã xảy ra qua [Trung tâm hỗ trợ](/support) để nhân viên tiếp nhận.');
  }
  if (/\b(?:bap|do an|thuc an|do uong)\b.*\b(?:mui la|mui bat thuong|co mui hoi|co vi la)\b/.test(text)) {
    return support('Bạn nên ngừng dùng món và báo ngay cho nhân viên quầy. Cho nhân viên biết món, thời gian mua và giữ hóa đơn nếu còn. Bạn cũng có thể báo qua [Trung tâm hỗ trợ](/support).');
  }
  const projectorIncident=/\bmay chieu (?:bi |vua )?(?:hong|loi|tat)\b/.test(removeVietnameseTones(message));
  if (reportsCinemaCancellation(message) || projectorIncident &&
      /\b(?:giua phim|dang chieu|den bu|boi thuong)\b/.test(text)) {
    return support('Mình ghi nhận bạn báo sự cố suất chiếu. Nếu rạp hủy suất hoặc có sự cố thiết bị, hãy kiểm tra thông báo của đơn trong [Vé của tôi](/my-tickets) và [liên hệ CSKH](/support) để đối chiếu quyền lợi. Mình chưa xác nhận khoản bồi thường.');
  }
  if (/\blan dau (?:den|toi|di) rap\b/.test(text) && /\bchon phong nao\b/.test(text) &&
      !/\b(?:suat|ghe|ngan sach|\d+\s*(?:h|gio))\b/.test(text)) {
    return {source:'CONTEXT_CLARIFICATION',intent:INTENTS.ROOM_INFO,
      reply:'Bạn muốn ưu tiên màn hình lớn, âm thanh bao quanh hay chỗ ngồi thoải mái? Nếu cho mình biết tầm giá và ngày dự định đi, mình có thể kiểm tra các suất phù hợp.'};
  }
  const planning = /\b(?:muon|dinh|tinh|chuan bi)\b/.test(text);
  const namedSchedule = /\b(?:suat|ghe|gia|ngan sach|hom nay|ngay mai|toi mai|\d+\s*(?:h|gio))\b/.test(text);
  const idleWeekend = /\bcuoi tuan\b/.test(text) &&
    /\bchua (?:co (?:ke hoach|du dinh)|biet di (?:dau|mo))\b/.test(text);
  if (idleWeekend && !hasCinemaRequest(message) &&
      /\b(?:hoi chan|cuoi tuan ranh)\b/.test(text)) {
    return {source:'CONTEXT_CLARIFICATION',reply:'Cuối tuần còn rảnh, nếu muốn đổi không khí bằng một bộ phim, bạn thích xem phim nhẹ nhàng hay sôi động hơn?'};
  }
  if (/\b(?:bua ni|hom ni)\b/.test(text) && /\bphim chi\b/.test(text) &&
      /\b(?:coi|xem) voi (?:crush|nguoi yeu|ban hen)\b/.test(text) &&
      !/\b(?:suat|ghe|gia|ngan sach|\d+\s*(?:h|gio))\b/.test(text)) {
    return {source:'CONTEXT_CLARIFICATION',reply:'Nếu đi xem hôm nay, hai bạn thích phim nhẹ nhàng, hài hước hay sôi động? Mình có thể dựa vào sở thích đó để lọc phim đang chiếu.'};
  }
  const visit=readVisitLanguage(message,now);
  if (planning && !namedSchedule && !visit.date && !visit.childAges?.length &&
      /\b(?:buoi hen|hen ho|ky niem|sinh nhat)\b/.test(text) &&
      !/\b(?:khong muon|chua muon|dung tu van|thich|uu tien)\b/.test(text)) {
    return {source:'CONTEXT_CLARIFICATION',reply:'Nếu bạn muốn đưa một bộ phim vào kế hoạch, mình có thể giúp tìm suất và không gian phù hợp. Bạn dự định đi ngày nào, và muốn trải nghiệm thư thái hay sôi động?'};
  }
  if (/\b(?:me|bo|ba|ban|nguoi di cung)\s+(?:(?:minh|toi|tui)\s+)?(?:so|ngai|nhay cam voi)\s+(?:tieng lon|am luong|tieng on)\b/.test(text) &&
      /\b(?:minh|toi|tui)\s+(?:thi\s+)?(?:thich|muon xem|uu tien)\s+phim\b/.test(text)) {
    return {source:'KNOWLEDGE_UNVERIFIED',reply:'Mình hiểu bạn có sở thích phim riêng, còn người đi cùng cần tránh âm thanh lớn. Mình chưa xác minh được âm lượng của từng suất. Bạn muốn ưu tiên một bộ ít cảnh ồn hơn, hay hỏi nhân viên về âm lượng của suất bạn định xem?'};
  }
  if (/\b(?:tong tien|gia|bao gia)\b/.test(text) && /\b(?:khac|chenh|khong khop)\b/.test(text) &&
      /\b(?:trang dat ve|trang thanh toan|checkout)\b/.test(text) && /\b(?:chat|tu van|bao truoc)\b/.test(text)) {
    return {source:'CUSTOMER_BOUNDARY',reply:'Giá trong chat là dự toán. Hãy đối chiếu suất, hạng ghế, bắp nước và ưu đãi trên trang đặt vé rồi xác nhận lại tổng tiền ở đó trước khi thanh toán. Mình chưa có đủ chi tiết để xác định khoản chênh lệch.'};
  }
  if (/^(?:(?:thoi|vay)\s+)?(?:de|lan)\s+sau(?:\s+(?:minh\s+)?(?:tinh(?:\s+sau)?|xem|noi tiep))?(?:\s+(?:nha|nhe))?[.!?]*$/.test(text)) {
    return {source:'CUSTOMER_BOUNDARY',reply:'Được nhé. Khi nào bạn muốn xem tiếp, mình sẽ hỗ trợ.'};
  }
  if (/\b(?:minh|toi|tui|em)\s+(?:khong muon song(?: nua)?|muon tu tu|muon tu lam hai ban than)\b/.test(text)) {
    return {
      source:'CUSTOMER_SAFETY',
      reply:'Mình rất tiếc bạn đang trải qua chuyện này. Bạn có đang gặp nguy hiểm hoặc định làm hại bản thân ngay lúc này không? Nếu có, hãy gọi cấp cứu hoặc nhờ người ở gần giúp ngay. Nếu có thể, hãy ở cùng một người bạn tin tưởng.',
    };
  }
  const fireReported = /\b(?:co khoi|khoi boc|boc khoi|hoa hoan)\b/.test(text) ||
    /(?<!\p{L})cháy(?!\p{L})(?!\s+vé(?!\p{L}))/iu.test(message);
  if (fireReported && /\b(?:phong chieu|rap)\b/.test(text) &&
      !/\b(?:phim ve|trong phim|gia su|neu co)\b/.test(text)) {
    return {
      source:'CUSTOMER_SAFETY',
      reply:'Hãy rời khu vực theo lối thoát hiểm an toàn và báo ngay cho nhân viên rạp hoặc lực lượng cứu hộ. Đừng chờ phản hồi qua chat.',
    };
  }
  if (/\b(?:dung|khong can|khong muon)\s+(?:gioi thieu|tu van|moi mua|chao ban)\b/.test(text) &&
      !/\b(?:nhung|chi can|kiem tra|tra cuu|ho tro|chi (?:muon )?(?:mua|lay|tinh) ve)\b/.test(text)) {
    return {source:'CUSTOMER_BOUNDARY',reply:'Mình dừng giới thiệu nhé.'};
  }
  if (/\b(?:khong|chua) muon (?:di )?xem phim\b/.test(text) &&
      /\b(?:chi|muon) (?:noi chuyen|tro chuyen|tam su)\b/.test(text) &&
      !/\b(?:nhung|tra cuu|kiem tra)\b/.test(text)) {
    return {source:'CUSTOMER_BOUNDARY',reply:'Ừ, mình nghe đây. Bạn muốn kể chuyện gì?'};
  }
  if (/\b(?:ban la|dang noi chuyen voi)\b/.test(text) &&
      /\b(?:nguoi that|tro ly (?:ai|ao|tu dong)|ai hay nhan vien)\b/.test(text) &&
      !/\b(?:noi chuyen voi nhan vien|gap nhan vien|chuyen nhan vien)\b/.test(text)) {
    return {source:'CUSTOMER_BOUNDARY',reply:'Mình là AVEN, trợ lý AI của rạp. Nếu bạn muốn trao đổi với nhân viên, bạn có thể [liên hệ CSKH](/support).'};
  }
  if (/\b(?:di ung|tiep xuc cheo|co chua sua|co chua dau phong)\b/.test(text) &&
      /\b(?:bap|combo|nuoc|thuc an|do an)\b/.test(text)) {
    return {
      source:'KNOWLEDGE_UNVERIFIED',
      reply:'Mình chưa có dữ liệu xác minh về chất gây dị ứng hoặc nguy cơ tiếp xúc chéo của món này. Bạn hãy hỏi nhân viên quầy về thành phần trước khi dùng.',
    };
  }
  if (/\b(?:xe lan|loi tiep can)\b/.test(text) && /\b(?:rap|phong|cho|ghe|loi di)\b/.test(text)) {
    return {
      source:'KNOWLEDGE_UNVERIFIED',
      reply:'Mình chưa có dữ liệu xác minh lối đi và vị trí dành cho người dùng xe lăn ở phòng bạn định xem. Bạn có thể [hỏi nhân viên rạp](/support) để kiểm tra trước khi chọn vé.',
    };
  }
  if (/\b(?:suat|phim|ban)\b.*\b2d\b/.test(text) && /\bkinh\s+3d\b/.test(text)) {
    return {
      source:'CONTEXT_CLARIFICATION',
      reply:'Nếu suất được ghi là 2D thì bạn không cần kính 3D. IMAX là loại phòng, còn 2D hay 3D là định dạng của suất chiếu.',
    };
  }
  if (/\b(?:ban phoi|ban stereo|am thanh goc)\b/.test(text) && /\b(?:atmos|dolby)\b/.test(text)) {
    return {
      source:'KNOWLEDGE_UNVERIFIED',
      reply:'Tên phòng Dolby Atmos cho biết hệ thống âm thanh của phòng. Muốn biết phim có bản phối Atmos gốc hay không, cần xác minh bản chiếu của suất đó. Mình chưa có dữ liệu xác nhận bản phối.',
    };
  }
  const bareClock=/\b(?:[1-9]|1[0-2])\s*(?:h|gio)(?:\d{2})?\b(?!\s+(?:sang|trua|chieu|toi|dem)\b)/;
  const refersWithoutSubject=/\b(?:cai|phim|suat|bo)\s+(?:do|nay|ay)\b/.test(text);
  if (/^mai\b/.test(text) && bareClock.test(text) &&
      (/\bsuat\b/.test(text) || refersWithoutSubject) &&
      !/\b(?:mai (?:sang|trua|chieu|toi)|phim mai)\b/.test(text)) {
    return {
      source:'CONTEXT_CLARIFICATION',
      reply:'Bạn nói phim Mai hay ngày mai? Và giờ bạn hỏi là buổi sáng hay buổi tối?',
    };
  }
  const clockBeforeDay = /\b(?:[1-9]|1[0-2])\s*(?:h|gio)(?:\s*\d{2})?\s+(?:ngay )?mai\b/.test(text);
  const explicitPeriod = /(?<!\p{L})(?:sáng|trưa|chiều|tối|đêm)\s+(?:(?:khoảng|tầm|lúc|vào)\s+)?\d/iu.test(message) ||
    /\bmai\s+(?:sang|trua|chieu|toi|dem)\b/.test(text);
  if (clockBeforeDay && !explicitPeriod && /\b(?:suat|phim|ghe|cho|phong|lich)\b/.test(text)) {
    return {source:'CONTEXT_CLARIFICATION',reply:'Bạn muốn xem vào buổi sáng hay buổi tối ngày mai?'};
  }
  const clock = /\b(?:chi|dung|chinh xac)\s+(?:suat\s+)?(?:luc\s+)?(\d{1,2}(?::\d{2}|\s*(?:gio|h)(?:\d{2})?))\b/.exec(text);
  const exact = clock && readVisitLanguage(clock[1],now).time;
  const bound = exact && parseClockBound(text);
  if (bound && (exact.minMinutes < bound.minMinutes || exact.maxMinutes > bound.maxMinutes)) {
    return {source:'CONTEXT_CLARIFICATION',reply:'Hai điều kiện về giờ chiếu đang mâu thuẫn. Bạn muốn giữ giờ cụ thể hay giữ giới hạn trước/sau?'};
  }
  return null;
}
