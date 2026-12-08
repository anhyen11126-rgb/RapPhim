import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INTENTS,
  classifySecurityThreat,
  computeTasteProfileFromBookings,
  buildNormalizedCinemaContext,
  generateChatResponse,
} from '../src/services/aiService.js';

const NOW = new Date('2026-12-05T10:00:00+07:00');
const MOVIE_ROMANCE_ID = '65f000000000000000000501';
const MOVIE_ACTION_T18_ID = '65f000000000000000000502';
const MOVIE_ACTION_P_ID = '65f000000000000000000503';
const SHOWTIME_1_ID = '65f000000000000000000601';
const SHOWTIME_2_ID = '65f000000000000000000602';
const SHOWTIME_3_ID = '65f000000000000000000603';
const USER_ID = '65f000000000000000000701';

const createMockContext = () => {
  const movies = [
    {
      _id: MOVIE_ROMANCE_ID,
      title: 'Mùa Thu Hà Nội',
      genre: 'Tình cảm, Lãng mạn',
      duration: 112,
      ageRating: 'P',
      status: 'NOW_SHOWING',
      releaseDate: new Date('2026-12-01T00:00:00+07:00'),
      description: 'Câu chuyện nhẹ nhàng về hai người bạn cũ gặp lại nhau vào một chiều thu.',
      posterUrl: '/posters/autumn.jpg',
    },
    {
      _id: MOVIE_ACTION_T18_ID,
      title: 'Chiến Binh Bóng Đêm',
      genre: 'Hành động, Giật gân',
      duration: 135,
      ageRating: 'T18',
      status: 'NOW_SHOWING',
      releaseDate: new Date('2026-12-01T00:00:00+07:00'),
      description: 'Một điệp viên kỳ cựu phải giải mã âm mưu ngầm trong thành phố không ngủ.',
      posterUrl: '/posters/night.jpg',
    },
    {
      _id: MOVIE_ACTION_P_ID,
      title: 'Biệt Đội Siêu Nhí',
      genre: 'Hành động, Hoạt hình',
      duration: 100,
      ageRating: 'P',
      status: 'NOW_SHOWING',
      releaseDate: new Date('2026-12-01T00:00:00+07:00'),
      description: 'Nhóm bạn nhỏ cùng nhau vượt qua thử thách để bảo vệ công viên thành phố.',
      posterUrl: '/posters/kids.jpg',
    },
  ];

  const showtimes = [
    {
      _id: SHOWTIME_1_ID,
      movieId: MOVIE_ROMANCE_ID,
      roomName: 'Phòng 01 - 2D',
      roomType: '2D Tiêu chuẩn',
      startTime: new Date('2026-12-05T14:00:00+07:00'),
      price: 85000,
      status: 'OPEN',
      availableSeats: 40,
    },
    {
      _id: SHOWTIME_2_ID,
      movieId: MOVIE_ACTION_T18_ID,
      roomName: 'Phòng 05 - IMAX Laser',
      roomType: 'IMAX Laser',
      startTime: new Date('2026-12-05T20:00:00+07:00'),
      price: 140000,
      status: 'OPEN',
      availableSeats: 35,
    },
    {
      _id: SHOWTIME_3_ID,
      movieId: MOVIE_ACTION_P_ID,
      roomName: 'Phòng 05 - IMAX Laser',
      roomType: 'IMAX Laser',
      startTime: new Date('2026-12-05T19:30:00+07:00'),
      price: 120000,
      status: 'OPEN',
      availableSeats: 50,
    },
  ];

  return buildNormalizedCinemaContext({ movies, showtimes, nowDate: NOW });
};

const createActionImaxEveningBookings = (count = 4) =>
  Array.from({ length: count }, (_, idx) => ({
    userId: USER_ID,
    bookingCode: `DVN-SECRET-${idx + 1}`,
    totalAmount: 280000,
    customerName: 'Nguyen Van A',
    customerEmail: 'secret@example.com',
    status: 'PAID',
    movieId: { genre: 'Hành động, Giật gân' },
    roomId: { roomType: 'IMAX Laser', name: 'Phòng 05 - IMAX Laser' },
    showtimeId: { startTime: new Date('2026-12-01T20:00:00+07:00') },
  }));

