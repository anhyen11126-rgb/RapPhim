import React, { useEffect, useId, useRef, useState } from 'react';

const timeOptions = [
  ['today', 'Hôm nay'], ['yesterday', 'Hôm qua'], ['this_week', 'Tuần này'],
  ['7_days', '7 ngày qua'], ['by_month', 'Theo tháng'],
  ['day', 'Theo ngày'], ['by_quarter', 'Theo quý'], ['this_year', 'Theo năm'], ['custom', 'Khoảng tùy chỉnh'],
].map(([value, label]) => ({ value, label }));
const ROOM_TYPES = ['IMAX Laser', 'Dolby Atmos', 'Gold Class'];
const showtimeLabel = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
});
const filterField = 'flex h-9 min-w-0 items-center gap-1.5 rounded-xl border border-slate-700/80 bg-[var(--bg-surface)]/80 px-2 text-xs focus-within:border-cyan-400';
const filterSelect = 'h-full min-w-0 max-w-full cursor-pointer bg-transparent font-semibold text-white outline-none';
const yearStep = 'grid h-10 w-9 shrink-0 place-items-center rounded-lg text-2xl text-slate-200 hover:bg-slate-700/50 focus-visible:outline focus-visible:outline-cyan-400';
const control = 'min-w-0 rounded-lg bg-[var(--bg-surface)] px-2.5 py-1.5 border border-slate-700 text-white focus:border-cyan-400';

