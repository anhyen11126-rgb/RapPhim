import mongoose from 'mongoose';
import TicketPricingConfig, { INITIAL_PRICING_FORMATS } from '../models/TicketPricingConfig.js';
import Showtime from '../models/Showtime.js';
import Room from '../models/Room.js';
import { getVNDateParts } from './ai/timezoneUtils.js';
import { resolvePricingFormatKey } from '../utils/roomLayoutConfig.js';

/**
 * Xác định chuẩn khóa bảng giá ('2D' | '3D' | 'IMAX' | 'GOLD_CLASS')
 * ưu tiên enum `room.roomType` kết hợp định dạng phim `formatFeature`.
 */
export const detectFormatKey = (roomOrFormat = {}) => resolvePricingFormatKey(roomOrFormat);

/**
 * Đảm bảo luôn có cấu hình giá vé trong MongoDB và sửa tự động nếu cấu hình cũ bị nghịch lý (2D >= 3D)
 */
export const ensurePricingConfig = async () => {
  const defaultObj = {
    configKey: 'MAIN_PRICING_CONFIG',
    formats: INITIAL_PRICING_FORMATS,
    holidaySurcharge: 15000,
    note: 'Giá vé được quản lý tập trung tại Admin và đồng bộ theo thời gian thực.',
  };

  if (mongoose.connection.readyState !== 1) {
    return defaultObj;
  }

  try {
    let config = await TicketPricingConfig.findOne({ configKey: 'MAIN_PRICING_CONFIG' }).lean();
    if (!config) {
      const created = await TicketPricingConfig.create(defaultObj);
      config = created.toObject();
    }
    return config;
  } catch (err) {
    console.warn('[PricingConfigService] Lỗi đọc TicketPricingConfig từ DB:', err.message);
    return defaultObj;
  }
};

/**
 * Xác định thứ cuối tuần (Thứ 6, Thứ 7, Chủ Nhật) & khung giờ theo giờ Việt Nam
 */
export const extractTimeSlotMeta = (startTime, explicitTimeStr = '') => {
  const vn = startTime ? getVNDateParts(startTime) : getVNDateParts(new Date());
  let hour = vn ? vn.hour : 19;
  const dayOfWeek = vn ? vn.dayOfWeek : 3;

  if (explicitTimeStr && typeof explicitTimeStr === 'string' && explicitTimeStr.includes(':')) {
    const [h] = explicitTimeStr.split(':').map(Number);
    if (Number.isFinite(h)) hour = h;
  }

  // Cuối tuần: Thứ 6 (5), Thứ 7 (6), Chủ Nhật (0)
  const isWeekend = dayOfWeek === 0 || dayOfWeek === 5 || dayOfWeek === 6;
  const isLateNight = hour >= 22 || hour < 6;
  const isBefore17 = hour >= 6 && hour < 17;

  const slotKey = isLateNight ? 'lateNight' : isBefore17 ? 'before17' : 'goldenHour';
  const dayKey = isWeekend ? 'weekend' : 'weekday';

  return {
    hour,
    dayOfWeek,
    isWeekend,
    isLateNight,
    isBefore17,
    slotKey,
    dayKey,
  };
};

export const resolveSlotPrices = (slotValue, fallbackVipSurcharge = 20000) => {
  if (slotValue && typeof slotValue === 'object') {
    const standard = Math.round(Number(slotValue.standard) || 55000);
    const vip = Math.round(Number(slotValue.vip) || (standard + Number(fallbackVipSurcharge || 0)));
    return { standard, vip };
  }
  const standard = Math.round(Number(slotValue) || 55000);
  const vip = standard + Math.round(Number(fallbackVipSurcharge) || 0);
  return { standard, vip };
};

/**
 * Tính giá vé tiêu chuẩn, VIP từ cấu hình MongoDB (`TicketPricingConfig`)
 * Nếu `showtime.price` có giá trị riêng trong DB và không yêu cầu tính lại theo ma trận (`preferRuleMatrix`),
 * giữ đúng giá gốc của suất chiếu đó và cộng chênh lệch VIP từ config DB.
 */