test('1. [3A Anti-Spoiler] Plot/synopsis queries use neutral Official description label, resolve pageContext (VI/unaccented/EN), no GEMINI_API_KEY needed', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    const ctx = createMockContext();
    const pageContext = { page: 'movie-detail', movieId: MOVIE_ACTION_T18_ID };

    const resVi = await generateChatResponse(
      'phim nay noi ve gi',
      [],
      { userName: 'Guest', userEmail: '' },
      { mockContext: ctx, pageContext, nowDate: NOW, skipLog: true }
    );
    assert.equal(resVi.intent, INTENTS.MOVIE_DETAIL);
    assert.match(resVi.reply, /Mô tả chính thức/i);
    assert.match(resVi.reply, /điệp viên kỳ cựu/i);
    assert.doesNotMatch(resVi.reply, /không spoil|spoiler-free/i);

    const resNoSpoil = await generateChatResponse(
      'tom tat no spoil',
      [],
      { userName: 'Guest', userEmail: '' },
      { mockContext: ctx, pageContext, nowDate: NOW, skipLog: true }
    );
    assert.equal(resNoSpoil.intent, INTENTS.MOVIE_DETAIL);
    assert.match(resNoSpoil.reply, /Mô tả chính thức/i);
    assert.doesNotMatch(resNoSpoil.reply, /không spoil|spoiler-free/i);

    const resEn = await generateChatResponse(
      'what is this movie about?',
      [],
      { userName: 'Guest', userEmail: '' },
      { mockContext: ctx, pageContext, nowDate: NOW, skipLog: true }
    );
    assert.equal(resEn.intent, INTENTS.MOVIE_DETAIL);
    assert.match(resEn.reply, /Official description/i);
    assert.doesNotMatch(resEn.reply, /spoiler-free/i);
  } finally {
    if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
  }
});

test('2. [3A Anti-Spoiler] Direct ending/spoiler request NEVER invokes Gemini even when GEMINI_API_KEY and customGeminiCaller are set', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'fake-test-key-for-guard-verification';
  let geminiCalled = false;

  try {
    const ctx = createMockContext();
    const pageContext = { page: 'movie-detail', movieId: MOVIE_ACTION_T18_ID };

    const res = await generateChatResponse(
      'kết phim này sao, cuối phim ai chết? spoil cho mình',
      [],
      { userName: 'Guest', userEmail: '' },
      {
        mockContext: ctx,
        pageContext,
        nowDate: NOW,
        skipLog: true,
        customGeminiCaller: async () => {
          geminiCalled = true;
          return 'Spoiled ending!';
        },
      }
    );

    assert.equal(geminiCalled, false, 'Gemini MUST NOT be invoked for spoiler/ending requests');
    assert.equal(res.intent, INTENTS.MOVIE_DETAIL);
    assert.match(res.reply, /Mô tả chính thức/i);
    assert.match(res.reply, /không lưu chi tiết cốt truyện/i);
  } finally {
    if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
    else delete process.env.GEMINI_API_KEY;
  }
});

test('3. [3B Taste Profile] Ranks MOVIE_RECOMMENDATION by >=3 PAID bookings, shows transparency ONLY when order changes, and preserves hard age filter', async () => {
  const ctx = createMockContext();
  const paidBookings = createActionImaxEveningBookings(4);

  // Logged-in user with Action/IMAX/Evening taste -> Action movies move ahead of Romance (#1 originally)
  const resRanked = await generateChatResponse(
    'gợi ý phim đang chiếu hay',
    [],
    { userName: 'Member', userEmail: 'member@example.com' },
    {
      mockContext: ctx,
      sessionContext: {tasteOptIn: true},
      mockAuthUser: { id: USER_ID, role: 'CUSTOMER' },
      mockPaidBookings: paidBookings,
      nowDate: NOW,
      skipLog: true,
    }
  );
  assert.equal(resRanked.intent, INTENTS.MOVIE_RECOMMENDATION);
  assert.match(resRanked.reply, /Dựa trên lịch sử đặt vé của bạn/i);
  assert.ok(
    resRanked.movieCards[0]?.title === 'Chiến Binh Bóng Đêm' ||
      resRanked.movieCards[0]?.title === 'Biệt Đội Siêu Nhí',
    'Action + IMAX + Evening movie should be ranked #1'
  );

  // Hard filter check (Condition 5): viewer age 10 MUST still exclude T18 Action movie even though it matches taste!
  const resKid = await generateChatResponse(
    'bé 10 tuổi nên xem phim gì?',
    [],
    { userName: 'Member', userEmail: 'member@example.com' },
    {
      mockContext: ctx,
      sessionContext: {tasteOptIn: true},
      mockAuthUser: { id: USER_ID, role: 'CUSTOMER' },
      mockPaidBookings: paidBookings,
      nowDate: NOW,
      skipLog: true,
    }
  );
  assert.equal(resKid.intent, INTENTS.MOVIE_RECOMMENDATION);
  assert.doesNotMatch(resKid.reply, /Chiến Binh Bóng Đêm/i);
  assert.match(resKid.reply, /Biệt Đội Siêu Nhí/i);

  // Condition 8: if preferred movie is already #1 (e.g. Romance user when Romance is already #1), do NOT show "Dựa trên lịch sử"
  const romanceBookings = Array.from({ length: 3 }, () => ({
    userId: USER_ID,
    status: 'PAID',
    movieId: { genre: 'Tình cảm' },
    roomId: { roomType: '2D Tiêu chuẩn', name: 'Phòng 01 - 2D' },
    showtimeId: { startTime: new Date('2026-12-01T14:00:00+07:00') },
  }));
  const resNoOrderChange = await generateChatResponse(
    'gợi ý phim đang chiếu hay',
    [],
    { userName: 'Member', userEmail: 'member@example.com' },
    {
      mockContext: ctx,
      sessionContext: {tasteOptIn: true},
      mockAuthUser: { id: USER_ID, role: 'CUSTOMER' },
      mockPaidBookings: romanceBookings,
      nowDate: NOW,
      skipLog: true,
    }
  );
  assert.equal(resNoOrderChange.movieCards[0]?.title, 'Mùa Thu Hà Nội');
  assert.doesNotMatch(resNoOrderChange.reply, /Dựa trên lịch sử đặt vé của bạn/i);
});

