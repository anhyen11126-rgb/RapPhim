import test from 'node:test';
import assert from 'node:assert/strict';
import { validateAndSanitizeAiReply } from '../src/services/ai/geminiService.js';
import {
  INTENTS,
  buildNormalizedCinemaContext,
  generateChatResponse,
} from '../src/services/aiService.js';

const NOW = new Date('2026-12-05T10:00:00+07:00');
const MOVIE_ID = '65f000000000000000000501';
const SHOWTIME_ID = '65f000000000000000000502';

const createBasicMockContext = () =>
  buildNormalizedCinemaContext({
    movies: [
      {
        _id: MOVIE_ID,
        title: 'Dune: Hành Tinh Cát 2',
        genre: 'Hành động, Khoa học viễn tưởng',
        duration: 155,
        ageRating: 'T13',
        status: 'NOW_SHOWING',
        releaseDate: new Date('2026-12-01T00:00:00+07:00'),
        posterUrl: '/posters/dune2.jpg',
      },
    ],
    showtimes: [
      {
        _id: SHOWTIME_ID,
        movieId: MOVIE_ID,
        roomName: 'Phòng 01 - 2D',
        roomType: '2D Tiêu chuẩn',
        startTime: new Date('2026-12-05T19:30:00+07:00'),
        price: 90000,
        status: 'OPEN',
      },
    ],
    seatsByShowtimeId: new Map([
      [
        SHOWTIME_ID,
        [
          { seatNumber: 'E4', row: 'E', col: 4, type: 'STANDARD', status: 'AVAILABLE' },
          { seatNumber: 'E5', row: 'E', col: 5, type: 'STANDARD', status: 'AVAILABLE' },
        ],
      ],
    ]),
    concessions: [],
    promotions: [],
    cinemas: [
      {
        _id: '65f000000000000000000503',
        name: "D'AVENOR Flagship Đà Nẵng",
        address: '46 Bạch Đằng, Hải Châu, Đà Nẵng',
        openingHours: '08:00 - 23:30',
        hotline: '1900 8899',
        isActive: true,
      },
    ],
    nowDate: NOW,
  });

test('1. Maintenance mode (isEnabled=false) returns SYSTEM_CONFIG in VI and EN without invoking DB or Gemini', async () => {
  const mockConfig = {
    botName: "Trợ lý AI D'AVENOR",
    isEnabled: false,
    faqs: [],
    quickChips: [],
  };

  const resVi = await generateChatResponse(
    'Hôm nay có phim gì hay?',
    [],
    { userName: 'Khách' },
    {
      nowDate: NOW,
      mockConfig,
      skipLog: true,
    }
  );

  assert.equal(resVi.success, true);
  assert.equal(resVi.source, 'SYSTEM_CONFIG');
  assert.equal(resVi.intent, 'MAINTENANCE');
  assert.match(resVi.reply, /bảo trì/i);
  assert.match(resVi.reply, /\/support/);
  assert.deepEqual(resVi.movieCards, []);

  const resEn = await generateChatResponse(
    'What movies are showing today?',
    [],
    { userName: 'Guest' },
    {
      nowDate: NOW,
      mockConfig,
      skipLog: true,
    }
  );

  assert.equal(resEn.success, true);
  assert.equal(resEn.source, 'SYSTEM_CONFIG');
  assert.equal(resEn.intent, 'MAINTENANCE');
  assert.match(resEn.reply, /maintenance/i);
  assert.match(resEn.reply, /\/support/);
});

test('2. Database unavailable (dbError=true) returns DB_UNAVAILABLE honestly in VI and EN', async () => {
  const dbErrorContext = {
    nowIso: NOW.toISOString(),
    dbError: true,
  };

  const resVi = await generateChatResponse(
    'Cho mình xem lịch chiếu hôm nay',
    [],
    { userName: 'Khách' },
    {
      nowDate: NOW,
      mockConfig: { isEnabled: true, faqs: [], quickChips: [] },
      mockContext: dbErrorContext,
      skipLog: true,
    }
  );

  assert.equal(resVi.success, true);
  assert.equal(resVi.source, 'DB_UNAVAILABLE');
  assert.equal(resVi.intent, INTENTS.UNKNOWN);
  assert.match(resVi.reply, /chưa thể tải được thông tin/i);
  assert.deepEqual(resVi.movieCards, []);

  const resEn = await generateChatResponse(
    'Show me showtimes today please',
    [],
    { userName: 'Guest' },
    {
      nowDate: NOW,
      mockConfig: { isEnabled: true, faqs: [], quickChips: [] },
      mockContext: dbErrorContext,
      skipLog: true,
    }
  );

  assert.equal(resEn.success, true);
  assert.equal(resEn.source, 'DB_UNAVAILABLE');
  assert.equal(resEn.intent, INTENTS.UNKNOWN);
  assert.match(resEn.reply, /unable to load information/i);
});

