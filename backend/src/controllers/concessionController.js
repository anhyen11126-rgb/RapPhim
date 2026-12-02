import Concession from '../models/Concession.js';
import { sellableConcessions } from '../services/concessionInventory.js';

export function serializeConcession(item) {
  const image = item.image || item.imageUrl || '';
  return {
    ...item,
    id: String(item._id),
    image,
    imageUrl: image,
    isActive: item.isActive !== false,
    stock: item.stock ?? null,
  };
}

export const getConcessions = async (_req, res) => {
  try {
    const items = await Concession.find(sellableConcessions).sort({ price: 1, _id: 1 }).lean();
    res.set('Cache-Control', 'no-store').json(items.map(serializeConcession));
  } catch {
    res.status(503).json({ message: 'Chưa thể tải danh mục bắp nước.' });
  }
};
