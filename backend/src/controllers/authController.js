import bcrypt from 'bcryptjs';
import { randomInt, randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import tls from 'node:tls';
import mongoose from 'mongoose';
import User from '../models/User.js';
import AdminUser from '../models/AdminUser.js';
import OtpVerification from '../models/OtpVerification.js';
import { parseAvatar } from '../services/avatarImage.js';

const __authFilename = fileURLToPath(import.meta.url);
const __authDirname = path.dirname(__authFilename);
const BACKEND_ENV_PATH = path.resolve(__authDirname, '../../.env');

// Hàm gửi Email trực tiếp qua giao thức SMTP TLS chuẩn của Google (smtp.gmail.com:465)
// Hoạt động 100% bằng thư viện gốc của Node.js ngay cả khi máy chưa chạy npm install nodemailer
const sendGmailViaNativeTls = ({ fromUser, appPassword, toEmail, subject, html }) => {
  return new Promise((resolve, reject) => {
    const cleanPass = appPassword.replace(/\s+/g, '');
    const socket = tls.connect(
      {
        host: 'smtp.gmail.com',
        port: 465,
        servername: 'smtp.gmail.com',
      },
      () => {}
    );

    socket.setEncoding('utf8');
    socket.setTimeout(15000, () => {
      socket.destroy();
      reject(new Error('Kết nối SMTP Gmail quá thời gian chờ (Timeout)'));
    });

    const encodedSubject = `=?UTF-8?B?${Buffer.from(subject, 'utf8').toString('base64')}?=`;
    const encodedHtml = Buffer.from(html, 'utf8')
      .toString('base64')
      .replace(/(.{76})/g, '$1\r\n');

    const mimeMessage = [
      `From: "D'AVENOR CINEMA" <${fromUser}>`,
      `To: <${toEmail}>`,
      `Subject: ${encodedSubject}`,
      'MIME-Version: 1.0',
      'Content-Type: text/html; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      encodedHtml,
      '.',
    ].join('\r\n');

    const steps = [
      { expect: '220', cmd: 'EHLO davenor-cinema.local' },
      { expect: '250', cmd: 'AUTH LOGIN' },
      { expect: '334', cmd: Buffer.from(fromUser, 'utf8').toString('base64') },
      { expect: '334', cmd: Buffer.from(cleanPass, 'utf8').toString('base64') },
      { expect: '235', cmd: `MAIL FROM:<${fromUser}>` },
      { expect: '250', cmd: `RCPT TO:<${toEmail}>` },
      { expect: '250', cmd: 'DATA' },
      { expect: '354', cmd: mimeMessage },
      { expect: '250', cmd: 'QUIT' },
    ];

    let stepIndex = 0;
    let buffer = '';

    socket.on('data', (chunk) => {
      buffer += chunk;
      const lines = buffer.split('\r\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        if (!line) continue;
        // Dòng phản hồi cuối cùng của một block SMTP có ký tự thứ 4 là khoảng trắng (VD: "250 OK")
        if (line.length >= 4 && line[3] === '-') continue;

        const currentStep = steps[stepIndex];
        if (!currentStep) {
          socket.end();
          return resolve(true);
        }

        if (!line.startsWith(currentStep.expect)) {
          socket.destroy();
          return reject(new Error(`SMTP Error (${ currentStep.expect } expected): ${line}`));
        }

        stepIndex += 1;
        socket.write(`${currentStep.cmd}\r\n`);

        if (stepIndex >= steps.length) {
          socket.end();
          return resolve(true);
        }
      }
    });

    socket.on('error', (err) => {
      reject(err);
    });
  });
};


// Chuẩn hóa và tự động xác định hạng hội viên theo cấp bậc điểm:
// - Mới đăng ký / Dưới 500 điểm: STANDARD (Thành viên)
// - Từ 500 đến 999 điểm: SILVER_TIER (Thành viên Bạc)
// - Từ 1000 đến 1999 điểm: GOLD_TIER (Thành viên Vàng)
// - Từ 2000 điểm trở lên: DIAMOND (Thành viên Kim Cương)
export const resolveUserTier = (user) => {
  if (!user || user.role === 'ADMIN') return 'ADMIN';
  const pts = Number(user.points) || 0;
  if (pts >= 2000) return 'DIAMOND';
  if (pts >= 1000) return 'GOLD_TIER';
  if (pts >= 500) return 'SILVER_TIER';
  return 'STANDARD';
};

// 1. Đăng ký tài khoản khách hàng mới
export function phoneVariants(value) {
  const compact = value.replace(/[\s.-]/g, '');
  const local = compact.replace(/^\+84/, '0');
  return /^0[35789]\d{8}$/.test(local) ? [local, '+84' + local.slice(1)] : [compact];
}

export const register = async (req, res) => {
  try {
    if (!process.env.JWT_SECRET) return res.sendStatus(503);
    const { name, email, phone, password, confirmPassword, otp } = req.body;

    if (![name, email, phone, password].every(value => typeof value === 'string' && value.trim())) {
      return res.status(400).json({ message: 'Vui lòng điền đầy đủ tất cả các trường (*)' });
    }

    if (password.length < 6) {
      return res.status(400).json({ message: 'Mật khẩu phải có ít nhất 6 ký tự' });
    }

    if (confirmPassword && password !== confirmPassword) {
      return res.status(400).json({ message: 'Mật khẩu xác nhận không khớp. Vui lòng kiểm tra lại.' });
    }

    const cleanEmail = email.toLowerCase().trim();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(cleanEmail)) {
      return res.status(400).json({ message: 'Địa chỉ Email không đúng định dạng hợp lệ' });
    }

    const phones = phoneVariants(phone);
    const cleanPhone = phones[0];

    // Kiểm tra định dạng số điện thoại Việt Nam (10 số, bắt đầu 03, 05, 07, 08, 09 hoặc +84)
    const phoneRegex = /^(0|\+84)(3|5|7|8|9)[0-9]{8}$/;
    if (!phoneRegex.test(cleanPhone)) {
      return res.status(400).json({
        message: 'Số điện thoại không đúng định dạng Việt Nam (phải gồm 10 chữ số, bắt đầu bằng 03, 05, 07, 08, 09 hoặc +84)',
      });
    }

    // Kiểm tra xem Email hoặc SĐT đã tồn tại chưa
    const existingUser = await User.findOne({
      $or: [{ email: cleanEmail }, { phone: { $in: phones } }],
    });

    if (existingUser) {
      if (existingUser.email === cleanEmail) {
        return res.status(409).json({ message: 'Email này đã được đăng ký tài khoản. Vui lòng chuyển sang Đăng nhập.' });
      }
      return res.status(409).json({ message: 'Số điện thoại này đã được sử dụng. Vui lòng kiểm tra lại.' });
    }

    // Băm mật khẩu an toàn với bcrypt
    if (!await consumeDeliveredOtp(cleanEmail, otp, 'register')) {
      return res.status(400).json({ message: 'Mã xác thực không hợp lệ hoặc đã hết hạn.' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const newUser = await User.create({
      name: name.trim(),
      email: cleanEmail,
      phone: cleanPhone,
      password: hashedPassword,
      role: 'CUSTOMER',
      tier: 'STANDARD',
      points: 0,
    });

    // Tạo JWT token
    const token = jwt.sign(
      {
        id: newUser._id.toString(),
        name: newUser.name,
        email: newUser.email,
        phone: newUser.phone,
        role: newUser.role,
      },
      process.env.JWT_SECRET,
      { expiresIn: '30d' }
    );

    res.cookie('davenor_session', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production' || req.secure,
      sameSite: 'strict',
      path: '/',
      maxAge: 30 * 24 * 60 * 60 * 1000,
    });

    res.status(201).json({
      success: true,
      message: "Đăng ký tài khoản thành công! Chào mừng bạn đến với D'AVENOR CINEMA.",
      token,
      user: {
        id: newUser._id.toString(),
        name: newUser.name,
        email: newUser.email,
        phone: newUser.phone,
        role: newUser.role,
        tier: newUser.tier,
        points: newUser.points,
        avatar: newUser.avatar || '',
      },
    });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: 'Email hoặc số điện thoại đã được sử dụng.' });
    res.status(500).json({ message: 'Lỗi trong quá trình đăng ký tài khoản', error: error.message });
  }
};

