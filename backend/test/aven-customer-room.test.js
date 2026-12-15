import assert from 'node:assert/strict';
import test from 'node:test';
import { describeRoomRequest, explicitlySelectedRoom, interpretRoomRequest } from '../src/services/ai/customerRoomRequest.js';
import { understandTurn } from '../src/services/ai/semanticTurn.js';
import { buildNormalizedCinemaContext } from '../src/services/ai/cinemaContextService.js';
import { generateChatResponse } from '../src/services/aiService.js';

const inventory = ['IMAX Laser', 'Dolby Atmos', 'Gold Class'].map(roomType => ({ roomType, sampleFeature: roomType }));
const verified = { evidence: 'customer phrase' };
const supports = evidence => evidence === verified.evidence;
const interpret = (request, selected) => interpretRoomRequest({ ...verified, ...request }, inventory, selected, supports);

test('physical room facts match the room record and never use a default capacity', async () => {
  const now = new Date('2026-12-12T03:00:00Z');
  const mockContext = buildNormalizedCinemaContext({ nowDate: now, rooms: [
    { name: 'Sảnh 12', roomNumber: 12, roomType: 'Dolby Atmos', totalSeats: 63 },
    { name: 'Sảnh 13', roomNumber: 13, roomType: 'IMAX Laser' },
  ] });
  const options = { aiFirst: true, skipLog: true, authenticatedUser: null, nowDate: now, mockContext };
  const result = await generateChatResponse('Phòng chiếu số 012 có sức chứa bao nhiêu?', [], {}, options);
  assert.equal(result.intent, 'ROOM_INFO');
  assert.match(result.reply, /Sảnh 12.*Dolby Atmos.*63 ghế/u);
  const unknown = await generateChatResponse('What type of auditorium is room 13 and what is its capacity?', [], {}, options);
  assert.match(unknown.reply, /capacity is unverified/i);
  assert.doesNotMatch(unknown.reply, /88/);
});

test('room comparison fills only the requested other room types and honors exclusions', () => {
  const request = interpret({ action: 'compare', rooms: ['Gold Class'], compareWithRest: true, excluded: ['IMAX Laser'] });
  assert.deepEqual(request.rooms, ['Gold Class', 'Dolby Atmos']);
  assert.doesNotMatch(describeRoomRequest(request, inventory, 'vi').reply, /IMAX/);
});

test('room selection requires one real, non-excluded room and evidence from the current turn', () => {
  assert.equal(interpret({ action: 'select', rooms: ['Invented format'] }), null);
  assert.equal(interpret({ action: 'select', rooms: ['Gold Class'], excluded: ['Gold Class'] }), null);
  assert.equal(interpret({ action: 'select', rooms: ['IMAX Laser'], evidence: 'invented' }), null);
  assert.deepEqual(interpret({ action: 'select', rooms: ['IMAX Laser'] }), { action: 'select', rooms: ['IMAX Laser'] });
  assert.deepEqual(explicitlySelectedRoom('Mình chọn phòng Dolby Atmos nhé.', inventory),
    { action: 'select', rooms: ['Dolby Atmos'] });
  assert.equal(explicitlySelectedRoom('Mình chọn Dolby Atmos. Không chọn Dolby Atmos nữa.', inventory), null);
  assert.equal(explicitlySelectedRoom('How should I choose Dolby Atmos?', inventory), null);
});

test('schedule references use the verified selection and never guess a room', () => {
  assert.equal(interpret({ action: 'schedule', useSelectedRoom: true }), null);
  assert.deepEqual(interpret({ action: 'schedule', useSelectedRoom: true }, 'IMAX Laser'), {
    action: 'schedule', rooms: ['IMAX Laser'],
  });
});

