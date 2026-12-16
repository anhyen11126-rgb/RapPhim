const roomColours = {
  'IMAX Laser': 'border-cyan-400/65 bg-cyan-500/20 text-cyan-100',
  'Dolby Atmos': 'border-violet-400/65 bg-violet-500/20 text-violet-100',
  'Gold Class': 'border-amber-400/65 bg-amber-500/20 text-amber-100',
};

export default function BookingMovieRooms({ movies, value, onChange, onClear, loading, error }) {
  const pair = (movie, room) => `${movie._id}:${room._id}`;
  const all = movies.flatMap(movie => movie.rooms.map(room => pair(movie, room)));
  const current = new Set(value ?? all);
  const toggle = choices => {
    const remove = choices.every(key => current.has(key));
    const target = new Set(current);
    for (const key of choices) {
      if (remove) target.delete(key);
      else target.add(key);
    }
    const selected = all.filter(key => target.has(key));
    onChange(selected.length === all.length ? null : selected);
  };
  const button = 'rounded-lg border px-2.5 py-1.5 text-left transition-colors focus-visible:outline focus-visible:outline-cyan-400';
  const muted = 'border-slate-700 bg-slate-950 text-slate-400 hover:text-white';

  return <section aria-label="Phim & Phòng chiếu" className="col-span-full min-w-0 border-t border-slate-800 pt-3">
    <div className="mb-2 flex flex-wrap items-center gap-2">
      <h2 className="mr-1 text-sm font-bold text-white">Phim &amp; Phòng chiếu</h2>
      <button type="button" className={`${button} ${muted}`} disabled={!all.length} onClick={() => onChange(null)}>Chọn tất cả</button>
      <button type="button" className={`${button} ${muted}`} disabled={!all.length} onClick={() => onChange([])}>Bỏ chọn tất cả</button>
      <button type="button" className={`${button} ${muted}`} onClick={onClear}>Xóa lọc</button>
    </div>
    {error ? <p role="alert" className="text-rose-300">{error}</p> : loading ? <p role="status">Đang tải phim và phòng…</p>
      : !movies.length && <p role="status" className="text-slate-400">Không có phim và phòng trong kỳ đã chọn.</p>}
    <div className="flex flex-wrap gap-2">
      {movies.map(movie => {
        const keys = movie.rooms.map(room => pair(movie, room));
        const count = keys.filter(key => current.has(key)).length;
        return <div key={movie._id} className="min-w-0 basis-full rounded-lg border border-slate-800 p-2 sm:basis-[13rem]" role="group" aria-label={movie.title}>
          <button type="button" className={`${button} mb-2 w-full font-semibold ${count ? 'border-slate-600 bg-slate-800 text-white' : muted}`}
            aria-pressed={count === keys.length ? true : count ? 'mixed' : false} onClick={() => toggle(keys)}>{movie.title}</button>
          <div className="grid gap-1.5">
            {movie.rooms.map(room => {
              const key = pair(movie, room);
              const selected = current.has(key);
              return <button key={room._id} type="button" aria-pressed={selected} onClick={() => toggle([key])}
                className={`${button} ${selected ? roomColours[room.roomType] || 'border-slate-500 bg-slate-700 text-white' : muted}`}>{room.name}</button>;
            })}
          </div>
        </div>;
      })}
    </div>
  </section>;
}
