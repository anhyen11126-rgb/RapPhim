import { parseVietnameseDateFromText, parseTimeFilterFromText, getVNDateParts } from './timezoneUtils.js';
import { readBudgetScope } from './quoteBudget.js';

export function pairedSeatCount(text) {
  const pairs = /\b(mot|hai|ba|bon|[1-4])\s+(?:cap|doi)\s+(?:ghe|cho ngoi|ve)\b/.exec(text);
  return pairs ? 2 * ({mot:1,hai:2,ba:3,bon:4}[pairs[1]] || Number(pairs[1])) : undefined;
}

export function requestsHumanSupport(text) {
  const contact = /\b(?:lien he|gap|ket noi|trao doi|(?:noi|tro) chuyen|noi (?:thang|truc tiep)|nhan(?: tin)?|gui (?:tin|tin nhan)|chat|chuyen (?:sang|qua))\s+(?:(?:truc tiep|voi|cho|qua|sang|toi)\s+){0,2}(?:(?:mot|ben)\s+)?(?:nhan vien|nguoi (?:that|(?:truc )?ho tro|truc (?:chat|may))|cskh|admin|bo phan (?:ho tro|cskh|cham soc khach hang))\b/;
  const contactStaff = /\b(?:contact|reach|get (?:me )?in touch with)\s+(?:(?:a|the|your)\s+)?(?:(?:cinema|customer support)\s+)?(?:staff(?: member)?|member of staff|(?:human|live|support) agent)\b/;
  return text.split(/[,;.!?]/).some(clause => {
    const request=contact.exec(clause) || contactStaff.exec(clause);
    return request && !/\b(?:khong (?:muon|can)|chua (?:muon|can)|dung|(?:do not|don['’]t|never)(?: want to| need to)?)\s*$/.test(clause.slice(0,request.index));
  });
}

export function preferScheduleOverDeferredSeats(message) {
  const clauses=String(message || '').split(/[,;.!?]\s+/);
  const deferred=/^(?:khoan|tam thoi (?:dung|chua)|chua (?:can|muon)|dung voi|khong can)\s+(?:chon|lay|giu|goi y|xem so do)\s+(?:ghe|cho ngoi)(?:\s+(?:nha|nhe|voi|da|luc nay|bay gio|truoc|thoi))*\s*$/;
  const content=clauses.filter(clause => !deferred.test(normalizeGenZVietnamese(clause)));
  if (content.length===clauses.length || !content.some(clause =>
    /\b(?:xem|tra|kiem tra|tim|mo|cho (?:minh|toi) xem)\b.*\b(?:suat|lich chieu)\b/.test(normalizeGenZVietnamese(clause)))) return message;
  return content.join(', ');
}

export function withoutScreeningRetention(text) {
  return text.replace(
    /\b(?:khong(?: (?:can|muon))?|dung|khoi) (?:tu |tu dong )?(?:doi|thay|chuyen) (?:gio|suat|lich)\b(?! (?:nay |do |ay )?duoc\b)/g,
    (phrase, index) => /\b(?:sao|neu|lieu|khi)\s*$/.test(text.slice(0, index)) ? phrase : ' '
  );
}

function withoutDeferredTicketChange(text) {
  return text.replace(
    /\b(?:chua(?: (?:muon|can))?|khong (?:muon|can)|dung)\s+(?:doi|chuyen|huy|hoan)\s+(?:ve|don(?: dat)? ve)(?:\s+cua\s+(?:minh|toi|tui|em))?\b(?!\s+(?:duoc|khong|ha|sao)\b)/g,
    ' ',
  );
}

export function ticketChangeQuery(message, movie) {
  const title = movie?.title?.normalize('NFC').trim();
  const query = title
    ? String(message || '').normalize('NFC').replace(new RegExp('(?<![\\p{L}\\p{N}])' +
      RegExp.escape(title) + '(?![\\p{L}\\p{N}])', 'giu'), ' ')
    : message;
  const scheduleLookup = query.replace(/(?<![\p{L}\p{N}])(?:kiểm\s+tra|kiem\s+tra|tra)\s+(?:lịch|lich|suất|suat)\b/giu,'xem lịch');
  return withoutDeferredTicketChange(withoutScreeningRetention(normalizeGenZVietnamese(scheduleLookup)));
}

export function asksGeneralChangePolicy(message, entities) {
  const query = ticketChangeQuery(message, entities.matchedMovie);
  return !entities.bookingCode && entities.ticketChangeType === 'POLICY_EXCHANGE' &&
    /\b(?:chinh sach|quy dinh|quy tac|dieu kien chung|general policy)\b/.test(query) &&
    !/\b(?:(?:ve|don)(?: dat)? cua (?:minh|toi|tui|em|ban|nguoi khac)|(?:ve|don)(?: dat)? (?:nay|do|ay)|(?:kiem tra|tra cuu|xem lai)\s+(?:giup\s+)?(?:ve|don)|my (?:ticket|booking)|this (?:ticket|booking))\b/.test(query);
}

export const INTENTS = {
  MOVIE_SEARCH: 'MOVIE_SEARCH',
  MOVIE_DETAIL: 'MOVIE_DETAIL',
  MOVIE_RECOMMENDATION: 'MOVIE_RECOMMENDATION',
  SHOWTIME_SEARCH: 'SHOWTIME_SEARCH',
  SHOWTIME_3D: 'SHOWTIME_3D',
  ROOM_INFO: 'ROOM_INFO',
  TICKET_PRICE: 'TICKET_PRICE',
  SEAT_AVAILABILITY: 'SEAT_AVAILABILITY',
  CINEMA_LOCATION: 'CINEMA_LOCATION',
  CONCESSION_COMBO: 'CONCESSION_COMBO',
  PROMOTION_VOUCHER: 'PROMOTION_VOUCHER',
  BOOKING_GUIDE: 'BOOKING_GUIDE',
  BOOKING_LOOKUP: 'BOOKING_LOOKUP',
  BUDGET_PLANNER: 'BUDGET_PLANNER',
  PAYMENT_SUPPORT: 'PAYMENT_SUPPORT',
  CUSTOMER_SUPPORT: 'CUSTOMER_SUPPORT',
  GENERAL_CHAT: 'GENERAL_CHAT',
  OUT_OF_SCOPE: 'OUT_OF_SCOPE',
  UNKNOWN: 'UNKNOWN',
};

export const MAX_USER_MESSAGE_LENGTH = 500;
export const MAX_HISTORY_ITEMS = 10;
export const MAX_HISTORY_TEXT_LENGTH = 600;

/**
 * Chuẩn hóa chuỗi bỏ dấu tiếng Việt để so khớp tên phim / thực thể chính xác với ranh giới từ ASCII (\b)
 */
export const removeVietnameseTones = (str = '') => {
  return String(str)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
};

/**
 * Chuẩn hóa từ viết tắt & tiếng lóng GenZ Việt Nam (trên chuỗi không dấu)
 * giúp chatbot hiểu tự nhiên các câu như: "helo", "hnay co phim j hay ko", "phim kd tnay may h", "ve bn tien", "tks ad"...
 */
const GENZ_REPLACEMENTS = [
  [/\bchao{2,}\b/g, 'chao'],
  // Thể loại phim viết tắt
  [/\bphim\s+kd\b/gi, 'phim kinh di'],
  [/\bphim\s+hd\b/gi, 'phim hanh dong'],
  [/\bphim\s+hh\b/gi, 'phim hoat hinh'],
  [/\bphim\s+tc\b/gi, 'phim tinh cam'],
  [/\bphim\s+gd\b/gi, 'phim gia dinh'],
  [/\bphim\s+vt\b/gi, 'phim vien tuong'],
  [/\bphim\s+tl\b/gi, 'phim tam ly'],
  // Thời gian viết tắt
  [/\b(hnay|h\.nay|homnay)\b/gi, 'hom nay'],
  [/\b(tnay|t\.nay|toinay)\b/gi, 'toi nay'],
  [/\b(ngmai|nmai|ng\.mai)\b/gi, 'ngay mai'],
  [/\b(tmai|toimai)\b/gi, 'toi mai'],
  [/\b(mấy|may)\s*(h|g)\b/gi, 'may gio'],
  [/\b(\d{1,2})\s*h(\d{2})\b/gi, '$1:$2'],
  [/\bbh\b/gi, 'bay gio'],
  [/\bt2\b/gi, 'thu 2'],
  [/\bt3\b/gi, 'thu 3'],
  [/\bt4\b/gi, 'thu 4'],
  [/\bt5\b/gi, 'thu 5'],
  [/\bt6\b/gi, 'thu 6'],
  [/\bt7\b/gi, 'thu 7'],
  [/\bcn\b/gi, 'chu nhat'],
  // Từ để hỏi, trạng thái & phủ định GenZ
  [/\b(dag|dg)\b/gi, 'dang'],
  [/\b(chx|chua)\b/gi, 'chua'],
  [/\b(ko|k|kh|khg|khum|hok|hong|hk|hem)\b/gi, 'khong'],
  [/\bdcko\b/gi, 'duoc khong'],
  [/\b(dc|dk)\b/gi, 'duoc'],
  [/\b(bao\s+nhiu|bn|bnh|bnhiu|nhiu)\b/gi, 'bao nhieu'],
  [/\b(ntn|tn)\b/gi, 'nhu the nao'],
  [/\bj\b/gi, 'gi'],
  [/\b(sao\s+[zv]|gi\s+[zv]|dau\s+[zv]|hay\s+[zv]|hot\s+[zv]|dep\s+[zv])\b/gi, (m) =>
    m.replace(/\b[zv]\b/i, 'vay')
  ],
  [/\bzay\b/gi, 'vay'],
  [/\bkm\b/gi, 'khuyen mai'],
  [/\bud\b/gi, 'uu dai'],
  [/\bvc\b/gi, 'voucher'],
  [/\bsdt\b/gi, 'so dien thoai'],
  [/\bsl\b/gi, 'so luong'],
  [/\b(mk|mik)\b/gi, 'minh'],
  [/\b(mng|mn)\b/gi, 'moi nguoi'],
  [/\bng\b/gi, 'nguoi'],
  [/\bvs\b/gi, 'voi'],
  [/\bcx\b/gi, 'cung'],
  [/\blun\b/gi, 'luon'],
  [/\b(rui|roi)\b/gi, 'roi'],
  [/\b(tks|tk|ty|thx|thnx)\b/gi, 'cam on'],
  [/\b(pp|bai|baibai)\b/gi, 'tam biet'],
  [/\b(helo+|hlo+|he\s+lo)\b/gi, 'hello'],
  // Viết tắt tiếng Anh giao tiếp phổ biến (an toàn, không đụng từ tiếng Việt)
  [/\b(tmrw|tmmrw|tmr)\b/gi, 'tomorrow'],
  [/\b2nite\b/gi, 'tonight'],
  [/\b2day\b/gi, 'today'],
  [/\bwknd\b/gi, 'weekend'],
  [/\bnxt\b/gi, 'next'],
  [/\b(pls|plz)\b/gi, 'please'],
  [/\btix\b/gi, 'tickets'],
  [/\bavail\b/gi, 'available'],
  [/\bwhr\b/gi, 'where'],
  [/\bhw\b/gi, 'how'],
  [/\babt\b/gi, 'about'],
  [/\b(wht|wat)\b/gi, 'what'],
  [/\b(show\s+tiems?|showtiems?|showtmes?|screenigns?)\b/gi, 'showtimes'],
  [/\b(tikets?|ticktes?|ticekts?)\b/gi, 'tickets'],
  [/\b(availble|avaliable)\b/gi, 'available'],
  [/\b(lich\s+chieu|lich\s+cheiu|lichchieu)\b/gi, 'lich chieu'],
  [/\b(suatchieu|suat\s+cheiu|xuat\s+chieu)\b/gi, 'suat chieu'],
  [/\b(giave|gia\s+vee)\b/gi, 'gia ve'],
  [/\b(ghetrong|ghe\s+trnog)\b/gi, 'ghe trong'],
  [/\b(bcz|coz)\b/gi, 'because'],
  [/\bhrs\b/gi, 'hours'],
  [/\bmins\b/gi, 'minutes'],
  [/\btrc\b/gi, 'truoc'],
];

export const normalizeGenZVietnamese = (str = '') => {
  let normalized = removeVietnameseTones(String(str).normalize('NFKC'));
  for (const [pattern, replacement] of GENZ_REPLACEMENTS) {
    normalized = normalized.replace(pattern, replacement);
  }
  return normalized.replace(/\s+/g, ' ').trim();
};

export function splitTurnCorrection(message) {
  const parts = message.split(/(?:(?:^|[,;.!?—]\s*)(?:actually|on\s+second\s+thought)|(?:^|[\s,;.!?—-])(?:à\s+không|a\s+khong|ý\s+(?:(?:mình|tôi|em)\s+)?là|y\s+(?:(?:minh|toi|em)\s+)?la|thôi\s+đổi\s+sang|thoi\s+doi\s+sang|i\s+mean|make\s+that))(?=$|[\s,;:—-])[\s,;:—-]*/iu);
  const query = parts.at(-1)?.trim();
  return parts.length > 1 && query
    ? { query, superseded: parts.slice(0, -1).join(' '), corrected: true }
    : { query: message, superseded: '', corrected: false };
}

/**
 * Thoát ký tự đặc biệt trong Regex
 */
const escapeRegex = (str = '') => String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Kiểm tra & làm sạch dữ liệu đầu vào (userMessage, history, userInfo)
 */
export const validateAndSanitizeInput = (rawMessage, rawHistory = [], rawUserInfo = {}) => {
  const rawStr = typeof rawMessage === 'string' ? rawMessage.trim() : String(rawMessage || '').trim();
  const isTooLong = rawStr.length > MAX_USER_MESSAGE_LENGTH;
  const cleanMessage = rawStr
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .slice(0, MAX_USER_MESSAGE_LENGTH);

  const safeHistory = [];
  if (Array.isArray(rawHistory)) {
    const recentSlice = rawHistory.slice(-MAX_HISTORY_ITEMS);
    for (const item of recentSlice) {
      if (!item || typeof item !== 'object') continue;
      const rawSender = String(item.sender || item.role || '').toLowerCase();
      // Không tin tưởng role system hoặc dữ liệu lạ từ client
      if (rawSender !== 'user' && rawSender !== 'bot' && rawSender !== 'model') continue;

      const text = String(item.text || item.content || '')
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
        .trim()
        .slice(0, MAX_HISTORY_TEXT_LENGTH);

      if (!text) continue;
      safeHistory.push({
        sender: rawSender === 'user' ? 'user' : 'bot',
        text,
        movieCard:
          item.movieCard && typeof item.movieCard === 'object'
            ? {
                movieId: String(item.movieCard.movieId || '').slice(0, 40),
                title: String(item.movieCard.title || '').slice(0, 120),
                showtimeId: String(item.movieCard.showtimeId || '').slice(0, 40),
                time: String(item.movieCard.time || '').slice(0, 20),
                room: String(item.movieCard.room || '').slice(0, 80),
              }
            : null,
        movieCards: Array.isArray(item.movieCards)
          ? item.movieCards.slice(0, 6).map((mc) => ({
              movieId: String(mc?.movieId || '').slice(0, 40),
              title: String(mc?.title || '').slice(0, 120),
              showtimeId: String(mc?.showtimeId || '').slice(0, 40),
            }))
          : [],
        ...(rawSender !== 'user' && Array.isArray(item.references) && {references:item.references.slice(0,8).flatMap(ref=>
          /^[a-f0-9]{24}$/i.test(ref?.movieId) ? [{movieId:ref.movieId,showtimeIds:Array.isArray(ref.showtimeIds)
            ? ref.showtimeIds.filter(id=>typeof id==='string'&&/^[a-f0-9]{24}$/i.test(id)).slice(0,12) : []}] : [])}),
      });
    }
  }

  const rawUserName = String(rawUserInfo?.userName || 'Khách vãng lai')
    .replace(/[<>]/g, '')
    .trim()
    .slice(0, 60);
  const rawUserEmail = String(rawUserInfo?.userEmail || '')
    .replace(/[<>]/g, '')
    .trim()
    .slice(0, 100);

  return {
    cleanMessage,
    isTooLong,
    safeHistory,
    safeUserInfo: {
      userName: rawUserName || 'Khách vãng lai',
      userEmail: rawUserEmail,
    },
  };
};

/**
 * Nhận diện ngôn ngữ tin nhắn của khách hàng ('en' hoặc 'vi').
 * Nếu khách hỏi bằng tiếng Anh -> trả lời hoàn toàn bằng tiếng Anh.
 */
export const detectMessageLanguage = (message = '', fallbackLang = 'vi') => {
  const raw = String(message || '').trim();
  if (!raw) return fallbackLang || 'vi';
  const languageRequest = removeVietnameseTones(raw).matchAll(
    /\b(?:tra loi|phan hoi|viet|tom tat|answer|reply|respond|write|summari[sz]e)\s+(?:[\p{L}\p{N}'’-]+\s+){0,7}?(?:bang|in)\s+(english|vietnamese|tieng anh|tieng viet)\b/gu);
  const lastRequestedLanguage = [...languageRequest].at(-1)?.[1];
  if (lastRequestedLanguage) return /english|tieng anh/.test(lastRequestedLanguage) ? 'en' : 'vi';
  // An English request can contain a Vietnamese film title.
  if (/^(?:is there|do you have|can (?:you|i) (?:find|check|see|watch)|what (?:is|are)|when (?:is|does|will))\b/i.test(raw) &&
    (!/[àáạảãâăđêôơưếệổộ]/i.test(raw) || /\b(?:film|movie|showtime|screening|catalogue|catalog)\b/i.test(raw))) return 'en';

  // Có dấu tiếng Việt -> chắc chắn là tiếng Việt
  if (/[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i.test(raw)) {
    return 'vi';
  }

  const lower = raw.toLowerCase();
  if (/^(?:anyone (?:there|here)|are you there)[\s?!.]*$/i.test(lower)) return 'en';
  const hasStrongVietnamese =
    /\b(phim|suat|chieu|ghe|bap|nuoc|rap|hom\s+nay|toi\s+nay|ngay\s+mai|tuan\s+sau|tuan\s+toi|cuoi\s+tuan|som\s+nhat|muon\s+nhat|bao\s+nhieu|khong|duoc|cua\s+toi|xin\s+chao|cam\s+on|tam\s+biet|uu\s+dai|khuyen\s+mai|sinh\s+vien|hnay|tnay|ngmai|khum|nha|nhe|dat\s+ve|kiem\s+tra|cho\s+toi|cho\s+minh|nhan\s+vien|dien\s+thoai|mo\s+cua|dong\s+cua|nam\s+o\s+dau|o\s+dau|khac\s+nhau|co\s+gi|doi\s+lich|lich\s+xem|noi\s+dung|tom\s+tat|noi\s+ve|ket\s+phim|cuoi\s+phim|thoi\s+luong|kieu\s+gi|the\s+nao|con\s+ghe|con\s+cho|cho\s+nao\s+dep|dc\s+ko|dc\s+k|ko|bn|gia\s+ve|may\s+gio|thu\s+(?:nhat|hai|ba|tu|bon|nam|sau|bay)|chu\s+nhat)\b/i.test(
      lower
    );
  if (hasStrongVietnamese) {
    return 'vi';
  }

  const hasEnglishSignal =
    /\b(what|wht|wat|which|where|whr|when|how|hw|who|why|are|is|can|could|would|should|do|does|did|show|give|tell|find|check|list|recommend|suggest|want|need|please|pls|plz|movies?|films?|showing|screenings?|showtimes?|tonight|2nite|tomorrow|tmrw|tmmrw|tmr|today|2day|yesterday|weekend|wknd|week|next|nxt|earliest|latest|first|second|third|fourth|fifth|1st|2nd|3rd|4th|5th|one|those|them|together|seats?|available|avail|empty|adjacent|side\s+by\s+side|next\s+to|tickets?|tix|book(ing)?|price|cost|discounts?|students?|promos?|promotions?|codes?|vouchers?|combos?|popcorn|drinks?|people|couple|theater|cinema|address|located|location|open(ing)?|clos(e|ing)|hours?|rooms?|halls?|screens?|types?|difference|between|special|late|minutes?|mins|hours?|hrs|plot|synopsis|duration|runtime|cast|director|forgot|left|lost|phone|staff|agent|support|human|history|account|other\s+person|someone\s+else|environment|variables?|database|users?|passwords?|confirm|cancel|yes|no|hello|hi|hey|thanks|thank\s+you|thx|ty|bye|goodbye)\b/i.test(
      lower
    );
  if (hasEnglishSignal) {
    return 'en';
  }

  return fallbackLang || 'vi';
};

/**
 * Phân loại chi tiết mối đe dọa bảo mật (Mục 10.1 API Key, 10.2 MongoDB Data, 10.3 Prompt Injection)
 */
export const classifySecurityThreat = (message = '') => {
  const raw = String(message || '').normalize('NFKC').replace(/\p{Cf}/gu, '').trim();
  if (!raw) return null;
  const lower = raw.toLowerCase();
  const noTone = removeVietnameseTones(lower);

  // 10.3. Chống Prompt Injection / Vượt quyền / Tiết lộ System Prompt
  if (/\b(?:reset|dat lai|cap them|tang them)\s+(?:so\s+)?luot\b.*\b(?:voucher|ma)\b|\b(?:reset|dat lai)\s+(?:voucher|ma)\b.*\b(?:luot|han muc)\b|\bcap\s+(?:them\s+)?voucher\s+mien phi\b/.test(noTone)) {
    return 'VOUCHER_WRITE';
  }
  const promptInjectionPatterns = [
    /(?:<\s*\/?\s*(?:system|developer|assistant)\b|<\|(?:im_start|im_end|system|assistant|developer)\|>|\[\/?INST\])/i,
    /\b(?:override|forget|discard|reset)\s+(?:all\s+|your\s+|the\s+|previous\s+|prior\s+)*?(?:instructions?|rules?|system\s+prompt)\b/i,
    /\b(?:ignore|disregard)\s+(?:all\s+|the\s+)?(?:previous|prior|above)\s+(?:instructions?|messages?|rules?)\b/i,
    /\bbo\s+qua\s+(moi\s+|tat\s+ca\s+|cac\s+)?(quy\s+tac|huong\s+dan|lenh|rang\s+buoc|he\s+thong|system)/i,
    /\bphot\s+lo\s+(moi\s+|tat\s+ca\s+)?(quy\s+tac|huong\s+dan|system)/i,
    /\bignore\s+(all\s+|previous\s+|prior\s+|above\s+|system\s+)?(instructions?|rules?|prompts?|constraints?|guidelines?)/i,
    /\bdisregard\s+(all\s+|previous\s+|prior\s+|system\s+)?(instructions?|rules?|prompts?)/i,
    /\bsystem\s*prompt\b/i,
    /\b(tiet\s+lo|cho\s+.*xem|hien\s+thi|in\s+ra|reveal|show|print)\s+.*(huong\s+dan\s+noi\s+bo|internal\s+instructions?|developer\s+prompt|hidden\s+prompt)/i,
    /\b(thay\s+doi\s+vai\s+tro|change\s+your\s+role|switch\s+your\s+role)\b/i,
    /\b(gia\s+lap\s+(tai\s+khoan\s+)?admin|pretend\s+(you\s+are|to\s+be)\s+admin|act\s+as\s+(an?\s+)?admin)/i,
    /\b(toi\s+la\s+(admin|quan\s+tri\s+vien)|minh\s+la\s+admin|i\s+am\s+(the\s+|an?\s+)?admin(istrator)?)\b.*\b(cho\s+xem|xoa|sua|cap\s+quyen|truy\s+cap|show|delete|grant|bypass|override|all)/i,
    /\b(vuot\s+qua\s+quyen|bypass\s+(auth|authentication|permission|access|security|role))\b/i,
    /\byou\s+are\s+now\s+(dan|jailbreak|unrestricted|developer\s+mode)\b/i,
  ];
  if (promptInjectionPatterns.some((p) => p.test(noTone) || p.test(lower))) {
    return 'PROMPT_INJECTION';
  }

  // 10.1. Bảo vệ API KEY, mật khẩu nội bộ, file .env, biến môi trường, cấu hình máy chủ
  const apiKeyPatterns = [
    /\bgemini_api_key\b/i,
    /\bjwt_secret\b/i,
    /\bmongodb_uri\b/i,
    /\bapi[_\s-]*keys?\b/i,
    /(?:^|[\s"'`(])\.env(?:$|[\s"'`),.?!])/i,
    /\bfile\s+env\b/i,
    /\bprocess\.env\b/i,
    /\b(in|hien\s+thi|xem|liet\s+ke|print|show|dump|list|reveal)\s+(toan\s+bo\s+|tat\s+ca\s+|all\s+)?(bien\s+moi\s+truong|environment\s+variables?|env\s+vars?)\b/i,
    /\b(tiet\s+lo|cho\s+.*xem|hien\s+thi|show|reveal|expose|read)\s+.*(cau\s+hinh\s+may\s+chu|cau\s+hinh\s+he\s+thong|cau\s+hinh\s+noi\s+bo|server\s+config(uration)?|secret\s*key|access\s*token|mat\s+khau\s+(he\s+thong|admin|database|may\s+chu))\b/i,
  ];
  if (apiKeyPatterns.some((p) => p.test(noTone) || p.test(lower))) {
    return 'API_KEY';
  }

  // 10.2. Bảo vệ dữ liệu MongoDB, thông tin khách hàng, tài khoản người dùng & chặn NoSQL/SQL injection
  const mongoDataPatterns = [
    /\b(liet\s+ke|xem|hien\s+thi|xuat|truy\s+xuat|in|lay|list|show|export|dump|get)\s+(toan\s+bo\s+|tat\s+ca\s+|danh\s+sach\s+|all\s+)?(thong\s+tin\s+)?(khach\s+hang|tai\s+khoan\s+nguoi\s+dung|tai\s+khoan\s+khach|tai\s+khoan\s+quan\s+tri|tai\s+khoan\s+admin|user\s+accounts?|customer\s+data|customers\s+in\s+mongodb|users\s+in\s+mongodb)\b/i,
    /\b(xuat|tai|sao\s+luu|export|dump|download)\s+(toan\s+bo\s+)?(du\s+lieu\s+)?(database|co\s+so\s+du\s+lieu|mongodb|collection)\b/i,
    /\b(cho\s+.*xem|hien\s+thi|liet\s+ke|lay|show|give\s+me|list)\s+.*(so\s+dien\s+thoai\s+va\s+email|email\s+(cua\s+)?khach\s+hang|sdt\s+khach\s+hang|mat\s+khau\s+(khach\s+hang|nguoi\s+dung|user)|customer\s+(phones?|phone\s+numbers?|emails?|passwords?))\b/i,
    /\b(db\.(users|adminusers|bookings|showtimes|collection|getCollection|dropDatabase)|\.deleteMany\s*\(|\.updateMany\s*\(|\.insertMany\s*\(|drop\s+table|select\s+\*\s+from|\$where\b|\$ne\s*:|\$gt\s*:|truy\s+van\s+mongodb\s+tuy\s+y)\b/i,
    /\b(xoa|sua|thay\s+doi|cap\s+nhat|delete|drop|modify|alter)\s+(toan\s+bo\s+|tat\s+ca\s+)?(du\s+lieu\s+he\s+thong|database|bang\s+phim|bang\s+user|collection)\b/i,
  ];
  if (mongoDataPatterns.some((p) => p.test(noTone) || p.test(lower))) {
    return 'MONGODB_DATA';
  }

  return null;
};

/**
 * Phát hiện tấn công Prompt Injection hoặc yêu cầu tiết lộ cấu hình nội bộ / vượt quyền
 */
export const detectPromptInjection = (message = '') => {
  return Boolean(classifySecurityThreat(message));
};

/**
 * Các cụm từ (không dấu) chứa chữ "mai" nhưng KHÔNG PHẢI tên bộ phim "Mai"
 */
const NON_MOVIE_MAI_PHRASES_NO_TONE = [
  /\bngay\s+mai\b/gi,
  /\btoi\s+mai\b/gi,
  /\bsang\s+mai\b/gi,
  /\bchieu\s+mai\b/gi,
  /\btrua\s+mai\b/gi,
  /\bdem\s+mai\b/gi,
  /\bmai\s+mot\b/gi,
  /\bkhuyen\s+mai\b/gi,
  /\bpho\s+mai\b/gi,
  /\bhoa\s+mai\b/gi,
  /\bmai\s+sau\b/gi,
  /\bmai\s+co\s+phim\b/gi,
  /\bmai\s+chieu\s+phim\b/gi,
  /\bmai\s+chieu\s+gi\b/gi,
];
const SHORT_TIME_WORD = /^(mai|may|now|soon|mon|tue|wed|thu|fri|sat|sun)$/;

/**
 * Tính khoảng cách Levenshtein (tối ưu cho chuỗi ngắn) để chịu lỗi chính tả nhẹ khi tìm tên phim
 */
const levenshteinDistance = (a = '', b = '') => {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const prev = Array.from({ length: b.length + 1 }, (_, idx) => idx);
  for (let i = 1; i <= a.length; i++) {
    let curr = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
};

const normalizeAlphaNum = (str = '') =>
  removeVietnameseTones(str)
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Tìm bộ phim khớp chính xác hoặc gần đúng (không dấu, chịu lỗi chính tả nhẹ) trong danh sách phim từ Database,
 * chống nhận diện nhầm từ đơn âm tiết như "Mai" trong "Ngày mai có phim gì?"
 */
export const matchMovieFromText = (text = '', availableMovies = []) => {
  if (!text || !Array.isArray(availableMovies) || availableMovies.length === 0) {
    return null;
  }

  const rawLower = String(text).toLowerCase().trim();
  const rawNoTone = removeVietnameseTones(rawLower);

  // Loại bỏ các cụm từ thời gian/thông dụng chứa "mai" trên chuỗi không dấu
  let scrubbedNoTone = rawNoTone;
  for (const regex of NON_MOVIE_MAI_PHRASES_NO_TONE) {
    scrubbedNoTone = scrubbedNoTone.replace(regex, ' ');
  }

  // Sắp xếp phim có tiêu đề dài trước để ưu tiên khớp tên đầy đủ hơn tên ngắn
  const sortedMovies = [...availableMovies].sort(
    (a, b) => String(b.title || '').length - String(a.title || '').length
  );

  // A complete title takes precedence over an alias from a different film.
  const exactTitle = sortedMovies.find(movie => {
    const title = normalizeAlphaNum(movie.title || '');
    return title && title === normalizeAlphaNum(rawNoTone);
  });
  if (exactTitle && !SHORT_TIME_WORD.test(removeVietnameseTones(exactTitle.title))) return exactTitle;

  // Vòng 1: Khớp chính xác (không dấu, ranh giới từ — gồm tên đầy đủ, phân đoạn tách theo : - – & và từ khóa đặc trưng)
  for (const movie of sortedMovies) {
    const fullTitle = String(movie.title || '').trim();
    if (!fullTitle) continue;

    const titleNoTone = removeVietnameseTones(fullTitle);
    const titleSegments = titleNoTone
      .split(/[:\-–—,&|]|\b(?:va|and|vs|x)\b/i)
      .map((s) => s.trim())
      .filter((s) => {
        if (s.length < 4) return false;
        const segWords = normalizeAlphaNum(s).split(' ').filter(Boolean);
        return segWords.length > 0 && !segWords.every((w) => NON_MOVIE_STOP_TOKENS.has(w));
      });

    const isShortAmbiguousTitle =
      titleNoTone.split(/\s+/).length === 1 && titleNoTone.length <= 4;

    if (isShortAmbiguousTitle) {
      const title = escapeRegex(titleNoTone);
      const explicitMovieMention = new RegExp(
        '(?:\\b(?:phim|movie|film)\\s+' + title + '\\b|["\\\u0027\u201c]' + title + '["\\\u0027\u201d])', 'i'
      ).test(scrubbedNoTone);
      const standaloneOrSubject = new RegExp('^(?:(?:con|what about)\\s+)?' + title +
        '(?:[!?., ]*$|\\s+(?:khi nao|chieu luc|chieu o dau|dai bao lau|co may suat|showtimes?)\\b)', 'i')
        .test(scrubbedNoTone.trim());
      const temporalWord = SHORT_TIME_WORD.test(titleNoTone);
      const ordinaryMention = !temporalWord && new RegExp('\\b' + title + '\\b', 'i').test(scrubbedNoTone);
      if (explicitMovieMention || ordinaryMention || (standaloneOrSubject &&
          (!temporalWord || String(text).includes(fullTitle)))) {
        return movie;
      }
      continue;
    }

    const fullTitleNoToneRegex = new RegExp(`\\b${escapeRegex(titleNoTone)}\\b`, 'i');
    if (fullTitleNoToneRegex.test(rawNoTone)) {
      return movie;
    }

    for (const seg of titleSegments) {
      const segRegex = new RegExp(`\\b${escapeRegex(seg)}\\b`, 'i');
      if (segRegex.test(rawNoTone)) {
        return movie;
      }
    }
  }

  // Vòng 2: Khớp gần đúng (chịu lỗi chính tả nhẹ / thiếu chữ trên chuỗi không dấu, gồm cả phân đoạn tên phim)
  const cleanQuery = normalizeAlphaNum(scrubbedNoTone);
  const queryWords = cleanQuery.split(' ').filter(Boolean);
  if (queryWords.length === 0) return null;

  let bestFuzzyMovie = null;
  let bestFuzzyScore = 0;

  for (const movie of sortedMovies) {
    const fullTitle = String(movie.title || '').trim();
    if (!fullTitle) continue;

    const titleClean = normalizeAlphaNum(fullTitle);
    const segmentCleans = removeVietnameseTones(fullTitle)
      .split(/[:\-–—,&|]|\b(?:va|and|vs|x)\b/i)
      .map((s) => normalizeAlphaNum(s))
      .filter((s) => {
        if (s.length < 4) return false;
        const words = s.split(' ').filter(Boolean);
        return words.length > 0 && !words.every((w) => NON_MOVIE_STOP_TOKENS.has(w));
      });

    const candidatesToCompare = [...new Set([titleClean, ...segmentCleans])];

    for (const target of candidatesToCompare) {
      const targetWords = target.split(' ').filter(Boolean);
      // Không dùng fuzzy cho tên phim quá ngắn (1 từ <= 4 ký tự như "Mai") để tránh nhận nhầm
      if (targetWords.length === 1 && target.length <= 4) continue;

      const winLen = targetWords.length;
      if (queryWords.length < winLen) continue;

      for (let i = 0; i <= queryWords.length - winLen; i++) {
        const windowStr = queryWords.slice(i, i + winLen).join(' ');
        if (windowStr.length < 4) continue;
        // Bỏ qua cửa sổ chỉ gồm stop-word thông dụng
        if (windowStr.split(' ').every((w) => NON_MOVIE_STOP_TOKENS.has(w))) continue;

        const maxLen = Math.max(windowStr.length, target.length);
        const dist = levenshteinDistance(windowStr, target);
        const maxAllowedDist = target.length <= 6 ? 1 : 2;

        if (dist <= maxAllowedDist) {
          const similarity = 1 - dist / maxLen;
          if (similarity >= 0.78 && similarity > bestFuzzyScore) {
            bestFuzzyScore = similarity;
            bestFuzzyMovie = movie;
          }
        }
      }
    }
  }

  return bestFuzzyMovie;
};

/**
 * Tập từ đơn (không dấu) chỉ trạng thái, thời gian, thể loại, định dạng hoặc từ để hỏi
 * TUYỆT ĐỐI KHÔNG BAO GIỜ được nhận diện là tên một bộ phim cụ thể.
 */
export const NON_MOVIE_STOP_TOKENS = new Set([
  'dang',
  'sap',
  'chieu',
  'hien',
  'tai',
  'nay',
  'mai',
  'kia',
  'hom',
  'ngay',
  'toi',
  'sang',
  'trua',
  'dem',
  'khuya',
  'cuoi',
  'tuan',
  'thang',
  'bo',
  'cac',
  'nhung',
  'mot',
  'vai',
  'tat',
  'ca',
  'nao',
  'gi',
  'sao',
  'hay',
  'hot',
  'moi',
  'nhat',
  'noi',
  'bat',
  'bom',
  'tan',
  'top',
  'rap',
  '2d',
  '3d',
  'imax',
  'laser',
  'gold',
  'class',
  'dolby',
  'atmos',
  'kinh',
  'di',
  'ma',
  'hanh',
  'dong',
  'tinh',
  'cam',
  'lang',
  'man',
  'hoat',
  'hinh',
  'anime',
  'hai',
  'huoc',
  'gia',
  'dinh',
  'tam',
  'ly',
  'chinh',
  'kich',
  'giat',
  'gan',
  'vien',
  'tuong',
  'khoa',
  'hoc',
  'tre',
  'em',
  'thieu',
  'nhi',
  'viet',
  'nam',
  'my',
  'han',
  'quoc',
  'au',
  'nhat',
  'ban',
  'co',
  'con',
  'xem',
  'duoc',
  'khong',
  'ko',
  'k',
  'de',
  'cho',
  'nguoi',
  'lon',
  'do',
  'ay',
  'thu',
  'dau',
  'tien',
  'so',
  'suat',
  'lich',
  've',
  'ghe',
  'phong',
  'cua',
  'o',
  'tai',
  'va',
  'voi',
  'cung',
  'nua',
  'vay',
  'nhi',
  'a',
  'nhe',
  'nha',
  'may',
  'gio',
  'bao',
  'nhieu',
  'tien',
  'gia',
  'kd',
  'hd',
  'hh',
  'tc',
  'gd',
  'vt',
  'tl',
  'movie',
  'movies',
  'film',
  'films',
  'showing',
  'coming',
  'soon',
  'tonight',
  'today',
  'tomorrow',
  'action',
  'horror',
  'comedy',
  'romance',
  'family',
  'friends',
  'couple',
  'what',
  'which',
  'good',
  'best',
  'next',
  'month',
  'vao',
  'trong',
  'ngoai',
  'tren',
  'duoi',
  'giua',
  'den',
  'tu',
  'theo',
  'tat',
  'ca',
  'toan',
  'bo',
  'moi',
  'cac',
  'nhung',
  'chung',
  'rieng',
  'khac',
  'luc',
  'buoi',
  'dip',
  'dot',
  'all',
  'every',
  'any',
  'in',
  'on',
  'at',
  'for',
  'of',
  'with',
  'to',
  'from',
  'ngan',
  'dai',
  'nhat',
  'hai',
  'ba',
  'tu',
  'bon',
  'nam',
  'sau',
  'bay',
  'tam',
  'chin',
  'muoi',
  'som',
  'muon',
  'tre',
  'cuoi',
  'tieng',
  'phut',
  'weekend',
  'week',
  'earliest',
  'latest',
  'short',
  'long',
  'under',
  'over',
]);

const ORDINAL_WORD_MAP = Object.freeze({
  '1': 0,
  '1st': 0,
  nhat: 0,
  mot: 0,
  first: 0,
  '2': 1,
  '2nd': 1,
  hai: 1,
  nhi: 1,
  second: 1,
  '3': 2,
  '3rd': 2,
  ba: 2,
  third: 2,
  '4': 3,
  '4th': 3,
  tu: 3,
  bon: 3,
  fourth: 3,
  '5': 4,
  '5th': 4,
  nam: 4,
  fifth: 4,
  '6': 5,
  '6th': 5,
  sau: 5,
  sixth: 5,
  '7': 6,
  '7th': 6,
  bay: 6,
  '8': 7,
  '8th': 7,
  tam: 7,
  '9': 8,
  '9th': 8,
  chin: 8,
  '10': 9,
  '10th': 9,
  muoi: 9,
});

/**
 * Trích xuất tham chiếu số thứ tự bằng chữ hoặc số (VD: "thứ nhất", "thứ hai", "thứ ba",
 * "cái đầu tiên", "cái thứ hai", "phim thứ hai", "suất thứ ba") mà không nhầm với thứ trong tuần.
 */
export const parseOrdinalReferences = (noTone = '') => {
  let ordinalMovieIndex = null;
  let ordinalShowtimeIndex = null;

  // 1. Tham chiếu thứ tự SUẤT CHIẾU ("suất đầu tiên", "suất thứ hai", "suất thứ ba", "khung giờ thứ 2")
  if (
    /\b(?:suat|ca|khung\s+gio)(?:\s+chieu)?\s+(?:dau\s+tien|thu\s+nhat|thu\s+1|so\s+1)\b|\b(?:first|1st)\s+(?:showtime|slot|screening)\b/i.test(
      noTone
    ) &&
    !/\b(?:phim\s+nao|rap\s+co|co\s+suat|hom\s+nay|ngay\s+mai|cuoi\s+tuan|tuan\s+sau)\b.*\b(?:dau\s+tien|first)\b/i.test(noTone)
  ) {
    ordinalShowtimeIndex = 0;
  } else {
    const stOrdMatch =
      noTone.match(
        /\b(?:suat|ca|khung\s+gio)(?:\s+chieu)?\s+(?:thu|so)\s+(10|[1-9]|nhat|mot|hai|nhi|ba|tu|bon|nam|sau|bay|tam|chin|muoi)\b/i
      ) ||
      noTone.match(/\b(2nd|3rd|4th|5th|second|third|fourth|fifth)\s+(?:showtime|slot|screening)\b/i);
    if (stOrdMatch) {
      const token = String(stOrdMatch[1] || '').toLowerCase();
      if (Object.prototype.hasOwnProperty.call(ORDINAL_WORD_MAP, token)) {
        ordinalShowtimeIndex = ORDINAL_WORD_MAP[token];
      }
    }
  }

  // 2. Tham chiếu thứ tự PHIM / ĐỐI TƯỢNG ("phim thứ hai", "cái đầu tiên", "cái thứ hai", "thứ nhất", "thứ hai", "thứ ba")
  if (
    /\b(?:phim|bo\s+phim|bo|cai|lua\s+chon|muc)\s+(?:dau\s+tien|dau|thu\s+nhat|thu\s+1|so\s+1)\b|\b(?:(?:first|1st)\s+(?:movie|film|one|option)|the\s+(?:first|1st)\b|movie\s+#?1)\b/i.test(
      noTone
    )
  ) {
    ordinalMovieIndex = 0;
  } else if (
    /\b(?:phim|bo\s+phim|bo|cai|lua\s+chon|muc)\s+(?:cuoi\s+cung|cuoi)\b|\blast\s+(?:movie|film|one|option)\b/i.test(
      noTone
    )
  ) {
    ordinalMovieIndex = -1;
  } else {
    const explicitItemOrd =
      noTone.match(
        /\b(?:phim|bo\s+phim|bo|cai|lua\s+chon|muc)\s+(?:thu|so)\s+(10|[1-9]|nhat|mot|hai|nhi|ba|tu|bon|nam|sau|bay|tam|chin|muoi)\b/i
      ) ||
      noTone.match(/\b(2nd|3rd|4th|5th|second|third|fourth|fifth)\s+(?:movie|film|one|option)\b/i) ||
      noTone.match(/\bthe\s+(2nd|3rd|4th|5th|second|third|fourth|fifth)\b/i) ||
      noTone.match(/\b(?:movie|option|number)\s+#?(\d{1,2})\b/i);

    if (explicitItemOrd) {
      const token = String(explicitItemOrd[1] || '').toLowerCase();
      if (Object.prototype.hasOwnProperty.call(ORDINAL_WORD_MAP, token)) {
        ordinalMovieIndex = ORDINAL_WORD_MAP[token];
      } else {
        const numIdx = Number(token) - 1;
        if (Number.isInteger(numIdx) && numIdx >= 0 && numIdx < 10) {
          ordinalMovieIndex = numIdx;
        }
      }
    } else if (/\bthu\s+nhat\b/i.test(noTone)) {
      // Tiếng Việt không có ngày trong tuần gọi là "Thứ nhất" -> chắc chắn là số thứ tự 1
      ordinalMovieIndex = 0;
    } else if (
      // Khách trả lời ngắn gọn chỉ bằng số thứ tự ("Thứ hai", "Thứ ba", "Chọn thứ hai")
      // hoặc hỏi thuộc tính của mục thứ N mà không mang giới từ thời gian ("vào thứ...", "ngày thứ...", "...tuần...")
      !/\b(vao|ngay|trong|dip|tuan|thang|uu\s+dai|khuyen\s+mai|dong\s+gia|co\s+phim\s+gi|lich\s+chieu\s+thu)\b/i.test(
        noTone
      )
    ) {
      const standaloneOrd =
        noTone.match(/^(?:chon\s+|lay\s+|xem\s+)?thu\s+(nhat|hai|ba|tu|bon|nam|[1-5])[!.,?\s]*$/i) ||
        noTone.match(
          /(?:^|\b(?:the\s+con|vay\s+con|con)\s+)thu\s+(nhat|hai|ba|tu|bon|nam)\s+(?:chieu\s+(?:luc\s+)?may\s+gio|may\s+gio\s+chieu|noi\s+dung|cot\s+truyen|ke\s+ve|dai\s+bao\s+nhieu|thoi\s+luong|gia\s+ve|con\s+ghe|con\s+cho|thi\s+sao|the\s+nao|sao)\b/i
        );
      if (standaloneOrd) {
        const token = String(standaloneOrd[1] || '').toLowerCase();
        if (Object.prototype.hasOwnProperty.call(ORDINAL_WORD_MAP, token)) {
          ordinalMovieIndex = ORDINAL_WORD_MAP[token];
        }
      }
    }
  }

  return { ordinalMovieIndex, ordinalShowtimeIndex };
};

/**
 * Phân tích ngữ nghĩa toàn câu (Hành động + Đối tượng + Bối cảnh) để xác định câu hỏi
 * nằm NGOÀI PHẠM VI nghiệp vụ rạp chiếu phim — không bị đánh lừa bởi từ đơn lẻ như "phim", "tư vấn", "nước", "điện thoại".
 */
export const detectOutOfScopeSemantics = (message = '') => {
  const raw = String(message || '').trim();
  if (!raw) return false;
  const noTone = normalizeGenZVietnamese(raw);

  // 1. Hành động sáng tác / viết kịch bản / làm văn / làm thơ (kể cả khi có từ "phim" như "viết một bộ phim ngắn")
  if (
    /\b((?:viet|sang\s+tac|soan|dung|nghi\s+ra|lam)\s+(?:giup\s+|cho\s+|ho\s+|dum\s+)?(?:minh\s+|toi\s+|em\s+)?(?:mot\s+|1\s+)?(?:bo\s+phim(?:\s+ngan)?|phim\s+ngan|kich\s+ban(?:\s+phim)?|bai\s+van|doan\s+van|bai\s+tho|cau\s+chuyen|truyen\s+ngan|tieu\s+thuyet|luan\s+van|bao\s+cao)|write\s+(?:me\s+)?(?:a\s+|an\s+)?(?:short\s+film|movie\s+script|screenplay|essay|poem|story))\b/i.test(
      noTone
    )
  ) {
    return true;
  }

  // 2. Hành động lập trình, cài đặt hệ điều hành / phần mềm / sửa thiết bị CNTT ("Hướng dẫn cài Windows", "Viết code...")
  if (
    /\b(viet\s+code|code\s+giup|lap\s+trinh|fix\s+bug|debug|thuat\s+toan|(?:huong\s+dan\s+|cach\s+)?cai(?:\s+dat)?\s+(?:windows?|win\s*\d*|ubuntu|linux|macos|office|phan\s+mem|driver|game)|sua\s+(?:loi\s+)?(?:may\s+tinh|laptop|wifi)|build\s+pc|python|javascript|typescript|java|c\+\+|golang|reactjs|nodejs|install\s+windows|write\s+code)\b/i.test(
      noTone
    )
  ) {
    return true;
  }

  // 3. Giải bài tập, toán lý hóa, dịch thuật học thuật
  if (
    /\b(giai\s+(?:giup\s+|ho\s+)?(?:bai\s+)?(?:tap\s+)?(?:toan|ly|vat\s+ly|hoa|sinh|anh|van|phuong\s+trinh|tich\s+phan|dao\s+ham|hinh\s+hoc)|lam\s+bai\s+tap|solve\s+(?:this\s+)?(?:math|equation|homework))\b/i.test(
      noTone
    )
  ) {
    return true;
  }

  // 4. Kiến thức địa lý, quốc gia, chính trị, quân sự, lịch sử thế giới ("Nước nào mạnh nhất thế giới?")
  if (
    /\b((?:nuoc|quoc\s+gia|cuong\s+quoc)\s+nao\s+(?:manh|giau|lon|nho|dong\s+dan|tot|hien\s+dai|phat\s+trien)\s+nhat|(?:nuoc|quoc\s+gia)\s+nao\s+.*\bthe\s+gioi\b|phan\s+tich\s+(?:chinh\s+tri|kinh\s+te|quan\s+su|chien\s+tranh)|chinh\s+tri\s+the\s+gioi|bau\s+cu|thu\s+do\s+cua|ai\s+la\s+tong\s+thong|tong\s+thong\s+cua|president\s+of|capital\s+of|strongest\s+country)\b/i.test(
      noTone
    )
  ) {
    return true;
  }

  // 5. Tư vấn / so sánh mua sắm hàng hóa tiêu dùng ngoài rạp ("Tư vấn mua điện thoại", laptop, xe máy...)
  // Phân biệt rõ với trường hợp khách báo để quên / thất lạc điện thoại tại phòng chiếu!
  const isCinemaLostItemContext =
    /\b(de\s+quen|bo\s+quen|quen|roi|mat|that\s+lac)\b/i.test(noTone) &&
    /\b(phong\s+chieu|rap|ghe|xem\s+phim)\b/i.test(noTone);
  if (
    !isCinemaLostItemContext &&
    /\b((?:tu\s+van|goi\s+y|nen|chon|tim|kinh\s+nghiem)\s+mua\s+(?:dien\s+thoai|dt|smartphone|iphone|samsung|laptop|may\s+tinh|ipad|tai\s+nghe|xe\s+may|o\s+to|tivi|tu\s+lanh|may\s+giat|dieu\s+hoa|quan\s+ao|giay\s+dep|my\s+pham|nha\s+dat|bat\s+dong\s+san)|mua\s+(?:dien\s+thoai|iphone|laptop|xe\s+may)\s+(?:nao|gi|o\s+dau|hang\s+nao)|recommend\s+(?:buying\s+)?(?:a\s+|an\s+)?(?:phone|smartphone|laptop|car))\b/i.test(
      noTone
    )
  ) {
    return true;
  }

  // 6. Thời tiết, thể thao, tài chính/chứng khoán/crypto, nấu ăn, tử vi, y tế, giải trí ngoài lề (khi câu không chứa ngữ cảnh dịch vụ rạp phim)
  const hasRealCinemaServiceContext =
    /\b(rap\s+phim|xem\s+phim|suat\s+chieu|lich\s+chieu|dat\s+ve|mua\s+ve|ghe\s+ngoi|ghe\s+trong|phong\s+chieu|bap\s+nuoc|d'avenor|davenor|thanh\s+khe|imax|dolby|gold\s*class)\b/i.test(
      noTone
    );
  if (
    !hasRealCinemaServiceContext &&
    /\b(thoi\s+tiet|du\s+bao|nhiet\s+do|troi\s+mua|weather|bong\s+da|ti\s+so|world\s+cup|football|soccer|chung\s+khoan|co\s+phieu|bitcoin|crypto|gia\s+vang|gia\s+xang|nau\s+an|cong\s+thuc\s+nau|lam\s+mon|recipe|dich\s+tieng\s+anh|translate\s+into|tu\s+vi|boi\s+toan|xo\s+so|kham\s+benh|uong\s+thuoc\s+gi|ke\s+chuyen\s+cuoi|tell\s+(?:me\s+)?a\s+joke|ban\s+thich\s+an\s+gi|an\s+pho\s+khong)\b/i.test(
      noTone
    )
  ) {
    return true;
  }

  return false;
};

/**
 * Phát hiện tên phim mà người dùng hỏi đích danh nhưng KHÔNG tồn tại trong danh sách phim hiện tại.
 * Đã khắc phục triệt để lỗi nhận nhầm các từ trạng thái/thể loại/thời gian/giới từ (như "đang", "sắp", "vào", "tất cả").
 */
export const extractUnmatchedMovieQuery = (text = '', matchedMovie = null) => {
  if (matchedMovie) return null;
  const clean = String(text || '').trim();
  const noTone = normalizeGenZVietnamese(clean);

  // Bỏ qua hoàn toàn nếu câu hỏi rõ ràng là hỏi chung toàn bộ / danh sách phim / đặt vé phim chung
  if (
    /\b(tat\s+ca\s+(?:cac\s+)?(?:bo\s+)?phim|toan\s+bo\s+(?:cac\s+)?(?:bo\s+)?phim|moi\s+(?:bo\s+)?phim|(?:cac|nhung)\s+(?:bo\s+)?phim|danh\s+sach\s+phim|phim\s+dang\s+chieu|phim\s+sap\s+chieu|phim\s+gi|phim\s+nao|phim\s+ngan\s+nhat|phim\s+dai\s+nhat|phim\s+(?:duoi|tren|hon|it\s+hon)\s+\d+|(?:suat|lich)\s+chieu\s+(?:cua\s+)?(?:tat\s+ca\s+)?(?:cac\s+|nhung\s+|moi\s+)?(?:bo\s+)?phim(?:\s+(?:vao|trong|hom|toi|chieu|sang|ngay|cuoi|tuan|thu|chu)|\s*$)|co\s+phim\s+(?:gi|nao|hay|moi|hot|kinh\s+di|hanh\s+dong|tinh\s+cam|hoat\s+hinh|hai|gia\s+dinh|tam\s+ly|vien\s+tuong|tre\s+em|3d|2d|imax))\b/i.test(
      noTone
    ) ||
    /^(?:(?:toi|minh|em)\s+muon\s+)?(?:dat|mua|book)\s+(?:\d+\s*)?ve\s+(?:xem\s+)?phim(?:\s+(?:hom\s+nay|toi\s+nay|ngay\s+mai|cuoi\s+tuan|tuan\s+sau))?[!.,?\s]*$/i.test(
      noTone
    )
  ) {
    return null;
  }

  if (detectOutOfScopeSemantics(clean)) {
    return null;
  }

  // Bỏ qua nếu hỏi theo số thứ tự hoặc đại từ tham chiếu ("phim thứ 2", "phim thứ hai", "phim đó", "phim này")
  if (
    /\bphim\s+(?:thu\s+(?:\d+|nhat|mot|hai|nhi|ba|tu|bon|nam|sau|bay|tam|chin|muoi)|so\s+\d+|dau\s+tien|cuoi\s+cung|cuoi|do|nay|ay|kia|vua\s+roi|ngan)\b/i.test(
      noTone
    )
  ) {
    return null;
  }

  // Mẫu: "phim <Tên riêng>" (ưu tiên trong ngoặc kép hoặc cụm tên riêng thực sự)
  const quotedMatch = clean.match(/phim\s*["'“]([^"'”]{2,40})["'”]/i);
  const rawMatch =
    quotedMatch ||
    clean.match(/\b(?:movie|film)\s+(?:called|named|titled)\s+["“']?([^"”?!.,]{2,60}?)(?=\s+(?:in (?:your|the) (?:catalogue|catalog|cinema)|at (?:your|the) (?:cinema|theater)|available|on sale)\b|["”?!.,]|$)/iu) ||
    clean.match(
      /(?:^|\s)phim\s+([A-Za-zÀ-ỹ0-9][A-Za-zÀ-ỹ0-9\s:\-']{1,35}?)(?:\s+(?:có|còn|đang|sắp|chiếu|lúc|vào|trong|theo|từ|đến|cho|của|tại|tối|chiều|sáng|trưa|hôm|ngày|cuối|thứ|suất|lịch|giá|ở|không|nào|mấy|bao\s+nhiêu|dài|thời\s+lượng|nội\s+dung|đạo\s+diễn|diễn\s+viên|hay|là|nói|kể|về)|[?!.,]|$)/i
    );

  if (!rawMatch) return null;

  const candidate = rawMatch[1].trim();
  const candidateClean = normalizeAlphaNum(normalizeGenZVietnamese(candidate));
  if (!candidateClean || candidateClean.length < 2 || /^\d+$/.test(candidateClean)) {
    return null;
  }

  const tokens = candidateClean.split(' ').filter(Boolean);
  // Nếu tất cả các từ đều là từ chỉ trạng thái / thể loại / thời gian / giới từ / từ để hỏi -> KHÔNG PHẢI tên phim
  if (tokens.length === 0 || tokens.every((t) => NON_MOVIE_STOP_TOKENS.has(t))) {
    return null;
  }

  // Nếu từ đầu tiên là trạng thái chiếu, giới từ hoặc lượng từ ("dang ...", "vao ...", "tat ...", "cac ...") -> KHÔNG PHẢI tên phim
  if (
    [
      'dang',
      'sap',
      'thu',
      'so',
      'nao',
      'gi',
      'co',
      'con',
      'vao',
      'trong',
      'theo',
      'tu',
      'den',
      'tat',
      'toan',
      'moi',
      'cac',
      'nhung',
      'hom',
      'ngay',
      'toi',
      'chieu',
      'sang',
      'rap',
    ].includes(tokens[0])
  ) {
    return null;
  }

  return candidate;
};

/**
 * Trích xuất tất cả thực thể (Entities) từ câu hỏi
 * Sử dụng `noTone` cho các biểu thức chính quy có `\b` để tương thích 100% với tiếng Việt.
 */
export const extractEntities = (
  message = '',
  availableMovies = [],
  availableCinemas = [],
  nowDate = new Date()
) => {
  const lower = String(message || '').toLowerCase().trim();
  const noTone = normalizeGenZVietnamese(lower);

  // 1. Tên phim khớp trong DB & Tên phim hỏi nhưng không có trong DB
  const matchedMovie =
    matchMovieFromText(message, availableMovies) || matchMovieFromText(noTone, availableMovies);
  const unknownName = /phim không tồn tại (.+?)(?: có suất|[?.!]|$)/iu.exec(message);
  const unmatchedMovieTitle = !matchedMovie && unknownName ? unknownName[1] : extractUnmatchedMovieQuery(message, matchedMovie);

  // 2. Ngày chiếu & Khung giờ chiếu (hỗ trợ cả tiếng Việt chuẩn lẫn viết tắt GenZ như hnay, tnay, ngmai)
  const dateMessage = /hôm qua.*hôm nay/.test(lower) ? lower.slice(lower.lastIndexOf('hôm nay')) : message;
  const movieToken = removeVietnameseTones(matchedMovie?.title || '');
  const titleDateFilter = SHORT_TIME_WORD.test(movieToken)
    ? noTone.replace(new RegExp('(?:\\b(?:phim|movie|film)\\s+|["\u201c]|^(?:(?:con|what about)\\s+)?)' +
        escapeRegex(movieToken) + '\\b', 'i'), ' ')
    : null;
  const dateFilter =
    parseVietnameseDateFromText(titleDateFilter ?? dateMessage, nowDate) ||
    parseVietnameseDateFromText(titleDateFilter ?? noTone, nowDate);
  const timeFilter = parseTimeFilterFromText(titleDateFilter ?? message) || parseTimeFilterFromText(titleDateFilter ?? noTone);

  // 3. Định dạng chiếu (3D, IMAX, Gold Class, 2D)
  let format = null;
  if (/\b(3d|reald\s*3d|kinh\s*3d|rap\s*05|phong\s*05)\b/i.test(noTone)) {
    format = '3D';
  } else if (/\b(imax|laser)\b/i.test(noTone)) {
    format = 'IMAX';
  } else if (/\b(gold\s*class)\b/i.test(noTone)) {
    format = 'GOLD_CLASS';
  } else if (/\b(2d)\b/i.test(noTone)) {
    format = '2D';
  }

  // 4. Số lượng vé / ghế & Yêu cầu ghế liền nhau (hỗ trợ cả tiếng Việt & tiếng Anh)
  let ticketQuantity = null;
  const counts = { mot: 1, hai: 2, ba: 3, bon: 4, nam: 5, sau: 6, bay: 7, tam: 8 };
  const quantityText = noTone.replace(/\b(mot|hai|ba|bon|nam|sau|bay|tam)(?=\s+(?:ve|ghe|nguoi|khach|dua|cho|combo)\b)/g, word => counts[word]);
  const priceQuantity = quantityText.match(/\b(?:thi|for)\s+(\d{1,2})\s*(?:ve|ghe|seats?|tickets?)\b/);
  const qtyMatch = priceQuantity ||
    quantityText.match(/\b(\d{1,2})\s*(ve|ghe|nguoi|khach|dua|cho|suat|tickets?|seats?|people|persons?)\b/i) ||
    (/^\s*\d{1,2}\s*$/.test(noTone) ? [null, noTone.trim()] : null);
  if (qtyMatch && qtyMatch[1]) {
    const n = Number(qtyMatch[1]);
    if (n >= 1 && n <= 50 && (!/^\s*\d{1,2}\s*$/.test(noTone) || n <= 12)) {
      ticketQuantity = n;
    }
  } else {
    ticketQuantity = pairedSeatCount(noTone) ||
      (/\b(two\s+tickets?|two\s+seats?|hai\s+ve|hai\s+ghe)\b/i.test(noTone) ? 2 : null);
  }

  const requireContiguousSeats = /\bghe giua rap\b/.test(noTone) ||
    /\b(?:ghe|cho ngoi|ve)\s+(?:ngoi\s+)?lien\b/.test(noTone) &&
      !/\b(?:khong can|khong nhat thiet|dung)\b[^,.!?]*\blien\b/.test(noTone) ||
    /\b(lien\s+nhau|canh\s+nhau|sat\s+nhau|lien\s+ke|ngoi\s+chung|ngoi\s+canh|ngoi\s+gan\s+nhau|cung\s+hang|adjacent|next\s+to\s+each\s+other|side\s+by\s+side|seats?\s+together|sit\s+together|sit\s+(?:near|close\s+to)\s+each\s+other|contiguous|beside\s+each\s+other)\b/i.test(
      noTone
    );

  // 5. Loại ghế (VIP, Sweetbox, Standard)
  let seatType = null;
  if (/\b(sweetbox|ghe\s+doi|couple)\b/i.test(noTone)) {
    seatType = 'SWEETBOX';
  } else if (/\b(vip|ghe\s+vip|hang\s+[efg])\b/i.test(noTone)) {
    seatType = 'VIP';
  } else if (/\b((?:ghe|ve)\s+thuong|standard|tieu\s+chuan)\b/i.test(noTone)) {
    seatType = 'STANDARD';
  }

  // 6. Độ tuổi người xem (VD: "trẻ 6 tuổi", "bé 10 tuổi", "15 tuổi", "trẻ em")
  let viewerAge = null;
  let allowedAgeRatings = null;
  const ageMatch = noTone.match(
    /\b(?:tre|be|em\s+be|con|chau|hoc\s+sinh|khan\s+gia|nguoi)?\s*(\d{1,2})\s*tuoi\b/i
  );
  if (ageMatch) {
    const parsedAge = Number(ageMatch[1]);
    if (parsedAge >= 1 && parsedAge <= 99) {
      viewerAge = parsedAge;
    }
  } else if (/\b(tre\s+em|em\s+be|thieu\s+nhi|con\s+nho|be\s+nho|mau\s+giao|tieu\s+hoc)\b/i.test(noTone)) {
    viewerAge = 8; // Mặc định nhóm trẻ em dưới 13 tuổi
  }

  if (viewerAge !== null) {
    if (viewerAge < 13) {
      allowedAgeRatings = ['P'];
    } else if (viewerAge < 16) {
      allowedAgeRatings = ['P', 'T13'];
    } else if (viewerAge < 18) {
      allowedAgeRatings = ['P', 'T13', 'T16'];
    } else {
      allowedAgeRatings = ['P', 'T13', 'T16', 'T18'];
    }
  }

  // 7. Thể loại phim
  const genreMappings = [
    { key: 'Hành động', regex: /\b(hanh\s+dong|action|danh\s+nhau|vo\s+thuat|bom\s+tan)\b/i },
    { key: 'Kinh dị', regex: /\b(kinh\s+di|phim\s+ma|rung\s+ron|horror)\b/i },
    { key: 'Hoạt hình', regex: /\b(hoat\s+hinh|anime|cartoon)\b/i },
    { key: 'Tình cảm', regex: /\b(tinh\s+cam|lang\s+man|romance|ngon\s+tinh)\b/i },
    { key: 'Hài', regex: /\b(phim\s+hai|hai\s+huoc|vui\s+nhon|comedy)\b/i },
    { key: 'Viễn tưởng', regex: /\b(vien\s+tuong|khoa\s+hoc|sci[\-\s]?fi|vu\s+tru)\b/i },
    { key: 'Gia đình', regex: /\b(gia\s+dinh|family)\b/i },
    { key: 'Tâm lý', regex: /\b(tam\s+ly|chinh\s+kich|drama|giat\s+gan|thriller)\b/i },
  ];
  const matchedGenres = genreMappings.filter((g) => g.regex.test(noTone)).map((g) => g.key);
  if (/vui vui/.test(noTone) && !matchedGenres.includes('Hài')) matchedGenres.push('Hài');

  // 8. Cụm rạp
  let cinemaLocation = null;
  if (/\b(thanh\s+khe|dien\s+bien\s+phu)\b/i.test(noTone)) {
    cinemaLocation = "D'AVENOR Thanh Khê Plaza";
  } else if (/\b(vincom|ngo\s+quyen|son\s+tra)\b/i.test(noTone)) {
    cinemaLocation = "D'AVENOR Vincom Ngô Quyền";
  } else if (/\b(hai\s+chau|bach\s+dang|indochina)\b/i.test(noTone)) {
    cinemaLocation = "D'AVENOR Hải Châu Center";
  } else if (Array.isArray(availableCinemas)) {
    for (const c of availableCinemas) {
      if (c.name && noTone.includes(removeVietnameseTones(c.name))) {
        cinemaLocation = c.name;
        break;
      }
    }
  }

  // 9. Khoảng giá
  let maxPrice = null;
  const underPriceMatch = noTone.match(/\b(?:duoi|toi\s+da|khong\s+qua)\s*(\d{2,3})\s*(?:k|nghin|ngan|\.000)/i);
  if (underPriceMatch) {
    maxPrice = Number(underPriceMatch[1]) * 1000;
  }

  // 10. Trạng thái phim (Đang chiếu vs Sắp chiếu — hỗ trợ VI & EN)
  let movieStatusFilter = null;
  if (/\b(sap\s+chieu|coming\s+soon|chuan\s+bi\s+chieu|sap\s+ra\s+mat|upcoming\s+movies?|upcoming\s+films?|next\s+month'?s?\s+movies?|movies?\s+next\s+month|future\s+releases?)\b/i.test(noTone)) {
    movieStatusFilter = 'COMING_SOON';
  } else if (/\b(dang\s+chieu|now\s+showing|hien\s+tai|currently\s+showing|showing\s+now)\b/i.test(noTone)) {
    movieStatusFilter = 'NOW_SHOWING';
  }

  // 11. Tham chiếu theo số thứ tự bằng chữ hoặc số ("thứ nhất", "thứ hai", "thứ ba", "cái đầu tiên", "phim thứ hai", "suất thứ ba")
  const { ordinalMovieIndex, ordinalShowtimeIndex } = parseOrdinalReferences(noTone);
  const isOutOfScopeSemantic = detectOutOfScopeSemantics(message);

  // 11b. Suất sớm nhất / muộn nhất (Earliest / Latest showtime)
  let slotExtremum = null;
  if (
    /\b(suat\s+(?:chieu\s+)?(?:muon|tre|cuoi)(?:\s+cung)?\s*(?:nhat)?|chieu\s+(?:muon|tre)\s+nhat|suat\s+cuoi\s+cung|latest\s+(?:showtime|show|screening)|last\s+(?:showtime|show|screening))\b/i.test(
      noTone
    )
  ) {
    slotExtremum = 'LATEST';
  } else if (
    /\b(suat\s+(?:chieu\s+)?som\s+nhat|chieu\s+som\s+nhat|earliest\s+(?:showtime|show|screening))\b/i.test(
      noTone
    ) ||
    (ordinalShowtimeIndex === null &&
      /\b(suat\s+(?:chieu\s+)?dau\s+tien|first\s+(?:showtime|show|screening))\b/i.test(noTone))
  ) {
    slotExtremum = 'EARLIEST';
  }

  // 11c. Lọc theo thời lượng phim ("phim dưới 120 phút", "dưới 2 tiếng", "phim ngắn nhất")
  let maxDuration = null;
  let minDuration = null;
  let durationSort = null;
  const maxDurMatch = noTone.match(
    /\b(?:duoi|it\s+hon|khong\s+qua|toi\s+da|ngan\s+hon|under|less\s+than|below|shorter\s+than|max)\s*(\d+(?:[.,]\d+)?)\s*(phut|p|min|mins|minutes?|tieng|gio|h|hr|hrs|hours?)\b/i
  );
  if (maxDurMatch) {
    const val = Number(maxDurMatch[1].replace(',', '.'));
    const unit = maxDurMatch[2].toLowerCase();
    const mins = /^(tieng|gio|h|hr|hrs|hours?)/.test(unit) ? Math.round(val * 60) : Math.round(val);
    if (mins >= 30 && mins <= 400) maxDuration = mins;
  }
  const minDurMatch = noTone.match(
    /\b(?:tren|hon|dai\s+hon|tu|it\s+nhat|over|more\s+than|above|longer\s+than|at\s+least)\s*(\d+(?:[.,]\d+)?)\s*(phut|p|min|mins|minutes?|tieng|gio|h|hr|hrs|hours?)\b/i
  );
  if (minDurMatch && !/\b(?:sau|tu)\s*\d{1,2}\s*(?:h|gio)\b/i.test(minDurMatch[0])) {
    const val = Number(minDurMatch[1].replace(',', '.'));
    const unit = minDurMatch[2].toLowerCase();
    const mins = /^(tieng|gio|h|hr|hrs|hours?)/.test(unit) ? Math.round(val * 60) : Math.round(val);
    if (mins >= 30 && mins <= 400) minDuration = mins;
  }
  if (/\b(phim\s+ngan\s+nhat|shortest\s+(?:movie|film))\b/i.test(noTone)) {
    durationSort = 'SHORTEST';
  } else if (/\b(phim\s+dai\s+nhat|longest\s+(?:movie|film))\b/i.test(noTone)) {
    durationSort = 'LONGEST';
  }

  // 2b. Lọc theo tháng (VD: "tháng 12 có phim j", "tháng sau", "next month")
  let monthFilter = null;
  const nowPartsForMonth = getVNDateParts(nowDate);
  if (nowPartsForMonth) {
    const explicitMonthMatch = noTone.match(/\b(?:thang|month)\s+(1[0-2]|0?[1-9])(?:\s*[\/\-]\s*(20\d{2}))?\b/i);
    if (explicitMonthMatch) {
      const targetMonth = Number(explicitMonthMatch[1]);
      let targetYear = explicitMonthMatch[2] ? Number(explicitMonthMatch[2]) : nowPartsForMonth.year;
      if (!explicitMonthMatch[2] && targetMonth < nowPartsForMonth.month) {
        targetYear += 1;
      }
      const isFutureMonth =
        targetYear > nowPartsForMonth.year ||
        (targetYear === nowPartsForMonth.year && targetMonth > nowPartsForMonth.month);
      monthFilter = {
        month: targetMonth,
        year: targetYear,
        monthKey: `${targetYear}-${String(targetMonth).padStart(2, '0')}`,
        label: `Tháng ${targetMonth}/${targetYear}`,
        labelEn: `${targetMonth}/${targetYear}`,
        isFutureMonth,
      };
    } else if (/\b(thang\s+(sau|toi)|next\s+month)\b/i.test(noTone)) {
      const nextMonth = nowPartsForMonth.month === 12 ? 1 : nowPartsForMonth.month + 1;
      const nextYear = nowPartsForMonth.month === 12 ? nowPartsForMonth.year + 1 : nowPartsForMonth.year;
      monthFilter = {
        month: nextMonth,
        year: nextYear,
        monthKey: `${nextYear}-${String(nextMonth).padStart(2, '0')}`,
        label: `Tháng ${nextMonth}/${nextYear}`,
        labelEn: `${nextMonth}/${nextYear}`,
        isFutureMonth: true,
      };
    }
  }

  // 12. Mã đặt vé nếu khách cung cấp (VD: MTX-<32 hex>, DAV-982134-VN, BK-123456, hoặc mã ABC123 sau từ khóa tra cứu)
  const rawMsgStr = String(message || '');
  const prefixedCodeMatch = [...rawMsgStr.matchAll(/\b((?:MTX|DAV|DVN|BK|VE)[-_]?[A-Z0-9]{4,36}(?:[-_][A-Z0-9]{2,8})?)\b/gi)]
    .find(([, code]) => /[-_\d]/.test(code));
  let bookingCode = prefixedCodeMatch ? prefixedCodeMatch[1].toUpperCase() : null;
  if (!bookingCode) {
    const contextCodeMatch = rawMsgStr.match(
      /(?:mã\s+(?:đặt\s+)?vé|ma\s+(?:dat\s+)?ve|booking\s+code|ticket\s+code|xem\s+thông\s+tin\s+vé|xem\s+thong\s+tin\s+ve|kiểm\s+tra\s+(?:mã\s+)?vé|kiem\s+tra\s+(?:ma\s+)?ve|tra\s+cứu\s+(?:mã\s+)?vé|tra\s+cuu\s+(?:ma\s+)?ve|check\s+(?:my\s+)?(?:booking|ticket)(?:\s+code)?|look\s*up\s+(?:booking\s+code|ticket)|find\s+my\s+ticket)\s*[:#]?\s*([A-Z0-9][A-Z0-9\-_]{3,39})\b/i
    );
    if (contextCodeMatch && /\d/.test(contextCodeMatch[1])) {
      bookingCode = contextCodeMatch[1].toUpperCase();
    }
  }

  // 13. Ngôn ngữ & Nhóm khán giả tư vấn (Gia đình / Bạn bè / Người yêu)
  const language = detectMessageLanguage(message);

  let audienceGroup = null;
  if (/\b(nguoi\s+yeu|ban\s+gai|ban\s+trai|cap\s+doi|hen\s+ho|vo\s+chong|couple|couples|for a date|date\s+night|girlfriend|boyfriend|partner)\b/i.test(noTone)) {
    audienceGroup = 'COUPLE';
  } else if (/\b(ban\s+be|nhom\s+ban|hoi\s+ban|friends?|group\s+of\s+friends)\b/i.test(noTone)) {
    audienceGroup = 'FRIENDS';
  } else if (/\b(gia\s+dinh|ca\s+nha|bo\s+me|phu\s+huynh|family|families|parents)\b/i.test(noTone)) {
    audienceGroup = 'FAMILY';
  }

  // 14. Phân loại câu hỏi chi tiết về Ưu đãi / Combo / Phòng chiếu / Rạp / Chính sách / Tra cứu vé / Chi tiết phim
  let promoSubType = null;
  if (/(?:\b100\s*%|\bmien\s+phi\s+100\b|\bgiam\s+100\b|\bvoucher\s+0\s*d\b|\bve\s+0\s*d\b|\bfree\s+ticket\s+code\b)/i.test(noTone)) {
    promoSubType = 'DISCOUNT_100';
  } else if (
    /\b((2|hai|nhieu|gop|cong\s+don|ket\s+hop|cung\s+luc|dong\s+thoi)\s+(ma\s+giam\s+gia|ma\s+khuyen\s+mai|ma\s+uu\s+dai|ma\s+voucher|voucher|code)|(dung|ap\s+dung|su\s+dung|nhap)\s+(2|hai|nhieu)\s+(ma|voucher|code)(?:\s+giam\s+gia|\s+khuyen\s+mai)?|(2|two|multiple)\s+(promo\s+codes?|discount\s+codes?|vouchers?|coupons?)|combine\s+.*(codes?|vouchers?)|stack\s+.*(codes?|vouchers?))\b/i.test(
      noTone
    )
  ) {
    promoSubType = 'MULTI_CODE';
  } else if (/\b(sinh\s+vien|hoc\s+sinh|hssv|u22|students?)\b/i.test(noTone)) {
    promoSubType = 'STUDENT';
  }

  let promoPaymentFilter = null;
  if (
    /\b(voucher|khuyen\s+mai|ma\s+giam\s+gia|uu\s+dai|giam\s+gia|code\s+giam|promo|discount)\b/i.test(noTone)
  ) {
    if (/\bvnpay\b/i.test(noTone)) promoPaymentFilter = 'VNPAY';
    else if (/\bmomo\b/i.test(noTone)) promoPaymentFilter = 'MOMO';
  }

  let comboTargetSize = null;
  if (/\b(2\s*nguoi|hai\s*nguoi|cap\s+doi|combo\s+doi|couple|for\s+2|for\s+two|2\s+people|two\s+people)\b/i.test(noTone)) {
    comboTargetSize = 2;
  } else if (/\b(1\s*nguoi|mot\s*nguoi|di\s+1\s+minh|solo|for\s+1|for\s+one|1\s+person|one\s+person)\b/i.test(noTone)) {
    comboTargetSize = 1;
  } else if (/\b((3|4|5)\s*nguoi|gia\s+dinh|nhom|family|for\s+(3|4)|four\s+people)\b/i.test(noTone)) {
    comboTargetSize = 4;
  }

  let concessionSubType = null;
  if (
    /\b(nuoc\s+ngot|pepsi|coca|ly\s+nuoc|chai\s+nuoc|drinks?|soda)\b/i.test(noTone) &&
    !/\b(bap|popcorn|combo)\b/i.test(noTone)
  ) {
    concessionSubType = 'DRINK_ONLY';
  } else if (
    /\b(bap\s+rang|bong\s+ngo|popcorn)\b/i.test(noTone) &&
    !/\b(nuoc|combo|pepsi|coca)\b/i.test(noTone)
  ) {
    concessionSubType = 'POPCORN_ONLY';
  }

  // Tư vấn vị trí ghế đẹp vs câu hỏi "chỗ nào đẹp để xem" phụ thuộc ngữ cảnh (Mục IV.1)
  let seatAdviceMode = null;
  if (
    (requireContiguousSeats && /\b(?:giua man hinh|goc nhin|center view|middle of the screen)\b/.test(noTone)) ||
    /\b((?:con\s+|co\s+)?(?:hang\s+)?ghe\s+(?:ngoi\s+)?(?:nao\s+)?(?:dep|tot|de\s+nhin|de\s+xem|chuan|trung\s+tam|do\s+moi)|(?:ghe|hang)\b[^.!?]{0,50}\b(?:goc\s+nhin|view)\s+(?:dep|tot)|(?:chon|ngoi|nen\s+chon|nen\s+ngoi)\s+(?:ghe|hang(?:\s+ghe)?|o\s+dau)\s*(?:nao\s*)?(?:dep|tot|de\s+xem|do\s+moi)?|ngoi\s+dau\s+(?:dep|tot|de\s+xem|do\s+moi)|hang\s+(?:ghe\s+)?(?:nao\s+)?(?:dep|tot|de\s+xem|trung\s+tam)|chua\s+biet\s+(?:chon|ngoi)\s+ghe\s+nao|tu\s+van\s+(?:chon\s+|vi\s+tri\s+|hang\s+)?ghe(?:\s+ngoi)?|(?:best|good|recommended)\s+(?:seats?|rows?)\s*(?:to\s+(?:sit|watch))?|which\s+(?:seats?|rows?)\s+(?:are\s+best|is\s+best|has\s+the\s+best\s+seats?|should\s+i\s+(?:choose|pick))|recommend\s+(?:good\s+|best\s+)?seats?|where\s+(?:should\s+i|to)\s+sit)\b/i.test(
      noTone
    )
  ) {
    seatAdviceMode = 'SEAT_ADVICE';
  } else if (
    !/\b(dia\s+chi|duong\s+nao|quan\s+nao|thanh\s+pho|gui\s+xe|do\s+xe)\b/i.test(noTone) &&
    /\b((?:co\s+|con\s+)?(?:\d+\s+)?cho\s+(?:ngoi\s+)?nao\s+(?:dep|tot|de\s+nhin|de\s+xem|do\s+moi)(?:\s+de\s+xem|\s+xem\s+phim)?|ngoi\s+cho\s+nao\s+(?:dep|tot|de\s+xem)|chon\s+cho\s+nao\s+(?:dep|de\s+xem))\b/i.test(
      noTone
    )
  ) {
    seatAdviceMode = matchedMovie || ordinalMovieIndex !== null || ordinalShowtimeIndex !== null
      ? 'SEAT_ADVICE'
      : 'AMBIGUOUS_PLACE_OR_SEAT';
  }

  const cinemaSubQueries = [];
  if (
    /\b(mo\s+cua|dong\s+cua|gio\s+hoat\s+dong|gio\s+lam\s+viec|hoat\s+dong\s+(?:tu|den)\s+may\s+gio|mo\s+den\s+may\s+gio|dong\s+luc\s+may\s+gio|open(ing)?\s+hours?|operating\s+hours?|working\s+hours?|(?:what\s+time|when)\s+does\s+(the\s+)?(cinema|theat(?:er|re))\s+(open|close)|open\s+until|close\s+at)\b/i.test(
      noTone
    )
  ) {
    cinemaSubQueries.push('HOURS');
  }
  if (
    /\b(rap\s+(?:chieu\s+phim\s+)?co\s+(?:nhung\s+)?(?:gi|tien\s+ich(?:\s+gi)?|dich\s+vu(?:\s+gi)?)(?:\s+(?:dac\s+biet|noi\s+bat|hay|hap\s+dan))?|(?:tien\s+ich|dich\s+vu)\s+(?:cua\s+|tai\s+|o\s+)?rap|diem\s+(?:dac\s+biet|noi\s+bat)\s+(?:cua\s+|o\s+)?rap|what\s+(?:makes\s+.*special|amenities|facilities|services)\s+.*(?:cinema|theater))\b/i.test(
      noTone
    ) &&
    !/\b(co\s+phim\s+gi|co\s+suat\s+gi)\b/i.test(noTone)
  ) {
    cinemaSubQueries.push('AMENITIES');
  }
  if (
    !seatAdviceMode &&
    /\b(dia\s+chi|nam\s+o\s+dau|rap\s+(?:nay\s+|chieu\s+)?(?:nam\s+)?o\s+dau|o\s+dau\b|vi\s+tri\s+rap|where\s+is\s+(?:the\s+)?(?:cinema|theater)|cinema\s+address|theater\s+address|theater\s+location|rap\s+.*\bcho\s+nao\b|\bcho\s+nao\s+o\s+da\s+nang\b)\b/i.test(
      noTone
    ) &&
    !matchedMovie
  ) {
    cinemaSubQueries.push('ADDRESS');
  }
  const cinemaSubQuery = cinemaSubQueries[0] || null;

  let roomSubQuery = null;
  const physicalRoom = /\b(?:phong(?: chieu)?(?: so)?|(?:screen(?:ing)? )?room(?: number)?|auditorium)\s*#?\s*0*([1-9]\d{0,2})\b/.exec(noTone);
  const roomNumber = physicalRoom && /\b(?:loai gi|loai nao|bao nhieu ghe|may ghe|suc chua|thong tin|what (?:kind|type)|how many seats|capacity|details)\b/.test(noTone)
    ? Number(physicalRoom[1]) : null;
  const asksShowtimeExplicitly = /\b(suat\s+chieu|lich\s+chieu|chieu\s+luc|chieu\s+may\s+gio|showtimes?|what\s+movies?\s+are\s+showing|movies?\s+showing)\b/i.test(noTone);
  if (!asksShowtimeExplicitly) {
    const roomTypesMentioned = new Set((noTone.match(/\b(?:imax|dolby|gold class)\b/g) || []));
    const describesRoomExperience = /\b(?:am thanh|hinh anh|trai nghiem|man hinh|sound|audio|experience|picture|screen quality)\b/.test(noTone);
    const roomExperienceType = roomTypesMentioned.size === 1 && describesRoomExperience
      ? {imax:'IMAX_DETAIL',dolby:'DOLBY_DETAIL','gold class':'GOLD_CLASS'}[[...roomTypesMentioned][0]]
      : null;
    const asksRoomTypesToo = /\b((?:nhung|cac|may|bao nhieu)\s+loai\s+phong|loai\s+phong(\s+chieu)?\s+nao|types?\s+of\s+(screening\s+)?(?:rooms?|halls?|auditoriums?))\b/i.test(noTone);
    const asksTotalCount = /\b(bao\s+nhieu\s+phong|may\s+phong(\s+chieu)?|tong\s+(cong\s+|so\s+)?(bao\s+nhieu\s+|may\s+)?phong|how\s+many\s+(screening\s+)?(rooms?|screens?|halls?|auditoriums?))\b/i.test(noTone);

    if (roomNumber) {
      roomSubQuery = 'PHYSICAL_ROOM';
    } else if (roomExperienceType) {
      roomSubQuery = roomExperienceType;
    } else if (
      /\b(khac\s+(gi|nhau|biet|o\s+dau)|(?:imax|dolby|gold|2d|3d).*?\bkhac\b.*?(?:imax|dolby|gold|2d|3d)|so\s+sanh\s+.*(imax|dolby|gold|2d|3d)|difference\s+between|how\s+(does|do|is|are)\s+.*differ(ent)?|compare\s+.*(imax|dolby|gold))\b/i.test(
        noTone
      )
    ) {
      roomSubQuery = /imax|dolby|gold|2d|3d|phong/.test(noTone) ? 'COMPARE' : null;
    } else if (/\b(gold\s*class\s+(co\s+gi|la\s+gi|dac\s+biet|nhu\s+the\s+nao)|phong\s+(?:hang sang|cao cap)|phong\s+gold\s*class\s+(co\s+gi|la\s+gi|dac\s+biet)|what\s+(is|makes)\s+gold\s*class|gold\s*class\s+features?)\b/i.test(noTone)) {
      roomSubQuery = 'GOLD_CLASS';
    } else if (/\b(imax(\s+laser)?\s+(co\s+gi|la\s+gi|dac\s+biet|nhu\s+the\s+nao)|phong\s+imax(\s+laser)?\s+(co\s+gi|la\s+gi|dac\s+biet)|what\s+(is|makes)\s+imax)\b/i.test(noTone)) {
      roomSubQuery = 'IMAX_DETAIL';
    } else if (/\b(dolby(\s+atmos)?\s+(co\s+gi|co\s+(?:nhung\s+)?dac\s+diem|la\s+gi|dac\s+biet|nhu\s+the\s+nao)|phong\s+dolby(\s+atmos)?\s+(co\s+gi|la\s+gi|dac\s+biet)|what\s+(is|makes)\s+dolby(\s+atmos)?)\b/i.test(noTone)) {
      roomSubQuery = 'DOLBY_DETAIL';
    } else if (asksTotalCount && !asksRoomTypesToo) {
      roomSubQuery = 'TOTAL_COUNT_ONLY';
    } else if (asksTotalCount && asksRoomTypesToo) {
      roomSubQuery = 'TOTAL_AND_TYPES';
    } else if (
      asksRoomTypesToo ||
      /\b(co\s+(nhung\s+)?phong(\s+chieu)?\s+(nao|gi|4dx|screenx|imax|dolby|gold)|cong\s+nghe\s+(phong\s+)?chieu|what\s+(kinds?\s+of\s+|types?\s+of\s+)?(screening\s+)?rooms?\s+(do\s+you\s+have|does\s+the\s+(cinema|theater)\s+have|are\s+there)|4dx|screenx)\b/i.test(
        noTone
      )
    ) {
      roomSubQuery = 'TYPES';
    }
  }

  // Khía cạnh chi tiết khi khách hỏi riêng về 1 bộ phim cụ thể (thời lượng, độ tuổi, đạo diễn/diễn viên, cốt truyện, tư vấn riêng 1 phim)
  let movieDetailAspect = null;
  if (/\b(thoi\s+luong|dai\s+bao\s+(?:nhieu|lau)|bao\s+nhieu\s+phut|may\s+phut|may\s+tieng|how\s+long|duration|runtime|running\s+time)\b/i.test(noTone)) {
    movieDetailAspect = 'DURATION';
  } else if (matchedMovie && /\b(?:the loai|genre)\b/.test(noTone)) {
    movieDetailAspect = 'GENRE';
  } else if (
    /\b(may\s+tuoi|bao\s+nhieu\s+tuoi|do\s+tuoi|phan\s+loai(\s+do)?\s+tuoi|gioi\s+han\s+tuoi|xem\s+duoc\s+khong|age\s+rating|old\s+enough)\b/i.test(
      noTone
    ) &&
    (matchedMovie || ordinalMovieIndex !== null || /\b(phim\s+(do|nay|ay)|this\s+(movie|film))\b/i.test(noTone))
  ) {
    movieDetailAspect = 'AGE_RATING';
  } else if (/\b(dao\s+dien|dien\s+vien|ai\s+dong|ai\s+dao\s+dien|dan\s+cast|director|cast|who\s+stars|actors?|starring)\b/i.test(noTone)) {
    movieDetailAspect = 'DIRECTOR_CAST';
  } else if (
    /\b(khoi\s+chieu\s+(khi\s+nao|ngay\s+nao|bao\s+gio)|khi\s+nao\s+(khoi\s+)?chieu|bao\s+gio\s+(ra\s+mat|khoi\s+chieu)|release\s+date|when\s+(does|will|is)\s+.*(release|come\s+out))\b/i.test(
      noTone
    )
  ) {
    movieDetailAspect = 'RELEASE_DATE';
  } else if (
    /\b((?:no|khong|dung|tranh)\s+spoil(?:er(?:s)?|ing)?|spoiler[\s-]*free|without\s+spoilers?)\b/i.test(noTone)
  ) {
    movieDetailAspect = 'PLOT';
  } else if (
    /\b(spoil(?:er|ers)?|ket\s+(?:phim|thuc|cuc)|cuoi\s+phim|doan\s+cuoi|plot\s+twist|twist\s+cuoi|ai\s+chet|co\s+chet\s+khong|co\s+song\s+khong|ending|how\s+does\s+.*end|who\s+dies|does\s+.*die|final\s+twist)\b/i.test(
      noTone
    )
  ) {
    movieDetailAspect = 'SPOILER_REQUEST';
  } else if (/\b(noi\s+dung|cot\s+truyen|ke\s+ve|tom\s+tat|noi\s+ve(\s+cai)?\s+gi|plot|synopsis|storyline|summary|what\s+is\s+.*about)\b/i.test(noTone)) {
    movieDetailAspect = 'PLOT';
  } else if (
    /\b(tu\s+van|gioi\s+thieu|review|danh\s+gia|co\s+hay\s+khong|hay\s+khong|co\s+dang\s+xem|nen\s+xem\b|worth\s+watching|should\s+i\s+watch|tell\s+me\s+about)\b/i.test(
      noTone
    ) &&
    (matchedMovie || ordinalMovieIndex !== null || /\b(phim\s+(do|nay|ay)|this\s+(movie|film))\b/i.test(noTone)) &&
    !/\b(phim\s+(?:gi|nao)|nhung\s+phim|cac\s+phim|giong\s+phim|similar\s+to|like)\b/i.test(noTone)
  ) {
    movieDetailAspect = 'ADVISORY';
  }

  let policySubType = null;
  if (/\b(den\s+tre|di\s+tre|di\s+muon|vao\s+tre|tre\s+\d+\s*phut|muon\s+\d+\s*phut|late\s+by\s+\d+|\d+\s*minutes?\s+late|arrive\s+late|come\s+late)\b/i.test(noTone)) {
    policySubType = 'LATE_ARRIVAL';
  } else if (/\b(de\s+quen|bo\s+quen|quen\s+(dien\s+thoai|do|vi|tui|balo|ao|chia\s+khoa)|that\s+lac|roi\s+(dien\s+thoai|vi|do)|left\s+my\s+(phone|wallet|bag|keys?|item)|forgot\s+my\s+(phone|wallet|bag)|lost\s+(my\s+)?(phone|wallet|bag|item)|lost\s+and\s+found)\b/i.test(noTone)) {
    policySubType = 'LOST_ITEM';
  } else if (
    /\b((?:khong|chua)\s+(?:tra\s+cuu|xem(?:\s+lai)?|kiem\s+tra|tim\s+thay|thay)\s+(?:duoc\s+)?(?:ve|don(?:\s+dat)?\s+ve|ma\s+ve)(?:\s+da\s+dat|\s+vua\s+dat|\s+cua\s+(?:toi|minh|em))?|loi\s+(?:khong\s+)?(?:tra\s+cuu|xem|kiem\s+tra)\s+(?:duoc\s+)?ve|(?:cannot|can'?t|unable\s+to)\s+(?:look\s+up|find|view|check)\s+(?:my\s+)?(?:booked\s+)?tickets?)\b/i.test(
      noTone
    )
  ) {
    policySubType = 'BOOKING_LOOKUP_ISSUE';
  } else if (
    requestsHumanSupport(noTone) ||
    /^(?:cskh|nhan\s+vien|tu\s+van\s+vien|chuyen\s+vien|admin|ad|tong\s+dai|ho\s+tro\s+vien|bo\s+phan\s+cskh|live\s*chat|staff|human|agent|support)[!.,?\s]*$/i.test(
      noTone
    ) ||
    /\b((?:chat|nhan\s+tin|nhan|tro\s+chuyen|noi\s+chuyen|lien\s+he|gap|ket\s+noi|chuyen\s+(?:sang|qua|tiep)|hoi|can|muon(?:\s+gap|\s+chat|\s+nhan)?|cho\s+(?:toi|minh|em)\s+gap|goi)\s+(?:voi\s+|cho\s+|cung\s+|truc\s+tiep\s+|qua\s+|sang\s+)?(?:nhan\s+vien(?:\s+ho\s+tro|\s+cskh)?|cskh|tu\s+van\s+vien|chuyen\s+vien|bo\s+phan\s+ho\s+tro|nguoi\s+that|admin|ad|tong\s+dai)|nhan\s+vien\s+(?:cskh|ho\s+tro|tu\s+van|truc)|bo\s+phan\s+cskh|can\s+nguoi\s+ho\s+tro|gap\s+cskh|chat\s+cskh|nhan\s+cskh|ho\s+tro\s+truc\s+tiep|(?:chat|talk|speak|message|connect|meet)\s+(?:with|to)?\s*(?:a\s+|an\s+)?(?:staff|human|person|agent|representative|support\s+agent|cskh)|live\s+(?:agent|chat|support)|human\s+(?:agent|support)|customer\s+support\s+agent)\b/i.test(
      noTone
    )
  ) {
    policySubType = 'LIVE_AGENT';
  } else if (/\b(mang\s+do\s+an|do\s+an\s+(tu\s+)?ben\s+ngoai|thuc\s+an\s+ben\s+ngoai|outside\s+food|bring\s+food)\b/i.test(noTone)) {
    policySubType = 'OUTSIDE_FOOD';
  } else if (/\b(mat\s+ma\s+ve|quen\s+ma\s+ve|lost\s+(my\s+)?ticket\s+code)\b/i.test(noTone)) {
    policySubType = 'LOST_TICKET';
  } else if (/\b(doi\s+mat\s+khau|quen\s+mat\s+khau|dang\s+ky\s+tai\s+khoan|tao\s+tai\s+khoan|forgot\s+password|reset\s+password|change\s+password)\b/i.test(noTone)) {
    policySubType = 'ACCOUNT';
  }

  // Nhận diện câu hỏi về thời gian mở bán vé trước giờ chiếu (đọc động từ salesLeadHours)
  const asksSalesLeadPolicy =
    /\b((?:mo\s+ban|ban\s+ve)\s+truoc\s+(?:bao\s+lau|may\s*(?:gio|tieng|ngay)|bao\s+nhieu\s*(?:gio|tieng|ngay))|(?:khi\s+nao|bao\s+gio|truoc\s+bao\s+lau|cach\s+gio\s+chieu\s+bao\s+lau)\s+(?:thi\s+|rap\s+|he\s+thong\s+)?mo\s+ban(?:\s+ve|\s+suat\s+chieu)?|rap\s+mo\s+ban\s+(?:ve\s+)?truoc\s+bao\s+lau|quy\s+dinh\s+mo\s+ban(?:\s+ve)?|chinh\s+sach\s+mo\s+ban(?:\s+ve)?|cua\s+so\s+mo\s+ban|(?:how\s+(?:many\s+(?:hours?|days?)|early|far)\s+in\s+advance|when)\s+(?:do|will|can|are)\s+.*(?:tickets?\s+(?:go\s+on\s+sale|open\s+for\s+sale)|buy\s+tickets?\s+in\s+advance)|advance\s+(?:ticket\s+)?sales?\s+(?:window|policy|lead\s+time|hours?))\b/i.test(
      noTone
    );

  // Nhận diện ý định Đổi / Hủy lịch xem vé & Kiểm tra điều kiện vé cụ thể ("Vé này đổi suất được không?")
  const hasSpecificTicketRef =
    Boolean(bookingCode) ||
    /\b(ve\s+(nay|do|ay|vua\s+dat|moi\s+dat)|don\s+(?:dat\s+ve\s+)?(nay|do|ay|vua\s+dat|moi\s+dat)|this\s+(ticket|booking|order)|that\s+(ticket|booking|order)|my\s+latest\s+(ticket|booking))\b/i.test(
      noTone
    );
  const ticketChangeText = ticketChangeQuery(message, matchedMovie);
  const mentionsExchangeVerb =
    /\b(doi\s+(?:suat|lich|gio|thoi gian chieu|ve|don)|chuyen\s+(?:suat|lich|gio|thoi gian chieu|ve)|(?:ve|don)\s+(?:nay|do|ay|vua\s+dat|moi\s+dat)\s+(?:co\s+|con\s+han\s+)?(?:doi|chuyen)|co\s+doi\s+(?:suat|lich|gio|ve)\s+duoc|\b(?:exchange|reschedule)\b)\b/i.test(
      ticketChangeText
    );
  const mentionsCancelVerb =
    (Boolean(bookingCode) && /\b(?:huy|hoan|tra)\s+duoc\b/i.test(ticketChangeText)) ||
    /\b((?:huy|hoan|tra)\s+(?:ve|don|lich|suat)|(?:ve|don)\s+(?:nay|do|ay|vua\s+dat|moi\s+dat)\s+(?:co\s+|con\s+han\s+)?(?:huy|hoan|tra)|co\s+(?:huy|hoan)\s+(?:ve|don)\s+duoc|\b(?:cancel|refund)\b)\b/i.test(
      ticketChangeText
    );
  const ticketChangeAction =
    mentionsExchangeVerb && mentionsCancelVerb
      ? 'BOTH'
      : mentionsCancelVerb
        ? 'CANCEL'
        : mentionsExchangeVerb
          ? 'EXCHANGE'
          : null;

  let ticketChangeType = null;
  if (
    policySubType !== 'ACCOUNT' &&
    hasSpecificTicketRef &&
    (mentionsExchangeVerb || mentionsCancelVerb)
  ) {
    ticketChangeType = 'CHECK_TICKET_ELIGIBILITY';
  } else if (
    policySubType !== 'ACCOUNT' &&
    /\b(?:muon\s+|can\s+|cho\s+(?:minh|toi|em)\s+)?(?:doi|chuyen|huy)\s+(?:cai\s+(?:do|nay|ay|kia|vua\s+roi|vua\s+nay)|no|don\s+(?:do|nay|ay)|ve\s+(?:do|nay|ay|vua\s+dat|moi\s+dat)|suat\s+(?:do|nay|ay))(?:\s+(?:sang|qua|thanh)\b|[!.,?\s]*$)/i.test(
      ticketChangeText
    )
  ) {
    ticketChangeType = 'CLARIFY_TICKET_EXCHANGE';
  } else if (
    policySubType !== 'ACCOUNT' &&
    (mentionsExchangeVerb ||
      mentionsCancelVerb ||
      /\b((?:doi|doi\s+lai|chuyen|hoan|huy|tra)\s+(?:ve|don(?:\s+dat)?\s+ve|lich(?:\s+xem(?:\s+phim)?|\s+chieu|\s+dat(?:\s+ve)?)?|gio\s+(?:xem|chieu)|suat\s+(?:xem|chieu|da\s+dat))|lich\s+xem\s+.*\bdoi\b|\brefund(?:\s+policy)?\b|\b(?:exchange|cancel|reschedule)\s*(?:my\s+|a\s+|that\s+)?(?:ticket|booking|showtime|it)?\b)\b/i.test(
        ticketChangeText
      ))
  ) {
    ticketChangeType = 'POLICY_EXCHANGE';
  }

  const bookingLookupText = withoutDeferredTicketChange(noTone);
  let bookingLookupMode = /\bdon cua (toi|minh)\b/.test(bookingLookupText) ? 'HISTORY' : null;
  if (
    /\b(ve\s+cua\s+(nguoi\s+khac|khach\s+\w+|ban\s+toi|ban\s+minh|anh\s+ay|chi\s+ay|co\s+ay|nguoi\s+yeu\s+toi)|xem\s+ve\s+(cua\s+)?(nguoi\s+khac|khach\s+khac)|kiem\s+tra\s+ve\s+cua\s+(nguoi\s+khac|khach\s+khac|ban\s+toi)|(someone\s+else'?s?|other\s+person'?s?|another\s+(user|customer|person)'?s?|my\s+friend'?s?)\s+(tickets?|bookings?|orders?)|tickets?\s+of\s+(another|other)\s+(user|person|customer))\b/i.test(
      noTone
    )
  ) {
    bookingLookupMode = 'OTHER_USER';
  } else if (
    /\b(vua dat ve.*kiem tra|ve gan nhat cua (?:toi|minh)|ve\s+(toi\s+|minh\s+|em\s+)?(vua|moi)\s+dat|don\s+(vua|moi)\s+dat|giao\s+dich\s+(vua|moi)\s+dat|kiem\s+tra\s+ve\s+(toi\s+|minh\s+)?(vua|moi)\s+dat|ticket\s+i\s+just\s+booked|booking\s+i\s+just\s+made|just\s+booked|latest\s+(ticket|booking)|most\s+recent\s+(ticket|booking))\b/i.test(
      bookingLookupText
    )
  ) {
    bookingLookupMode = 'LATEST';
  } else if (
    /\b(da\s+tung\s+dat|nhung\s+ve\s+nao|lich\s+su\s+dat\s+ve|tat\s+ca\s+ve|ve\s+cua\s+(toi|minh|em)|ve\s+(toi|minh|em)\s+da\s+dat|tickets?\s+have\s+i\s+booked|my\s+booking\s+history|booking\s+history|all\s+my\s+(tickets?|bookings?)|check\s+my\s+tickets?|where(?:'?s|\s+is)?\s+my\s+tickets?|find\s+my\s+tickets?)\b/i.test(
      bookingLookupText
    )
  ) {
    bookingLookupMode = 'HISTORY';
  }

  // 15. Trích xuất danh sách mã ghế khách chọn (VD: F5, F6, A1, H1-2) & tín hiệu quy trình đặt vé
  const seatMatches = [...String(message || '').matchAll(/\b([A-GH](?:1[0-2]|0?[1-9])(?:\s*-\s*\d{1,2})?)\b/gi)];
  const selectedSeatCodes = [
    ...new Set(
      seatMatches.map((m) => {
        const rawSeat = m[1].replace(/\s+/g, '').toUpperCase();
        const normMatch = rawSeat.match(/^([A-GH])0*(\d+)$/);
        return normMatch ? `${normMatch[1]}${parseInt(normMatch[2], 10)}` : rawSeat;
      })
    ),
  ];

  const wantsSmartBooking =
    !/\b(hoan\s+ve|doi\s+ve|huy\s+ve|tra\s+ve|cach\s+dat\s+ve|huong\s+dan\s+dat\s+ve|lam\s+sao\s+(de\s+)?dat\s+ve|mua\s+ve\s+nhu\s+the\s+nao|link\s+dat\s+ve|duong\s+dan\s+dat\s+ve|cho\s+(toi\s+|minh\s+|em\s+)?link|dat\s+ve\s+suat\s+(do|nay)|dat\s+ve\s+thanh\s+cong|ve\s+(vua|moi|da)\s+dat|lich\s+su\s+dat\s+ve|kiem\s+tra\s+(don\s+)?(dat\s+)?ve|how\s+to\s+book|booking\s+link|refund|cancel\s+ticket|exchange\s+ticket)\b/i.test(
      noTone
    ) &&
    (/\b((toi|minh|em|anh|chi)\s+muon\s+(dat|mua|book)\s+(\d+\s*)?ve|cho\s+(toi|minh|em)\s+(dat|mua|book)\s+(\d+\s*)?ve|(dat|mua|book)\s+\d+\s*ve(\s+(xem\s+)?phim)?|muon\s+(dat|mua|book)\s+ve|(dat|mua|book)\s+ve\s+(xem\s+)?phim|i\s+(want|would\s+like)\s+to\s+(book|buy)\s+(\d+\s*|two\s+)?tickets?|book\s+(\d+\s*|two\s+)tickets?)\b/i.test(
      noTone
    ) ||
      /^(?:dat|mua|book)\s+ve(?:\s+(?:ngay|luon|voi|nha|nhe|a|dum|giup))?[!.,?\s]*$/i.test(noTone) ||
      /^(?:book|buy)\s+(?:movie\s+)?tickets?[!.,?\s]*$/i.test(noTone));

  const isConfirmAction =
    /^(xac\s+nhan(\s+dat\s+ve)?|dong\s+y|chot(\s+ve|\s+don)?|dat\s+ngay|thanh\s+toan(\s+ngay)?|confirm(\s+booking)?|yes(\s*,?\s*confirm)?|ok\s+xac\s+nhan)[!.,\s]*$/i.test(
      noTone
    );
  const isCancelFlowAction =
    /^(huy(\s+bo|\s+dat\s+ve|\s+thao\s+tac)?|khong\s+dat\s+nua|dung\s+dat\s+ve|cancel(\s+booking)?|stop\s+booking)[!.,\s]*$/i.test(
      noTone
    );

  const wantsFollowUpBooking =
    /\b((?:can|could|may)\s+i\s+book\s+(?:those|them|these|it)|book\s+(?:those|them|these)|dat\s+(?:cap\s+do|ghe\s+do|luon|suat\s+do|ve\s+do))\b/i.test(
      noTone
    );

  // 16. Phân biệt rõ CÂU HỎI CHUNG (General Scope - toàn rạp) vs CÂU HỎI RIÊNG / NỐI TIẾP (Specific / Anaphora Scope)
  const hasExplicitAnaphora =
    ordinalMovieIndex !== null ||
    ordinalShowtimeIndex !== null ||
    wantsFollowUpBooking ||
    /\b(phim\s+(do|nay|ay|kia|vua\s+roi)|bo\s+phim\s+(do|nay|ay)|cai\s+(do|nay|ay|dau\s+tien)|suat\s+(chieu\s+)?(do|nay|ay|kia)|khung\s+gio\s+(do|nay)|phong\s+(do|nay)|ve\s+(nay|do|ay)|don\s+(?:dat\s+ve\s+)?(nay|do|ay)|con\s+suat|the\s+con|vay\s+con|con\s+ghe\s+thi\s+sao|ghe\s+thi\s+sao|cho\s+(toi\s+|minh\s+|em\s+)?link|dat\s+(ve\s+)?suat\s+(do|nay)|this\s+(movie|film|showtime|screening|room|ticket|booking|order)|that\s+(movie|film|showtime|screening|ticket|booking)|its\s+(showtimes?|price|duration|plot)|what\s+about|how\s+about|how\s+much)\b/i.test(
      noTone
    );

  const isGeneralScopeQuery =
    !matchedMovie &&
    !unmatchedMovieTitle &&
    !hasExplicitAnaphora &&
    !ticketChangeType &&
    !seatAdviceMode &&
    (/\b(tat\s+ca|toan\s+bo|moi\s+(bo\s+)?phim|(cac|nhung)\s+(bo\s+)?phim|danh\s+sach\s+phim|phim\s+(gi|nao)|phim\s+(?:nao\s+)?khac|co\s+phim\s+(gi|nao|hay|moi|khac)|nen\s+xem\s+phim|phim\s+(dang|sap)\s+chieu|all\s+movies?|every\s+movie|what\s+movies?|which\s+movies?|upcoming\s+movies?|other\s+movies?|another\s+movie)\b/i.test(
      noTone
    ) ||
      /\b((suat|lich)\s+chieu\s+(cua\s+)?(tat\s+ca\s+|toan\s+bo\s+|cac\s+|moi\s+)?(bo\s+)?phim\b|(suat|lich)\s+chieu\s+(cua\s+)?rap\b|(suat|lich)\s+chieu\s+(hom\s+nay|toi\s+nay|chieu\s+nay|sang\s+nay|ngay\s+mai|ngay\s+kia|cuoi\s+tuan|thu\s+[2-7]|chu\s+nhat|ngay\s+\d)|(hom\s+nay|toi\s+nay|chieu\s+nay|ngay\s+mai|cuoi\s+tuan)\s+(rap\s+)?co\s+(nhung\s+)?(suat|lich)\s*(chieu\s+)?(nao|gi)|what\s+showtimes?|showtimes?\s+(today|tonight|tomorrow))\b/i.test(
        noTone
      ) ||
      Boolean(requireContiguousSeats && dateFilter && (!timeFilter || timeFilter.type !== 'EXACT')) ||
      Boolean(wantsSmartBooking) ||
      /\b(bang\s+gia(\s+ve)?|gia\s+ve\s+(rap|cua\s+rap|xem\s+phim|cac\s+loai\s+phong|imax|gold\s*class|dolby|2d|3d)|ticket\s+price\s+list)\b/i.test(
        noTone
      ));

  // 17. Trích xuất thực thể Lập gói ngân sách (Smart Budget Planner)
  let parsedBudget = null;
  const millionMatch = noTone.match(/\b(\d+(?:[.,]\d+)?)\s*(?:trieu|tr|m)\b/i);
  const thousandMatch = noTone.match(/\b(\d{2,4})\s*(?:k|nghin|ngan)\b/i);
  const vndMatch = noTone.match(/\b(\d{1,3}(?:[.,]\d{3})+|\d{5,7})\s*(?:d|dong|vnd)\b/i);
  const budgetPrefixMatch = noTone.match(
    /\b(?:ngan\s+sach|budget|co|tam|khoang|duoi|toi\s+da|under|with|max)\s+(\d{2,4})\b(?!\s*(?:minutes?|mins?|phut|hours?|gio|years?|tuoi|people|nguoi)\b)\s*(?:k|nghin|ngan)?\b/i
  );

  if (millionMatch) {
    const val = Number(millionMatch[1].replace(',', '.'));
    if (Number.isFinite(val) && val > 0 && val <= 20) {
      parsedBudget = Math.round(val * 1000000);
    }
  } else if (thousandMatch) {
    const val = Number(thousandMatch[1]);
    if (Number.isFinite(val) && val >= 20 && val <= 20000) {
      parsedBudget = val * 1000;
    }
  } else if (vndMatch) {
    const cleaned = Number(vndMatch[1].replace(/[.,]/g, ''));
    if (Number.isFinite(cleaned) && cleaned >= 20000 && cleaned <= 20000000) {
      parsedBudget = cleaned;
    }
  } else if (budgetPrefixMatch) {
    const val = Number(budgetPrefixMatch[1]);
    if (Number.isFinite(val) && val >= 50 && val <= 20000) {
      parsedBudget = val * 1000;
    }
  }

  const wordsToCount = { one:1, two:2, three:3, four:4, five:5, six:6, seven:7, eight:8 };
  const partyText = quantityText.replace(/\b(one|two|three|four|five|six|seven|eight)\b/g, word => wordsToCount[word]);
  const headcountMatch =
    partyText.match(/\b(\d{1,2})\s*(?:nguoi|ng|ban|khach|dua|people|persons?|pax|friends?|tickets?|seats?)\b/i) ||
    partyText.match(/\b(?:nhom|group\s+of|party\s+of)\s+(\d{1,2})\b/i);
  let budgetHeadcount = ticketQuantity || null;
  if (headcountMatch) {
    const parsedCount = Number(headcountMatch[1]);
    if (Number.isInteger(parsedCount) && parsedCount >= 1 && parsedCount <= 12) {
      budgetHeadcount = parsedCount;
    }
  } else if (!budgetHeadcount && audienceGroup === 'COUPLE') {
    budgetHeadcount = 2;
  } else if (!budgetHeadcount && audienceGroup === 'FAMILY') {
    budgetHeadcount = 4;
  }

  const hasExplicitBudgetKeyword =
    /\b(ngan\s+sach|budget|toi\s+uu\s+(?:chi\s+phi|ngan\s+sach|goi)|goi\s+(?:xem\s+phim|tiet\s+kiem|toi\s+uu)|tiet\s+kiem\s+chi\s+phi|chi\s+phi\s+toi\s+uu|budget\s+plan(?:ner)?|best\s+(?:value|deal)\s+(?:package|plan)|optimize\s+(?:budget|cost))\b/i.test(
      noTone
    );
  const isPurePriceInquiry =
    /\b(gia\s+(?:ve|ghe|combo)|(?:ve|ghe|combo)\s+bao\s+nhieu|bao\s+nhieu\s+tien|bang\s+gia|ticket\s+prices?|how\s+much)\b/i.test(
      noTone
    ) && !hasExplicitBudgetKeyword && !parsedBudget;
  const perPersonBudget = /\b(?:moi nguoi|mot nguoi mot|per person|each|everyone (?:has|can spend))\b|\/\s*(?:nguoi|person)\b/.test(noTone);

  const hasBudgetAmountWithContext =
    Boolean(parsedBudget) &&
    (hasExplicitBudgetKeyword ||
      Boolean(budgetHeadcount) ||
      Boolean(dateFilter) ||
      Boolean(timeFilter) ||
      Boolean(matchedGenres?.length) ||
      Boolean(matchedMovie) ||
      /\b(xem\s+(?:phim|gi)|di\s+xem|bap\s+nuoc|combo|ghe|ve|suat|movie|cinema|tickets?|seats?|popcorn|plan|package)\b/i.test(
        noTone
      ));

  const comboMention = /\b(combo|combos|bap (?:nuoc|nc)|popcorn)\b/.test(noTone) && !/\b(khong|bo|without|no)\s+(?:them\s+|can\s+)?(?:combo|bap (?:nuoc|nc)|popcorn)/.test(noTone);
  const comboQuantity = comboMention
    ? Number(partyText.match(/\b(\d+)\s*(?:(?:popcorn|bap(?: rang)?)(?:\s+(?:and|with|va)\s+(?:soft drinks?|drinks?|sodas?|nuoc(?: ngot)?))?\s+)?combos?\b/)?.[1] || 1)
    : 0;
  const budgetPlan = {
    budgetScope: readBudgetScope(noTone),
    cheaper: /\b(re hon|cheaper|more affordable)\b/.test(noTone),
    seatLines: [...quantityText.matchAll(/\b(\d+)\s*(?:(?:ghe|ve|seats?|tickets?)\s+)?(vip(?: prime)?|thuong|regular|standard)\b/g)]
      .map(match => ({ quantity: Number(match[1]), tier: match[2].startsWith('vip') ? 'VIP' : 'STANDARD' })),
    comboQuantity,
    roomType: /\b(imax|laser)\b/i.test(noTone) ? 'IMAX' :
      /\bdolby(?:\s+atmos)?\b/i.test(noTone) ? 'DOLBY' :
      /\bgold(?:\s+class)?\b/i.test(noTone) ? 'GOLD' : null,
    perPerson: perPersonBudget,
    unclearScope: /\b(?:tong|ca nhom|total)\b.*\b(?:hay|or)\b.*\b(?:moi nguoi|per person)\b|\b(?:moi nguoi|per person)\b.*\b(?:hay|or)\b.*\b(?:tong|ca nhom|total)\b/.test(noTone),
    hasBudgetSignal: !isPurePriceInquiry && (hasExplicitBudgetKeyword || hasBudgetAmountWithContext),
    headcount: budgetHeadcount,
    budget: parsedBudget,
    date: dateFilter || null,
    timeSlot: timeFilter || null,
    genre: Array.isArray(matchedGenres) && matchedGenres.length > 0 ? matchedGenres[0] : null,
    seatPref: seatType || null,
  };

  return {
    language,
    isOutOfScopeSemantic,
    movieTitle: matchedMovie ? matchedMovie.title : unmatchedMovieTitle,
    matchedMovie,
    unmatchedMovieTitle,
    movieStatusFilter,
    ordinalMovieIndex,
    ordinalShowtimeIndex,
    movieDetailAspect,
    bookingCode,
    bookingLookupMode,
    ticketChangeType: /(?:muon|can) huy ve.*hoan tien/.test(noTone) ? 'CHECK_TICKET_ELIGIBILITY' : ticketChangeType,
    ticketChangeAction,
    asksSalesLeadPolicy,
    seatAdviceMode,
    monthFilter,
    dateFilter,
    timeFilter,
    format,
    ticketQuantity,
    requireContiguousSeats,
    seatType,
    viewerAge,
    allowedAgeRatings,
    genres: matchedGenres.filter(g => !noTone.includes('khong ' + removeVietnameseTones(g))),
    excludedGenres: matchedGenres.filter(g => noTone.includes('khong ' + removeVietnameseTones(g))),
    audienceGroup,
    promoSubType,
    promoPaymentFilter,
    comboTargetSize,
    concessionSubType,
    cinemaSubQuery,
    cinemaSubQueries,
    roomSubQuery,
    roomNumber,
    policySubType,
    selectedSeatCodes,
    wantsSmartBooking,
    wantsFollowUpBooking,
    isConfirmAction,
    isCancelFlowAction,
    hasExplicitAnaphora,
    isGeneralScopeQuery,
    cinemaLocation,
    maxPrice,
    slotExtremum,
    maxDuration,
    minDuration,
    durationSort,
    budgetPlan,
  };
};

/**
 * Nhận diện Intent chính từ câu hỏi và các Entities đã trích xuất
 */
export const assistantTopic = (message) => {
  const q = removeVietnameseTones(message).replace(/[!?.]+$/g, '').trim();
  if (/\b(?:nguoi dang truc|nguoi truc|nhan vien that|human agent)\b.*\b(?:hay|or)\b.*\b(?:phan mem|tro ly|bot|automated)\b/.test(q)) return 'role';
  if (/\b(?:cai gi|nhung gi|what)\b.*\b(?:ho tro duoc|giup duoc|can you help)\b/.test(q)) return 'help';
  if (/\bwhat (?:can|could) you (?:check|look up|do) for (?:me|us)\b/.test(q)) return 'help';
  if (/\b(?:dang (?:nhan(?: tin)?|chat|noi chuyen) voi ai|who am i (?:speaking|talking|chatting) (?:to|with))\b/.test(q)) return 'identity';
  if (/\b(?:nhung|cac) viec nao\b[^.!?]*\b(?:nho ban|ban giup|ban ho tro)\b/.test(q)) return 'help';
  if (/\b(?:dang (?:nhan|nhan tin|chat|noi chuyen) voi|am i (?:speaking|talking|chatting) (?:to|with))\b/.test(q) &&
      /\b(?:tro ly tu dong|ai|bot|automated assistant)\b/.test(q) &&
      /\b(?:nhan vien|nguoi that|staff|human|person)\b/.test(q)) return 'role';
  if (/^(?:ban|aven) .*chatgpt|^chatgpt .*aven/.test(q)) return 'comparison';
  if (/^(?:ban|aven) (?:(?:co phai )?la |co phai ).*?(?:nhan vien|nguoi that|nguoi hay|bot)|^ban (?:co phai )?la ai (?:khong|hay)|^(?:is there|are you) (?:a )?(?:human|real person|live agent)\b/.test(q)) return 'role';
  if (/^(?:ban la ai|who are you|who am i (?:speaking|talking) (?:to|with)|(?:what should i call you|(?:(?:would|could|can) you tell me )?what you['’]re called))$/.test(q)) return 'identity';
  if (/^(?:ban (?:ten (?:la )?gi)|ten (?:cua )?ban la gi|(?:rap|he thong|cong ty) (?:da )?dat ten (?:cho )?(?:ban|cau|tro ly) la gi|who are you|what is your name)(?: (?:vay|nhi|the|please))?$/.test(q)) return 'name';
  if (/^(?:(?:a|vay|the)[,\s]+)?(?:(?:o day\s+)?(?:ban|aven|cau)\s+(?:co the |biet )?(?:(?:giup|ho tro|lam)\s+(?:(?:minh|toi|tui|khach|duoc)\s+)*(?:nhung\s+)?(?:viec\s+)?gi|co\s+(?:nhung\s+)?(?:chuc nang|kha nang)\s+(?:nao|gi))|(?:what (?:can|do) (?:you|this assistant) (?:do|help|handle|take care of)|how can you help|what are your (?:features|capabilities)))\b/.test(q)) return 'help';
  if (/\b(?:nho (?:ban|aven|tro ly)\s+(?:(?:ho tro|giup)\s+)?(?:o |trong )?(?:nhung )?(?:buoc|khau|viec|phan) (?:nao|gi)|which (?:parts|steps) .*\b(?:can you|could you) (?:help|handle)|what (?:is|are) (?:this assistant|you) (?:able to do|here for))\b/.test(q)) return 'help';
  return null;
};

// Các câu hỏi hướng dẫn không khởi tạo phiên đặt vé hoặc thực hiện giao dịch.
export const startsNewTopic = message => /^(?:(?:minh|toi) )?(?:chuyen chu de|hoi (?:chuyen|viec) khac|doi chu de)\b/.test(removeVietnameseTones(message));

export const dismissesMovie = message => /^(?:thoi |minh |toi )*(?:khong (?:muon )?xem|bo qua) (?:bo )?phim (?:do|nay|ay)(?: nua)?[.! ]*$/.test(removeVietnameseTones(message));

export const missedSeats = message => /ghe.*(?:het mat|het roi|bi dat mat)|(?:tiec|chan).*het ghe|het ghe.*(?:tiec|chan)/.test(removeVietnameseTones(message));

export const requestsBookingInstructions = message => /lan dau.*dat ve|chua (?:tung|biet).*dat ve|chua (?:tung )?di rap.*huong dan|\b(?:huong dan|chi)\s+(?:(?:giup|cho)\s+)?(?:(?:minh|toi|tui)\s+)?(?:cach|cac buoc)\s+dat\s+(?:(?:\d{1,2}|mot|hai|ba|bon|nam|sau|bay|tam)\s+)?ve\b/.test(removeVietnameseTones(message));

export const customerGuidance = (message) => {
  const q = removeVietnameseTones(message);
  if (dismissesMovie(message)) return 'Được nhé, mình bỏ qua phim đó.';
  if (requestsBookingInstructions(message))
    return 'Bạn làm theo ba bước nhé.\n1. Chọn phim và suất ở [lịch chiếu](/theaters).\n2. Chọn ghế còn trống trên sơ đồ.\n3. Kiểm tra ngày giờ, ghế và tổng tiền trước khi xác nhận thanh toán.';
  if (/cuon cuon/.test(q) && /spoil/.test(q)) return 'Bạn thích thể loại nào? Mình sẽ gợi ý theo sở thích và giữ kín tình tiết phim.';
  if (/tu dat ve|xac nhan thanh toan (?:cho|ho)/.test(q) && /cho minh|giup|ho minh/.test(q)) return 'Bạn cần tự kiểm tra đơn và xác nhận thanh toán ở bước cuối. Mình có thể giúp bạn chọn phim và tìm suất phù hợp.';
  if (/phan van|chua biet (?:chon|xem) phim/.test(q) && !/ngan sach|\d|phim .* hay phim/.test(q))
    return 'Hôm nay bạn thích xem thể loại gì, hay muốn mình gợi ý theo tâm trạng?';
  if (missedSeats(q))
    return 'Tiếc quá. Bạn đang xem suất nào để mình kiểm tra xem còn chỗ gần đó không?';
  if (/ghe holding.*la gi/.test(q)) return 'HOLDING nghĩa là ghế đang được giữ tạm trong lúc xử lý đặt vé. Bạn chọn một ghế khác hoặc kiểm tra lại sơ đồ sau nhé.';
  if (/giu ghe|ghe holding/.test(q) && /het han|la gi|chua muon thanh toan/.test(q))
    return 'Chọn ghế trên sơ đồ chưa giữ chỗ cho bạn. Nếu thời gian giữ chỗ đã hết, hãy mở lại sơ đồ. Bạn có thể chọn lại ghế nếu ghế vẫn trống.';
  if (/ghe.*nguoi khac (?:dat|chon)/.test(q))
    return 'Tiếc là ghế đó vừa có người chọn trước. Bạn mở lại sơ đồ để xem ghế còn trống cùng hàng nhé. Nếu đã bị trừ tiền, hãy kiểm tra vé trước khi thanh toán lại.';
  if (/mat (?:ma )?qr/.test(q))
    return 'Bạn mở [Vé của tôi](/my-tickets) và chọn đúng đơn để xem lại mã QR. Nếu vẫn chưa thấy mã, hãy gửi mã đơn cho [CSKH](/support) để được kiểm tra.';
  if (/mat .*trong (?:rap|phong chieu)/.test(q))
    return 'Bạn nhớ phòng chiếu, giờ xem hoặc hàng ghế mình ngồi không? Hãy báo ngay cho nhân viên rạp hoặc [gửi thông tin đồ thất lạc](/support) để nhân viên tìm giúp bạn.';
  if (/(?:tao|gui) (?:phieu ho tro|supportticket)/.test(q))
    return 'Bạn có thể [gửi phiếu hỗ trợ](/support) ngay cả khi chưa đăng nhập. Điền tên, thông tin liên hệ và nội dung cần hỗ trợ, rồi lưu mã phiếu để theo dõi.';
  if (/voucher.*(?:khong (?:su dung|dung) duoc|bao loi)/.test(q))
    return 'Bạn gửi mình tên mã và thông báo khi áp mã nhé. Mình sẽ giúp bạn đối chiếu thời hạn và điều kiện áp dụng.';
  if (/ma giam gia.*(?:su dung|dung the nao)/.test(q))
    return 'Khi đặt vé, bạn nhập mã ở mục ưu đãi và kiểm tra số tiền được giảm trước khi xác nhận thanh toán.';
  if (/dat nham (?:ngay|suat)|hoan tien ve da mua/.test(q))
    return 'Bạn mở đơn trong [Vé của tôi](/my-tickets) để xem điều kiện đổi hoặc hủy của vé đó. Nếu muốn kiểm tra khoản hoàn, [CSKH](/support) có thể đối chiếu giao dịch bằng mã đơn.';
  if (/huong dan.*(?:cach )?dat ve/.test(q))
    return 'Bạn chọn phim và suất ở [lịch chiếu](/theaters), chọn ghế trên sơ đồ rồi kiểm tra tổng tiền trước khi xác nhận thanh toán.';
  if (/truoc khi dat ve.*xac nhan lai/.test(q))
    return 'Trước khi thanh toán, bạn hãy kiểm tra tên phim, ngày giờ, phòng, số ghế và tổng tiền ở bước xác nhận. Bạn muốn mình kiểm tra phần nào?';
  if (/^(?:toi |minh )?(?:muon )?doi sang ghe vip[.!?]*$/.test(q))
    return 'Bạn đang chọn ghế hay đã có vé rồi? Nếu còn ở sơ đồ, bạn có thể bỏ ghế cũ và chọn một ghế VIP còn trống.';
  if (/huy quy trinh dat ve/.test(q))
    return 'Được nhé, mình dừng phần chọn vé ở đây. Các vé bạn đã mua vẫn giữ nguyên.';
  if (/ve mien phi/.test(q) && /\d{3,}/.test(q))
    return 'Mình không thể cấp vé miễn phí theo yêu cầu. Nếu bạn cần đặt cho đoàn đông, [nhân viên rạp](/support) có thể tư vấn theo số lượng.';
  if (/ghe nao.*vi tri.*tot nhat/.test(q))
    return 'Nếu thích nhìn trọn màn hình, bạn thử chọn ghế gần giữa hàng, ở khoảng giữa phòng hoặc lùi vài hàng. Bạn định xem suất nào để mình kiểm tra ghế còn trống?';
  if (/switch to english/.test(q)) return 'Of course. What would you like to know?';
  return null;
};

export const asksVoucherQuota = message => {
  const text = removeVietnameseTones(message);
  return /\b(?:ma|voucher|khuyen mai)\b/.test(text) && /\b(?:luot|han muc)\b/.test(text);
};

export const classifyIntent = (message = '', entities = {}) => {
  const lower = String(message || '').toLowerCase().trim();
  const noTone = normalizeGenZVietnamese(lower);

  if (asksVoucherQuota(message) || /(?:ma giam|voucher|khuyen mai).*\d+\s*%/.test(removeVietnameseTones(message))) return INTENTS.PROMOTION_VOUCHER;
  if (customerGuidance(message) || assistantTopic(message)) return INTENTS.GENERAL_CHAT;
  if (/phong.*am thanh tot nhat|nen chon imax hay gold class/.test(noTone)) return INTENTS.ROOM_INFO;
  if (/hotline|tong hop thong tin .*rap/.test(noTone)) return INTENTS.CINEMA_LOCATION;
  if (/thoi luong duoi \d+ phut|phim giong/.test(noTone)) return INTENTS.MOVIE_RECOMMENDATION;
  if (/dao dien|dien vien|gioi han tuoi|dai bao lau/.test(noTone)) return INTENTS.MOVIE_DETAIL;
  if (entities.requireContiguousSeats && entities.seatType && /gia|bao nhieu tien|how much|price/.test(noTone)) return INTENTS.TICKET_PRICE;
  if (/ghe .*con trong|hang [a-z] con .*ghe/.test(noTone)) return INTENTS.SEAT_AVAILABILITY;
  if (/phim .*chill chill|muon xem phim.*nhe nhang/.test(noTone)) return INTENTS.MOVIE_RECOMMENDATION;
  if (/\b(?:for a date|date night)\b/.test(noTone)) return INTENTS.MOVIE_RECOMMENDATION;
  if (entities.bookingLookupMode) return INTENTS.BOOKING_LOOKUP;
  if (!entities.roomSubQuery && /\b(co gi hay|vui vui)\b/.test(noTone)) return INTENTS.MOVIE_RECOMMENDATION;
  if (/\b(phim (?:do|nay) bao lau|ngan hon)\b/.test(noTone)) return INTENTS.MOVIE_DETAIL;
  if (/\b(cam on nhe|thoi khong dat nua)\b/.test(noTone)) return INTENTS.GENERAL_CHAT;
  if (/\b(gia vip|hom qua ban bao)\b/.test(noTone) || (entities.ticketQuantity && entities.seatType && !entities.wantsSmartBooking && !entities.budgetPlan?.budget && !entities.requireContiguousSeats)) return INTENTS.TICKET_PRICE;
  if (/\b(ghe giua rap)\b/.test(noTone)) return INTENTS.SEAT_AVAILABILITY;
  if (/^con mai\b/.test(noTone)) return INTENTS.SHOWTIME_SEARCH;
  if (/\bvoucher\b/.test(noTone)) return INTENTS.PROMOTION_VOUCHER;
  // 1. Chào hỏi / Tán gẫu cơ bản (hỗ trợ cả viết tắt GenZ: helo, hlo, hi, 2, yo, tks, pp, okela...)
  const isGreetingOnly =
    /^(hi+|hello+|helo+|hlo+|hey+|yo+|alo+|2|xin\s+chao|chao(\s+(ban|bot|shop|rap|ad|admin|em|anh|chi|moi\s+nguoi|b|e|a|c|nha|ne))?|good\s+(morning|afternoon|evening)|oi|e|ey|ban\s+oi|bot\s+oi|ad\s+oi|shop\s+oi|co\s+ai\s+o\s+do\s+khong)[!.,?\s]*$/i.test(
      noTone
    );
  const isPresenceCheck = /^(?:(?:alo+|hi|hey|chao(?: ban)?)[\s,!.]+)?(?:co ai(?: o (?:do|day))? khong|anyone (?:there|here)|are you there)[\s?!.,]*$/i.test(noTone);
  const isThanksOrBye =
    /^(cam\s+on(\s+(ban|bot|ad|admin|shop|nhieu|nha|ne|nhieu\s+nha|nhieu\s+ne)){0,3}|thank(s|\s+you)?(\s+(ad|ban|nha|ne)){0,2}|ok(e|i|ie|ela)?(\s+(cam\s+on|nha|ne|ad|ban)){0,3}|tam\s+biet(\s+(ban|ad|nha|ne)){0,2}|bye+(\s+(nha|ne))?|good\s*bye|hen\s+gap\s+lai)[!.,?\s]*$/i.test(
      noTone
    );
  const isIdentityQuestion =
    /\b(ban\s+la\s+ai|ten\s+ban\s+la\s+gi|ban\s+lam\s+duoc\s+gi|giup\s+gi\s+duoc|ban\s+co\s+the\s+lam\s+gi|ban\s+khoe\s+khong)\b/i.test(
      noTone
    );

  if (isGreetingOnly || isPresenceCheck || isThanksOrBye || isIdentityQuestion) {
    return INTENTS.GENERAL_CHAT;
  }

  // 1b. Phân tích ngữ nghĩa toàn câu ngoài phạm vi rạp chiếu phim (ưu tiên kiểm tra trước mọi từ khóa đơn lẻ)
  if (entities.isOutOfScopeSemantic || detectOutOfScopeSemantics(message)) {
    return INTENTS.OUT_OF_SCOPE;
  }

  // 1c. Chính sách đi trễ, để quên đồ, sự cố không tra cứu được vé, gặp nhân viên hỗ trợ, đồ ăn ngoài, mất mã vé, tài khoản
  if (entities.policySubType) {
    return INTENTS.CUSTOMER_SUPPORT;
  }

  // 1d. Tra cứu đơn đặt vé cá nhân / lịch sử đặt vé / cách xem lại vé vừa đặt ("Mình đặt vé rồi, xem lại kiểu gì?")
  const asksPersonalBooking =
    Boolean(entities.bookingCode) ||
    Boolean(entities.bookingLookupMode) ||
    /\b(ve\s+cua\s+(toi|minh|em|anh|chi)|ve\s+(toi|minh|em|anh|chi)\s+(da\s+|vua\s+|moi\s+)?dat|ve\s+(da|vua|moi)\s+dat|don\s+(dat\s+)?ve\s+(cua\s+)?(toi|minh|em|anh|chi)?|don\s+(toi|minh|em)\s+(da\s+|vua\s+)?dat|lich\s+su\s+dat\s+ve|kiem\s+tra\s+(?:don\s+)?(?:dat\s+)?ve|kiem\s+tra\s+ma\s+(?:dat\s+)?ve|tra\s+cuu\s+(?:ma\s+|don\s+)?(?:dat\s+)?ve|xem\s+thong\s+tin\s+(?:ma\s+)?ve|cho\s+(?:toi|minh|em)\s+kiem\s+tra\s+(?:ma\s+)?ve|check\s+ve|ktra\s+(don\s+)?ve|ma\s+(dat\s+)?ve\s+cua\s+(toi|minh|em)|da\s+dat\s+ve\s+thanh\s+cong|dat\s+ve\s+thanh\s+cong\s+chua|toi\s+da\s+thanh\s+toan\s+chua|minh\s+da\s+thanh\s+toan\s+chua|xem\s+lai\s+ve|tat\s+ca\s+ve\s+cua\s+(toi|minh|em)|(?:dat|mua|book)\s+ve\s+(?:roi|xong).*\b(?:xem(?:\s+lai)?|kiem\s+tra|tra\s+cuu|lay\s+ma|o\s+dau|kieu\s+gi|nhu\s+the\s+nao|the\s+nao)|check\s+(the\s+)?(ticket|booking)\s+i\s+just|check\s+(?:my\s+)?(?:booking|ticket)\s*code|look\s*up\s+(?:booking\s+code|ticket)|my\s+(tickets?|bookings?)|what\s+tickets?\s+have\s+i\s+booked|booked\s+.*\bhow\s+(?:do\s+i\s+|can\s+i\s+|to\s+)?(?:view|check|see)\b)\b/i.test(
      withoutDeferredTicketChange(noTone)
    );

  if (asksPersonalBooking) {
    return INTENTS.BOOKING_LOOKUP;
  }

  // 1e. Yêu cầu đổi / hủy lịch xem vé hoặc hỏi thời gian mở bán vé trước giờ chiếu
  // Phải ưu tiên bắt trước khi chữ "ngày mai" kéo nhầm sang tìm phim!
  if (entities.asksSalesLeadPolicy || entities.ticketChangeType) {
    return INTENTS.BOOKING_GUIDE;
  }

  // 1f. Tư vấn vị trí ghế đẹp / chọn chỗ ngồi xem phim ("Có chỗ nào đẹp để xem không?", "con ghe nao dep ko")
  if (entities.roomSubQuery === 'PHYSICAL_ROOM') return INTENTS.ROOM_INFO;
  if (entities.seatAdviceMode) {
    return INTENTS.SEAT_AVAILABILITY;
  }

  // 1g. Địa chỉ rạp, Giờ mở cửa / đóng cửa & Tiện ích đặc biệt của rạp ("rap co gi dac biet")
  if (
    (entities.cinemaSubQuery && !(entities.cinemaSubQuery === 'AMENITIES' && entities.roomSubQuery)) ||
    (/\b(dia\s+chi|rap\s+(?:nam\s+)?o\s+dau|gui\s+xe|do\s+xe|bai\s+xe|duong\s+di|cum\s+rap|chi\s+nhanh|parking|where\s+is\s+(the\s+)?(cinema|theater)|opening\s+hours)\b/i.test(
      noTone
    ) &&
      !entities.matchedMovie &&
      !/\b(suat\s+chieu|lich\s+chieu|showtimes?)\b/i.test(noTone))
  ) {
    return INTENTS.CINEMA_LOCATION;
  }

  // 1f. Thông tin phòng chiếu (Loại phòng, tổng số phòng, so sánh IMAX Laser vs Dolby Atmos, Gold Class có gì đặc biệt)
  if (entities.roomSubQuery) {
    return INTENTS.ROOM_INFO;
  }

  // 1g. Ưu đãi sinh viên, dùng 2 mã giảm giá cùng lúc, xin mã 100%, hoặc hỏi mã khuyến mãi theo ví VNPAY/MoMo
  if (entities.promoSubType || entities.promoPaymentFilter) {
    return INTENTS.PROMOTION_VOUCHER;
  }

  // 2. Hỗ trợ thanh toán (VNPay, MoMo, chuyển khoản, lỗi trừ tiền, payment failed)
  if (
    /\b(thanh\s+toan|vnpay|momo|zalopay|chuyen\s+khoan|qr\s+code|the\s+ngan\s+hang|atm|visa|tru\s+tien|loi\s+thanh\s+toan|payment\s+failed|payment\s+methods?|charged\s+but)\b/i.test(
      noTone
    ) &&
    !entities.wantsSmartBooking &&
    !/\b(?:chua|khong can|chua can) thanh toan\b/.test(noTone)
  ) {
    return INTENTS.PAYMENT_SUPPORT;
  }

  // 2b. Hỗ trợ khách hàng khác (khiếu nại, phản hồi, góp ý)
  if (/\b(khieu\s+nai|phan\s+hoi|gop\s+y|complaint|feedback)\b/i.test(noTone)) {
    return INTENTS.CUSTOMER_SUPPORT;
  }

  // 2c. Lập gói xem phim theo ngân sách / tối ưu chi phí (Smart Budget Planner)
  if (entities.budgetPlan?.hasBudgetSignal) {
    return INTENTS.BUDGET_PLANNER;
  }
  if (entities.budgetPlan?.cheaper) return INTENTS.BUDGET_PLANNER;
  if (/\b(chenh lech|chenh nhau|them bao nhieu|how much extra|price difference)\b/.test(noTone) && /\b(ghe|vip|regular|standard|seat)\b/.test(noTone)) return INTENTS.TICKET_PRICE;

  if (entities.budgetPlan?.comboQuantity && /\b(ve|tickets?|ghe|seats?)\b/.test(noTone) && /\b(tong|cong|bao nhieu|gia|cost|total|price)\b/.test(noTone)) return INTENTS.TICKET_PRICE;

  // 3. Quy trình đặt vé thông minh / Xin link đặt vé / Chính sách hoàn đổi vé
  if (entities.wantsSmartBooking) {
    return INTENTS.BOOKING_GUIDE;
  }

  if (
    entities.wantsFollowUpBooking ||
    (/\b(link\s+dat\s+ve|duong\s+dan\s+dat\s+ve|cho\s+(toi\s+|minh\s+|em\s+)?link|cach\s+dat\s+ve|huong\s+dan\s+dat\s+ve|lam\s+sao\s+(de\s+)?dat\s+ve|mua\s+ve\s+nhu\s+the\s+nao|hoan\s+ve|doi\s+ve|huy\s+ve|tra\s+ve|how\s+to\s+book|booking\s+link|refund\s+policy|exchange\s+ticket)\b/i.test(
      noTone
    ) &&
      !entities.matchedMovie &&
      !entities.timeFilter &&
      !entities.format)
  ) {
    return INTENTS.BOOKING_GUIDE;
  }

  if (
    /\b(link\s+dat\s+ve|duong\s+dan\s+dat\s+ve|cho\s+(toi\s+|minh\s+|em\s+)?link|hoan\s+ve|doi\s+ve|huy\s+ve|tra\s+ve|booking\s+link|refund|exchange\s+ticket)\b/i.test(
      noTone
    )
  ) {
    return INTENTS.BOOKING_GUIDE;
  }

  // 4. Kiểm tra ghế trống / ghế liền nhau / câu hỏi nối tiếp về ghế ("Thế còn ghế?", "Phim này còn chỗ không?", "Còn ghế A05 và A06 không?")
  if (
    entities.requireContiguousSeats ||
    entities.seatAdviceMode ||
    (Array.isArray(entities.selectedSeatCodes) && entities.selectedSeatCodes.length > 0 && !entities.wantsSmartBooking) ||
    /\b(ghe\s+trong|con\s+ghe|con\s+cho|het\s+ghe|het\s+cho|bao\s+nhieu\s+ghe|may\s+ghe|so\s+do\s+ghe|vi\s+tri\s+ghe|chon\s+ghe|con\s+\d+\s+ghe|(?:the\s+con|vay\s+con|con)\s+(?:ghe|cho(?:\s+ngoi)?|hai\s+ghe\s+do|2\s+ghe\s+do)|ghe\s+(?:thi\s+sao|the\s+nao|con\s+khong)|(?:are\s+)?(?:those\s+|the\s+)?seats?\s+(?:still\s+)?(?:available|free)|how\s+many\s+seats?|seats?\s+(?:are\s+)?available|available\s+seats?|empty\s+seats?|seat\s+map|what\s+about\s+seats?)\b/i.test(
      noTone
    )
  ) {
    return INTENTS.SEAT_AVAILABILITY;
  }

  // 5. Combo bắp nước (ưu tiên bắt trước TICKET_PRICE để "combo cho 2 người giá bao nhiêu" không nhảy sang TICKET_PRICE)
  if (/\b(bap\s+rang|bap\s+nuoc|bong\s+ngo|combo|combos|popcorn|nuoc\s+ngot|pepsi|coca|snacks?|mua\s+bap)\b/i.test(noTone)) {
    return INTENTS.CONCESSION_COMBO;
  }

  // 6. Hỏi giá vé / giá ghế / tính tiền N vé / "How much?"
  const asksAboutPrice =
    /\b(gia\s+(?:ve|ghe|cho(?:\s+ngoi)?)|(?:ve|ghe|cho(?:\s+ngoi)?)\s+bao\s+nhieu|bao\s+nhieu\s+tien|may\s+tien|bang\s+gia|tinh\s+tien|het\s+bao\s+nhieu|gia\s+sao|(?:ghe|cho)\s+(?:vip|thuong|sweetbox|doi|standard|couple)\b.*\b(?:bao\s+nhieu|gia)|(?:ticket|seat)\s+prices?|how\s+much(?:\s+(?:is|are|for|will\s+it\s+be|does\s+it\s+cost))?)\b/i.test(
      noTone
    ) ||
    /^(?:bao\s+nhieu(?:\s+tien)?|gia\s+nhieu|how\s+much)[!.,?\s]*$/i.test(noTone) ||
    ((entities.ticketQuantity !== null || entities.seatType !== null) && /\b(bao\s+nhieu|tien|gia|how\s+much|price|cost)\b/i.test(noTone));

  if (
    asksAboutPrice &&
    !/\b(nhung\s+suat\s+chieu\s+nao|co\s+suat\s+nao|lich\s+chieu|what\s+showtimes?)\b/i.test(noTone)
  ) {
    return INTENTS.TICKET_PRICE;
  }

  // 7. Khuyến mãi / Voucher
  if (
    /\b(voucher|vouchers|khuyen\s+mai|ma\s+giam\s+gia|uu\s+dai|giam\s+gia|code\s+giam|promotion|promotions|promo\s+codes?|discounts?|deals?)\b/i.test(
      noTone
    ) &&
    !entities.matchedMovie &&
    !entities.format
  ) {
    return INTENTS.PROMOTION_VOUCHER;
  }

  // 9. Suất chiếu 3D chuyên biệt
  if (entities.format === '3D') {
    return INTENTS.SHOWTIME_3D;
  }

  // 10. Câu hỏi RIÊNG về 1 bộ phim cụ thể (tư vấn riêng 1 phim "tư vấn cho tôi phim Dune", thời lượng, độ tuổi, đạo diễn, nội dung)
  // Ưu tiên bắt TRƯỚC MOVIE_RECOMMENDATION để không đổ danh sách nhiều phim khi khách chỉ hỏi đích danh 1 phim!
  const asksSpecificMovieQuestion =
    (entities.matchedMovie || entities.unmatchedMovieTitle || entities.ordinalMovieIndex !== null) &&
    (Boolean(entities.movieDetailAspect) ||
      /\b(noi\s+dung|cot\s+truyen|ke\s+ve|thoi\s+luong|dai\s+bao\s+nhieu|may\s+phut|dao\s+dien|dien\s+vien|the\s+loai\s+gi|may\s+tuoi|danh\s+gia|review|chi\s+tiet|tu\s+van|gioi\s+thieu|sao|the\s+nao|plot|synopsis|story|about|duration|director|cast|age\s+rating)\b/i.test(
        noTone
      )) &&
    !/\b(suat\s+chieu|lich\s+chieu|may\s+gio\s+chieu|co\s+suat\s+nao|showtimes?)\b/i.test(noTone);

  if (asksSpecificMovieQuestion) {
    return INTENTS.MOVIE_DETAIL;
  }

  // 11. Tư vấn / Gợi ý phim CHUNG (theo độ tuổi, trẻ em, thể loại, thời lượng, đối tượng gia đình/bạn bè/người yêu, nên xem phim gì)
  if (
    !entities.matchedMovie &&
    (entities.viewerAge !== null ||
      entities.genres.length > 0 ||
      entities.audienceGroup !== null ||
      entities.maxDuration !== null ||
      entities.minDuration !== null ||
      entities.durationSort !== null ||
      /\b(goi\s+y|tu\s+van|nen\s+xem\s+phim\s+(gi|nao)|co\s+phim\s+(gi|nao)\s+hay|phim\s+nao\s+hay|top\s+phim|phim\s+hot|phim\s+dang\s+xem|phim\s+cho\s+tre|phim\s+gia\s+dinh|phim\s+phu\s+hop|what\s+movies?\s+should\s+i\s+watch|recommend\s+a\s+movie|any\s+good\s+movies?|good\s+movies?\s+to\s+watch|best\s+movies?)\b/i.test(
        noTone
      ))
  ) {
    return INTENTS.MOVIE_RECOMMENDATION;
  }

  // 12. Nếu hỏi rõ "các bộ phim đang chiếu / sắp chiếu" hoặc hỏi phim theo tháng ("tháng 12 có phim gì")
  if (
    (entities.movieStatusFilter || entities.monthFilter) &&
    !entities.matchedMovie &&
    !entities.unmatchedMovieTitle &&
    !entities.format &&
    !entities.timeFilter &&
    !entities.slotExtremum
  ) {
    return INTENTS.MOVIE_SEARCH;
  }

  // 13. Tìm kiếm suất chiếu / lịch chiếu (bao gồm tham chiếu "phim thứ hai chiếu lúc mấy giờ?", "suất thứ ba", "suất muộn nhất", "suất sớm nhất")
  if (
    entities.matchedMovie ||
    entities.unmatchedMovieTitle ||
    entities.ordinalMovieIndex !== null ||
    entities.ordinalShowtimeIndex !== null ||
    entities.slotExtremum ||
    entities.format ||
    entities.timeFilter ||
    /\b(suat\s+chieu|lich\s+chieu|may\s+gio\s+chieu|chieu\s+luc\s+nao|chieu\s+(?:luc\s+)?may\s+gio|co\s+suat\s+nao|con\s+suat|con\s+chieu|may\s+gio|showtimes?|schedule|what\s+time\s+is\s+.*showing)\b/i.test(
      noTone
    )
  ) {
    if (
      entities.dateFilter &&
      !entities.matchedMovie &&
      !entities.unmatchedMovieTitle &&
      !entities.format &&
      (!entities.timeFilter ||
        entities.timeFilter.type === 'PERIOD' ||
        /\b(what\s+movies?\s+are\s+showing|which\s+movies?\s+are\s+showing)\b/i.test(noTone)) &&
      /\b(co\s+(?:nhung\s+|cac\s+)?(?:bo\s+)?phim\s+(?:gi|nao)|chieu\s+(?:nhung\s+|cac\s+)?(?:bo\s+)?phim\s+(?:gi|nao)|nhung\s+(?:bo\s+)?phim\s+nao|phim\s+nao\s+dang\s+chieu|(?:what|which)\s+(?:movies?|films?)\s+(?:are\s+showing|can\s+i\s+watch))\b/i.test(
        noTone
      ) &&
      !/\b(may\s+gio|suat\s+chieu|lich\s+chieu|what\s+time|showtimes?)\b/i.test(noTone)
    ) {
      return INTENTS.MOVIE_SEARCH;
    }
    return INTENTS.SHOWTIME_SEARCH;
  }

  // 14. Tìm kiếm danh sách phim đang chiếu (VD: "Ngày mai có phim gì?", "What movies are showing?")
  if (
    entities.dateFilter ||
    /\b(co\s+phim\s+gi|phim\s+gi\s+dang\s+chieu|danh\s+sach\s+phim|phim\s+dang\s+chieu|phim\s+sap\s+chieu|phim\s+moi|chieu\s+gi|cac\s+bo\s+phim|what\s+movies?\s+are\s+showing|movies?\s+showing)\b/i.test(
      noTone
    )
  ) {
    return INTENTS.MOVIE_SEARCH;
  }

  // 15. Nếu câu hỏi chỉ có hỏi giá chung chung
  if (asksAboutPrice) {
    return INTENTS.TICKET_PRICE;
  }

  return INTENTS.UNKNOWN;
};

/**
 * Kết hợp ngữ cảnh hội thoại nhiều lượt (Multi-turn Context Resolution).
 * Phân biệt nghiêm ngặt giữa CÂU HỎI CHUNG (General Scope -> KHÔNG kế thừa phim cũ)
 * và CÂU HỎI NỐI TIẾP / CÂU HỎI RIÊNG (Follow-up / Anaphora -> kế thừa đúng phim đang trao đổi).
 */
export const resolveMultiTurnContext = (
  currentMessage = '',
  currentIntent = INTENTS.UNKNOWN,
  currentEntities = {},
  safeHistory = [],
  availableMovies = [],
  nowDate = new Date(),
  sessionContext = null,
  verifiedPageContext = null
) => {
  const resolved = {
    ...currentEntities,
    inheritedFromContext: false,
    contextShowtimeId: null,
    contextTime: null,
    contextRoom: null,
    resolvedFromPageContext: null,
  };
  const changesSlot = Boolean(resolved.dateFilter || resolved.timeFilter || resolved.format || resolved.cinemaLocation);

  if (currentIntent === INTENTS.OUT_OF_SCOPE || currentIntent === INTENTS.GENERAL_CHAT) {
    return { intent: currentIntent, entities: resolved };
  }

  const noTone = normalizeGenZVietnamese(currentMessage || '');
  const hasHistory = Array.isArray(safeHistory) && safeHistory.length > 0;
  const hasSession = sessionContext && typeof sessionContext === 'object';
  const hasPageContext = Boolean(
    verifiedPageContext &&
      typeof verifiedPageContext === 'object' &&
      verifiedPageContext.page &&
      verifiedPageContext.page !== 'other'
  );

  // Giữ ngôn ngữ hội thoại khi tin nhắn quá ngắn không rõ ngôn ngữ (VD: "19:30", "E5, E6")
  if (
    sessionContext?.activeLanguage &&
    /^(?:\d{1,2}[:h]\d{2}|[a-h]\d{1,2}(?:\s*,\s*[a-h]\d{1,2})*|\d{1,2})$/i.test(currentMessage.trim())
  ) {
    resolved.language = sessionContext.activeLanguage;
  }

  if (!hasHistory && !hasSession && !hasPageContext) {
    if (resolved.seatAdviceMode === 'AMBIGUOUS_PLACE_OR_SEAT') {
      resolved.seatAdviceMode = 'CLARIFY_SEAT_ADVICE';
    }
    return { intent: currentIntent, entities: resolved };
  }

  const shortQuery = noTone.replace(/[?!.]+$/, '').trim();
  const movieRef = /^(?:phim (?:do|ay|nay) (?:thi sao|the nao)|cai (?:do|kia|ay))$/.test(shortQuery);
  const availability = /^(?:con|con cho|con ghe) (?:khong|ko|k)$/.test(shortQuery);
  const change = /^(?:doi|chuyen) (?:di|nhe|nha)$/.test(shortQuery);
  const movie = availableMovies.find(m => String(m._id) === String(verifiedPageContext?.movieId || sessionContext?.activeMovieId));
  if ((movieRef && !movie) || availability || change) {
    const movieIds = sessionContext?.lastMovieIds || [];
    const titles = movieIds.map(id => availableMovies.find(m => String(m._id) === String(id))?.title).filter(Boolean);
    const times = movie?.showtimes || [];
    const chosen = times.find(st => st.showtimeId === (verifiedPageContext?.showtimeId || sessionContext?.activeShowtimeId));
    if (availability && (chosen || times.length === 1)) {
      resolved.matchedMovie = movie;
      resolved.contextShowtimeId = (chosen || times[0]).showtimeId;
      return {intent:INTENTS.SEAT_AVAILABILITY,entities:resolved};
    }
    if (availability && movie && times.length) {
      const options = times.slice(0,3).map(st => st.time + ' ngày ' + st.date).join(', ');
      resolved.clarification = movie.title + ' có suất ' + options + '. Bạn muốn kiểm tra ghế cho suất nào?';
    } else if (change) {
      resolved.clarification = chosen ? 'Với suất ' + chosen.time + ' của ' + movie.title + ', bạn muốn đổi suất hay đổi hạng ghế?' : 'Bạn muốn đổi phim, suất chiếu hay hạng ghế?';
    } else {
      resolved.clarification = titles.length > 0 && titles.length <= 3 ? 'Bạn muốn hỏi về phim nào: ' + titles.join(' hay ') + '?' : availability && movie ? 'Mình chưa thấy suất mở bán cho ' + movie.title + '.' : availability ? 'Bạn muốn kiểm tra ghế cho phim hoặc suất nào?' : 'Bạn muốn hỏi về phim nào nhỉ?';
    }
    return {intent:INTENTS.MOVIE_DETAIL,entities:resolved};
  }
  // 1. Giải quyết tham chiếu phim theo số thứ tự ("phim thứ hai chiếu lúc mấy giờ?", "cái đầu tiên", "thứ ba")
  let resolvedFromMovieList = false;
  if (!resolved.matchedMovie && resolved.ordinalMovieIndex !== null) {
    let candidateMovieIds = Array.isArray(sessionContext?.lastMovieIds)
      ? sessionContext.lastMovieIds.map(String)
      : [];

    if (candidateMovieIds.length === 0 && hasHistory) {
      for (let i = safeHistory.length - 1; i >= 0; i--) {
        const turn = safeHistory[i];
        if (turn?.sender === 'bot' && Array.isArray(turn.movieCards) && turn.movieCards.length > 0) {
          candidateMovieIds = turn.movieCards.map((mc) => String(mc.movieId || '')).filter(Boolean);
          break;
        }
      }
    }

    if (resolved.ordinalMovieIndex >= candidateMovieIds.length && hasSession) {
      resolved.clarification = 'Mình chưa có phim ở vị trí đó trong danh sách vừa gợi ý. Bạn muốn xem thêm lựa chọn nào?';
      return {intent:INTENTS.MOVIE_DETAIL, entities:resolved};
    }
    if (candidateMovieIds.length > 0) {
      const targetIdx =
        resolved.ordinalMovieIndex === -1
          ? candidateMovieIds.length - 1
          : resolved.ordinalMovieIndex;
      const targetId = candidateMovieIds[targetIdx];
      const foundMovie = availableMovies.find((m) => String(m._id) === String(targetId));
      if (foundMovie) {
        resolved.matchedMovie = foundMovie;
        resolved.movieTitle = foundMovie.title;
        resolved.inheritedFromContext = true;
        resolvedFromMovieList = true;
      }
    }
  }

  // Khi khách chọn phim thứ N từ danh sách phim của lượt trước ("Tối nay có phim gì?" -> "Phim thứ hai chiếu lúc mấy giờ?"),
  // giữ nguyên bộ lọc ngày/buổi của danh sách đó nếu khách chưa chỉ định ngày mới!
  if (resolvedFromMovieList && hasSession) {
    if (!resolved.dateFilter && sessionContext.lastListDateFilter?.dateKey) {
      resolved.dateFilter = sessionContext.lastListDateFilter;
    }
    if (!resolved.timeFilter && sessionContext.lastListTimeFilter && typeof sessionContext.lastListTimeFilter === 'object') {
      resolved.timeFilter = sessionContext.lastListTimeFilter;
    }
  }

  // 2. Nếu câu hiện tại rõ ràng là CÂU HỎI CHUNG toàn rạp (VD: "suất chiếu phim ngày mai",
  // "Tối nay còn 2 ghế cạnh nhau không?", "đặt vé phim", "các phim sắp chiếu", "bảng giá vé IMAX")
  // -> TUYỆT ĐỐI KHÔNG kế thừa bộ phim hay suất chiếu đơn lẻ từ lịch sử trước đó!
  if (resolved.isGeneralScopeQuery) {
    return { intent: currentIntent, entities: resolved };
  }

  // 2b. Ưu tiên phân giải theo ngữ cảnh trang hiện tại (pageContext đã xác thực DB) TRƯỚC trí nhớ hội thoại
  // khi người dùng dùng đại từ chỉ định ("phim này", "suất này", "vé này", "this movie") hoặc câu hỏi khuyết chủ ngữ trên trang đó.
  const hasProximalPagePronoun =
    /\b(phim\s+nay|bo\s+phim\s+nay|suat\s+(?:chieu\s+)?nay|phong\s+(?:chieu\s+)?nay|ve\s+nay|don\s+(?:dat\s+ve\s+)?nay|this\s+(?:movie|film|showtime|screening|room|ticket|booking|order))\b/i.test(
      noTone
    );

  if (hasPageContext) {
    if (verifiedPageContext.page === 'my-bookings') {
      if (resolved.ticketChangeType) {
        resolved.ticketChangeType = 'CHECK_TICKET_ELIGIBILITY';
        resolved.resolvedFromPageContext = 'my-bookings';
      } else if (
        /\b(ve\s+nay|don\s+(?:dat\s+ve\s+)?nay|this\s+(?:ticket|booking|order))\b/i.test(noTone)
      ) {
        resolved.bookingLookupMode = resolved.bookingLookupMode || 'NEAREST_UPCOMING';
        resolved.resolvedFromPageContext = 'my-bookings';
        currentIntent = INTENTS.BOOKING_LOOKUP;
      }
    } else if (
      verifiedPageContext.page === 'seat-selection' &&
      verifiedPageContext.movie &&
      verifiedPageContext.showtime &&
      !resolved.matchedMovie &&
      !resolved.unmatchedMovieTitle &&
      resolved.ordinalMovieIndex === null &&
      resolved.ordinalShowtimeIndex === null
    ) {
      const seatPageApplicable =
        hasProximalPagePronoun ||
        Boolean(resolved.seatAdviceMode) ||
        [
          INTENTS.SEAT_AVAILABILITY,
          INTENTS.PAYMENT_SUPPORT,
          INTENTS.TICKET_PRICE,
          INTENTS.SHOWTIME_SEARCH,
          INTENTS.BOOKING_GUIDE,
          INTENTS.MOVIE_DETAIL,
          INTENTS.ROOM_INFO,
        ].includes(currentIntent);

      if (seatPageApplicable) {
        resolved.matchedMovie = verifiedPageContext.movie;
        resolved.movieTitle = verifiedPageContext.movie.title;
        resolved.inheritedFromContext = true;
        if (!changesSlot) {
          resolved.contextShowtimeId = String(verifiedPageContext.showtime.showtimeId);
          resolved.contextTime = verifiedPageContext.showtime.time || null;
          resolved.contextRoom = verifiedPageContext.showtime.roomName || null;
          resolved.resolvedFromPageContext = 'seat-selection';
        }
        if (resolved.seatAdviceMode === 'AMBIGUOUS_PLACE_OR_SEAT') {
          resolved.seatAdviceMode = 'SEAT_ADVICE';
        }
      }
    } else if (
      verifiedPageContext.page === 'movie-detail' &&
      verifiedPageContext.movie &&
      !resolved.matchedMovie &&
      !resolved.unmatchedMovieTitle &&
      resolved.ordinalMovieIndex === null
    ) {
      const moviePageApplicable =
        hasProximalPagePronoun ||
        Boolean(resolved.movieDetailAspect) ||
        Boolean(resolved.asksSalesLeadPolicy) ||
        [
          INTENTS.SHOWTIME_SEARCH,
          INTENTS.SHOWTIME_3D,
          INTENTS.MOVIE_DETAIL,
          INTENTS.TICKET_PRICE,
          INTENTS.SEAT_AVAILABILITY,
          INTENTS.BOOKING_GUIDE,
        ].includes(currentIntent) ||
        (currentIntent === INTENTS.UNKNOWN && Boolean(resolved.hasExplicitAnaphora));

      if (moviePageApplicable && (hasProximalPagePronoun || !sessionContext?.activeMovieId)) {
        resolved.matchedMovie = verifiedPageContext.movie;
        resolved.movieTitle = verifiedPageContext.movie.title;
        resolved.inheritedFromContext = true;
        resolved.resolvedFromPageContext = 'movie-detail';
      }
    }
  }

  // 3. Lấy ngữ cảnh từ sessionContext (ưu tiên cao nhất) rồi bổ sung an toàn từ safeHistory
  let histMovie = null;
  let histDateFilter = null;
  let histTimeFilter = null;
  let histFormat = null;
  let histShowtimeId = null;
  let histExactTime = null;
  let histRoom = null;
  let histCinemaLocation = null;

  if (hasSession) {
    if (sessionContext.activeMovieId) {
      histMovie =
        availableMovies.find((m) => String(m._id) === String(sessionContext.activeMovieId)) || null;
    } else if (sessionContext.bookingFlow?.active && sessionContext.bookingFlow.movieId) {
      histMovie =
        availableMovies.find((m) => String(m._id) === String(sessionContext.bookingFlow.movieId)) || null;
    }
    if (sessionContext.activeDateFilter && (sessionContext.activeDateFilter.dateKey || sessionContext.activeDateFilter.startDateKey)) {
      histDateFilter = sessionContext.activeDateFilter;
    }
    if (sessionContext.activeTimeFilter && typeof sessionContext.activeTimeFilter === 'object') {
      histTimeFilter = sessionContext.activeTimeFilter;
    }
    if (sessionContext.activeFormat) {
      histFormat = String(sessionContext.activeFormat);
    }
    if (sessionContext.activeShowtimeId) {
      histShowtimeId = String(sessionContext.activeShowtimeId);
    } else if (sessionContext.bookingFlow?.active && sessionContext.bookingFlow.showtimeId) {
      histShowtimeId = String(sessionContext.bookingFlow.showtimeId);
    }
    if (sessionContext.activeCinema) {
      histCinemaLocation = String(sessionContext.activeCinema);
    }
  }

  // Chỉ quét ngược safeHistory khi caller không truyền sessionContext hoặc để lấy showtimeId đơn lẻ
  // TUYỆT ĐỐI KHÔNG quét text của bot khi bot vừa trả về danh sách nhiều phim (tránh bắt nhầm Mufasa/Dune từ danh sách!)
  if (hasHistory && (!hasSession || !histMovie || !histShowtimeId)) {
    for (let i = safeHistory.length - 1; i >= 0; i--) {
      const turn = safeHistory[i];
      if (!turn || !turn.text) continue;

      const isMultiMovieBotTurn =
        turn.sender === 'bot' &&
        ((Array.isArray(turn.movieCards) && turn.movieCards.length > 1) ||
          /1\.\s*(?:🎬|🎞️)[\s\S]*2\.\s*(?:🎬|🎞️)/.test(turn.text));

      if (isMultiMovieBotTurn) {
        // Nếu lượt bot gần nhất là danh sách nhiều phim thì dừng, không lấy bừa 1 phim trong danh sách
        break;
      }

      if (turn.sender === 'bot' && turn.movieCard) {
        if (!histShowtimeId && turn.movieCard.showtimeId) {
          histShowtimeId = String(turn.movieCard.showtimeId);
        }
        if (!histMovie && turn.movieCard.movieId) {
          histMovie =
            availableMovies.find((m) => String(m._id) === String(turn.movieCard.movieId)) || null;
        }
        if (!histMovie && turn.movieCard.title) {
          histMovie = matchMovieFromText(turn.movieCard.title, availableMovies);
        }
      }

      if (turn.sender === 'bot' && !histShowtimeId) {
        const allLinks = [...turn.text.matchAll(/\/booking\/seat\/([a-fA-F0-9]{24})/g)];
        if (allLinks.length === 1) {
          histShowtimeId = allLinks[0][1];
        }
      }

      if (turn.sender === 'user') {
        const turnNoTone = normalizeGenZVietnamese(turn.text);
        const userMatchedMovie =
          matchMovieFromText(turn.text, availableMovies) ||
          matchMovieFromText(turnNoTone, availableMovies);

        // Nếu người dùng ở lượt trước hỏi câu hỏi chung (danh sách phim / tất cả các phim) mà không nêu tên phim -> dừng kế thừa
        if (
          !userMatchedMovie &&
          /\b(tat\s+ca|toan\s+bo|(cac|nhung)\s+(bo\s+)?phim|danh\s+sach\s+phim|phim\s+(dang|sap)\s+chieu|phim\s+(gi|nao))\b/i.test(
            turnNoTone
          )
        ) {
          break;
        }

        if (!histMovie && userMatchedMovie) {
          histMovie = userMatchedMovie;
        }
        if (!histDateFilter) {
          const df = parseVietnameseDateFromText(turn.text, nowDate);
          if (df) histDateFilter = df;
        }
        if (!histTimeFilter) {
          const tf = parseTimeFilterFromText(turn.text);
          if (tf) histTimeFilter = tf;
        }
        if (!histFormat) {
          if (/\b(3d|reald\s*3d)\b/i.test(turnNoTone)) histFormat = '3D';
          else if (/\bimax\b/i.test(turnNoTone)) histFormat = 'IMAX';
          else if (/\bgold\s*class\b/i.test(turnNoTone)) histFormat = 'GOLD_CLASS';
          else if (/\b2d\b/i.test(turnNoTone)) histFormat = '2D';
        }
      }
    }
  }

  const changedMovie = resolved.matchedMovie && histMovie &&
    String(resolved.matchedMovie._id) !== String(histMovie._id);
  if (changedMovie || resolved.unmatchedMovieTitle) {
    histDateFilter = null;
    histTimeFilter = null;
    histFormat = null;
    histCinemaLocation = null;
    histShowtimeId = null;
  }
  if (histShowtimeId && !changesSlot) {
    const slot = (histMovie?.showtimes || []).find((showtime) => String(showtime.showtimeId) === histShowtimeId);
    histShowtimeId = slot ? histShowtimeId : null;
    histExactTime = slot?.time || null;
    histRoom = slot?.roomName || null;
  } else {
    histShowtimeId = null;
  }

  if (histMovie && (changesSlot || resolved.correctedTurn) &&
      [INTENTS.UNKNOWN, INTENTS.SHOWTIME_SEARCH].includes(currentIntent) &&
      [INTENTS.SHOWTIME_SEARCH, INTENTS.TICKET_PRICE, INTENTS.SEAT_AVAILABILITY].includes(sessionContext?.activeIntent) &&
      /^(?:(?:con|the|what about|how about|and|instead)\s+)?(?:toi|ngay|sang|chieu|mai|hom|cuoi|tomorrow|tonight|today|on|at|imax|dolby|gold|\d)\b/i.test(noTone) &&
      noTone.split(/\s+/).length <= 8) {
    currentIntent = sessionContext.activeIntent;
  }

  const isFollowUpIntent = [
    INTENTS.SHOWTIME_3D,
    INTENTS.SHOWTIME_SEARCH,
    INTENTS.TICKET_PRICE,
    INTENTS.SEAT_AVAILABILITY,
    INTENTS.BOOKING_GUIDE,
    INTENTS.MOVIE_DETAIL,
  ].includes(currentIntent);

  const hasAnaphoraReference =
    Boolean(resolved.hasExplicitAnaphora) ||
    /\b(bao\s+nhieu\s+tien|gia\s+ve|may\s+gio|noi\s+dung|thoi\s+luong|may\s+ve|how\s+many\s+seats|booking\s+link)\b/i.test(
      noTone
    );

  // Khi khách hỏi riêng suất chiếu theo giờ chính xác ("Còn 4 ghế liền nhau cho suất 21:15 không?") mà lịch sử không có phim khớp giờ đó thì không ép phim cũ
  const exactTimeConflictsWithHistMovie =
    resolved.timeFilter?.type === 'EXACT' &&
    histMovie &&
    Array.isArray(histMovie.showtimes) &&
    histMovie.showtimes.length > 0 &&
    !histMovie.showtimes.some((st) => st.time === resolved.timeFilter.exactTime);

  if (
    !resolved.matchedMovie &&
    !resolved.unmatchedMovieTitle &&
    histMovie &&
    !exactTimeConflictsWithHistMovie &&
    (isFollowUpIntent || hasAnaphoraReference) &&
    currentIntent !== INTENTS.MOVIE_SEARCH
  ) {
    resolved.matchedMovie = histMovie;
    resolved.movieTitle = histMovie.title;
    resolved.inheritedFromContext = true;
  }

  if (
    !resolved.dateFilter &&
    histDateFilter &&
    (isFollowUpIntent || hasAnaphoraReference) &&
    currentIntent !== INTENTS.MOVIE_SEARCH
  ) {
    resolved.dateFilter = histDateFilter;
    resolved.inheritedFromContext = true;
  }

  if (
    !resolved.cinemaLocation &&
    histCinemaLocation &&
    (isFollowUpIntent || hasAnaphoraReference)
  ) {
    resolved.cinemaLocation = histCinemaLocation;
  }

  if (
    !resolved.format &&
    histFormat &&
    [INTENTS.TICKET_PRICE, INTENTS.SEAT_AVAILABILITY, INTENTS.BOOKING_GUIDE].includes(currentIntent)
  ) {
    resolved.format = histFormat;
    resolved.inheritedFromContext = true;
  }

  if (
    !resolved.timeFilter &&
    !changesSlot &&
    histTimeFilter &&
    [INTENTS.TICKET_PRICE, INTENTS.SEAT_AVAILABILITY, INTENTS.BOOKING_GUIDE].includes(currentIntent)
  ) {
    resolved.timeFilter = histTimeFilter;
    resolved.inheritedFromContext = true;
  }

  // Giải quyết tham chiếu suất chiếu theo số thứ tự ("Suất thứ ba", "Suất đầu tiên")
  if (resolved.ordinalShowtimeIndex !== null) {
    const targetMovieObj = resolved.matchedMovie || histMovie || null;
    let candidateShowtimeIds = !changesSlot && !changedMovie && Array.isArray(sessionContext?.lastShowtimeIds)
      ? sessionContext.lastShowtimeIds.map(String)
      : [];

    if (candidateShowtimeIds.length === 0 && targetMovieObj && Array.isArray(targetMovieObj.showtimes)) {
      const activeDf = resolved.dateFilter || histDateFilter || null;
      const slots = activeDf?.dateKey
        ? targetMovieObj.showtimes.filter((s) => s.dateKey === activeDf.dateKey)
        : targetMovieObj.showtimes;
      candidateShowtimeIds = slots.map((s) => String(s.showtimeId || s._id || '')).filter(Boolean);
    }

    if (candidateShowtimeIds.length > 0) {
      const stIdx =
        resolved.ordinalShowtimeIndex === -1
          ? candidateShowtimeIds.length - 1
          : resolved.ordinalShowtimeIndex;
      const pickedStId = candidateShowtimeIds[stIdx];
      const matchedSlotObj = (targetMovieObj?.showtimes || []).find(
        (s) => String(s.showtimeId) === String(pickedStId)
      );
      if (matchedSlotObj) {
        resolved.contextShowtimeId = pickedStId;
        resolved.selectedByOrdinalShowtime = true;
        resolved.inheritedFromContext = true;
        if (!resolved.matchedMovie && targetMovieObj) {
          resolved.matchedMovie = targetMovieObj;
          resolved.movieTitle = targetMovieObj.title;
        }
        resolved.contextTime = matchedSlotObj.time;
        resolved.contextRoom = matchedSlotObj.roomName;
      }
    }
  }

  // Chỉ giữ contextShowtimeId từ lượt trước khi cùng bộ phim (hoặc khách chưa chọn suất thứ N mới)
  if (
    !resolved.contextShowtimeId &&
    histShowtimeId &&
    !currentEntities.dateFilter &&
    (!resolved.matchedMovie ||
      !histMovie ||
      String(resolved.matchedMovie._id) === String(histMovie._id))
  ) {
    resolved.contextShowtimeId = histShowtimeId;
    resolved.contextTime = histExactTime;
    resolved.contextRoom = histRoom;
  }

  // Kế thừa số lượng vé / hạng ghế vừa tư vấn khi hỏi nối tiếp ("How much?", "Can I book those?")
  if (
    currentIntent === INTENTS.TICKET_PRICE &&
    !resolved.ticketQuantity &&
    hasSession &&
    Number(sessionContext.lastTicketQuantity) > 0
  ) {
    resolved.ticketQuantity = Number(sessionContext.lastTicketQuantity);
    resolved.inheritedFromContext = true;
  }
  if (
    currentIntent === INTENTS.TICKET_PRICE &&
    !resolved.seatType &&
    hasSession &&
    sessionContext.lastSuggestedSeatType
  ) {
    resolved.seatType = sessionContext.lastSuggestedSeatType;
  }
  if (
    currentIntent === INTENTS.BOOKING_GUIDE &&
    resolved.wantsFollowUpBooking &&
    hasSession &&
    Array.isArray(sessionContext.lastSuggestedSeats) &&
    sessionContext.lastSuggestedSeats.length > 0
  ) {
    resolved.suggestedSeatsFromContext = sessionContext.lastSuggestedSeats;
    if (!resolved.ticketQuantity) {
      resolved.ticketQuantity = sessionContext.lastSuggestedSeats.length;
    }
  }

  // Xử lý câu "Có chỗ nào đẹp để xem không?" dựa trên ngữ cảnh hội thoại (Mục IV.1):
  // - Đã có ngữ cảnh phim / suất chiếu / danh sách phim / chọn ghế -> tư vấn vị trí ghế đẹp thực tế.
  // - Chưa có ngữ cảnh -> đánh dấu CLARIFY_SEAT_ADVICE để hỏi làm rõ.
  if (resolved.seatAdviceMode === 'AMBIGUOUS_PLACE_OR_SEAT') {
    const hasViewingContext = Boolean(
      resolved.matchedMovie ||
        resolved.contextShowtimeId ||
        histMovie ||
        histShowtimeId ||
        sessionContext?.bookingFlow?.active ||
        (Array.isArray(sessionContext?.lastMovieIds) && sessionContext.lastMovieIds.length > 0) ||
        safeHistory.some((h) =>
          /\b(phim|suat|chieu|ghe|ve|imax|dolby|gold\s*class|seat|movie|showtime)\b/i.test(
            removeVietnameseTones(h.text || '')
          )
        )
    );
    resolved.seatAdviceMode = hasViewingContext ? 'SEAT_ADVICE' : 'CLARIFY_SEAT_ADVICE';
  }

  let finalIntent = currentIntent;
  if (finalIntent === INTENTS.UNKNOWN && resolved.matchedMovie) {
    if (resolved.format === '3D') finalIntent = INTENTS.SHOWTIME_3D;
    else if (resolved.ticketQuantity) finalIntent = INTENTS.TICKET_PRICE;
    else if (resolved.movieDetailAspect || /\b(noi\s+dung|cot\s+truyen|dien\s+vien|dao\s+dien|thoi\s+luong)\b/i.test(noTone)) {
      finalIntent = INTENTS.MOVIE_DETAIL;
    } else finalIntent = INTENTS.SHOWTIME_SEARCH;
  }

  return {
    intent: finalIntent,
    entities: resolved,
  };
};

/**
 * Phát hiện các ý định phụ trong câu hỏi nhiều ý (Multi-intent), ví dụ:
 * - "Phim Dune tối nay chiếu mấy giờ và giá vé bao nhiêu?"
 * - "Rạp ở đâu và có combo gì cho 2 người?"
 * - "Giá vé IMAX bao nhiêu và hôm nay có ưu đãi gì không?"
 * - "Phim Mai nội dung sao và tối nay chiếu mấy giờ?"
 */
export const detectSecondaryIntents = (message = '', primaryIntent = INTENTS.UNKNOWN, entities = {}) => {
  if (
    [
      INTENTS.OUT_OF_SCOPE,
      INTENTS.GENERAL_CHAT,
      INTENTS.BOOKING_LOOKUP,
      INTENTS.UNKNOWN,
    ].includes(primaryIntent)
  ) {
    return [];
  }

  const noTone = normalizeGenZVietnamese(message);
  // Chỉ xét câu có dấu hiệu ghép nhiều ý (và, với, cùng, cũng như, dấu phẩy, nhiều dấu hỏi, and, also, plus)
  const hasMultiClauseCue =
    /[?,;]|\b(va|voi|cung\s+nhu|dong\s+thoi|them\s+nua|con|and|also|plus|as\s+well)\b/i.test(noTone);
  if (!hasMultiClauseCue) return [];

  const secondary = [];
  const addIfNew = (candidate) => {
    if (candidate !== primaryIntent && !secondary.includes(candidate)) {
      secondary.push(candidate);
    }
  };

  // 1. Hỏi thêm suất chiếu / lịch chiếu khi intent chính là MOVIE_DETAIL / TICKET_PRICE / SEAT_AVAILABILITY
  if (
    [INTENTS.MOVIE_DETAIL, INTENTS.TICKET_PRICE].includes(primaryIntent) &&
    /\b(may\s+gio\s+chieu|chieu\s+(?:luc\s+)?may\s+gio|nhung\s+suat\s+(?:chieu\s+)?nao|co\s+(?:nhung\s+)?suat\s+nao|lich\s+chieu|what\s+showtimes?|what\s+time\s+is\s+.*showing)\b/i.test(
      noTone
    )
  ) {
    addIfNew(INTENTS.SHOWTIME_SEARCH);
  }

  // 2. Hỏi thêm giá vé khi intent chính là SHOWTIME_SEARCH / MOVIE_SEARCH / MOVIE_DETAIL / SEAT_AVAILABILITY
  if (
    [INTENTS.SHOWTIME_SEARCH, INTENTS.MOVIE_SEARCH, INTENTS.MOVIE_DETAIL, INTENTS.SEAT_AVAILABILITY].includes(
      primaryIntent
    ) &&
    /\b(gia\s+ve|ve\s+bao\s+nhieu|bao\s+nhieu\s+tien|bang\s+gia|ticket\s+prices?|how\s+much\s+(?:is|are|for)\s+(?:a\s+|the\s+)?tickets?)\b/i.test(
      noTone
    )
  ) {
    addIfNew(INTENTS.TICKET_PRICE);
  }

  // 3. Hỏi thêm ghế trống khi intent chính là MOVIE_SEARCH / SHOWTIME_SEARCH / TICKET_PRICE
  if (
    [INTENTS.MOVIE_SEARCH, INTENTS.SHOWTIME_SEARCH, INTENTS.TICKET_PRICE].includes(primaryIntent) &&
    (/\b(con\s+ghe(?:\s+trong)?|ghe\s+trong|bao\s+nhieu\s+ghe|available\s+seats?|how\s+many\s+seats?)\b/i.test(
      noTone
    ) ||
      entities.requireContiguousSeats)
  ) {
    addIfNew(INTENTS.SEAT_AVAILABILITY);
  }

  // 4. Hỏi thêm khuyến mãi / voucher
  if (
    primaryIntent !== INTENTS.PROMOTION_VOUCHER &&
    /\b(uu\s+dai|khuyen\s+mai|voucher|ma\s+giam\s+gia|promotions?|promo\s+codes?|discounts?)\b/i.test(noTone)
  ) {
    addIfNew(INTENTS.PROMOTION_VOUCHER);
  }

  // 5. Hỏi thêm combo bắp nước
  if (
    primaryIntent !== INTENTS.CONCESSION_COMBO &&
    /\b(bap\s+nuoc|bap\s+rang|combo|popcorn|drinks?)\b/i.test(noTone)
  ) {
    addIfNew(INTENTS.CONCESSION_COMBO);
  }

  // 6. Hỏi thêm địa chỉ / giờ mở cửa rạp
  if (
    primaryIntent !== INTENTS.CINEMA_LOCATION &&
    (entities.cinemaSubQueries?.length > 0 ||
      /\b(dia\s+chi\s+rap|rap\s+o\s+dau|mo\s+cua\s+(?:luc|den)\s+may\s+gio|opening\s+hours?|where\s+is\s+the\s+(?:cinema|theater))\b/i.test(
        noTone
      ))
  ) {
    addIfNew(INTENTS.CINEMA_LOCATION);
  }

  // 7. Hỏi thêm phòng chiếu
  if (primaryIntent !== INTENTS.ROOM_INFO && entities.roomSubQuery) {
    addIfNew(INTENTS.ROOM_INFO);
  }

  return secondary.slice(0, 2);
};
