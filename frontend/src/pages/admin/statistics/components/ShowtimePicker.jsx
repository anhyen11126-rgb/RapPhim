import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, Clock3, Film, Search, X } from 'lucide-react';
import statisticsApi from '../services/statisticsApi';
import './ShowtimePicker.css';

const vietnamDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });
const vietnamTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const monthLabel = new Intl.DateTimeFormat('vi-VN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const roomTypeOrder = ['IMAX Laser', 'Dolby Atmos', 'Gold Class'];
const weekdayLabels = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

const shortDay = (day) => day.slice(8, 10) + '/' + day.slice(5, 7);
const searchKey = (text) => text.toLocaleLowerCase('vi').normalize('NFD').replace(/\p{Diacritic}/gu, '').replaceAll('đ', 'd');

function buildOptions(showtimes, movies, rooms) {
  const movieNames = new Map(movies.map(movie => [movie.id, movie.title]));
  const roomDetails = new Map(rooms.map(room => [room.id, room]));
  return showtimes.map(slot => {
    const start = new Date(slot.startTime);
    const room = roomDetails.get(slot.roomId);
    const movie = movieNames.get(slot.movieId) || 'Chưa có tên phim';
    const roomName = room?.name || 'Chưa có tên phòng';
    const roomType = room?.roomType || 'Chưa phân loại phòng';
    const day = vietnamDay.format(start);
    const time = vietnamTime.format(start);
    return {
      id: slot.id, movieId: slot.movieId, day, time, hour: time.slice(0, 2), movie, roomName, roomType,
      roomNumber: room?.roomNumber || 0,
      roomLabel: room?.roomNumber ? 'Phòng ' + String(room.roomNumber).padStart(2, '0') : roomName,
      keywords: searchKey([movie, roomName, roomType, time, shortDay(day)].join(' ')),
    };
  }).sort((a, b) => a.day.localeCompare(b.day) || a.time.localeCompare(b.time) || a.roomNumber - b.roomNumber || a.id.localeCompare(b.id));
}

function Calendar({ month, days, selectedDay, onSelect, onPrevious, onNext }) {
  if (!month) return <p className="showtime-picker-empty">Kỳ này chưa có suất chiếu.</p>;
  const [year, monthNumber] = month.split('-').map(Number);
  const first = new Date(Date.UTC(year, monthNumber - 1, 1));
  const offset = (first.getUTCDay() + 6) % 7;
  const length = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();

  return (
    <>
      <div className="showtime-picker-calendar-nav">
        <button type="button" aria-label="Tháng trước có suất chiếu" disabled={!onPrevious} onClick={onPrevious}>
          <ChevronLeft size={17} aria-hidden="true" />
        </button>
        <span aria-live="polite">{monthLabel.format(first)}</span>
        <button type="button" aria-label="Tháng sau có suất chiếu" disabled={!onNext} onClick={onNext}>
          <ChevronRight size={17} aria-hidden="true" />
        </button>
      </div>
      <div className="showtime-picker-calendar">
        {weekdayLabels.map(label => <span key={label}>{label}</span>)}
        {Array.from({ length: offset }, (_, index) => <span key={'offset-' + index} />)}
        {Array.from({ length }, (_, index) => {
          const day = month + '-' + String(index + 1).padStart(2, '0');
          return (
            <button key={day} type="button" aria-label={'Ngày ' + shortDay(day) + '/' + year}
              aria-pressed={selectedDay === day} data-has-showtimes={days.has(day)} onClick={() => onSelect(day)}>
              {index + 1}
            </button>
          );
        })}
      </div>
    </>
  );
}


function ShowtimeMatrix({ movie, rows, draftId, onSelect }) {
  const extraSlots = rows.flatMap(row => [...row.rooms]
    .filter(([type]) => !roomTypeOrder.includes(type)).flatMap(([, slots]) => slots));
  const roomButton = slot => (
    <button key={slot.id} type="button" className="showtime-picker-room"
      aria-label={slot.roomName + ' · ' + slot.time + ' · ' + shortDay(slot.day)}
      aria-pressed={draftId === slot.id} title={slot.roomName} onClick={() => onSelect(slot.id)}>
      {slot.roomLabel}
    </button>
  );
  return (
    <table className="showtime-picker-matrix">
      <caption>{movie}</caption>
      <colgroup><col className="showtime-picker-time-column" />{roomTypeOrder.map(type => <col key={type} />)}</colgroup>
      <thead>
        <tr><th scope="col">Giờ</th>{roomTypeOrder.map(type => <th key={type} scope="col">{type}</th>)}</tr>
      </thead>
      <tbody>
        {rows.map(row => (
          <tr key={row.day + row.time}>
            <th scope="row">{row.time}{row.showDate && <small>{shortDay(row.day)}</small>}</th>
            {roomTypeOrder.map(type => (
              <td key={type}>
                {row.rooms.get(type)?.map(roomButton) || <span className="showtime-picker-dash" aria-label="Không có suất">—</span>}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
      {extraSlots.length > 0 && (
        <tfoot>
          <tr><td colSpan={roomTypeOrder.length + 1}>
            {extraSlots.map(slot => (
              <div className="showtime-picker-other-room" key={slot.id}>
                <span>{shortDay(slot.day)} · {slot.time} · {slot.roomType}</span>{roomButton(slot)}
              </div>
            ))}
          </td></tr>
        </tfoot>
      )}
    </table>
  );
}

function groupByMovie(slots, showDate) {
  const movies = new Map();
  for (const slot of slots) {
    if (!movies.has(slot.movieId)) movies.set(slot.movieId, { id: slot.movieId, title: slot.movie, rows: new Map() });
    const rows = movies.get(slot.movieId).rows;
    const key = slot.day + slot.time;
    if (!rows.has(key)) rows.set(key, { day: slot.day, time: slot.time, showDate, rooms: new Map() });
    const rooms = rows.get(key).rooms;
    if (!rooms.has(slot.roomType)) rooms.set(slot.roomType, []);
    rooms.get(slot.roomType).push(slot);
  }
  return [...movies.values()].sort((a, b) => a.title.localeCompare(b.title, 'vi'));
}

const matchesRoom = (room, roomId, roomType) =>
  room && (!roomId || roomId === 'ALL' || room.id === roomId)
  && (!roomType || roomType === 'ALL' || room.roomType === roomType);

function startingDay(options) {
  const today = vietnamDay.format(new Date());
  return options.find(slot => slot.day >= today)?.day || options.at(-1)?.day || '';
}

export default function ShowtimePicker({ filters, onChange, onOpen, showtimes, movies, rooms }) {
  const id = useId();
  const dialog = useRef(null);
  const trigger = useRef(null);
  const { timeRange, month: reportMonth, quarter, year, customStart, customEnd, cinemaId, roomId, roomType } = filters;
  const appliedOptions = useMemo(() => buildOptions(showtimes, movies, rooms), [showtimes, movies, rooms]);
  const current = appliedOptions.find(slot => slot.id === filters.showtimeId);
  const [catalog, setCatalog] = useState(null);
  const [catalogError, setCatalogError] = useState(false);
  const [draftMovie, setDraftMovie] = useState('ALL');
  const [draftId, setDraftId] = useState('ALL');
  const [day, setDay] = useState('');
  const [month, setMonth] = useState('');
  const [hour, setHour] = useState('');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);

  const options = useMemo(() => {
    if (!catalog) return [];
    const scopedRooms = catalog.rooms.filter(room => matchesRoom(room, roomId, roomType));
    const roomIds = new Set(scopedRooms.map(room => room.id));
    return buildOptions(catalog.showtimes.filter(slot => roomIds.has(slot.roomId)), catalog.movies, scopedRooms);
  }, [catalog, roomId, roomType]);
  const moviesInScope = new Set(options.map(slot => slot.movieId));
  const movieOptions = catalog?.movies.filter(movie => moviesInScope.has(movie.id) || movie.id === draftMovie) || [];
  const draft = options.find(slot => slot.id === draftId);
  const movieSlots = draftMovie === 'ALL' ? options : options.filter(slot => slot.movieId === draftMovie);
  const days = new Set(movieSlots.map(slot => slot.day));
  const months = [...new Set(options.map(slot => slot.day.slice(0, 7)))];
  const reportMonthKey = timeRange === 'custom' ? customStart.slice(0, 7)
    : year && reportMonth ? year + '-' + String(reportMonth).padStart(2, '0') : '';
  const displayedMonth = month || months[0] || reportMonthKey;
  const monthIndex = months.indexOf(displayedMonth);
  const dayOptions = day ? movieSlots.filter(slot => slot.day === day) : movieSlots;
  const hours = [...new Set(dayOptions.map(slot => slot.hour))].sort();
  const terms = searchKey(query).trim().split(/\s+/).filter(Boolean);
  const visibleSlots = dayOptions.filter(slot => (!hour || slot.hour === hour) && terms.every(term => slot.keywords.includes(term)));
  const groups = groupByMovie(visibleSlots, !day);

  useEffect(() => {
    if (open) dialog.current.showModal();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const period = { timeRange, month: reportMonth, quarter, year, customStart, customEnd, cinemaId };
    statisticsApi.getFilterMovies(period, controller.signal).then(({ data }) => {
      if (controller.signal.aborted) return;
      const next = data.data;
      if (![next?.movies, next?.rooms, next?.showtimes].every(Array.isArray)) throw new Error('Invalid showtime catalog');
      setCatalog(next);
    }).catch(() => {
      if (!controller.signal.aborted) setCatalogError(true);
    });
    return () => controller.abort();
  }, [open, timeRange, reportMonth, quarter, year, customStart, customEnd, cinemaId]);

  const selectDay = nextDay => {
    setDay(nextDay);
    setHour('');
  };
  const openPicker = () => {
    onOpen();
    const initialDay = current?.day || startingDay(appliedOptions);
    setDraftMovie(filters.movieId || 'ALL');
    setDraftId(current?.id || 'ALL');
    selectDay(initialDay);
    setMonth(initialDay.slice(0, 7));
    setQuery('');
    setCatalog(null);
    setCatalogError(false);
    setOpen(true);
  };
  const closePicker = () => {
    dialog.current.close();
    setOpen(false);
    trigger.current?.focus();
  };
  const reset = () => {
    setDraftMovie('ALL');
    setDraftId('ALL');
    const initialDay = startingDay(options);
    selectDay(initialDay);
    setMonth(initialDay.slice(0, 7));
    setQuery('');
  };
  const moveMonth = next => {
    setMonth(next);
    selectDay(movieSlots.find(slot => slot.day.startsWith(next))?.day || next + '-01');
  };
  const changeMovie = movieId => {
    setDraftMovie(movieId);
    if (movieId !== 'ALL' && draft?.movieId !== movieId) setDraftId('ALL');
    setHour('');
  };

  return (
    <>
      <button ref={trigger} type="button" className="showtime-picker-trigger"
        aria-label="Lọc theo suất chiếu" aria-haspopup="dialog" aria-expanded={open}
        aria-controls={id} title={current && [current.time, current.movie, current.roomName].join(' · ')}
        onClick={openPicker}>
        <CalendarDays size={15} aria-hidden="true" />
        <span>{current ? current.time + ' · ' + shortDay(current.day) + ' · ' + current.movie : 'Tất cả suất chiếu'}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      <dialog ref={dialog} id={id} className="showtime-picker-dialog" aria-labelledby={id + '-title'}
        onCancel={event => { event.preventDefault(); closePicker(); }}
        onKeyDown={event => {
          if (event.key === 'Escape') {
            event.preventDefault();
            closePicker();
          }
        }}
        onClick={event => { if (event.target === event.currentTarget) closePicker(); }}>
        {open && (
          <div className="showtime-picker-panel">
            <header className="showtime-picker-header">
              <div>
                <h2 id={id + '-title'}>Chọn suất chiếu</h2>
                <span>Giờ Việt Nam</span>
              </div>
              <button type="button" className="showtime-picker-close" aria-label="Đóng chọn suất chiếu" onClick={closePicker}>
                <X size={19} aria-hidden="true" />
              </button>
            </header>
            <div className="showtime-picker-body">
              <section className="showtime-picker-dates" aria-label="Lịch chọn ngày chiếu">
                <Calendar month={displayedMonth} days={days} selectedDay={day} onSelect={selectDay}
                  onPrevious={monthIndex > 0 ? () => moveMonth(months[monthIndex - 1]) : null}
                  onNext={monthIndex >= 0 && monthIndex < months.length - 1 ? () => moveMonth(months[monthIndex + 1]) : null} />
                {months.length > 0 && (
                  <button type="button" className="showtime-picker-all-dates" aria-pressed={!day} onClick={() => selectDay('')}>
                    Tất cả ngày trong kỳ
                  </button>
                )}
              </section>
              <section className="showtime-picker-results" aria-label="Ma trận suất chiếu">
                <div className="showtime-picker-controls">
                  <label className="showtime-picker-field showtime-picker-movie">
                    <Film size={16} aria-hidden="true" />
                    <select aria-label="Phim trong popup" value={draftMovie} disabled={!catalog}
                      onChange={event => changeMovie(event.target.value)}>
                      <option value="ALL">Tất cả phim</option>
                      {movieOptions.map(movie => <option key={movie.id} value={movie.id}>{movie.title}</option>)}
                    </select>
                  </label>
                  <label className="showtime-picker-field">
                    <Search size={16} aria-hidden="true" />
                    <input type="search" aria-label="Tìm suất chiếu" placeholder="Tìm phim, phòng hoặc giờ"
                      value={query} onChange={event => setQuery(event.target.value)} />
                  </label>
                  <label className="showtime-picker-field">
                    <Clock3 size={16} aria-hidden="true" />
                    <select aria-label="Khung giờ" value={hour} onChange={event => setHour(event.target.value)}>
                      <option value="">Tất cả giờ</option>
                      {hours.map(h => <option key={h} value={h}>{h}:00 – {h}:59</option>)}
                    </select>
                  </label>
                </div>
                <p className="showtime-picker-count" role="status">
                  {catalogError ? 'Không tải được suất chiếu. Hãy đóng và mở lại.' : !catalog ? 'Đang tải suất chiếu…'
                    : (day ? shortDay(day) : 'Trong kỳ') + ' · ' + visibleSlots.length + ' suất'}
                </p>
                <div className="showtime-picker-list" tabIndex={0} aria-label="Kết quả suất chiếu">
                  {groups.map(group => (
                    <ShowtimeMatrix key={group.id} movie={group.title} rows={[...group.rows.values()]}
                      draftId={draftId} onSelect={setDraftId} />
                  ))}
                  {catalog && visibleSlots.length === 0 && <p className="showtime-picker-empty">Không có suất chiếu phù hợp.</p>}
                </div>
              </section>
            </div>
            <footer className="showtime-picker-footer">
              <p>{draft ? draft.time + ' · ' + shortDay(draft.day) + ' · ' + draft.roomName : 'Tất cả suất chiếu'}</p>
              <div>
                <button type="button" disabled={!catalog} onClick={reset}>Đặt lại</button>
                <button type="button" className="showtime-picker-apply" disabled={!catalog || (draftId !== 'ALL' && !draft)}
                  onClick={() => { onChange(draft?.movieId || draftMovie, draftId); closePicker(); }}>Áp dụng</button>
              </div>
            </footer>
          </div>
        )}
      </dialog>
    </>
  );
}
