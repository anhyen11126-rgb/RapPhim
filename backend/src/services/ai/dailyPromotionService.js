import { getVNDateParts } from './timezoneUtils.js';
import { getVietnameseWeekday } from './promptTemplate.js';

/**
 * Bảng ưu đãi theo từng thứ trong tuần (0: Chủ Nhật -> 6: Thứ 7)
 * Đồng bộ 100% với PromotionsPage.jsx trên Frontend.
 */
export const DAILY_DEAL_BY_WEEKDAY = {
  1: {
    badge: 'ƯU ĐÃI THỨ 2',
    weekdayNameEn: 'Monday',
    title: 'THỨ 2 KHỞI ĐẦU — GIẢM 25% VÉ 2D',
    titleEn: 'MONDAY KICKOFF — 25% OFF 2D TICKETS',
    code: 'MON25',
    discountTag: 'Giảm 25%',
    discountTagEn: '25% OFF',
    description:
      'Giảm ngay 25% giá vé 2D cho tất cả các suất chiếu trong ngày, giảm thêm 15.000đ Combo Khởi Tuần khi đặt kèm vé online.',
    descriptionEn:
      'Get 25% off 2D tickets for all showtimes on Monday, plus 15,000 VND off the Weekly Kickoff Combo when booked online.',
  },
  2: {
    badge: 'SIÊU BÃO THỨ 3',
    weekdayNameEn: 'Tuesday',
    title: 'THỨ 3 VUI VẺ — ĐỒNG GIÁ VÉ 45K',
    titleEn: 'HAPPY TUESDAY — 45K FLAT-RATE 2D TICKETS',
    code: 'TUE45K',
    discountTag: 'Đồng giá 45.000đ',
    discountTagEn: 'Flat 45,000 VND',
    description:
      'Đồng giá vé 2D chỉ 45.000đ cả ngày Thứ 3, ưu đãi giảm 20% Combo Đôi Bắp Lớn 2 Ngăn + 02 Nước Ngọt khi đặt online.',
    descriptionEn:
      'Flat 45,000 VND for 2D tickets all day Tuesday, plus 20% off the Couple Combo (Large Split Popcorn + 2 Drinks) online.',
  },
  3: {
    badge: 'HAPPY DAY THỨ 4',
    weekdayNameEn: 'Wednesday',
    title: 'THỨ 4 HAPPY DAY — ĐỒNG GIÁ 50K MỌI SUẤT',
    titleEn: 'WEDNESDAY HAPPY DAY — 50K FLAT-RATE',
    code: 'WED50K',
    discountTag: 'Đồng giá 50.000đ',
    discountTagEn: 'Flat 50,000 VND',
    description:
      'Đồng giá 50.000đ/vé 2D mọi khung giờ chiếu Thứ 4, miễn phí nâng size bắp lớn khi mua kèm combo bất kỳ.',
    descriptionEn:
      'Flat 50,000 VND per 2D ticket across all Wednesday showtimes, with a free Large popcorn upgrade on any combo.',
  },
  4: {
    badge: 'NGÀY HỘI THÀNH VIÊN',
    weekdayNameEn: 'Thursday',
    title: 'THỨ 5 THÀNH VIÊN — GIẢM 30K & X2 ĐIỂM',
    titleEn: 'MEMBER THURSDAY — 30K OFF & 2X POINTS',
    code: 'THU30K',
    discountTag: 'Giảm 30.000đ & X2 điểm',
    discountTagEn: '30,000 VND OFF & 2X Points',
    description:
      'Giảm ngay 30.000đ cho đơn từ 150.000đ và nhân đôi điểm tích lũy thành viên khi đăng nhập đặt vé ngày Thứ 5.',
    descriptionEn:
      'Save 30,000 VND on orders from 150,000 VND and earn double member loyalty points when signed in on Thursday.',
  },
  5: {
    badge: 'QUẨY CUỐI TUẦN THỨ 6',
    weekdayNameEn: 'Friday',
    title: 'THỨ 6 BÙNG NỔ — COMBO ĐÔI GIẢM 40%',
    titleEn: 'FRIDAY BLAST — 40% OFF COUPLE COMBO',
    code: 'FRI40',
    discountTag: 'Giảm 40% Combo Đôi',
    discountTagEn: '40% OFF Couple Combo',
    description:
      'Giảm ngay 40% Combo Bắp Nước Đôi khi đặt từ 02 vé trở lên cho các suất chiếu ngày Thứ 6.',
    descriptionEn:
      'Enjoy 40% off the Couple Popcorn & Drink Combo when booking 2 or more tickets for Friday showtimes.',
  },
  6: {
    badge: 'ƯU ĐÃI CUỐI TUẦN THỨ 7',
    weekdayNameEn: 'Saturday',
    title: 'THỨ 7 CỰC ĐÃ — HOÀN 30K VNPAY-QR',
    titleEn: 'SUPER SATURDAY — 30K OFF WITH VNPAY-QR',
    code: 'SAT30K',
    discountTag: 'Giảm 30.000đ VNPAY-QR',
    discountTagEn: '30,000 VND OFF via VNPAY-QR',
    description:
      'Thanh toán qua cổng VNPAY-QR giảm ngay 30.000đ cho đơn từ 150.000đ mọi định dạng 2D, IMAX & Gold Class.',
    descriptionEn:
      'Pay via VNPAY-QR to save 30,000 VND on orders from 150,000 VND across 2D, IMAX & Gold Class.',
  },
  0: {
    badge: 'CHỦ NHẬT SUM VẦY',
    weekdayNameEn: 'Sunday',
    title: 'CHỦ NHẬT GIA ĐÌNH — MUA 3 TẶNG 1 VÉ',
    titleEn: 'FAMILY SUNDAY — BUY 3 GET 1 FREE',
    code: 'SUNFAM',
    discountTag: 'Mua 3 tặng 1 vé',
    discountTagEn: 'Buy 3 Get 1 Free',
    description:
      'Đặt nhóm 04 vé chỉ tính tiền 03 vé cùng suất chiếu, kèm ưu đãi giảm 20% Combo Gia Đình 02 Bắp + 04 Nước.',
    descriptionEn:
      'Book 4 tickets for the same showtime and pay for only 3, plus 20% off the Family Combo (2 Popcorns + 4 Drinks).',
  },
};

export const getDailyDealForDate = (targetDate = new Date()) => {
  const vnParts = getVNDateParts(targetDate) || getVNDateParts(new Date());
  const dayIdx = vnParts ? vnParts.dayOfWeek : new Date().getDay();
  const deal = DAILY_DEAL_BY_WEEKDAY[dayIdx] || DAILY_DEAL_BY_WEEKDAY[2];
  return {
    dayIdx,
    weekdayName: getVietnameseWeekday(dayIdx),
    shortDate: vnParts?.displayShortDate || '',
    fullDate: vnParts?.displayDate || '',
    ...deal,
  };
};
