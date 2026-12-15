import { readFileSync } from 'node:fs';
import { buildNormalizedCinemaContext } from '../src/services/ai/cinemaContextService.js';
import { generateChatResponse } from '../src/services/aiService.js';
import { createVNDate } from '../src/services/ai/timezoneUtils.js';

// This evaluates intent routing and observable conversation behavior only, with no external I/O.
process.env.AVEN_LLM_PROVIDER = 'offline';
console.info = () => {};
const split = process.argv.includes('--validation') ? 'validation' : 'holdout';
const nowDate = createVNDate(2026, 12, 14, 11, 0);
const movieId = '000000000000000000000101';
const cinemaId = '000000000000000000000102';
const roomTypes = ['IMAX Laser', 'Dolby Atmos', 'Gold Class'];
const rooms = roomTypes.map((roomType, index) => ({
  _id: '00000000000000000000020' + index, cinemaId, roomNumber: index + 1, roomType, name: 'Auditorium ' + (index + 1),
  totalSeats: 88, status: 'ACTIVE',
}));
const times = [[12, 45], [14, 10], [18, 0], [19, 5], [20, 15], [21, 25]];
const showtimes = [14, 15, 16].flatMap(day => rooms.flatMap((room, roomIndex) => times.map(([hour, minute], index) => ({
  _id: String(day * 100 + roomIndex * 10 + index).padStart(24, '0'),
  movieId, cinemaId, roomId: room._id, roomType: room.roomType,
  startTime: createVNDate(2026, 12, day, hour, minute), price: 79000 + roomIndex * 15000, availableSeats: 72,
}))));
const seatsByShowtimeId = new Map(showtimes.map(slot => [slot._id, Array.from({ length: 88 }, (_, index) => ({
  row: String.fromCharCode(65 + Math.floor(index / 11)), col: 1 + index % 11,
  seatNumber: String.fromCharCode(65 + Math.floor(index / 11)) + (1 + index % 11),
  status: index < 16 ? 'BOOKED' : 'AVAILABLE',
}))]));
const mockContext = buildNormalizedCinemaContext({ nowDate,
  movies: [{ _id: movieId, title: 'The Woven Sky', status: 'NOW_SHOWING', genre: 'Adventure', duration: 97 }],
  cinemas: [{ _id: cinemaId, name: 'Fixture Cinema', openingHours: '08:00–23:00' }], rooms, showtimes, seatsByShowtimeId,
  concessions: [
    { _id: '000000000000000000000301', name: 'Popcorn', category: 'POPCORN', stock: 12, price: 34000 },
    { _id: '000000000000000000000302', name: 'Drink', category: 'DRINK', stock: null, price: 21000 },
    { _id: '000000000000000000000303', name: 'Popcorn and drink', category: 'COMBO', stock: 18, price: 49000,
      components: [{ name: 'Popcorn', kind: 'POPCORN', quantity: 1 }, { name: 'Drink', kind: 'DRINK', quantity: 1 }] },
  ],
});
const aliases = { CINEMA_INFO: 'CINEMA_LOCATION', TICKET_CHANGE: 'BOOKING_LOOKUP', SUPPORT: 'CUSTOMER_SUPPORT' };
const results = {};
const failures = [];
const secondaryChecks = { cases: 0, observedInOwnAnswer: 0, notObservedByTrace: 0 };
const aliasesFor = intent => aliases[intent] || intent;
const corpus = readFileSync(new URL(`../data/aven/${split}.jsonl`, import.meta.url), 'utf8').trim().split('\n').map(JSON.parse);

for (const row of corpus) {
  const group = results[row.group] ||= { pass: 0, fail: 0, contextPass: 0, contextFail: 0 };
  const routeTrace = {};
  const options = { aiFirst: true, skipLog: true, authenticatedUser: null, nowDate, mockContext, routeTrace };
  const conditions = row.constraints;
  const priorRoom = conditions.room;
  if (priorRoom) {
    const date = { type: 'TOMORROW', dateKey: '2026-12-15' };
    options.sessionContext = {
      activeMovieId: movieId, lastIntent: 'BUDGET_PLANNER',
      roomPreference: priorRoom,
      visit: { movieId, party: conditions.party ?? 3, conditions: { date, room: priorRoom,
        time: { exactTime: conditions.time || '18:00' }, party: conditions.party ?? 3,
        budget: conditions.budget, comboQuantity: conditions.comboQuantity ?? 2, adjacent: true } },
    };
  }
  const history = row.previousContext.map(({ role, text }) => ({ sender: role === 'assistant' ? 'bot' : 'user', text }));
  const answer = await generateChatResponse(row.input, history, {}, options);
  const pass = answer.intent === aliasesFor(row.intent);
  const expectedSecondary = row.secondaryIntents.map(aliasesFor);
  const observed = routeTrace.answered || [answer.intent];
  const notObserved = expectedSecondary.filter(intent => !observed.includes(intent));
  if (expectedSecondary.length) {
    secondaryChecks.cases++;
    secondaryChecks[notObserved.length ? 'notObservedByTrace' : 'observedInOwnAnswer']++;
  }
  group[pass ? 'pass' : 'fail']++;
  let keptContext = null;
  if (row.group === 'context') {
    const after = answer.sessionContext?.visit;
    const scoped = after?.conditions?.consultation || {};
    const next = after?.conditions || {};
    const actual = {
      movie: scoped.movieId ?? after?.movieId, date: (scoped.date ?? next.date)?.dateKey,
      room: scoped.roomType ?? next.room, time: (scoped.time ?? next.time)?.exactTime,
      party: scoped.party ?? next.party ?? after?.party, budget: scoped.budget ?? next.budget,
      comboQuantity: scoped.quoteComboQuantity ?? next.comboQuantity, adjacent: next.adjacent,
    };
    const target = { ...conditions, movie: movieId, date: '2026-12-15' };
    const changed = { revise_time: 'time', revise_party: 'party', revise_concessions: 'comboQuantity' }[row.family];
    target[changed] = changed === 'time' ? row.entities.requestValue : Number(row.entities.requestValue);
    keptContext = Object.entries(target).every(([key, value]) => value === actual[key]);
    group[keptContext ? 'contextPass' : 'contextFail']++;
  }
  if (!pass || keptContext === false) failures.push({ id: row.id, family: row.family, language: row.language,
    expectedIntent: aliasesFor(row.intent), actualIntent: answer.intent, keptContext,
    source: answer.source, expectedTool: row.tool, notObserved });
}
console.log(JSON.stringify({ mode: 'FALLBACK_FIXTURE', split, cases: corpus.length, results, secondaryChecks, failures }, null, 2));