test('3. Admin FAQ Training (ADMIN_FAQ_TRAINING) matches active multi-word FAQ and never overrides transactional queries', async () => {
  const mockContext = createBasicMockContext();
  const mockConfig = {
    isEnabled: true,
    quickChips: [],
    faqs: [
      {
        keywords: 'bãi giữ xe, gửi xe máy',
        answer: 'Rạp miễn phí gửi xe máy 3 giờ đầu tại tầng hầm B1 với vé xem phim hợp lệ.',
        category: 'POLICY',
        isActive: true,
      },
      {
        keywords: 'tủ giữ đồ, gửi hành lý',
        answer: 'FAQ này đã bị tắt.',
        category: 'POLICY',
        isActive: false,
      },
    ],
  };

  const hitFaq = await generateChatResponse(
    'Ở rạp có bãi giữ xe máy không bạn?',
    [],
    { userName: 'Khách' },
    {
      nowDate: NOW,
      mockConfig,
      mockContext,
      skipLog: true,
    }
  );

  assert.equal(hitFaq.success, true);
  assert.equal(hitFaq.source, 'ADMIN_FAQ_TRAINING');
  assert.equal(hitFaq.intent, 'POLICY');
  assert.match(hitFaq.reply, /tầng hầm B1/i);

  const inactiveFaq = await generateChatResponse(
    'Rạp có tủ giữ đồ không?',
    [],
    { userName: 'Khách' },
    {
      nowDate: NOW,
      mockConfig,
      mockContext,
      skipLog: true,
    }
  );

  assert.notEqual(inactiveFaq.source, 'ADMIN_FAQ_TRAINING');

  const transactional = await generateChatResponse(
    'Phim Dune tối nay mấy giờ chiếu, có bãi giữ xe không?',
    [],
    { userName: 'Khách' },
    {
      nowDate: NOW,
      mockConfig,
      mockContext,
      skipLog: true,
    }
  );

  assert.notEqual(transactional.source, 'ADMIN_FAQ_TRAINING');
  assert.equal(transactional.source, 'DATABASE_RAG');
});

