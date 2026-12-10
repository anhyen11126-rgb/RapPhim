import Booking from '../models/Booking.js';
import PaymentRefund from '../models/PaymentRefund.js';
import { countSeatsFromString } from '../utils/statisticsUtils.js';

export const salesPaymentSources = ['VERIFIED', 'SIMULATED'];

// The current order total already includes every confirmed exchange delta.
// Only independently settled refunds reduce a still-active order again.
export function bookingSalesStages() {
  return [
    { $lookup: {
      from: PaymentRefund.collection.name, localField: '_id', foreignField: 'bookingId', as: 'salesRefunds',
      pipeline: [{ $match: { status: 'REFUNDED', operation: { $not: /^(?:exchange|cancel):/ } } },
        { $group: { _id: null, amount: { $sum: '$amount' } } }],
    } },
    { $set: {
      salesRefund: { $cond: [
        { $eq: ['$paymentStatus', 'VERIFIED'] },
        { $ifNull: [{ $first: '$salesRefunds.amount' }, {
          $cond: [{ $and: [{ $eq: ['$refundStatus', 'REFUNDED'] },
            { $eq: [{ $size: { $ifNull: ['$exchangeHistory', []] } }, 0] }] }, { $ifNull: ['$refundAmount', 0] }, 0],
        }] },
        { $cond: [{ $and: [{ $eq: ['$paymentStatus', 'SIMULATED'] }, { $eq: ['$refundStatus', 'SIMULATED'] },
          { $eq: [{ $size: { $ifNull: ['$exchangeHistory', []] } }, 0] }] }, { $ifNull: ['$refundAmount', 0] }, 0] },
      ] },
    } },
    { $set: { salesNet: { $cond: [
      { $and: [{ $eq: ['$status', 'PAID'] }, { $in: ['$paymentStatus', salesPaymentSources] }] },
      { $max: [0, { $subtract: [{ $ifNull: ['$totalAmount', 0] }, '$salesRefund'] }] }, 0,
    ] } } },
    { $unset: 'salesRefunds' },
  ];
}

export async function readBookingSales(match) {
  return Booking.aggregate([{ $match: match }, ...bookingSalesStages(), { $project: {
    createdAt: 1, showtimeId: 1, movieId: 1, roomId: 1, paymentStatus: 1, status: 1, seats: 1, totalAmount: 1,
    priceSnapshot: 1, concessions: 1, salesNet: 1, salesRefund: 1, refundStatus: 1, refundAmount: 1,
  } }]);
}

export async function attachBookingSales(...groups) {
  const ids = [...new Map(groups.flat().filter(row => row?._id).map(row => [String(row._id), row._id])).values()];
  if (!ids.length) return;
  const facts = await readBookingSales({ _id: { $in: ids } });
  const byId = new Map(facts.map(fact => [String(fact._id), fact.salesNet]));
  for (const group of groups) for (const row of group) row.salesNet = byId.get(String(row._id)) ?? 0;
}

export function bookingSalesSplit(booking) {
  const snapshot = booking.priceSnapshot;
  const tickets = (snapshot?.tickets ?? []).reduce((sum, row) => sum + row.price, 0);
  const combos = (snapshot?.combos ?? []).reduce((sum, row) => sum + row.price * row.quantity, 0);
  const discount = snapshot?.discount ?? 0;
  const known = Boolean(snapshot?.tickets?.length) && tickets + combos - discount === booking.totalAmount;
  return { tickets, combos, discount, known, missingComboCost: !known &&
    (typeof booking.concessions !== 'string' || Boolean(booking.concessions.trim()) || Boolean(snapshot?.combos?.length)) };
}

export function reportedBookingRevenue(booking) {
  return salesPaymentSources.includes(booking.paymentStatus) ? booking.salesNet ?? Number(booking.totalAmount || 0) : 0;
}

export function bookingRevenueBreakdown(booking) {
  const netAmount = reportedBookingRevenue(booking);
  const split = bookingSalesSplit(booking);
  const combos = booking.priceSnapshot?.combos ?? [];
  const seatCount = Array.isArray(booking.seats) ? booking.seats.length : countSeatsFromString(booking.seats);
  const reconciles = split.known && booking.priceSnapshot.tickets.length === seatCount;
  const hasConcessions = Boolean(booking.concessions?.trim() || combos.length);
  const concessionRev = reconciles ? Math.min(netAmount, split.combos) : 0;
  const ticketRev = !hasConcessions || reconciles ? netAmount - concessionRev : 0;
  return { netAmount, ticketRev, concessionRev, unclassifiedRevenue: netAmount-ticketRev-concessionRev,
    discountAmount:split.discount, grossAmount:netAmount+split.discount, combos:reconciles?combos:[] };
}
