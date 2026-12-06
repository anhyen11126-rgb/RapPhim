/**
 * Lớp kiểm chứng số liệu đầu ra cho Admin AI Copilot (Number-Guard).
 * Đảm bảo mọi con số xuất hiện trong câu trả lời của LLM (hoặc rule-based) đều tồn tại
 * trong JSON số liệu tổng hợp đã tính từ MongoDB — siết chặt dung sai với số tiền lớn.
 */

const collectNumericValues = (obj, outSet) => {
  if (obj === null || obj === undefined) return;
  if (typeof obj === 'number' && Number.isFinite(obj)) {
    outSet.add(obj);
    outSet.add(Math.abs(obj));
    return;
  }
  if (Array.isArray(obj)) {
    for (const item of obj) collectNumericValues(item, outSet);
    return;
  }
  if (typeof obj === 'object') {
    for (const val of Object.values(obj)) {
      collectNumericValues(val, outSet);
    }
  }
};

/**
 * Chuẩn hóa văn bản: loại bỏ các mẫu ngôn ngữ/thời gian không phải số liệu thống kê
 * để tránh chặn nhầm (false-positive) như "1–2 suất", "24/7", "7 ngày", "08:00-12:00", ngày trong windowLabel.
 */
const stripWhitelistedPatterns = (text = '', { windowLabel = '', days = null } = {}) => {
  let cleaned = String(text || '');

  // Bỏ số thứ tự đầu dòng (1. , 2. , 3) )
  cleaned = cleaned.replace(/(^|\n)\s*\d{1,2}[.)]\s+/g, '$1');

  // Bỏ các cụm cố định không phải số liệu KPI
  cleaned = cleaned
    .replace(/\b24\s*\/\s*7\b/gi, ' ')
    .replace(/\b1\s*[–-]\s*2\s*(?:suất|suat|slots?)\b/gi, ' ')
    .replace(/\b\d{1,2}:\d{2}\s*[–-]\s*\d{1,2}:\d{2}\b/g, ' ');

  // Bỏ chính xác chuỗi ngày dd/mm/yyyy xuất hiện trong windowLabel
  const dateMatches = String(windowLabel || '').match(/\b\d{1,2}\/\d{1,2}\/\d{4}\b/g) || [];
  for (const d of dateMatches) {
    cleaned = cleaned.split(d).join(' ');
  }

  // Bỏ cụm cửa sổ ngày (7 ngày / 14 ngày / 30 ngày)
  if (Number.isFinite(Number(days))) {
    const dayRegex = new RegExp(`\\b${Number(days)}\\s*(?:ngày|ngay|days?)\\b`, 'gi');
    cleaned = cleaned.replace(dayRegex, ' ');
  }
  cleaned = cleaned.replace(/\b(?:7|14|30)\s*(?:ngày|ngay|days?)\b/gi, ' ');

  return cleaned;
};

/**
 * Trích xuất tất cả con số kèm loại đơn vị ('VND_FULL' | 'VND_ABBREV' | 'PERCENT' | 'PLAIN') từ văn bản.
 */
export const extractNumbersFromReply = (text = '', meta = {}) => {
  const sanitized = stripWhitelistedPatterns(text, meta);
  const found = [];

  // Regex nhận diện:
  // - Tiền VN có dấu chấm ngăn nghìn + đơn vị đ/vnd: 538.970.000đ
  // - Tiền viết tắt: 538,97 triệu / 88.7k
  // - Phần trăm: 11.38% / 11,4%
  // - Số nguyên / thập phân thường
  const tokenRegex =
    /(?<![A-Za-z0-9_])(\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:[.,]\d+)?)\s*(đ|vnd|triệu|trieu|tr\b|nghìn|nghin|k\b|%)?/gi;

  let match;
  while ((match = tokenRegex.exec(sanitized)) !== null) {
    const rawNum = match[1];
    const rawUnit = (match[2] || '').toLowerCase().trim();
    const rawToken = match[0].trim();

    let kind = 'PLAIN';
    let value = NaN;

    if (rawUnit === 'đ' || rawUnit === 'vnd') {
      kind = 'VND_FULL';
      // 538.970.000 -> 538970000
      const normalized = /^\d{1,3}(?:\.\d{3})+$/.test(rawNum)
        ? rawNum.replace(/\./g, '')
        : rawNum.replace(/\./g, '').replace(',', '.');
      value = Number(normalized);
    } else if (rawUnit === 'triệu' || rawUnit === 'trieu' || rawUnit === 'tr') {
      kind = 'VND_ABBREV_M';
      value = Number(rawNum.replace(',', '.')) * 1_000_000;
    } else if (rawUnit === 'nghìn' || rawUnit === 'nghin' || rawUnit === 'k') {
      kind = 'VND_ABBREV_K';
      value = Number(rawNum.replace(',', '.')) * 1_000;
    } else if (rawUnit === '%') {
      kind = 'PERCENT';
      value = Number(rawNum.replace(',', '.'));
    } else {
      kind = 'PLAIN';
      if (/^\d{1,3}(?:\.\d{3})+$/.test(rawNum)) {
        value = Number(rawNum.replace(/\./g, ''));
      } else {
        value = Number(rawNum.replace(',', '.'));
      }
    }

    if (Number.isFinite(value)) {
      found.push({ raw: rawToken, value, kind });
    }
  }

  return found;
};

const isNumberAllowed = (token, allowedList) => {
  for (const allowed of allowedList) {
    const diff = Math.abs(token.value - allowed);

    if (token.kind === 'VND_FULL') {
      // Siết chặt với số tiền ghi đầy đủ (đ): chỉ chấp nhận sai số làm tròn <= 1đ
      if (diff <= 1) return true;
    } else if (token.kind === 'VND_ABBREV_M') {
      // Viết tắt theo triệu: sai số tối đa <= 0.5% và <= 50.000đ
      const cap = Math.min(50000, Math.abs(allowed) * 0.005);
      if (diff <= Math.max(1000, cap)) return true;
    } else if (token.kind === 'VND_ABBREV_K') {
      // Viết tắt theo nghìn/k: sai số tối đa <= 0.5% và <= 5.000đ
      const cap = Math.min(5000, Math.abs(allowed) * 0.005);
      if (diff <= Math.max(100, cap)) return true;
    } else if (token.kind === 'PERCENT') {
      // Phần trăm cho phép làm tròn 1 chữ số thập phân (vd 11.38% -> 11.4%)
      if (diff <= 0.15) return true;
    } else {
      // Số nguyên / đếm thường: khớp chính xác
      if (diff <= 0.01) return true;
    }
  }
  return false;
};

/**
 * Kiểm chứng toàn bộ con số trong `replyText` so với tập số hợp lệ trong `payloadObj`.
 */
export const verifyCopilotNumbers = (replyText = '', payloadObj = {}, meta = {}) => {
  const allowedSet = new Set();
  collectNumericValues(payloadObj, allowedSet);

  // Luôn cho phép 0 và số ngày cửa sổ
  allowedSet.add(0);
  if (Number.isFinite(Number(meta.days))) {
    allowedSet.add(Number(meta.days));
  }

  const allowedList = [...allowedSet];
  const extracted = extractNumbersFromReply(replyText, meta);
  const unexpectedNumbers = [];

  for (const token of extracted) {
    if (!isNumberAllowed(token, allowedList)) {
      unexpectedNumbers.push(token);
    }
  }

  return {
    valid: unexpectedNumbers.length === 0,
    checkedCount: extracted.length,
    unexpectedNumbers,
  };
};
