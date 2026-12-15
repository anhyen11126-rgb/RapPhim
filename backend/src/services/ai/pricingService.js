import { calculatePricesFromConfig, extractTimeSlotMeta, resolveSlotPrices } from '../pricingConfigService.js';
import { resolvePricingFormatKey } from '../../utils/roomLayoutConfig.js';
import { normalizeGenZVietnamese } from './intentService.js';
import { readVisitLanguage } from './visitConditions.js';

/**
 * Định dạng số tiền sang chuỗi VNĐ chuẩn (VD: 95000 -> "95.000đ")
 */
export const formatVND = (amount) => {
  const num = Number(amount);
  if (!Number.isFinite(num) || num < 0) return '0đ';
  return `${Math.round(num).toLocaleString('vi-VN')}đ`;
};

/**
 * Xác định khóa bảng giá & định dạng suất chiếu chuẩn từ enum `room.roomType` và `formatFeature` trong DB
 */
export const detectShowtimeFormat = (showtime = {}) => resolvePricingFormatKey(showtime);

/**
 * Nhãn hiển thị định dạng phòng chiếu
 */
export const getFormatDisplayLabel = (format = '2D') => {
  switch (format) {
    case 'IMAX':
      return 'IMAX Laser 3D';
    case 'GOLD_CLASS':
      return 'Gold Class Luxury';
    case '3D':
      return 'RealD 3D';
    default:
      return '2D Standard';
  }
};

/**
 * Tính giá vé chính xác từ dữ liệu Showtime trong Database.
 * - Tuyệt đối KHÔNG ghi đè bằng 45.000đ / 50.000đ giả.
 * - Tuyệt đối KHÔNG tự áp dụng ưu đãi HSSV hoặc suất khuya.
 * - Sử dụng đúng giá gốc `showtime.price` trong MongoDB và tính phụ thu hạng ghế (Standard / VIP)
 *   thống nhất với quy tắc hạng ghế của hệ thống đặt vé.
 */
export const calculateShowtimePrices = (showtime = {}, pricingConfig = null) =>
  calculatePricesFromConfig(showtime, pricingConfig);

/**
 * Hàm tương thích ngược `resolveDisplayPrice` trả về giá vé tiêu chuẩn thực tế của suất chiếu
 */
export const resolveDisplayPrice = (showtimeOrRoomName = {}, startTime = null, rawPrice = null) => {
  if (typeof showtimeOrRoomName === 'object' && showtimeOrRoomName !== null) {
    return calculateShowtimePrices(showtimeOrRoomName).priceStandard;
  }
  return calculateShowtimePrices({
    roomName: showtimeOrRoomName,
    startTime,
    price: rawPrice,
  }).priceStandard;
};

export const SUPPORTED_SEAT_TIERS = Object.freeze(['STANDARD', 'VIP']);

