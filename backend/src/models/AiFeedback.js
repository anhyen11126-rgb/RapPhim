import mongoose from 'mongoose';

const aiFeedbackSchema = new mongoose.Schema(
  {
    chatLogId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'AiChatLog',
      required: true,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    // Khóa nội bộ chống trùng lặp cho cả user đăng nhập (user:<id>) và khách vãng lai (guest:<hash>)
    raterKey: {
      type: String,
      required: true,
      select: false,
    },
    rating: {
      type: String,
      enum: ['UP', 'DOWN'],
      required: true,
    },
    intent: {
      type: String,
      default: 'UNKNOWN',
      trim: true,
    },
    page: {
      type: String,
      enum: ['movie-detail', 'seat-selection', 'my-bookings', 'other'],
      default: 'other',
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    versionKey: false,
    toJSON: {
      transform: (_doc, ret) => {
        delete ret.raterKey;
        return ret;
      },
    },
    toObject: {
      transform: (_doc, ret) => {
        delete ret.raterKey;
        return ret;
      },
    },
  }
);

aiFeedbackSchema.index({ chatLogId: 1, raterKey: 1 }, { unique: true });

export default mongoose.model('AiFeedback', aiFeedbackSchema);
