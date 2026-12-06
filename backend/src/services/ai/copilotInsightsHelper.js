import { removeVietnameseTones } from './intentService.js';
import { formatVND } from './pricingService.js';

export const ALLOWED_COPILOT_WINDOW_DAYS = Object.freeze([7, 14, 30]);

export const ALLOWED_COPILOT_INTENTS = Object.freeze([
  'OCCUPANCY_REPORT',
  'COMBO_PERFORMANCE',
  'LOW_TRAFFIC_SLOTS',
  'REVENUE_7D',
  'OVERVIEW_BRIEFING',
]);

export const LOW_TRAFFIC_REFERENCE_THRESHOLD_PCT = 35;
const MAX_HISTORY_TURNS = 6;
const MAX_HISTORY_TEXT_LEN = 300;

/**
 * Làm sạch sessionContext từ client (không đáng tin):
 * - Chỉ chấp nhận lastIntent nằm trong whitelist ALLOWED_COPILOT_INTENTS
 * - Chỉ chấp nhận lastWindowDays thuộc [7, 14, 30]
 */
export const sanitizeCopilotSessionContext = (raw = null) => {
  if (!raw || typeof raw !== 'object') {
    return { lastIntent: null, lastWindowDays: null };
  }
  const rawIntent = typeof raw.lastIntent === 'string' ? raw.lastIntent.trim() : '';
  const lastIntent = ALLOWED_COPILOT_INTENTS.includes(rawIntent) ? rawIntent : null;

  const parsedDays = Number(raw.lastWindowDays);
  const lastWindowDays = ALLOWED_COPILOT_WINDOW_DAYS.includes(parsedDays) ? parsedDays : null;

  return { lastIntent, lastWindowDays };
};

/**
 * Làm sạch lịch sử hội thoại phiên gửi từ client:
 * - Tối đa 6 lượt gần nhất
 * - Chỉ nhận role 'user' hoặc 'bot'
 * - Cắt tối đa 300 ký tự và xóa thẻ khung dữ liệu chống injection
 */
