import mongoose from 'mongoose';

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

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Họ và tên không được để trống'],
      trim: true,
    },
    email: {
      type: String,
      required: [true, 'Email không được để trống'],
      unique: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    phone: {
      type: String,
      required: [true, 'Số điện thoại không được để trống'],
      unique: true,
      trim: true,
      index: true,
      validate: {
        validator: function (v) {
          return /^(0|\+84)(3|5|7|8|9)[0-9]{8}$/.test(v.replace(/[\s.-]/g, ''));
        },
        message: (props) => `${props.value} không phải là số điện thoại hợp lệ tại Việt Nam!`,
      },
    },
    password: {
      type: String,
      required: [true, 'Mật khẩu không được để trống'],
    },
    avatar: {
      type: String,
      default: '',
    },
    avatarImage: { mime: String, bytes: { type: Buffer, select: false } },
    sessionVersion: { type: Number, default: 0, select: false },
    retainedSessionId: { type: String, select: false },
    customerProfile: {
      type: new mongoose.Schema({
        dateOfBirth: String,
        gender: { type: String, enum: ['', 'FEMALE', 'MALE', 'OTHER'] },
        address: String,
      }, { _id: false }),
      select: false,
    },
    googleSubject: { type: String, select: false, unique: true, sparse: true },
    facebookSubject: { type: String, select: false, unique: true, sparse: true },
    role: {
      type: String,
      enum: ['CUSTOMER', 'VIP', 'STAFF', 'ADMIN'],
      default: 'CUSTOMER',
    },
    tier: {
      type: String,
      enum: ['STANDARD', 'SILVER_TIER', 'GOLD_TIER', 'DIAMOND'],
      default: 'STANDARD',
    },
    points: {
      type: Number,
      default: 0,
    },
  },
  {
    timestamps: true,
    toJSON: {
      virtuals: true,
      transform: (doc, ret) => {
        ret.id = ret._id.toString();
        delete ret.password;
        return ret;
      },
    },
    toObject: {
      virtuals: true,
      transform: (doc, ret) => {
        ret.id = ret._id.toString();
        delete ret.password;
        return ret;
      },
    },
  }
);

const User = mongoose.models.User || mongoose.model('User', userSchema);
export default User;

