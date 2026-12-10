import React, { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import SeatGrid from '../seat-booking/SeatGrid';
import { createSeatLayout } from '../seat-booking/seatLayout';
import { resolveRoomThemeKey } from '../../utils/pricing';

const Theater3DExperience = lazy(() => import('../seat-booking/Theater3DExperience'));
const money = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });
const slotLabel = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'short',
});
const roomLabels = { IMAX: 'IMAX Laser', ATMOS: 'Dolby Atmos', GOLD: 'Gold Class' };
const seatPrice = seat => Number.isFinite(seat?.price) && seat.price > 0 ? seat.price : null;
const actionable = (snapshot, seat) =>
  snapshot?.saleStatus === 'OPEN_FOR_SALE' && seat?.status === 'AVAILABLE' && seatPrice(seat) != null;

function SeatView({ onClose, children }) {
  const ref = useRef(null);
  useEffect(() => {
    if (!ref.current.open) ref.current.showModal();
  }, []);
  return createPortal(
    <dialog ref={ref} aria-label="Góc nhìn 3D từ ghế" onCancel={onClose}
      className="m-auto max-h-[94dvh] w-[96vw] max-w-[1200px] overflow-auto rounded-2xl border border-cyan-400/50 bg-slate-950 text-white backdrop:bg-black/80">
      {children}
    </dialog>, document.body,
  );
}

