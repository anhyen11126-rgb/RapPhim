import assert from 'node:assert/strict';
import test from 'node:test';
import { generateChatResponse } from '../src/services/aiService.js';

const now = new Date('2026-12-10T07:20:00Z');
const movie = { _id: '000000000000000000000091', title: 'Moana 2', genre: 'Animation', status: 'NOW_SHOWING',
  showtimes: [18, 20].map(hour => ({
    showtimeId: 'st_moana_' + hour, startTime: '2026-12-10T' + hour + ':00:00+07:00',
    dateKey: '2026-12-10', date: '10/12/2026', time: hour + ':00', dayMinutes: hour * 60,
    roomType: 'Dolby Atmos', roomName: 'Phòng 04', bookingLink: '/booking/seat/st_moana_' + hour,
    priceStandard: 95000, availableSeats: 3, seatsInitialized: true, saleStatus: 'OPEN_FOR_SALE',
  })),
};

test('A08-0009 ambiguous visit is clarified locally before the provider timeout can be exercised', async t => {
  const transport = t.mock.method(globalThis, 'fetch', async () => { throw new DOMException('Mock transport', 'TimeoutError'); });
  const result = await ask(t, 'Mai 8h cái đó nha.');
  assert.equal(transport.mock.callCount(), 0);
  assert.ok(!result.sessionContext.visit.activeOptionId && !result.sessionContext.visit.movieId);
  assert.match(result.reply, /\?/);
});

test('A08-0005 Gemini 429 is counted in the same turn and keeps both verified showtimes', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 429 }));
  const result = await ask(t, 'Lịch chiếu Moana 2 hôm nay?');
  assert.equal(result.aiExecution?.mode, 'FALLBACK');
  assert.equal(result.aiExecution?.attempts, 1);
  assert.match(result.reply, /18:00/);
  assert.match(result.reply, /20:00/);
});

async function ask(t, message) {
  for (const [key, value] of Object.entries({ AVEN_LLM_PROVIDER: 'gemini', GEMINI_API_KEY: 'test-credential', GROQ_API_KEY: '' })) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  return generateChatResponse(message, [], {}, {
    aiFirst: true, skipLog: true, authenticatedUser: null, nowDate: now,
    mockConfig: { isEnabled: true }, mockContext: { nowIso: now.toISOString(), movies: [movie], rooms: [], cinemas: [] },
  });
}
