import React, { useEffect, useRef, useState } from 'react';
import { CalendarRange, X } from 'lucide-react';
import api from '../../services/api';
import { cinemaDate } from '../../utils/cinemaCalendar';

const types = ['IMAX Laser', 'Dolby Atmos', 'Gold Class'];
const field = 'w-full min-w-0 rounded-lg border border-indigo-400/30 bg-slate-950 px-3 py-2 text-sm text-slate-100';
const action = 'rounded-lg border border-cyan-300/50 bg-cyan-950 px-3 py-2 text-sm font-semibold text-cyan-100 disabled:opacity-40';
const emptyTransfer = { fromRoomId: '', toRoomId: '', from: '', until: '', untilMonthEnd: true, reason: '', allowDifferentType: false, restoreId: '' };
const fmt = value => new Date(value).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });

function nextMonth() {
  const [year, month] = cinemaDate().split('-').map(Number);
  return String(year + (month === 12 ? 1 : 0)) + '-' + String(month % 12 + 1).padStart(2, '0');
}

export default function MonthlyRoomAllocationPanel({ cinemaId, onClose, onScheduleChanged }) {
  const dialog = useRef(null);
  const [month, setMonth] = useState(nextMonth);
  const [data, setData] = useState(null);
  const [assignments, setAssignments] = useState({});
  const [transfer, setTransfer] = useState(emptyTransfer);
  const [impact, setImpact] = useState(null);
  const [message, setMessage] = useState('');
  const [failure, setFailure] = useState('');
  const [pending, setPending] = useState(false);
  const base = '/admin/monthly-room-allocations/' + cinemaId + '/' + month;
  const plan = data?.plan;
  const roomName = id => data?.rooms.find(room => room._id === id)?.name || 'Phòng không còn trong danh mục';
  const movieName = id => data?.movies.find(movie => movie._id === id)?.title || 'Phim không còn trong kỳ';
  const usePlan = result => {
    setAssignments(Object.fromEntries((result?.draft || result?.assignments || [])
      .map(item => [item.roomId, item.movieId])));
  };
  const load = async signal => {
    const response = await api.get(base, { signal });
    if (signal?.aborted) return;
    setData(response.data);
    usePlan(response.data.plan);
  };

  useEffect(() => { dialog.current.showModal(); }, []);
  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setImpact(null);
    setTransfer(emptyTransfer);
    setFailure('');
    setMessage('');
    if (cinemaId && month) load(controller.signal).catch(error => {
      if (!controller.signal.aborted) setFailure(error.response?.data?.message || 'Không tải được phân bổ phòng.');
    });
    return () => controller.abort();
  }, [base, cinemaId, month]);

  const execute = async fn => {
    setPending(true);
    setFailure('');
    setMessage('');
    try { await fn(); }
    catch (error) { setFailure(error.response?.data?.message || 'Không thể hoàn thành thao tác.'); }
    finally { setPending(false); }
  };
  const save = () => execute(async () => {
    const response = await api.put(base, { expectedRevision: plan?.revision || 0,
      assignments: Object.entries(assignments).filter(([, movie]) => movie).map(([roomId, movieId]) => ({ roomId, movieId })) });
    setData(current => ({ ...current, plan: response.data }));
    usePlan(response.data);
    setImpact(null);
    setMessage('Đã lưu nháp phân bổ.');
  });
  const publish = () => execute(async () => {
    await api.post(base + '/publish', { expectedRevision: plan.revision });
    setImpact(null);
    await load();
    setMessage('Đã công bố phân bổ tháng.');
    onScheduleChanged();
  });
  const change = patch => { setTransfer(value => ({ ...value, ...patch })); setImpact(null); };
  const preview = event => {
    event.preventDefault();
    execute(async () => {
      setImpact(null);
      const response = await api.post(base + '/transfers/preview', { ...transfer, expectedRevision: plan.revision });
      setImpact(response.data);
    });
  };
  const confirm = () => execute(async () => {
    const response = await api.post(base + '/transfers/confirm', { ...transfer, expectedRevision: impact.revision, signature: impact.signature });
    setTransfer(emptyTransfer);
    setImpact(null);
    await load();
    setMessage('Đã xác nhận. Số suất chưa bán được thay thế: ' + response.data.replacements.length + '.');
    onScheduleChanged();
  });
  const saved = plan?.draft || [];
  const dirty = saved.length !== Object.values(assignments).filter(Boolean).length
    || saved.some(item => assignments[item.roomId] !== item.movieId);
  const source = data?.rooms.find(room => room._id === transfer.fromRoomId);
  const destinations = (data?.rooms || []).filter(room => room._id !== transfer.fromRoomId && room.status === 'ACTIVE')
    .sort((a, b) => Number(b.roomType === source?.roomType) - Number(a.roomType === source?.roomType));

  return (
    <dialog ref={dialog} aria-labelledby="monthly-room-title" onCancel={event => { event.preventDefault(); if (!pending) onClose(); }}
      className="fixed inset-0 m-auto max-h-[calc(100dvh-1rem)] w-[min(72rem,calc(100vw-1rem))] max-w-none overflow-auto rounded-2xl border border-cyan-300/60 bg-gradient-to-br from-slate-900 via-[#151530] to-indigo-950 p-0 text-slate-100 shadow-[0_0_45px_#67e8f933] backdrop:bg-slate-950/80">
      <header className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 border-b border-indigo-300/25 bg-slate-950 p-4">
        <h2 id="monthly-room-title" className="flex items-center gap-2 text-base font-bold text-cyan-100">
          <CalendarRange size={20} aria-hidden="true" /> Phân bổ phòng theo tháng
        </h2>
        <div className="flex items-center gap-2">
          <input className={field} type="month" aria-label="Tháng phân bổ" disabled={pending}
            value={month} onChange={event => setMonth(event.target.value)} />
          <button type="button" className={action} aria-label="Đóng phân bổ" disabled={pending} onClick={onClose}><X size={18} /></button>
        </div>
      </header>
      <div className="space-y-4 p-4">
        {failure && <p role="alert" className="rounded-lg border border-rose-400/50 p-2 text-sm text-rose-200">{failure}</p>}
        {message && <p role="status" className="text-sm text-cyan-200">{message}</p>}
        {!data && !failure && <p role="status" className="text-sm">Đang đọc phân bổ…</p>}
        {data && <>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <strong className="text-cyan-200">{plan?.publishedAt ? 'Đã công bố' : plan ? 'Nháp' : 'Chưa có phân bổ'}</strong>
            <span>Revision {plan?.revision || 0} · {data.showtimes} suất hiện hữu</span>
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            {types.map(type => <section key={type} className="space-y-2 rounded-xl border border-cyan-300/25 bg-slate-900/70 p-3" aria-label={type}>
              <h3 className="text-sm font-bold text-cyan-200">{type}</h3>
              {data.rooms.filter(room => room.roomType === type).map(room => {
                const current = plan?.assignments?.find(item => item.roomId === room._id);
                return <label key={room._id} className="block min-w-0 space-y-1 rounded-lg border border-indigo-400/30 bg-indigo-950/50 p-2">
                  <span className="block text-sm font-semibold">{room.name}</span>
                  <span className={room.status === 'ACTIVE' ? 'block text-xs text-emerald-200' : 'block text-xs text-amber-200'}>
                    {room.status === 'ACTIVE' ? 'Hoạt động' : 'Bảo trì'}
                    {current && ' · Đã gán: ' + movieName(current.movieId)}
                  </span>
                  <select aria-label={'Gán phim cho ' + room.name} className={field} disabled={pending}
                    value={assignments[room._id] || ''} onChange={event => {
                      const next = event.target.value;
                      setAssignments(value => ({ ...value, [room._id]: next }));
                    }}>
                    <option value="">Chưa gán phim</option>
                    {data.movies.map(movie => <option key={movie._id} value={movie._id}>{movie.title}</option>)}
                  </select>
                </label>;
              })}
            </section>)}
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={action} disabled={pending} onClick={save}>Lưu nháp</button>
            <button type="button" className={action} disabled={pending || dirty || !saved.length || Boolean(plan?.transfers?.length)} onClick={publish}>Công bố</button>
          </div>
          {plan?.publishedAt && <section className="space-y-3 rounded-xl border border-indigo-300/30 bg-slate-950/60 p-3">
            <h3 className="font-bold text-cyan-100">Điều chuyển do bảo trì hoặc sự cố</h3>
            {plan.transfers.map(item => {
              const ended = (item.restoredFrom ? +new Date(item.restoredFrom) : +new Date(item.until)) <= Date.now();
              return <div key={item._id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-indigo-400/30 p-2 text-xs">
                <span>{roomName(item.fromRoomId)} → {roomName(item.toRoomId)} · {movieName(item.movieId)}
                  {' · '}{fmt(item.from)} – {fmt(item.restoredFrom || item.until)} · {item.restoredAt ? 'Đã xác nhận khôi phục' : ended ? 'Hết hiệu lực' : 'Đã xác nhận'} · {item.reason}</span>
                {!ended && !item.restoredAt && <button type="button" className={action} disabled={pending}
                  onClick={() => { setTransfer({ ...emptyTransfer, restoreId: item._id }); setImpact(null); }}>Khôi phục phân bổ gốc</button>}
              </div>;
            })}
            <form onSubmit={preview} className="grid gap-2 sm:grid-cols-2">
              {transfer.restoreId ? <p className="text-sm text-cyan-200 sm:col-span-2">Xem trước việc khôi phục phân bổ gốc.</p> : <>
                <label className="text-xs">Phòng nguồn<select aria-label="Phòng nguồn" required className={field} value={transfer.fromRoomId}
                  onChange={event => change({ fromRoomId: event.target.value, toRoomId: '' })}>
                  <option value="">Chọn phòng</option>
                  {plan.assignments.map(item => <option key={item.roomId} value={item.roomId}>{roomName(item.roomId)} · {movieName(item.movieId)}</option>)}
                </select></label>
                <label className="text-xs">Phòng đích<select aria-label="Phòng đích" required className={field} value={transfer.toRoomId}
                  onChange={event => change({ toRoomId: event.target.value, allowDifferentType: false })}>
                  <option value="">Chọn phòng (ưu tiên cùng loại)</option>
                  {destinations.map(room => <option key={room._id} value={room._id}>{room.name} · {room.roomType}</option>)}
                </select></label>
              </>}
              <label className="text-xs">{transfer.restoreId ? 'Khôi phục từ (giờ VN)' : 'Bắt đầu (giờ VN)'}
                <input type="datetime-local" required className={field} value={transfer.from} onChange={event => change({ from: event.target.value })} />
              </label>
              {!transfer.restoreId && <>
                <div className="space-y-1">
                  <label className="flex items-center gap-2 text-xs">
                    <input type="checkbox" checked={transfer.untilMonthEnd} onChange={event => change({ untilMonthEnd: event.target.checked })} /> Đến hết tháng
                  </label>
                  {!transfer.untilMonthEnd && <label className="text-xs">Kết thúc (giờ VN)
                    <input type="datetime-local" required className={field} value={transfer.until} onChange={event => change({ until: event.target.value })} />
                  </label>}
                </div>
                <label className="text-xs sm:col-span-2">Lý do<input required maxLength={300} className={field} value={transfer.reason} onChange={event => change({ reason: event.target.value })} /></label>
                {source && destinations.some(room => room._id === transfer.toRoomId && room.roomType !== source.roomType) && (
                  <label className="flex items-center gap-2 text-xs sm:col-span-2">
                    <input type="checkbox" checked={transfer.allowDifferentType} onChange={event => change({ allowDifferentType: event.target.checked })} /> Xác nhận dùng phòng khác loại
                  </label>
                )}
              </>}
              <div className="flex flex-wrap gap-2 sm:col-span-2">
                <button type="submit" className={action} disabled={pending}>Xem trước tác động</button>
                {transfer.restoreId && <button type="button" className={action} onClick={() => { setTransfer(emptyTransfer); setImpact(null); }}>Quay lại</button>}
              </div>
            </form>
            {impact && <div className="space-y-2 rounded-lg border border-violet-400/40 p-3 text-sm">
              <p>{impact.move.length} suất chưa bán có thể thay thế · {impact.blockers.length} suất cần xử lý riêng</p>
              {impact.differentType && <p className="text-amber-200">Phòng đích khác loại; suất mới tính giá theo cấu hình phòng đích.</p>}
              {Boolean(impact.blockers.length || impact.move.length) && (
                <ul className="max-h-32 space-y-1 overflow-auto text-xs">
                  {impact.blockers.map((item, i) => <li key={i} className="text-amber-200">{fmt(item.startTime)} · {item.reason}</li>)}
                  {impact.move.map(item => <li key={item.id}>{fmt(item.startTime)} · {Number(item.price).toLocaleString('vi-VN')} đ</li>)}
                </ul>
              )}
              <button type="button" className={action} disabled={pending || Boolean(impact.blockers.length)} onClick={confirm}>Xác nhận {transfer.restoreId ? 'khôi phục' : 'điều chuyển'}</button>
            </div>}
          </section>}
        </>}
      </div>
    </dialog>
  );
}