test('4. [3B Taste Profile] Legacy bookings missing fields are safely skipped, <3 usable bookings never claims to know taste, and no PII in summaryLabel', () => {
  const mixedBookings = [
    { status: 'PAID', movieId: null, roomId: null, showtimeId: null }, // legacy empty -> skip
    { status: 'PAID', movieId: { genre: 'Hành động' }, roomId: null, showtimeId: null }, // usable #1
    { status: 'PAID', movieId: { genre: 'Hành động' }, roomId: null, showtimeId: null }, // usable #2
    { status: 'CANCELLED', movieId: { genre: 'Hành động' }, roomId: { roomType: 'IMAX' }, showtimeId: { startTime: NOW } }, // not PAID -> skip
  ];

  const underThreshold = computeTasteProfileFromBookings(mixedBookings, 'vi');
  assert.equal(underThreshold.isReady, false);
  assert.equal(underThreshold.usableOrderCount, 2);
  assert.equal(underThreshold.summaryLabel, '');

  const validProfile = computeTasteProfileFromBookings(createActionImaxEveningBookings(3), 'vi');
  assert.equal(validProfile.isReady, true);
  assert.equal(validProfile.usableOrderCount, 3);
  assert.doesNotMatch(validProfile.summaryLabel, /DVN-SECRET|280000|Nguyen Van A|secret@example\.com/i);
});

test('5. [3B Taste Profile] Session opt-out and opt-in work cleanly and are NOT blocked by Prompt Injection guard', async () => {
  const ctx = createMockContext();
  const paidBookings = createActionImaxEveningBookings(4);

  // Must NOT trigger security guard
  assert.equal(classifySecurityThreat('đừng dùng lịch sử của mình'), null);

  const fresh = await generateChatResponse('gợi ý phim đang chiếu hay', [], {}, {
    mockContext: ctx, mockAuthUser: { id: USER_ID }, mockPaidBookings: paidBookings, nowDate: NOW, skipLog: true
  });
  assert.equal(fresh.movieCards[0]?.title, 'Mùa Thu Hà Nội');
  // Turn 1: Opt-out
  const optOut = await generateChatResponse(
    'đừng dùng lịch sử của mình',
    [],
    { userName: 'Member', userEmail: '' },
    {
      mockContext: ctx,
      mockAuthUser: { id: USER_ID, role: 'CUSTOMER' },
      mockPaidBookings: paidBookings,
      nowDate: NOW,
      skipLog: true,
    }
  );
  assert.equal(optOut.source, 'TASTE_PREFERENCE');
  assert.equal(optOut.sessionContext?.disableTasteProfile, true);

  // Turn 2: Recommend while opted out -> default order (Romance #1), no history note
  const recOff = await generateChatResponse(
    'gợi ý phim đang chiếu hay',
    [],
    { userName: 'Member', userEmail: '' },
    {
      mockContext: ctx,
      mockAuthUser: { id: USER_ID, role: 'CUSTOMER' },
      mockPaidBookings: paidBookings,
      sessionContext: optOut.sessionContext,
      nowDate: NOW,
      skipLog: true,
    }
  );
  assert.equal(recOff.movieCards[0]?.title, 'Mùa Thu Hà Nội');
  assert.doesNotMatch(recOff.reply, /Dựa trên lịch sử đặt vé của bạn/i);

  // Turn 3: Opt-in again
  const optIn = await generateChatResponse(
    'bật lại gợi ý theo lịch sử',
    [],
    { userName: 'Member', userEmail: '' },
    {
      mockContext: ctx,
      mockAuthUser: { id: USER_ID, role: 'CUSTOMER' },
      mockPaidBookings: paidBookings,
      sessionContext: recOff.sessionContext,
      nowDate: NOW,
      skipLog: true,
    }
  );
  assert.equal(optIn.source, 'TASTE_PREFERENCE');
  assert.equal(optIn.sessionContext?.disableTasteProfile, false);

  // Turn 4: Recommend after opt-in -> Taste ranking active again!
  const recOn = await generateChatResponse(
    'gợi ý phim đang chiếu hay',
    [],
    { userName: 'Member', userEmail: '' },
    {
      mockContext: ctx,
      mockAuthUser: { id: USER_ID, role: 'CUSTOMER' },
      mockPaidBookings: paidBookings,
      sessionContext: optIn.sessionContext,
      nowDate: NOW,
      skipLog: true,
    }
  );
  assert.match(recOn.reply, /Dựa trên lịch sử đặt vé của bạn/i);
});
