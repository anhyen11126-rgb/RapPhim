import { useEffect, useState } from 'react';
import api from '../../services/api';
import { cinemaDate } from '../../utils/cinemaCalendar';

const clock = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit' });
const money = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });
const hourMs = 3600000;

export default function TicketChanges({ booking, onChanged }) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(cinemaDate());
  const [slots, setSlots] = useState([]);
  const [slotId, setSlotId] = useState('');
  const [seats, setSeats] = useState([]);
  const [selection, setSelection] = useState([]);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState(false);
  const movieId = booking.showtime?.movie?.id;
  const { cancelCutoffHours = 24, exchangeCutoffHours = 24, salesLeadHours = 72 } = booking.ticketChangePolicy ?? {};
  const sandbox = booking.paymentMode === 'SANDBOX' && booking.paymentStatus === 'SANDBOX';
  const eligible = booking.status === 'PAID' && !booking.isCheckedIn && (booking.paymentStatus === 'SIMULATED' || sandbox);
  const remaining = Date.parse(booking.showtime?.startTime) - Date.now();
  const canCancel = eligible && remaining >= cancelCutoffHours * hourMs;
  const canExchange = eligible && remaining >= exchangeCutoffHours * hourMs;

  useEffect(() => {
    if (!open || !canExchange || !date || !movieId) return;
    const request = new AbortController();
    api.get(`/movies/${movieId}/schedule`, { params: { date }, signal: request.signal })
      .then(({ data }) => {
        if (request.signal.aborted) return;
        setSlots((data.showtimes || []).filter(slot =>
          slot.id !== booking.showtime?.id && slot.roomId && slot.saleStatus === 'OPEN_FOR_SALE' && !slot.isLocked &&
          Number(slot.availableSeats) > 0 && Date.parse(slot.startTime) > Date.now()
        ));
        setLoading(false);
      })
      .catch(() => {
        if (!request.signal.aborted) { setMessage('Không tải được suất chiếu.'); setLoading(false); }
      });
    return () => request.abort();
  }, [open, canExchange, date, movieId, booking.showtime?.id]);

  async function selectSlot(id) {
    setSlotId(id);
    setSeats([]);
    setSelection([]);
    setMessage('');
    if (!id) return;
    setPending(true);
    try {
      const { data } = await api.get(`/showtimes/${id}/seats`);
      setSeats(data.saleStatus === 'OPEN_FOR_SALE' ? (data.seats || []).filter(seat => seat.status === 'AVAILABLE') : []);
    } catch {
      setMessage('Không tải được ghế cho suất đã chọn.');
    } finally {
      setPending(false);
    }
  }

  async function submit(action) {
    const cancel = action === 'cancel';
    if (pending || (cancel ? !canCancel : !canExchange || !slotId || !selection.length)) return;
    if (cancel && !window.confirm('Hủy đơn và giải phóng toàn bộ ghế trong đơn?')) return;
    setPending(true);
    setMessage('');
    try {
      const path = `/bookings/${booking.id}/${action}`;
      const payload = cancel ? {} : { targetShowtimeId: slotId, newSeatNumbers: selection };
      if (!cancel) {
        const { data: quote } = await api.post(path, { ...payload, quote: true });
        const text = quote.priceDiff > 0 ? `Thanh toán mô phỏng thêm ${money.format(quote.priceDiff)}?`
          : quote.priceDiff < 0 ? `Đổi vé và ${sandbox ? 'yêu cầu hoàn tiền Sandbox' : 'nhận hoàn tiền mô phỏng'} ${money.format(-quote.priceDiff)}?`
          : 'Xác nhận đổi vé cùng giá?';
        if (!window.confirm(text)) return;
        payload.confirmedAmount = quote.priceDiff;
      }
      const { data } = await api.post(path, payload);
      setMessage(cancel ? data.message : data.priceDiff > 0 ? `Đã đổi vé và thanh toán mô phỏng thêm ${money.format(data.priceDiff)}.`
        : data.priceDiff < 0 ? `Đã đổi vé và ${sandbox ? 'ghi nhận yêu cầu hoàn tiền Sandbox' : 'hoàn tiền mô phỏng'} ${money.format(-data.priceDiff)}.` : 'Đã đổi vé cùng giá.');
      setOpen(false);
      onChanged();
    } catch (error) {
      setMessage(error.response?.data?.message || 'Chưa cập nhật được vé.');
    } finally {
      setPending(false);
    }
  }

  if (!canCancel && !canExchange && !message) return null;
  const button = 'rounded-lg border border-slate-600 px-3 py-2 text-xs font-semibold disabled:opacity-50';
  return <section aria-label="Đổi hoặc hủy vé" className="space-y-3 rounded-xl border border-slate-700 p-3">
    {(canCancel || canExchange) && <>
      <p className="text-xs text-slate-300">Đổi trước ít nhất {exchangeCutoffHours} giờ, hủy trước ít nhất {cancelCutoffHours} giờ.</p>
      <div className="flex gap-2">
        <button type="button" className={button} disabled={pending || !canExchange || !movieId}
          onClick={() => { if (!open) { setLoading(true); setMessage(''); } setOpen(value => !value); }}>Đổi vé</button>
        <button type="button" className={button + ' text-rose-300'} disabled={pending || !canCancel} onClick={() => submit('cancel')}>Hủy vé</button>
      </div>
      {open && canExchange && <div className="space-y-3">
        <label className="block text-sm">Ngày chiếu mới
          <input type="date" min={cinemaDate()} max={cinemaDate(Date.now() + salesLeadHours * hourMs)} value={date}
            onChange={event => {
              setDate(event.target.value); setSlotId(''); setSlots([]); setSeats([]); setSelection([]);
              setLoading(Boolean(event.target.value)); setMessage('');
            }} className="ml-2 rounded-lg bg-slate-900 p-2" />
        </label>
        {loading ? <p role="status">Đang tải suất chiếu…</p> : slots.length === 0 ? <p>Chưa có suất phù hợp.</p> : <>
          <label className="block text-sm">Suất chiếu mới
            <select value={slotId} onChange={event => selectSlot(event.target.value)} disabled={pending}
              className="mt-1 w-full rounded-lg bg-slate-900 p-2">
              <option value="">Chọn suất</option>
              {slots.map(slot => <option key={slot.id} value={slot.id}>{clock.format(new Date(slot.startTime))} · {slot.roomName}</option>)}
            </select>
          </label>
          {slotId && !pending && !seats.length && <p>Chưa có ghế khả dụng.</p>}
          <div className="flex flex-wrap gap-2">
            {seats.map(seat => <button key={seat.id} type="button" aria-pressed={selection.includes(seat.seatNumber)}
              onClick={() => setSelection(current => current.includes(seat.seatNumber)
                ? current.filter(item => item !== seat.seatNumber) : [...current, seat.seatNumber])}
              className={button + ' aria-pressed:border-cyan-300 aria-pressed:text-cyan-300'}>{seat.seatNumber}</button>)}
          </div>
          <button type="button" disabled={pending || !selection.length}
            className={button + ' text-cyan-300'} onClick={() => submit('exchange')}>Xác nhận đổi {selection.length || ''} ghế</button>
        </>}
      </div>}
    </>}
    {message && <p role="status" className="text-sm text-slate-200">{message}</p>}
  </section>;
}