function SeatPicker({ slot, suggestedSeats, partySize, session, onContinue }) {
  const [snapshot, setSnapshot] = useState(null);
  const [selected, setSelected] = useState([]);
  const [serverSuggestion, setServerSuggestion] = useState([]);
  const [viewSeat, setViewSeat] = useState(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(true);
  const [stale, setStale] = useState(false);
  const lifetime = useRef(null);
  const inFlight = useRef(false);
  const lastRoom = useRef(null);

  async function load(signal) {
    const { data } = await session.get('/showtimes/' + slot.showtimeId + '/seats', { signal });
    if (signal.aborted) return data;
    if (!data.success || String(data.showtime?.id) !== slot.showtimeId || !data.roomId || !Array.isArray(data.seats)) {
      throw new Error('Invalid seat map');
    }
    if (lastRoom.current && lastRoom.current !== data.roomId) {
      setSelected([]);
      setViewSeat(null);
      setNotice('Suất chiếu đã đổi phòng. Hãy chọn lại trên sơ đồ mới.');
    }
    lastRoom.current = data.roomId;
    return data;
  }

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    async function sync() {
      if (inFlight.current || controller.signal.aborted || document.hidden) return;
      inFlight.current = true;
      try {
        const data = await load(controller.signal);
        if (!controller.signal.aborted) {
          setSnapshot(data);
          setStale(false);
        }
      } catch {
        if (!controller.signal.aborted) setStale(true);
      } finally {
        if (!controller.signal.aborted) {
          inFlight.current = false;
          setBusy(false);
        }
      }
    }
    inFlight.current = false;
    sync();
    const timer = setInterval(sync, 3000);
    document.addEventListener('visibilitychange', sync);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [session, slot.showtimeId]);

  const saleOpen = snapshot?.saleStatus === 'OPEN_FOR_SALE';
  const missingSuggestion = Boolean(snapshot && suggestedSeats.some(code =>
    !snapshot.seats.some(seat => seat.seatNumber === code && actionable(snapshot, seat))));
  const availableCodes = snapshot?.seats.filter(seat => actionable(snapshot, seat))
    .map(seat => seat.seatNumber).sort().join(',');
  useEffect(() => {
    if (!saleOpen || stale || (suggestedSeats.length && !missingSuggestion) || partySize > 4) return;
    const controller = new AbortController();
    session.get('/showtimes/' + slot.showtimeId + '/recommend-seats', {
      params: { count: partySize, preference: 'CENTER' }, signal: controller.signal,
    }).then(({ data }) => {
      if (!controller.signal.aborted && data.success) {
        setServerSuggestion(data.bestRecommendation?.seatCodes || []);
      }
    }).catch(() => {
      // The map remains usable when there is no recommendation.
    });
    return () => controller.abort();
  }, [partySize, saleOpen, stale, session, slot.showtimeId, suggestedSeats.length, missingSuggestion, availableCodes]);

  const roomType = resolveRoomThemeKey(snapshot?.showtime);
  const seats = snapshot?.seats;
  // Inventory changes must not rebuild the 3D scene or reset the camera.
  const geometry = JSON.stringify((seats || []).map(({ id, seatNumber, row, col, type }) =>
    ({ id, seatNumber, row, col, type })));
  const rows = useMemo(() => createSeatLayout(JSON.parse(geometry), roomType), [geometry, roomType]);
  const byCode = useMemo(() => new Map((seats || []).map(seat => [seat.seatNumber, seat])), [seats]);
  const selectableSeats = new Set((seats || []).filter(seat => !stale && actionable(snapshot, seat)).map(seat => seat.seatNumber));
  const bookedSeats = (seats || []).filter(seat => seat.status === 'BOOKED').map(seat => seat.seatNumber);
  const suggestionCodes = suggestedSeats.length && !missingSuggestion ? suggestedSeats : serverSuggestion;
  const availableSuggestion = suggestionCodes.filter(code => selectableSeats.has(code));
  const validSuggestion = availableSuggestion.length && availableSuggestion.length === suggestionCodes.length;
  const total = selected.reduce((sum, code) => sum + (seatPrice(byCode.get(code)) || 0), 0);
  const targetSeat = selected[0] || availableSuggestion[0];
  const viewingId = byCode.get(viewSeat)?.id;
  const unavailableSelected = stale ? [] : selected.filter(code => !selectableSeats.has(code));
  const availableCount = (seats || []).filter(seat => seat.status === 'AVAILABLE').length;
  const statusNotice = stale ? 'Chưa xác minh được ghế và giá. Vui lòng thử lại.' : notice ||
    (!saleOpen && snapshot ? snapshot.saleMessage || 'Suất chiếu hiện không mở bán.' : '');

  function toggle(code) {
    if (busy || !selectableSeats.has(code)) return;
    setSelected(previous => previous.includes(code) ? previous.filter(value => value !== code) : [...previous, code]);
  }

  async function refresh(continueToBooking = false) {
    if (busy || inFlight.current || !lifetime.current || (continueToBooking && (!selected.length || stale || unavailableSelected.length))) return;
    const { signal } = lifetime.current;
    setBusy(true);
    inFlight.current = true;
    setNotice('');
    try {
      const latest = await load(signal);
      if (signal.aborted) return;
      setSnapshot(latest);
      setStale(false);
      if (snapshot && latest.roomId !== snapshot.roomId) {
        setSelected([]);
        setViewSeat(null);
        setNotice('Suất chiếu đã đổi phòng. Hãy chọn lại trên sơ đồ mới.');
        return;
      }
      const fresh = new Map(latest.seats.map(seat => [seat.seatNumber, seat]));
      const available = selected.filter(code => actionable(latest, fresh.get(code)));
      if (latest.saleStatus !== 'OPEN_FOR_SALE') {
        setViewSeat(null);
        setNotice(latest.saleMessage || 'Suất chiếu hiện không mở bán.');
      } else if (available.length !== selected.length) {
        setNotice('Một số ghế vừa hết khả dụng. Hãy kiểm tra lại lựa chọn.');
      } else if (available.some(code => seatPrice(fresh.get(code)) !== seatPrice(byCode.get(code)))) {
        setNotice('Giá vé đã đổi. Hãy xem giá mới và xác nhận lại.');
      } else if (continueToBooking) {
        onContinue(slot.showtimeId, available, latest.roomId);
      }
    } catch {
      if (!signal.aborted) setStale(true);
    } finally {
      if (!signal.aborted) {
        inFlight.current = false;
        setBusy(false);
      }
    }
  }

  return (
    <section aria-label="Chọn ghế cùng AVEN" data-showtime-id={slot.showtimeId} data-room-id={snapshot?.roomId}
      className="mt-3 min-w-0 rounded-xl border border-cyan-300/25 bg-[#080C1E] p-2.5 text-[11px] text-slate-100">
      {busy && <p role="status" className="text-cyan-100">Đang kiểm tra ghế và giá…</p>}
      {statusNotice && <p role="alert" className="mb-2 text-amber-200">{statusNotice}</p>}
      {(!snapshot || stale) && !busy && <button type="button" onClick={() => refresh()} className="underline">Thử lại</button>}
      {snapshot && <>
        <p className="mb-2 text-cyan-100">
          {snapshot.showtime.roomId?.name || snapshot.showtime.roomName} · {roomLabels[roomType]}
          {snapshot.showtime.startTime && ' · ' + slotLabel.format(new Date(snapshot.showtime.startTime))}
        </p>
        {!stale && <p className="mb-2" aria-live="polite">Tổng {seats.length} ghế · Đã bán {bookedSeats.length} · Trống {availableCount} · Không khả dụng {seats.length - bookedSeats.length - availableCount}</p>}
        {!stale && missingSuggestion && <p className="mb-2 text-amber-200">Ghế đề xuất ban đầu không còn khả dụng. {validSuggestion ? 'Bạn có thể xem phương án mới trên sơ đồ.' : 'Chưa có đề xuất thay thế đã xác minh.'}</p>}
        {unavailableSelected.length > 0 && <p className="mb-2 text-amber-200">
          Ghế đã chọn không còn khả dụng: {unavailableSelected.join(', ')}.{' '}
          <button type="button" className="underline" onClick={() => setSelected(previous => previous.filter(code => !unavailableSelected.includes(code)))}>
            Bỏ các ghế không khả dụng
          </button>
        </p>}
        <SeatGrid compact roomType={roomType} rows={rows} bookedSeats={bookedSeats}
          selectableSeats={selectableSeats} selectedSeats={selected} suggestedSeats={availableSuggestion} onSeatClick={toggle} />
        <div className="my-2 flex flex-wrap gap-x-3 gap-y-1 text-[10px]">
          <span className="text-slate-300">Thường</span><span className="text-violet-300">VIP PRIME</span>
          <span className="text-rose-300">Đã bán</span><span className="text-slate-400">Không khả dụng</span>
          <span className="text-cyan-300">AVEN đề xuất</span>
        </div>
        <div className="flex flex-wrap gap-2">
          {Boolean(validSuggestion) && <button type="button" disabled={busy} onClick={() => setSelected(availableSuggestion)}
            className="rounded border border-cyan-300/60 px-2 py-1.5 text-cyan-100">Chọn ghế AVEN đề xuất</button>}
          {targetSeat && <button type="button" disabled={busy} onClick={() => setViewSeat(targetSeat)}
            className="rounded border border-violet-300/60 px-2 py-1.5 text-violet-100">Xem góc nhìn 3D · {targetSeat}</button>}
        </div>
        {selected.length > 0 && <p className="my-2 break-words">Ghế {selected.join(', ')} · Tiền vé tạm tính <strong>{money.format(total)}</strong></p>}
        <button type="button" disabled={busy || stale || !selected.length || Boolean(unavailableSelected.length)} onClick={() => refresh(true)}
          className="mt-2 w-full rounded bg-cyan-300 px-2 py-2 font-bold text-slate-950 disabled:opacity-45">
          Kiểm tra và sang trang đặt vé
        </button>
        {viewingId && <SeatView onClose={() => setViewSeat(null)}>
          {(statusNotice || unavailableSelected.length > 0) && <p role="alert" className="p-2 text-amber-200">
            {statusNotice || 'Một số ghế đã chọn không còn khả dụng. Hãy quay lại sơ đồ để kiểm tra.'}
          </p>}
          <Suspense fallback={<p className="p-5 text-cyan-100">Đang mở góc nhìn 3D…</p>}>
            <Theater3DExperience roomType={roomType} roomId={snapshot.roomId} showtimeId={slot.showtimeId}
              rows={rows} initialSeatId={viewingId} bookedSeats={bookedSeats} selectableSeats={selectableSeats}
              selectedSeats={selected} total={total} onSeatClick={toggle}
              canConfirm={!busy && !stale && !unavailableSelected.length}
              onConfirm={() => { setViewSeat(null); refresh(true); }} onClose={() => setViewSeat(null)} />
          </Suspense>
        </SeatView>}
      </>}
    </section>
  );
}

export default function ChatSeatMap({ slots, suggestion, partySize, session, onContinue }) {
  const [showtimeId, setShowtimeId] = useState(slots.length === 1 ? slots[0].showtimeId : '');
  const slot = slots.find(item => item.showtimeId === showtimeId);
  return <>
    {slots.length > 1 && <label className="mt-2 block text-xs text-cyan-100">
      Suất chiếu để xem ghế
      <select className="mt-1 w-full rounded border border-cyan-400/30 bg-slate-950 p-1.5"
        value={showtimeId} onChange={event => setShowtimeId(event.target.value)}>
        <option value="">Chọn suất chiếu</option>
        {slots.map(item => <option key={item.showtimeId} value={item.showtimeId}>{item.label}</option>)}
      </select>
    </label>}
    {slot && <SeatPicker key={slot.showtimeId} slot={slot} session={session} partySize={partySize}
      suggestedSeats={suggestion?.showtimeId === slot.showtimeId ? suggestion.codes : []} onContinue={onContinue} />}
  </>;
}