// 2. Đăng nhập tài khoản (Email hoặc Số điện thoại)
export const login = async (req, res) => {
  try {
    if (!process.env.JWT_SECRET) return res.sendStatus(503);
    const { identifier, password, rememberMe } = req.body;

    if (typeof identifier !== 'string' || !identifier.trim() || typeof password !== 'string' || !password) {
      return res.status(400).json({ message: 'Vui lòng nhập Email/Số điện thoại và mật khẩu' });
    }

    const cleanIdentifier = identifier.trim();

    // Tìm kiếm người dùng theo Email HOẶC Số điện thoại
    let user = await User.findOne({
      $or: [
        { email: cleanIdentifier.toLowerCase() },
        { phone: { $in: phoneVariants(cleanIdentifier) } },
      ],
    });

    let isAdminUser = false;
    // Nếu không tìm thấy trong User, thử tìm trong AdminUser để hỗ trợ đăng nhập Admin từ giao diện chung
    if (!user) {
      const admin = await AdminUser.findOne({
        $or: [
          { email: cleanIdentifier.toLowerCase() },
          { email: cleanIdentifier.toLowerCase().replace('@davenor.vn', '@movietix.vn') },
          { email: cleanIdentifier.toLowerCase().replace('@movietix.vn', '@davenor.vn') },
        ],
      });
      if (admin) {
        user = admin;
        isAdminUser = true;
      }
    }

    if (!user) {
      return res.status(401).json({ message: 'Tài khoản không tồn tại. Vui lòng kiểm tra lại hoặc chuyển sang Đăng ký.' });
    }

    // Kiểm tra mật khẩu
    const isPasswordMatch = await bcrypt.compare(password, user.password);
    if (!isPasswordMatch) {
      return res.status(401).json({ message: 'Mật khẩu không chính xác. Vui lòng thử lại.' });
    }

    // Sinh JWT Token
    const token = jwt.sign(
      {
        id: user._id.toString(),
        name: user.name,
        email: user.email,
        phone: user.phone || '',
        role: user.role || (isAdminUser ? 'ADMIN' : 'CUSTOMER'),
      },
      process.env.JWT_SECRET,
      { expiresIn: rememberMe === false ? '8h' : '30d' }
    );

    const actualTier = resolveUserTier(user);
    if (!isAdminUser && user.tier !== actualTier) {
      user.tier = actualTier;
      await user.save().catch(() => {});
    }

    res.cookie('davenor_session', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production' || req.secure,
      sameSite: 'strict',
      path: '/',
      maxAge: 30 * 24 * 60 * 60 * 1000,
    });

    res.json({
      success: true,
      message: isAdminUser
        ? `Đăng nhập Ban Quản Trị thành công! Chào mừng ${user.name}.`
        : `Đăng nhập thành công! Chào mừng ${user.name} trở lại.`,
      token,
      user: {
        id: user._id.toString(),
        name: user.name,
        email: user.email,
        phone: user.phone || '',
        role: user.role || (isAdminUser ? 'ADMIN' : 'CUSTOMER'),
        tier: actualTier,
        points: isAdminUser ? 'Quản trị viên' : (user.points !== undefined && user.points !== null ? user.points : 0),
        avatar: user.avatar || '',
      },
    });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi trong quá trình đăng nhập', error: error.message });
  }
};

