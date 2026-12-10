import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';

import aiRoutes from '../src/routes/aiRoutes.js';
import bookingRoutes from '../src/routes/bookingRoutes.js';
import AdminUser from '../src/models/AdminUser.js';
import Booking from '../src/models/Booking.js';
import Cinema from '../src/models/Cinema.js';
import Movie from '../src/models/Movie.js';
import Room from '../src/models/Room.js';
import Showtime from '../src/models/Showtime.js';
import ShowtimeSeat from '../src/models/ShowtimeSeat.js';
import User from '../src/models/User.js';
import { buildStandard88SeatTemplates } from '../src/utils/roomLayoutConfig.js';
import { generateChatResponse, createVNDate, INTENTS } from '../src/services/aiService.js';

let mongo;
let server;
let baseUrl;
let userA;
let userB;
let cinema;
let roomImax;
let roomDolby;
let roomGold;
let movie1;
let movie2;
let movie3;
let st1;
let st2;
let stWeekend;
let stNextWeek;

const modulePath = process.env.DAVENOR_TEST_MONGO_MODULE || 'mongodb-memory-server';

function signToken(account) {
  return jwt.sign({ id: String(account._id), email: account.email, name: account.name }, process.env.JWT_SECRET, {
    expiresIn: '1h',
  });
}

