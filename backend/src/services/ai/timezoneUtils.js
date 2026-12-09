/**
 * Utilities xử lý ngày giờ chuẩn theo múi giờ Việt Nam (Asia/Ho_Chi_Minh - UTC+7)
 * Đảm bảo tính nhất quán tuyệt đối dù server chạy ở UTC hay bất kỳ timezone nào.
 */

export const VN_TIMEZONE = 'Asia/Ho_Chi_Minh';
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

/**
 * Bỏ dấu tiếng Việt phục vụ nhận diện biểu thức thời gian chính xác với ranh giới từ ASCII (\b)
 */
const stripTones = (str = '') =>
  String(str)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();

/**
 * Chuyển một Date hoặc chuỗi thời gian sang các thành phần lịch theo giờ Việt Nam (UTC+7)
 */
export const getVNDateParts = (inputDate = new Date()) => {
  const d = inputDate instanceof Date ? inputDate : new Date(inputDate);
  if (Number.isNaN(d.getTime())) {
    return null;
  }

  // Dịch sang mốc UTC+7 để đọc các trường bằng getUTC*
  const vnShifted = new Date(d.getTime() + VN_OFFSET_MS);
  const year = vnShifted.getUTCFullYear();
  const month = vnShifted.getUTCMonth() + 1; // 1-12
  const day = vnShifted.getUTCDate(); // 1-31
  const hour = vnShifted.getUTCHours(); // 0-23
  const minute = vnShifted.getUTCMinutes(); // 0-59
  const dayOfWeek = vnShifted.getUTCDay(); // 0 (CN) - 6 (Thứ 7)

  const pad = (n) => String(n).padStart(2, '0');
  const dateKey = `${year}-${pad(month)}-${pad(day)}`;
  const displayDate = `${pad(day)}/${pad(month)}/${year}`;
  const displayShortDate = `${pad(day)}/${pad(month)}`;
  const timeStr = `${pad(hour)}:${pad(minute)}`;

  return {
    year,
    month,
    day,
    hour,
    minute,
    dayOfWeek,
    isWeekend: dayOfWeek === 0 || dayOfWeek === 6,
    dateKey,
    displayDate,
    displayShortDate,
    timeStr,
    timestamp: d.getTime(),
  };
};

/**
 * Tạo đối tượng Date (mốc thực UTC) từ năm, tháng, ngày, giờ, phút theo múi giờ Asia/Ho_Chi_Minh
 */
export const createVNDate = (year, month, day, hour = 0, minute = 0, second = 0, ms = 0) => {
  const utcMillis = Date.UTC(year, month - 1, day, hour, minute, second, ms) - VN_OFFSET_MS;
  return new Date(utcMillis);
};

/**
 * Lấy khoảng đầu ngày (00:00:00.000) và cuối ngày (23:59:59.999) theo giờ Việt Nam
 */
export const getVNDayBounds = (year, month, day) => {
  return {
    startOfDay: createVNDate(year, month, day, 0, 0, 0, 0),
    endOfDay: createVNDate(year, month, day, 23, 59, 59, 999),
  };
};

/**
 * Nhãn ngày tương đối so với thời điểm hiện tại (hôm nay / ngày mai / ngày kia / ngày DD/MM/YYYY)
 * Tuyệt đối không gắn nhãn "hôm nay" cho mọi suất chiếu khác ngày.
 */
export const getRelativeDayLabel = (targetDate, nowDate = new Date()) => {
  const targetParts = getVNDateParts(targetDate);
  const nowParts = getVNDateParts(nowDate);
  if (!targetParts || !nowParts) return '';

  const targetDayStart = createVNDate(targetParts.year, targetParts.month, targetParts.day).getTime();
  const nowDayStart = createVNDate(nowParts.year, nowParts.month, nowParts.day).getTime();
  const diffDays = Math.round((targetDayStart - nowDayStart) / (24 * 60 * 60 * 1000));

  if (diffDays === 0) return `hôm nay (${targetParts.displayShortDate})`;
  if (diffDays === 1) return `ngày mai (${targetParts.displayShortDate})`;
  if (diffDays === 2) return `ngày kia (${targetParts.displayShortDate})`;
  return `ngày ${targetParts.displayDate}`;
};

/**
 * Trích xuất yêu cầu ngày chiếu từ câu hỏi người dùng (hôm nay, ngày mai, ngày kia, hoặc DD/MM[/YYYY])
 */
