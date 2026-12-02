import mongoose from 'mongoose';

const dayRatesSchema = new mongoose.Schema(
  {
    before17: { type: mongoose.Schema.Types.Mixed, required: true },
    goldenHour: { type: mongoose.Schema.Types.Mixed, required: true },
    lateNight: { type: mongoose.Schema.Types.Mixed, required: true },
  },
  { _id: false }
);

const formatPricingRuleSchema = new mongoose.Schema(
  {
    label: { type: String, required: true },
    roomTypeLabel: { type: String, required: true },
    vipSurcharge: { type: Number, min: 0 },
    weekday: { type: dayRatesSchema, required: true },
    weekend: { type: dayRatesSchema, required: true },
  },
  { _id: false }
);

export const INITIAL_PRICING_FORMATS = {
  '2D': {
    label: '2D Dolby Atmos / Tiêu chuẩn',
    roomTypeLabel: '2D Dolby Tiêu Chuẩn',
    weekday: {
      before17: { standard: 45000, vip: 65000 },
      goldenHour: { standard: 55000, vip: 75000 },
      lateNight: { standard: 45000, vip: 65000 },
    },
    weekend: {
      before17: { standard: 55000, vip: 75000 },
      goldenHour: { standard: 65000, vip: 85000 },
      lateNight: { standard: 55000, vip: 75000 },
    },
  },
  '3D': {
    label: 'RealD 3D High Frame Rate',
    roomTypeLabel: 'Phòng chiếu RealD 3D',
    weekday: {
      before17: { standard: 65000, vip: 85000 },
      goldenHour: { standard: 80000, vip: 100000 },
      lateNight: { standard: 65000, vip: 85000 },
    },
    weekend: {
      before17: { standard: 80000, vip: 100000 },
      goldenHour: { standard: 95000, vip: 115000 },
      lateNight: { standard: 80000, vip: 100000 },
    },
  },
  IMAX: {
    label: 'IMAX Laser Grand Hall',
    roomTypeLabel: 'IMAX Laser Grand Hall',
    weekday: {
      before17: { standard: 130000, vip: 155000 },
      goldenHour: { standard: 150000, vip: 175000 },
      lateNight: { standard: 130000, vip: 155000 },
    },
    weekend: {
      before17: { standard: 150000, vip: 175000 },
      goldenHour: { standard: 170000, vip: 195000 },
      lateNight: { standard: 140000, vip: 165000 },
    },
  },
  GOLD_CLASS: {
    label: 'VIP Gold Class Lounge',
    roomTypeLabel: 'VIP Gold Class Lounge',
    weekday: {
      before17: { standard: 190000, vip: 220000 },
      goldenHour: { standard: 210000, vip: 240000 },
      lateNight: { standard: 190000, vip: 220000 },
    },
    weekend: {
      before17: { standard: 210000, vip: 240000 },
      goldenHour: { standard: 230000, vip: 260000 },
      lateNight: { standard: 210000, vip: 240000 },
    },
  },
};

const ticketPricingConfigSchema = new mongoose.Schema(
  {
    configKey: {
      type: String,
      default: 'MAIN_PRICING_CONFIG',
      unique: true,
    },
    formats: {
      '2D': { type: formatPricingRuleSchema, default: () => INITIAL_PRICING_FORMATS['2D'] },
      '3D': { type: formatPricingRuleSchema, default: () => INITIAL_PRICING_FORMATS['3D'] },
      IMAX: { type: formatPricingRuleSchema, default: () => INITIAL_PRICING_FORMATS.IMAX },
      GOLD_CLASS: {
        type: formatPricingRuleSchema,
        default: () => INITIAL_PRICING_FORMATS.GOLD_CLASS,
      },
    },
    holidaySurcharge: {
      type: Number,
      default: 15000,
      min: 0,
    },
    note: {
      type: String,
      default: 'Giá vé được quản lý tập trung tại Admin và đồng bộ theo thời gian thực.',
    },
  },
  { timestamps: true }
);

const TicketPricingConfig =
  mongoose.models.TicketPricingConfig ||
  mongoose.model('TicketPricingConfig', ticketPricingConfigSchema);

export default TicketPricingConfig;