// 3. Lấy thông tin cá nhân hiện tại
export const getMe = async (req, res) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ message: 'Chưa đăng nhập hoặc token không hợp lệ' });
    }

    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });

    const user = await User.findById(decoded.id).select('-password');
    if (!user) {
      return res.status(404).json({ message: 'Không tìm thấy người dùng' });
    }

    const actualTier = resolveUserTier(user);
    if (user.role !== 'ADMIN' && user.tier !== actualTier) {
      user.tier = actualTier;
      await user.save().catch(() => {});
    }

    res.json({
      user: {
        id: user._id.toString(),
        name: user.name,
        email: user.email,
        phone: user.phone,
        role: user.role,
        tier: actualTier,
        points: user.points !== undefined && user.points !== null ? user.points : 0,
        avatar: user.avatar || '',
      },
    });
  } catch (error) {
    res.status(401).json({ message: 'Phiên đăng nhập đã hết hạn', error: error.message });
  }
};

// 4. Cập nhật ảnh đại diện (Avatar) cho người dùng hoặc Ban Quản Trị
export const getAvatarImage = async (req, res, next) => {
  const { account, id, version } = req.params;
  if (!['user', 'admin'].includes(account) || !mongoose.isObjectIdOrHexString(id)
    || !/^[a-f0-9-]{36}$/.test(version)) return res.sendStatus(404);
  try {
    const model = account === 'admin' ? AdminUser : User;
    const avatar = `/auth/avatar/image/${account}/${id}/${version}`;
    const record = await model.findOne({ _id: id, avatar }).select('avatarImage.mime +avatarImage.bytes');
    if (!record?.avatarImage?.bytes) return res.sendStatus(404);
    return res.set('X-Content-Type-Options', 'nosniff')
      .set('Cache-Control', 'private, max-age=3600')
      .type(record.avatarImage.mime).send(record.avatarImage.bytes);
  } catch (error) {
    return next(error);
  }
};