export const parseVietnameseDateFromText = (text = '', nowDate = new Date()) => {
  const lower = String(text || '')
    .toLowerCase()
    .replace(/\bchiếu\s+này\b/gi, 'chieu_this')
    .trim();
  const noTone = stripTones(lower).replace(/\b(suat|lich)\s+chieu\s+nay\b/gi, '$1 chieu_this');
  const nowParts = getVNDateParts(nowDate);
  if (!nowParts) return null;

  // 1b. Hôm qua / ngày hôm qua (-1 ngày) -> đánh dấu ngày đã qua
  if (/\b(hom\s+qua|ngay\s+hom\s+qua|toi\s+qua|dem\s+qua|yesterday|last\s+night)\b/i.test(noTone)) {
    const target = new Date(nowDate.getTime() - 24 * 60 * 60 * 1000);
    const parts = getVNDateParts(target);
    const bounds = getVNDayBounds(parts.year, parts.month, parts.day);
    return {
      type: 'YESTERDAY',
      isPastDate: true,
      dateKey: parts.dateKey,
      displayDate: parts.displayDate,
      displayShortDate: parts.displayShortDate,
      label: `hôm qua (${parts.displayShortDate})`,
      labelEn: `yesterday (${parts.displayShortDate})`,
      ...bounds,
    };
  }

  // 1. Kiểm tra định dạng ngày cụ thể DD/MM/YYYY hoặc DD-MM-YYYY hoặc DD/MM
  const explicitDateMatch = noTone.match(
    /\b(?:ngay\s*|on\s*)?(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](\d{2,4}))?\b/i
  );
  if (explicitDateMatch) {
    const day = Number(explicitDateMatch[1]);
    const month = Number(explicitDateMatch[2]);
    let year = explicitDateMatch[3] ? Number(explicitDateMatch[3]) : nowParts.year;
    if (year < 100) year += 2000;

    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const target = createVNDate(year, month, day, 12, 0, 0);
      const parts = getVNDateParts(target);
      if (parts.day !== day || parts.month !== month) return { type: 'INVALID_DATE' };
      const bounds = getVNDayBounds(parts.year, parts.month, parts.day);
      const isPastDate = parts.dateKey < nowParts.dateKey;
      return {
        type: 'SPECIFIC_DATE',
        isPastDate,
        dateKey: parts.dateKey,
        displayDate: parts.displayDate,
        displayShortDate: parts.displayShortDate,
        label: getRelativeDayLabel(target, nowDate),
        labelEn: parts.dateKey === nowParts.dateKey ? `today (${parts.displayShortDate})` : `on ${parts.displayDate}`,
        ...bounds,
      };
    }
  }

  if (explicitDateMatch) return { type: 'INVALID_DATE' };

  // 2. Ngày kia / ngày mốt (+2 ngày)
  if (/\b(ngay\s+kia|ngay\s+mot|hom\s+kia|day\s+after\s+tomorrow)\b/i.test(noTone)) {
    const target = new Date(nowDate.getTime() + 2 * 24 * 60 * 60 * 1000);
    const parts = getVNDateParts(target);
    const bounds = getVNDayBounds(parts.year, parts.month, parts.day);
    return {
      type: 'DAY_AFTER',
      isPastDate: false,
      dateKey: parts.dateKey,
      displayDate: parts.displayDate,
      displayShortDate: parts.displayShortDate,
      label: `ngày kia (${parts.displayShortDate})`,
      labelEn: `the day after tomorrow (${parts.displayShortDate})`,
      ...bounds,
    };
  }

  // 3. Ngày mai / tối mai / sáng mai / chiều mai / trưa mai (+1 ngày)
  if (/\b(ngay\s+mai|con\s+mai|toi\s+mai|sang\s+mai|chieu\s+mai|trua\s+mai|dem\s+mai|hom\s+sau|tomorrow)\b/i.test(noTone)) {
    const target = new Date(nowDate.getTime() + 24 * 60 * 60 * 1000);
    const parts = getVNDateParts(target);
    const bounds = getVNDayBounds(parts.year, parts.month, parts.day);
    return {
      type: 'TOMORROW',
      isPastDate: false,
      dateKey: parts.dateKey,
      displayDate: parts.displayDate,
      displayShortDate: parts.displayShortDate,
      label: `ngày mai (${parts.displayShortDate})`,
      labelEn: `tomorrow (${parts.displayShortDate})`,
      ...bounds,
    };
  }

  // 4. Hôm nay / tối nay / chiều nay / sáng nay / trưa nay / đêm nay / bây giờ / today / tonight
  if (
    /\b(hom\s+nay|toi\s+nay|chieu\s+nay|sang\s+nay|trua\s+nay|dem\s+nay|bay\s+gio|hien\s+tai|today|tonight|2day|2nite|this\s+evening|this\s+afternoon|this\s+morning)\b/i.test(
      noTone
    )
  ) {
    const bounds = getVNDayBounds(nowParts.year, nowParts.month, nowParts.day);
    return {
      type: 'TODAY',
      isPastDate: false,
      dateKey: nowParts.dateKey,
      displayDate: nowParts.displayDate,
      displayShortDate: nowParts.displayShortDate,
      label: `hôm nay (${nowParts.displayShortDate})`,
      labelEn: `today (${nowParts.displayShortDate})`,
      ...bounds,
    };
  }

  //Helper tạo DATE_RANGE theo giờ Việt Nam
  const buildDateRange = (type, startOffsetDays, endOffsetDays, label, labelEn) => {
    const startTarget = new Date(nowDate.getTime() + startOffsetDays * 24 * 60 * 60 * 1000);
    const endTarget = new Date(nowDate.getTime() + endOffsetDays * 24 * 60 * 60 * 1000);
    const startParts = getVNDateParts(startTarget);
    const endParts = getVNDateParts(endTarget);
    const startBounds = getVNDayBounds(startParts.year, startParts.month, startParts.day);
    const endBounds = getVNDayBounds(endParts.year, endParts.month, endParts.day);
    return {
      type,
      isPastDate: false,
      dateKey: startParts.dateKey === endParts.dateKey ? startParts.dateKey : null,
      startDateKey: startParts.dateKey,
      endDateKey: endParts.dateKey,
      displayDate:
        startParts.dateKey === endParts.dateKey
          ? startParts.displayDate
          : `${startParts.displayShortDate} - ${endParts.displayDate}`,
      displayShortDate:
        startParts.dateKey === endParts.dateKey
          ? startParts.displayShortDate
          : `${startParts.displayShortDate} - ${endParts.displayShortDate}`,
      label,
      labelEn,
      startOfDay: startBounds.startOfDay,
      endOfDay: endBounds.endOfDay,
    };
  };

  // 5. Cuối tuần sau / Next weekend
  if (/\b(cuoi\s+tuan\s+(sau|toi)|next\s+(?:week\s*end|wknd))\b/i.test(noTone)) {
    const dow = nowParts.dayOfWeek; // 0 = CN, 6 = T7
    const daysToThisSat = dow === 6 ? 0 : (6 - dow + 7) % 7;
    const satOffset = dow === 0 ? 6 : daysToThisSat + 7;
    const sunOffset = satOffset + 1;
    const satP = getVNDateParts(new Date(nowDate.getTime() + satOffset * 24 * 60 * 60 * 1000));
    const sunP = getVNDateParts(new Date(nowDate.getTime() + sunOffset * 24 * 60 * 60 * 1000));
    return buildDateRange(
      'DATE_RANGE',
      satOffset,
      sunOffset,
      `cuối tuần sau (${satP.displayShortDate} - ${sunP.displayShortDate})`,
      `next weekend (${satP.displayShortDate} - ${sunP.displayShortDate})`
    );
  }

  // 6. Cuối tuần này / Cuối tuần / This weekend
  if (/\b(cuoi\s+tuan(?:\s+nay)?|this\s+(?:week\s*end|wknd)|week\s*end|wknd)\b/i.test(noTone)) {
    const dow = nowParts.dayOfWeek;
    const startOffset = dow === 6 || dow === 0 ? 0 : 6 - dow;
    const endOffset = dow === 0 ? 0 : 7 - dow;
    const startP = getVNDateParts(new Date(nowDate.getTime() + startOffset * 24 * 60 * 60 * 1000));
    const endP = getVNDateParts(new Date(nowDate.getTime() + endOffset * 24 * 60 * 60 * 1000));
    const spanVi = startOffset === endOffset ? startP.displayShortDate : `${startP.displayShortDate} - ${endP.displayShortDate}`;
    return buildDateRange(
      'DATE_RANGE',
      startOffset,
      endOffset,
      `cuối tuần (${spanVi})`,
      `this weekend (${spanVi})`
    );
  }

  // 7. Tuần sau / Tuần tới / Next week
  if (/\b(tuan\s+(sau|toi)|next\s+week|nxt\s+week)\b/i.test(noTone)) {
    const dow = nowParts.dayOfWeek;
    const nextMonOffset = dow === 0 ? 1 : 8 - dow;
    const nextSunOffset = nextMonOffset + 6;
    const monP = getVNDateParts(new Date(nowDate.getTime() + nextMonOffset * 24 * 60 * 60 * 1000));
    const sunP = getVNDateParts(new Date(nowDate.getTime() + nextSunOffset * 24 * 60 * 60 * 1000));
    return buildDateRange(
      'DATE_RANGE',
      nextMonOffset,
      nextSunOffset,
      `tuần sau (${monP.displayShortDate} - ${sunP.displayShortDate})`,
      `next week (${monP.displayShortDate} - ${sunP.displayShortDate})`
    );
  }

  // 8. Tuần này / This week
  if (/\b(tuan\s+nay|this\s+week)\b/i.test(noTone)) {
    const dow = nowParts.dayOfWeek;
    const endOffset = dow === 0 ? 0 : 7 - dow;
    const endP = getVNDateParts(new Date(nowDate.getTime() + endOffset * 24 * 60 * 60 * 1000));
    return buildDateRange(
      'DATE_RANGE',
      0,
      endOffset,
      `tuần này (${nowParts.displayShortDate} - ${endP.displayShortDate})`,
      `this week (${nowParts.displayShortDate} - ${endP.displayShortDate})`
    );
  }

  // 9. Thứ trong tuần (tránh bắt nhầm số thứ tự như "phim thứ 2", "suất thứ 3", "cái thứ 2")
  const isOrdinalItemRef =
    /\b(?:phim|bo\s+phim|bo|cai|lua\s+chon|muc|suat|ca|khung\s+gio)(?:\s+chieu)?\s+thu\s+\d+\b/i.test(noTone) &&
    !/\b(vao|ngay|trong|dip|tuan)\s+thu\b/i.test(noTone);
  if (!isOrdinalItemRef) {
    const weekdayPatterns = [
      { dow: 1, label: 'Thứ 2', labelEn: 'Monday', regex: /\b(?:(?:vao|ngay|sang|chieu|toi)\s+)?(?:thu\s*(?:2|hai)|t2|monday|(?:on|this|next)\s+mon)\b/i },
      { dow: 2, label: 'Thứ 3', labelEn: 'Tuesday', regex: /\b(?:(?:vao|ngay|sang|chieu|toi)\s+)?(?:thu\s*(?:3|ba)|t3|tuesday|(?:on|this|next)\s+tue)\b/i },
      { dow: 3, label: 'Thứ 4', labelEn: 'Wednesday', regex: /\b(?:(?:vao|ngay|sang|chieu|toi)\s+)?(?:thu\s*(?:4|tu)|t4|wednesday|(?:on|this|next)\s+wed)\b/i },
      { dow: 4, label: 'Thứ 5', labelEn: 'Thursday', regex: /\b(?:(?:vao|ngay|sang|chieu|toi)\s+)?(?:thu\s*(?:5|nam)|t5|thursday|(?:on|this|next)\s+thu)\b/i },
      { dow: 5, label: 'Thứ 6', labelEn: 'Friday', regex: /\b(?:(?:vao|ngay|sang|chieu|toi)\s+)?(?:thu\s*(?:6|sau)|t6|friday|(?:on|this|next)\s+fri)\b/i },
      { dow: 6, label: 'Thứ 7', labelEn: 'Saturday', regex: /\b(?:(?:vao|ngay|sang|chieu|toi)\s+)?(?:thu\s*(?:7|bay)|t7|saturday|(?:on|this|next)\s+sat)\b/i },
      { dow: 0, label: 'Chủ Nhật', labelEn: 'Sunday', regex: /\b(?:(?:vao|ngay|sang|chieu|toi)\s+)?(?:chu\s*nhat|cn|sunday|(?:on|this|next)\s+sun)\b/i },
    ];
    // Chỉ khớp "thứ 2/3/4/5" bằng chữ nếu có giới từ thời gian hoặc dạng viết tắt t2..t7/English/Chủ Nhật/Thứ 6/7
    for (const wp of weekdayPatterns) {
      const m = noTone.match(wp.regex);
      if (!m) continue;
      const matchedStr = m[0].toLowerCase();
      const isAmbiguousWordOrdinal = /^thu\s+(hai|ba|tu|nam|sau|bay)$/i.test(matchedStr.trim());
      if (isAmbiguousWordOrdinal && !/\b(vao|ngay|tuan|lich|phim\s+nao|uu\s+dai|khuyen\s+mai|dong\s+gia|chieu\s+thu)\b/i.test(noTone)) {
        continue;
      }
      const offsetDays = (wp.dow - nowParts.dayOfWeek + 7) % 7;
      const target = new Date(nowDate.getTime() + offsetDays * 24 * 60 * 60 * 1000);
      const parts = getVNDateParts(target);
      const bounds = getVNDayBounds(parts.year, parts.month, parts.day);
      return {
        type: 'WEEKDAY',
        isPastDate: false,
        dateKey: parts.dateKey,
        displayDate: parts.displayDate,
        displayShortDate: parts.displayShortDate,
        label: `${wp.label} (${parts.displayShortDate})`,
        labelEn: `${wp.labelEn} (${parts.displayShortDate})`,
        ...bounds,
      };
    }
  }

  return null;
};

