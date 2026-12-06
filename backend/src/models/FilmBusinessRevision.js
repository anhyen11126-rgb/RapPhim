import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  _id: { type: Number, required: true },
  model: { type: mongoose.Schema.Types.Mixed, required: true },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, required: true },
  createdAt: { type: Date, required: true },
}, { versionKey: false });

export default mongoose.model('FilmBusinessRevision', schema);
