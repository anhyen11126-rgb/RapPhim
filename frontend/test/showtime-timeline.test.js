import assert from 'node:assert/strict';
import test from 'node:test';
import { layoutShowtimeTimeline } from '../src/utils/showtimeTimeline.js';

const minute = 60_000;
const start = Date.parse('2026-12-10T08:00:00+07:00');
function slot(from, to, bookedSeats = 0, lifecycleStatus = 'UPCOMING') {
  return {
    bookedSeats, lifecycleStatus,
    startMs: start + from * minute, endMs: start + to * minute,
    cleaningEndMs: start + (to + 20) * minute, cleaningMinutes: 20,
  };
}
const layout = slots => layoutShowtimeTimeline(slots, start, 18 * 60, row => row);

test('puts earlier empty slots and later booked slots on one lane, including the cleaning boundary', () => {
  const empty = slot(60, 160);
  const booked = slot(180, 290, 40);
  const result = layout([booked, empty]);
  assert.equal(result.collisionLanes, 1);
  assert.deepEqual(result.assigned.map(({ st, lane }) => [st, lane]), [[empty, 0], [booked, 0]]);
});

test('detects overlap during cleaning and excludes cancelled slots from collision warnings', () => {
  const early = slot(60, 160);
  const late = slot(179, 290);
  assert.equal(layout([early, late]).collisionLanes, 2);
  const cancelled = layout([early, { ...late, lifecycleStatus: 'CANCELLED' }]);
  assert.equal(cancelled.collisionLanes, 1);
  assert.equal(cancelled.totalLanes, 2);
});

test('clips overnight slots at the timeline end and ignores earlier carryovers that are already cleaned', () => {
  const early = slot(-150, -20);
  const overnight = slot(1040, 1070, 6);
  const result = layout([early, overnight]);
  assert.equal(result.assigned.length, 1);
  assert.equal(result.assigned[0].st, overnight);
  assert.equal(result.assigned[0].cleanWidthPct, 10 / 1080 * 100);
});
