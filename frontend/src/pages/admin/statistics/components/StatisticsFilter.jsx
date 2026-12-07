import React, { useEffect, useId, useRef, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import StatisticsMoviePicker from './StatisticsMoviePicker';
import StatisticsCalendar from './StatisticsCalendar';

const timeOptions = [
  ['day', 'Theo ngày'], ['by_month', 'Theo tháng'], ['this_year', 'Theo năm'],
].map(([value, label]) => ({ value, label }));
const ROOM_TYPES = ['IMAX Laser', 'Dolby Atmos', 'Gold Class'];

const StatisticsFilter = ({ filters, onChange, movies = [], rooms = [], catalogRooms = [], catalogError }) => {
  const [picker, setPicker] = useState(null);
  const [pendingMode, setPendingMode] = useState(null);
  const toolbarRef = useRef(null);
  const triggerRef = useRef(null);
  const pickerId = useId();
  const selectedYear = Number(filters.year);
  const roomTypes = [...new Set([...ROOM_TYPES, ...rooms.map(room => room.roomType)])];
  const appliedMode = filters.timeRange === 'custom' ? 'day' : filters.timeRange;
  const visibleMode = pendingMode || appliedMode;
  const formatDay = (date) => date?.split('-').reverse().join('/');
  const periodLabel = {
    by_month: `Tháng ${filters.month}/${selectedYear}`,
    this_year: `Năm ${selectedYear}`,
    day: filters.customStart ? formatDay(filters.customStart) : 'Chọn ngày',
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

  const apply = (selection) => {
    onChange({ ...filters, ...selection, page: 1 });
    setPendingMode(null);
    setPicker(null);
    triggerRef.current?.focus();
  };
  const selectCalendar = ({ year, month, date }) => {
    if (picker === 'day') {
      apply({ year, month, quarter: Math.ceil(month / 3), timeRange: 'custom', customStart: date, customEnd: date });
      return;
    }
    apply({ year, timeRange: picker, ...(month && { month, quarter: Math.ceil(month / 3) }) });
  };

  return (
    <div ref={toolbarRef} className="relative min-w-0 rounded-xl border border-[var(--border-default)] bg-[var(--bg-secondary)] px-2.5 py-2">

      <div className="statistics-filter-grid">
        <label className="statistics-filter-field">
          <span>Kỳ báo cáo</span>
          <select aria-label="Kỳ báo cáo" value={visibleMode}
            onChange={event => { setPendingMode(event.target.value); setPicker(null); }} className="statistics-filter-control">
            {timeOptions.map(opt => (
              <option key={opt.value} value={opt.value} className="bg-[var(--bg-secondary)] text-white">{opt.label}</option>
            ))}
          </select>
        </label>
        <div className="statistics-filter-field">
          <span>Thời gian</span>
          <div className="relative min-w-0">
            {periodLabel ? (
              <button ref={triggerRef} type="button" className="statistics-filter-control"
                aria-label={`Thời gian: ${periodLabel}`} aria-expanded={Boolean(picker)} aria-controls={picker ? pickerId : undefined}
                onClick={() => setPicker(picker ? null : visibleMode)}>
                <span>{periodLabel}</span>
                <CalendarDays aria-hidden="true" className="h-4 w-4 shrink-0 text-cyan-300" />
              </button>
            ) : (
              <span className="statistics-filter-control">{timeOptions.find(option => option.value === appliedMode)?.label}</span>
            )}
            {picker && (
              <StatisticsCalendar key={picker} id={pickerId} mode={picker} filters={filters} onSelect={selectCalendar} />
            )}
          </div>
        </div>
        <StatisticsMoviePicker movies={movies} rooms={catalogRooms} value={filters.movieId} showRoomNumbers={appliedMode === 'day'}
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
    </div>
  );
};

export default StatisticsFilter;