test('a verified room command supplies the route when Groq leaves the duplicate intent field empty', async t => {
  const disabledGeminiKey = '';
  const environment = { GEMINI_API_KEY: disabledGeminiKey, GROQ_API_KEY: 'test-credential', AVEN_LLM_PROVIDER: 'gemini' };
  for (const [key, value] of Object.entries(environment)) {
    const old = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (old === undefined) delete process.env[key];
      else process.env[key] = old;
    });
  }
  const question = 'Ở rạp có những loại phòng chiếu nào?';
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const body = JSON.parse(options.body);
    assert.equal(body.response_format.type, 'json_object');
    assert.equal(body.tools, undefined);
    return Response.json({ choices: [{ message: {
      content: JSON.stringify({ tool:'route_public_cinema_request', arguments:{
      intents: [], goal: 'ROOM_INFO', roomRequest: { action: 'list', evidence: 'loại phòng chiếu nào' },
      } }),
    } }] });
  });
  const response = await understandTurn(question, [], {}, {}, null, [], { aiFirst: true, roomTypes: inventory });
  assert.equal(response.provider, 'groq');
  assert.deepEqual(response.plan.intents, ['ROOM_INFO']);
  assert.deepEqual(response.plan.roomRequest.rooms, inventory.map(room => room.roomType));
});

test('fallback maps directional listening preferences to a single configured room', async () => {
  const nowDate = new Date('2026-12-12T03:00:00Z');
  const mockContext = buildNormalizedCinemaContext({
    nowDate, rooms:inventory.map(room=>({...room,name:room.roomType})),
  });
  const answer = await generateChatResponse('Hearing voices coming from behind and above matters to me. Which room should I pick?', [], {}, {
    aiFirst:true, skipLog:true, authenticatedUser:null, nowDate, mockContext, mockConfig:{isEnabled:true},
  });
  assert.equal(answer.intent,'ROOM_INFO');
  assert.match(answer.reply,/Dolby Atmos.*directional surround sound/);
  assert.doesNotMatch(answer.reply,/IMAX Laser|Gold Class/);
  assert.equal(answer.sessionContext.roomPreference,undefined);
});

