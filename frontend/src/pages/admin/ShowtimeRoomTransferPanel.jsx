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

const roomTypes = ['IMAX Laser', 'Dolby Atmos', 'Gold Class'];
const clock = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const date = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short' });
const movieId = slot => id(slot.movieId || slot.movie) || String(slot.movieId || '');
const title = slot => slot.movieId?.title || slot.movie?.title || slot.movieTitle || 'Phim';
const physicalRoomId = slot => id(slot?.roomId) || String(slot?.roomId || '');

function TransferShowtimePicker({ slots, rooms, selected, disabled, onSelect }) {
  const [film, setFilm] = useState(() => selected ? movieId(selected) : '');
  const films = new Map(slots.map(slot => [movieId(slot), title(slot)]));
  const physicalRooms = new Map(rooms.map(room => [id(room), room]));
  const rows = new Map();

  for (const slot of slots.filter(slot => movieId(slot) === film).sort((a, b) => +new Date(a.startTime) - +new Date(b.startTime))) {
    const room = physicalRooms.get(physicalRoomId(slot));
    const day = date.format(new Date(slot.startTime));
    const time = clock.format(new Date(slot.startTime));
    const key = day + ' ' + time;
    if (!rows.has(key)) rows.set(key, { day, time, cells: new Map() });
    const { cells } = rows.get(key);
    if (!cells.has(room.roomType)) cells.set(room.roomType, []);
    cells.get(room.roomType).push({ slot, room });
  }

  return <section className="min-w-0 space-y-2 sm:col-span-2">
    <label className="block text-xs">Phim
      <select aria-label="Phim" className={field} value={film} disabled={disabled || !films.size}
        onChange={event => { setFilm(event.target.value); onSelect(''); }}>
        <option value="">Chọn phim</option>
        {[...films].sort((a, b) => a[1].localeCompare(b[1], 'vi')).map(([key, name]) =>
          <option key={key} value={key}>{name}</option>)}
      </select>
    </label>
    {!films.size && <p className="text-sm text-slate-300">Không có suất tương lai trong ngày đang xem.</p>}
    {rows.size > 0 && <div tabIndex={0} role="region" aria-label="Ma trận suất chiếu"
      className="max-h-52 overflow-auto rounded-xl border border-cyan-300/30 bg-slate-950/70">
      <table className="w-full min-w-[28rem] table-fixed text-left text-xs">
        <thead className="sticky top-0 bg-indigo-950 text-cyan-100">
          <tr><th scope="col" className="w-20 p-2">Giờ VN</th>
            {roomTypes.map(type => <th key={type} scope="col" className="p-2">{type}</th>)}</tr>
        </thead>
        <tbody>{[...rows].map(([key, row]) => <tr key={key} className="border-t border-cyan-300/15">
          <th scope="row" className="p-2"><span className="block font-mono">{row.time}</span>
            <span className="text-[10px] font-normal text-slate-300">{row.day}</span></th>
          {roomTypes.map(type => <td key={type} className="p-1.5 align-top">
            <div className="flex flex-col gap-1">{row.cells.get(type)?.map(({ slot, room }) => {
              const active = id(selected) === id(slot);
              return <button key={id(slot)} type="button" aria-pressed={active} disabled={disabled}
                onClick={() => onSelect(id(slot))}
                className={'rounded border px-2 py-1.5 text-left ' + (active
                  ? 'border-cyan-200 bg-cyan-800 text-white' : 'border-indigo-400/35 bg-indigo-950 hover:border-cyan-300')}>
                {room.name}
              </button>;
            }) || <span className="px-2 text-slate-400">—</span>}</div>
          </td>)}
        </tr>)}</tbody>
      </table>
    </div>}
    {selected && <p role="status" className="rounded border border-cyan-300/30 bg-cyan-950/60 p-2 text-xs text-cyan-100">
      {title(selected)} · {date.format(new Date(selected.startTime))} · {clock.format(new Date(selected.startTime))} · {physicalRooms.get(physicalRoomId(selected))?.name}
    </p>}
  </section>;
}

