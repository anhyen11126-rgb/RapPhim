import React, { useEffect, useId, useRef, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import StatisticsMoviePicker from './StatisticsMoviePicker';
import StatisticsCalendar from './StatisticsCalendar';
import { cinemaDate } from '../../../../utils/cinemaCalendar';

const timeOptions = [
  ['today', 'Hôm nay'], ['yesterday', 'Hôm qua'], ['this_week', 'Tuần này'],
  ['7_days', '7 ngày qua'], ['by_month', 'Theo tháng'],
  ['day', 'Theo ngày'], ['by_quarter', 'Theo quý'], ['this_year', 'Theo năm'], ['custom', 'Khoảng tùy chỉnh'],
].map(([value, label]) => ({ value, label }));
const ROOM_TYPES = ['IMAX Laser', 'Dolby Atmos', 'Gold Class'];
const calendarModes = ['day', 'by_month', 'by_quarter', 'this_year', 'custom'];
const control = 'min-w-0 rounded-lg bg-[var(--bg-surface)] px-2.5 py-1.5 border border-slate-700 text-white focus:border-cyan-400';

const StatisticsFilter = ({ filters, onChange, movies = [], rooms = [], catalogRooms = [], catalogError, allowQuarter = false }) => {
  const [picker, setPicker] = useState(null);
  const [customMode, setCustomMode] = useState('custom');
  const [localStart, setLocalStart] = useState(filters.customStart || '');
  const [localEnd, setLocalEnd] = useState(filters.customEnd || '');
  const toolbarRef = useRef(null);
  const triggerRef = useRef(null);
  const pickerId = useId();
  const selectedYear = Number(filters.year);
  const roomTypes = [...new Set([...ROOM_TYPES, ...rooms.map(room => room.roomType)])];
  const appliedMode = filters.timeRange === 'custom' ? customMode : filters.timeRange;
  const visibleMode = picker || appliedMode;
  const formatDay = (date) => date?.split('-').reverse().join('/');
  const periodLabel = {
    by_month: `Tháng ${filters.month}/${selectedYear}`,
    by_quarter: `Quý ${filters.quarter}/${selectedYear}`,
    this_year: `Năm ${selectedYear}`,
    day: filters.customStart ? formatDay(filters.customStart) : 'Chọn ngày',
    custom: filters.customStart && filters.customEnd
      ? `${formatDay(filters.customStart)} – ${formatDay(filters.customEnd)}`
      : 'Chọn khoảng ngày',
  }[visibleMode];

  useEffect(() => {
    if (!picker) return;
    const closeOutside = (event) => {
      if (!toolbarRef.current?.contains(event.target)) setPicker(null);
    };
    const closeWithEscape = (event) => {
      if (event.key !== 'Escape') return;
      setPicker(null);
      triggerRef.current?.focus();
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeWithEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', closeWithEscape);
    };
  }, [picker]);

  const openPicker = (mode) => {
    setLocalStart(filters.customStart || '');
    setLocalEnd(filters.customEnd || '');
    setPicker(mode);
  };

  const handleTimeRangeChange = (timeRange) => {
    if (calendarModes.includes(timeRange)) {
      openPicker(timeRange);
      return;
    }
    const [year,month] = cinemaDate(Date.now() - (timeRange === 'yesterday' ? 86400000 : 0)).split('-').map(Number);
    onChange({ ...filters, year, month, quarter: Math.ceil(month / 3), timeRange, page: 1 });
    setPicker(null);
  };
  const apply = (selection, customType) => {
    onChange({ ...filters, ...selection, page: 1 });
    if (customType) setCustomMode(customType);
    setPicker(null);
    triggerRef.current?.focus();
  };
  const selectCalendar = ({ year, month, date, quarter }) => {
    if (picker === 'day') {
      apply({ year, month, quarter: Math.ceil(month / 3), timeRange: 'custom', customStart: date, customEnd: date }, 'day');
      return;
    }
    apply({ year, timeRange: picker, ...(month && { month, quarter: Math.ceil(month / 3) }),
      ...(quarter && { quarter }) });
  };

  return (
    <div ref={toolbarRef} className="relative min-w-0 rounded-xl border border-[var(--border-default)] bg-[var(--bg-secondary)] px-2.5 py-2">

      <div className="statistics-filter-grid">
        <label className="statistics-filter-field">
          <span>Kỳ báo cáo</span>
          <select aria-label="Kỳ báo cáo" value={visibleMode}
            onChange={event => handleTimeRangeChange(event.target.value)} className="statistics-filter-control">
            {timeOptions.filter(opt => opt.value !== 'by_quarter' || allowQuarter).map(opt => (
              <option key={opt.value} value={opt.value} className="bg-[var(--bg-secondary)] text-white">{opt.label}</option>
            ))}
          </select>
        </label>
        <div className="statistics-filter-field">
          <span>Thời gian</span>
          {periodLabel ? (
            <button ref={triggerRef} type="button" className="statistics-filter-control"
              aria-label={`Thời gian: ${periodLabel}`} aria-expanded={Boolean(picker)} aria-controls={picker ? pickerId : undefined}
              onClick={() => picker ? setPicker(null) : openPicker(appliedMode)}>
              <span>{periodLabel}</span>
              <CalendarDays aria-hidden="true" className="h-4 w-4 shrink-0 text-cyan-300" />
            </button>
          ) : (
            <span className="statistics-filter-control">{timeOptions.find(option => option.value === appliedMode)?.label}</span>
          )}
        </div>
        <StatisticsMoviePicker movies={movies} rooms={catalogRooms} value={filters.movieId}
          onOpen={() => setPicker(null)}
          onChange={movieId => onChange({ ...filters, movieId, search: '', page: 1 })} />
        <label className="statistics-filter-field">
          <span>Phòng</span>
          <select aria-label="Lọc theo phòng" className="statistics-filter-control"
            value={filters.roomId !== 'ALL' ? filters.roomId : filters.roomType !== 'ALL' ? 'type:' + filters.roomType : 'ALL'}
            onChange={event => {
              const value = event.target.value;
              const grouped = value.startsWith('type:');
              onChange({ ...filters, roomId: grouped ? 'ALL' : value,
                roomType: grouped ? value.slice(5) : 'ALL', page: 1 });
            }}>
            <option value="ALL">Tất cả phòng</option>
            {roomTypes.map(type => {
              const group = rooms.filter(room => room.roomType === type);
              if (!group.length) return null;
              return (
                <optgroup key={type} label={type} className="bg-[var(--bg-secondary)] text-white">
                  <option value={'type:' + type}>Tất cả {type}</option>
                  {group.map(room => (
                    <option key={room.id} value={room.id}>
                      {room.roomNumber ? 'Phòng ' + String(room.roomNumber).padStart(2, '0') : room.name}
                    </option>
                  ))}
                </optgroup>
              );
            })}
          </select>
        </label>
      </div>

      {catalogError && <p role="status" className="text-xs text-amber-300">{catalogError}</p>}
      {picker && picker !== 'custom' && (
        <StatisticsCalendar key={picker} id={pickerId} mode={picker} filters={filters} onSelect={selectCalendar} />
      )}
      {picker === 'custom' && (
        <div id={pickerId} role="dialog" aria-label="Chọn khoảng ngày"
          className="absolute left-2 top-full z-40 mt-2 w-72 max-w-[calc(100%-1rem)] rounded-2xl border border-cyan-900 bg-[var(--bg-secondary)] p-3 text-xs shadow-lg">
          <form className="space-y-2" onSubmit={event => {
            event.preventDefault();
            if (!localStart || !localEnd || localStart > localEnd) return;
            const [year, month] = localStart.split('-').map(Number);
            apply({ year, month, quarter: Math.ceil(month / 3), timeRange: 'custom',
              customStart: localStart, customEnd: localEnd }, 'custom');
          }}>
            <label className="flex flex-wrap items-center justify-between gap-2">Từ ngày
              <input className={control} type="date" required max={localEnd || undefined} value={localStart}
                onChange={event => setLocalStart(event.target.value)} />
            </label>
            <label className="flex flex-wrap items-center justify-between gap-2">Đến ngày
              <input className={control} type="date" required min={localStart || undefined} value={localEnd}
                onChange={event => setLocalEnd(event.target.value)} />
            </label>
            <button type="submit" className="cinema-action rounded-lg px-3 py-1.5 font-bold text-white">Áp dụng</button>
          </form>
        </div>
      )}
    </div>
  );
};

export default StatisticsFilter;
