import mongoose from 'mongoose';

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

