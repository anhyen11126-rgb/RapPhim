export function layoutShowtimeTimeline(showtimes, start, totalMinutes, resolveLifecycle) {
  const minuteMs = 60_000;
  const span = totalMinutes * minuteMs;
  const last = start + span;
  const slots = showtimes.map(st => ({ st, ...resolveLifecycle(st) }))
    .filter(slot => slot.cleaningEndMs > start && slot.startMs < last)
    .sort((a, b) => a.startMs - b.startMs ||
      Number(b.st.bookedSeats > 0) - Number(a.st.bookedSeats > 0));
  const lanes = [];
  const occupiedLanes = [];
  const place = (ends, from, to) => {
    let lane = ends.findIndex(end => end <= from);
    if (lane === -1) lane = ends.length;
    ends[lane] = to;
    return lane;
  };
  const assigned = slots.map(({ st, startMs, endMs, cleaningEndMs, cleaningMinutes, lifecycleStatus }) => {
    const from = Math.max(start, startMs);
    const to = Math.min(last, cleaningEndMs);
    const movieEnd = Math.min(last, endMs);
    if (lifecycleStatus !== 'CANCELLED') place(occupiedLanes, from, to);
    return {
      st,
      lane: place(lanes, from, to),
      leftPct: (from - start) / span * 100,
      widthPct: Math.max(15 * minuteMs, movieEnd - from) / span * 100,
      cleanWidthPct: Math.max(0, to - Math.max(from, movieEnd)) / span * 100,
      duration: (endMs - startMs) / minuteMs,
      cleaning: cleaningMinutes,
      isCarryOver: startMs < start,
    };
  });
  return { assigned, totalLanes: Math.max(1, lanes.length), collisionLanes: occupiedLanes.length };
}