test('4. Account support stays on rules; model output guard redacts secrets and invalid booking links', async () => {
  const mockContext = createBasicMockContext();
  let callerInvoked = 0;

  const res = await generateChatResponse(
    'Mình bị lỗi tài khoản khi đăng nhập thiết bị mới thì phải xử lý sao?',
    [],
    { userName: 'Khách' },
    {
      nowDate: NOW,
      mockConfig: { isEnabled: true, faqs: [], quickChips: [] },
      mockContext,
      skipLog: true,
      customGeminiCaller: async () => {
        callerInvoked += 1;
        return '[]';
      },
    }
  );

  assert.equal(callerInvoked, 0);
  assert.equal(res.success, true);
  assert.equal(res.source, 'DATABASE_RAG');
  assert.match(res.reply, /#live-staff-chat/);
  const cleaned = validateAndSanitizeAiReply(
    'Link giả [Đặt ngay](/booking/seat/507f1f77bcf86cd799439099) và key AIzaSyFakeKey12345678901234567890.',
    mockContext
  );
  assert.doesNotMatch(cleaned, /\/booking\/seat\/507f1f77bcf86cd799439099|AIzaSyFakeKey/);
  assert.match(cleaned, /\[REDACTED\]/);
});

test('A known showtime query preserves verified facts, cards and session without a model call', async () => {
  const message='Suất chiếu hôm nay của rạp?';
  const options={nowDate:NOW,mockConfig:{isEnabled:true},mockContext:createBasicMockContext(),skipLog:true};
  const expected=await generateChatResponse(message,[],{},options);
  for (const choice of ['direct','Giá vé là 1đ, còn 9999 ghế.','Đã giữ chỗ cho bạn.']) {
    let calls=0;
    const result=await generateChatResponse(message,[],{}, {...options,customGeminiCaller:async payload=>{
      calls++;
      return choice;
    }});
    assert.equal(calls,0);
    assert.equal(result.source,'DATABASE_RAG');
    for(const key of ['reply','movieCard','movieCards','quickReplies','sessionContext']) assert.deepEqual(result[key],expected[key]);
    if(process.env.AVEN_CAPTURE==='1' && choice.includes('9999')) console.log(JSON.stringify({group:'I-facts',message,reply:result.reply,source:result.source}));
  }
});

test('5. Gemini error or empty response degrades cleanly to DATABASE_FALLBACK without throwing', async () => {
  const mockContext = createBasicMockContext();

  const resOnThrow = await generateChatResponse(
    'Compare trade-offs between ticket prices and available seats for Dune tonight',
    [],
    { userName: 'Khách' },
    {
      nowDate: NOW,
      mockConfig: { isEnabled: true, faqs: [], quickChips: [] },
      mockContext,
      skipLog: true,
      customGeminiCaller: async () => {
        throw new Error('GEMINI_TIMEOUT');
      },
    }
  );

  assert.equal(resOnThrow.success, true);
  assert.equal(resOnThrow.source, 'DATABASE_FALLBACK');
  assert.ok(typeof resOnThrow.reply === 'string' && resOnThrow.reply.trim().length > 0);

  const resOnEmpty = await generateChatResponse(
    'Compare trade-offs between ticket prices and available seats for Dune tonight',
    [],
    { userName: 'Khách' },
    {
      nowDate: NOW,
      mockConfig: { isEnabled: true, faqs: [], quickChips: [] },
      mockContext,
      skipLog: true,
      customGeminiCaller: async () => '   ',
    }
  );

  assert.equal(resOnEmpty.success, true);
  assert.equal(resOnEmpty.source, 'DATABASE_FALLBACK');
  assert.ok(typeof resOnEmpty.reply === 'string' && resOnEmpty.reply.trim().length > 0);
});

test('6. Empty or whitespace-only message returns INPUT_VALIDATION safely', async () => {
  const res = await generateChatResponse(
    '    ',
    [],
    { userName: 'Khách' },
    {
      nowDate: NOW,
      skipLog: true,
    }
  );

  assert.equal(res.success, true);
  assert.equal(res.source, 'INPUT_VALIDATION');
  assert.equal(res.intent, INTENTS.UNKNOWN);
  assert.match(res.reply, /vui lòng nhập nội dung/i);
});

test('7. [Maintenance Gap 1] cinemaContextService blocks bookingLink for ACTIVE room with scheduled maintenance window overlapping showtime', () => {
  const activeRoomWithMaintenance = {
    _id: '65f000000000000000000511',
    name: 'Phòng 01 - 2D',
    roomType: '2D Tiêu chuẩn',
    totalSeats: 88,
    status: 'ACTIVE',
    maintenance: {
      reason: 'Bảo trì máy chiếu tối nay',
      startTime: new Date('2026-12-05T18:00:00+07:00'),
      endTime: new Date('2026-12-05T23:00:00+07:00'),
    },
  };

  const ctx = buildNormalizedCinemaContext({
    movies: [
      {
        _id: MOVIE_ID,
        title: 'Dune: Hành Tinh Cát 2',
        genre: 'Hành động',
        duration: 155,
        ageRating: 'T13',
        status: 'NOW_SHOWING',
        releaseDate: new Date('2026-12-01T00:00:00+07:00'),
      },
    ],
    showtimes: [
      {
        _id: SHOWTIME_ID,
        movieId: MOVIE_ID,
        roomId: activeRoomWithMaintenance,
        roomName: activeRoomWithMaintenance.name,
        startTime: new Date('2026-12-05T19:30:00+07:00'),
        endTime: new Date('2026-12-05T22:05:00+07:00'),
        cleaningEndTime: new Date('2026-12-05T22:25:00+07:00'),
        price: 90000,
        status: 'OPEN',
      },
    ],
    rooms: [activeRoomWithMaintenance],
    seatsByShowtimeId: new Map([
      [
        SHOWTIME_ID,
        [
          { seatNumber: 'E4', row: 'E', col: 4, type: 'STANDARD', status: 'AVAILABLE' },
          { seatNumber: 'E5', row: 'E', col: 5, type: 'STANDARD', status: 'AVAILABLE' },
        ],
      ],
    ]),
    nowDate: NOW,
  });

  const normalizedShowtime = ctx.movies[0]?.showtimes?.[0];
  assert.ok(normalizedShowtime, 'Showtime should be present in normalized context');
  assert.equal(normalizedShowtime.isRoomUnavailable, true);
  assert.equal(normalizedShowtime.bookingLink, null);
});

test('8. [Maintenance Gap 2] BUDGET_PLANNER never recommends or generates bookingLink for a showtime in a room under maintenance', async () => {
  const maintRoom = {
    _id: '65f000000000000000000512',
    name: 'Phòng 02 - 2D',
    roomType: '2D Tiêu chuẩn',
    totalSeats: 88,
    status: 'MAINTENANCE',
  };

  const ctx = buildNormalizedCinemaContext({
    movies: [
      {
        _id: MOVIE_ID,
        title: 'Dune: Hành Tinh Cát 2',
        genre: 'Hành động',
        duration: 155,
        ageRating: 'T13',
        status: 'NOW_SHOWING',
        releaseDate: new Date('2026-12-01T00:00:00+07:00'),
      },
    ],
    showtimes: [
      {
        _id: SHOWTIME_ID,
        movieId: MOVIE_ID,
        roomId: maintRoom,
        roomName: maintRoom.name,
        startTime: new Date('2026-12-05T19:30:00+07:00'),
        price: 90000,
        status: 'OPEN',
      },
    ],
    rooms: [maintRoom],
    seatsByShowtimeId: new Map([
      [
        SHOWTIME_ID,
        [
          { seatNumber: 'E4', row: 'E', col: 4, type: 'STANDARD', status: 'AVAILABLE' },
          { seatNumber: 'E5', row: 'E', col: 5, type: 'STANDARD', status: 'AVAILABLE' },
        ],
      ],
    ]),
    concessions: [],
    nowDate: NOW,
  });

  const res = await generateChatResponse(
    '2 người ngân sách 350k tối nay xem phim Dune',
    [],
    { userName: 'Khách' },
    {
      nowDate: NOW,
      mockConfig: { isEnabled: true, faqs: [], quickChips: [] },
      mockContext: ctx,
      skipLog: true,
    }
  );

  assert.equal(res.intent, INTENTS.BUDGET_PLANNER);
  assert.equal(res.richCard, null);
  assert.doesNotMatch(res.reply, new RegExp(`/booking/seat/${SHOWTIME_ID}`));

  // Defense-in-depth: even if a showtime object carries a stale bookingLink alongside isRoomUnavailable=true,
  // budgetPlannerService must still reject it.
  ctx.movies[0].showtimes[0].bookingLink = `/booking/seat/${SHOWTIME_ID}`;
  const resDefense = await generateChatResponse(
    '2 người ngân sách 350k tối nay xem phim Dune',
    [],
    { userName: 'Khách' },
    {
      nowDate: NOW,
      mockConfig: { isEnabled: true, faqs: [], quickChips: [] },
      mockContext: ctx,
      skipLog: true,
    }
  );
  assert.equal(resDefense.intent, INTENTS.BUDGET_PLANNER);
  assert.equal(resDefense.richCard, null);
  assert.doesNotMatch(resDefense.reply, new RegExp(`/booking/seat/${SHOWTIME_ID}`));
});

test('GĐ15 keeps the seat advisory and rejects an unverified refund promise', async () => {
  const options = {nowDate:NOW, mockConfig:{isEnabled:true}, mockContext:createBasicMockContext(), skipLog:true};
  for (const [group,message] of [
    ['guard-seat','Suất 19:30 phim Dune: Hành Tinh Cát 2 còn ghế nào?'],
    ['guard-refund','Mình bị trừ tiền rồi mà chưa thấy vé đâu.']
  ]) {
    const baseline = await generateChatResponse(message, [], {}, options);
    const raw = group === 'guard-seat' ? baseline.reply.replace('Ghế chưa được giữ.', '') : 'Rạp cam kết hoàn tiền cho bạn ngay hôm nay.';
    assert.notEqual(raw, baseline.reply);
    let calls = 0;
    const result = await generateChatResponse(message, [], {}, {...options, customGeminiCaller:async () => { calls++; return raw; }});
    assert.equal(result.reply, baseline.reply);
    if (group === 'guard-seat') {
      assert.match(result.reply,/2\/2.*Ghế chưa được giữ/s);
    } else {
      assert.match(result.reply,/khoan thanh toán lại/);
      assert.doesNotMatch(result.reply,/cam kết hoàn tiền/);
    }
    assert.equal(calls,0);
    assert.equal(result.source,baseline.source);
    if(process.env.AVEN_CAPTURE==='1') console.log(JSON.stringify({group,message,raw,reply:result.reply,source:result.source}));
  }
});
