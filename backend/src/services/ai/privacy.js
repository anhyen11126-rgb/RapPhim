const sensitivePatterns = [
  /\b(?:mongodb(?:\+srv)?|postgres(?:ql)?|mysql|redis):\/\/[^\s"'<>]+/gi,
  /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi,
  /\beyJ[\w-]+\.[\w-]+\.[\w-]+/g,
  /\b(?:AIza[\w-]{20,}|sk-[\w-]{16,}|gh[pousr]_[\w]{16,})\b/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /(?:password|passwd|secret|(?:[\w]+[_-])?(?:api[_ -]?key|jwt[_ -]?secret|access[_ -]?token)|mật khẩu|otp)\s*[:=]\s*(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;]+)/giu,
  /(?:\botp\b|mã xác thực|verification code)\s*(?:(?:là|is)\s+)?\d{4,8}(?!\d)/giu,
  /[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi,
  /(?<![\w.])(?:\+84|0084|0)(?:[ .()-]*\d){9,10}(?![ .()-]*\d)/g,
  /(?<![\w.])(?:\d[ -]?){12,19}(?!\d)/g,
  /\b(?:MTX-[a-f0-9]{32}|SBX-[\w-]{6,}|DVN-(?=[\w-]*\d)[\w-]{3,})\b/gi,
  /(?:mã (?:đặt vé|booking|vé|đơn(?: hàng)?)|booking (?:code|reference)|order (?:id|code))\s*[:=]?\s*(?=[\w-]*\d)[\w-]{4,}/giu,
];

export function redactAvenText(value, identity = {}) {
  let text = String(value ?? '').normalize('NFKC');
  for (const name of [identity.userName, identity.verifiedName]) {
    const normalizedName = String(name ?? '').trim().normalize('NFKC');
    if (normalizedName.length >= 2) {
      text = text.replace(new RegExp(RegExp.escape(normalizedName), 'giu'), '[REDACTED]');
    }
  }
  for (const pattern of sensitivePatterns) {
    text = text.replace(pattern, '[REDACTED]');
  }
  return text;
}