export const updateAvatar = async (req, res) => {
  try {
    const { avatar } = req.body;
    if (typeof avatar !== 'string') {
      return res.status(400).json({ message: 'Vui lòng cung cấp ảnh đại diện hợp lệ.' });
    }
    const token = req.get('authorization')?.match(/^Bearer ([^\s]+)$/i)?.[1];
    if (!token) return res.sendStatus(401);

    let identity;
    try {
      identity = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    } catch {
      return res.sendStatus(401);
    }
    if (!mongoose.isObjectIdOrHexString(identity?.id)) return res.sendStatus(401);

    let parsed;
    try {
      parsed = parseAvatar(avatar);
    } catch (error) {
      return res.status(400).json({ message: error.message });
    }

    const updateFor = account => parsed.image
      ? { $set: { avatar: `/auth/avatar/image/${account}/${identity.id}/${randomUUID()}`, avatarImage: parsed.image } }
      : { $set: { avatar: parsed.avatar }, $unset: { avatarImage: 1 } };
    const options = { returnDocument: 'after' };
    let user = await User.findOneAndUpdate({ _id: identity.id, role: identity.role }, updateFor('user'), options);
    const isAdminAccount = !user;
    if (!user && identity.role === 'ADMIN') user = await AdminUser.findByIdAndUpdate(identity.id, updateFor('admin'), options);

    if (!user) {
      return res.status(404).json({ message: 'Không tìm thấy tài khoản người dùng để đổi avatar' });
    }

    res.json({
      success: true,
      message: user.avatar ? 'Cập nhật ảnh đại diện thành công!' : 'Đã đưa ảnh đại diện về mặc định!',
      user: {
        id: user._id.toString(),
        name: user.name,
        email: user.email,
        phone: user.phone || '',
        role: user.role || (isAdminAccount ? 'ADMIN' : 'CUSTOMER'),
        tier: user.tier || 'STANDARD',
        points: user.points !== undefined && user.points !== null ? user.points : (isAdminAccount ? 'Quản trị viên' : 0),
        avatar: user.avatar || '',
      },
    });
  } catch (error) {
    console.error('Lỗi cập nhật ảnh đại diện:', error);
    res.status(500).json({ message: 'Lỗi cập nhật ảnh đại diện', error: error.message });
  }
};