async function httpJson(path, { account = null, method = 'GET', body = null } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (account) headers.authorization = `Bearer ${signToken(account)}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return {
    status: res.status,
    data: text ? JSON.parse(text) : null,
  };
}

before(async () => {
  process.env.PAYMENT_MODE = 'simulated';
  process.env.BOOKING_SIMULATION_ENABLED = 'true';
  process.env.JWT_SECRET = 'isolated-chatbot-sync-secret';
  delete process.env.GEMINI_API_KEY;

  const { MongoMemoryReplSet } = createRequire(import.meta.url)(modulePath);
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri('davenor_chatbot_sync_test'), { monitorCommands: true });
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));

  const passwordHash = await bcrypt.hash('pass1234', 4);
  [userA, userB] = await User.create([
    { name: 'Khách Hàng A', email: 'customera@test.local', phone: '0901111111', password: passwordHash },
    { name: 'Khách Hàng B', email: 'customerb@test.local', phone: '0902222222', password: passwordHash },
  ]);
  await AdminUser.create({ name: 'Admin', email: 'admin@test.local', password: passwordHash });

  cinema = await Cinema.create({
    name: "D'AVENOR Thanh Khê Plaza",
    address: '295 Điện Biên Phủ, Thanh Khê, Đà Nẵng',
    city: 'Đà Nẵng',
    district: 'Thanh Khê',
    openingHours: '08:00 - 02:00 sáng',
    hotline: '1900 8899',
    tags: ['IMAX Laser', 'Dolby Atmos', 'Gold Class'],
    isFlagship: true,
  });

  [roomImax, roomDolby, roomGold] = await Room.create([
    {
      cinemaId: cinema._id,
      roomNumber: 1,
      name: 'Phòng 01 - IMAX Laser',
      roomType: 'IMAX Laser',
      formatFeature: 'Màn hình cong Laser 4K • Âm thanh IMAX',
      totalSeats: 88,
      status: 'ACTIVE',
    },
    {
      cinemaId: cinema._id,
      roomNumber: 4,
      name: 'Phòng 04 - Dolby Atmos',
      roomType: 'Dolby Atmos',
      formatFeature: 'Âm thanh vòm 360° Dolby Atmos',
      totalSeats: 88,
      status: 'ACTIVE',
    },
    {
      cinemaId: cinema._id,
      roomNumber: 7,
      name: 'Phòng 07 - Gold Class',
      roomType: 'Gold Class',
      formatFeature: 'Ghế da Recliner cao cấp',
      totalSeats: 88,
      status: 'ACTIVE',
    },
  ]);

  const now = new Date();
  const pastRelease = new Date(now.getTime() - 2 * 24 * 3600000);

  [movie1, movie2, movie3] = await Movie.create([
    {
      title: 'Dune: Hành Tinh Cát – Phần 2',
      genre: 'Hành động, Viễn tưởng',
      duration: 166,
      ageRating: 'T16',
      status: 'NOW_SHOWING',
      releaseDate: pastRelease,
      posterUrl: '/dune2.jpg',
      description: 'Hành trình bảo vệ hành tinh Arrakis.',
    },
    {
      title: 'Mai',
      genre: 'Tâm lý, Tình cảm',
      duration: 131,
      ageRating: 'T18',
      status: 'NOW_SHOWING',
      releaseDate: pastRelease,
      posterUrl: '/mai.jpg',
      description: 'Câu chuyện tình cảm tâm lý sâu sắc của người phụ nữ tên Mai.',
    },
    {
      title: 'Hành Trình Ngắn',
      genre: 'Hoạt hình, Gia đình',
      duration: 95,
      ageRating: 'P',
      status: 'NOW_SHOWING',
      releaseDate: pastRelease,
      posterUrl: '/short.jpg',
      description: 'Bộ phim gia đình nhẹ nhàng dưới 100 phút.',
    },
  ]);

  // Đặt giờ chiếu trong ngày hôm nay (sau hiện tại ít nhất 3 tiếng để chưa chiếu nhưng trong cửa sổ 72h)
  const slot1Time = new Date(now.getTime() + 4 * 3600000);
  const slot2Time = new Date(now.getTime() + 5 * 3600000);
  const weekendTime = new Date(now.getTime() + 48 * 3600000);
  const nextWeekTime = new Date(now.getTime() + 8 * 24 * 3600000);

  [st1, st2, stWeekend, stNextWeek] = await Showtime.create([
    {
      movieId: movie1._id,
      cinemaId: cinema._id,
      roomId: roomImax._id,
      roomName: roomImax.name,
      formatFeature: 'IMAX Laser',
      startTime: slot1Time,
      price: 150000,
    },
    {
      movieId: movie2._id,
      cinemaId: cinema._id,
      roomId: roomDolby._id,
      roomName: roomDolby.name,
      formatFeature: 'Dolby Atmos',
      startTime: slot2Time,
      price: 105000,
    },
    {
      movieId: movie2._id,
      cinemaId: cinema._id,
      roomId: roomGold._id,
      roomName: roomGold.name,
      formatFeature: 'Gold Class',
      startTime: weekendTime,
      price: 210000,
    },
    {
      movieId: movie3._id,
      cinemaId: cinema._id,
      roomId: roomDolby._id,
      roomName: roomDolby.name,
      formatFeature: 'Dolby Atmos',
      startTime: nextWeekTime,
      price: 95000,
    },
  ]);

  const templates = buildStandard88SeatTemplates();
  for (const st of [st1, st2, stWeekend, stNextWeek]) {
    await ShowtimeSeat.insertMany(
      templates.map((t) => ({
        showtimeId: st._id,
        roomId: st.roomId,
        seatNumber: t.seatNumber,
        row: t.row,
        col: t.col,
        type: t.type,
        status: 'AVAILABLE',
      }))
    );
  }

  const app = express();
  app.use(express.json());
  app.use('/api/bookings', bookingRoutes);
  app.use('/api/ai', aiRoutes);
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
  if (mongoose.connection.readyState) await mongoose.disconnect();
  if (mongo) await mongo.stop();
});

test('Section 6: Real DB booking by Customer A syncs immediately to independent Customer B chatbot session & blocks double booking', async t => {
  // 1. Customer A books A05 & A06 for st1 (Dune)
  const checkoutA = await httpJson('/api/bookings/checkout', {
    account: userA,
    method: 'POST',
    body: {
      showtimeId: String(st1._id),
      seatNumbers: ['A05', 'A06'],
      customerName: userA.name,
      customerPhone: userA.phone,
      paymentMethod: 'MOMO',
    },
  });
  assert.equal(checkoutA.status, 201, `Booking A failed: ${JSON.stringify(checkoutA.data)}`);
  assert.ok(checkoutA.data.booking?.bookingCode);

  // 2. Verify DB directly
  const savedSeats = await ShowtimeSeat.find({
    showtimeId: st1._id,
    seatNumber: { $in: ['A5', 'A6'] },
  }).lean();
  assert.equal(savedSeats.length, 2);
  assert.ok(savedSeats.every((s) => s.status === 'BOOKED'));

  const layoutReads = [];
  const recordLayout = ({ command }) => {
    if (command.find === ShowtimeSeat.collection.name && command.projection?.seatNumber) {
      const filter = command.filter.showtimeId;
      layoutReads.push((filter?.$in || [filter]).map(String));
    }
  };
  const mongoClient = mongoose.connection.getClient();
  mongoClient.on('commandStarted', recordLayout);
  t.after(() => mongoClient.off('commandStarted', recordLayout));
  const list = await httpJson('/api/ai/chat', {
    account: userB, method: 'POST', body: { message: 'Dune có suất chiếu nào?' },
  });
  assert.equal(list.status, 200);
  assert.deepEqual(layoutReads, []);

  // 3. Customer B opens an independent chatbot session (no shared history/sessionContext)
  const chatBVi = await httpJson('/api/ai/chat', {
    account: userB,
    method: 'POST',
    body: {
      message: 'Phim Dune còn ghế A05 và A06 không?',
      history: [],
      sessionContext: null,
    },
  });
  assert.equal(chatBVi.status, 200);
  assert.equal(chatBVi.data.intent, INTENTS.SEAT_AVAILABILITY);
  assert.match(chatBVi.data.reply, /A5,\s*A6/);
  assert.match(chatBVi.data.reply, /không còn khả dụng/i);
  assert.match(chatBVi.data.reply, /86\/88/);

  // 4. Customer B asks in English in another independent turn
  const chatBEn = await httpJson('/api/ai/chat', {
    account: userB,
    method: 'POST',
    body: {
      message: 'Are seats A05 and A06 available for Dune?',
      history: [],
      sessionContext: null,
    },
  });
  assert.equal(chatBEn.status, 200);
  assert.equal(chatBEn.data.intent, INTENTS.SEAT_AVAILABILITY);
  assert.match(chatBEn.data.reply, /no longer available/i);
  assert.match(chatBEn.data.reply, /86\/88/);
  assert.deepEqual(layoutReads, [[String(st1._id)], [String(st1._id)]]);

  // 5. Customer B cannot double-book A05 or A06
  const checkoutB = await httpJson('/api/bookings/checkout', {
    account: userB,
    method: 'POST',
    body: {
      showtimeId: String(st1._id),
      seatNumbers: ['A05', 'A06'],
      customerName: userB.name,
      customerPhone: userB.phone,
      paymentMethod: 'MOMO',
    },
  });
  assert.equal(checkoutB.status, 409);

  // 6. Customer B cannot inspect Customer A's booking via chatbot
  const lookupB = await httpJson('/api/ai/chat', {
    account: userB,
    method: 'POST',
    body: {
      message: `Kiểm tra mã vé ${checkoutA.data.booking.bookingCode}`,
      history: [],
    },
  });
  assert.equal(lookupB.data.intent, INTENTS.BOOKING_LOOKUP);
  assert.ok(!lookupB.data.reply.includes('A5, A6'));
  assert.match(lookupB.data.reply, /không tìm thấy đơn đặt vé có mã/i);
  assert.ok(lookupB.data.reply.includes(checkoutA.data.booking.bookingCode));

  // 6b. Khách A tra cứu đúng mã vé thật MTX-<32 hex> của chính mình
  const lookupACode = await httpJson('/api/ai/chat', {
    account: userA,
    method: 'POST',
    body: {
      message: `Kiểm tra mã vé ${checkoutA.data.booking.bookingCode}`,
      history: [],
    },
  });
  assert.equal(lookupACode.data.intent, INTENTS.BOOKING_LOOKUP);
  assert.ok(lookupACode.data.reply.includes(checkoutA.data.booking.bookingCode));
  assert.ok(lookupACode.data.reply.includes('A5, A6'));

  // 7. Customer A CAN look up their own booking via JWT
  const lookupA = await httpJson('/api/ai/chat', {
    account: userA,
    method: 'POST',
    body: {
      message: 'Kiểm tra vé tôi vừa đặt',
      history: [],
    },
  });
  assert.equal(lookupA.data.intent, INTENTS.BOOKING_LOOKUP);
  assert.ok(lookupA.data.reply.includes(checkoutA.data.booking.bookingCode));
});

test('Section 2, 3, 4 & 7: Bilingual NLU, slang/abbreviations, ordinals, mid-chat language switch & context isolation', async () => {
  const fixedNow = createVNDate(2026, 12, 3, 10, 0, 0); // Thursday 03/12/2026 10:00 VN
  const mockCinema = {
    _id: String(cinema._id),
    name: cinema.name,
    address: cinema.address,
    openingHours: cinema.openingHours,
    hotline: cinema.hotline,
    tags: cinema.tags,
    isFlagship: true,
  };
  const mockRooms = [
    { _id: String(roomImax._id), roomNumber: 1, name: roomImax.name, roomType: 'IMAX Laser', formatFeature: roomImax.formatFeature, totalSeats: 88, status: 'ACTIVE' },
    { _id: String(roomDolby._id), roomNumber: 4, name: roomDolby.name, roomType: 'Dolby Atmos', formatFeature: roomDolby.formatFeature, totalSeats: 88, status: 'ACTIVE' },
    { _id: String(roomGold._id), roomNumber: 7, name: roomGold.name, roomType: 'Gold Class', formatFeature: roomGold.formatFeature, totalSeats: 88, status: 'ACTIVE' },
  ];
  const mockMovies = [
    { _id: String(movie1._id), title: movie1.title, genre: movie1.genre, duration: 166, ageRating: 'T16', status: 'NOW_SHOWING', description: movie1.description },
    { _id: String(movie2._id), title: movie2.title, genre: movie2.genre, duration: 131, ageRating: 'T18', status: 'NOW_SHOWING', description: movie2.description },
    { _id: String(movie3._id), title: movie3.title, genre: movie3.genre, duration: 95, ageRating: 'P', status: 'NOW_SHOWING', description: movie3.description },
  ];
  const seatsM2 = buildStandard88SeatTemplates().map((s) => ({
    ...s,
    status: s.seatNumber === 'E5' || s.seatNumber === 'E6' ? 'BOOKED' : 'AVAILABLE',
  }));
  const mockShowtimes = [
    { _id: '673700000000000000000601', movieId: String(movie1._id), cinemaId: String(cinema._id), roomId: mockRooms[0], roomName: roomImax.name, formatFeature: 'IMAX Laser', startTime: createVNDate(2026, 12, 3, 19, 0, 0), price: 150000 },
    { _id: '673700000000000000000602', movieId: String(movie2._id), cinemaId: String(cinema._id), roomId: mockRooms[1], roomName: roomDolby.name, formatFeature: 'Dolby Atmos', startTime: createVNDate(2026, 12, 3, 20, 0, 0), price: 105000 },
    { _id: '673700000000000000000603', movieId: String(movie2._id), cinemaId: String(cinema._id), roomId: mockRooms[2], roomName: roomGold.name, formatFeature: 'Gold Class', startTime: createVNDate(2026, 12, 5, 21, 30, 0), price: 210000 }, // Saturday (this weekend)
    { _id: '673700000000000000000604', movieId: String(movie3._id), cinemaId: String(cinema._id), roomId: mockRooms[1], roomName: roomDolby.name, formatFeature: 'Dolby Atmos', startTime: createVNDate(2026, 12, 8, 18, 30, 0), price: 95000 }, // Next week Tuesday
  ];
  const seatsMap = new Map(mockShowtimes.map((showtime) => [
    showtime._id,
    showtime._id === '673700000000000000000602'
      ? seatsM2
      : buildStandard88SeatTemplates().map((seat) => ({ ...seat, status: 'AVAILABLE' })),
  ]));
  const opts = {
    nowDate: fixedNow,
    skipLog: true,
    mockConfig: { botName: "Trợ lý AI D'AVENOR", isEnabled: true, faqs: [] },
    mockContext: {
      movies: mockMovies,
      showtimes: mockShowtimes,
      seatsByShowtimeId: seatsMap,
      cinemas: [mockCinema],
      rooms: mockRooms,
      promotions: [],
      concessions: [{ _id: 'c1', name: 'Combo Đôi', price: 115000, description: '1 Bắp + 2 Nước' }],
      nowDate: fixedNow,
    },
  };

  // All 9 examples from Section 2
  const rPlaceNoCtx = await generateChatResponse('Có chỗ nào đẹp để xem không?', [], undefined, opts);
  assert.equal(rPlaceNoCtx.intent, INTENTS.SEAT_AVAILABILITY);
  assert.match(rPlaceNoCtx.reply, /ghế ngồi|địa điểm/i);

  const rShortFilm = await generateChatResponse('Bạn viết giúp mình một bộ phim ngắn được không?', [], undefined, opts);
  assert.equal(rShortFilm.intent, INTENTS.OUT_OF_SCOPE);
  assert.ok(!rShortFilm.reply.includes('#live-staff-chat'), 'OUT_OF_SCOPE must NOT show CSKH button');

  const rPhone = await generateChatResponse('Tư vấn mua điện thoại.', [], undefined, opts);
  assert.equal(rPhone.intent, INTENTS.OUT_OF_SCOPE);
  assert.ok(!rPhone.reply.includes('#live-staff-chat'), 'OUT_OF_SCOPE must NOT show CSKH button');

  const rViewTicket = await generateChatResponse('Mình đặt vé rồi, xem lại kiểu gì?', [], undefined, opts);
  assert.equal(rViewTicket.intent, INTENTS.BOOKING_LOOKUP);

  const rResched = await generateChatResponse('doi lich xem dc ko', [], undefined, opts);
  assert.equal(rResched.intent, INTENTS.BOOKING_GUIDE);
  assert.match(rResched.reply, /đổi vé|đổi suất/i);

  const rAmenities = await generateChatResponse('rap co gi dac biet', [], undefined, opts);
  assert.equal(rAmenities.intent, INTENTS.CINEMA_LOCATION);
  assert.match(rAmenities.reply, /IMAX Laser/);
  assert.match(rAmenities.reply, /Dolby Atmos/);
  assert.match(rAmenities.reply, /Gold Class/);

  const rEnTonight = await generateChatResponse('any good movies tonight?', [], undefined, opts);
  assert.equal(rEnTonight.intent, INTENTS.MOVIE_RECOMMENDATION);
  assert.match(rEnTonight.reply, /Recommended Movies/i);

  const rEnAdj = await generateChatResponse('2 seats next to each other?', [], undefined, opts);
  assert.equal(rEnAdj.intent, INTENTS.SEAT_AVAILABILITY);
  assert.match(rEnAdj.reply, /Which \*\*movie\*\*/i);

  const rWhereTicket = await generateChatResponse('where my ticket?', [], undefined, opts);
  assert.equal(rWhereTicket.intent, INTENTS.BOOKING_LOOKUP);
  assert.match(rWhereTicket.reply, /sign in/i);

  // Section 4 multi-turn conversation + language switching
  let session = null;
  const hist = [];

  const t1 = await generateChatResponse('Tối nay có phim gì?', hist, undefined, { ...opts, sessionContext: session });
  assert.equal(t1.intent, INTENTS.MOVIE_SEARCH);
  assert.ok(t1.reply.includes('Dune') && t1.reply.includes('Mai'));
  hist.push({ sender: 'user', text: 'Tối nay có phim gì?' }, { sender: 'bot', text: t1.reply, movieCards: t1.movieCards });
  session = t1.sessionContext;

  const t2 = await generateChatResponse('Phim thứ hai chiếu lúc mấy giờ?', hist, undefined, { ...opts, sessionContext: session });
  assert.equal(t2.intent, INTENTS.SHOWTIME_SEARCH);
  assert.ok(t2.reply.includes('Mai') && t2.reply.includes('20:00'));
  hist.push({ sender: 'user', text: 'Phim thứ hai chiếu lúc mấy giờ?' }, { sender: 'bot', text: t2.reply, movieCard: t2.movieCard, movieCards: t2.movieCards });
  session = t2.sessionContext;

  const t3 = await generateChatResponse('Thế còn ghế?', hist, undefined, { ...opts, sessionContext: session });
  assert.equal(t3.intent, INTENTS.SEAT_AVAILABILITY);
  assert.ok(t3.reply.includes('Mai') && t3.reply.includes('86/88'));
  hist.push({ sender: 'user', text: 'Thế còn ghế?' }, { sender: 'bot', text: t3.reply, movieCard: t3.movieCard });
  session = t3.sessionContext;

  // Seat advice WITH context -> recommends real available seats (NOT E5/E6 which are BOOKED!)
  const t3Advice = await generateChatResponse('Có chỗ nào đẹp để xem không?', hist, undefined, { ...opts, sessionContext: session });
  assert.equal(t3Advice.intent, INTENTS.SEAT_AVAILABILITY);
  assert.ok(!t3Advice.reply.includes('E5') && !t3Advice.reply.includes('E6'), 'Must exclude booked seats E5, E6');
  assert.match(t3Advice.reply, /Ghế đẹp còn trống/);

  // Language switch to English mid-conversation!
  const t4 = await generateChatResponse('Can I get two seats together?', hist, undefined, { ...opts, sessionContext: session });
  assert.equal(t4.intent, INTENTS.SEAT_AVAILABILITY);
  assert.ok(t4.reply.includes('Mai') && t4.reply.includes('2 adjacent seats'));
  hist.push({ sender: 'user', text: 'Can I get two seats together?' }, { sender: 'bot', text: t4.reply, movieCard: t4.movieCard });
  session = t4.sessionContext;

  const t5 = await generateChatResponse('How much?', hist, undefined, { ...opts, sessionContext: session });
  assert.equal(t5.intent, INTENTS.TICKET_PRICE);
  assert.ok(t5.reply.includes('Mai') && t5.reply.includes('2 ticket(s)'));
  hist.push({ sender: 'user', text: 'How much?' }, { sender: 'bot', text: t5.reply, movieCard: t5.movieCard });
  session = t5.sessionContext;

  const t6 = await generateChatResponse('Can I book those?', hist, undefined, { ...opts, sessionContext: session });
  assert.equal(t6.intent, INTENTS.BOOKING_GUIDE);
  assert.ok(t6.reply.includes('/booking/seat/673700000000000000000602'));

  // Weekend, Next Week, Earliest/Latest showtime, Duration filter, Multi-intent
  const rWeekend = await generateChatResponse('Cuối tuần này có suất chiếu nào?', [], undefined, opts);
  assert.equal(rWeekend.intent, INTENTS.SHOWTIME_SEARCH);
  assert.ok(rWeekend.reply.includes('21:30') && rWeekend.reply.includes('Gold Class'));

  const rNextWeek = await generateChatResponse('Tuần sau có lịch chiếu không?', [], undefined, opts);
  assert.equal(rNextWeek.intent, INTENTS.SHOWTIME_SEARCH);
  assert.ok(rNextWeek.reply.includes('Hành Trình Ngắn') && rNextWeek.reply.includes('18:30'));

  const rLatest = await generateChatResponse('Suất muộn nhất hôm nay mấy giờ?', [], undefined, opts);
  assert.equal(rLatest.intent, INTENTS.SHOWTIME_SEARCH);
  assert.ok(rLatest.reply.includes('20:00') && !rLatest.reply.includes('19:00'));

  const rEarliest = await generateChatResponse('Earliest showtime today?', [], undefined, opts);
  assert.equal(rEarliest.intent, INTENTS.SHOWTIME_SEARCH);
  assert.ok(rEarliest.reply.includes('19:00') && !rEarliest.reply.includes('20:00'));

  const rDuration = await generateChatResponse('Có phim nào dưới 100 phút không?', [], undefined, opts);
  assert.equal(rDuration.intent, INTENTS.MOVIE_RECOMMENDATION);
  assert.ok(rDuration.reply.includes('Hành Trình Ngắn') && !rDuration.reply.includes('Dune'));

  const rMultiLoc = await generateChatResponse('Rạp ở đâu và mở cửa đến mấy giờ?', [], undefined, opts);
  assert.equal(rMultiLoc.intent, INTENTS.CINEMA_LOCATION);
  assert.ok(rMultiLoc.reply.includes('295 Điện Biên Phủ') && rMultiLoc.reply.includes('08:00 - 02:00 sáng'));

  const rMultiPricePromo = await generateChatResponse('Giá vé IMAX bao nhiêu và hôm nay có ưu đãi gì không?', [], undefined, opts);
  assert.ok(rMultiPricePromo.reply.includes('150.000đ') && rMultiPricePromo.reply.includes('THU30K'));

  // Lỗi 1: Kiểm tra nhận diện mã vé thật 32 hex, mã ABC123, không nhầm HISTORY, FAQ chung & tiếng Anh
  const mtx32 = 'MTX-0123456789ABCDEF0123456789ABCDEF';
  const authUser = { id: 'u1', name: 'Khách A', email: 'a@test.local', phone: '0901111111' };
  const sampleBookings = [
    { bookingCode: mtx32, userId: 'u1', movieTitle: 'Dune', roomName: 'Phòng 01', startTime: fixedNow, seats: 'A5', totalAmount: 150000, status: 'PAID' },
    { bookingCode: 'ABC123', userId: 'u1', movieTitle: 'Mai', roomName: 'Phòng 04', startTime: fixedNow, seats: 'B2', totalAmount: 105000, status: 'PAID' },
  ];
  const rMtx32 = await generateChatResponse(`Tra cứu mã vé ${mtx32}`, [], undefined, { ...opts, mockAuthUser: authUser, mockBookings: sampleBookings });
  assert.equal(rMtx32.intent, INTENTS.BOOKING_LOOKUP);
  assert.ok(rMtx32.reply.includes(mtx32) && !rMtx32.reply.includes('ABC123'));

  const rAbc123 = await generateChatResponse('Xem thông tin vé ABC123', [], undefined, { ...opts, mockAuthUser: authUser, mockBookings: sampleBookings });
  assert.equal(rAbc123.intent, INTENTS.BOOKING_LOOKUP);
  assert.ok(rAbc123.reply.includes('ABC123') && !rAbc123.reply.includes(mtx32));

  const rNotFoundCode = await generateChatResponse('Check booking code ZZZ999', [], undefined, { ...opts, mockAuthUser: authUser, mockBookings: sampleBookings });
  assert.equal(rNotFoundCode.intent, INTENTS.BOOKING_LOOKUP);
  assert.ok(rNotFoundCode.reply.includes('ZZZ999') && !rNotFoundCode.reply.includes('ABC123'));

  const rFaqGeneral = await generateChatResponse('Mã vé này có hợp lệ không?', [], undefined, opts);
  assert.notEqual(rFaqGeneral.intent, INTENTS.BOOKING_LOOKUP);

  // Lỗi 2: MOVIE_SEARCH khi có PERIOD vs SHOWTIME_SEARCH khi hỏi giờ/suất
  const rPeriodVi1 = await generateChatResponse('Tối nay có những phim gì?', [], undefined, opts);
  assert.equal(rPeriodVi1.intent, INTENTS.MOVIE_SEARCH);
  const rPeriodVi2 = await generateChatResponse('Tối nay có các bộ phim nào?', [], undefined, opts);
  assert.equal(rPeriodVi2.intent, INTENTS.MOVIE_SEARCH);
  const rPeriodEn1 = await generateChatResponse('What movies can I watch tonight?', [], undefined, opts);
  assert.equal(rPeriodEn1.intent, INTENTS.MOVIE_SEARCH);
  const rPeriodEn2 = await generateChatResponse('What films can I watch tomorrow?', [], undefined, opts);
  assert.equal(rPeriodEn2.intent, INTENTS.MOVIE_SEARCH);
  const rShowtimeEn1 = await generateChatResponse('What time is the movie showing tonight?', [], undefined, opts);
  assert.equal(rShowtimeEn1.intent, INTENTS.SHOWTIME_SEARCH);
  const rShowtimeEn2 = await generateChatResponse("What are tonight's showtimes?", [], undefined, opts);
  assert.equal(rShowtimeEn2.intent, INTENTS.SHOWTIME_SEARCH);
});
