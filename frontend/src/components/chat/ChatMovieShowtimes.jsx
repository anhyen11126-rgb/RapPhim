import { useEffect, useState } from 'react';
import { resolveCanonicalRoomType } from '../../utils/pricing';

const rooms = [
  'IMAX Laser',
  'Dolby Atmos',
  'Gold Class',
];
const dateTime = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'short',
});
const priceText = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });

async function readSlot(session, movieId, slot, room, signal) {
  const { data } = await session.get('/showtimes/' + slot.showtimeId + '/seats', { signal });
  const showtime = data.showtime;
  const amount = data.ticketPrices?.[slot.tier === 'VIP' ? 'vip' : 'standard'];
  if (!data.success || data.saleStatus !== 'OPEN_FOR_SALE' || !data.checkoutAvailable ||
      showtime?.id !== slot.showtimeId || showtime.movie?.id !== movieId ||
      !data.roomId || (slot.roomId && data.roomId !== slot.roomId) ||
      resolveCanonicalRoomType(showtime) !== room || !(data.availableSeatsCount > 0) ||
      !(amount > 0) || !(Date.parse(showtime.startTime) > Date.parse(data.serverTime))) {
    return null;
  }
  return {
    showtimeId: showtime.id,
    roomId: data.roomId,
    time: dateTime.format(new Date(showtime.startTime)),
    price: priceText.format(amount),
    availableSeats: data.availableSeatsCount,
  };
}

export default function ChatMovieShowtimes({ card, session, onContinue }) {
  const slots = card.showtimes?.length ? card.showtimes : null;
  const [room, setRoom] = useState(null);
  const [availability, setAvailability] = useState({ room: null, slots: [] });
  const [booking, setBooking] = useState(false);
  const [notice, setNotice] = useState('');
  const visible = room && availability.room === room;

  useEffect(() => {
    if (!room) return;
    const controller = new AbortController();
    let timer;
    async function load() {
      const candidates = (slots || (card.showtimeId ? [card] : [])).filter(slot => resolveCanonicalRoomType(slot.roomType || slot.format) === room);
      const snapshots = await Promise.allSettled(candidates.map(slot =>
        readSlot(session, card.movieId, slot, room, controller.signal)));
      if (controller.signal.aborted) return;
      setAvailability({
        room, slots: snapshots.flatMap(result => result.status === 'fulfilled' && result.value ? [result.value] : []),
        unavailable: snapshots.some(result => result.status === 'rejected' && result.reason?.response?.status !== 404),
      });
      timer = setTimeout(load, 10000);
    }
    load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [card, room, session, slots]);

  async function proceed(showtimeId) {
    setBooking(true);
    setNotice('');
    try {
      const slot = slots?.find(entry => entry.showtimeId === showtimeId) || card;
      const latest = await readSlot(session, card.movieId, slot, room);
      if (latest) {
        onContinue(latest.showtimeId, latest.roomId);
        return;
      }
    } catch {
      // Fail closed when the live availability check fails.
    } finally {
      setBooking(false);
    }
    setAvailability(current => ({ ...current, slots: current.slots.filter(slot => slot.showtimeId !== showtimeId) }));
    setNotice('Suất này không còn khả dụng hoặc đã đổi phòng. Bạn chọn suất khác nhé.');
  }

  return (
    <div className="mt-2 pt-2 border-t border-[#AA9BFF]/20">
      <div className="flex flex-wrap gap-1.5" aria-label="Loại phòng chiếu">
        {rooms.map(type => (
          <button key={type} type="button" aria-expanded={room === type} disabled={booking}
            onClick={() => { setNotice(''); setAvailability({ room: null, slots: [] }); setRoom(room === type ? null : type); }}
            className="bg-[#20204B] hover:bg-[#25234D] aria-expanded:border-[#42DFFF] text-[#F8F7FF] px-2 py-1.5 rounded-lg text-[10px] font-bold border border-[#AA9BFF]/25 cursor-pointer">
            {type}
          </button>
        ))}
      </div>
      {room && <div className="flex flex-wrap gap-1.5 mt-2" aria-live="polite">
        {notice && <span className="text-[10px] text-[#929ABD]">{notice}</span>}
        {!visible && <span className="text-[10px] text-[#929ABD]">Đang kiểm tra suất chiếu…</span>}
        {visible && !availability.slots.length && !notice && <span className="text-[10px] text-[#929ABD]">
          {availability.unavailable ? 'Chưa thể xác minh suất chiếu lúc này.' : 'Chưa có suất mở bán ở loại phòng này.'}
        </span>}
        {visible && availability.slots.map(slot => (
          <button key={slot.showtimeId} type="button" disabled={booking} onClick={() => proceed(slot.showtimeId)}
            className="inline-flex items-center gap-1 px-2.5 py-1 bg-gradient-to-r from-[#F4A5FF] via-[#A855F7] via-[#42DFFF] to-[#83F5FF] text-[#0B1026] text-[10px] font-black rounded-lg shadow-sm hover:scale-[1.02] cursor-pointer">
            Đặt {slot.time} • {slot.price} • Còn {slot.availableSeats} ghế <span aria-hidden="true">➔</span>
          </button>
        ))}
      </div>}
    </div>
  );
}