// Hàm dùng chung để tạo mã OTP 6 chữ số, lưu vào MongoDB và gửi Email thật tới khách hàng (hoặc từ trang Admin)
export const generateAndSendEmailOtp = async ({ email, type = 'register' }) => {
  const cleanEmail = email.toLowerCase().trim();
  const otpCode = String(randomInt(100000, 1000000));
  const expiresAtDate = new Date(Date.now() + 5 * 60 * 1000);




  // Tự động đọc lại file backend/.env mới nhất
  dotenv.config({ path: BACKEND_ENV_PATH, override: true });

  const rawUser = process.env.EMAIL_USER?.trim();
  const rawPass = process.env.EMAIL_PASS?.trim();
  const emailUser = rawUser && rawUser !== 'your_email@gmail.com' ? rawUser : '';
  const emailPass =
    rawPass && rawPass !== 'your_16_digit_app_password' && rawPass !== 'Abc1234@' ? rawPass : '';

  let emailSent = false;
  let emailErrorMsg = !emailUser || !emailPass ? 'Chưa cấu hình EMAIL_USER / EMAIL_PASS (Mật khẩu ứng dụng 16 ký tự) trong backend/.env' : null;

  if (emailUser && emailPass) {
    const subject =
      type === 'reset_password'
        ? "[D'AVENOR CINEMA] Mã OTP Khôi phục mật khẩu tài khoản"
        : "[D'AVENOR CINEMA] Mã OTP Xác thực kích hoạt tài khoản";

    const title =
      type === 'reset_password'
        ? 'Khôi phục mật khẩu tài khoản'
        : 'Xác thực kích hoạt tài khoản';

    const introText =
      type === 'reset_password'
        ? "Bạn vừa gửi yêu cầu đặt lại mật khẩu cho tài khoản tại D'AVENOR CINEMA."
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

    try {
      try {
        const nodemailerModule = await import('nodemailer');
        const nodemailer = nodemailerModule.default || nodemailerModule;
        const transporter = nodemailer.createTransport({
          host: 'smtp.gmail.com',
          port: 465,
          secure: true,
          auth: {
            user: emailUser,
            pass: emailPass.replace(/\s+/g, ''),
          },
        });

        await transporter.sendMail({
          from: `"D'AVENOR CINEMA" <${emailUser}>`,
          to: cleanEmail,
          subject,
          html: htmlBody,
        });
      } catch {
        // Nếu máy chưa cài gói nodemailer -> Gửi trực tiếp qua giao thức gốc node:tls tới smtp.gmail.com:465
        await sendGmailViaNativeTls({
          fromUser: emailUser,
          appPassword: emailPass,
          toEmail: cleanEmail,
          subject,
          html: htmlBody,
        });
      }

      emailSent = true;
      console.log(`[D'AVENOR CINEMA] -> ĐÃ GỬI EMAIL THẬT THÀNH CÔNG ĐẾN: ${cleanEmail}`);
    } catch (sendErr) {
      emailErrorMsg = sendErr.message;
      console.error(`[D'AVENOR CINEMA] LỖI GỬI EMAIL THẬT:`, sendErr.message);
    }
  }

  // Tự động xóa vĩnh viễn các mã OTP đã hết hạn hoặc mã cũ của cùng email này để giữ Database luôn nhẹ
  let otpDoc = null;
  try {
    await OtpVerification.deleteMany({
      $or: [
        { email: cleanEmail, type: type === 'social_register' ? 'social_register' : { $ne: 'social_register' } },
        { expiresAt: { $lt: new Date() } },
        { status: 'EXPIRED' },
      ],
    });
    otpDoc = await OtpVerification.create({
      email: cleanEmail,
      code: otpCode,
      type: ['reset_password', 'social_register'].includes(type) ? type : 'register',
      status: 'PENDING',
      emailSent,
      senderEmail: emailUser,
      errorMessage: emailErrorMsg || '',
      expiresAt: expiresAtDate,
    });
  } catch (dbErr) {
    console.warn('[D\'AVENOR CINEMA] Không thể lưu log OTP vào DB:', dbErr.message);
  }

  return {
    otpCode,
    emailSent,
    emailErrorMsg,
    senderEmail: emailUser,
    otpRecord: otpDoc,
  };
};

