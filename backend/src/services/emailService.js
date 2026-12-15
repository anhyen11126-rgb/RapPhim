import { sendGmailOtp } from './gmailOtpTransport.js';

export const isOtpEmail = email => typeof email === 'string' && email.trim().length <= 254
  && /^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/.test(email.trim());

export function getOtpEmailConfig(env = process.env) {
  const provider = env.OTP_EMAIL_PROVIDER?.trim().toLowerCase() || 'gmail';
  let config;
  switch (provider) {
    case 'gmail':
      if (env.GMAIL_OAUTH_SCOPE && env.GMAIL_OAUTH_SCOPE.trim() !== 'https://www.googleapis.com/auth/gmail.send') return null;
      config = { senderEmail: env.GMAIL_FROM_EMAIL?.trim(), clientId: env.GMAIL_OAUTH_CLIENT_ID?.trim(),
        clientSecret: env.GMAIL_OAUTH_CLIENT_SECRET?.trim(), refreshToken: env.GMAIL_OAUTH_REFRESH_TOKEN?.trim() };
      break;
    case 'brevo':
      config = { senderEmail: env.BREVO_SENDER_EMAIL?.trim(), apiKey: env.BREVO_API_KEY?.trim() };
      break;
    case 'mailjet':
      config = { senderEmail: env.MAILJET_FROM_EMAIL?.trim(), apiKey: env.MAILJET_API_KEY?.trim(),
        secretKey: env.MAILJET_SECRET_KEY?.trim() };
      break;
    default:
      return null;
  }
  return isOtpEmail(config.senderEmail) && Object.values(config).every(Boolean) ? { ...config, provider } : null;
}

export async function sendOtpEmail({ email, type, code: otpCode, config }) {
  const subject =
    type === 'reset_password'
      ? "[D'AVENOR CINEMA] Mã OTP Khôi phục mật khẩu tài khoản"
      : type === 'change_email' ? "[D'AVENOR CINEMA] Mã OTP xác nhận email mới"
      : type === 'change_phone' ? "[D'AVENOR CINEMA] Mã OTP đổi số điện thoại"
      : type === 'change_password' ? "[D'AVENOR CINEMA] Mã OTP đổi mật khẩu"
      : "[D'AVENOR CINEMA] Mã OTP Xác thực kích hoạt tài khoản";

  const title =
    type === 'reset_password'
      ? 'Khôi phục mật khẩu tài khoản'
      : type === 'change_email' ? 'Xác nhận email mới'
      : type === 'change_phone' ? 'Xác nhận đổi số điện thoại'
      : type === 'change_password' ? 'Xác nhận đổi mật khẩu'
      : 'Xác thực kích hoạt tài khoản';

  const introText =
    type === 'reset_password'
      ? "Bạn vừa gửi yêu cầu đặt lại mật khẩu cho tài khoản tại D'AVENOR CINEMA."
      : type === 'change_email' ? "Bạn vừa yêu cầu đổi email đăng nhập tại D'AVENOR CINEMA."
      : type === 'change_phone' ? "Bạn vừa yêu cầu đổi số điện thoại đăng nhập tại D'AVENOR CINEMA."
      : type === 'change_password' ? "Bạn vừa yêu cầu đổi mật khẩu trong hồ sơ tại D'AVENOR CINEMA."
      : "Chào mừng bạn gia nhập D'AVENOR CINEMA! Để hoàn tất kích hoạt tài khoản hội viên:";

  const htmlBody = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 560px; margin: 0 auto; background-color: #0b0f19; color: #e2e8f0; padding: 32px 24px; border-radius: 20px; border: 1px solid #1e293b;">
      <div style="text-align: center; margin-bottom: 24px;">
        <h1 style="color: #3b82f6; font-size: 22px; margin: 0; font-weight: 900; letter-spacing: 2px;">D'AVENOR CINEMA</h1>
        <p style="color: #94a3b8; font-size: 11px; margin: 4px 0 0; text-transform: uppercase; letter-spacing: 1px;">Hệ thống rạp chiếu phim kỹ thuật số</p>
      </div>

      <div style="background-color: #111827; padding: 26px 20px; border-radius: 16px; border: 1px solid #1f293d; text-align: center;">
        <h2 style="color: #ffffff; font-size: 18px; margin-top: 0; font-weight: 800;">${title}</h2>
        <p style="color: #cbd5e1; font-size: 13px; line-height: 1.6; margin: 8px 0 20px;">
          ${introText}<br/>Vui lòng sử dụng mã xác thực OTP 6 chữ số dưới đây:
        </p>

        <div style="margin: 20px auto; max-width: 280px; background: linear-gradient(135deg, rgba(37,99,235,0.15), rgba(245,158,11,0.1)); border: 1px dashed #3b82f6; padding: 16px; border-radius: 12px;">
          <span style="font-size: 10px; color: #93c5fd; text-transform: uppercase; font-weight: bold; display: block; margin-bottom: 6px;">Mã OTP của bạn (Hiệu lực 5 phút):</span>
          <div style="font-size: 36px; font-weight: 900; letter-spacing: 8px; color: #fbbf24; font-family: monospace;">
            ${otpCode}
          </div>
        </div>

        <p style="color: #94a3b8; font-size: 11px; line-height: 1.5; margin: 16px 0 0; border-top: 1px solid #1e293b; padding-top: 12px;">
          ⚠️ <em>Lưu ý: Tuyệt đối không chia sẻ mã này cho bất kỳ ai. Nhân viên D'AVENOR CINEMA không bao giờ yêu cầu cung cấp mã OTP của bạn.</em>
        </p>
      </div>

      <div style="text-align: center; margin-top: 24px; color: #64748b; font-size: 11px; line-height: 1.5;">
        Nếu bạn không thực hiện yêu cầu này, vui lòng bỏ qua email.<br/>
        © 2026 D'AVENOR CINEMA Entertainment Group.
      </div>
    </div>
  `;

  if (config.provider === 'gmail') return sendGmailOtp({ email, subject, html: htmlBody, config });
  if (config.provider === 'mailjet') return sendMailjetOtp({ email, subject, html: htmlBody, config });
  const response = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
    headers: { 'api-key': config.apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      sender: { name: "D'AVENOR CINEMA", email: config.senderEmail },
      to: [{ email }],
      subject,
      htmlContent: htmlBody,
    }),
  });
  if (response.status !== 201) {
    throw Object.assign(new Error('Brevo rejected OTP email'), { responseCode: response.status });
  }
  const result = await response.json();
  if (typeof result?.messageId !== 'string' || !result.messageId.trim()) {
    throw new Error('Brevo response has no message ID');
  }
  return { brevoMessageId: result.messageId };
}

async function sendMailjetOtp({ email, subject, html, config }) {
  const authorization = 'Basic ' + Buffer.from(config.apiKey + ':' + config.secretKey).toString('base64');
  const response = await fetch('https://api.mailjet.com/v3.1/send', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000),
    headers: { Authorization: authorization, 'Content-Type': 'application/json' },
    body: JSON.stringify({ Messages: [{ From: { Email: config.senderEmail, Name: "D'AVENOR CINEMA" },
      To: [{ Email: email }], Subject: subject, HTMLPart: html }] }),
  });
  if (!response.ok) throw Object.assign(new Error('Mailjet rejected OTP email'), { responseCode: response.status });
  const data = await response.json();
  const message = data?.Messages?.[0];
  const id = message?.To?.[0]?.MessageUUID;
  if (message?.Status !== 'success' || typeof id !== 'string' || !id.trim()) throw new Error('Mailjet did not accept OTP email');
  return { mailjetMessageId: id };
}
