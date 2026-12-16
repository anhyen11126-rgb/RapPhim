import React, { useEffect, useRef, useState } from 'react';
import { ArrowRightLeft, Check, X } from 'lucide-react';
import api from '../../services/api';

const field = 'block w-full rounded-lg border border-indigo-400/35 bg-slate-950 p-2 text-sm text-slate-100';
const button = 'rounded-lg border border-cyan-300/50 bg-cyan-950 px-3 py-2 text-sm font-semibold text-cyan-100 disabled:opacity-40';
const endpoint = '/admin/showtimes/room-transfers';
const id = row => String(row?.id || row?._id || '');
const minute = value => new Date(value).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
const initial = { mode: 'SINGLE', showtimeId: '', fromRoomId: '', planSignature: '', startDate: '', endDate: '',
  reason: '', allowDifferentType: false };

const roomTypes = ['IMAX Laser', 'Dolby Atmos', 'Gold Class'];
const clock = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const date = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short' });
const movieId = slot => id(slot.movieId || slot.movie) || String(slot.movieId || '');
const roomNumber = room => room.roomNumber ?? room.name.match(/\d+/)?.[0] ?? room.name;
const title = slot => slot.movieId?.title || slot.movie?.title || slot.movieTitle || 'Phim';
const physicalRoomId = slot => id(slot?.roomId) || String(slot?.roomId || '');
const soldSeats = (sold, capacity) => (sold ?? '—') + '/' + (capacity ?? '—') + ' ghế đã bán';

function protectionReason(slot) {
  if (slot.sold > 0) return 'Suất đã bán vé.';
  if (slot.payment) return 'Suất có giao dịch thanh toán.';
  if (slot.kind === 'CUSTOMER') return 'Suất có đơn đặt vé.';
  if (slot.status === 'NOW_SHOWING') return 'Suất đang chiếu.';
  if (slot.status === 'CLEANING') return 'Suất đang vệ sinh phòng.';
  if (slot.status === 'COMPLETED') return 'Suất đã hoàn thành.';
  return 'Suất được bảo vệ. Cần kiểm tra tình trạng ghế hoặc thông tin suất chiếu.';
}

const dayKey = value => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date(value));
const future = slot => !slot.cancelledAt && slot.lifecycleStatus !== 'CANCELLED' && +new Date(slot.startTime) > Date.now();
const headers = ['Chọn phòng và suất cần chuyển', 'Chọn phương án xử lý', 'Kiểm tra và xác nhận'];