// 5. Gửi mã OTP xác thực qua Email
export const sendEmailOtp = async (req, res) => {
  try {
    const { email, type = 'register' } = req.body; // 'reset_password' | 'register'

    if (typeof email !== 'string' || !['register', 'reset_password'].includes(type)) {
      return res.status(400).json({ message: 'Vui lòng cung cấp địa chỉ email hợp lệ' });
    }

    const cleanEmail = email.toLowerCase().trim();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(cleanEmail)) {
      return res.status(400).json({ message: 'Địa chỉ email không đúng định dạng (VD: tenban@gmail.com)' });
    }

    // Nếu là quên mật khẩu: Kiểm tra email đã có tài khoản chưa
    if (type === 'reset_password') {
      const user = await User.findOne({ email: cleanEmail });
      if (!user) {
        return res.status(404).json({ message: 'Không tìm thấy tài khoản nào gắn với địa chỉ email này' });
      }
    }

    // Nếu là đăng ký: Kiểm tra email đã bị đăng ký trước đó chưa
    if (type === 'register') {
      const existing = await User.findOne({ email: cleanEmail });
      if (existing) {
        return res.status(409).json({ message: 'Địa chỉ email này đã được sử dụng. Vui lòng đăng nhập hoặc dùng email khác.' });
      }
    }

    const { emailSent } = await generateAndSendEmailOtp({
      email: cleanEmail,
      type: type || 'register',
    });

    if (!emailSent) {
      return res.status(502).json({
        success: false, emailSent: false,
        message: 'Chưa thể gửi mã xác thực qua email. Vui lòng thử lại sau.',
      });
    }

    res.json({
      success: true,
      message: `Mã xác thực OTP đã được gửi về Gmail ${cleanEmail}. Vui lòng kiểm tra Hộp thư đến (hoặc Spam).`,
      emailSent: true,
    });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi trong quá trình gửi mã OTP qua email', error: error.message });
  }
};

// 6. Xác thực mã OTP Email
function deliveredOtpQuery(email, code, type) {
  return {
    email, code: String(code ?? '').trim(), type, emailSent: true,
    status: { $in: ['PENDING', 'VERIFIED'] }, expiresAt: { $gt: new Date() },
  };
}

export async function consumeDeliveredOtp(email, code, type) {
  if (!/^\d{6}$/.test(String(code ?? '').trim())) return null;
  return OtpVerification.findOneAndDelete(deliveredOtpQuery(email, code, type));
}

export const verifyEmailOtp = async (req, res) => {
  try {
    const { email, otp, type = 'register' } = req.body;
    if (typeof email !== 'string' || !/^\d{6}$/.test(String(otp ?? '').trim())
      || !['register', 'reset_password'].includes(type)) {
      return res.status(400).json({ message: 'Vui lòng nhập email và mã OTP gồm 6 chữ số.' });
    }
    const match = await OtpVerification.findOneAndUpdate(
      deliveredOtpQuery(email.toLowerCase().trim(), otp, type),
      { $set: { status: 'VERIFIED', verifiedAt: new Date() } },
    );
    if (!match) return res.status(400).json({ message: 'Mã OTP không đúng hoặc đã hết hạn.' });
    return res.json({ success: true });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi xác thực mã OTP', error: error.message });
  }
};

// 7. Đặt lại mật khẩu mới (Khôi phục mật khẩu qua xác thực OTP)
export const resetPassword = async (req, res) => {
  try {
    const { identifier, email, newPassword, otp } = req.body;
    const address = email || identifier;
    const targetEmail = typeof address === 'string' ? address.toLowerCase().trim() : '';

    if (!targetEmail || typeof newPassword !== 'string' || !newPassword) {
      return res.status(400).json({ message: 'Vui lòng cung cấp Email và mật khẩu mới' });
    }

    if (newPassword.length < 6) {
      return res.status(400).json({ message: 'Mật khẩu mới phải có tối thiểu 6 ký tự' });
    }

    // Tìm người dùng theo Email hoặc Số điện thoại
    let user = await User.findOne({
      $or: [
        { email: targetEmail },
        { phone: targetEmail },
      ],
    });

    if (!user) {
      return res.status(404).json({ message: 'Không tìm thấy tài khoản với Email này' });
    }

    if (!await consumeDeliveredOtp(user.email, otp, 'reset_password')) {
      return res.status(400).json({ message: 'Mã OTP không đúng hoặc đã hết hạn.' });
    }

    // Băm mật khẩu mới với bcrypt
    const hashedPassword = await bcrypt.hash(newPassword, 10);
    user.password = hashedPassword;
    await user.save();

    res.json({
      success: true,
      message: 'Đặt lại mật khẩu thành công! Bạn có thể đăng nhập bằng mật khẩu mới ngay bây giờ.',
    });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi trong quá trình đặt lại mật khẩu', error: error.message });
  }
};


