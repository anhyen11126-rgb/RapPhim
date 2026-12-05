import React, { useEffect, useRef, useState } from 'react';
import { ArrowRightLeft, X } from 'lucide-react';
import api from '../../services/api';

const field = 'block w-full rounded-lg border border-indigo-400/35 bg-slate-950 p-2 text-sm text-slate-100';
const button = 'rounded-lg border border-cyan-300/50 bg-cyan-950 px-3 py-2 text-sm font-semibold text-cyan-100 disabled:opacity-40';
const endpoint = '/admin/showtimes/room-transfers';
const id = row => String(row?.id || row?._id || '');
const minute = value => new Date(value).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
const initial = { mode: 'SINGLE', showtimeId: '', fromRoomId: '', toRoomId: '', startDate: '', endDate: '',
  reason: '', allowDifferentType: false };

export default function ShowtimeRoomTransferPanel({ cinemaId, showtimes, rooms, onClose, onScheduleChanged }) {
  const dialog = useRef(null);
  const [form, setForm] = useState(initial);
  const [impact, setImpact] = useState(null);
  const [history, setHistory] = useState([]);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const load = async signal => {
    const { data } = await api.get(endpoint, { params: { cinemaId }, signal });
    if (!signal?.aborted) setHistory(data);
  };
  useEffect(() => {
    dialog.current.showModal();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal).catch(() => { if (!controller.signal.aborted) setError('Không tải được lịch sử điều chuyển.'); });
    return () => controller.abort();
  }, [cinemaId]);
  const change = patch => { setForm(previous => ({ ...previous, ...patch })); setImpact(null); };
  const execute = async operation => {
    setPending(true);
    setError('');
    setFeedback('');
    try { await operation(); }
    catch (err) { setError(err.response?.data?.message || 'Không thực hiện được điều chuyển.'); }
    finally { setPending(false); }
  };
  const selected = showtimes.find(slot => id(slot) === form.showtimeId);
  const roomId = form.mode === 'SINGLE'
    ? String(selected?.roomId?._id || selected?.roomId?.id || selected?.roomId || '') : form.fromRoomId;
  const scopedRooms = rooms.filter(room => !room.cinemaId || String(room.cinemaId._id || room.cinemaId) === String(cinemaId));
  const source = scopedRooms.find(room => id(room) === roomId);
  const targetRooms = scopedRooms.filter(room => id(room) !== roomId && room.status === 'ACTIVE')
    .sort((a, b) => Number(b.roomType === source?.roomType) - Number(a.roomType === source?.roomType));
  const target = targetRooms.find(room => id(room) === form.toRoomId);
  const available = showtimes.filter(slot => !slot.cancelledAt && slot.lifecycleStatus !== 'CANCELLED'
    && +new Date(slot.startTime) > Date.now() && scopedRooms.some(room => id(room) === String(slot.roomId?._id || slot.roomId?.id || slot.roomId)));
  return <dialog ref={dialog} aria-labelledby="room-transfer-title" onCancel={event => { event.preventDefault(); if (!pending) onClose(); }}
    className="fixed inset-0 m-auto max-h-[calc(100dvh-1rem)] w-[min(46rem,calc(100vw-1rem))] max-w-none overflow-auto rounded-2xl border border-cyan-300/50 bg-gradient-to-br from-slate-900 to-indigo-950 p-4 text-slate-100 backdrop:bg-slate-950/70">
    <header className="mb-3 flex items-center justify-between">
      <h2 id="room-transfer-title" className="flex items-center gap-2 font-bold text-cyan-100"><ArrowRightLeft size={18} /> Điều chuyển phòng chiếu</h2>
      <button type="button" className={button} aria-label="Đóng điều chuyển" disabled={pending} onClick={onClose}><X size={18} /></button>
    </header>
    {error && <p role="alert" className="mb-2 text-sm text-rose-200">{error}</p>}
    {feedback && <p role="status" className="mb-2 text-sm text-cyan-200">{feedback}</p>}
    <form className="grid gap-3 sm:grid-cols-2" onSubmit={event => {
      event.preventDefault();
      execute(async () => {
        setImpact(null);
        setImpact((await api.post(endpoint + '/preview', form)).data);
      });
    }}>
      <label className="text-xs">Phạm vi<select aria-label="Phạm vi điều chuyển" className={field} value={form.mode}
        disabled={pending} onChange={event => change({ mode: event.target.value, toRoomId: '' })}>
        <option value="SINGLE">Một suất của ngày đang xem</option><option value="RANGE">Theo khoảng ngày</option>
        <option value="FUTURE">Toàn bộ suất tương lai của phòng</option>
      </select></label>
      {form.mode === 'SINGLE' ? <label className="text-xs">Suất chiếu
        <select aria-label="Suất chiếu điều chuyển" required className={field} value={form.showtimeId} disabled={pending}
          onChange={event => change({ showtimeId: event.target.value, toRoomId: '' })}>
          <option value="">Chọn suất chiếu</option>{available.map(slot => <option key={id(slot)} value={id(slot)}>
            {minute(slot.startTime)} · {slot.movieId?.title || slot.movie?.title || slot.movieTitle || 'Phim'} · {slot.roomId?.name || slot.roomName}
          </option>)}
        </select></label> : <label className="text-xs">Phòng nguồn
        <select aria-label="Phòng nguồn" required className={field} disabled={pending} value={form.fromRoomId}
          onChange={event => change({ fromRoomId: event.target.value, toRoomId: '' })}>
          <option value="">Chọn phòng</option>{scopedRooms.map(room => <option key={id(room)} value={id(room)}>{room.name}</option>)}
        </select></label>}
      {form.mode === 'RANGE' && <>
        <label className="text-xs">Từ ngày (giờ VN)<input required className={field} type="date" disabled={pending} value={form.startDate} onChange={event => change({ startDate: event.target.value })} /></label>
        <label className="text-xs">Đến ngày (giờ VN)<input required className={field} type="date" disabled={pending} min={form.startDate} value={form.endDate} onChange={event => change({ endDate: event.target.value })} /></label>
      </>}
      <label className="text-xs">Phòng đích<select aria-label="Phòng đích" className={field} required disabled={pending || !source}
        value={form.toRoomId} onChange={event => change({ toRoomId: event.target.value, allowDifferentType: false })}>
        <option value="">Chọn phòng</option>{targetRooms.map(room => <option key={id(room)} value={id(room)}>{room.name}</option>)}
      </select></label>
      <label className="text-xs">Lý do<input required maxLength={300} className={field} disabled={pending} value={form.reason} onChange={event => change({ reason: event.target.value })} /></label>
      {target && source?.roomType !== target.roomType && <label className="flex items-center gap-2 text-xs sm:col-span-2">
        <input type="checkbox" checked={form.allowDifferentType} onChange={event => change({ allowDifferentType: event.target.checked })} /> Xác nhận dùng phòng khác loại
      </label>}
      <div className="sm:col-span-2"><button className={button} disabled={pending}>Xem trước tác động</button></div>
    </form>
    {impact && <section className="my-3 space-y-2 rounded-lg border border-violet-400/35 p-3 text-sm">
      <p>{impact.move.length} suất có thể thay thế · {impact.blockers.length} suất cần xử lý riêng</p>
      <ul className="max-h-36 overflow-auto text-xs">
        {impact.blockers.map(slot => <li key={slot.id} className="text-amber-200">{minute(slot.startTime)} · {slot.reason}</li>)}
        {impact.move.map(slot => <li key={slot.id}>{minute(slot.startTime)} · {slot.price.toLocaleString('vi-VN')} đ</li>)}
      </ul>
      <button type="button" className={button} disabled={pending || Boolean(impact.blockers.length) || !impact.move.length}
        onClick={() => execute(async () => {
          const { data } = await api.post(endpoint + '/confirm', { ...form, signature: impact.signature });
          setImpact(null); setForm(initial);
          setFeedback('Đã điều chuyển ' + data.replacements.length + ' suất.');
          await load(); onScheduleChanged();
        })}>Xác nhận điều chuyển</button>
    </section>}
    <section className="mt-4 space-y-1 border-t border-indigo-400/25 pt-3">
      <h3 className="font-bold text-cyan-100">Lịch sử điều chuyển</h3>
      {!history.length && <p className="text-xs text-slate-400">Chưa có điều chuyển.</p>}
      {history.map(item => <p key={item._id} className="text-xs">
        {minute(item.createdAt)} · {item.fromRoomId?.name} → {item.toRoomId?.name} · {item.replacements.length} suất · {item.reason}
      </p>)}
    </section>
  </dialog>;
}
