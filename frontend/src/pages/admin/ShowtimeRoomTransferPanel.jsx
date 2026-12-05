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
const roomNumber = room => room.roomNumber ?? room.name.match(/\d+/)?.[0] ?? room.name;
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

  return <section className="min-w-0 space-y-3">
    <label className="block text-xs">Phim
      <select aria-label="Phim" className={field} value={film} disabled={disabled || !films.size}
        onChange={event => { setFilm(event.target.value); onSelect(''); }}>
        <option value="">Chọn phim</option>
        {[...films].sort((a, b) => a[1].localeCompare(b[1], 'vi')).map(([key, name]) =>
          <option key={key} value={key}>{name}</option>)}
      </select>
    </label>
    {!films.size && <p className="text-sm text-slate-300">Không có suất tương lai trong ngày đang xem.</p>}
    {rows.size > 0 && <div role="region" aria-label="Ma trận suất chiếu" className="rounded-xl bg-slate-950/55 p-2">
      <p className="px-2 py-1 text-xs font-medium text-slate-300">{[...new Set([...rows.values()].map(row => row.day))].join(' · ')}</p>
      <table className="w-full table-fixed text-left text-xs">
        <thead className="text-slate-300">
          <tr><th scope="col" className="w-[22%] p-2">Giờ VN</th>
            {roomTypes.map(type => <th key={type} scope="col" className="p-2">{type.split(' ')[0]}</th>)}</tr>
        </thead>
        <tbody>{[...rows].map(([key, row]) => <tr key={key} className="border-t border-cyan-300/15">
          <th scope="row" className="p-2 font-mono">{row.time}</th>
          {roomTypes.map(type => <td key={type} className="p-1.5 align-top">
            <div className="flex flex-col gap-1">{row.cells.get(type)?.map(({ slot, room }) => {
              const active = id(selected) === id(slot);
              return <button key={id(slot)} type="button" aria-label={room.name} aria-pressed={active} disabled={disabled}
                onClick={() => onSelect(id(slot))}
                className={'rounded border px-2 py-1.5 text-left ' + (active
                  ? 'border-cyan-200 bg-cyan-800 text-white' : 'border-indigo-400/35 bg-indigo-950 hover:border-cyan-300')}>
                {roomNumber(room)}
              </button>;
            }) || <span className="px-2 text-slate-400">—</span>}</div>
          </td>)}
        </tr>)}</tbody>
      </table>
    </div>}
    {selected && <p role="status" className="rounded border border-cyan-300/30 bg-cyan-950/60 p-2 text-xs text-cyan-100">
      Đã chọn · {clock.format(new Date(selected.startTime))} · {physicalRooms.get(physicalRoomId(selected))?.name}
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
  const optionById = new Map((options || []).map(option => [String(option.roomId), option]));
  const selectedOption = optionById.get(form.toRoomId);
  const selectable = option => option?.status === 'AVAILABLE' && !option.blockers.length && option.move.length > 0;
  const available = showtimes.filter(slot => !slot.cancelledAt && slot.lifecycleStatus !== 'CANCELLED'
    && +new Date(slot.startTime) > Date.now() && scopedRooms.some(room => id(room) === physicalRoomId(slot)));
  const ready = !pending && !checking && selectable(selectedOption)
    && (!selectedOption.differentType || form.allowDifferentType);
  const roomGroups = roomTypes.map(type => ({
    type, rooms: targetRooms.filter(room => room.roomType === type && optionById.has(id(room))),
  })).filter(group => group.rooms.length);
  const primary = roomGroups.filter(group => group.rooms.some(room => !optionById.get(id(room)).differentType));
  const alternatives = roomGroups.filter(group => !primary.includes(group));
  const statuses = {
    AVAILABLE: ['Khả dụng', 'bg-emerald-400/10 text-emerald-200'],
    CONFLICT: ['Trùng lịch', 'bg-amber-400/10 text-amber-200'],
    MAINTENANCE: ['Bảo trì', 'bg-rose-400/10 text-rose-200'],
    PROTECTED: ['Cần xử lý riêng', 'bg-amber-400/10 text-amber-200'],
  };
  const renderGroups = groups => groups.map(group => <section key={group.type} className="space-y-2">
    <h4 className="text-xs font-semibold text-slate-300">{group.type}</h4>
    <ul className="grid gap-2 min-[390px]:grid-cols-2">
      {group.rooms.map(room => {
        const option = optionById.get(id(room));
        const [label, color] = statuses[selectable(option) || option.status !== 'AVAILABLE' ? option.status : 'PROTECTED'];
        const active = form.toRoomId === id(room);
        return <li key={id(room)} className="min-w-0 rounded-lg bg-slate-950/50">
          <button type="button" aria-pressed={active} disabled={pending || checking || !selectable(option)}
            onClick={() => change({ toRoomId: id(room), allowDifferentType: false })}
            className={'flex w-full flex-col items-start gap-2 rounded-lg p-3 text-left disabled:cursor-not-allowed '
              + (active ? 'bg-cyan-900/70 ring-1 ring-cyan-300' : 'enabled:hover:bg-indigo-900/70')}>
            <span className="text-sm font-semibold leading-snug">{room.name}</span>
            <span className={'rounded px-2 py-0.5 text-[11px] font-medium ' + color}>{label}</span>
          </button>
          {!!option.blockers.length && <details className="px-3 pb-2 text-xs text-slate-300">
            <summary className="cursor-pointer">{option.status === 'CONFLICT' ? 'Chi tiết xung đột' : 'Suất bị ảnh hưởng'} ({option.blockers.length})</summary>
            <ul className="mt-2 space-y-2">
              {option.blockers.map(slot => <li key={slot.id}>{slot.title} · {minute(slot.startTime)} · {slot.reason}
                {slot.conflict && <span className="block text-amber-200">{slot.conflict.title} · {minute(slot.conflict.startTime)}–{clock.format(new Date(slot.conflict.endTime))}</span>}
              </li>)}
            </ul>
          </details>}
          {!!option.suggestions.length && <details className="px-3 pb-2 text-xs text-slate-300">
            <summary className="cursor-pointer">Giờ gợi ý</summary>
            <p className="mt-2">{option.suggestions.map(minute).join(' · ')}</p>
          </details>}
        </li>;
      })}
    </ul>
  </section>);
  return <dialog ref={dialog} aria-labelledby="room-transfer-title"
    onCancel={event => { event.preventDefault(); if (!pending) onClose(); }}
    className="fixed inset-0 m-auto w-[min(60rem,calc(100vw-1rem))] max-h-none max-w-none overflow-hidden rounded-2xl p-0 border border-cyan-300/30 bg-slate-950 text-slate-100 shadow-2xl backdrop:bg-slate-950/75">
    <form className="flex max-h-[calc(100dvh-1rem-2px)] flex-col bg-gradient-to-br from-slate-900 via-[#11152d] to-indigo-950"
      onSubmit={event => {
        event.preventDefault();
        if (ready) execute(async () => {
          setImpact(null);
          setImpact((await api.post(endpoint + '/preview', form)).data);
        });
      }}>
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-white/10 px-4 py-3 sm:px-6">
        <h2 id="room-transfer-title" className="flex items-center gap-2 text-base font-semibold text-cyan-50 sm:text-lg">
          <ArrowRightLeft size={18} className="text-cyan-300" /> Điều chuyển phòng chiếu
        </h2>
        <button type="button" className="rounded-lg p-2 text-slate-300 hover:bg-white/10" aria-label="Đóng điều chuyển" disabled={pending} onClick={onClose}><X size={18} /></button>
      </header>
      <div className="min-h-0 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-5">
        {error && <p role="alert" className="mb-3 text-sm text-rose-200">{error}</p>}
        {feedback && <p role="status" className="mb-3 text-sm text-cyan-200">{feedback}</p>}
        <div className="grid gap-5 md:grid-cols-2">
          <section className="min-w-0 space-y-3" aria-labelledby="transfer-source-heading">
            <h3 id="transfer-source-heading" className="text-sm font-semibold text-cyan-100">Suất chiếu nguồn</h3>
            {maintenanceOnly && <p className="text-xs text-amber-200">Chỉ kiểm tra các suất tương lai nằm trong thời gian bảo trì của phòng nguồn.</p>}
            <label className="block text-xs">Phạm vi<select aria-label="Phạm vi điều chuyển" className={field} value={mode} disabled={pending}
              onChange={event => change({ mode: event.target.value, toRoomId: '', allowDifferentType: false })}>
              <option value="SINGLE">Một suất của ngày đang xem</option><option value="RANGE">Theo khoảng ngày</option>
              <option value="FUTURE">Toàn bộ suất tương lai của phòng</option>
            </select></label>
            {mode === 'SINGLE' ? <TransferShowtimePicker slots={available} rooms={scopedRooms} selected={selected} disabled={pending}
              onSelect={showtimeId => change({ showtimeId, toRoomId: '', allowDifferentType: false })} /> :
              <label className="block text-xs">Phòng nguồn
                <select aria-label="Phòng nguồn" required className={field} disabled={pending} value={form.fromRoomId}
                  onChange={event => change({ fromRoomId: event.target.value, toRoomId: '', allowDifferentType: false })}>
                  <option value="">Chọn phòng</option>{scopedRooms.map(room => <option key={id(room)} value={id(room)}>{room.name}</option>)}
                </select>
              </label>}
            {mode === 'RANGE' && <div className="grid grid-cols-2 gap-2">
              <label className="min-w-0 text-xs">Từ ngày (giờ VN)<input required className={field} type="date" disabled={pending} value={startDate} onChange={event => change({ startDate: event.target.value, toRoomId: '' })} /></label>
              <label className="min-w-0 text-xs">Đến ngày (giờ VN)<input required className={field} type="date" disabled={pending} min={startDate} value={endDate} onChange={event => change({ endDate: event.target.value, toRoomId: '' })} /></label>
            </div>}
            <label className="block text-xs">Lý do<textarea required rows={2} maxLength={300} className={field} disabled={pending}
              value={form.reason} onChange={event => change({ reason: event.target.value })} /></label>
            {options?.[0] && mode !== 'SINGLE' && <details className="text-xs text-slate-300">
              <summary className="cursor-pointer">Suất thuộc phạm vi</summary>
              <ul className="mt-2 space-y-1">{[...options[0].move, ...options[0].blockers]
                .sort((a, b) => +new Date(a.startTime) - +new Date(b.startTime))
                .map(slot => <li key={slot.id}>{slot.title} · {minute(slot.startTime)}</li>)}</ul>
            </details>}
          </section>
          <section aria-labelledby="transfer-target-heading" className="min-w-0 space-y-3 rounded-xl bg-indigo-950/35 p-3 sm:p-4">
            <h3 id="transfer-target-heading" className="text-sm font-semibold text-cyan-100">Phòng thay thế</h3>
            {!source && <p className="text-sm text-slate-300">Chọn suất chiếu hoặc phòng nguồn.</p>}
            {checking && <p role="status" className="text-sm text-slate-300">Đang kiểm tra phòng…</p>}
            {optionsError && <p role="alert" className="text-sm text-amber-200">{optionsError}</p>}
            {renderGroups(primary)}
            {!!alternatives.length && <details className="space-y-3">
              <summary className="cursor-pointer text-sm font-medium text-cyan-100">Phòng khác loại ({alternatives.reduce((count, group) => count + group.rooms.length, 0)})</summary>
              {renderGroups(alternatives)}
              {selectedOption?.differentType && <label className="flex items-center gap-2 text-xs text-slate-200">
                <input type="checkbox" checked={form.allowDifferentType} disabled={pending}
                  onChange={event => change({ allowDifferentType: event.target.checked })} /> Xác nhận dùng phòng khác loại
              </label>}
            </details>}
          </section>
        </div>
        {impact && <details className="mt-4 text-sm text-cyan-100">
          <summary className="cursor-pointer">Chi tiết tác động</summary>
          <ul className="mt-2 space-y-1 text-xs">
            {impact.blockers.map(slot => <li key={slot.id} className="text-amber-200">{minute(slot.startTime)} · {slot.reason}</li>)}
            {impact.move.map(slot => <li key={slot.id}>{minute(slot.startTime)} · {slot.price.toLocaleString('vi-VN')} đ</li>)}
          </ul>
        </details>}
        <details className="mt-4 border-t border-white/10 pt-3 text-xs text-slate-300">
          <summary className="cursor-pointer font-medium">Lịch sử điều chuyển ({history.length})</summary>
          {!history.length && <p className="mt-2">Chưa có điều chuyển.</p>}
          {history.map(item => <p key={item._id} className="mt-2">
            {minute(item.createdAt)} · {item.fromRoomId?.name} → {item.toRoomId?.name} · {item.replacements.length} suất · {item.reason}
          </p>)}
        </details>
      </div>
      <footer className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-white/10 bg-slate-900/90 px-4 py-3 sm:px-6">
        {impact && <p role="status" className="w-full self-center text-xs text-slate-300 sm:mr-auto sm:w-auto">
          {impact.move.length} suất có thể thay thế · {impact.blockers.length} suất cần xử lý riêng
        </p>}
        <button type="submit" className={button} disabled={!ready}>Xem trước tác động</button>
        {impact && <button type="button" className={button} disabled={!ready || Boolean(impact.blockers.length) || !impact.move.length}
          onClick={() => execute(async () => {
            const { data } = await api.post(endpoint + '/confirm', { ...form, signature: impact.signature });
            setImpact(null); setForm(initial);
            setFeedback('Đã điều chuyển ' + data.replacements.length + ' suất.');
            await load(); onScheduleChanged();
          })}>Xác nhận điều chuyển</button>}
      </footer>
    </form>
  </dialog>;
}