/**
 * Trích xuất bộ lọc khung giờ từ câu hỏi người dùng
 */
export const parseTimeFilterFromText = (text = '') => {
  const lower = String(text || '')
    .toLowerCase()
    .replace(/\bchiếu\s+này\b/gi, 'chieu_this');
  const noTone = stripTones(lower).replace(/\b(suat|lich)\s+chieu\s+nay\b/gi, '$1 chieu_this');

  // Khoảng giờ: "từ 21h đến 22h", "21h-22h", "21h - 22h"
  const rangeMatch = noTone.match(
    /\b(?:tu\s*)?(\d{1,2})(?:h|:)(\d{2})?\s*(?:den|toi|\-|–)\s*(\d{1,2})(?:h|:)?(\d{2})?\b/i
  );
  if (rangeMatch) {
    const startH = Number(rangeMatch[1]);
    const startM = rangeMatch[2] ? Number(rangeMatch[2]) : 0;
    const endH = Number(rangeMatch[3]);
    const endM = rangeMatch[4] ? Number(rangeMatch[4]) : 59;
    if (startH >= 0 && startH <= 23 && endH >= 0 && endH <= 23) {
      return {
        type: 'RANGE',
        minMinutes: startH * 60 + startM,
        maxMinutes: endH * 60 + endM,
        label: `từ ${String(startH).padStart(2, '0')}:${String(startM).padStart(2, '0')} đến ${String(endH).padStart(2, '0')}:${String(endM).padStart(2, '0')}`,
      };
    }
  }

  // Sau X giờ: "sau 19h", "sau 20:00", "từ 19h trở đi"
  const afterMatch = noTone.match(/\b(?:sau|tu)\s*(\d{1,2})(?:h|:)(\d{2})?\s*(?:gio|tro\s+di|toi)?\b/i);
  if (afterMatch && !noTone.includes('tu khoa')) {
    let h = Number(afterMatch[1]);
    const m = afterMatch[2] ? Number(afterMatch[2]) : 0;
    if (h < 12 && /\b(toi|chieu|dem)\b/i.test(noTone)) h += 12;
    if (h >= 0 && h <= 23) {
      return {
        type: 'AFTER',
        minMinutes: h * 60 + m,
        maxMinutes: 23 * 60 + 59,
        label: `sau ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`,
      };
    }
  }

  // Trước X giờ: "trước 17h"
  const beforeMatch = noTone.match(/\btruoc\s*(\d{1,2})(?:h|:)(\d{2})?\b/i);
  if (beforeMatch) {
    const h = Number(beforeMatch[1]);
    const m = beforeMatch[2] ? Number(beforeMatch[2]) : 0;
    if (h >= 0 && h <= 23) {
      return {
        type: 'BEFORE',
        minMinutes: 0,
        maxMinutes: h * 60 + m,
        label: `trước ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`,
      };
    }
  }

  // Giờ cụ thể: "lúc 21:15", "suất 19h30", "20:00", "21h15"
  const exactMatch = noTone.match(/\b(?:luc|suat|gio|vao)?\s*(\d{1,2})(?:h|:)(\d{2})\b/i);
  if (exactMatch) {
    const h = Number(exactMatch[1]);
    const m = Number(exactMatch[2]);
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      const exactTime = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
      return {
        type: 'EXACT',
        exactTime,
        minMinutes: h * 60 + m,
        maxMinutes: h * 60 + m,
        label: `lúc ${exactTime}`,
      };
    }
  }

  // Giờ chẵn dạng "lúc 20h", "suất 19h"
  const hourOnlyMatch = noTone.match(/\b(?:luc|suat)\s*(\d{1,2})\s*(?:h|gio)\b/i);
  if (hourOnlyMatch) {
    let h = Number(hourOnlyMatch[1]);
    if (h < 12 && /\b(toi|dem|chieu)\b/i.test(noTone)) h += 12;
    if (h >= 0 && h <= 23) {
      const exactTime = `${String(h).padStart(2, '0')}:00`;
      return {
        type: 'HOUR',
        exactTime,
        minMinutes: h * 60,
        maxMinutes: h * 60 + 59,
        label: `khoảng ${h}h`,
      };
    }
  }

  // Giờ cụ thể tiếng Anh dạng "7pm", "7:30pm", "at 8 pm", "after 7pm"
  const ampmAfterMatch = noTone.match(/\bafter\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i);
  if (ampmAfterMatch) {
    let h = Number(ampmAfterMatch[1]);
    const m = ampmAfterMatch[2] ? Number(ampmAfterMatch[2]) : 0;
    const mer = ampmAfterMatch[3].toLowerCase();
    if (mer === 'pm' && h < 12) h += 12;
    if (mer === 'am' && h === 12) h = 0;
    return {
      type: 'AFTER',
      minMinutes: h * 60 + m,
      maxMinutes: 23 * 60 + 59,
      label: `sau ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`,
      labelEn: `after ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`,
    };
  }

  const ampmExactMatch = noTone.match(/\b(?:at\s*)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i);
  if (ampmExactMatch) {
    let h = Number(ampmExactMatch[1]);
    const m = ampmExactMatch[2] ? Number(ampmExactMatch[2]) : 0;
    const mer = ampmExactMatch[3].toLowerCase();
    if (mer === 'pm' && h < 12) h += 12;
    if (mer === 'am' && h === 12) h = 0;
    const exactTime = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    return {
      type: ampmExactMatch[2] ? 'EXACT' : 'HOUR',
      exactTime,
      minMinutes: h * 60 + (ampmExactMatch[2] ? m : 0),
      maxMinutes: h * 60 + (ampmExactMatch[2] ? m : 59),
      label: `lúc ${exactTime}`,
      labelEn: `at ${exactTime}`,
    };
  }

  // Buổi trong ngày
  if (/\b(suat\s+khuya|dem\s+khuya|sau\s+22h|late\s+night)\b/i.test(noTone)) {
    return {
      type: 'PERIOD',
      period: 'LATE_NIGHT',
      minMinutes: 22 * 60,
      maxMinutes: 23 * 60 + 59,
      label: 'suất khuya (từ 22:00)',
      labelEn: 'late night (from 22:00)',
    };
  }
  if (/\b(buoi\s+toi|toi\s+(?:hom\s+)?nay|toi\s+(?:ngay\s+)?mai|tonight|2nite|this\s+evening|tomorrow\s+night|tomorrow\s+evening|in\s+the\s+evening)\b/i.test(noTone)) {
    return {
      type: 'PERIOD',
      period: 'EVENING',
      minMinutes: 17 * 60,
      maxMinutes: 23 * 60 + 59,
      label: 'buổi tối (từ 17:00)',
      labelEn: 'evening (from 17:00)',
    };
  }
  if (/\b(buoi\s+chieu|chieu\s+nay|chieu\s+mai|this\s+afternoon|tomorrow\s+afternoon|in\s+the\s+afternoon)\b/i.test(noTone)) {
    return {
      type: 'PERIOD',
      period: 'AFTERNOON',
      minMinutes: 12 * 60,
      maxMinutes: 17 * 60 + 59,
      label: 'buổi chiều (12:00 - 17:59)',
      labelEn: 'afternoon (12:00 - 17:59)',
    };
  }
  if (/\b(buoi\s+sang|sang\s+nay|sang\s+mai|this\s+morning|tomorrow\s+morning|in\s+the\s+morning)\b/i.test(noTone)) {
    return {
      type: 'PERIOD',
      period: 'MORNING',
      minMinutes: 6 * 60,
      maxMinutes: 11 * 60 + 59,
      label: 'buổi sáng (trước 12:00)',
      labelEn: 'morning (before 12:00)',
    };
  }

  return null;
};