export function compareRoomTariffs(message, config, now, language, previous = null, capture = null) {
  const text = normalizeGenZVietnamese(message);
  const formats = { 'gold class':'GOLD_CLASS', imax:'IMAX', dolby:'2D', '2d':'2D', reald:'3D', '3d':'3D' };
  const mentioned = [...new Set([...text.matchAll(/\b(gold class|imax|dolby|2d|reald|3d)\b/g)].map(match=>formats[match[1]]))];
  const followUp=previous && /\b(?:cung moc|moc do|hai phong|moi phong|khoan chenh|same time|both rooms|each room|that difference)\b/.test(text);
  if (followUp && mentioned.length===1 && previous.keys.includes(mentioned[0]) &&
      /\b(?:phu thu|nang ghe|vip surcharge|seat upgrade)\b/.test(text)) {
    const rule=config?.formats?.[mentioned[0]];
    const row=rule?.[previous.dayKey]?.[previous.slotKey];
    if (!row) return null;
    const prices=resolveSlotPrices(row,rule.vipSurcharge);
    const difference=prices.vip-prices.standard;
    const count=readVisitLanguage(message,now).party || previous.party;
    return language==='en' ? 'Standard '+formatVND(prices.standard)+', VIP '+formatVND(prices.vip)+
      '. Upgrade: '+formatVND(difference)+' per seat'+(count>1?', '+formatVND(difference*count)+' for '+count+' seats.':'.') :
      'Vé thường '+formatVND(prices.standard)+', VIP '+formatVND(prices.vip)+
      '. Phụ thu '+formatVND(difference)+'/vé'+(count>1?', '+formatVND(difference*count)+' cho '+count+' vé.':'.');
  }
  const usesPreviousRooms=followUp && !mentioned.length && /\b(?:chenh|compare|difference|gia|price)\b/.test(text);
  const keys=usesPreviousRooms?previous.keys:mentioned;
  if (keys.length !== 2 || !usesPreviousRooms && !/\b(?:chenh|dat hon|re hon|compare|difference|cheaper|more expensive)\b/.test(text) ||
      !usesPreviousRooms && !/\b(?:gia|tien|ve|price|tickets?|cost|dat hon|re hon|cheaper|expensive)\b/.test(text)) return null;
  const dayKey = /\b(?:ngay thuong|ngay lam viec|weekdays?|thu (?:hai|ba|tu|nam|2|3|4|5)|mondays?|tuesdays?|wednesdays?|thursdays?)\b/.test(text)
    ? 'weekday' : /\b(?:cuoi tuan|weekends?|thu (?:sau|bay|6|7)|chu nhat|fridays?|saturdays?|sundays?)\b/.test(text) ? 'weekend' : followUp ? previous.dayKey : null;
  const {time,party:partyCount} = readVisitLanguage(message,now);
  const morningHour=/\bsang\b[^,.!?]*?\b(\d{1,2})\s*(?:gio|h)\b/.exec(text)?.[1];
  const morning=morningHour && Number(morningHour)>=1 && Number(morningHour)<=12 ? Number(morningHour)%12*60 : null;
  const party=partyCount || (followUp?previous.party:null);
  if (!dayKey || !time && morning===null && !followUp) return null;
  const english = language === 'en';
  const slotAt = minutes => extractTimeSlotMeta(now, String(Math.floor(minutes/60))+':00').slotKey;
  const slotKey = time ? slotAt(time.minMinutes) : morning!==null ? slotAt(morning) : previous.slotKey;
  if (time && slotKey !== slotAt(time.maxMinutes)) return english
    ? 'That time range crosses two tariff periods. Which start time should I use for the comparison?'
    : 'Khoảng giờ này đi qua hai khung giá. Bạn muốn mình so giá theo giờ bắt đầu nào?';
  const amounts = keys.map(key=>{
    const rule = config?.formats?.[key];
    const slot = rule?.[dayKey]?.[slotKey];
    if (!slot) return null;
    const prices = resolveSlotPrices(slot,rule.vipSurcharge);
    const asksStandard=usesPreviousRooms && /\b(?:ghe thuong|standard)\b/.test(text);
    return { label:rule.roomTypeLabel || rule.label || key, amount:!asksStandard && /\bvip\b/.test(text) ? prices.vip : prices.standard };
  });
  if (amounts.some(row=>!row)) return english ? 'I couldn’t verify both room tariffs for that time.' :
    'Mình chưa xác minh được bảng giá của cả hai phòng cho khung giờ đó.';
  const [first,second] = amounts;
  if (capture) Object.assign(capture,{keys,dayKey,slotKey,party});
  const difference = Math.abs(first.amount-second.amount);
  const higher = first.amount >= second.amount ? first.label : second.label;
  const perTicket = english ? '/ticket' : '/vé';
  const lines = amounts.map(row=>row.label+' · '+formatVND(row.amount)+perTicket);
  lines.push(english
    ? difference ? `${higher} costs ${formatVND(difference)} more per ticket.` : 'Both rooms have the same price.'
    : difference ? `${higher} cao hơn ${formatVND(difference)} mỗi vé.` : 'Hai phòng có giá bằng nhau.');
  if (party > 1) lines.push(english ? `Difference for ${party} tickets: ${formatVND(difference*party)}.`
    : `Chênh lệch cho ${party} vé là ${formatVND(difference*party)}.`);
  if (usesPreviousRooms && /\b(?:do phong|loai phong|room type|due to the room)\b/.test(text) && /\b(?:thuong|standard)\b/.test(text)) {
    lines.push(english?'This is a difference between room tariffs for the same seat tier.':
      'Khoản chênh đến từ loại phòng vì cả hai đang dùng cùng hạng ghế thường.');
  }
  lines.push(english ? 'Based on the tariff before any screening-specific or holiday pricing.' :
    'So theo bảng giá trước khi áp dụng giá riêng của suất hoặc phụ thu ngày lễ.');
  return lines.join('\n');
}

/**
 * Tính tổng tiền cho số lượng vé theo hạng ghế thực tế được cấu hình (STANDARD / VIP).
 * Tuyệt đối không hiển thị hoặc giả lập giá 0đ cho hạng ghế không tồn tại (như SWEETBOX).
 */
export const calculateTicketQuote = (showtime, quantity = 1, seatType = 'STANDARD') => {
  const count = Number(quantity);
  const prices = { priceStandard: showtime?.priceStandard, priceVip: showtime?.priceVip };
  const normalizedType = String(seatType || 'STANDARD').toUpperCase();

  if (!SUPPORTED_SEAT_TIERS.includes(normalizedType)) {
    return {
      quantity: count,
      seatType: normalizedType,
      seatTypeLabel: normalizedType,
      isUnsupportedTier: true,
      hasValidPrice: false,
      unitPrice: null,
      totalPrice: null,
      unitPriceFormatted: null,
      totalPriceFormatted: null,
      allTierPrices: prices,
    };
  }

  let unitPrice = Number(prices.priceStandard);
  let seatTypeLabel = 'Ghế Thường (Standard)';

  if (normalizedType === 'VIP') {
    unitPrice = Number(prices.priceVip);
    seatTypeLabel = 'Ghế VIP';
  }

  const hasValidPrice = Number.isSafeInteger(unitPrice) && unitPrice > 0 && Number.isSafeInteger(count) && count > 0 && Number.isSafeInteger(unitPrice * count);
  const totalPrice = hasValidPrice ? unitPrice * count : null;

  return {
    quantity: count,
    seatType: normalizedType,
    seatTypeLabel,
    isUnsupportedTier: false,
    hasValidPrice,
    unitPrice: hasValidPrice ? unitPrice : null,
    totalPrice,
    unitPriceFormatted: hasValidPrice ? formatVND(unitPrice) : null,
    totalPriceFormatted: hasValidPrice ? formatVND(totalPrice) : null,
    allTierPrices: prices,
  };
};

