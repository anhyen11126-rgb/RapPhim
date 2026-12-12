import mongoose from 'mongoose';
import ShowtimeSeat from '../../models/ShowtimeSeat.js';
import { buildValidBookingLink, isSeatAvailableAt } from './cinemaContextService.js';

export class SeatVerificationUnavailable extends Error {
  constructor(cause) {
    super('Could not verify current seat inventory', {cause});
  }
}

// The existing synchronous planners identify candidates before evaluating layouts.
// Pause at that boundary, fetch the missing layouts, then resume against the same snapshot.
export function createScopedSeatDetails(now) {
  const layouts = new Map();
  return async evaluate => {
    for (;;) {
      const requested = new Map();
      const needDetails = slots => {
        for (const slot of slots) {
          const id = String(slot.showtimeId);
          if (!layouts.has(id) && mongoose.isObjectIdOrHexString(id) &&
              slot.saleStatus === 'OPEN_FOR_SALE' && slot.seatsInitialized && !slot.isRoomUnavailable) {
            requested.set(id, slot);
          }
        }
        if (requested.size) throw requested;
      };
      try {
        return evaluate(needDetails);
      } catch (error) {
        if (error !== requested) throw error;
      }
      let seats;
      try {
        seats = await ShowtimeSeat.find({ showtimeId: { $in: [...requested.keys()] } })
          .select('showtimeId roomId seatNumber row col type status holdExpiresAt -_id')
          .setOptions({timeoutMS:2500}).lean();
      } catch(error) {
        throw new SeatVerificationUnavailable(error);
      }
      for (const id of requested.keys()) layouts.set(id, []);
      for (const seat of seats) {
        const id = String(seat.showtimeId);
        if (String(seat.roomId) === requested.get(id)?.roomId) layouts.get(id)?.push(seat);
      }
      for (const [id, slot] of requested) {
        const rawSeats = layouts.get(id);
        const available = rawSeats.filter(seat => isSeatAvailableAt(seat, now));
        const holding = rawSeats.filter(seat => seat.status === 'HOLDING' && !isSeatAvailableAt(seat, now)).length;
        Object.assign(slot, {
          rawSeats, seatsInitialized: rawSeats.length > 0,
          totalSeats: rawSeats.length || slot.totalSeats,
          availableSeats: available.length,
          availableByTier: {
            STANDARD: available.filter(seat => seat.type === 'STANDARD').length,
            VIP: available.filter(seat => seat.type === 'VIP').length,
          },
          holdingSeats: holding,
          bookedSeats: rawSeats.length - available.length - holding,
          isSoldOut: available.length === 0,
        });
        slot.bookingLink = buildValidBookingLink(slot, slot.movieId, now);
      }
    }
  };
}