const StatisticsFilter = ({ filters, onChange, movies = [], rooms = [], showtimes = [], catalogError, allowQuarter = false }) => {
  const [picker, setPicker] = useState(null);
  const [customMode, setCustomMode] = useState('custom');
  const [localStart, setLocalStart] = useState(filters.customStart || '');
  const [localEnd, setLocalEnd] = useState(filters.customEnd || '');
  const toolbarRef = useRef(null);
  const triggerRef = useRef(null);
  const pickerId = useId();
  const selectedYear = Number(filters.year);
  const selectedMovie = movies.find((movie) =>
    String(movie.id || movie._id || movie.movieId) === filters.movieId
  );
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
    if (timeRange === 'day' || timeRange === 'custom') {
      openPicker(timeRange);
      return;
    }
    onChange({ ...filters, timeRange, page: 1 });
    setPicker(['by_month', 'by_quarter', 'this_year'].includes(timeRange) ? timeRange : null);
  };
  const setYear = (value) => {
    const year = Number(value);
    if (Number.isInteger(year) && year >= 1 && year <= 9999) onChange({ ...filters, year, page: 1 });
  };

  return (
    <div ref={toolbarRef} className="relative min-w-0 rounded-xl border border-[var(--border-default)] bg-[var(--bg-secondary)] px-2.5 py-2">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {/* 1. Dropdown Thời Gian */}
        <div className={filterField}>
          <svg className="w-4 h-4 text-cyan-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="2"
              d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"
            />
          </svg>
          <span className="shrink-0 font-medium text-slate-400">Kỳ:</span>
          <select
            aria-label="Lọc theo thời gian"
            value={visibleMode}
            onChange={(e) => handleTimeRangeChange(e.target.value)}
            className={filterSelect}
          >
            {timeOptions.filter(opt => opt.value !== 'by_quarter' || allowQuarter).map((opt) => (
              <option key={opt.value} value={opt.value} className="bg-[var(--bg-secondary)] text-white py-1">
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        {periodLabel && (
          <button ref={triggerRef} type="button" className={`${filterField} max-w-full whitespace-nowrap font-semibold text-white`}
            aria-expanded={Boolean(picker)} aria-controls={picker ? pickerId : undefined}
            onClick={() => picker ? setPicker(null) : openPicker(appliedMode)}>
            {periodLabel}
            <svg aria-hidden="true" className="h-3 w-3 shrink-0 text-slate-400" viewBox="0 0 16 16" fill="none">
              <path d="m4 6 4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        )}

        {/* 2. Dropdown Phim (Chỉ liệt kê các bộ phim thực sự hoạt động trong kỳ báo cáo & phạm vi phòng đang chọn) */}
        {(
          <div className={filterField}>
            <svg className="w-4 h-4 text-violet-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2"
                d="M7 4v16M17 4v16M3 8h4m10 0h4M3 12h18M3 16h4m10 0h4M4 20h16a1 1 0 001-1V5a1 1 0 00-1-1H4a1 1 0 00-1 1v14a1 1 0 001 1z"
              />
            </svg>
            <span className="shrink-0 font-medium text-slate-400">Phim:</span>
            <select
              aria-label="Lọc theo phim"
              title={selectedMovie?.title || undefined}
              value={filters.movieId || 'ALL'}
              onChange={(e) => onChange({ ...filters, movieId: e.target.value, page: 1 })}
              className={`${filterSelect} max-w-[min(14rem,55vw)]`}
            >
              <option value="ALL" className="bg-[var(--bg-secondary)] text-white">
                Tất cả phim
              </option>
              {filters.movieId !== 'ALL' && !movies.some((movie) =>
                String(movie.id || movie._id || movie.movieId) === filters.movieId
              ) && <option value={filters.movieId}>Phim đang lọc</option>}
              {movies.map((m) => (
                <option
                  key={m.id || m._id || m.movieId}
                  value={m.id || m._id || m.movieId}
                  className="bg-[var(--bg-secondary)] text-white"
                >
                  {m.title}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className={filterField}>
          <span className="shrink-0 font-medium text-slate-400">Phòng:</span>
          <select aria-label="Lọc theo phòng" className={filterSelect}
            value={filters.roomId !== 'ALL' ? filters.roomId : filters.roomType !== 'ALL' ? 'type:' + filters.roomType : 'ALL'}
            onChange={(event) => {
              const value = event.target.value;
              const grouped = value.startsWith('type:');
              onChange({ ...filters, roomId: grouped ? 'ALL' : value,
                roomType: grouped ? value.slice(5) : 'ALL', page: 1 });
            }}>
            <option value="ALL">Tất cả phòng</option>
            {ROOM_TYPES.map(type => {
              const group = rooms.filter(room => room.roomType === type);
              if (!group.length) return null;
              return (
                <optgroup key={type} label={type} className="bg-[var(--bg-secondary)] text-white">
                  <option value={'type:' + type}>Tất cả {type}</option>
                  {group.map(room => (
                    <option key={room.id} value={room.id}>
                      {room.roomNumber ? `Phòng ${String(room.roomNumber).padStart(2, '0')}` : room.name}
                    </option>
                  ))}
                </optgroup>
              );
            })}
          </select>
        </div>
        <div className={filterField}>
          <span className="shrink-0 font-medium text-slate-400">Suất:</span>
          <select aria-label="Lọc theo suất chiếu" className={filterSelect} value={filters.showtimeId}
            onChange={event => onChange({ ...filters, showtimeId: event.target.value, page: 1 })}>
            <option value="ALL">Tất cả suất chiếu</option>
            {showtimes.map(slot => (
              <option key={slot.id} value={slot.id} className="bg-[var(--bg-secondary)] text-white">
                {showtimeLabel.format(new Date(slot.startTime))} · {rooms.find(room => room.id === slot.roomId)?.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {catalogError && <p role="status" className="text-xs text-amber-300">{catalogError}</p>}
      {picker && (
        <div id={pickerId} className={`absolute left-2 top-full z-40 mt-2 max-w-[calc(100%-1rem)] rounded-2xl border border-slate-700 bg-[var(--bg-secondary)] shadow-lg ${picker === 'by_month' ? 'w-[28rem] space-y-5 p-3 sm:p-5' : 'w-64 space-y-2 p-3 text-xs'}`}>
          {(['by_month', 'by_quarter', 'this_year'].includes(picker)) ? (
            <>
              <div className={`grid grid-cols-[1fr_auto_1fr] items-center ${picker === 'by_month' ? 'border-b border-slate-700 pb-4' : ''}`}>
                <button type="button" className={yearStep} aria-label="Năm trước" onClick={() => setYear(selectedYear - 1)}>‹</button>
                <select className="h-10 rounded-md bg-[var(--bg-secondary)] px-2 text-lg font-bold tabular-nums text-slate-100 focus-visible:outline focus-visible:outline-cyan-400 sm:text-2xl" aria-label="Năm báo cáo" value={selectedYear} onChange={(event) => setYear(event.target.value)}>
                  {Array.from({ length: 11 }, (_, index) => selectedYear - 5 + index)
                    .filter((year) => year >= 1 && year <= 9999)
                    .map((year) => <option key={year} value={year}>{year}</option>)}
                </select>
                <button type="button" className={`${yearStep} justify-self-end`} aria-label="Năm sau" onClick={() => setYear(selectedYear + 1)}>›</button>
              </div>
              {picker === 'by_month' && (
                <div className="grid grid-cols-3 gap-2 sm:gap-3" aria-label="Tháng báo cáo">
                  {Array.from({ length: 12 }, (_, index) => index + 1).map((month) => (
                    <button type="button" key={month} aria-pressed={filters.month === month}
                      className="h-12 min-w-0 rounded-xl border border-slate-700 bg-[var(--bg-surface)] px-1 text-sm font-medium text-slate-200 hover:border-slate-500 focus-visible:outline focus-visible:outline-cyan-400 aria-pressed:border-cyan-400 aria-pressed:bg-cyan-400/15 aria-pressed:text-cyan-300 sm:h-14 sm:text-lg"
                      onClick={() => {
                        onChange({ ...filters, month, page: 1 });
                        setPicker(null);
                        triggerRef.current?.focus();
                      }}>Tháng {month}</button>
                  ))}
                </div>
              )}
              {picker === 'by_quarter' && (
                <div className="grid grid-cols-2 gap-2" aria-label="Quý báo cáo">
                  {[1, 2, 3, 4].map(quarter => (
                    <button key={quarter} type="button" aria-pressed={filters.quarter === quarter}
                      className="rounded-lg border border-slate-700 px-3 py-2 aria-pressed:border-cyan-400 aria-pressed:text-cyan-300"
                      onClick={() => {
                        onChange({ ...filters, quarter, page: 1 });
                        setPicker(null);
                        triggerRef.current?.focus();
                      }}>Quý {quarter}</button>
                  ))}
                </div>
              )}
            </>
          ) : (
            <form className="space-y-2" onSubmit={(event) => {
              event.preventDefault();
              const end = picker === 'day' ? localStart : localEnd;
              if (!localStart || !end || localStart > end) return;
              onChange({ ...filters, timeRange: 'custom', customStart: localStart, customEnd: end, page: 1 });
              setCustomMode(picker);
              setPicker(null);
              triggerRef.current?.focus();
            }}>
              <label className="flex flex-wrap items-center justify-between gap-2">
                {picker === 'day' ? 'Ngày báo cáo' : 'Từ ngày'}
                <input className={control} type="date" required max={picker === 'custom' ? localEnd || undefined : undefined}
                  value={localStart} onChange={(event) => setLocalStart(event.target.value)} />
              </label>
              {picker === 'custom' && (
                <label className="flex flex-wrap items-center justify-between gap-2">Đến ngày
                  <input className={control} type="date" required min={localStart || undefined} value={localEnd}
                    onChange={(event) => setLocalEnd(event.target.value)} />
                </label>
              )}
              <button type="submit" className="cinema-action rounded-lg px-3 py-1.5 font-bold text-white">Áp dụng</button>
              {picker === 'custom' && localStart && localEnd && localStart > localEnd &&
                <p role="alert" className="text-amber-300">Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.</p>}
            </form>
          )}
        </div>
      )}
    </div>
  );
};

export default StatisticsFilter;
