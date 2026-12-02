import { calculatePricesFromConfig } from '../pricingConfigService.js';
import { resolvePricingFormatKey } from '../../utils/roomLayoutConfig.js';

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

/**
 * Tính tổng tiền cho số lượng vé theo hạng ghế yêu cầu
 */
export const calculateTicketQuote = (showtime, quantity = 1, seatType = 'STANDARD') => {
  const count = Math.max(1, Math.min(50, Number(quantity) || 1));
  const prices = calculateShowtimePrices(showtime);
  const normalizedType = String(seatType || 'STANDARD').toUpperCase();

  let unitPrice = prices.priceStandard;
  let seatTypeLabel = 'Ghế Thường (Standard)';

  if (normalizedType === 'VIP') {
    unitPrice = prices.priceVip;
    seatTypeLabel = 'Ghế VIP';
  }

  const totalPrice = unitPrice * count;

  return {
    quantity: count,
    seatType: normalizedType,
    seatTypeLabel,
    unitPrice,
    totalPrice,
    unitPriceFormatted: formatVND(unitPrice),
    totalPriceFormatted: formatVND(totalPrice),
    allTierPrices: prices,
  };
};