export const sanitizeCopilotHistory = (rawHistory = []) => {
  if (!Array.isArray(rawHistory)) return [];
  const cleaned = [];
  for (const item of rawHistory) {
    if (!item || typeof item !== 'object') continue;
    const role = item.role === 'user' || item.role === 'bot' ? item.role : null;
    if (!role) continue;
    const rawText = typeof item.text === 'string' ? item.text : '';
    const safeText = rawText
      .replace(/<\/?AGGREGATED_DATA>/gi, ' ')
      .replace(/[\r\n\t`]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_HISTORY_TEXT_LEN);
    if (!safeText) continue;
    cleaned.push({ role, text: safeText });
  }
  return cleaned.slice(-MAX_HISTORY_TURNS);
};

/**
 * Tính chênh lệch giữa kỳ hiện tại và kỳ liền trước (an toàn tuyệt đối với mẫu số 0).
 */
export const computeMetricDelta = (currentVal = 0, previousVal = 0) => {
  const current = Number.isFinite(Number(currentVal)) ? Number(currentVal) : 0;
  const previous = Number.isFinite(Number(previousVal)) ? Number(previousVal) : 0;
  const absDelta = Number((current - previous).toFixed(2));

  if (previous === 0) {
    return {
      current,
      previous,
      absDelta,
      pctDelta: null,
      status: current === 0 ? 'FLAT_ZERO' : 'NO_PREVIOUS_DATA',
    };
  }

  const pctDelta = Number(((absDelta / previous) * 100).toFixed(2));
  const status = absDelta > 0 ? 'UP' : absDelta < 0 ? 'DOWN' : 'FLAT';

  return {
    current,
    previous,
    absDelta,
    pctDelta,
    status,
  };
};

/**
 * Tổng hợp so sánh với kỳ liền trước cùng độ dài:
 * - Tỷ lệ lấp đầy so sánh SUẤT ĐÃ CHIẾU với SUẤT ĐÃ CHIẾU (cùng cơ sở).
 * - Tách bạch doanh thu VERIFIED và SIMULATED.
 * - Gắn cờ `truncated` nếu dữ liệu chạm giới hạn MAX_*_SCAN.
 */
export const buildPeriodComparison = ({
  currentRevenue = {},
  previousRevenue = {},
  currentOccupancy = {},
  previousOccupancy = {},
  previousWindowLabel = '',
  truncated = false,
} = {}) => {
  const currScreenedRate = Number(currentOccupancy?.screened?.occupancyRate || 0);
  const prevScreenedRate = Number(previousOccupancy?.screened?.occupancyRate || 0);

  return {
    previousWindow: previousWindowLabel,
    truncated: Boolean(truncated),
    verifiedRevenue: computeMetricDelta(currentRevenue.verifiedRevenue || 0, previousRevenue.verifiedRevenue || 0),
    simulatedRevenue: computeMetricDelta(currentRevenue.simulatedRevenue || 0, previousRevenue.simulatedRevenue || 0),
    totalComboRevenue: computeMetricDelta(currentRevenue.totalComboRevenue || 0, previousRevenue.totalComboRevenue || 0),
    totalOrders: computeMetricDelta(currentRevenue.totalOrders || 0, previousRevenue.totalOrders || 0),
    comboAttachRate: computeMetricDelta(currentRevenue.comboAttachRate || 0, previousRevenue.comboAttachRate || 0),
    screenedOccupancyRate: computeMetricDelta(currScreenedRate, prevScreenedRate),
  };
};

/**
 * Phát hiện các điểm đáng chú ý hoàn toàn bằng RULE trên dữ liệu tổng hợp (không để LLM suy diễn).
 * Mọi ngưỡng đều diễn đạt là "ngưỡng tham khảo"; mẫu nhỏ gắn confidence = 'LOW_SAMPLE'.
 */
export const detectCopilotInsights = ({
  occupancy = {},
  revenue = {},
  isSmallSample = false,
  language = 'vi',
} = {}) => {
  const isEn = language === 'en';
  const totalShowtimes = Number(occupancy.totalShowtimes || 0);
  const totalOrders = Number(revenue.totalOrders || 0);

  if (totalShowtimes === 0 && totalOrders === 0) {
    return [];
  }

  const confidence = isSmallSample || totalShowtimes < 5 || totalOrders < 5 ? 'LOW_SAMPLE' : 'NORMAL';
  const sampleCaveatVi = confidence === 'LOW_SAMPLE' ? ' (mẫu nhỏ — nên theo dõi thêm)' : '';
  const sampleCaveatEn = confidence === 'LOW_SAMPLE' ? ' (small sample — monitor further)' : '';

  const insights = [];

  // 1. Doanh thu thực bằng 0 trong khi có doanh thu mô phỏng
  if (Number(revenue.verifiedRevenue || 0) === 0 && Number(revenue.simulatedRevenue || 0) > 0) {
    insights.push({
      id: 'ZERO_VERIFIED_REVENUE',
      severity: 'high',
      confidence,
      title: isEn ? 'Zero verified revenue in window' : 'Chưa phát sinh doanh thu thực (VERIFIED)',
      evidence: isEn
        ? `Verified revenue is 0 VND while simulated revenue is ${formatVND(revenue.simulatedRevenue)} across ${revenue.simulatedOrders || 0} orders${sampleCaveatEn}.`
        : `Doanh thu thực (VERIFIED) hiện là 0đ trong khi doanh thu mô phỏng (SIMULATED) đạt ${formatVND(revenue.simulatedRevenue)} (${revenue.simulatedOrders || 0} đơn)${sampleCaveatVi}.`,
    });
  }

  // 2. Khung giờ thấp dưới ngưỡng tham khảo 35%
  const activeBuckets = (occupancy.byTimeBucket || []).filter((b) => Number(b.showtimes || 0) > 0);
  if (activeBuckets.length > 0) {
    const sortedAsc = [...activeBuckets].sort((a, b) => a.occupancyRate - b.occupancyRate);
    const lowest = sortedAsc[0];
    const highest = sortedAsc[sortedAsc.length - 1];

    if (lowest.occupancyRate < LOW_TRAFFIC_REFERENCE_THRESHOLD_PCT) {
      insights.push({
        id: 'LOW_TRAFFIC_BUCKET',
        severity: 'medium',
        confidence,
        title: isEn ? `Low occupancy in ${lowest.bucket}` : `Khung giờ ${lowest.bucket} đang thấp`,
        evidence: isEn
          ? `${lowest.bucket} is at ${lowest.occupancyRate}% (${lowest.showtimes} showtimes), below the ${LOW_TRAFFIC_REFERENCE_THRESHOLD_PCT}% reference threshold${sampleCaveatEn}.`
          : `Khung ${lowest.bucket} mới đạt ${lowest.occupancyRate}% trên ${lowest.showtimes} suất, thấp hơn ngưỡng tham khảo ${LOW_TRAFFIC_REFERENCE_THRESHOLD_PCT}%${sampleCaveatVi}.`,
      });
    }

    if (highest && highest.occupancyRate >= 15 && highest.occupancyRate - lowest.occupancyRate >= 5) {
      insights.push({
        id: 'PEAK_BUCKET',
        severity: 'info',
        confidence,
        title: isEn ? `Peak demand in ${highest.bucket}` : `Khung giờ hút khách nhất: ${highest.bucket}`,
        evidence: isEn
          ? `${highest.bucket} leads at ${highest.occupancyRate}% (${highest.showtimes} showtimes)${sampleCaveatEn}.`
          : `Khung ${highest.bucket} dẫn đầu với ${highest.occupancyRate}% (${highest.showtimes} suất)${sampleCaveatVi}.`,
      });
    }
  }

  // 3. Combo đóng góp nổi bật vào doanh thu
  const grossRev = Number(revenue.verifiedRevenue || 0) + Number(revenue.simulatedRevenue || 0);
  const comboShare = grossRev > 0 ? (Number(revenue.totalComboRevenue || 0) / grossRev) * 100 : 0;
  if (totalOrders >= 3 && (Number(revenue.comboAttachRate || 0) >= 50 || comboShare >= 15)) {
    const topCombo = Array.isArray(revenue.topCombos) ? revenue.topCombos[0] : null;
    insights.push({
      id: 'COMBO_DRIVER',
      severity: 'info',
      confidence,
      title: isEn ? 'Concessions are driving revenue' : 'Combo bắp nước đang kéo doanh thu tốt',
      evidence: isEn
        ? `${revenue.comboAttachRate}% of paid orders include a combo (${formatVND(revenue.totalComboRevenue)})${topCombo ? `, led by ${topCombo.name}` : ''}${sampleCaveatEn}.`
        : `Tỷ lệ đơn kèm combo đạt ${revenue.comboAttachRate}% với tổng ${formatVND(revenue.totalComboRevenue)}${topCombo ? `, dẫn đầu là ${topCombo.name}` : ''}${sampleCaveatVi}.`,
    });
  }

  // 4. Chênh lệch lấp đầy giữa các phòng
  const activeRooms = (occupancy.byRoom || []).filter((r) => Number(r.showtimesCount || 0) > 0);
  if (activeRooms.length >= 2) {
    const topRoom = activeRooms[0];
    const bottomRoom = activeRooms[activeRooms.length - 1];
    if (topRoom.occupancyRate - bottomRoom.occupancyRate >= 5) {
      insights.push({
        id: 'ROOM_EXTREMES',
        severity: 'info',
        confidence,
        title: isEn ? 'Notable occupancy gap across rooms' : 'Chênh lệch lấp đầy rõ giữa các phòng',
        evidence: isEn
          ? `${topRoom.roomName} leads at ${topRoom.occupancyRate}% while ${bottomRoom.roomName} is lowest at ${bottomRoom.occupancyRate}%${sampleCaveatEn}.`
          : `${topRoom.roomName} cao nhất (${topRoom.occupancyRate}%), trong khi ${bottomRoom.roomName} thấp nhất (${bottomRoom.occupancyRate}%)${sampleCaveatVi}.`,
      });
    }
  }

  // 5. Suất sắp chiếu chưa có đơn đặt
  if (Number(occupancy?.upcoming?.showtimesCount || 0) > 0 && Number(occupancy?.upcoming?.bookedSeats || 0) === 0) {
    insights.push({
      id: 'UNSOLD_UPCOMING',
      severity: 'medium',
      confidence,
      title: isEn ? 'Upcoming showtimes have zero bookings' : 'Suất sắp chiếu chưa có vé bán',
      evidence: isEn
        ? `There are ${occupancy.upcoming.showtimesCount} upcoming showtimes with 0 booked seats so far${sampleCaveatEn}.`
        : `Hiện có ${occupancy.upcoming.showtimesCount} suất sắp chiếu nhưng chưa ghi nhận ghế BOOKED nào${sampleCaveatVi}.`,
    });
  }

  const severityRank = { high: 0, medium: 1, info: 2 };
  return insights
    .sort((a, b) => (severityRank[a.severity] ?? 9) - (severityRank[b.severity] ?? 9))
    .slice(0, 5);
};

/**
 * Phát hiện yêu cầu ngoài quyền của Admin Copilot (chỉ đọc & đề xuất).
 */
export const detectOutOfScopeAdminAction = (message = '', language = 'vi') => {
  const noTone = removeVietnameseTones(message);
  if (!noTone) return null;
  const isEn = language === 'en';

  if (/\b(doi\s+lich|xoa\s+suat|tao\s+suat|chuyen\s+phong|huy\s+suat|cap\s+nhat\s+lich|change\s+schedule|delete\s+showtime|move\s+room)\b/i.test(noTone)) {
    return {
      category: 'SCHEDULE_MUTATION',
      reply: isEn
        ? 'Sorry Manager, I am strictly read-only and cannot modify showtimes or rooms. Please perform schedule adjustments or room transfers in **Admin → Showtimes / Rooms**.'
        : 'Dạ Quản lý, em là trợ lý **chỉ đọc & đề xuất** nên không thể tự đổi lịch chiếu, hủy suất hay chuyển phòng. Quản lý vui lòng thao tác trực tiếp tại mục **Phim & Lịch chiếu** hoặc **Phòng & Ghế** ạ.',
    };
  }

  if (/\b(sua\s+gia|doi\s+gia|cap\s+nhat\s+gia|tang\s+gia|giam\s+gia\s+ve|change\s+price|update\s+pricing)\b/i.test(noTone)) {
    return {
      category: 'PRICING_MUTATION',
      reply: isEn
        ? 'Sorry Manager, I am read-only and cannot change ticket or combo prices. Please update pricing rules in **Admin → Pricing**.'
        : 'Dạ Quản lý, em là trợ lý **chỉ đọc & đề xuất** nên không thể tự sửa giá vé hay giá combo. Quản lý vui lòng điều chỉnh trong mục **Cấu hình giá vé / Bắp nước** ạ.',
    };
  }

  if (/\b(so\s+dien\s+thoai|sdt|email\s+khach|thong\s+tin\s+khach|danh\s+sach\s+khach|customer\s+phone|customer\s+email|personal\s+data)\b/i.test(noTone)) {
    return {
      category: 'CUSTOMER_PII',
      reply: isEn
        ? 'Sorry Manager, I only read aggregated operational metrics and do not access customer personal details (phone/email). Please inspect individual bookings in **Admin → Bookings & Customers**.'
        : 'Dạ Quản lý, em là trợ lý **chỉ đọc số liệu tổng hợp** và không truy xuất thông tin cá nhân (SĐT, email) của khách hàng. Quản lý vui lòng tra cứu chi tiết đơn hàng tại mục **Vé & Khách hàng** ạ.',
    };
  }

  return null;
};

/**
 * Phát hiện câu hỏi quá mơ hồ khi không có ngữ cảnh trước đó để hỏi lại 1 câu ngắn thay vì đoán bừa.
 */
export const isAmbiguousCopilotQuery = (message = '', sessionContext = {}) => {
  const noTone = removeVietnameseTones(message);
  if (!noTone) return false;

  const hasSpecificDomainKeyword =
    /\b(doanh\s+thu|revenue|verified|simulated|combo|bap\s+nuoc|concession|lap\s+day|occupancy|phong|khung\s+gio|vang\s+khach|cao\s+diem|chay\s+ve|tong\s+quan|tinh\s+hinh|hom\s+nay|tuan|thang|ngay|de\s+xuat|bao\s+cao|overview)\b/i.test(
      noTone
    );
  if (hasSpecificDomainKeyword) return false;

  // Nếu có ngữ cảnh trước đó và khách hỏi nối tiếp hợp lệ -> không coi là mơ hồ
  const isFollowUpPhrase =
    /\b(chi\s+tiet|them|con\s+tuan\s+truoc|ky\s+truoc|vay\s+nen\s+lam\s+gi|nen\s+lam\s+gi|thap\s+nhat|cao\s+nhat|sao\s+nua|why|more\s+details|what\s+next)\b/i.test(
      noTone
    );
  if (isFollowUpPhrase && sessionContext?.lastIntent) {
    return false;
  }

  return noTone.length <= 45;
};

/**
 * Gợi ý 2–3 câu hỏi tiếp theo bám sát intent & điểm đáng chú ý vừa trả lời.
 */
export const buildFollowUpSuggestions = ({ intent = 'OVERVIEW_BRIEFING', insights = [], language = 'vi' } = {}) => {
  const isEn = language === 'en';
  const hasLowTraffic = insights.some((i) => i.id === 'LOW_TRAFFIC_BUCKET');

  if (intent === 'REVENUE_7D') {
    return isEn
      ? [
          { label: 'Combo contribution', query: 'How are combos performing?' },
          { label: 'Occupancy by room', query: 'Room occupancy breakdown' },
          { label: 'Peak & off-peak slots', query: 'Analyze peak and off-peak time slots' },
        ]
      : [
          { label: 'Hiệu quả Combo', query: 'Hiệu quả bán combo giai đoạn này thế nào?' },
          { label: 'Lấp đầy theo phòng', query: 'Phòng nào lấp đầy cao nhất và thấp nhất?' },
          { label: 'Khung giờ cao điểm / vắng', query: 'Đề xuất khung giờ cháy vé và khung giờ vắng' },
        ];
  }

  if (intent === 'OCCUPANCY_REPORT') {
    return isEn
      ? [
          { label: 'Off-peak recommendations', query: 'Analyze off-peak time slots' },
          { label: 'Revenue reconciliation', query: 'Compare VERIFIED and SIMULATED revenue' },
        ]
      : [
          { label: 'Đề xuất khung giờ', query: 'Đề xuất khung giờ cháy vé và khung giờ vắng' },
          { label: 'Đối chiếu doanh thu', query: 'Đối chiếu doanh thu VERIFIED và SIMULATED' },
        ];
  }

  if (intent === 'COMBO_PERFORMANCE') {
    return isEn
      ? [
          { label: 'Full revenue split', query: 'Revenue overview VERIFIED vs SIMULATED' },
          { label: 'Off-peak combo ideas', query: 'Which time slots are slowest?' },
        ]
      : [
          { label: 'Tổng doanh thu thực / mô phỏng', query: 'Đối chiếu doanh thu VERIFIED và SIMULATED' },
          { label: 'Khung giờ cần đẩy combo', query: 'Khung giờ nào đang vắng khách nhất?' },
        ];
  }

  if (intent === 'LOW_TRAFFIC_SLOTS') {
    return isEn
      ? [
          { label: 'Room occupancy detail', query: 'Occupancy by room and room type' },
          { label: 'Combo performance', query: 'Combo performance in this window' },
        ]
      : [
          { label: 'Chi tiết từng phòng', query: 'Tỷ lệ lấp đầy theo từng phòng chiếu' },
          { label: 'Hiệu quả bán combo', query: 'Combo bán thế nào trong giai đoạn này?' },
        ];
  }

  return isEn
    ? [
        { label: 'Revenue VERIFIED / SIMULATED', query: 'Revenue reconciliation' },
        { label: hasLowTraffic ? 'Off-peak slots' : 'Room occupancy', query: hasLowTraffic ? 'Analyze off-peak slots' : 'Room occupancy breakdown' },
        { label: 'Combo performance', query: 'Combo performance' },
      ]
    : [
        { label: 'Đối chiếu doanh thu', query: 'Đối chiếu doanh thu VERIFIED và SIMULATED' },
        { label: hasLowTraffic ? 'Khung giờ vắng & cao điểm' : 'Lấp đầy theo phòng', query: hasLowTraffic ? 'Đề xuất khung giờ cháy vé và khung giờ vắng' : 'Tỷ lệ lấp đầy theo phòng chiếu' },
        { label: 'Hiệu quả Combo', query: 'Hiệu quả bán combo bắp nước' },
      ];
};

const formatDeltaVi = (deltaObj, isMoney = false, suffix = '') => {
  if (!deltaObj) return '';
  if (deltaObj.status === 'NO_PREVIOUS_DATA') return '(chưa có dữ liệu kỳ trước)';
  if (deltaObj.status === 'FLAT_ZERO' || deltaObj.status === 'FLAT') return '(đi ngang so với kỳ trước)';
  const dir = deltaObj.absDelta > 0 ? 'tăng' : 'giảm';
  const mag = isMoney ? formatVND(Math.abs(deltaObj.absDelta)) : `${Math.abs(deltaObj.absDelta)}${suffix}`;
  const pctPart = deltaObj.pctDelta !== null ? `, ${Math.abs(deltaObj.pctDelta)}%` : '';
  return `(${dir} ${mag}${pctPart} so với kỳ trước)`;
};

/**
 * Sinh câu trả lời rule-based tự nhiên (Persona Trợ lý AVEN: xưng "em", gọi "Quản lý"):
 * Mở bằng con số chính -> 1-2 nhận định có bằng chứng -> 1 gợi ý hành động cụ thể.
 * Mọi con số xuất hiện đều lấy 100% từ payload đã tổng hợp.
 */
export const buildNaturalAnalystReply = ({
  intent = 'OVERVIEW_BRIEFING',
  windowInfo = { days: 7, label: '' },
  occupancy = {},
  revenue = {},
  comparison = null,
  insights = [],
  lowTraffic = { isSmallSample: false, lowBuckets: [], actionPreviews: [] },
  language = 'vi',
} = {}) => {
  const isEn = language === 'en';
  const totalShowtimes = Number(occupancy.totalShowtimes || 0);
  const totalOrders = Number(revenue.totalOrders || 0);

  if (totalShowtimes === 0 && totalOrders === 0) {
    return isEn
      ? `Hi Manager, I do not have showtime or paid booking data for **${windowInfo.label}** yet. You can switch to a wider window (14 or 30 days) to check earlier activity.`
      : `Dạ Quản lý, em chưa có số liệu suất chiếu hay đơn thanh toán nào trong giai đoạn **${windowInfo.label}**. Quản lý có thể chuyển sang cửa sổ dài hơn (14 ngày hoặc 30 ngày) để em kiểm tra thêm ạ.`;
  }

  const truncatedNoteVi = comparison?.truncated
    ? '\n\n*Lưu ý: Dữ liệu giai đoạn này chạm giới hạn quét tối đa nên em không đưa kết luận so sánh kỳ trước để tránh sai lệch.*'
    : '';
  const smallSampleNoteVi = lowTraffic?.isSmallSample
    ? `\n\n*Lưu ý: Mẫu dữ liệu còn nhỏ (${totalShowtimes} suất chiếu) nên các nhận định trên chỉ mang tính tham khảo, Quản lý nên theo dõi thêm ạ.*`
    : '';
  const topRoom = occupancy.byRoom?.[0] || null;
  const bottomRoom =
    Array.isArray(occupancy.byRoom) && occupancy.byRoom.length > 1
      ? occupancy.byRoom[occupancy.byRoom.length - 1]
      : null;
  const topCombo = revenue.topCombos?.[0] || null;
  const activeBuckets = (occupancy.byTimeBucket || []).filter((b) => Number(b.showtimes || 0) > 0);
  const peakBucket =
    activeBuckets.length > 0 ? [...activeBuckets].sort((a, b) => b.occupancyRate - a.occupancyRate)[0] : null;
  const lowestBucket = lowTraffic?.lowBuckets?.[0] || null;

  if (isEn) {
    const revLine = `Verified **${formatVND(revenue.verifiedRevenue)}** (${revenue.verifiedOrders || 0} orders) | Simulated **${formatVND(revenue.simulatedRevenue)}** (${revenue.simulatedOrders || 0} orders)`;
    const occLine = `Occupancy **${occupancy.overallOccupancyRate || 0}%** across **${totalShowtimes}** showtimes (screened **${occupancy.screened?.occupancyRate || 0}%**, upcoming **${occupancy.upcoming?.occupancyRate || 0}%**)`;
    return `Hi Manager, for **${windowInfo.label}**:\n• ${revLine}.\n• ${occLine}.\n• Combo revenue: **${formatVND(revenue.totalComboRevenue)}** (**${revenue.comboAttachRate || 0}%** attach rate).`;
  }

  if (intent === 'REVENUE_7D') {
    const verDelta = comparison && !comparison.truncated ? ` ${formatDeltaVi(comparison.verifiedRevenue, true)}` : '';
    const simDelta = comparison && !comparison.truncated ? ` ${formatDeltaVi(comparison.simulatedRevenue, true)}` : '';
    const leadInsight =
      insights.find((i) => i.id === 'ZERO_VERIFIED_REVENUE' || i.id === 'COMBO_DRIVER')?.evidence ||
      `Tỷ trọng combo đạt **${formatVND(revenue.totalComboRevenue)}** (**${revenue.comboAttachRate || 0}%** đơn có kèm combo).`;
    return `Dạ Quản lý, trong **${windowInfo.label}**, em ghi nhận doanh thu thực (VERIFIED) đạt **${formatVND(revenue.verifiedRevenue)}** (**${revenue.verifiedOrders || 0}** đơn)${verDelta} và doanh thu mô phỏng (SIMULATED) đạt **${formatVND(revenue.simulatedRevenue)}** (**${revenue.simulatedOrders || 0}** đơn)${simDelta}.\n• **Nhận định:** ${leadInsight}\n• **Gợi ý:** Quản lý nên theo dõi song song nguồn đơn xác minh và tiếp tục giữ các gói combo chủ lực${topCombo ? ` như **${topCombo.name}**` : ''} để kéo giá trị đơn hàng.${truncatedNoteVi}${smallSampleNoteVi}`;
  }

  if (intent === 'OCCUPANCY_REPORT') {
    const screenedDelta =
      comparison && !comparison.truncated
        ? ` ${formatDeltaVi(comparison.screenedOccupancyRate, false, ' điểm %')}`
        : '';
    const roomCompare =
      topRoom && bottomRoom
        ? `Phòng dẫn đầu là **${topRoom.roomName}** (**${topRoom.occupancyRate}%**), thấp nhất là **${bottomRoom.roomName}** (**${bottomRoom.occupancyRate}%**).`
        : topRoom
          ? `Phòng dẫn đầu là **${topRoom.roomName}** (**${topRoom.occupancyRate}%**).`
          : '';
    return `Dạ Quản lý, em tổng hợp tỷ lệ lấp đầy chung trong **${windowInfo.label}** đạt **${occupancy.overallOccupancyRate || 0}%** trên **${totalShowtimes}** suất (đã chiếu **${occupancy.screened?.occupancyRate || 0}%**${screenedDelta} so cùng cơ sở suất đã chiếu; sắp chiếu **${occupancy.upcoming?.occupancyRate || 0}%**).\n• **Nhận định:** ${roomCompare || 'Tỷ lệ ghế BOOKED được tính trên đúng sức chứa vật lý từng phòng.'}\n• **Gợi ý:** Quản lý có thể cân nhắc ưu tiên phim hút khách cho nhóm phòng có tỷ lệ lấp đầy cao và rà soát khung giờ của phòng thấp nhất.${truncatedNoteVi}${smallSampleNoteVi}`;
  }

  if (intent === 'COMBO_PERFORMANCE') {
    const comboDelta = comparison && !comparison.truncated ? ` ${formatDeltaVi(comparison.totalComboRevenue, true)}` : '';
    const topLine = topCombo
      ? `**${topCombo.name}** dẫn đầu với **${topCombo.quantity}** phần (**${formatVND(topCombo.totalRevenue)}**).`
      : 'Chưa có sản phẩm combo nổi bật trong giai đoạn này.';
    return `Dạ Quản lý, em tổng hợp doanh thu combo bắp nước trong **${windowInfo.label}** đạt **${formatVND(revenue.totalComboRevenue)}**${comboDelta} (Thực: **${formatVND(revenue.verifiedComboRevenue)}** | Mô phỏng: **${formatVND(revenue.simulatedComboRevenue)}**), với **${revenue.comboAttachRate || 0}%** đơn có kèm combo.\n• **Nhận định:** ${topLine}\n• **Gợi ý:** Quản lý có thể kết hợp combo bán chạy cùng các khung giờ vắng để cải thiện đồng thời cả vé lẫn bắp nước.${truncatedNoteVi}${smallSampleNoteVi}`;
  }

  if (intent === 'LOW_TRAFFIC_SLOTS') {
    const peakLine = peakBucket
      ? `Khung hút khách nhất là **${peakBucket.bucket}** đạt **${peakBucket.occupancyRate}%** (**${peakBucket.showtimes}** suất).`
      : '';
    const lowLine = lowestBucket
      ? `Khung vắng nhất là **${lowestBucket.bucket}** chỉ đạt **${lowestBucket.occupancyRate}%** (**${lowestBucket.showtimes}** suất — dưới ngưỡng tham khảo **${LOW_TRAFFIC_REFERENCE_THRESHOLD_PCT}%**).`
      : `Hiện chưa có khung giờ nào dưới ngưỡng tham khảo **${LOW_TRAFFIC_REFERENCE_THRESHOLD_PCT}%**.`;
    return `Dạ Quản lý, em đã rà soát các khung giờ chiếu trong **${windowInfo.label}**: ${peakLine} ${lowLine}\n• **Gợi ý:** Quản lý nên cân nhắc ưu tiên phim hot vào khung **${peakBucket?.bucket || '20:00-24:00'}** và xem xét dời 1–2 suất ít khách từ khung vắng hoặc chạy kèm ưu đãi combo.${truncatedNoteVi}${smallSampleNoteVi}`;
  }

  // OVERVIEW_BRIEFING
  const screenedDelta =
    comparison && !comparison.truncated
      ? ` ${formatDeltaVi(comparison.screenedOccupancyRate, false, ' điểm %')}`
      : '';
  const topInsightLine = insights[0]?.evidence
    ? `\n• **Điểm đáng chú ý:** ${insights[0].evidence}`
    : '';
  return `Dạ Quản lý, tóm tắt vận hành **${windowInfo.label}**: doanh thu thực (VERIFIED) **${formatVND(revenue.verifiedRevenue)}** (**${revenue.verifiedOrders || 0}** đơn), mô phỏng (SIMULATED) **${formatVND(revenue.simulatedRevenue)}** (**${revenue.simulatedOrders || 0}** đơn); lấp đầy chung **${occupancy.overallOccupancyRate || 0}%** (suất đã chiếu **${occupancy.screened?.occupancyRate || 0}%**${screenedDelta}); combo **${formatVND(revenue.totalComboRevenue)}** (**${revenue.comboAttachRate || 0}%** đơn).${topInsightLine}\n• **Gợi ý:** Quản lý muốn em đi sâu vào doanh thu, phòng chiếu hay khung giờ nào cứ nhắn em nhé!${truncatedNoteVi}${smallSampleNoteVi}`;
};
