import mongoose from 'mongoose';

const supportMessageSchema = new mongoose.Schema(
  {
    senderRole: {
      type: String,
      enum: ['CUSTOMER', 'STAFF', 'SYSTEM'],
      required: true,
    },
    senderId: {
      type: String,
      default: '',
    },
    senderName: {
      type: String,
      required: true,
      trim: true,
    },
    text: {
      type: String,
      required: true,
      trim: true,
      maxlength: 2000,
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
  },
  { _id: true }
);

const supportConversationSchema = new mongoose.Schema(
  {
    conversationCode: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    guestTokenHash: {
      type: String,
      default: '',
      index: true,
    },
    customerName: {
      type: String,
      required: true,
      trim: true,
      default: 'Khách hàng',
    },
    customerEmail: {
      type: String,
      default: '',
      trim: true,
      lowercase: true,
    },
    customerPhone: {
      type: String,
      default: '',
      trim: true,
    },
    status: {
      type: String,
      enum: ['WAITING', 'ACTIVE', 'RESOLVED'],
      default: 'WAITING',
      index: true,
    },
    assignedStaffId: {
      type: String,
      default: '',
    },
    assignedStaffName: {
      type: String,
      default: '',
      trim: true,
    },
    unreadByStaff: {
      type: Number,
      default: 0,
      min: 0,
    },
    unreadByCustomer: {
      type: Number,
      default: 0,
      min: 0,
    },
    customer_last_read_at: {
      type: Date,
      default: null,
    },
    aiContextSummary: {
      type: String,
      default: '',
      maxlength: 3000,
    },
    lastMessageText: {
      type: String,
      default: '',
    },
    lastMessageSender: {
      type: String,
      enum: ['CUSTOMER', 'STAFF', 'SYSTEM', ''],
      default: '',
    },
    lastMessageAt: {
      type: Date,
      default: Date.now,
      index: true,
    },
    messages: {
      type: [supportMessageSchema],
      default: [],
    },
  },
  {
    timestamps: true,
    toJSON: {
      virtuals: true,
      transform: (doc, ret) => {
        ret.id = ret._id.toString();
        delete ret.guestTokenHash;
        return ret;
      },
    },
    toObject: {
      virtuals: true,
      transform: (doc, ret) => {
        ret.id = ret._id.toString();
        delete ret.guestTokenHash;
        return ret;
      },
    },
  }
);

const SupportConversation =
  mongoose.models.SupportConversation ||
  mongoose.model('SupportConversation', supportConversationSchema);

export default SupportConversation;
