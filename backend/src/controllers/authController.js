import bcrypt from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import User, { resolveUserTier } from '../models/User.js';
import AdminUser from '../models/AdminUser.js';
import { clearMatchingCskhCookie, isJwtTokenRevoked, revokeJwtToken } from '../middleware/cskhChatSecurity.js';
import { disconnectAuthenticatedUserStreams } from '../services/supportChatEvents.js';
import { parseAvatar } from '../services/avatarImage.js';
import { consumeDeliveredOtp, generateAndSendEmailOtp, isOtpEmail, respondOtpSendError, verifyDeliveredOtp } from '../services/emailOtpService.js';
import { customerSessionFields, isCurrentCustomerSession, isCustomerRole, matchCustomerSession, matchSessionVersion, sessionVersion } from '../services/customerSession.js';

export { resolveUserTier };

export function endSession(req, res, token, identity) {
  revokeJwtToken(token, identity.exp);
  disconnectAuthenticatedUserStreams(identity.id);
  clearMatchingCskhCookie(req, res, token);
  return res.sendStatus(204);
}

export async function logout(req, res) {
  const token = req.get('authorization')?.match(/^Bearer ([^\s]+)$/i)?.[1];
  if (!token) return res.sendStatus(401);
  try {
    const identity = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    if (isCustomerRole(identity.role)) {
      const account = await User.findById(identity.id).select(customerSessionFields).lean();
      if (!account || !isCurrentCustomerSession(identity, account)) return res.sendStatus(401);
      if (identity.jti && identity.jti === account.retainedSessionId) {
        await User.updateOne({ _id: identity.id, retainedSessionId: identity.jti }, { $unset: { retainedSessionId: 1 } });
      }
    }
    return endSession(req, res, token, identity);
  } catch {
    return res.sendStatus(401);
  }
}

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
        jti: randomUUID(),
        name: newUser.name,
        email: newUser.email,
        phone: newUser.phone,
        role: newUser.role,
        sv: sessionVersion(newUser),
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
    res.status(500).json({ message: 'Lỗi trong quá trình đăng ký tài khoản' });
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
    }).select(customerSessionFields);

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
        jti: randomUUID(),
        name: user.name,
        email: user.email,
        phone: user.phone || '',
        role: user.role || (isAdminUser ? 'ADMIN' : 'CUSTOMER'),
        sv: sessionVersion(user),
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
    if (isJwtTokenRevoked(token)) return res.sendStatus(401);
    const decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });

    const user = await User.findById(decoded.id).select(`-password ${customerSessionFields}`);
    if (!user) {
      return res.status(404).json({ message: 'Không tìm thấy người dùng' });
    }
    if (isCustomerRole(user.role) && !isCurrentCustomerSession(decoded, user)) return res.sendStatus(401);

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
    if (!token || isJwtTokenRevoked(token)) return res.sendStatus(401);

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
    let user = await User.findOneAndUpdate({
      _id: identity.id, role: identity.role, ...(isCustomerRole(identity.role) ? matchCustomerSession(identity) : {}),
    }, updateFor('user'), options);
    const isAdminAccount = !user;
    if (!user && identity.role === 'ADMIN') user = await AdminUser.findByIdAndUpdate(identity.id, updateFor('admin'), options);

    if (!user) {
      if (isCustomerRole(identity.role) && await User.exists({ _id: identity.id, role: identity.role })) return res.sendStatus(401);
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



// 5. Gửi mã OTP xác thực qua Email
export const sendEmailOtp = async (req, res) => {
  try {
    const { email, type = 'register' } = req.body; // 'reset_password' | 'register'

    if (!isOtpEmail(email) || !['register', 'reset_password'].includes(type)) {
      return res.status(400).json({ message: 'Vui lòng cung cấp địa chỉ email hợp lệ' });
    }

    const cleanEmail = email.toLowerCase().trim();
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

    await generateAndSendEmailOtp({ email: cleanEmail, type });
    res.json({
      success: true,
      message: 'Brevo đã tiếp nhận thư OTP để chuyển phát. Vui lòng kiểm tra hộp thư đến và thư rác.',
      emailSent: true,
    });
  } catch (error) {
    return respondOtpSendError(res, error);
  }
};

// 6. Xác thực mã OTP Email
export const verifyEmailOtp = async (req, res) => {
  try {
    const { email, otp, type = 'register' } = req.body;
    if (typeof email !== 'string' || !/^\d{6}$/.test(String(otp ?? '').trim())
      || !['register', 'reset_password'].includes(type)) {
      return res.status(400).json({ message: 'Vui lòng nhập email và mã OTP gồm 6 chữ số.' });
    }
    const match = await verifyDeliveredOtp(email, otp, type);
    if (!match) return res.status(400).json({ message: 'Mã OTP không đúng hoặc đã hết hạn.' });
    return res.json({ success: true });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi xác thực mã OTP' });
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
    }).select(customerSessionFields);

    if (!user) {
      return res.status(404).json({ message: 'Không tìm thấy tài khoản với Email này' });
    }

    if (!await consumeDeliveredOtp(user.email, otp, 'reset_password')) {
      return res.status(400).json({ message: 'Mã OTP không đúng hoặc đã hết hạn.' });
    }

    // Băm mật khẩu mới với bcrypt
    const hashedPassword = await bcrypt.hash(newPassword, 10);
    if (isCustomerRole(user.role)) {
      const updated = await User.updateOne({
        _id: user._id, email: user.email, role: user.role, ...matchSessionVersion(sessionVersion(user)),
      }, { $set: { password: hashedPassword }, $inc: { sessionVersion: 1 }, $unset: { retainedSessionId: 1 } });
      if (!updated.modifiedCount) return res.status(409).json({ message: 'Tài khoản vừa thay đổi. Vui lòng thử lại.' });
      disconnectAuthenticatedUserStreams(user.id);
    } else {
      user.password = hashedPassword;
      await user.save();
    }

    res.json({
      success: true,
      message: 'Đặt lại mật khẩu thành công! Bạn có thể đăng nhập bằng mật khẩu mới ngay bây giờ.',
    });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi trong quá trình đặt lại mật khẩu' });
  }
};