function TransferCalendar({ month, setMonth, scheduled, eligible, start, end, onDay, pending }) {
  const first = new Date(month + '-01T00:00:00Z');
  const shift = offset => {
    const next = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + offset, 1));
    setMonth(next.toISOString().slice(0, 7));
  };
  const blanks = (first.getUTCDay() + 6) % 7;
  const length = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return <section aria-label="Lịch suất chiếu" className="rounded-xl bg-slate-950/60 p-3">
    <div className="mb-2 flex items-center justify-between">
      <button type="button" className={button} aria-label="Tháng trước" onClick={() => shift(-1)}>‹</button>
      <h4 className="text-sm font-semibold text-cyan-100">Tháng {month.slice(5)}/{month.slice(0, 4)}</h4>
      <button type="button" className={button} aria-label="Tháng sau" onClick={() => shift(1)}>›</button>
    </div>
    <div className="grid grid-cols-7 gap-1 text-center text-xs">
      {['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map(label => <span key={label} className="py-1 text-slate-400">{label}</span>)}
      {Array.from({ length: blanks }, (_, index) => <span key={'blank' + index} />)}
      {Array.from({ length }, (_, index) => {
        const day = month + '-' + String(index + 1).padStart(2, '0');
        const count = scheduled.get(day) || 0;
        const marked = day === start || day === end;
        return <button key={day} type="button" aria-label={day + (count ? ' · ' + count + ' suất · ' + (eligible.get(day) || 0) + ' có thể điều phối' : '')}
          aria-pressed={marked} disabled={pending || day < dayKey(new Date())} onClick={() => onDay(day)}
          className={'min-h-8 rounded disabled:text-slate-600 ' + (marked ? 'bg-cyan-700 text-white' :
            start && end && day > start && day < end ? 'bg-cyan-950 text-cyan-100' :
              count ? 'bg-indigo-900 text-cyan-200 hover:bg-indigo-700' : 'hover:bg-slate-800')}>
          {index + 1}{count > 0 && <span aria-hidden="true" className="ml-0.5 text-cyan-300">•</span>}
        </button>;
      })}
    </div>
  </section>;
}

function TransferShowtimePicker({ slots, rooms, selected, disabled, onSelect }) {
  const [film, setFilm] = useState(() => selected ? movieId(selected) : '');
  const films = new Map(slots.map(slot => [movieId(slot), title(slot)]));
  const physicalRooms = new Map(rooms.map(room => [id(room), room]));
  const rows = new Map();

  for (const slot of slots.filter(slot => movieId(slot) === film).sort((a, b) => +new Date(a.startTime) - +new Date(b.startTime))) {
    const room = physicalRooms.get(physicalRoomId(slot));
    if (!room) continue;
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
                {roomNumber(room)} · {soldSeats(slot.bookedSeats, slot.totalSeats ?? room.totalSeats)} · {slot.lifecycleStatus === 'UPCOMING' ? 'Sắp chiếu' : slot.lifecycleStatus}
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

export default function ShowtimeRoomTransferPanel({ cinemaId, showtimes, rooms, maintenanceRoomId, initialShowtimeId, viewDate, onClose, onScheduleChanged }) {
  const dialog = useRef(null);
  const [form, setForm] = useState(() => maintenanceRoomId ? { ...initial, mode: 'FUTURE', fromRoomId: maintenanceRoomId, maintenanceOnly: true,
    reason: rooms.find(room => id(room) === maintenanceRoomId)?.maintenance?.reason || 'Bảo trì phòng chiếu' } : { ...initial, showtimeId: initialShowtimeId || '' });
  const initialSlot = showtimes.find(slot => id(slot) === initialShowtimeId);
  const enteredWithSource = Boolean(maintenanceRoomId || initialSlot);
  const [step, setStep] = useState(enteredWithSource ? 2 : 1);
  const [calendarDay, setCalendarDay] = useState(() => initialSlot ? dayKey(initialSlot.startTime) : viewDate || dayKey(new Date()));
  const [month, setMonth] = useState(calendarDay.slice(0, 7));
  const [monthSlots, setMonthSlots] = useState([]);
  const [slotLoading, setSlotLoading] = useState(false);
  const [slotError, setSlotError] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const [analysis, setOptions] = useState(null);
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
    catch (err) { setError(err.response?.data?.message || err.message || 'Không thực hiện được điều chuyển.'); }
    finally { setPending(false); }
  };
  const selected = [...showtimes, ...monthSlots].find(slot => id(slot) === form.showtimeId);
  const roomId = form.mode === 'SINGLE'
    ? physicalRoomId(selected) || form.fromRoomId : form.fromRoomId;
  const scopedRooms = rooms.filter(room => !room.cinemaId || String(room.cinemaId._id || room.cinemaId) === String(cinemaId));
  const source = scopedRooms.find(room => id(room) === roomId);
  const { mode, showtimeId, fromRoomId, startDate, endDate, maintenanceOnly } = form;
  const chosen = form.showtimeIds;
  const scope = { mode, showtimeId, fromRoomId, startDate, endDate, maintenanceOnly,
    ...(mode === 'RANGE' && chosen?.length && { showtimeIds: chosen }) };
  const scopeKey = JSON.stringify(scope);
  const options = analysis?.scopeKey === scopeKey ? analysis.data : null;
  useEffect(() => {
    setMonthSlots([]);
    setSlotError('');
    setSlotLoading(false);
    if (!roomId || step !== 1 || mode === 'FUTURE') return;
    const controller = new AbortController();
    const first = new Date(month + '-01T00:00:00Z');
    const from = new Date(+first - 86400000).toISOString().slice(0, 10);
    const to = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
    setSlotLoading(true);
    api.get('/admin/showtimes', { params: { roomId, cinemaId, startDate: from, endDate: to, readOnly: 'true', includeIncidentEligibility: 'true' }, signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setMonthSlots(data.filter(slot => future(slot) && dayKey(slot.startTime).startsWith(month))); })
      .catch(() => { if (!controller.signal.aborted) setSlotError('Không tải được lịch của phòng.'); })
      .finally(() => { if (!controller.signal.aborted) setSlotLoading(false); });
    return () => controller.abort();
  }, [month, roomId, cinemaId, mode, step === 1]);
  useEffect(() => {
    setOptions(null);
    setOptionsError('');
    setChecking(false);
    if (!roomId || (mode === 'SINGLE' && !showtimeId) || (mode === 'RANGE' && (!startDate || !endDate || endDate < startDate || chosen?.length === 0))) return;
    const controller = new AbortController();
    setChecking(true);
    api.post(endpoint + '/incident/analyze', scope, { signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setOptions({ scopeKey, data }); })
      .catch(error => { if (!controller.signal.aborted) setOptionsError(error.response?.data?.message || 'Không kiểm tra được phòng đích.'); })
      .finally(() => { if (!controller.signal.aborted) setChecking(false); });
    return () => controller.abort();
  }, [mode, showtimeId, fromRoomId, startDate, endDate, maintenanceOnly, roomId, chosen, scopeKey]);
  const selectedPlan = options?.plans.find(plan => plan.signature === form.planSignature);
  const sourceSlots = new Map([...showtimes.filter(future), ...monthSlots]
    .filter(slot => physicalRoomId(slot) === roomId).map(slot => [id(slot), slot]));
  const scheduled = new Map();
  const eligible = new Map();
  for (const slot of sourceSlots.values()) {
    const day = dayKey(slot.startTime);
    scheduled.set(day, (scheduled.get(day) || 0) + 1);
    if (slot.incidentEligible) eligible.set(day, (eligible.get(day) || 0) + 1);
  }
  const available = [...sourceSlots.values()].filter(slot => dayKey(slot.startTime) === calendarDay);
  const selectedDay = mode === 'RANGE' ? startDate : calendarDay;
  const roomsForDate = new Map();
  for (const slot of showtimes.filter(slot => future(slot) && dayKey(slot.startTime) === viewDate && slot.incidentEligible)) {
    const room = physicalRoomId(slot);
    roomsForDate.set(room, (roomsForDate.get(room) || 0) + 1);
  }
  const daySlots = [...sourceSlots.values()].filter(slot => selectedDay && dayKey(slot.startTime) === selectedDay);
  const [rangeResult, setRangeResult] = useState(null);
  const rangeKey = JSON.stringify([roomId, startDate, endDate, maintenanceOnly]);
  const rangeData = rangeResult?.key === rangeKey ? rangeResult.data : !chosen ? options : null;
  useEffect(() => {
    if (mode === 'RANGE' && endDate && !chosen && options?.affected) {
      setRangeResult({ key: rangeKey, data: options });
    }
  }, [mode, endDate, chosen, options, rangeKey]);
  const analyzed = new Map(options?.affected.map(slot => [slot.id, slot]));
  const rangeChoices = (rangeData?.affected ?? []).map(slot => analyzed.get(slot.id) ?? slot);
  const protectedSlots = options?.protected || [];
  const protectedById = new Map([...(rangeData?.protected ?? []), ...protectedSlots].map(slot => [slot.id, slot]));
  const eligibleChoices = rangeChoices.filter(slot => slot.changeable);
  const selectedIds = mode === 'RANGE' ? new Set(chosen ?? eligibleChoices.map(slot => slot.id)) : null;
  const selectedCount = mode === 'SINGLE' ? Number(Boolean(showtimeId))
    : mode === 'RANGE' ? selectedIds.size : options?.affected.length ?? 0;
  const analyzedSelection = (options?.affected ?? []).filter(slot => !selectedIds || selectedIds.has(slot.id));
  const eligibleCount = analyzedSelection.filter(slot => slot.changeable).length;
  const ineligibleSelection = analyzedSelection.filter(slot => !slot.changeable);
  const checkedSelection = selectedCount === 0 || Boolean(options);
  const hasPlan = eligibleCount > 0 && Boolean(options?.plans.length);
  const canAdvance = Boolean(source) && !checking && !slotLoading && !slotError && hasPlan;
  const singleSales = analyzed.get(showtimeId)?.sold ?? selected?.bookedSeats;
  const capacityFor = slotId => sourceSlots.get(slotId)?.totalSeats ?? source?.totalSeats;
  const chooseDay = day => {
    if (mode === 'SINGLE') {
      setCalendarDay(day);
      change({ showtimeId: '', fromRoomId: roomId, planSignature: '' });
    } else {
      change(!startDate || endDate || day < startDate
        ? { startDate: day, endDate: '', showtimeIds: undefined, planSignature: '' }
        : { endDate: day, showtimeIds: undefined, planSignature: '' });
    }
  };
  const ready = !pending && !checking && hasPlan && Boolean(selectedPlan);
  const labels = ['Cùng loại · giữ giờ', 'Cùng loại · dời giờ', 'Chuyển phòng khác loại', 'Tái phân bố suất chưa bán',
    'Dời ngày', 'Giảm hoặc hủy suất chưa bán'];
  const protectedCount = protectedSlots.length;
  const hasUnrecordedCase = protectedSlots.some(slot => !slot.incidentCase);
  const groups = [
    ['OPERATIONS', 'Sự cố vận hành'],
    ['CUSTOMER', 'Khách có vé hoặc thanh toán'],
  ];
  const renderTimeline = plan => <ol className="mt-3 space-y-2 text-xs text-slate-300">
    {plan.changes.map(item => <li key={item.id} className="rounded-lg bg-slate-950/65 p-2">
      <p className="font-medium text-white">{item.title}</p>
      <div className="mt-1 grid gap-1 sm:grid-cols-2">
        <p><span className="text-slate-400">Trước · </span>{item.before.room} · {minute(item.before.start)} · Dọn xong {minute(item.before.end)}</p>
        <p className="text-cyan-200">Sau · {item.after
          ? item.after.room + ' · ' + minute(item.after.start) + ' · Dọn xong ' + minute(item.after.end)
          : 'Hủy suất chưa bán'}</p>
      </div>
    </li>)}
  </ol>;
  return <dialog ref={dialog} aria-labelledby="room-transfer-title"
    onCancel={event => { event.preventDefault(); if (!pending) onClose(); }}
    className="fixed inset-0 m-auto w-[min(60rem,calc(100vw-1rem))] max-h-none max-w-none overflow-hidden rounded-2xl p-0 border border-cyan-300/30 bg-slate-950 text-slate-100 shadow-2xl backdrop:bg-slate-950/75">
    <div className="flex max-h-[calc(100dvh-1rem-2px)] flex-col bg-gradient-to-br from-slate-900 via-[#11152d] to-indigo-950">
      <header className="shrink-0 border-b border-white/10 px-4 py-3 sm:px-6">
        <div className="flex items-center justify-between gap-2">
          <h2 id="room-transfer-title" className="flex items-center gap-2 font-semibold text-cyan-50">
            <ArrowRightLeft size={18} className="text-cyan-300" /> Xử lý sự cố & Điều phối lịch chiếu
          </h2>
          <div className="flex items-center gap-2">
            <button type="button" className="rounded px-2 py-1 text-xs text-cyan-200 hover:bg-white/10" aria-pressed={showHistory}
              onClick={() => setShowHistory(!showHistory)}>{showHistory ? 'Về điều chuyển' : 'Lịch sử'}</button>
            <button type="button" className="rounded-lg p-2 hover:bg-white/10" aria-label="Đóng điều chuyển" disabled={pending} onClick={onClose}><X size={18} /></button>
          </div>
        </div>
        {!showHistory && <p className="mt-2 text-sm text-slate-200"><span className="mr-2 font-mono text-cyan-300">{step}/3</span>{headers[step - 1]}</p>}
      </header>
      <div className="min-h-0 space-y-4 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6">
        {error && <p role="alert" className="text-sm text-rose-200">{error}</p>}
        {feedback && <p role="status" className="text-sm text-cyan-200">{feedback}</p>}
        {showHistory ? <section aria-label="Lịch sử điều chuyển" className="space-y-2 text-sm">
          <h3 className="font-semibold text-cyan-100">Lịch sử điều chuyển ({history.length})</h3>
          {!history.length && <p>Chưa có điều chuyển.</p>}
          {history.map(item => <p key={item._id}>{minute(item.createdAt)} · {item.fromRoomId?.name} → {item.toRoomId?.name} · {item.replacements.length} suất · {item.reason}</p>)}
        </section> : <>
          {maintenanceOnly && <p className="text-xs text-amber-200">Chỉ xét suất tương lai trong thời gian bảo trì.</p>}
          {step === 1 && <>
            <div className="grid gap-3 sm:grid-cols-3">
              {roomTypes.map(type => <section key={type} className="space-y-2 rounded-xl bg-slate-950/40 p-3">
                <h3 className="text-xs font-semibold text-cyan-100">{type}</h3>
                {scopedRooms.filter(room => room.roomType === type).map(room => <button key={id(room)} type="button"
                  aria-pressed={roomId === id(room)} onClick={() => change({ fromRoomId: id(room), showtimeId: '', startDate: '', endDate: '', showtimeIds: undefined, planSignature: '' })}
                  className={'block w-full rounded-lg p-2 text-left text-xs ' + (roomId === id(room) ? 'bg-cyan-900 text-cyan-50' : 'bg-indigo-950 hover:bg-indigo-900')}>
                  {room.name} · {roomsForDate.get(id(room)) || 0} có thể điều phối ({viewDate})
                </button>)}
              </section>)}
            </div>
            {source ? <div className="grid items-start gap-4 sm:grid-cols-2">
              <div className="space-y-3">
                <label className="block text-xs">Phạm vi<select aria-label="Phạm vi điều chuyển" className={field} value={mode}
                  onChange={event => change({ mode: event.target.value, fromRoomId: roomId, showtimeIds: undefined, planSignature: '' })}>
                  <option value="SINGLE">Một suất</option><option value="RANGE">Theo khoảng ngày</option><option value="FUTURE">Toàn bộ suất tương lai</option>
                </select></label>
                {mode === 'SINGLE' && <TransferShowtimePicker key={roomId + calendarDay} slots={available} rooms={scopedRooms}
                  selected={available.find(slot => id(slot) === showtimeId)} disabled={slotLoading}
                  onSelect={nextId => change({ showtimeId: nextId, fromRoomId: roomId, planSignature: '', allowDifferentType: false })} />}
                {mode === 'RANGE' && <>
                  <p className="text-sm">{startDate || 'Chọn ngày bắt đầu'} → {endDate || 'Chọn ngày kết thúc'}</p>
                  {startDate && !endDate && daySlots.length > 0 && <button type="button" className={button}
                    onClick={() => change({ endDate: startDate, showtimeIds: undefined, planSignature: '' })}>Chọn trong ngày này</button>}
                  {!!rangeChoices.length && endDate && <fieldset className="space-y-2">
                    <legend className="text-xs">Danh sách suất trong khoảng ngày · {rangeChoices.length - eligibleChoices.length} suất không đủ điều kiện</legend>
                    <div className="flex gap-2">
                      <button type="button" className={button} onClick={() => change({
                        showtimeIds: eligibleChoices.map(slot => slot.id), planSignature: '',
                      })}>Chọn tất cả đủ điều kiện</button>
                      <button type="button" className={button} onClick={() => change({ showtimeIds: [], planSignature: '' })}>Bỏ chọn tất cả</button>
                    </div>
                    <div className="max-h-44 overflow-y-auto">
                      {rangeChoices.map(slot => <label key={slot.id} className="flex items-center gap-2 py-1 text-xs">
                        <input type="checkbox" disabled={!slot.changeable && !selectedIds.has(slot.id)} checked={selectedIds.has(slot.id)} onChange={event => {
                          const ids = new Set(selectedIds);
                          if (event.target.checked) ids.add(slot.id); else ids.delete(slot.id);
                          change({ showtimeIds: [...ids], planSignature: '' });
                        }} />
                        {minute(slot.start)} · {slot.title} · Phòng {roomNumber(source)} · {soldSeats(slot.sold, capacityFor(slot.id))}
                        {' · '}{slot.changeable ? 'Có thể điều phối' : protectionReason(protectedById.get(slot.id) ?? slot)}
                      </label>)}
                    </div>
                  </fieldset>}
                </>}
              </div>
              {mode !== 'FUTURE' && <TransferCalendar month={month} setMonth={setMonth} scheduled={scheduled} eligible={eligible} pending={slotLoading}
                start={mode === 'SINGLE' ? calendarDay : startDate} end={endDate} onDay={chooseDay} />}
            </div> : <p className="text-sm text-slate-300">Chọn phòng nguồn để xem lịch.</p>}
            {slotLoading && <p role="status" className="text-xs">Đang tải lịch phòng…</p>}
            {slotError && <p role="alert" className="text-sm text-amber-200">{slotError}</p>}
            {daySlots.length > 0 && <p className="text-xs text-slate-300">Phòng nguồn ngày {selectedDay}: {eligible.get(selectedDay) || 0}/{daySlots.length} suất tương lai đủ điều kiện điều phối.
              {!(eligible.get(selectedDay) > 0) && ' Suất được bảo vệ cần kiểm tra hoặc chuyển xử lý riêng.'}</p>}
            {source && mode !== 'FUTURE' && !slotLoading && !slotError && (scheduled.size
              ? <p className="text-xs text-slate-300">Ngày có suất được đánh dấu trên lịch.</p>
              : <p className="text-sm text-slate-300">Tháng này chưa có suất tương lai tại phòng nguồn. Đổi tháng hoặc chọn phòng khác.</p>)}
          </>}
          {step === 1 && optionsError && <p role="alert" className="text-sm text-amber-200">{optionsError} Chọn ngày được đánh dấu hoặc đổi phạm vi.</p>}
          {step < 3 && <div role="status" className="space-y-1 text-sm text-slate-300">
            <p className="text-cyan-200">{selectedCount} suất đã chọn</p>
            {mode === 'SINGLE' && showtimeId && <p>{soldSeats(singleSales, capacityFor(showtimeId))}</p>}
            {checkedSelection ? <>
              <p>{eligibleCount} suất đủ điều kiện điều phối trong danh sách đã chọn</p>
              <p>{ineligibleSelection.length} suất không đủ điều kiện trong danh sách đã chọn</p>
              {ineligibleSelection.map(slot => <p key={slot.id} className="text-xs text-amber-200">
                {slot.title} · {minute(slot.start)} · {protectionReason(protectedById.get(slot.id) ?? slot)}
              </p>)}
            </> : <p className="text-xs">{optionsError ? 'Chưa xác minh được điều kiện của danh sách đã chọn.' : 'Đang kiểm tra điều kiện của danh sách đã chọn…'}</p>}
          </div>}
          {step === 2 && <>
            <p className="text-sm text-slate-300">{source?.name}</p>
            {checking && <p role="status">Đang kiểm tra phòng…</p>}
            {optionsError && <p role="alert" className="text-sm text-amber-200">{optionsError} Quay lại để chọn ngày có lịch hoặc phạm vi khác.</p>}
            {options && <p className="text-xs text-slate-300">Đã đối chiếu lịch {options.rooms} phòng.</p>}
            {options && !options.plans.length && <p role="status" className="rounded bg-amber-950/60 p-3 text-sm text-amber-200">
              Không có phương án tự điều phối khả thi cho phạm vi đã chọn.
            </p>}
            {options?.plans.map(plan => {
              const selected = selectedPlan?.signature === plan.signature;
              const heading = labels[plan.strategy - 1];
              return <article key={plan.signature} className={'rounded-xl border p-3 ' +
                (selected ? 'border-cyan-300 bg-cyan-950/70' : 'border-indigo-400/25 bg-indigo-950/60')}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h4 className="font-semibold">{heading}</h4>
                    <p className="mt-1 text-xs text-slate-300">{plan.changes.length} suất thay đổi · Giảm {plan.capacityLost} chỗ</p>
                  </div>
                  <button type="button" aria-pressed={selected} aria-label={(selected ? 'Đã chọn: ' : 'Chọn phương án: ') + heading}
                    disabled={pending || checking} className={button + ' inline-flex items-center gap-1.5'}
                    onClick={() => change({ planSignature: plan.signature })}>
                    {selected && <Check size={16} aria-hidden="true" />}
                    {selected ? 'Đã chọn' : 'Chọn phương án'}
                  </button>
                </div>
                <p className="mt-2 text-xs text-slate-300">{plan.sold} vé đã bán trong phương án · {plan.conflicts} xung đột còn lại</p>
                <details className="mt-2"><summary className="cursor-pointer text-xs text-cyan-200">Timeline trước / sau</summary>{renderTimeline(plan)}</details>
              </article>;
            })}
            {!!options?.conflicts.length && <details className="rounded bg-slate-950/60 p-3 text-xs text-slate-300">
              <summary className="cursor-pointer font-medium">Xung đột ở giờ gốc ({options.conflicts.length})</summary>
              <ul className="mt-2 space-y-1">{options.conflicts.map(item => <li key={item.id}>
                {item.room} · {item.title} · {minute(item.start)}–{clock.format(new Date(item.end))}
              </li>)}</ul>
            </details>}
            {protectedCount > 0 && <details className="rounded bg-amber-950/50 p-3 text-sm text-amber-100">
              <summary className="cursor-pointer">Hồ sơ sự cố · {protectedCount} suất</summary>
              {groups.map(([kind, label]) => {
                const slots = protectedSlots.filter(slot => slot.kind === kind);
                return slots.length > 0 && <section key={kind} className="my-3 space-y-2 text-xs">
                  <h4 className="font-semibold">{label}</h4>
                  {kind === 'CUSTOMER' && <p>Xử lý vé và thanh toán qua hỗ trợ sự cố, ngoài luồng tự phục vụ 24 giờ.</p>}
                  <ul className="space-y-2">{slots.map(item => <li key={item.id} className="rounded bg-slate-950/40 p-2">
                    <p>{item.title} · {minute(item.start)} · {item.status === 'NOW_SHOWING' ? 'Đang chiếu' : item.status}
                      {kind === 'CUSTOMER' && (' · ' + soldSeats(item.sold, capacityFor(item.id)))}
                      {item.payment && ' · Có giao dịch thanh toán'}</p>
                    {item.incidentCase && <div className="mt-1 space-y-1 text-emerald-200">
                      <p>{item.incidentCase.code} · {item.incidentCase.status === 'NEEDS_REVIEW' ? 'Chờ xử lý' : item.incidentCase.status}</p>
                      <p>Lý do · {item.incidentCase.reason}</p>
                    </div>}
                  </li>)}</ul>
                </section>;
              })}
              {hasUnrecordedCase && <>
                <label className="mt-3 block text-xs">Lý do ghi nhận<textarea className={field} rows={2} maxLength={300}
                  value={form.reason} disabled={pending} onChange={event => change({ reason: event.target.value })} /></label>
                <button type="button" className={button + ' mt-2'} disabled={pending || !form.reason.trim()}
                  onClick={() => execute(async () => {
                    let data;
                    try {
                      ({ data } = await api.post(endpoint + '/incident/handoff', { scope, reason: form.reason }));
                    } catch (error) {
                      throw new Error(error.response?.data?.message || 'Không ghi được hồ sơ. Vui lòng thử lại.');
                    }
                    const byShowtime = new Map(data.cases.map(record => [record.showtimeId, record]));
                    setOptions(previous => previous?.scopeKey === scopeKey ? { ...previous, data: {
                      ...previous.data, protected: previous.data.protected.map(item => ({
                        ...item, incidentCase: byShowtime.get(item.id) || item.incidentCase,
                      })),
                    } } : previous);
                    setFeedback('Đã ghi nhận hồ sơ cho ' + data.count + ' suất.');
                  })}>Ghi nhận hồ sơ sự cố</button>
              </>}
            </details>}
          </>}
          {step === 3 && <>
            <section className="space-y-3 rounded-xl bg-slate-950/55 p-4 text-sm">
              <h3 className="font-semibold text-cyan-100">{labels[(selectedPlan?.strategy || 1) - 1]}</h3>
              <p>{selectedPlan?.changes.length || 0} suất thay đổi · {protectedCount} suất cần xử lý riêng</p>
              {selectedPlan && renderTimeline(selectedPlan)}
              <label className="block text-xs">Lý do<textarea rows={2} maxLength={300} className={field} disabled={pending}
                value={form.reason} onChange={event => change({ reason: event.target.value })} /></label>
            </section>
            {impact && <p role="status" className="text-sm text-cyan-200">
              {impact.move.length} suất có thể thay thế · {impact.conflicts} xung đột còn lại · {impact.blockers.length} suất cần xử lý riêng
            </p>}
            {impact?.blockers.map(slot => <p key={slot.id} className="text-sm text-amber-200">{minute(slot.startTime)} · {slot.reason}</p>)}
          </>}
        </>}
      </div>
      {!showHistory && <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-white/10 bg-slate-900/90 px-4 py-3 sm:px-6">
        {step > 1 ? <button type="button" className={button} disabled={pending} onClick={() => setStep(step - 1)}>Quay lại</button> : <span />}
        {step === 1 && <>
          {!canAdvance && <p className="text-xs text-slate-300">{!source ? 'Chọn phòng nguồn.' : slotError || optionsError
            || (checking || slotLoading ? 'Đang kiểm tra lịch và ghế.' : options ? 'Không có phương án tự điều phối khả thi.'
              : 'Chọn suất hoặc đủ phạm vi ngày để tiếp tục.')}</p>}
          {protectedCount > 0 && !canAdvance && <button type="button" className={button} onClick={() => setStep(2)}>Xem hồ sơ sự cố</button>}
          <button type="button" className={button} disabled={!canAdvance}
            onClick={() => setStep(2)}>Tiếp tục</button>
        </>}
        {step === 2 && <>
          {!!options?.plans.length && !selectedPlan && <p className="text-xs text-slate-300">Chọn phương án điều phối để tiếp tục.</p>}
          <button type="button" className={button} disabled={!ready} onClick={() => setStep(3)}>Tiếp tục</button>
        </>}
        {step === 3 && <div className="flex flex-wrap gap-2">
          <button type="button" className={button} disabled={!ready || !form.reason.trim()} onClick={() => execute(async () => {
            setImpact(null);
            const { data } = await api.post(endpoint + '/incident/analyze', scope);
            const fresh = data.plans.find(plan => plan.signature === selectedPlan.signature);
            if (!fresh) { setOptions({ scopeKey, data }); setStep(2); setError('Lịch hoặc thanh toán đã đổi. Hãy chọn lại phương án.'); return; }
            setImpact({ move: fresh.changes, blockers: [], conflicts: fresh.conflicts, signature: fresh.signature });
          })}>Kiểm tra tác động</button>
          <button type="button" className={button} disabled={!ready || !impact?.move.length || Boolean(impact?.blockers.length)}
            onClick={() => execute(async () => {
            const { data } = await api.post(endpoint + '/incident/confirm', { scope,
                reason: form.reason, signature: impact.signature });
              setImpact(null); setForm(initial); setStep(1);
              setFeedback('Đã điều chuyển ' + data.replacements.length + ' suất.');
              await load(); onScheduleChanged();
            })}>Xác nhận điều chuyển</button>
        </div>}
      </footer>}
    </div>
  </dialog>;
}
