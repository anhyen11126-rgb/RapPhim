import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, Clock3, Search, X } from 'lucide-react';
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
      id: slot.id, day, time, hour: time.slice(0, 2), movie, roomName, roomType,
      keywords: searchKey([movie, roomName, roomType, time, shortDay(day)].join(' ')),
    };
  }).sort((a, b) => a.day.localeCompare(b.day) || a.time.localeCompare(b.time) || a.id.localeCompare(b.id));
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
              aria-pressed={selectedDay === day} disabled={!days.has(day)} onClick={() => onSelect(day)}>
              {index + 1}
            </button>
          );
        })}
      </div>
    </>
  );
}

export default function ShowtimePicker({ value, onChange, onOpen, showtimes, movies, rooms }) {
  const id = useId();
  const dialog = useRef(null);
  const trigger = useRef(null);
  const options = useMemo(() => buildOptions(showtimes, movies, rooms), [showtimes, movies, rooms]);
  const days = useMemo(() => new Set(options.map(slot => slot.day)), [options]);
  const months = useMemo(() => [...new Set([...days].map(day => day.slice(0, 7)))], [days]);
  const current = options.find(slot => slot.id === value);
  const [draftId, setDraftId] = useState('ALL');
  const [day, setDay] = useState('');
  const [month, setMonth] = useState('');
  const [hour, setHour] = useState('');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const draft = options.find(slot => slot.id === draftId);
  const monthIndex = months.indexOf(month);
  const displayedMonth = months[monthIndex] || months[0];
  const dayOptions = !open ? [] : day ? options.filter(slot => slot.day === day) : options;
  const hours = [...new Set(dayOptions.map(slot => slot.hour))].sort();
  const terms = searchKey(query).trim().split(/\s+/).filter(Boolean);
  const groups = new Map();
  for (const slot of dayOptions) {
    if (hour && slot.hour !== hour) continue;
    if (!terms.every(term => slot.keywords.includes(term))) continue;
    if (!groups.has(slot.roomType)) groups.set(slot.roomType, []);
    groups.get(slot.roomType).push(slot);
  }
  const groupNames = [...roomTypeOrder.filter(type => groups.has(type)),
    ...[...groups.keys()].filter(type => !roomTypeOrder.includes(type))];
  const matchingCount = [...groups.values()].reduce((sum, slots) => sum + slots.length, 0);

  const selectDay = (nextDay) => {
    setDay(nextDay);
    setHour('');
  };
  const startingDay = () => {
    const today = vietnamDay.format(new Date());
    return days.has(today) ? today : [...days].find(date => date >= today) || [...days].at(-1) || '';
  };
  const resetDraft = (slot) => {
    const initialDay = slot?.day || startingDay();
    setDraftId(slot?.id || 'ALL');
    selectDay(initialDay);
    setMonth(initialDay.slice(0, 7));
    setQuery('');
  };
  useEffect(() => {
    if (open) dialog.current.showModal();
  }, [open]);

  const openPicker = () => {
    onOpen();
    resetDraft(current);
    setOpen(true);
  };
  const closePicker = () => {
    dialog.current.close();
    setOpen(false);
    trigger.current?.focus();
  };
  const canApply = draftId === 'ALL' || Boolean(draft);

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
                  onPrevious={monthIndex > 0 ? () => setMonth(months[monthIndex - 1]) : null}
                  onNext={monthIndex < months.length - 1 ? () => setMonth(months[monthIndex + 1]) : null} />
                {months.length > 0 && (
                  <button type="button" className="showtime-picker-all-dates" aria-pressed={!day} onClick={() => selectDay('')}>
                    Tất cả ngày trong kỳ
                  </button>
                )}
              </section>
              <section className="showtime-picker-results" aria-label="Danh sách suất chiếu">
                <div className="showtime-picker-controls">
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
                  {day ? shortDay(day) : 'Trong kỳ'} · {matchingCount} suất
                </p>
                <div className="showtime-picker-list" tabIndex={0} aria-label="Kết quả suất chiếu">
                  {groupNames.map(type => (
                    <section className="showtime-picker-group" key={type} aria-label={type}>
                      <h3>{type}</h3>
                      {groups.get(type).map(slot => (
                        <button type="button" className="showtime-picker-row" key={slot.id}
                          aria-pressed={draftId === slot.id} onClick={() => setDraftId(slot.id)}>
                          <span className="showtime-picker-time">{slot.time}{!day && <small>{shortDay(slot.day)}</small>}</span>
                          <span className="showtime-picker-info"><strong>{slot.movie}</strong><small>{slot.roomName}</small></span>
                          {draftId === slot.id && <Check size={17} aria-hidden="true" />}
                        </button>
                      ))}
                    </section>
                  ))}
                  {matchingCount === 0 && <p className="showtime-picker-empty">Không có suất chiếu phù hợp.</p>}
                </div>
              </section>
            </div>
            <footer className="showtime-picker-footer">
              <p>{draft ? draft.time + ' · ' + shortDay(draft.day) + ' · ' + draft.movie : 'Tất cả suất chiếu'}</p>
              <div>
                <button type="button" onClick={() => resetDraft()}>Đặt lại</button>
                <button type="button" className="showtime-picker-apply" disabled={!canApply}
                  onClick={() => { onChange(draftId); closePicker(); }}>Áp dụng</button>
              </div>
            </footer>
          </div>
        )}
      </dialog>
    </>
  );
}
