import Concession from '../models/Concession.js';

export const sellableConcessions = {
  isActive: { $ne: false },
  $or: [{ stock: null }, { stock: { $gte: 1 } }],
};

export class ConcessionUnavailable extends Error {}

export async function claimConcessions(lines, session) {
  const claimed = [];
  for (const line of lines) {
    const item = await Concession.findOneAndUpdate({
      _id: line.concessionId, isActive: { $ne: false },
      $or: [{ stock: null }, { stock: { $gte: line.quantity } }],
    }, [{
      $set: { stock: { $cond: [
        { $isNumber: '$stock' }, { $subtract: ['$stock', line.quantity] }, null,
      ] } },
    }], { session, returnDocument: 'after', updatePipeline: true }).select('stock');
    if (!item) throw new ConcessionUnavailable();
    claimed.push({ ...line, stockTracked: item.stock !== null });
  }
  return claimed;
}

export async function releaseConcessions(lines, session) {
  for (const line of lines) {
    if (line.stockTracked) {
      await Concession.updateOne({ _id: line.concessionId, stock: { $type: 'number' } },
        { $inc: { stock: line.quantity } }, { session });
    }
  }
}
