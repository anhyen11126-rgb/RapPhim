import mongoose from 'mongoose';

const cskhSecurityLogSchema = new mongoose.Schema(
  {
    statusCode: {
      type: Number,
      required: true,
      index: true,
    },
    reason: {
      type: String,
      required: true,
      trim: true,
    },
    method: {
      type: String,
      default: '',
    },
    path: {
      type: String,
      default: '',
    },
    ip: {
      type: String,
      default: '',
    },
    userId: {
      type: String,
      default: '',
    },
    attemptedParams: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    userAgent: {
      type: String,
      default: '',
    },
  },
  {
    timestamps: true,
  }
);

cskhSecurityLogSchema.index({ createdAt: -1 });

const CskhSecurityLog =
  mongoose.models.CskhSecurityLog || mongoose.model('CskhSecurityLog', cskhSecurityLogSchema);

export default CskhSecurityLog;
