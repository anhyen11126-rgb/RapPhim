import mongoose from 'mongoose';

const componentSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 100 },
  kind: { type: String, enum: ['POPCORN', 'DRINK', 'OTHER'], required: true },
  quantity: { type: Number, required: true, min: 1, max: 99, validate: Number.isSafeInteger },
  flavor: { type: String, trim: true, maxlength: 100, default: '' },
  size: { type: String, trim: true, maxlength: 100, default: '' },
  options: [{ type: String, trim: true, maxlength: 100 }],
}, { _id: false });

const concessionSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    price: {
      type: Number,
      required: true,
    },
    description: {
      type: String,
      default: '',
    },
    components: { type: [componentSchema], default: undefined },
    category: {
      type: String,
      default: 'COMBO',
    },
    badge: {
      type: String,
      default: '',
    },
    image: {
      type: String,
      default: '',
    },
    imageUrl: {
      type: String,
      default: '',
    },
    isActive: { type: Boolean, default: true },
    stock: { type: Number, default: null, min: 0, validate: value => value === null || Number.isSafeInteger(value) },
  },
  {
    timestamps: true,
    toJSON: {
      virtuals: true,
      transform: (doc, ret) => {
        ret.id = ret._id.toString();
        ret.image = ret.image || ret.imageUrl || '';
        ret.imageUrl = ret.imageUrl || ret.image || '';
        return ret;
      },
    },
    toObject: {
      virtuals: true,
      transform: (doc, ret) => {
        ret.id = ret._id.toString();
        ret.image = ret.image || ret.imageUrl || '';
        ret.imageUrl = ret.imageUrl || ret.image || '';
        return ret;
      },
    },
  }
);

const Concession = mongoose.models.Concession || mongoose.model('Concession', concessionSchema);
export default Concession;