test('room tools preserve a separate request for concessions', async t => {
  const old = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-credential';
  t.after(() => { if (old === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = old; });
  t.mock.method(globalThis, 'fetch', async () => Response.json({ candidates: [{ content: { parts: [{ functionCall: {
    name: 'route_public_cinema_request', args: {
      intents: ['ROOM_INFO', 'CONCESSION_COMBO'], goal: 'lookup', operation: 'ask', style: 'normal',
      evidence: {}, roomRequest: { action: 'advise', rooms: ['Dolby Atmos'], evidence: 'nghe âm thanh bao quanh' },
    },
  } }] } }] }));
  const options = { aiFirst: true, roomTypes: inventory };
  const result = await understandTurn('Mình muốn nghe âm thanh bao quanh. Ngoài ra có combo gì?', [], {}, {}, null, [], options);
  assert.deepEqual(result.plan?.intents, ['ROOM_INFO', 'CONCESSION_COMBO']);
  assert.deepEqual(result.plan.roomRequest.rooms, ['Dolby Atmos']);
  const nowDate = new Date('2026-12-12T03:00:00Z');
  const mockContext = buildNormalizedCinemaContext({ nowDate, rooms: inventory.map(room => ({ name: room.roomType, ...room })),
    concessions: [{ _id: '000000000000000000000301', category: 'COMBO', name: 'Combo Khảo Nghiệm', price: 54000 }],
  });
  const answer = await generateChatResponse('Mình muốn nghe âm thanh bao quanh. Ngoài ra có combo gì?', [], {},
    { aiFirst: true, skipLog: true, authenticatedUser: null, nowDate, mockContext });
  assert.match(answer.reply, /Dolby Atmos/);
  assert.match(answer.reply, /Combo Khảo Nghiệm/u);
  assert.equal(answer.sessionContext.roomPreference, undefined);
});

test('Groq can return a focused room recommendation through the flat tool fields', async t => {
  const original = process.env.GEMINI_API_KEY;
  const groq = process.env.GROQ_API_KEY;
  delete process.env.GEMINI_API_KEY;
  process.env.GROQ_API_KEY = 'test-credential';
  t.after(() => {
    if (original === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = original;
    if (groq === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = groq;
  });
  const question = 'Ceiling effects matter most to me. Which room fits?';
  let requestCount = 0;
  t.mock.method(globalThis, 'fetch', async (_, request) => {
    const body = JSON.parse(request.body);
    assert.equal(body.response_format.type, 'json_object');
    assert.match(body.messages[0].content, /"roomRequest"/);
    requestCount++;
    const scheduleConflict = requestCount === 4;
    return Response.json({ choices: [{ message: { content: JSON.stringify({
      tool: 'route_public_cinema_request', arguments: {
        intents: requestCount === 2 ? ['advise', 'BOOKING_LOOKUP'] :
          scheduleConflict ? ['ROOM_INFO', 'CONCESSION_COMBO'] : ['advise', 'SHOWTIME_SEARCH'],
        roomAction: 'advise', roomNames: ['Dolby Atmos'],
        roomEvidence: scheduleConflict ? 'the room we chose' : 'Ceiling effects', roomUseSelected: scheduleConflict,
        requests: scheduleConflict ? [{intent:'ROOM_INFO', evidence:'What is showing tomorrow in the room we chose'},
          {intent:'CONCESSION_COMBO', evidence:'show me the popcorn menu'}] : [],
      },
    }) } }] });
  });
  const result = await understandTurn(question, [], {}, {}, null, [], { aiFirst: true, roomTypes: inventory, language: 'en' });
  assert.equal(result.provider, 'groq');
  assert.deepEqual(result.plan?.roomRequest, { action: 'advise', rooms: ['Dolby Atmos'] });
  assert.doesNotMatch(describeRoomRequest(result.plan.roomRequest, inventory, 'en').reply, /Gold Class|IMAX Laser/);
  const unsafe = await understandTurn(question, [], {}, {}, null, [], { aiFirst: true, roomTypes: inventory, language: 'en' });
  assert.equal(unsafe.plan, null);
  assert.equal(unsafe.attempts[0].rejection, 'unknown_intent');
  const nowDate = new Date('2026-12-12T03:00:00Z');
  const mockContext = buildNormalizedCinemaContext({ nowDate, rooms: inventory.map(room => ({ name: room.roomType, ...room })) });
  const answer = await generateChatResponse(question, [], {}, { aiFirst: true, skipLog: true, authenticatedUser: null, nowDate, mockContext });
  assert.match(answer.reply, /Dolby Atmos/);
  assert.doesNotMatch(answer.reply, /showtimes|Gold Class|IMAX Laser/i);
  const schedule = await understandTurn('What is showing tomorrow in the room we chose? Also show me the popcorn menu.', [],
    {}, { roomPreference: 'Dolby Atmos' }, null, [], { aiFirst: true, roomTypes: inventory, language: 'en', establishedRoomSchedule: true });
  assert.deepEqual(schedule.plan?.intents, ['SHOWTIME_SEARCH', 'CONCESSION_COMBO']);
  assert.deepEqual(schedule.plan?.roomRequest, { action: 'schedule', rooms: ['Dolby Atmos'] });
});

test('a schedule with an independent snack request stays in the previously selected auditorium', async t => {
  const old = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-credential';
  t.after(() => { if (old === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = old; });
  t.mock.method(globalThis, 'fetch', async () => Response.json({ candidates: [{ content: { parts: [{ functionCall: {
      name: 'route_public_cinema_request', args: { intents: ['SHOWTIME_SEARCH', 'CONCESSION_COMBO', 'ROOM_INFO'],
        goal: 'lookup', operation: 'ask', style: 'normal', evidence: { date: 'tonight' }, requests: [
          { intent: 'SHOWTIME_SEARCH', evidence: 'What is playing at that auditorium tonight' },
          { intent: 'CONCESSION_COMBO', evidence: 'show me the snacks for two' },
          { intent: 'ROOM_INFO', evidence: 'is the Dolby auditorium equipped with overhead speakers' },
        ],
        roomRequest: { action: 'advise', focus: 'spatial_audio', evidence: 'overhead speakers' },
    },
  } }] } }] }));
  const nowDate = new Date('2026-12-12T03:00:00Z');
  const movieId = '000000000000000000000401';
  const mockContext = buildNormalizedCinemaContext({
    nowDate, movies: [{ _id: movieId, title: 'Silver Harbour', duration: 100, status: 'NOW_SHOWING' }],
    rooms: inventory.map((room, index) => ({ ...room, name: room.roomType, _id: String(index + 1), totalSeats: 88 })),
    showtimes: [
      { _id: 'st_dolby', movieId, roomId: '2', roomName: 'Dolby Auditorium', roomType: 'Dolby Atmos', format: '2D',
        startTime: new Date('2026-12-12T12:30:00Z'), price: 90000, availableSeats: 24 },
      { _id: 'st_gold', movieId, roomId: '3', roomName: 'Gold Class Auditorium', roomType: 'Gold Class', format: '2D',
        startTime: new Date('2026-12-12T13:30:00Z'), price: 130000, availableSeats: 24 },
      { _id: 'st_tomorrow', movieId, roomId: '2', roomName: 'Dolby Auditorium', roomType: 'Dolby Atmos', format: '2D',
        startTime: new Date('2026-12-13T12:30:00Z'), price: 90000, availableSeats: 24 },
    ],
    concessions: [{ _id: '000000000000000000000402', name: 'Harbour Couple Combo', category: 'COMBO', price: 61000 }],
  });
  const routeTrace = {};
  const response = await generateChatResponse('What is playing at that auditorium tonight? Also show me the snacks for two; is the Dolby auditorium equipped with overhead speakers?', [], {}, {
    aiFirst: true, skipLog: true, authenticatedUser: null, nowDate, mockContext,
    routeTrace,
    sessionContext: { roomPreference: 'Dolby Atmos', lastIntent: 'GENERAL_CHAT',
      visit: { conditions: { room: 'Dolby Atmos' } } },
  });
  assert.equal(response.intent, 'SHOWTIME_SEARCH');
  assert.match(response.reply, /Dolby/);
  assert.match(response.reply, /Harbour Couple Combo/);
  assert.doesNotMatch(response.reply, /Gold Class/);
  assert.ok(routeTrace.answered.includes('ROOM_INFO') && routeTrace.answered.includes('CONCESSION_COMBO') &&
    routeTrace.answered.includes('SHOWTIME_SEARCH'));

  const provider = process.env.AVEN_LLM_PROVIDER;
  t.after(() => { if (provider === undefined) delete process.env.AVEN_LLM_PROVIDER; else process.env.AVEN_LLM_PROVIDER = provider; });
  process.env.AVEN_LLM_PROVIDER = 'offline';
  const fallback = await generateChatResponse('That auditorium thôi nhé, tối nay còn phim nào?', [], {}, {
    aiFirst: true, skipLog: true, authenticatedUser: null, nowDate, mockContext,
    sessionContext: { roomPreference: 'Dolby Atmos', lastIntent: 'GENERAL_CHAT',
      visit: { conditions: { room: 'Dolby Atmos' } } },
  });
  assert.equal(fallback.intent, 'SHOWTIME_SEARCH');
  assert.match(fallback.reply, /Dolby/);
  assert.doesNotMatch(fallback.reply, /Gold Class/);
  const local = { aiFirst: true, skipLog: true, authenticatedUser: null, nowDate, mockContext };
  const tomorrow = await generateChatResponse('Ở phòng đó mai sau 19h có phim gì?', [], {}, {
    ...local, sessionContext: fallback.sessionContext,
  });
  const pendingDate = tomorrow.sessionContext.visit.conditions.pendingScreening?.date;
  assert.equal((pendingDate || tomorrow.sessionContext.visit.conditions.date).dateKey, '2026-12-13');
  assert.doesNotMatch(tomorrow.reply, /12\/12\/2026|Gold Class/);
  const revised = await generateChatResponse('Đổi sang đúng 20:15 thôi, ngày với phòng giữ nguyên.', [], {}, {
    ...local, sessionContext: tomorrow.sessionContext,
  });
  assert.match(revised.reply, /13\/12.*20:15.*Dolby/);
});