export const calculatePricesFromConfig = (showtime = {}, config = null, options = {}) => {
  const activeConfig = config?.formats ? config : { formats: INITIAL_PRICING_FORMATS, holidaySurcharge: 15000 };
  const formatKey = detectFormatKey(showtime);
  const formatRule = activeConfig.formats?.[formatKey] || INITIAL_PRICING_FORMATS[formatKey];

  const meta = extractTimeSlotMeta(showtime.startTime || showtime.fullDate || showtime.date, showtime.time);
  const slotPrices = resolveSlotPrices(
    formatRule?.[meta.dayKey]?.[meta.slotKey],
    formatRule?.vipSurcharge ?? 20000
  );

  const explicitDbPrice = Number(showtime.price);
  const useExplicitPrice =
    !options.preferRuleMatrix && Number.isFinite(explicitDbPrice) && explicitDbPrice > 0;

  let priceStandard = useExplicitPrice ? Math.round(explicitDbPrice) : slotPrices.standard;
  if (showtime.isHoliday && !useExplicitPrice) {
    priceStandard += Number(activeConfig.holidaySurcharge) || 0;
  }

  const vipSurcharge = Math.max(0, slotPrices.vip - slotPrices.standard);
  const priceVip = useExplicitPrice ? priceStandard + vipSurcharge : slotPrices.vip + (showtime.isHoliday ? (Number(activeConfig.holidaySurcharge) || 0) : 0);

  return {
    format: formatKey,
    roomTypeLabel: formatRule?.roomTypeLabel || formatRule?.label || formatKey,
    priceStandard,
    priceVip,
    vipSurcharge,
    isWeekend: meta.isWeekend,
    slotKey: meta.slotKey,
    dayKey: meta.dayKey,
  };
};

/**
 * Tạo chuỗi khoảng giá vé theo ngày thường / cuối tuần cho phòng chiếu từ cấu hình DB
 */
export const formatRoomPriceRangeFromConfig = (roomTypeOrName, config = null, seatTypes = ['STANDARD']) => {
  const activeConfig = config?.formats ? config : { formats: INITIAL_PRICING_FORMATS };
  const formatKey = detectFormatKey(roomTypeOrName);
  const rule = activeConfig.formats?.[formatKey] || INITIAL_PRICING_FORMATS[formatKey];

  const allSlots = [
    rule.weekday.before17,
    rule.weekday.goldenHour,
    rule.weekday.lateNight,
    rule.weekend.before17,
    rule.weekend.goldenHour,
    rule.weekend.lateNight,
  ].filter(Boolean);

  const rates = allSlots.flatMap((slotVal) => {
    const resolved = resolveSlotPrices(slotVal, rule.vipSurcharge ?? 20000);
    const byType = { STANDARD: resolved.standard, VIP: resolved.vip };
    return seatTypes.map((type) => byType[type]).filter((v) => Number.isFinite(v) && v > 0);
  });
  if (!rates.length) return '';
  const minVal = Math.min(...rates);
  const maxVal = Math.max(...rates);
  const format = value => `${value.toLocaleString('vi-VN')}đ`;
  return minVal === maxVal ? format(minVal) : `${format(minVal)} - ${format(maxVal)}`;
};

/**
 * Đồng bộ bảng giá mới từ Admin vào các Phòng chiếu (priceRange) & Suất chiếu sắp tới (price)
 */
export const syncDatabaseWithPricingConfig = async (config, options = {}) => {
  const { updateFutureShowtimes = true, nowDate = new Date() } = options;
  if (mongoose.connection.readyState !== 1) return { updatedRooms: 0, updatedShowtimes: 0 };

  let updatedRooms = 0;
  let updatedShowtimes = 0;

  // 1. Cập nhật priceRange cho tất cả phòng chiếu theo cấu hình mới
  const rooms = await Room.find({});
  for (const r of rooms) {
    const expectedRange = formatRoomPriceRangeFromConfig(r.roomType || r.name, config);
    if (r.priceRange !== expectedRange) {
      r.priceRange = expectedRange;
      await r.save();
      updatedRooms += 1;
    }
  }

  // 2. Cập nhật giá các suất chiếu trong tương lai theo cấu hình động mới
  if (updateFutureShowtimes) {
    const futureShowtimes = await Showtime.find({ startTime: { $gte: nowDate } }).populate(
      'roomId',
      'name roomType formatFeature'
    );
    for (const st of futureShowtimes) {
      const calc = calculatePricesFromConfig(
        {
          roomId: st.roomId,
          roomType: st.roomId?.roomType,
          roomName: st.roomId?.name || st.roomName,
          formatFeature: st.formatFeature,
          startTime: st.startTime,
        },
        config,
        { preferRuleMatrix: true }
      );
      if (st.price !== calc.priceStandard) {
        st.price = calc.priceStandard;
        await st.save();
        updatedShowtimes += 1;
      }
    }
  }

  return { updatedRooms, updatedShowtimes };
};
