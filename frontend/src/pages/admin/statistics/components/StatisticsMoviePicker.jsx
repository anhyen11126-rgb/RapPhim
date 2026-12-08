import { ChevronDown } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';

const roomStyles = {
  'IMAX Laser': ['IMAX', 'border-cyan-400/40 bg-cyan-400/10 text-cyan-200'],
  'Dolby Atmos': ['Dolby', 'border-violet-400/40 bg-violet-400/10 text-violet-200'],
  'Gold Class': ['Gold', 'border-amber-400/40 bg-amber-400/10 text-amber-200'],
};

function MovieLabel({ movie, rooms, showRoomNumbers }) {
  const badges = showRoomNumbers ? rooms : [...new Map(rooms.map(room => [room.roomType, room])).values()];
  return <span className="grid min-w-0 gap-1 whitespace-normal text-left">
    <span className="break-words font-semibold">{movie?.title ?? 'Tất cả phim'}</span>
    {movie && (badges.length ? <span className="flex flex-wrap gap-1">
      {badges.map(room => {
        const [type, color] = roomStyles[room.roomType] ?? [room.roomType, 'border-slate-600 text-slate-200'];
        const name = room.roomNumber ? 'P' + String(room.roomNumber).padStart(2, '0') : room.name;
        return <span className={`whitespace-nowrap rounded border px-1 text-[0.65rem] leading-4 ${color}`}
          key={showRoomNumbers ? room.id : room.roomType}>{showRoomNumbers ? `${name} · ${type}` : type}</span>;
      })}
    </span> : <span className="text-xs font-normal text-slate-400">Chưa có phòng chiếu</span>)}
  </span>;
}

export default function StatisticsMoviePicker({ movies, rooms, value, onChange, onOpen, showRoomNumbers }) {
  const id = useId();
  const root = useRef(null);
  const trigger = useRef(null);
  const list = useRef(null);
  const [open, setOpen] = useState(false);
  const selected = movies.find(movie => movie.id === value);
  const movieRooms = movie => rooms.filter(room => movie.roomIds?.includes(room.id));

  useEffect(() => {
    if (!open) return;
    list.current.querySelector('[aria-selected="true"]')?.focus();
    const closeOutside = event => {
      if (!root.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [open]);

  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  const toggle = () => {
    if (open) close();
    else {
      onOpen();
      setOpen(true);
    }
  };

  return <div ref={root} className="statistics-filter-field statistics-movie-field"
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
    <span id={id + '-label'}>Phim</span>
    <button ref={trigger} type="button" id={id + '-trigger'} aria-labelledby={id + '-label ' + id + '-value'}
      aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? id + '-list' : undefined}
      className="statistics-filter-control statistics-movie-trigger" onClick={toggle}
      onKeyDown={event => {
        if (!open && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
          event.preventDefault();
          toggle();
        }
      }}>
      <span id={id + '-value'}><MovieLabel movie={selected} rooms={selected ? movieRooms(selected) : []}
        showRoomNumbers={showRoomNumbers} /></span>
      <ChevronDown size={14} aria-hidden="true" />
    </button>
    {open && <div ref={list} id={id + '-list'} aria-labelledby={id + '-label'} role="listbox"
      className="statistics-movie-options" onKeyDown={event => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          close();
          return;
        }
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const options = [...list.current.querySelectorAll('[role="option"]')];
        const index = options.indexOf(document.activeElement);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1
          : Math.max(0, Math.min(options.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)));
        options[next]?.focus();
      }}>
      {[null, ...movies].map(movie => {
        const movieId = movie?.id ?? 'ALL';
        return <button key={movieId} type="button" role="option" tabIndex={-1} aria-selected={movieId === (selected?.id ?? 'ALL')}
          className="statistics-movie-option" onClick={() => { onChange(movieId); close(); }}>
          <MovieLabel movie={movie} rooms={movie ? movieRooms(movie) : []} showRoomNumbers={showRoomNumbers} />
        </button>;
      })}
    </div>}
  </div>;
}