export default function ShowtimeRoomTransferPanel({ cinemaId, showtimes, rooms, maintenanceRoomId, initialShowtimeId, onClose, onScheduleChanged }) {
  const dialog = useRef(null);
  const [form, setForm] = useState(() => maintenanceRoomId ? { ...initial, mode: 'FUTURE', fromRoomId: maintenanceRoomId, maintenanceOnly: true,
    reason: rooms.find(room => id(room) === maintenanceRoomId)?.maintenance?.reason || 'Bảo trì phòng chiếu' } : { ...initial, showtimeId: initialShowtimeId || '' });
  const [options, setOptions] = useState(null);
  const [checking, setChecking] = useState(false);
  const [optionsError, setOptionsError] = useState('');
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
    ? physicalRoomId(selected) : form.fromRoomId;
  const scopedRooms = rooms.filter(room => !room.cinemaId || String(room.cinemaId._id || room.cinemaId) === String(cinemaId));
  const source = scopedRooms.find(room => id(room) === roomId);
  const targetRooms = scopedRooms.filter(room => id(room) !== roomId)
    .sort((a, b) => Number(b.roomType === source?.roomType) - Number(a.roomType === source?.roomType));
  const { mode, showtimeId, fromRoomId, startDate, endDate, maintenanceOnly } = form;
  useEffect(() => {
    setOptions(null);
    setOptionsError('');
    setChecking(false);
    if (!roomId || (mode === 'RANGE' && (!startDate || !endDate || endDate < startDate))) return;
    const controller = new AbortController();
    setChecking(true);
    api.post(endpoint + '/options', { mode, showtimeId, fromRoomId, startDate, endDate, maintenanceOnly }, { signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setOptions(data); })
      .catch(error => { if (!controller.signal.aborted) setOptionsError(error.response?.data?.message || 'Không kiểm tra được phòng đích.'); })
      .finally(() => { if (!controller.signal.aborted) setChecking(false); });
    return () => controller.abort();
  }, [mode, showtimeId, fromRoomId, startDate, endDate, maintenanceOnly, roomId]);
  const stateLabel = { AVAILABLE: 'Khả dụng', CONFLICT: 'Trùng lịch', MAINTENANCE: 'Bảo trì' };
  const optionById = new Map((options || []).map(option => [String(option.roomId), option]));
  const sameTypeAvailable = options?.some(option => !option.differentType && option.status === 'AVAILABLE' && !option.blockers.length);
  const target = targetRooms.find(room => id(room) === form.toRoomId);
  const available = showtimes.filter(slot => !slot.cancelledAt && slot.lifecycleStatus !== 'CANCELLED'
    && +new Date(slot.startTime) > Date.now() && scopedRooms.some(room => id(room) === physicalRoomId(slot)));
  return <dialog ref={dialog} aria-labelledby="room-transfer-title" onCancel={event => { event.preventDefault(); if (!pending) onClose(); }}
    className="fixed inset-0 m-auto max-h-[calc(100dvh-1rem)] w-[min(46rem,calc(100vw-1rem))] max-w-none overflow-auto rounded-2xl border border-cyan-300/50 bg-gradient-to-br from-slate-900 to-indigo-950 p-4 text-slate-100 backdrop:bg-slate-950/70">
    <header className="mb-3 flex items-center justify-between">
      <h2 id="room-transfer-title" className="flex items-center gap-2 font-bold text-cyan-100"><ArrowRightLeft size={18} /> Điều chuyển phòng chiếu</h2>
      <button type="button" className={button} aria-label="Đóng điều chuyển" disabled={pending} onClick={onClose}><X size={18} /></button>
    </header>
    {maintenanceOnly && <p className="mb-2 text-sm text-amber-200">Chỉ kiểm tra các suất tương lai nằm trong thời gian bảo trì của phòng nguồn.</p>}
    {checking && <p role="status">Đang kiểm tra phòng đích…</p>}
    {optionsError && <p role="alert" className="text-amber-200">{optionsError}</p>}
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
      {form.mode === 'SINGLE' ? <TransferShowtimePicker slots={available} rooms={scopedRooms} selected={selected} disabled={pending}
        onSelect={showtimeId => change({ showtimeId, toRoomId: '', allowDifferentType: false })} /> : <label className="text-xs">Phòng nguồn
        <select aria-label="Phòng nguồn" required className={field} disabled={pending} value={form.fromRoomId}
          onChange={event => change({ fromRoomId: event.target.value, toRoomId: '' })}>
          <option value="">Chọn phòng</option>{scopedRooms.map(room => <option key={id(room)} value={id(room)}>{room.name}</option>)}
        </select></label>}
      {form.mode === 'RANGE' && <>
        <label className="text-xs">Từ ngày (giờ VN)<input required className={field} type="date" disabled={pending} value={form.startDate} onChange={event => change({ startDate: event.target.value })} /></label>
        <label className="text-xs">Đến ngày (giờ VN)<input required className={field} type="date" disabled={pending} min={form.startDate} value={form.endDate} onChange={event => change({ endDate: event.target.value })} /></label>
      </>}
      <label className="text-xs">Phòng đích<select aria-label="Phòng đích" className={field} required disabled={pending || !source || checking || !options}
        value={form.toRoomId} onChange={event => change({ toRoomId: event.target.value, allowDifferentType: false })}>
        <option value="">Chọn phòng</option>{targetRooms.map(room => <option key={id(room)} value={id(room)}>{room.name} · {stateLabel[optionById.get(id(room))?.status]}</option>)}
      </select></label>
      <label className="text-xs">Lý do<input required maxLength={300} className={field} disabled={pending} value={form.reason} onChange={event => change({ reason: event.target.value })} /></label>
      {target && optionById.get(id(target))?.differentType && <label className="flex items-center gap-2 text-xs sm:col-span-2">
        <input type="checkbox" checked={form.allowDifferentType} onChange={event => change({ allowDifferentType: event.target.checked })} /> Xác nhận dùng phòng khác loại
      </label>}
      <div className="sm:col-span-2"><button className={button} disabled={pending}>Xem trước tác động</button></div>
    </form>
    {options && <section className="my-3 max-h-52 space-y-2 overflow-auto rounded-lg border border-indigo-400/30 p-3 text-xs">
      <h3 className="font-bold text-cyan-200">Khả dụng theo phòng</h3>
      {!sameTypeAvailable && <p className="text-amber-200">Có thể xem phòng khác loại hoặc giờ gợi ý bên dưới. Lịch hiện tại chỉ thay đổi sau khi xác nhận điều chuyển.</p>}
      {targetRooms.map(room => {
        const option = optionById.get(id(room));
        return option && <details key={id(room)} open={form.toRoomId === id(room) || undefined}>
          <summary>{room.name} · {room.roomType} · {stateLabel[option.status]}{option.blockers.length > 0 && ' · ' + option.blockers.length + ' suất bị chặn'}</summary>
          {option.blockers.map(slot => <p key={slot.id} className="ml-4 text-amber-200">
            {slot.title} · {minute(slot.startTime)} · {slot.reason}
            {slot.conflict && <> · {slot.conflict.title} ({minute(slot.conflict.startTime)}–{minute(slot.conflict.endTime)})</>}
          </p>)}
          {option.suggestions.length > 0 && <p className="ml-4">Giờ tham khảo ? {option.suggestions.map(minute).join(' · ')}</p>}
        </details>;
      })}
    </section>}
    {options?.[0] && mode !== 'SINGLE' && <ul className="max-h-28 overflow-auto text-xs">
      {[...options[0].move, ...options[0].blockers].sort((a, b) => +new Date(a.startTime) - +new Date(b.startTime))
        .map(slot => <li key={slot.id}>{slot.title} · {minute(slot.startTime)} · {source?.name}</li>)}
    </ul>}
    {source && <p className="text-xs text-slate-300">Phòng nguồn ? {source.name}{selected && mode === 'SINGLE' && (' · ' + minute(selected.startTime) + ' · ' + (selected.movieId?.title || selected.movieTitle || selected.movie?.title || 'Phim'))}</p>}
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
    <details className="mt-4 max-h-40 space-y-1 overflow-auto border-t border-indigo-400/25 pt-3">
      <summary className="font-bold text-cyan-100">Lịch sử điều chuyển ({history.length})</summary>
      {!history.length && <p className="text-xs text-slate-400">Chưa có điều chuyển.</p>}
      {history.map(item => <p key={item._id} className="text-xs">
        {minute(item.createdAt)} · {item.fromRoomId?.name} → {item.toRoomId?.name} · {item.replacements.length} suất · {item.reason}
      </p>)}
    </details>
  </dialog>;
}
