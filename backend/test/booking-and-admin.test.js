import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { performance } from 'node:perf_hooks';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import ExcelJS from 'exceljs';
import bookingRoutes from '../src/routes/bookingRoutes.js';
import promotionRoutes from '../src/routes/promotionRoutes.js';
import { generateChatResponse } from '../src/services/aiService.js';
import adminRoutes from '../src/routes/adminRoutes.js';
import authRoutes from '../src/routes/authRoutes.js';
import movieRoutes from '../src/routes/movieRoutes.js';
import showtimeRoutes from '../src/routes/showtimeRoutes.js';
import cinemaRoutes from '../src/routes/cinemaRoutes.js';
import concessionRoutes from '../src/routes/concessionRoutes.js';
import AdminUser from '../src/models/AdminUser.js';
import Booking from '../src/models/Booking.js';
import Cinema from '../src/models/Cinema.js';
import Concession from '../src/models/Concession.js';
import Movie from '../src/models/Movie.js';
import Promotion from '../src/models/Promotion.js';
import Room from '../src/models/Room.js';
import Showtime from '../src/models/Showtime.js';
import ShowtimeSeat from '../src/models/ShowtimeSeat.js';
import User from '../src/models/User.js';
import TicketPricingConfig from '../src/models/TicketPricingConfig.js';
import { ensurePricingConfig } from '../src/services/pricingConfigService.js';
import { businessDate, getMovieReleaseStatus, getReleaseMonthBounds, isMovieInReleaseWindow, bookingOpenTime, canChangeTicket, isBeforeSalesWindow } from '../src/services/bookingPolicy.js';
import { canScheduleMovieInRange } from '../../frontend/src/utils/cinemaCalendar.js';

let server;
let app;
let mongo;
let url;
let movie;
let cinema;
let room;
let combo;
let first;
let second;
let admin;
const modulePath = process.env.DAVENOR_TEST_MONGO_MODULE || 'mongodb-memory-server';
const skip = false;

test('sales and ticket change boundaries work across Vietnam month and year', () => {
  for (const start of [
    new Date('2027-01-01T09:30:00+07:00'),
    new Date('2028-03-01T09:30:00+07:00'),
    new Date('2027-03-01T09:30:00+07:00'),
  ]) {
    const open = +bookingOpenTime(start);
    assert.equal(open, +start - 72 * 3600000);
    assert.equal(isBeforeSalesWindow(start, new Date(open - 1)), true);
    assert.equal(isBeforeSalesWindow(start, new Date(open)), false);
    assert.equal(isBeforeSalesWindow(start, new Date(open + 1)), false);
    const cutoff = +start - 24 * 3600000;
    assert.equal(canChangeTicket(start, new Date(cutoff - 1), 24), true);
    assert.equal(canChangeTicket(start, new Date(cutoff), 24), true);
    assert.equal(canChangeTicket(start, new Date(cutoff + 1), 24), false);
    assert.equal(canChangeTicket(start, start, 24), false);
  }
});

test('film release status follows Vietnam dates and published schedules', () => {
  const movie = { status: 'COMING_SOON', releaseDate: new Date('2027-04-15T00:00:00+07:00') };
  const showtime = { startTime: new Date('2027-04-15T09:30:00+07:00') };
  assert.equal(getMovieReleaseStatus(movie, [showtime], new Date(+movie.releaseDate - 1)), 'COMING_SOON');
  assert.equal(getMovieReleaseStatus(movie, [], movie.releaseDate), 'COMING_SOON');
  assert.equal(getMovieReleaseStatus(movie, [{ ...showtime, isLocked: true }], movie.releaseDate), 'COMING_SOON');
  assert.equal(getMovieReleaseStatus(movie, [showtime], movie.releaseDate), 'NOW_SHOWING');
  assert.equal(getMovieReleaseStatus(movie, [showtime], new Date('2027-05-01T00:00:00+07:00')), 'ENDED');
  const december = { status: 'COMING_SOON', duration: 100, releaseDate: new Date('2026-12-15T00:00:00+07:00') };
  const beforeRelease = { startTime: new Date('2026-12-14T19:30:00+07:00') };
  const nextMonth = { startTime: new Date('2027-01-01T08:00:00+07:00') };
  assert.equal(getMovieReleaseStatus(december, [beforeRelease, nextMonth], december.releaseDate), 'COMING_SOON');
  assert.equal(canScheduleMovieInRange(december, '2026-12-01', '2026-12-31', '2026-12-01'), true);
  assert.equal(canScheduleMovieInRange(december, '2027-01-01', '2027-01-31', '2026-12-01'), false);
});

test('whole calendar campaigns cover six initial months, leap years and late cleanup', () => {
  const months = ['2026-11', '2026-12', ...Array.from({ length: 12 }, (_, i) => '2027-' + String(i + 1).padStart(2, '0'))];
  const movie = { releaseMonths: months, duration: 110, status: 'COMING_SOON' };
  for (const month of months) {
    const { start, end } = getReleaseMonthBounds(month);
    assert.ok(isMovieInReleaseWindow(movie, start));
    assert.ok(isMovieInReleaseWindow(movie, end));
    assert.ok(canScheduleMovieInRange(movie, start, end, start));
  }
  assert.equal(getReleaseMonthBounds('2028-02').end, '2028-02-29');
  assert.equal(getReleaseMonthBounds('2100-02').end, '2100-02-28');
  const slot = { startTime: new Date('2027-12-31T22:30:00+07:00'), endTime: new Date('2028-01-01T01:40:00+07:00') };
  assert.equal(getMovieReleaseStatus(movie, [slot], new Date('2028-01-01T01:59:59+07:00')), 'NOW_SHOWING');
  assert.equal(getMovieReleaseStatus(movie, [slot], new Date('2028-01-01T02:00:00+07:00')), 'ENDED');
  assert.equal(getMovieReleaseStatus(movie, [], new Date('2028-01-01T02:00:00+07:00')), 'ENDED');
});

before(async () => {
  process.env.PAYMENT_MODE = 'simulated'; process.env.BOOKING_SIMULATION_ENABLED = 'true';
  process.env.AVEN_LLM_PROVIDER = 'disabled';
  process.env.JWT_SECRET = 'isolated-node-test-secret';
  let MongoMemoryReplSet;
  try {
    ({ MongoMemoryReplSet } = createRequire(import.meta.url)(modulePath));
  } catch (error) {
    throw new Error(
      `Không thể nạp "${modulePath}" để chạy bộ test tích hợp cô lập (MongoMemoryReplSet). ` +
      `Hãy chạy "npm install" trong thư mục backend hoặc cấu hình DAVENOR_TEST_MONGO_MODULE. Chi tiết: ${error.message}`
    );
  }
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri('davenor_integration'));
  assert.equal(mongoose.connection.name, 'davenor_integration');
  await Promise.all(Object.values(mongoose.models).map(model => model.init()));
  const password = await bcrypt.hash('isolated-test-password', 4);
  [first, second] = await User.create([
    { name: 'First customer', email: 'first@example.test', phone: '0900000001', password },
    { name: 'Second customer', email: 'second@example.test', phone: '0900000002', password },
  ]);
  admin = await AdminUser.create({ name: 'Admin', email: 'admin@example.test', password });
  cinema = await Cinema.create({ name: 'Isolated Cinema', address: 'Test' });
  room = await Room.create({ name: 'Isolated IMAX', cinemaId: cinema._id, totalSeats: 3 });
  movie = await Movie.create({ title: 'Isolated movie', posterUrl: '/test.jpg', genre: 'Test', duration: 100 });
  combo = await Concession.create({ name: 'Isolated combo', price: 40000 });
  await Promotion.create({ title: 'Isolated voucher', code: 'TEST20', type: 'VOUCHER', discountValue: '20K', expiryDate: '31/12/2099' });

  app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    const failure = req.get('x-test-drop-batch-response');
    if (failure) {
      const reply = res.json.bind(res);
      res.json = body => {
        if (res.statusCode === 202) {
          if (failure === 'timeout') setTimeout(() => res.destroy(), 1000);
          else res.destroy();
          return res;
        }
        return reply(body);
      };
    }
    next();
  });
  app.use('/bookings', bookingRoutes);
  app.use('/promotions', promotionRoutes);
  app.use('/auth', authRoutes);
  app.use('/admin', adminRoutes);
  app.use('/movies', movieRoutes);
  app.use('/showtimes', showtimeRoutes);
  app.use('/cinemas', cinemaRoutes);
  app.use('/concessions', concessionRoutes);
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  url = 'http://127.0.0.1:' + server.address().port;
});

after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  if (mongoose.connection.readyState) await mongoose.disconnect();
  if (mongo) await mongo.stop();
});

function token(account, options = { expiresIn: '1h' }) {
  return jwt.sign({ id: String(account._id) }, process.env.JWT_SECRET, options);
}

async function request(path, { account, auth, method = 'GET', data, key } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (auth || account) headers.authorization = 'Bearer ' + (auth || token(account));
  if (key) headers['idempotency-key'] = key;
  const response = await fetch(url + path, { method, headers, body: data && JSON.stringify(data) });
  const type = response.headers.get('content-type');
  return { status: response.status, data: type?.includes('json') ? await response.json() : await response.text() };
}

async function makeShowtime(hours, forMovie = movie) {
  const slot = await Showtime.create({
    movieId: forMovie._id, cinemaId: cinema._id, roomId: room._id, roomName: room.name,
    startTime: new Date(Date.now() + hours * 3600000), price: 130000,
  });
  await ShowtimeSeat.insertMany(['A1', 'A2', 'B1'].map((seatNumber, index) => ({
    showtimeId: slot._id, roomId: room._id, seatNumber, row: seatNumber[0],
    col: index === 1 ? 2 : 1, type: 'STANDARD', status: 'AVAILABLE',
  })));
  return slot;
}

test('monthly catalog prioritizes the current program and retains archived records', async () => {
  const currentMonth = businessDate(new Date()).slice(0, 7);
  const currentStart = new Date(currentMonth + '-01T00:00:00+07:00');
  const previousDay = new Date(+currentStart - 86400000);
  const fixture = { genre: 'Rotation fixture', duration: 100, posterUrl: '/rotation.jpg', status: 'COMING_SOON' };
  const [archived, ...current] = await Movie.create([
    { ...fixture, title: 'Rotation archive', releaseDate: previousDay },
    ...Array.from({ length: 4 }, (_, index) => ({
      ...fixture, title: 'Rotation current ' + index, releaseDate: currentStart,
    })),
  ]);
  const wrongMonth = await Showtime.create({
    movieId: archived._id, cinemaId: cinema._id, roomId: room._id, roomName: room.name,
    startTime: new Date(+currentStart + 12 * 3600000), price: 130000,
  });
  try {
    const catalog = await request('/movies?genre=Rotation%20fixture');
    assert.equal(catalog.status, 200);
    assert.deepEqual(new Set(catalog.data.slice(0, 4).map(item => item.id)), new Set(current.map(item => String(item._id))));
    assert.equal(catalog.data.length, 4);
    const archive = await request('/admin/movies?status=ENDED&genre=Rotation%20fixture', { account: admin });
    assert.deepEqual(archive.data.map(item => item.id), [String(archived._id)]);
    assert.ok([401, 403].includes((await request('/admin/movies', { account: first })).status));
    const schedule = await request('/movies/' + archived._id + '/schedule?date=' + currentMonth + '-01');
    assert.equal(schedule.status, 404);
    assert.equal(await Showtime.exists({ _id: wrongMonth._id }).then(Boolean), true);
    assert.equal((await Movie.findById(archived._id)).status, 'COMING_SOON');
  } finally {
    await Showtime.deleteOne({ _id: wrongMonth._id });
    await Movie.deleteMany({ _id: { $in: [archived, ...current].map(item => item._id) } });
  }
});

test('Admin can extend, postpone and re-release on the same movie ID', async () => {
  const now = new Date();
  const key = index => businessDate(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + index, 15))).slice(0, 7);
  const created = await request('/admin/movies', { method: 'POST', account: admin, data: { title: 'Independent release fixture', releaseMonth: key(2) } });
  assert.equal(created.status, 201);
  const id = created.data.id;
  const route = '/admin/movies/' + id + '/release-months';
  const change = data => request(route, { method: 'POST', account: admin, data });
  assert.equal((await change({ month: key(3) })).status, 200);
  assert.equal((await change({ month: key(3) })).status, 409);
  assert.equal((await change({ month: key(5), postponeFrom: key(3) })).status, 200);
  const slot = await Showtime.create({
    movieId: id, cinemaId: cinema._id, roomId: room._id, roomName: room.name,
    startTime: new Date(key(5) + '-03T12:00:00+07:00'),
  });
  try {
    const unplanned = await Showtime.create({
      movieId: id, cinemaId: cinema._id, roomId: room._id, roomName: room.name,
      startTime: new Date(Date.now() + 3600000),
    });
    try {
      assert.equal((await checkout(unplanned, first, ['A1'])).status, 409);
    } finally {
      await Showtime.deleteOne({ _id: unplanned._id });
    }
    assert.equal((await change({ month: key(6), postponeFrom: key(5) })).status, 409);
    await Movie.updateOne({ _id: id }, { $set: { status: 'ENDED' } });
    assert.equal((await request('/movies/' + id)).status, 404);
    assert.equal((await change({ month: key(0) })).status, 200);
    assert.equal((await request('/movies/' + id)).status, 200);
    assert.deepEqual((await Movie.findById(id)).releaseMonths, [key(0), key(2), key(5)]);
    assert.ok(await Showtime.exists({ _id: slot._id, movieId: id }));
  } finally {
    await Showtime.deleteOne({ _id: slot._id });
    await Movie.deleteOne({ _id: id });
  }
});

test('monthly catalog keeps 100 planned films after restarting HTTP and MongoDB connection', async () => {
  const now = new Date();
  const month = businessDate(new Date(+now + 62 * 86400000)).slice(0, 7);
  const movies = await Movie.insertMany(Array.from({ length: 100 }, (_, index) => ({
    title: `Scale film ${index + 1}`, slug: `scale-film-${index + 1}`,
    genre: 'Scale fixture', duration: 100, posterUrl: '/test.jpg',
    releaseMonths: [month], releaseDate: new Date(month + '-01T00:00:00+07:00'),
  })));
  try {
    await new Promise(resolve => server.close(resolve));
    await mongoose.disconnect();
    await mongoose.connect(mongo.getUri('davenor_integration'));
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    url = 'http://127.0.0.1:' + server.address().port;
    const publicCatalog = await request('/movies?genre=Scale%20fixture');
    assert.equal(publicCatalog.status, 200);
    assert.equal(publicCatalog.data.length, 100);
    const adminCatalog = await request('/admin/movies?genre=Scale%20fixture', { account: admin });
    assert.equal(adminCatalog.data.length, 100);
    for (const index of [19, 36, 100]) assert.ok(adminCatalog.data.some(movie => movie.slug === `scale-film-${index}`));
    assert.equal(await Showtime.countDocuments({ movieId: { $in: movies.map(movie => movie._id) } }), 0);
  } finally {
    await Movie.deleteMany({ _id: { $in: movies.map(movie => movie._id) } });
  }
});

test('Admin metadata import handles missing credentials and rejects duplicate source IDs', async () => {
  const previousToken = process.env.TMDB_READ_TOKEN;
  const fetchDefault = globalThis.fetch;
  try {
    delete process.env.TMDB_READ_TOKEN;
    const search = '/admin/movie-metadata?q=fixture';
    assert.equal((await request(search, { account: admin })).status, 503);
    assert.ok([401, 403].includes((await request(search, { account: first })).status));
    process.env.TMDB_READ_TOKEN = 'isolated-metadata-fixture';
    globalThis.fetch = (input, options) => {
      const target = new URL(input);
      if (target.hostname !== 'api.themoviedb.org') return fetchDefault(input, options);
      if (target.pathname.endsWith('/search/movie')) return Promise.resolve(Response.json({
        results: [{ id: 123456987, title: 'Metadata fixture', release_date: '2020-01-01' }],
      }));
      return Promise.resolve(Response.json({
        title: 'Metadata fixture', overview: 'Fixture', poster_path: '/poster.jpg', backdrop_path: '/backdrop.jpg',
        runtime: 111, genres: [{ name: 'Drama' }], videos: { results: [] }, credits: { crew: [], cast: [] },
      }));
    };
    const result = await request(search, { account: admin });
    assert.equal(result.data[0].id, 123456987);
    const metadata = await request('/admin/movie-metadata/123456987', { account: admin });
    assert.equal(metadata.data.trailerUrl, '');
    assert.equal(metadata.data.rating, undefined);
    const submit = data => request('/admin/movies', { method: 'POST', account: admin, data });
    const payload = { ...metadata.data, ageRating: 'T13', releaseMonth: businessDate(new Date()).slice(0, 7) };
    const denied = await submit({ ...payload, ageRating: '', poster: '', genre: '', duration: '' });
    assert.equal(denied.status, 400);
    assert.deepEqual(Object.keys(denied.data.fields).sort(), ['ageRating', 'duration', 'genre', 'poster', 'rightsConfirmed']);
    assert.equal((await submit({ ...payload, rightsConfirmed: true })).status, 201);
    assert.equal((await submit({ ...payload, rightsConfirmed: true })).status, 409);
  } finally {
    globalThis.fetch = fetchDefault;
    if (previousToken === undefined) delete process.env.TMDB_READ_TOKEN;
    else process.env.TMDB_READ_TOKEN = previousToken;
    await Movie.deleteMany({ tmdbId: 123456987 });
  }
});

test('showtime statistics paginates beyond 300 without dropping rows', async () => {
  const base = Date.parse('2035-07-01T10:00:00+07:00');
  await Showtime.insertMany(Array.from({ length: 301 }, (_, index) => ({
    movieId: movie._id, roomId: room._id, cinemaId: cinema._id, roomName: room.name,
    startTime: new Date(base + index * 60000),
  })));
  const route = '/admin/statistics/showtimes?timeRange=by_month&month=7&year=2035&limit=300';
  const firstPage = (await request(route, { account: admin })).data.data;
  const lastPage = (await request(route + '&page=999', { account: admin })).data.data;
  assert.equal(firstPage.total, 301);
  assert.equal(firstPage.items.length, 300);
  assert.equal(lastPage.page, 2);
  assert.equal(lastPage.items.length, 1);
  assert.ok(!firstPage.items.some(item => item.id === lastPage.items[0].id));
});

test('imported movie flows from monthly planning to simulated sale and private archive', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2030-12-01T10:00:00+07:00') });
  const releaseMonth = '2031-01';
  const date = releaseMonth + '-02';
  const created = await request('/admin/movies', { method: 'POST', account: admin, data: {
    title: 'Monthly imported fixture', tmdbId: 82625153, releaseMonth,
    rightsConfirmed: true, ageRating: 'T13', genre: 'Imported fixture', duration: 110,
    poster: '/fixture-poster.jpg', bannerUrl: '/fixture-banner.jpg',
    trailerUrl: 'https://www.youtube.com/watch?v=Way9Dexny3w', description: 'Acceptance fixture',
  } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const id = created.data.id;
  const persisted = await Movie.findById(id).lean();
  assert.deepEqual(persisted.releaseMonths, [releaseMonth]);
  assert.equal(businessDate(persisted.releaseEndDate), '2031-01-31');
  const catalog = async () => (await request('/movies?genre=Imported%20fixture')).data[0];
  const futureFilm = await catalog();
  assert.equal(futureFilm.saleStatus, 'COMING_SOON');
  for (const key of ['poster', 'bannerUrl', 'trailerUrl']) assert.equal(futureFilm[key], persisted[key]);
  const screeningRoom = await Room.create({
    cinemaId: cinema._id, name: 'Imported fixture IMAX', roomType: 'IMAX Laser', totalSeats: 88,
  });
  const config = { movieIds: [id], roomIds: [String(screeningRoom._id)], startDate: date, endDate: date,
    scheduleMode: 'smart', targetSlotsPerRoom: 1, cleaningMinutes: 20, staggerRooms: false };
  const schedule = data => request('/admin/showtimes/schedule-batch', { method: 'POST', account: admin, data });
  const preview = await schedule({ ...config, preview: true });
  assert.equal(preview.status, 200);
  const committed = await schedule({ ...config, previewToken: preview.data.previewToken });
  assert.equal(committed.status, 200, JSON.stringify(committed.data));
  const showtime = await Showtime.findById(committed.data.createdSlotIds[0]);
  assert.equal((await checkout(showtime, first, ['A1'])).status, 400);
  t.mock.timers.setTime(Date.parse('2031-01-01T00:00:00+07:00'));
  assert.equal((await catalog()).saleStatus, 'OPEN_FOR_SALE');
  const bought = await checkout(showtime, first, ['A1']);
  assert.equal(bought.status, 201, JSON.stringify(bought.data));
  assert.equal(bought.data.booking.paymentStatus, 'SIMULATED');
  t.mock.timers.setTime(Date.parse('2031-02-01T02:00:00+07:00'));
  assert.equal(await catalog(), undefined);
  assert.equal((await request('/movies/' + id)).status, 404);
  const archive = await request('/admin/movies?status=ENDED&genre=Imported%20fixture', { account: admin });
  assert.equal(archive.data[0].id, id);
  const stats = await request('/admin/statistics/movies/' + id + '?timeRange=by_month&month=1&year=2031', { account: admin });
  assert.equal(stats.status, 200);
  assert.equal(stats.data.data.stats.transactionTicketsSold, 1);
  assert.equal(await Booking.countDocuments({ showtimeId: showtime._id, paymentStatus: 'SIMULATED' }), 1);
});

test('durable batch confirmation recovers lost replies in smart and manual mode up to 31 days', async t => {
  const releaseMonth = '2031-01';
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2030-12-01T10:00:00+07:00') });
  const path = '/admin/showtimes/schedule-batch';
  for (const days of [1, 3, 7, 31]) {
    for (const scheduleMode of ['smart', 'manual']) {
      await t.test(`${days} days · ${scheduleMode}`, async () => {
        const films = await Movie.create(Array.from({ length: days === 31 ? 3 : 1 }, (_, index) => ({
          title: 'Durable fixture ' + days + ' ' + scheduleMode + ' ' + index,
          genre: 'Batch', posterUrl: '/fixture.jpg', duration: 100, releaseMonths: [releaseMonth],
          releaseDate: new Date(releaseMonth + '-01T00:00:00+07:00'),
        })));
        const rooms = await Room.create(Array.from({length: days === 31 ? 9 : 1}, (_, index) => ({
          name: `Durable IMAX ${days} ${scheduleMode} ${index}`,
          cinemaId: cinema._id, roomType: ['IMAX Laser', 'Dolby Atmos', 'Gold Class'][Math.floor(index / 3)], totalSeats: 88,
        })));
        const roomIds = rooms.map(room => String(room._id));
        const expected = days * rooms.length;
        const movieIds = films.map(film => String(film._id));
        const plan = { movieIds, roomIds, roomAssignments: roomIds.map((roomId, index) => ({ roomId, movieId: movieIds[index % movieIds.length] })),
          startDate: releaseMonth + '-01', endDate: releaseMonth + '-' + String(days).padStart(2, '0'),
          scheduleMode, targetSlotsPerRoom: 1, timeSlots: ['09:30'] };
        const submit = data => request(path, { method: 'POST', account: admin, data });
        const preview = await submit({ ...plan, preview: true });
        assert.equal(preview.data.validCount, expected, JSON.stringify(preview.data));
        const payload = { ...plan, acceptRoomChanges: true, expectedValidCount: expected, expectedSignature: preview.data.validSignature, requestId: randomUUID() };
        const simulateTimeout = days === 1 && scheduleMode === 'smart';
        const dropped = fetch(url + path, { method: 'POST', headers: {
          authorization: 'Bearer ' + token(admin), 'content-type': 'application/json',
          'x-test-drop-batch-response': simulateTimeout ? 'timeout' : 'disconnect',
        }, body: JSON.stringify(payload), signal: AbortSignal.timeout(simulateTimeout ? 300 : 4000) });
        const [duplicate] = await Promise.all([submit(payload), assert.rejects(dropped, simulateTimeout ? { name: 'TimeoutError' } : undefined)]);
        assert.equal(duplicate.status, 202);
        // Recover without using either POST response as proof of success.
        const statusPath = path + '/' + payload.requestId;
        let status;
        for (let attempt = 0; attempt < 100; attempt++) {
          status = (await request(statusPath, { account: admin })).data;
          if (status.state !== 'PROCESSING') break;
          await new Promise(resolve => setTimeout(resolve, 60));
        }
        assert.equal(status.state, 'COMMITTED', JSON.stringify(status));
        assert.equal(status.result.totalCreatedShowtimes, expected);
        assert.equal(status.result.totalCreatedSeats, expected * 88);
        assert.equal((await submit(payload)).data.result.batchId, status.result.batchId);
        assert.equal((await submit({ ...payload, cleaningMinutes: 15 })).status, 409);
        const saved = await Showtime.find({ roomId: { $in: roomIds } }).select('_id').lean();
        assert.equal(saved.length, expected);
        const counts = await ShowtimeSeat.aggregate([
          { $match: { showtimeId: { $in: saved.map(slot => slot._id) } } },
          { $group: { _id: '$showtimeId', count: { $sum: 1 }, seats: { $addToSet: '$seatNumber' } } },
        ]);
        assert.equal(counts.length, expected);
        assert.ok(counts.every(entry => entry.count === 88 && entry.seats.length === 88));
      });
    }
  }
});

async function checkout(slot, account, seatNumbers, overrides = {}, key) {
  return request('/bookings/checkout', {
    account, method: 'POST', key,
    data: {
      showtimeId: String(slot._id),
      seatNumbers,
      customerName: account.name,
      customerPhone: account.phone,
      totalAmount: 1,
      ...overrides,
    },
  });
}

test('booking pair scope does not combine independently selected films and rooms', async t => {
  const slot = await makeShowtime(45);
  const nextFilm = await Movie.create({ title: 'Programme only', genre: 'Drama', posterUrl: '/fixture', duration: 95 });
  const otherRoom = await Room.create({ cinemaId: cinema._id, roomNumber: 2, name: 'Second test room' });
  const extraSlot = await Showtime.create({ movieId: nextFilm._id, roomId: slot.roomId, roomName: slot.roomName, cinemaId: slot.cinemaId,
    startTime: new Date(+slot.startTime + 60000), price: slot.price });
  t.after(async () => {
    const fixtureIds = [slot._id, extraSlot._id];
    await Booking.deleteMany({ showtimeId: { $in: fixtureIds } });
    await ShowtimeSeat.deleteMany({ showtimeId: { $in: fixtureIds } });
    await Showtime.deleteMany({ _id: { $in: fixtureIds } });
    await Movie.deleteOne({ _id: nextFilm._id });
    await Room.deleteOne({ _id: otherRoom._id });
  });
  assert.equal((await checkout(slot, first, ['A1'])).status, 201);
  const day = slot.startTime.toLocaleDateString('sv-SE', {timeZone:'Asia/Ho_Chi_Minh'});
  const catalog = await request('/admin/bookings/filters?' + new URLSearchParams({ bookedFrom:day,bookedTo:day }), { account:admin });
  assert.ok(catalog.data.movieRooms.some(movie => movie._id === String(nextFilm._id) && movie.rooms.some(room => room._id === String(slot.roomId))));
  const showFrom = day, showTo = day;
  const list = pairs => request('/admin/bookings?' + new URLSearchParams({showFrom,showTo,movieRoomPairs:pairs}), { account:admin });
  assert.equal((await list(`${slot.movieId}:${otherRoom._id},${nextFilm._id}:${slot.roomId}`)).data.total, 0);
  assert.equal((await list(`${slot.movieId}:${slot.roomId}`)).data.bookings.filter(row => row.showtime.id === String(slot._id)).length, 1);
  assert.equal((await list('none')).data.total, 0);
  const params = new URLSearchParams({ showFrom, showTo, movieRoomPairs: `${slot.movieId}:${slot.roomId}` });
  const response = await fetch(`${url}/admin/bookings/export?${params}`, { headers: { authorization: 'Bearer ' + token(admin) } });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(await response.arrayBuffer()));
  assert.equal(workbook.getWorksheet('Tổng hợp').getCell('B2').value, (await list(params.get('movieRoomPairs'))).data.total);
});

test('voucher limits serialize checkout, Admin edits and AVEN availability', async () => {
  const code = 'LIMIT16C';
  const create = data => request('/admin/promotions', { account: admin, method: 'POST', data: { code, title: code, discountPercent: 37, validUntil: '2099-12-31', ...data } });
  for (const invalid of [-1, 1.5, '2', false, [], 2 ** 53]) {
    assert.equal((await create({ usageLimit: invalid })).status, 400);
  }
  assert.equal((await create({ usedCount: 0 })).status, 400);
  const created = await create({ usageLimit: 2, perUserLimit: 1 });
  assert.equal(created.status, 201);
  const id = created.data.id;
  const edit = data => request('/admin/promotions/' + id + '/limits', { account: admin, method: 'PATCH', data });
  const preview = account => request('/promotions/apply', { account, method: 'POST', data: { code, totalAmount: 100000, usedCount: 0, userId: second.id } });
  const ask = async (message, account) => (await generateChatResponse(message, [], {}, {
    skipLog: true, authHeader: account ? 'Bearer ' + token(account) : '',
  })).reply;
  const quota = 'Mã ' + code + ' còn bao nhiêu lượt?';
  assert.match(await ask(quota), /còn 2\/2 lượt.*1 lượt mỗi tài khoản/i);
  assert.equal((await preview()).status, 403);
  for (let i = 0; i < 2; i++) assert.equal((await preview(first)).data.voucher.remainingUses, 2);
  const slots = await Promise.all([makeShowtime(36), makeShowtime(37), makeShowtime(38)]);
  const keys = slots.map(() => randomUUID());
  const buy = (i, account) => checkout(slots[i], account, ['A1'], {
    voucherCode: code, remainingUses: 999, usedCount: 0, perUserLimit: null, usageLimit: null,
    discount: 999999, discountAmount: 999999, userId: second.id,
  }, keys[i]);
  const sameUser = await Promise.all([buy(0, first), buy(1, first)]);
  assert.deepEqual(sameUser.map(r => r.status).sort(), [201, 409]);
  assert.equal(sameUser.find(r => r.status === 409).data.code, 'VOUCHER_USER_LIMIT');
  const winner = sameUser.findIndex(r => r.status === 201);
  const issued = sameUser[winner].data.booking;
  assert.equal(String(issued.userId), first.id);
  assert.equal(issued.priceSnapshot.discount, Math.round(issued.priceSnapshot.tickets[0].price * 0.37));
  assert.equal((await buy(winner, first)).data.booking.id, sameUser[winner].data.booking.id);
  assert.equal((await preview(first)).data.code, 'VOUCHER_USER_LIMIT');
  assert.match(await ask(quota, first), /của bạn còn dùng được 0 lượt/i);
  assert.match(await ask(quota, second), /của bạn còn dùng được 1 lượt/i);
  assert.equal((await preview(second)).data.voucher.remainingUses, 1);
  assert.equal((await edit({ perUserLimit: 0 })).status, 409);
  assert.equal((await edit({ usedCount: 8 })).status, 400);
  assert.equal((await edit({ perUserLimit: null })).data.usedCount, 1);
  assert.equal((await checkout(slots[winner], second, ['A1'], { voucherCode: code })).status, 409);
  assert.equal((await preview(second)).data.voucher.usedCount, 1);
  const last = await Promise.all([buy(1 - winner, first), buy(2, second)]);
  assert.deepEqual(last.map(r => r.status).sort(), [201, 409]);
  assert.equal(last.find(r => r.status === 409).data.code, 'VOUCHER_EXHAUSTED');
  assert.equal((await preview(second)).data.code, 'VOUCHER_EXHAUSTED');
  assert.match(await ask(quota), /đã hết lượt.*đã dùng 2 lượt/i);
  assert.doesNotMatch(await ask('Có mã giảm 37% cho vé không?'), /LIMIT16C/);
  assert.equal((await edit({ usageLimit: 1 })).status, 409);
  assert.equal((await request('/bookings/' + sameUser[winner].data.booking.id + '/cancel', { method: 'POST', account: first })).status, 200);
  assert.equal((await edit({ usageLimit: 3 })).data.remainingUses, 1);
  assert.match(await ask(quota), /còn 1\/3 lượt/i);
  assert.equal((await edit({ usageLimit: null })).data.usedCount, 2);
  const adminList = await request('/admin/promotions', { account: admin });
  assert.equal(adminList.data.find(p => p.id === id).usedCount, 2);
});

test('GĐ18 voucher authorization follows current server role and session revocation', async () => {
  const voucher = await Promotion.create({ type: 'VOUCHER', code: 'AUTH18', usageLimit: 2, perUserLimit: 1, discountValue: '10K', expiryDate: '31/12/2099' });
  const path = '/admin/promotions/' + voucher.id + '/limits';
  const patch = auth => request(path, { method: 'PATCH', auth, data: { usageLimit: 0 } });
  assert.equal((await patch(token(first))).status, 403);
  const staff = await User.create({ name: 'Staff fixture', email: 'staff18@example.test', phone: '0900000018', password: 'fixture', role: 'STAFF' });
  const staffToken = token(staff);
  assert.equal((await patch(staffToken)).status, 403);
  const oldAdminToken = token(admin);
  await AdminUser.updateOne({ _id: admin._id }, { role: 'STAFF' });
  try { assert.equal((await patch(oldAdminToken)).status, 403); }
  finally { await AdminUser.updateOne({ _id: admin._id }, { role: 'ADMIN' }); }
  const revoked = jwt.sign({ id: first.id, jti: 'revoked-fixture' }, process.env.JWT_SECRET, { expiresIn: '1h' });
  assert.equal((await request('/auth/logout', { auth: revoked, method: 'POST' })).status, 204);
  assert.equal((await request('/auth/me', { auth: revoked })).status, 401);
  assert.equal((await request('/bookings/my-bookings', { auth: revoked })).status, 401);
  assert.equal((await request('/promotions/apply', { method: 'POST', auth: revoked, data: { code: voucher.code, totalAmount: 100000 } })).status, 403);
  assert.equal((await Promotion.findById(voucher.id)).usedCount, 0);
});

test('legacy voucher stays usable with unknown history and cannot acquire a speculative limit', async () => {
  const code = 'OLD16C';
  const { insertedId } = await Promotion.collection.insertOne({ code, type: 'VOUCHER', discountValue: '10K', isActive: true });
  const sale = await checkout(await makeShowtime(30), first, ['A1'], { voucherCode: code });
  assert.equal(sale.status, 201);
  assert.equal(sale.data.booking.priceSnapshot.discount, 10000);
  assert.equal((await Promotion.findById(insertedId).lean()).usedCount, undefined);
  const edit = await request('/admin/promotions/' + insertedId + '/limits', { account: admin, method: 'PATCH', data: { perUserLimit: 2 } });
  assert.equal(edit.data.code, 'VOUCHER_LEGACY');
  const reset = await request('/admin/promotions/' + insertedId + '/limits', { account: admin, method: 'PATCH', data: { usedCount: 0, usageLimit: 2 } });
  assert.equal(reset.status, 400);
  const legacyReply = await generateChatResponse('Mã OLD16C còn bao nhiêu lượt?', [], {}, { skipLog: true });
  assert.match(legacyReply.reply, /chưa đối soát/i);
  assert.equal((await Promotion.findById(insertedId).lean()).usedCount, undefined);
});

test('lowering a voucher to zero competes atomically with its first redemption', async () => {
  const code = 'ZERO16C';
  const voucher = await Promotion.create({ type: 'VOUCHER', code, usageLimit: 1, discountValue: '10K', expiryDate: '31/12/2099' });
  const slot = await makeShowtime(32);
  const path = '/admin/promotions/' + voucher.id + '/limits';
  const [sale, edit] = await Promise.all([
    checkout(slot, first, ['A1'], { voucherCode: code }),
    request(path, { account: admin, method: 'PATCH', data: { usageLimit: 0 } }),
  ]);
  const saved = await Promotion.findById(voucher.id).lean();
  if (sale.status === 201) {
    assert.equal(edit.status, 409);
    assert.equal(saved.usageLimit, 1);
    assert.equal(saved.usedCount, 1);
  } else {
    assert.equal(sale.data.code, 'VOUCHER_EXHAUSTED');
    assert.equal(edit.status, 200);
    assert.equal(saved.usageLimit, 0);
    assert.equal(saved.usedCount, 0);
  }
  assert.equal(await Booking.countDocuments({ 'priceSnapshot.voucherId': voucher._id }), saved.usedCount);
});

test('global concession catalog and tracked inventory work across nine rooms', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(Math.max(Date.now(), +new Date(movie.releaseDate))) });
  const config = { name: 'Current Admin combo', price: 89000, category: 'COMBO', stock: 10, isActive: true,
    image: '/images/combos/combo-family.png' };
  const create = fields => request('/admin/concessions', { account: admin, method: 'POST', data: { ...config, ...fields } });
  const current = await create();
  assert.equal(current.status, 201);
  const inactive = await create({ name: 'Stopped combo', isActive: false });
  const empty = await create({ name: 'Sold-out combo', stock: 0 });
  const roomTypes = ['IMAX Laser', 'Dolby Atmos', 'Gold Class'];
  const rooms = await Room.create(Array.from({ length: 9 }, (_, index) => ({
    name: 'Concessions fixture room ' + index, cinemaId: cinema._id, roomNumber: index + 1,
    roomType: roomTypes[Math.floor(index / 3)],
  })));
  const slots = await Showtime.create(rooms.map(room => ({
    movieId: movie._id, cinemaId: cinema._id, roomId: room._id, roomName: room.name,
    startTime: new Date(Date.now() + 48 * 3600000), price: 130000,
  })));
  const slotIds = slots.map(slot => slot._id);
  try {
    await ShowtimeSeat.insertMany(slots.flatMap(slot => [1, 2].map(col => ({
      showtimeId: slot._id, roomId: slot.roomId, row: 'A', col, seatNumber: 'A' + col, type: 'STANDARD',
    }))));
    const edit = {
      ...config, name: 'Updated Admin combo', image: '/images/combos/combo-solo.png', price: 91000, expectedStock: 10,
    };
    const url = '/admin/concessions/' + current.data.id;
    assert.equal((await request(url, { account: first, method: 'PUT', data: edit })).status, 403);
    assert.equal((await request(url, { account: admin, method: 'PUT', data: edit })).status, 200);
    const stopped = new Set([inactive.data.id, empty.data.id]);
    const adminMenu = await request('/admin/concessions', { account: admin });
    assert.equal(adminMenu.data.filter(item => stopped.has(item.id)).length, 2);
    let lastOrder;
    for (const [index, slot] of slots.entries()) {
      const menu = await request('/concessions?showtimeId=' + slot.id);
      assert.equal(menu.status, 200);
      assert.ok(menu.data.every(item => !stopped.has(item.id)));
      const item = menu.data.find(item => item.id === current.data.id);
      assert.equal(item.name, edit.name);
      assert.equal(item.image, edit.image);
      assert.equal(item.price, edit.price);
      assert.equal(item.stock, index === 0 ? 10 : 9 - index);
      const options = { combos: [{ id: item.id, quantity: index === 0 ? 2 : 1 }], popcornFlavor: 'caramel' };
      const key = randomUUID();
      const result = await checkout(slot, first, ['A1'], options, key);
      assert.equal(result.status, 201, JSON.stringify(result.data));
      const { booking } = result.data;
      const line = booking.priceSnapshot.combos[0];
      assert.deepEqual([line.price, line.flavor, line.quantity], [96000, 'caramel', options.combos[0].quantity]);
      assert.equal(booking.totalAmount, booking.priceSnapshot.tickets[0].price + line.price * line.quantity);
      lastOrder = { booking, key, options };
    }
    const lastSlot = slots.at(-1);
    const stockConflict = await checkout(lastSlot, second, ['A2'], lastOrder.options);
    assert.equal(stockConflict.status, 409);
    assert.equal(stockConflict.data.code, 'CONCESSION_UNAVAILABLE');
    assert.equal(await ShowtimeSeat.exists({ showtimeId: lastSlot._id, seatNumber: 'A2', status: 'AVAILABLE' }).then(Boolean), true);
    assert.equal((await request('/concessions')).data.some(item => item.id === current.data.id), false);
    const replay = await checkout(lastSlot, first, ['A1'], lastOrder.options, lastOrder.key);
    assert.equal(replay.data.booking.id, lastOrder.booking.id);
    const cancelled = await request('/bookings/' + lastOrder.booking.id + '/cancel', { account: first, method: 'POST' });
    assert.equal(cancelled.status, 200);
    assert.equal((await request('/concessions')).data.find(item => item.id === current.data.id).stock, 1);
    assert.equal((await request(url, { account: admin, method: 'PUT', data: edit })).status, 409);
  } finally {
    await Promise.all([
      Booking.deleteMany({ showtimeId: { $in: slotIds } }),
      ShowtimeSeat.deleteMany({ showtimeId: { $in: slotIds } }),
      Showtime.deleteMany({ _id: { $in: slotIds } }),
      Room.deleteMany({ _id: { $in: rooms.map(room => room._id) } }),
      Concession.deleteMany({ _id: { $in: [current.data.id, inactive.data.id, empty.data.id] } }),
    ]);
  }
});

test('admin routes require a valid admin account and reject expired tokens', { skip }, async () => {
  const route = '/admin/bookings';
  assert.equal((await request(route)).status, 401);
  assert.equal((await request(route, { account: first })).status, 403);
  assert.equal((await request(route, { auth: token(admin, { expiresIn: -1 }) })).status, 401);
  assert.equal((await request(route, { account: admin })).status, 200);
});

test('Admin bookings share VN date filters, pagination, five KPIs and Excel across date axes', async t => {
  const slot = await makeShowtime(48);
  await Showtime.updateOne({ _id: slot._id }, { startTime: new Date('2028-02-01T00:00:00+07:00') });
  const prefix = 'ADMIN-DATE-' + randomUUID();
  const common = { showtimeId: slot._id, customerName: 'Isolated QA', totalAmount: 200,
    createdAt: new Date('2028-01-31T23:59:59+07:00') };
  await Booking.collection.insertMany([
    ...Array.from({ length: 31 }, (_, i) => ({ ...common, bookingCode: prefix + '-paid-' + i,
      status: 'PAID', paymentStatus: i === 0 ? 'VERIFIED' : 'SIMULATED' })),
    { ...common, bookingCode: prefix + '-cancel', status: 'CANCELLED', paymentStatus: 'SIMULATED',
      cancelledAt: new Date('2028-02-29T00:00:00+07:00') },
    { ...common, bookingCode: prefix + '-legacy', status: 'CANCELLED', paymentStatus: 'SIMULATED',
      updatedAt: new Date('2028-02-29T00:00:00+07:00') },
  ]);
  t.after(() => Booking.deleteMany({ showtimeId: slot._id }));
  const query = params => new URLSearchParams({ search: prefix, ...params });
  const list = async params => {
    const response = await request('/admin/bookings?' + query(params), { account: admin });
    assert.equal(response.status, 200);
    return response.data;
  };
  const booked = { bookedFrom: '2028-01-31', bookedTo: '2028-01-31' };
  const all = await list(booked);
  assert.deepEqual(all.stats, { total: 33, paid: 31, cancelled: 2, verifiedRevenue: 200, simulatedRevenue: 6000 });
  assert.equal(all.bookings.length, 30);
  const secondPage = await list({ ...booked, page: 2 });
  assert.equal(secondPage.bookings.length, 3);
  assert.deepEqual(secondPage.stats, all.stats);
  assert.equal((await list({ status: 'CANCELLED' })).total, 2);
  assert.equal((await list({ showFrom: '2028-02-01', showTo: '2028-02-29' })).total, 33);
  assert.equal((await list({ showFrom: '2028-01-01', showTo: '2028-01-31' })).total, 0);
  const cancelPeriod = { cancelFrom: '2028-02-29', cancelTo: '2028-02-29' };
  const cancelled = await list(cancelPeriod);
  assert.equal(cancelled.total, 1);
  assert.equal(cancelled.bookings[0].bookingCode, prefix + '-cancel');
  assert.equal((await list({ ...cancelPeriod, status: 'PAID' })).total, 0);
  const response = await fetch(url + '/admin/bookings/export?' + query(booked),
    { headers: { authorization: 'Bearer ' + token(admin) } });
  assert.equal(response.status, 200);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(await response.arrayBuffer()));
  assert.equal(workbook.getWorksheet('Đơn vé 1').rowCount, 34);
  assert.deepEqual(workbook.getWorksheet('Tổng hợp').getColumn(2).values.slice(1), [33, 31, 2, 200, 6000]);
  const otherMovie = await Movie.create({ title: 'Phim lịch sử QA', genre: 'Drama', posterUrl: '/fixture', duration: 95, status: 'ENDED' });
  t.after(() => Movie.deleteOne({ _id: otherMovie._id }));
  await Booking.collection.insertOne({ ...common, bookingCode: prefix + '-historical', movieId: otherMovie._id,
    status: 'PAID', paymentStatus: 'SIMULATED' });
  const reference = await Showtime.findById(slot._id).select('movieId').lean();
  const only = await list({ ...booked, status: 'PAID', movieIds: String(otherMovie._id) });
  assert.equal(only.total, 1);
  assert.equal(only.stats.simulatedRevenue, 200);
  assert.deepEqual(only.movies.map(item => String(item._id)).sort(), [String(reference.movieId), String(otherMovie._id)].sort());
  const multiple = await list({ ...booked, status: 'PAID', movieIds: [reference.movieId, otherMovie._id].join(',') });
  assert.equal(multiple.total, 32);
  assert.equal((await list({ ...booked, status: 'CANCELLED', movieIds: 'none' })).total, 0);
  assert.deepEqual((await list({ ...booked, status: 'CANCELLED' })).movies.map(item => String(item._id)), [String(reference.movieId)]);
  const selectedExport = await fetch(url + '/admin/bookings/export?' + query({ ...booked, movieIds: String(otherMovie._id) }),
    { headers: { authorization: 'Bearer ' + token(admin) } });
  await workbook.xlsx.load(Buffer.from(await selectedExport.arrayBuffer()));
  assert.deepEqual(workbook.getWorksheet('Tổng hợp').getColumn(2).values.slice(1), [1, 1, 0, 0, 200]);
});

test('tokens issued by the normal login route work for customer and admin APIs', { skip }, async () => {
  const login = account => request('/auth/login', {
    method: 'POST', data: { identifier: account.email, password: 'isolated-test-password' },
  });
  const customerLogin = await login(first);
  assert.equal(customerLogin.status, 200, JSON.stringify(customerLogin.data));
  assert.equal((await request('/bookings/my-bookings', { auth: customerLogin.data.token })).status, 200);
  const adminLogin = await login(admin);
  assert.equal(adminLogin.status, 200, JSON.stringify(adminLogin.data));
  assert.equal((await request('/admin/bookings', { auth: adminLogin.data.token })).status, 200);
  assert.equal((await request('/auth/avatar', { method: 'PUT', data: { avatar: '/test', userId: String(second._id) } })).status, 401);
});

test('retired hold endpoint never changes seat inventory', { skip }, async () => {
  const slot = await makeShowtime(40);
  assert.equal((await request('/bookings/hold', { method: 'POST', data: { showtimeId: String(slot._id), seatNumbers: ['A1'] } })).status, 401);
  const holdRes = await request('/bookings/hold', { account: first, method: 'POST', data: { showtimeId: String(slot._id), seatNumbers: ['A1'] } });
  assert.equal(holdRes.status, 410);
  assert.equal(await Booking.countDocuments({ showtimeId: slot._id }), 0);
  const seatDoc = await ShowtimeSeat.findOne({ showtimeId: slot._id, seatNumber: 'A1' });
  assert.equal(seatDoc.status, 'AVAILABLE');
  assert.equal(seatDoc.holdOwnerId, null);
});

test('checkout recomputes prices, discounts, grants ownership and replays the request once', { skip }, async () => {
  const slot = await makeShowtime(41);
  const key = '32e102f0-0367-4848-a18f-6358deeaa112';
  const selections = { combos: [{ id: String(combo._id), quantity: 2 }], voucherCode: 'TEST20' };
  const created = await checkout(slot, first, ['A1', 'A2'], selections, key);
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.booking.totalAmount, 320000);
  assert.equal(created.data.booking.paymentStatus, 'SIMULATED');
  const replay = await request('/bookings/checkout', {
    account: first,
    method: 'POST',
    key,
    data: {
      showtimeId: String(slot._id),
      seatNumbers: ['A1', 'A2'],
      customerName: first.name,
      customerPhone: first.phone,
      totalAmount: 1,
      ...selections,
    },
  });
  assert.equal(replay.data.booking.id, created.data.booking.id);
  assert.equal(await Booking.countDocuments({ showtimeId: slot._id }), 1);
  const owner = await request('/bookings/my-bookings', { account: first });
  assert.ok(owner.data.some(booking => booking.id === created.data.booking.id));
  const foreign = await request('/bookings/' + created.data.booking.bookingCode, { account: second });
  assert.equal(foreign.status, 404);
  assert.equal((await request('/bookings/' + created.data.booking.id + '/cancel', { account: second, method: 'POST' })).status, 404);
});

test('concurrent multi-seat claims commit at most one complete competing booking', { skip }, async () => {
  const slot = await makeShowtime(42);
  const results = await Promise.all([checkout(slot, first, ['A1', 'A2']), checkout(slot, second, ['A2', 'B1'])]);
  assert.deepEqual(results.map(result => result.status).sort(), [201, 409]);
  assert.equal(await ShowtimeSeat.countDocuments({ showtimeId: slot._id, status: 'BOOKED' }), 2);
  assert.equal(await Booking.countDocuments({ showtimeId: slot._id }), 1);
  const anotherSlot = await makeShowtime(43);
  assert.equal((await checkout(anotherSlot, second, ['A2'])).status, 201);
});

test('cancel releases owned seats and a cancelled QR cannot be checked in', { skip }, async () => {
  const slot = await makeShowtime(45);
  const { data } = await checkout(slot, first, ['A1']);
  const path = '/bookings/' + data.booking.id + '/cancel';
  const response = await request(path, { method: 'POST', account: first });
  assert.equal(response.status, 200);
  assert.equal(response.data.refundStatus, 'SIMULATED');
  const cancellation = await Booking.findById(data.booking.id).select('+cancelledBy +cancelledByRole').lean();
  assert.ok(cancellation.cancelledAt instanceof Date);
  assert.equal(cancellation.cancelledByRole, 'CUSTOMER');
  assert.equal(String(cancellation.cancelledBy), String(first._id));
  assert.equal((await request(path, { method: 'POST', account: first })).status, 400);
  assert.equal((await request('/bookings/check-in', { method: 'POST', account: admin, data: { qrToken: data.booking.qrToken } })).status, 404);
  assert.equal((await ShowtimeSeat.findOne({ showtimeId: slot._id, seatNumber: 'A1' })).status, 'AVAILABLE');
});

test('failed exchange keeps the original seat and successful exchange rotates QR', { skip }, async () => {
  const source = await makeShowtime(49);
  const destination = await makeShowtime(50);
  await checkout(destination, second, ['A1']);
  const { data } = await checkout(source, first, ['A1']);
  const path = '/bookings/' + data.booking.id + '/exchange';
  const exchange = (seat, options = {}) => request(path, { method: 'POST', account: first, data: {
    targetShowtimeId: String(destination._id), newSeatNumbers: [seat], ...options,
  } });
  assert.equal((await exchange('A1')).status, 409);
  assert.equal((await Booking.findById(data.booking.id)).qrToken, data.booking.qrToken);
  assert.equal((await ShowtimeSeat.findOne({ showtimeId: source._id, seatNumber: 'A1' })).status, 'BOOKED');
  await Showtime.updateOne({ _id: destination._id }, { $set: { price: 150000 } });
  const quote = await exchange('A2', { quote: true });
  assert.equal(quote.data.priceDiff, 20000);
  assert.equal((await exchange('A2')).status, 409);
  const exchanged = await exchange('A2', { confirmedAmount: quote.data.priceDiff });
  assert.equal(exchanged.status, 200, JSON.stringify(exchanged.data));
  assert.notEqual(exchanged.data.booking.qrToken, data.booking.qrToken);
  assert.equal(exchanged.data.priceDiff, 20000);
  assert.equal(exchanged.data.booking.exchangeHistory.at(-1).paymentAmount, 20000);
  const { default: statistics } = await import('../src/services/statisticsService.js');
  const [sourceStats, destinationStats] = await Promise.all([
    statistics.getShowtimeDetailStats(source._id),
    statistics.getShowtimeDetailStats(destination._id),
  ]);
  assert.equal(sourceStats.stats.totalRevenue, 0);
  assert.equal(destinationStats.stats.totalRevenue, 280000);

  assert.equal((await request('/bookings/check-in', { method: 'POST', account: admin, data: { qrToken: data.booking.qrToken } })).status, 404);
  assert.equal((await ShowtimeSeat.findOne({ showtimeId: source._id, seatNumber: 'A1' })).status, 'AVAILABLE');
});

test('same-price exchange and cheaper exchange settle without charging real funds', async () => {
  const source = await makeShowtime(60);
  const samePrice = await makeShowtime(61);
  const cheaper = await makeShowtime(62);
  await Showtime.updateOne({ _id: cheaper._id }, { $set: { price: 100000 } });
  const checkoutResult = await checkout(source, first, ['A1']);
  const id = checkoutResult.data.booking.id;
  const exchange = (slot, amount) => request('/bookings/' + id + '/exchange', {
    account: first, method: 'POST', data: { targetShowtimeId: String(slot._id), newSeatNumbers: ['A2'], confirmedAmount: amount },
  });
  assert.equal((await exchange(samePrice, 0)).data.priceDiff, 0);
  const refund = await exchange(cheaper, -30000);
  assert.equal(refund.status, 200, JSON.stringify(refund.data));
  assert.equal(refund.data.booking.exchangeHistory.at(-1).refundStatus, 'SIMULATED');
  assert.equal(refund.data.booking.exchangeHistory.at(-1).refundAmount, 30000);
  const cancellation = await request('/bookings/' + id + '/cancel', { method: 'POST', account: first });
  assert.equal(cancellation.data.refundStatus, 'SIMULATED');
  assert.equal(cancellation.data.refundAmount, 100000);
});

test('chatbot confirmation hands off to checkout without writing tickets or seats', async () => {
  const { handleSmartBookingTurn } = await import('../src/services/ai/smartBookingService.js');
  const slot = await makeShowtime(85);
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(slot.startTime);
  const bookingLink = '/booking/seat/' + slot.id;
  const response = await handleSmartBookingTurn({
    userMessage: 'Xác nhận',
    entities: { isConfirmAction: true },
    sessionContext: { bookingFlow: { active: true, step: 'CONFIRM', movieId: movie.id, showtimeId: slot.id,
      ticketQuantity: 1, dateKey: day, selectedSeats: ['A1'] } },
    contextData: { movies: [{ _id: movie._id, title: movie.title, status: 'NOW_SHOWING',
      showtimes: [{ showtimeId: slot.id, dateKey: day, bookingLink, availableSeats: 3, priceStandard: 130000 }] }] },
  });
  assert.ok(response.reply.includes(bookingLink), response.reply);
  assert.equal(await Booking.countDocuments({ showtimeId: slot._id }), 0);
  assert.equal(await ShowtimeSeat.countDocuments({ showtimeId: slot._id, status: 'AVAILABLE' }), 3);
});

test('only one concurrent admin scan checks in the whole booking', { skip }, async () => {
  const slot = await makeShowtime(46);
  const { data } = await checkout(slot, first, ['A1', 'A2']);
  const scan = account => request('/bookings/check-in', { account, method: 'POST', data: { qrToken: data.booking.qrToken } });
  assert.equal((await scan(first)).status, 403);
  const scans = await Promise.all([scan(admin), scan(admin)]);
  assert.equal(scans.filter(result => result.status === 200).length, 1);
  assert.equal(scans.find(result => result.status === 200).data.booking.seats, 'A1, A2');
  assert.notEqual((await scan(admin)).status, 200);
});

test('physical room overlap is rejected and room identity cannot be edited', { skip }, async () => {
  const overlapRoom = await Room.create({ name: 'Overlap fixture room', cinemaId: cinema._id, roomType: 'IMAX Laser', totalSeats: 3 });
  const nextDay = businessDate(new Date(Date.now() + 24 * 3600000));
  const startTime = new Date(`${nextDay}T09:30:00+07:00`).toISOString();
  const data = { movieId: String(movie._id), roomId: overlapRoom.id, startTime };
  const created = await request('/admin/showtimes', { method: 'POST', account: admin, data });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(await ShowtimeSeat.countDocuments({ showtimeId: created.data.showtime.id }), 3);
  assert.equal((await request('/admin/showtimes', { method: 'POST', account: admin, data })).status, 409);
  assert.equal((await request('/admin/showtimes/' + created.data.showtime.id, { method: 'PUT', account: admin, data: { roomId: String(room._id) } })).status, 400);
});

test('a failed booking insert aborts claimed seats', { skip }, async () => {
  const slot = await makeShowtime(70);
  const originalCreate = Booking.create;
  Booking.create = async () => { throw new Error('Simulated persistence failure'); };
  try {
    assert.equal((await checkout(slot, first, ['A1', 'A2'])).status, 503);
  } finally {
    Booking.create = originalCreate;
  }
  assert.equal(await Booking.countDocuments({ showtimeId: slot._id }), 0);
  assert.equal(await ShowtimeSeat.countDocuments({ showtimeId: slot._id, status: 'BOOKED' }), 0);
  assert.equal(await ShowtimeSeat.countDocuments({ showtimeId: slot._id, status: 'AVAILABLE' }), 3);
});

test('checkout rejects a past or unopened showtime and cancellation inside 24 hours', { skip }, async t => {
  // Keep all three showtimes inside a release window so this tests sales and cancellation.
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-12T12:00:00+07:00') });
  const releaseMovie = await Movie.create({
    title: 'Sales window fixture', posterUrl: '/test.jpg', genre: 'Test', duration: 100, releaseMonths: ['2026-12'],
  });
  const past = await makeShowtime(-1, releaseMovie);
  const future = await makeShowtime(9 * 24, releaseMovie);
  const imminent = await makeShowtime(23, releaseMovie);
  assert.equal((await checkout(past, first, ['A1'])).status, 400);
  assert.equal((await checkout(future, first, ['A1'])).status, 400);
  const { data } = await checkout(imminent, first, ['A1']);
  assert.equal((await request('/bookings/' + data.booking.id + '/cancel', { account: first, method: 'POST' })).status, 400);
  assert.equal(await ShowtimeSeat.countDocuments({ showtimeId: imminent._id, status: 'BOOKED' }), 1);
});

test('website availability agrees with Admin and distinguishes simulated vs verified revenue', { skip }, async () => {
  const slot = await makeShowtime(29);
  const dashboardBefore = await request('/admin/dashboard/stats', { account: admin });
  const purchase = await checkout(slot, first, ['A1']);
  assert.equal(purchase.status, 201);
  assert.equal(purchase.data.booking.paymentStatus, 'SIMULATED');
  const dashboardAfter = await request('/admin/dashboard/stats', { account: admin });
  assert.equal(dashboardBefore.status, 200);
  assert.equal(dashboardAfter.status, 200);
  assert.equal(dashboardAfter.data.stats.totalRevenue, dashboardBefore.data.stats.totalRevenue);
  assert.equal(dashboardAfter.data.stats.simulatedRevenue - dashboardBefore.data.stats.simulatedRevenue, 130000);
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(slot.startTime);
  await Movie.updateOne({ _id: movie._id }, { $set: { releaseDate: new Date(day + 'T00:00:00+07:00') } });
  let website;
  try {
    website = await request('/movies/' + movie._id + '/schedule?date=' + day);
  } finally {
    await Movie.updateOne({ _id: movie._id }, { $set: { releaseDate: movie.releaseDate } });
  }
  const adminView = await request('/admin/statistics/showtimes/' + slot._id, { account: admin });
  assert.equal(website.status, 200, JSON.stringify(website.data));
  assert.equal(adminView.status, 200, JSON.stringify(adminView.data));
  const listed = website.data.showtimes.find(item => item.id === String(slot._id));
  assert.equal(listed.priceMin, 130000);
  assert.equal(listed.priceMax, listed.priceMin);
  assert.equal(listed.availableSeats, 2);
  assert.equal(adminView.data.data.stats.availableCount, listed.availableSeats);
  // Thanh toán mô phỏng được tính vào tổng doanh thu trình diễn (simulatedRevenue), nhưng doanh thu thực đã xác minh (verifiedRevenue) vẫn bằng 0
  assert.equal(adminView.data.data.stats.verifiedRevenue, 0);
  assert.equal(adminView.data.data.stats.simulatedRevenue, 130000);
  assert.equal(adminView.data.data.stats.totalRevenue, 130000);

  await ShowtimeSeat.updateOne({ showtimeId: slot._id, seatNumber: 'A2' }, { $set: { type: 'VIP' } });
  await Movie.updateOne({ _id: movie._id }, { $set: { releaseDate: new Date(day + 'T00:00:00+07:00') } });
  try {
    const updated = await request('/movies/' + movie._id + '/schedule?date=' + day);
    const updatedSlot = updated.data.showtimes.find(item => item.id === String(slot._id));
    const seatView = await request('/showtimes/' + slot._id + '/seats');
    assert.equal(seatView.status, 200, JSON.stringify(seatView.data));
    assert.equal(updatedSlot.priceMin, seatView.data.ticketPrices.standard);
    assert.equal(updatedSlot.priceMax, seatView.data.ticketPrices.vip);
    assert.ok(updatedSlot.priceMax > updatedSlot.priceMin);
    const vipPurchase = await checkout(slot, second, ['A2']);
    assert.equal(vipPurchase.status, 201);
    assert.equal(vipPurchase.data.booking.totalAmount, updatedSlot.priceMax);
  } finally {
    await Movie.updateOne({ _id: movie._id }, { $set: { releaseDate: movie.releaseDate } });
  }
});

test('review identity comes from the verified account and stored demo votes are ignored', { skip }, async () => {
  const slot = await makeShowtime(6);
  const purchase = await checkout(slot, first, ['A1']);
  assert.equal(purchase.status, 201);
  await Showtime.updateOne({ _id: slot._id }, { $set: { startTime: new Date(Date.now() - 3600000) } });
  await Movie.updateOne({ _id: movie._id }, { $push: { reviews: { userName: 'Unverified demo', rating: 1, comment: 'demo' } } });
  const checkedIn = await request('/bookings/check-in', { method: 'POST', account: admin, data: { qrToken: purchase.data.booking.qrToken } });
  assert.equal(checkedIn.status, 200);
  await Showtime.updateOne({ _id: slot._id }, { $set: {
    startTime: new Date(Date.now() - 3 * 3600000), endTime: new Date(Date.now() - 3600000),
  } });
  const route = '/movies/' + movie._id + '/reviews';
  const payload = { userId: String(second._id), userName: second.name, comment: 'Verified customer', rating: 5 };
  assert.equal((await request(route, { method: 'POST', data: payload })).status, 401);
  assert.equal((await request(route, { method: 'POST', account: second, data: payload })).status, 403);
  const review = await request(route, { method: 'POST', account: first, data: payload });
  assert.equal(review.status, 201, JSON.stringify(review.data));
  assert.equal(review.data.rating, 5);
  assert.equal(review.data.reviews.length, 1);
  assert.equal(review.data.review.userId, String(first._id));
  assert.equal((await request(route + '/' + review.data.review._id, { method: 'DELETE', account: second })).status, 404);
});

test('authenticated overview responds on the isolated test dataset', { skip }, async t => {
  const start = performance.now();
  const overview = await request('/admin/statistics/overview?timeRange=today', { account: admin });
  t.diagnostic('Isolated authenticated GET: ' + Math.round(performance.now() - start) + ' ms');
  assert.equal(overview.status, 200, JSON.stringify(overview.data));
});

test('revenue breakdown separates verified, simulated, cancelled, refunded and CSV uses same totals', { skip }, async () => {
  const slot = await makeShowtime(33);
  const verified = await checkout(slot, first, ['A1']);
  const toRefund = await checkout(slot, first, ['A2']);
  const simulated = await checkout(slot, first, ['B1']);
  assert.equal(verified.status, 201);
  assert.equal(toRefund.status, 201);
  assert.equal(simulated.status, 201);
  await Booking.updateOne({ _id: verified.data.booking.id }, { $set: { paymentStatus: 'VERIFIED' } });
  await Booking.updateOne({ _id: toRefund.data.booking.id }, { $set: {
    status: 'CANCELLED', paymentStatus: 'VERIFIED', refundStatus: 'REFUNDED', refundAmount: 130000,
  } });
  const revenue = await request('/admin/statistics/revenue?timeRange=today', { account: admin });
  const csv = await request('/admin/statistics/export?type=revenue&timeRange=today', { account: admin });
  assert.equal(revenue.status, 200, JSON.stringify(revenue.data));
  const m = revenue.data.data.metrics;
  assert.equal(m.verifiedRevenue, 130000);
  assert.equal(m.simulatedRevenue, m.totalRevenue - 130000);
  assert.equal(m.totalRevenue, m.netRevenue);
  assert.equal(m.refundedAmount, 130000);
  assert.ok(m.cancelledAmount >= 130000);
  assert.equal(csv.status, 200);
  assert.match(csv.data, new RegExp(`Doanh thu thực đã xác minh,${m.verifiedRevenue}`));
  assert.match(csv.data, new RegExp(`Doanh thu mô phỏng,${m.simulatedRevenue}`));
  assert.match(csv.data, new RegExp(`Doanh thu thuần,${m.netRevenue}`));
});

test('physical batch transaction rejects overlapping times without a partial schedule', { skip }, async () => {
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' })
    .format(new Date(Date.now() + 5 * 86400000));
  const before = await Showtime.countDocuments();
  const release = await Movie.create({
    title: 'Batch overlap test', posterUrl: '/test.jpg', genre: 'Test', duration: 100, releaseDate: date,
  });
  const data = { roomIds: [String(room._id)], movieIds: [String(release._id)], startDate: date, endDate: date, timeSlots: ['13:00', '14:00'] };
  assert.equal((await request('/admin/showtimes/schedule-batch', { method: 'POST', account: admin, data })).status, 409);
  assert.equal(await Showtime.countDocuments(), before);
});

test('smart batch schedules by release window, independently of booking and showtime history', { skip }, async (t) => {
  const localDay = (date) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(date);
  const now = new Date();
  const [year, month] = localDay(now).split('-').map(Number);
  const monthDay = (offset, day) => new Date(Date.UTC(year, month + offset, day)).toISOString().slice(0, 10);
  const soon = monthDay(0, 15);
  const dates = [16, 17, 18].map(day => monthDay(0, day));
  const rooms = await Room.create(Array.from({ length: 9 }, (_, index) => ({
    cinemaId: cinema._id, name: `Batch Room ${index + 1}`, shortName: `BR${index + 1}`,
    roomNumber: index + 1, roomType: ['IMAX Laser', 'Dolby Atmos', 'Gold Class'][Math.floor(index / 3)],
    totalSeats: 88,
  })));
  const movieData = { posterUrl: '/test.jpg', genre: 'Test', duration: 120 };
  const [firstRelease, secondRelease, thirdRelease, expired, nextMonthRelease] = await Movie.create([
    { ...movieData, title: 'Batch first release', status: 'COMING_SOON', releaseDate: soon },
    { ...movieData, title: 'Batch second release', status: 'COMING_SOON', releaseDate: dates[0] },
    { ...movieData, title: 'Batch third release', status: 'COMING_SOON', releaseDate: dates[0] },
    { ...movieData, title: 'Batch expired release', releaseDate: soon, releaseEndDate: soon },
    { ...movieData, title: 'Batch next month release', status: 'COMING_SOON', releaseDate: monthDay(1, 2) },
  ]);
  const missingDurationId = (await Movie.collection.insertOne({ ...movieData, title: 'Batch missing duration', duration: null })).insertedId;
  const call = data => request('/admin/showtimes/schedule-batch', { account: admin, method: 'POST',
    data: data.movieIds.length > 1 ? { ...data, roomAssignments: data.roomIds.map((roomId, index) =>
      ({ roomId, movieId: data.movieIds[index % data.movieIds.length] })) } : data });
  const config = {
    movieIds: [firstRelease, secondRelease, thirdRelease].map(item => String(item._id)),
    roomIds: rooms.map(item => String(item._id)),
    startDate: dates[0], endDate: dates[2], scheduleMode: 'smart',
    targetSlotsPerRoom: 5, cleaningMinutes: 20, staggerRooms: false,
  };
  const before = await Promise.all([
    Showtime.countDocuments(), ShowtimeSeat.countDocuments(), Booking.find().sort({ _id: 1 }).lean(),
  ]);
  const revenuePath = '/admin/statistics/revenue?timeRange=today';
  const oldRevenue = await request(revenuePath, { account: admin });
  assert.equal(oldRevenue.status, 200);
  const single = { ...config, movieIds: [String(firstRelease._id)], roomIds: config.roomIds.slice(0, 1), startDate: soon, endDate: soon, targetSlotsPerRoom: 1 };
  const singlePreview = await call({ ...single, preview: true });
  assert.equal(await Showtime.countDocuments({ movieId: firstRelease._id }), 0);
  await t.test('TEST-08 preview identifies future, expired and missing-duration films in both modes', async () => {
    for (const optimizeMaxSlots of [false, true]) {
      const blocked = await call({ ...config, optimizeMaxSlots, preview: true, movieIds: [
        ...config.movieIds, String(missingDurationId),
      ], startDate: localDay(now), endDate: localDay(new Date(+now + 2 * 86400000)) });
      assert.equal(blocked.status, 200, JSON.stringify(blocked.data));
      assert.equal(blocked.data.validCount, 0);
      assert.equal(blocked.data.conflictCount, 0);
      assert.equal(blocked.data.requestedTotalSlots, optimizeMaxSlots ? 0 : 135);
      assert.match(blocked.data.allocationIssues.join(' '), /chưa đến ngày khởi chiếu/);
      assert.match(blocked.data.allocationIssues.join(' '), /thiếu dữ liệu thời lượng/);
    }
    const expiredPreview = await call({ ...config, movieIds: [String(expired._id)], roomIds: config.roomIds.slice(0, 1), preview: true });
    assert.equal(expiredPreview.data.validCount, 0);
    assert.match(expiredPreview.data.allocationIssues.join(' '), /đã hết thời gian phát hành/);
  });
  const confirm = (payload, plan) => call({
    ...payload, acceptRoomChanges: true, expectedValidCount: plan.validCount, expectedSignature: plan.validSignature,
  });
  await t.test('rejects invalid start ranges and a preview with stale seat pricing', async () => {
    assert.equal((await call({
      ...single, preview: true, firstShowtimeTime: '20:00', latestStartTime: '19:00',
    })).status, 400);
    assert.equal((await call({
      ...single, preview: true, scheduleMode: 'manual', timeSlots: ['22:31'],
    })).status, 400);
    const pricing = await ensurePricingConfig();
    const originalVipRates = Object.fromEntries(['weekday', 'weekend'].flatMap(day =>
      Object.entries(pricing.formats.IMAX[day]).map(([slot, rates]) =>
        [`formats.IMAX.${day}.${slot}.vip`, rates.vip])));
    try {
      await TicketPricingConfig.updateOne({ _id: pricing._id }, {
        $inc: Object.fromEntries(Object.keys(originalVipRates).map(path => [path, 1000])),
      });
      const refreshed = await call({ ...single, preview: true });
      assert.equal(refreshed.data.validSlots[0].priceVip, singlePreview.data.validSlots[0].priceVip + 1000);
      assert.equal(refreshed.data.validSlots[0].priceStandard, singlePreview.data.validSlots[0].priceStandard);
      assert.equal((await confirm(single, singlePreview.data)).status, 409);
      assert.equal(await Showtime.countDocuments({ movieId: firstRelease._id }), 0);
    } finally {
      await TicketPricingConfig.updateOne({ _id: pricing._id }, {
        $set: originalVipRates,
      });
    }
  });
  const singleResult = await confirm(single, singlePreview.data);
  await t.test('TEST-01 commits a movie with no existing showtimes', () => {
    assert.equal(singleResult.status, 200, JSON.stringify(singleResult.data));
    assert.equal(singleResult.data.totalCreatedShowtimes, 1);
  });
  const mixedDate = monthDay(0, 19);
  const mixedMovieIds = [String(firstRelease._id), String(secondRelease._id)];
  const mixedPayload = {
    ...single, movieIds: [...mixedMovieIds, String(missingDurationId)], roomIds: config.roomIds.slice(0, 3),
    startDate: mixedDate, endDate: mixedDate, targetSlotsPerRoom: 2,
  };
  const mixedPreview = await call({ ...mixedPayload, preview: true });
  const mixedResult = await confirm(mixedPayload, mixedPreview.data);
  await t.test('TEST-03 commits a mixed schedule while explaining the omitted film', () => {
    assert.equal(mixedResult.status, 200, JSON.stringify(mixedResult.data));
    assert.deepEqual(new Set(mixedResult.data.createdShowtimes.map(slot => slot.movieId)), new Set(mixedMovieIds));
    assert.match(mixedPreview.data.allocationIssues.join(' '), /thiếu dữ liệu thời lượng/);
  });
  const target = await call({ ...config, preview: true });
  await t.test('TEST-06 target mode allocates 135 slots at most and respects operating hours', () => {
    assert.equal(target.status, 200);
    assert.equal(target.data.requestedTotalSlots, 135);
    assert.equal(target.data.validCount, 135);
    for (const slot of target.data.validSlots) {
      assert.ok(slot.time >= '08:00' && slot.time <= '22:30');
      assert.ok(+new Date(slot.cleaningEndTime) <= +new Date(`${slot.date}T00:00:00+07:00`) + 26 * 3600000);
    }
  });
  let maxResult;
  await t.test('TEST-07 maximum mode produces more slots than a target of one and commits', async () => {
    const max = await call({ ...config, preview: true, optimizeMaxSlots: true, targetSlotsPerRoom: 1 });
    assert.equal(max.status, 200);
    assert.equal(max.data.slotAllocationMode, 'MAX');
    assert.ok(max.data.validCount > 27);
    assert.equal(max.data.unallocatedCount, 0);
    const payload = { ...single, roomIds: config.roomIds.slice(3, 4), optimizeMaxSlots: true };
    const preview = await call({ ...payload, preview: true });
    maxResult = await confirm(payload, preview.data);
    assert.equal(maxResult.status, 200, JSON.stringify(maxResult.data));
    assert.ok(maxResult.data.totalCreatedShowtimes > 1);
  });
  await t.test('maximum mode fits the three April durations without dropping the longest film', async () => {
    const longMovies = await Movie.create([148, 180, 192].map(duration => ({
      ...movieData, title: `Long release ${duration}`, duration, releaseDate: soon,
    })));
    const longCinema = await Cinema.create({ name: 'Long batch cinema', slug: 'long-batch-cinema',
      city: 'Da Nang', address: 'Fixture' });
    const longRooms = await Room.create(rooms.map(room => ({
      cinemaId: longCinema._id, name: 'Long ' + room.name, roomType: room.roomType, totalSeats: 88,
    })));
    const payload = {
      ...config, roomIds: longRooms.map(room => String(room._id)), movieIds: longMovies.map(item => String(item._id)),
      firstShowtimeTime: '09:30', latestStartTime: '22:30',
    };
    const [target, max] = await Promise.all([false, true].map(optimizeMaxSlots =>
      call({ ...payload, preview: true, optimizeMaxSlots })));
    assert(target.data.validCount > 0);
    assert(max.data.validCount >= target.data.validCount);
    for (const roomDay of max.data.roomDaySummaries) {
      const slate = max.data.validSlots.filter(slot => slot.roomId === roomDay.roomId && slot.date === roomDay.date);
      assert.equal(slate[0].time, '09:30');
      assert.equal(new Set(slate.map(slot => slot.movieId)).size, 1);
      assert(slate.length >= 4);
    }
  });
  const result = await confirm(config, target.data);
  await t.test('TEST-02 commits showtimes for three selected movies', () => {
    assert.equal(result.status, 200, JSON.stringify(result.data));
    assert.deepEqual(new Set(result.data.createdShowtimes.map(slot => slot.movieId)), new Set(config.movieIds));
  });
  await t.test('TEST-04 commits into nine independent physical rooms', () => {
    assert.deepEqual(new Set(result.data.createdShowtimes.map(slot => slot.roomId)), new Set(config.roomIds));
  });
  let crossMonthResult;
  await t.test('TEST-05 commits each movie only within its release month and after its release day', async () => {
    const firstDate = monthDay(1, 0);
    const gapDate = monthDay(1, 1);
    const nextDate = monthDay(1, 2);
    const today = localDay(now);
    assert.equal(canScheduleMovieInRange(firstRelease, firstDate, nextDate, today), true);
    assert.equal(canScheduleMovieInRange(nextMonthRelease, firstDate, nextDate, today), true);
    assert.equal(canScheduleMovieInRange(firstRelease, gapDate, nextDate, today), false);
    assert.equal(canScheduleMovieInRange(nextMonthRelease, firstDate, gapDate, today), false);
    const payload = { ...single, startDate: firstDate, endDate: nextDate,
      roomIds: config.roomIds.slice(0, 2), movieIds: [String(firstRelease._id), String(nextMonthRelease._id)] };
    const preview = await call({ ...payload, preview: true });
    assert.equal(preview.status, 200, JSON.stringify(preview.data));
    assert.deepEqual(preview.data.validSlots.map(slot => [slot.date, slot.movieId]), [
      [firstDate, String(firstRelease._id)], [nextDate, String(nextMonthRelease._id)],
    ]);
    assert.match(preview.data.allocationIssues.join(' '), /thuộc lịch phát hành tháng/);
    crossMonthResult = await confirm(payload, preview.data);
    assert.equal(crossMonthResult.status, 200, JSON.stringify(crossMonthResult.data));
    assert.deepEqual(crossMonthResult.data.createdShowtimes.map(slot => [localDay(new Date(slot.startTime)), slot.movieId]), [
      [firstDate, String(firstRelease._id)], [nextDate, String(nextMonthRelease._id)],
    ]);
  });
  await t.test('TEST-09 confirms real room overlap and rejects replay of the previous preview', async () => {
    const occupied = config.roomIds[0];
    const collision = await call({ ...config, movieIds: config.movieIds.slice(0, 1), roomIds: [occupied], endDate: dates[0], preview: true, firstShowtimeTime: '09:30', latestStartTime: '09:30' });
    assert.equal(collision.data.validCount, 0);
    assert.equal(collision.data.conflictCount, 1);
    assert.match(collision.data.conflictSlots[0].reason, /Trùng lịch trong cùng phòng/);
    assert.equal((await confirm(config, target.data)).status, 409);
  });
  await t.test('TEST-10 all new seats are unique and tied to their showtime and room', async () => {
    const created = [singleResult, mixedResult, maxResult, result, crossMonthResult].flatMap(response => response.data.createdShowtimes);
    const ids = created.map(slot => new mongoose.Types.ObjectId(slot.id));
    const seats = await ShowtimeSeat.aggregate([
      { $match: { showtimeId: { $in: ids } } },
      { $group: { _id: '$showtimeId', count: { $sum: 1 }, numbers: { $addToSet: '$seatNumber' }, rooms: { $addToSet: '$roomId' } } },
    ]);
    const slots = new Map(created.map(slot => [slot.id, slot]));
    assert.equal(seats.length, ids.length);
    for (const seat of seats) {
      assert.equal(seat.count, 88);
      assert.equal(seat.numbers.length, 88);
      assert.deepEqual(seat.rooms.map(String), [slots.get(String(seat._id)).roomId]);
    }
    assert.ok((await ShowtimeSeat.collection.indexes()).some(index => index.unique && index.key.showtimeId === 1 && index.key.seatNumber === 1));
  });
  await t.test('TEST-11 Admin and customer API return the same newly committed showtime', async () => {
    const id = singleResult.data.createdSlotIds[0];
    const adminList = await request(`/admin/showtimes?viewDate=${soon}&roomId=${config.roomIds[0]}`, { account: admin });
    const movieList = await request(`/movies/${firstRelease._id}/schedule?date=${soon}`);
    assert.equal(adminList.status, 200);
    assert.equal(movieList.status, 200);
    assert.ok((adminList.data.showtimes || adminList.data).some(slot => slot.id === id));
    assert.equal(movieList.data.showtimes.find(slot => slot.id === id)?.availableSeats, 88);
    const cinemaResult = await request(`/cinemas/${cinema._id}/showtimes?date=${soon}&view=published`);
    assert.equal(cinemaResult.status, 200);
    const publicSlot = cinemaResult.data.movies.flatMap(item => item.rooms.flatMap(room => room.showtimes)).find(slot => slot.id === id);
    assert.equal(publicSlot?.opensLater, true);
    assert.equal(publicSlot?.seatText, 'Sắp mở bán');
    assert.equal((await checkout({ _id: id }, first, ['A1'])).status, 400);
  });
  await t.test('TEST-12 bookings and revenue stay identical after successful batches', async () => {
    assert.deepEqual(await Booking.find().sort({ _id: 1 }).lean(), before[2]);
    const revenue = await request(revenuePath, { account: admin });
    assert.equal(revenue.status, 200);
    for (const key of ['verifiedRevenue', 'totalRevenue', 'netRevenue', 'refundedAmount']) {
      assert.equal(revenue.data.data.metrics[key], oldRevenue.data.data.metrics[key]);
    }
    const after = [await Showtime.countDocuments(), await ShowtimeSeat.countDocuments()];
    const createdCount = [singleResult, mixedResult, result, maxResult, crossMonthResult]
      .reduce((total, response) => total + response.data.totalCreatedShowtimes, 0);
    assert.deepEqual(after.map((count, index) => count - before[index]), [createdCount, createdCount * 88]);
    t.diagnostic(`MongoDB cô lập trước/sau: showtimes ${before[0]}/${after[0]}, seats ${before[1]}/${after[1]}, bookings ${before[2].length}/${before[2].length}`);
  });
});

test('deactivating a movie preserves its showtimes, seats, and bookings', { skip }, async () => {
  const slot = await makeShowtime(31);
  const { data } = await checkout(slot, first, ['A1']);
  assert.equal((await request('/admin/movies/' + movie._id, { method: 'DELETE', account: admin })).status, 200);
  assert.equal((await Movie.findById(movie._id)).status, 'ENDED');
  assert.equal((await Showtime.findById(slot._id)).isLocked, true);
  assert.equal(await ShowtimeSeat.countDocuments({ showtimeId: slot._id }), 3);
  assert.ok(await Booking.exists({ _id: data.booking.id }));
  await Movie.findByIdAndUpdate(movie._id, { status: 'NOW_SHOWING' });
});

test('Group B protection: direct DELETE returns 409 and CANCEL_WITH_REFUND preserves history, invalidates QR, updates stats and is idempotent', { skip }, async () => {
  const slot = await makeShowtime(44);
  const purchase = await checkout(slot, first, ['A1']);
  assert.equal(purchase.status, 201);
  const path = '/admin/showtimes/' + slot._id;

  // 1. DELETE trực tiếp suất Nhóm B (đã có vé) phải trả về 409 Conflict
  const directDelete = await request(path, { account: admin, method: 'DELETE' });
  assert.equal(directDelete.status, 409, JSON.stringify(directDelete.data));
  assert.equal(directDelete.data.hasBookings, true);
  assert.equal((await Showtime.findById(slot._id)).cancelledAt, undefined);

  // 2. CANCEL_WITH_REFUND hợp lệ thực hiện hủy mềm
  const cancelled = await request(path, {
    account: admin,
    method: 'DELETE',
    data: { action: 'CANCEL_WITH_REFUND', reason: 'Bảo trì máy chiếu' },
  });
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.data));
  assert.deepEqual(cancelled.data.affectedOrders, [purchase.data.booking.bookingCode]);

  // 3. Lịch sử suất chiếu và đơn đặt vé được bảo toàn
  const updatedSlot = await Showtime.findById(slot._id);
  assert.ok(updatedSlot.cancelledAt);
  assert.equal(updatedSlot.isLocked, true);
  const booking = await Booking.findById(purchase.data.booking.id);
  assert.equal(booking.status, 'CANCELLED');
  assert.equal(booking.qrToken, null);
  assert.equal(booking.refundStatus, 'SIMULATED');
  assert.equal(booking.refundAmount, booking.totalAmount);
  assert.equal(await ShowtimeSeat.countDocuments({ showtimeId: slot._id, status: 'AVAILABLE' }), 3);

  // 4. QR của vé đã hủy không thể check-in
  const checkInRes = await request('/bookings/check-in', {
    method: 'POST',
    account: admin,
    data: { qrToken: purchase.data.booking.qrToken },
  });
  assert.equal(checkInRes.status, 404);

  // 5. Thống kê doanh thu của suất chiếu bị hủy về 0
  const adminView = await request('/admin/statistics/showtimes/' + slot._id, { account: admin });
  assert.equal(adminView.status, 200);
  assert.equal(adminView.data.data.stats.totalRevenue, 0);

  // 6. Suất chiếu bị hủy không còn xuất hiện trên Website
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(slot.startTime);
  await Movie.updateOne({ _id: movie._id }, { $set: { releaseDate: new Date(day + 'T00:00:00+07:00') } });
  const website = await request('/movies/' + movie._id + '/schedule?date=' + day);
  assert.equal(website.status, 200);
  assert.equal(website.data.showtimes.some((s) => s.id === String(slot._id)), false);

  // 7. Gửi lại CANCEL_WITH_REFUND không tạo hoàn tiền trùng lặp (idempotent)
  const retryCancel = await request(path, {
    account: admin,
    method: 'DELETE',
    data: { action: 'CANCEL_WITH_REFUND', reason: 'Thử lại' },
  });
  assert.equal(retryCancel.status, 200);
  assert.equal(retryCancel.data.alreadyCancelled, true);
  assert.equal(await Booking.countDocuments({ showtimeId: slot._id }), 1);

  assert.equal((await request(path + '/toggle-lock', { account: admin, method: 'PUT' })).status, 409);
});

test('STAT-T01..T06 and T08: historical periods, revenue, refunds, seat scope, expenses and CSV', async () => {
  const { default: statistics } = await import('../src/services/statisticsService.js');
  const { default: Expense } = await import('../src/models/Expense.js');
  const { parseDateFilter } = await import('../src/utils/statisticsUtils.js');
  const reportCinema = await Cinema.create({ name: 'Phase 02 Cinema', slug: 'phase02-cinema', address: 'Test' });
  const reportMovie = await Movie.create({
    title: 'Phase 02 report movie', posterUrl: '/test.jpg', genre: 'Test', duration: 100,
  });
  const oct = { timeRange: 'by_month', month: 10, year: 2026, movieId: String(reportMovie._id) };
  const nov = { ...oct, month: 11 };
  const empty = { ...oct, year: 2025 };
  const today = new Date('2027-01-01T05:00:00.000+07:00');

  assert.equal(parseDateFilter({ timeRange: 'yesterday', now: today }).end.toISOString(), '2026-12-31T16:59:59.999Z');
  assert.equal(parseDateFilter({ timeRange: 'this_week', now: today }).start.toISOString(), '2026-12-27T17:00:00.000Z');
  assert.equal(parseDateFilter({ timeRange: '7_days', now: today }).start.toISOString(), '2026-12-25T17:00:00.000Z');
  assert.equal(parseDateFilter('custom', '2028-02-29', '2028-02-29').end.toISOString(), '2028-02-29T16:59:59.999Z');
  assert.throws(() => parseDateFilter('custom', '2027-02-29', '2027-03-01'), { statusCode: 400 });
  assert.throws(() => parseDateFilter('custom', '2027-03-02', '2027-03-01'), { statusCode: 400 });
  assert.throws(() => parseDateFilter('by_month', null, null, 13, 2026), { statusCode: 400 });
  for (const year of [2025, 2026, 2027]) {
    for (let month = 1; month <= 12; month++) {
      const p = parseDateFilter({ timeRange: 'by_month', month, year });
      assert.equal(p.year, year);
      assert.equal(p.month, month);
    }
  }

  const fixtureRoom = await Room.create({
    name: 'Statistics Dolby', roomNumber: 4, roomType: 'Dolby Atmos',
    cinemaId: reportCinema._id, totalSeats: 4,
  });
  const otherMovie = await Movie.create({ title: 'Statistics no sales', posterUrl: '/test.jpg', genre: 'Test', duration: 100 });
  const showtime = (movieId, startTime, slotRoom = fixtureRoom) => Showtime.create({
    movieId, roomId: slotRoom._id, roomName: slotRoom.name, cinemaId: reportCinema._id,
    startTime: new Date(startTime), price: 999999,
  });
  const [bookedSlot, emptySlot] = await Promise.all([
    showtime(reportMovie._id, '2026-11-01T00:00:00+07:00'),
    showtime(otherMovie._id, '2026-11-03T13:00:00+07:00'),
  ]);
  const order = (bookingCode, createdAt, extra = {}) => ({
    bookingCode, createdAt: new Date(createdAt), updatedAt: new Date('2027-09-01T00:00:00Z'),
    showtimeId: bookedSlot._id, seats: 'A1', totalAmount: 100, status: 'PAID',
    paymentStatus: 'SIMULATED', ...extra,
  });
  await Booking.collection.insertMany([
    order('P02-OCT', '2026-10-31T23:59:59.999+07:00', { concessions: 'legacy combo' }),
    order('P02-NOV', '2026-11-01T00:00:00+07:00', { paymentStatus: 'VERIFIED', totalAmount: 200, customerName: 'Phase 02 customer', customerPhone: '0911111111' }),
    order('P02-RV', '2026-11-01T01:00:00+07:00', { status: 'CANCELLED', paymentStatus: 'VERIFIED', refundStatus: 'REFUNDED', refundAmount: 80 }),
    order('P02-RS', '2026-11-01T02:00:00+07:00', { status: 'CANCELLED', refundStatus: 'SIMULATED', refundAmount: 60 }),
    order('P02-RP', '2026-11-01T03:00:00+07:00', { status: 'CANCELLED', refundStatus: 'PENDING', refundAmount: 20 }),
    order('P02-MISSING', '2026-11-01T03:30:00+07:00', { status: 'CANCELLED', refundStatus: 'SIMULATED' }),
    order('P02-DEFAULTZERO', '2026-11-01T03:35:00+07:00', { status: 'CANCELLED', refundStatus: 'SIMULATED', refundAmount: 0 }),
    order('P02-NONE', '2026-11-01T03:40:00+07:00', { status: 'CANCELLED', refundStatus: 'NONE' }),
    order('P02-P', '2026-11-01T04:00:00+07:00', { status: 'PENDING', paymentStatus: 'PENDING' }),
    order('P02-F', '2026-11-01T05:00:00+07:00', { paymentStatus: 'FAILED' }),
  ]);

  const noCost = await statistics.getRevenueStats(nov);
  assert.equal(noCost.metrics.hasExpenseData, false);
  assert.equal(noCost.metrics.profitKnown, false);
  assert.equal(noCost.metrics.profit, null);
  assert.equal(noCost.metrics.profitMargin, null);
  assert.equal(noCost.metrics.roi, null);
  const octoberRevenue = await statistics.getRevenueStats(oct);
  assert.equal(octoberRevenue.metrics.netRevenue, 100);
  assert.equal(octoberRevenue.metrics.unclassifiedRevenue, 100);
  const emptyRevenue = await statistics.getRevenueStats(empty);
  assert.equal(emptyRevenue.metrics.netRevenue, 0);
  assert.equal(emptyRevenue.metrics.ticketPercent, 0);
  assert.equal(emptyRevenue.metrics.concessionPercent, 0);
  assert.equal(emptyRevenue.monthlyBreakdown.length, 12);
  const emptyRankings = await statistics.getMoviesStats({ ...nov, movieId: String(otherMovie._id) });
  for (const key of ['topSold', 'topRevenue', 'topOccupancy', 'lowestSold']) {
    assert.equal(emptyRankings.rankings[key], null);
  }

  const expense = (costCode, amount, extra = {}) => ({
    costCode, title: costCode, date: new Date('2026-11-02T00:00:00+07:00'),
    type: 'OTHER', amount, ...extra,
  });
  await Expense.create(expense('P02-ZERO', 0, { movieId: reportMovie._id }));
  const zeroCost = await statistics.getRevenueStats(nov);
  assert.equal(zeroCost.metrics.profitKnown, true);
  assert.equal(zeroCost.metrics.profit, 200);
  assert.equal(zeroCost.metrics.roi, null);

  await Expense.create([
    expense('P02-SHARED', 1001, { cinemaId: reportCinema._id }),
    expense('P02-FILM-ROOM', 100, { movieId: reportMovie._id, roomId: fixtureRoom._id }),
    expense('P02-ROOM', 20, { roomId: fixtureRoom._id }),
    expense('P02-NOSLOT', 50, { date: new Date('2025-10-01T00:00:00+07:00') }),
  ]);

  const fixtureSeats = [
    ['A1', 'BOOKED'],
    ['A2', 'HOLDING', new Date(Date.now() + 3_600_000)],
    ['A3', 'HOLDING', new Date(Date.now() - 3_600_000)],
    ['A4', 'AVAILABLE'],
  ];
  await ShowtimeSeat.collection.insertMany(fixtureSeats.map(([seatNumber, status, holdExpiresAt], index) => ({
    showtimeId: bookedSlot._id, roomId: fixtureRoom._id, seatNumber, status,
    row: 'A', col: index + 1, type: 'STANDARD', holdExpiresAt,
  })));

  const scope = { ...nov, roomId: String(fixtureRoom._id), roomType: 'Dolby Atmos' };
  const [overview, revenue, movies, detail, showtimes, slot, year, noSlotCost] = await Promise.all([
    statistics.getOverviewStats(scope),
    statistics.getRevenueStats(scope),
    statistics.getMoviesStats(scope),
    statistics.getMovieDetailStats(reportMovie._id, scope),
    statistics.getShowtimesStats(scope),
    statistics.getShowtimeDetailStats(bookedSlot._id),
    statistics.getRevenueStats({ timeRange: 'this_year', year: 2026, cinemaId: String(reportCinema._id) }),
    statistics.getRevenueStats({ ...empty, movieId: 'ALL' }),
  ]);

  assert.equal(revenue.metrics.netRevenue, 200);
  assert.equal(revenue.metrics.verifiedRefundedAmount, 80);
  assert.equal(revenue.metrics.simulatedRefundedAmount, 60);
  assert.equal(revenue.metrics.totalRefundedAmount, 140);
  assert.equal(revenue.metrics.pendingRefundAmount, 20);
  assert.equal(revenue.metrics.cancelledAmount, 600);
  assert.equal(revenue.metrics.missingRefundAmountCount, 2);
  assert.equal(overview.kpis.netRevenue.missingRefundAmountCount, 2);
  assert.deepEqual(revenue.revenueChartData.map((day) => day.fullDate),
    overview.revenueChartData.map((day) => day.fullDate));
  assert.equal(revenue.revenueChartData[0].netRevenue, 200);
  assert.equal(revenue.revenueChartData[0].expense, null);
  assert.equal(revenue.revenueChartData[1].netRevenue, 0);
  assert.equal(revenue.revenueChartData[1].expense, revenue.metrics.totalExpenses);
  assert.equal(revenue.metrics.refundDateKnown, false);
  assert.equal(overview.kpis.netRevenue.totalRefundedAmount, 140);
  assert.equal(overview.kpis.netRevenue.value, 200);
  assert.equal(overview.kpis.netRevenue.growth, 100);
  assert.ok([610, 611].includes(revenue.metrics.totalExpenses));
  assert.equal(overview.kpis.totalExpenses.value, revenue.metrics.totalExpenses);
  assert.equal(movies.items[0].totalExpenses, revenue.metrics.totalExpenses);
  assert.equal(detail.stats.totalExpenses, revenue.metrics.totalExpenses);
  assert.equal(year.monthlyBreakdown.length, 12);
  assert.equal(year.monthlyBreakdown[9].netRevenue, 100);
  assert.equal(year.monthlyBreakdown[10].netRevenue, 200);
  assert.equal(noSlotCost.metrics.unallocatedExpenses, 50);

  await showtime(otherMovie._id, '2026-12-01T14:00:00+07:00');
  await Expense.create(expense('P03-DEC-SHARED', 1000, {
    cinemaId: reportCinema._id, date: new Date('2026-12-02T12:00:00+07:00'),
  }));
  const [yearScope, novemberScope, decemberScope, singleDayScope] = await Promise.all([
    statistics.getRevenueStats({ ...scope, timeRange: 'this_year' }),
    statistics.getRevenueStats(scope),
    statistics.getRevenueStats({ ...scope, month: 12 }),
    statistics.getRevenueStats({ ...scope, timeRange: 'custom', customStart: '2026-11-02', customEnd: '2026-11-02' }),
  ]);
  assert.equal(decemberScope.metrics.totalExpenses, 0);
  assert.equal(yearScope.metrics.totalExpenses, novemberScope.metrics.totalExpenses);
  assert.equal(singleDayScope.metrics.totalExpenses, novemberScope.metrics.totalExpenses);
  assert.equal(yearScope.metrics.totalExpenses, yearScope.monthlyBreakdown.reduce((sum, row) => sum + row.expenses, 0));


  assert.equal(overview.cinemaCapacity.periodSoldSeats, 1);
  assert.equal(overview.cinemaCapacity.periodHoldingSeats, 1);
  assert.equal(overview.cinemaCapacity.periodUnsoldSeats, 2);
  assert.equal(overview.cinemaCapacity.closedUnsoldSeats, 2);
  const roomRow = overview.roomOccupancyBreakdown.find((row) => String(row.roomId) === String(fixtureRoom._id));
  const typeRow = overview.roomTypeBreakdown.find((row) => row.roomType === 'Dolby Atmos');
  for (const key of ['showtimesCount', 'totalSellableSeats', 'soldSeats', 'holdingSeats', 'unsoldSeats', 'revenue']) {
    assert.equal(roomRow[key], typeRow[key], key);
  }
  assert.equal(showtimes.items[0].bookedSeats, 1);
  assert.deepEqual(movies.summary.seatScope,showtimes.seatScope);
  for(const bucket of Object.values(showtimes.seatScope)){
    assert.equal(bucket.capacity,bucket.sold+bucket.held+bucket.vacant);
    assert.equal(bucket.vacant,bucket.closed+bucket.unopened+bucket.bookable);
  }
  assert.equal(movies.summary.totalAvailableSeats,overview.cinemaCapacity.periodUnsoldSeats);
  assert.equal(slot.stats.bookedCount, 1);
  assert.equal(detail.stats.bookedSeats, 1);
  assert.equal(movies.items[0].bookedSeats, 1);
  assert.ok(movies.rankings.topSold);
  assert.equal(movies.rankings.lowestSold, null);
  assert.equal(overview.crossPeriodReconciliation.preBookedRevenueFromEarlierPeriodForPeriodShowtimes, 100);
  assert.equal(overview.peakHours.reduce((sum, bucket) => sum + bucket.revenue, 0), 300);
  assert.equal(overview.kpis.averages.avgRevenuePerShowtime, 300);
  assert.equal(overview.revenueChartData.find((day) => day.fullDate === '01/11/2026').occupancyRate, 25);
  const expenseResponse = await request('/admin/statistics/expenses?' + new URLSearchParams(scope), { account: admin });
  assert.equal(expenseResponse.status, 200);
  assert.equal(expenseResponse.data.data.allocatedSummary.totalAmount, revenue.metrics.totalExpenses);
  const catalog = await statistics.getPeriodFilterMovies({ ...scope, roomId: 'ALL' });
  assert.ok(catalog.showtimes.some(item => item.id === bookedSlot.id && item.roomId === fixtureRoom.id && item.movieId === reportMovie.id));
  assert.ok(catalog.showtimes.some(item => item.id === emptySlot.id && item.movieId === otherMovie.id));
  const exactScope = { ...scope, showtimeId: bookedSlot.id };
  for (const report of [await statistics.getOverviewStats(exactScope), await statistics.getRevenueStats(exactScope)]) {
    const chart = report.revenueChartData;
    assert.equal(chart.reduce((sum, day) => sum + day.netRevenue, 0), 200);
    assert.equal(chart.reduce((sum, day) => sum + day.verifiedRevenue, 0), 200);
    assert.equal(chart.reduce((sum, day) => sum + day.simulatedRevenue, 0), 0);
    assert.equal(chart.find(day => day.fullDate === '03/11/2026').netRevenue, 0);
  }
  const conflictingScope = { ...scope, showtimeId: emptySlot.id };
  assert.equal((await statistics.getShowtimesStats(conflictingScope)).total, 0);
  assert.equal((await statistics.getRevenueStats(conflictingScope)).metrics.netRevenue, 0);
  assert.equal((await statistics.getRevenueStats(conflictingScope)).metrics.hasExpenseData, false);
  assert.match((await statistics.exportStatistics('revenue', conflictingScope)).content, /Doanh thu thuần,0/);
  const futureDate = '2099-12-01T09:00:00+07:00';
  await Booking.collection.insertOne(order('P02-FUTURE', futureDate, { totalAmount: 200000 }));
  const future = await statistics.getRevenueStats({ ...scope, month: 12, year: 2099 });
  assert.equal(future.metrics.netRevenue, 0);
  assert.ok(future.revenueChartData.every(day => day.status === 'FUTURE' && day.netRevenue === null));
  for (const endpoint of ['filter-movies', 'customers', 'reviews']) {
    const response = await request('/admin/statistics/' + endpoint + '?' + new URLSearchParams(scope), { account: admin });
    assert.equal(response.status, 200, endpoint);
  }

  assert.equal((await statistics.getShowtimeDetailStats(emptySlot._id)).stats.hasSeatRecords, false);

  const { content: csv } = await statistics.exportStatistics('revenue', scope);
  assert.equal(csv.codePointAt(0), 0xfeff);
  assert.match(csv, /Hoàn tiền xác minh,80/);
  assert.match(csv, /Hoàn tiền mô phỏng,60/);
  assert.match(csv, /Đơn thiếu số tiền hoàn,2/);
  assert.match(csv, /Doanh thu thuần,200/);
  const [overviewCsv, movieCsv, showtimeCsv, customerCsv] = await Promise.all(
    ['overview', 'movies', 'showtimes', 'customers'].map((type) =>
      statistics.exportStatistics(type, { ...scope, page: ['movies', 'showtimes'].includes(type) ? 2 : 1 })
    )
  );
  for (const report of [overviewCsv, movieCsv, showtimeCsv, customerCsv]) {
    assert.equal(report.content.codePointAt(0), 0xfeff);
  }
  assert.ok(overviewCsv.content.includes(`Tổng chi phí trong kỳ,${overview.kpis.totalExpenses.value}`));
  assert.match(overviewCsv.content, /Doanh thu thực đã xác minh,200\nDoanh thu mô phỏng,0/);
  assert.match(movieCsv.content, /Ghế đã bán trên suất đã mở bán,Tổng ghế trên suất đã mở bán,Tỷ lệ bán ghế trên suất đã mở bán/);
  const { openedSold, openedCapacity, openedOccupancyRate } = movies.items[0];
  assert.ok(movieCsv.content.includes(`,25%,25%,0%,${openedSold},${openedCapacity},${openedOccupancyRate.toFixed(2)}%,200,200,0,${movies.items[0].directExpenses},${movies.items[0].allocatedExpenses},${movies.items[0].totalExpenses},`));
  assert.ok(showtimeCsv.content.includes('"Dolby Atmos"'));
  assert.ok(showtimeCsv.content.includes(',4,2,1,0,2,2,0,25%,300,200,100,"FINISHED"'));
  assert.ok(customerCsv.content.includes('"Phase 02 customer","09****1111",1,1,200'));
  const wrongType = await statistics.getRevenueStats({ ...scope, roomType: 'Gold Class' });
  assert.equal(wrongType.metrics.netRevenue, 0);
  assert.equal(wrongType.metrics.totalExpenses, 0);

  const invalid = await request('/admin/statistics/revenue?timeRange=custom&customStart=2026-02-30&customEnd=2026-03-01', { account: admin });
  assert.equal(invalid.status, 400);
  const denied = await request('/admin/statistics/expenses', { account: first });
  assert.equal(denied.status, 403);
});

test('STAT Phase 02: lifecycle, missing Room, bookability and chatbot on isolated MongoDB', async t => {
  const { default: statistics } = await import('../src/services/statisticsService.js');
  const { generateChatResponse } = await import('../src/services/aiService.js');
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2030-12-01T12:00:00+07:00') });
  const now = Date.now();
  const minute = 60000;
  const date = (offset) => new Date(now + offset * minute);
  const missingRoomId = new mongoose.Types.ObjectId();
  const missingMovie = await Movie.create({
    title: 'Phase 02 lifecycle movie', posterUrl: '/test.jpg', genre: 'Test', duration: 100,
  });
  const scenarios = [
    { name: 'live', start: -20, end: 80, lifecycleStatus: 'COMPLETED', expected: 'NOW_SHOWING' },
    { name: 'cleaning', start: -105, end: -5, expected: 'CLEANING' },
    { name: 'closed', start: -140, end: -40, expected: 'COMPLETED' },
    { name: 'locked', start: 60, end: 160, isLocked: true, expected: 'UPCOMING' },
    { name: 'cancelled', start: 120, end: 220, cancelledAt: new Date(now), expected: 'CANCELLED' },
    { name: 'early', start: 32 * 1440, end: 32 * 1440 + 100, expected: 'UPCOMING' },
    { name: 'open-later-in-month', start: 8 * 1440, end: 8 * 1440 + 100, expected: 'UPCOMING' },
    { name: 'open', start: 180, end: 280, expected: 'UPCOMING', bookable: 1 },
    { name: 'orphan', start: 240, end: 340, roomId: missingRoomId, expected: 'UPCOMING' },
  ];
  for (const fixture of scenarios) {
    const slot = await Showtime.create({
      movieId: missingMovie._id, roomId: fixture.roomId || room._id, roomName: fixture.name,
      cinemaId: cinema._id, startTime: date(fixture.start), endTime: date(fixture.end),
      cleaningEndTime: date(fixture.end + 15), lifecycleStatus: fixture.lifecycleStatus,
      isLocked: fixture.isLocked, cancelledAt: fixture.cancelledAt, price: 100000,
    });
    await ShowtimeSeat.create({
      showtimeId: slot._id, roomId: fixture.roomId || room._id, seatNumber: 'A1',
      row: 'A', col: 1, type: 'STANDARD', status: 'AVAILABLE',
    });
    const detail = await statistics.getShowtimeDetailStats(slot._id);
    assert.equal(detail.showtime.lifecycleStatus, fixture.expected, fixture.name);
    assert.equal(detail.stats.bookableAvailableCount, fixture.bookable || 0, fixture.name);
    assert.equal(detail.stats.totalSeats, fixture.expected === 'CANCELLED' ? 0 : 1);
    assert.equal(detail.stats.missingRoom, Boolean(fixture.roomId));
  }
  const answer = await generateChatResponse('Tôi muốn hỏi giá bắp nước tại rạp', { skipLog: true });
  assert.ok((answer.reply || answer).length > 20);
});

test('STAT Phase 02: isolated databases keep totals apart with the same runtime mode', async () => {
  const { default: statistics } = await import('../src/services/statisticsService.js');
  const priorMode = process.env.DB_MODE;
  const filter = { timeRange: 'by_month', month: 10, year: 2026 };
  try {
    process.env.DB_MODE = 'LIVE';
    const live = await statistics.getOverviewStats(filter);
    assert.equal(live.dbMode, 'LIVE');
    assert.equal(live.kpis.netRevenue.value, 100);
    await mongoose.disconnect();
    await mongoose.connect(mongo.getUri('phase02_demo'));
    const demo = await statistics.getOverviewStats(filter);
    assert.equal(demo.dbMode, 'LIVE');
    assert.equal(demo.kpis.netRevenue.value, 0);
    assert.notEqual(live.databaseName, demo.databaseName);
  } finally {
    if (priorMode === undefined) delete process.env.DB_MODE;
    else process.env.DB_MODE = priorMode;
    await mongoose.disconnect();
    await mongoose.connect(mongo.getUri('davenor_integration'));
  }
});

test('STAT Phase 02: sale today for a screening tomorrow keeps both date bases independent', async () => {
  const { default: statistics } = await import('../src/services/statisticsService.js');
  const { parseDateFilter, formatVietnamDateKey } = await import('../src/utils/statisticsUtils.js');
  const day = parseDateFilter('today');
  const tomorrow = new Date(+day.end + 1);
  const advanceMovie = await Movie.create({
    title: 'Phase 02 advance sale', posterUrl: '/test.jpg', genre: 'Test', duration: 100,
  });
  const slot = await Showtime.create({
    movieId: advanceMovie._id, roomId: room._id, roomName: room.name, cinemaId: cinema._id,
    startTime: new Date(+tomorrow + 13 * 3600000), price: 123456,
  });
  await Booking.collection.insertOne({
    bookingCode: 'P02-TODAY-TOMORROW', createdAt: day.start, showtimeId: slot._id,
    seats: 'A1', status: 'PAID', paymentStatus: 'SIMULATED', totalAmount: 123456,
    customerPhone: '0900000099',
  });
  await ShowtimeSeat.create({
    showtimeId: slot._id, roomId: room._id, seatNumber: 'A1',
    row: 'A', col: 1, type: 'STANDARD', status: 'BOOKED',
  });
  const todayFilter = { timeRange: 'today', movieId: String(advanceMovie._id) };
  const tomorrowKey = formatVietnamDateKey(tomorrow, 'YYYY-MM-DD');
  const tomorrowFilter = {
    ...todayFilter, timeRange: 'custom', customStart: tomorrowKey, customEnd: tomorrowKey,
  };
  const [current, future, customers, filters] = await Promise.all([
    statistics.getOverviewStats(todayFilter),
    statistics.getOverviewStats(tomorrowFilter),
    statistics.getCustomersStats(todayFilter),
    statistics.getPeriodFilterMovies({ ...todayFilter, roomId: String(room._id) }),
  ]);
  const efficiency = await statistics.getMoviesStats(tomorrowFilter);
  assert.equal(efficiency.items[0].performanceStatus, 'HIGH');
  assert.equal(efficiency.items[0].completedOccupancyRate, null);
  assert.equal(efficiency.items[0].upcomingOccupancyRate, 100);
  const later = await Showtime.create({
    movieId: advanceMovie._id, roomId: room._id, roomName: room.name, cinemaId: cinema._id,
    startTime: new Date(+tomorrow + 6 * 86400000 + 13 * 3600000), price: 123456,
  });
  await ShowtimeSeat.insertMany(Array.from({ length: 12 }, (_, i) => ({
    showtimeId: later._id, roomId: room._id, seatNumber: 'A' + (i + 1), row: 'A', col: i + 1,
    type: 'STANDARD', status: 'AVAILABLE',
  })));
  const withUnopened = await statistics.getMoviesStats({ ...tomorrowFilter,
    customEnd: formatVietnamDateKey(later.startTime, 'YYYY-MM-DD') });
  assert.equal(withUnopened.items[0].occupancyRate, 7.69);
  assert.equal(withUnopened.items[0].openedOccupancyRate, 100);
  assert.equal(withUnopened.items[0].openedSold, 1);
  assert.equal(withUnopened.items[0].openedCapacity, 1);
  assert.equal(withUnopened.items[0].performanceStatus, 'HIGH');
  assert.equal(current.kpis.netRevenue.value, 123456);
  assert.equal(current.cinemaCapacity.periodSoldSeats, 0);
  assert.equal(current.kpis.distinctMovies.value, 0);
  assert.equal(future.kpis.netRevenue.value, 0);
  assert.equal(future.cinemaCapacity.periodSoldSeats, 1);
  assert.equal(future.kpis.averages.avgRevenuePerShowtime, 123456);
  assert.equal(current.kpis.averages.avgRevenuePerShowtime, 0);
  assert.equal(customers.customersRanking[0].totalSpend, 123456);
  assert.ok(JSON.stringify(filters).includes(String(advanceMovie._id)));
});

test('Final statistics polish keeps four KPI ties and excludes unevaluated screenings', async () => {
  const { default: statistics } = await import('../src/services/statisticsService.js');
  const titles = ['A winner', 'B winner', 'C slow', 'D slow'];
  const films = await Movie.create(titles.map((title) => ({
    title, genre: 'Test', duration: 100, posterUrl: '/test.jpg',
  })));
  const slots = await Showtime.create(films.map((film, index) => ({
    movieId: film._id, cinemaId: cinema._id, roomId: room._id, roomName: room.name,
    startTime: new Date(Date.UTC(2024, 1, index + 1, 7)), price: 100,
  })));
  await ShowtimeSeat.collection.insertMany(slots.map((slot, index) => ({
    showtimeId: slot._id, roomId: room._id, seatNumber: 'A1', row: 'A', col: 1,
    status: index < 2 ? 'BOOKED' : 'AVAILABLE', type: 'STANDARD',
  })));
  await Booking.collection.insertMany(slots.slice(0, 2).map((slot, index) => ({
    bookingCode: 'POLISH-WIN-' + index, showtimeId: slot._id, seats: 'A1',
    createdAt: slot.startTime, paymentStatus: 'SIMULATED', status: 'PAID',
    paymentMethod: 'VNPAY', totalAmount: 100,
  })));
  const filter = { timeRange: 'by_month', month: 2, year: 2024 };
  const [movies, revenue, future] = await Promise.all([
    statistics.getMoviesStats(filter),
    statistics.getRevenueStats(filter),
    statistics.getRevenueStats({ timeRange: 'by_month', month: 1, year: 2099 }),
  ]);
  for (const key of ['topSold', 'topOccupancy', 'topRevenue', 'lowestSold']) {
    assert.equal(movies.rankings[key].tieCount, 2, key);
  }
  assert.equal(movies.rankings.lowestSold.title, 'C slow');
  assert.equal(revenue.paymentMethods.find((method) => method.method === 'VNPAY').simulatedAmount, 200);
  assert.equal(future.revenueChartData[0].status, 'FUTURE');
  assert.equal(future.revenueChartData[0].netRevenue, null);
});

test('Admin cancellation records only eligible refunds and commits exactly once under contention', async (t) => {
  const { default: AuditLog } = await import('../src/models/AuditLog.js');
  const reportMovie = await Movie.create({
    title: 'Refund consistency test', posterUrl: '/test.jpg', genre: 'Test', duration: 100,
  });
  const slot = await makeShowtime(42);
  await Showtime.updateOne({ _id: slot._id }, { movieId: reportMovie._id });
  const purchases = [];
  for (const seat of ['A1', 'A2', 'B1']) {
    const purchase = await checkout(slot, first, [seat]);
    assert.equal(purchase.status, 201);
    purchases.push(purchase.data.booking);
  }
  const paid = await Booking.find({ showtimeId: slot._id }).lean();
  const simulatedTotal = purchases.slice(0, 2).reduce((sum, booking) => sum + booking.totalAmount, 0);
  const verifiedAmount = purchases[2].totalAmount;
  await Booking.updateOne({ _id: purchases[2].id }, { paymentStatus: 'VERIFIED' });
  await Booking.collection.insertMany([
    { bookingCode: 'REFUND-PENDING', status: 'PENDING', paymentStatus: 'PENDING', totalAmount: 15, qrToken: 'refund-pending' },
    { bookingCode: 'REFUND-PRIOR', status: 'PAID', paymentStatus: 'VERIFIED', totalAmount: 57, refundStatus: 'REFUNDED', refundAmount: 37, qrToken: 'refund-prior' },
    { bookingCode: 'REFUND-HISTORY', status: 'CANCELLED', paymentStatus: 'SIMULATED', totalAmount: 12, refundStatus: 'SIMULATED' },
  ].map((order) => ({ ...order, showtimeId: slot._id, createdAt: paid[0].createdAt })));

  const path = '/admin/showtimes/' + slot._id;
  const cancel = () => request(path, { account: admin, method: 'DELETE', data: { action: 'CANCEL_WITH_REFUND' } });

  const writeFailure = t.mock.method(AuditLog, 'create', async () => { throw new Error('Forced rollback'); });
  try {
    assert.equal((await cancel()).status, 500);
  } finally {
    writeFailure.mock.restore();
  }
  assert.ok(!(await Showtime.findById(slot._id)).cancelledAt);
  assert.equal(await ShowtimeSeat.countDocuments({ showtimeId: slot._id, status: 'BOOKED' }), 3);
  const beforeRetry = await Booking.findById(purchases[0].id).lean();
  assert.equal(beforeRetry.status, 'PAID');
  assert.equal(beforeRetry.qrToken, purchases[0].qrToken);
  assert.equal(beforeRetry.refundAmount, 0);
  assert.equal(beforeRetry.refundStatus, 'NONE');

  const results = await Promise.all([cancel(), cancel()]);
  assert.ok(results.every(({ status }) => status === 200));
  assert.deepEqual(results.map(({ data }) => data.affectedOrdersCount).sort(), [0, 5]);
  assert.equal(results.filter(({ data }) => data.alreadyCancelled).length, 1);
  assert.equal(await AuditLog.countDocuments({ actionType: 'CANCEL_SHOWTIME', showtimeIds: slot._id }), 1);
  assert.equal((await cancel()).data.alreadyCancelled, true);
  assert.equal(await ShowtimeSeat.countDocuments({ showtimeId: slot._id, status: 'AVAILABLE', bookingId: null, holdId: null }), 3);

  const rows = await Booking.find({ showtimeId: slot._id }).select('+cancelledBy +cancelledByRole').lean();
  for (let index = 0; index < purchases.length; index++) {
    const order = rows.find((row) => String(row._id) === purchases[index].id);
    assert.equal(order.status, 'CANCELLED');
    assert.ok(order.cancelledAt instanceof Date);
    assert.equal(order.cancelledByRole, 'ADMIN');
    assert.equal(String(order.cancelledBy), String(admin._id));
    assert.equal(order.qrToken, null);
    assert.equal(order.refundStatus, index === 2 ? 'PENDING' : 'SIMULATED');
    assert.equal(order.refundAmount, purchases[index].totalAmount);
  }
  for (const [code, status, amount] of [['REFUND-PENDING', 'NONE', 0], ['REFUND-PRIOR', 'REFUNDED', 37]]) {
    const order = rows.find((row) => row.bookingCode === code);
    assert.equal(order.status, 'CANCELLED');
    assert.equal(order.refundStatus, status);
    assert.equal(order.refundAmount, amount);
    assert.equal(order.qrToken, null);
  }
  assert.equal(rows.find((row) => row.bookingCode === 'REFUND-HISTORY').refundAmount, undefined);

  const params = new URLSearchParams({ timeRange: 'today', movieId: reportMovie.id });
  const overview = await request('/admin/statistics/overview?' + params, { account: admin });
  const revenue = await request('/admin/statistics/revenue?' + params, { account: admin });
  const expected = {
    verifiedRefundedAmount: 37, simulatedRefundedAmount: simulatedTotal,
    pendingRefundAmount: verifiedAmount, totalRefundedAmount: simulatedTotal + 37,
    cancelledAmount: simulatedTotal + verifiedAmount + 15 + 57 + 12, missingRefundAmountCount: 1,
  };
  assert.equal(overview.data.data.kpis.netRevenue.value, 0);
  assert.equal(revenue.data.data.metrics.netRevenue, 0);
  for (const [key, amount] of Object.entries(expected)) {
    assert.equal(overview.data.data.kpis.netRevenue[key], amount, key);
    assert.equal(revenue.data.data.metrics[key], amount, key);
  }
  for (const type of ['overview', 'revenue']) {
    const csv = await request('/admin/statistics/export?' + params + '&type=' + type, { account: admin });
    assert.equal(csv.status, 200);
    assert.ok(csv.data.includes('Hoàn tiền mô phỏng,' + simulatedTotal + '\n'));
    assert.ok(csv.data.includes('Chờ hoàn tiền,' + verifiedAmount + '\n'));
    assert.ok(csv.data.includes('Đơn thiếu số tiền hoàn,1\n'));
  }
});


test('Admin policy audit and cross-year checkout preserve new and legacy ticket terms', async t => {
  const { default: BookingPolicyConfig, BookingPolicyAudit, POLICY_ID } = await import('../src/models/BookingPolicyConfig.js');
  const { default: statistics } = await import('../src/services/statisticsService.js');
  const { fetchCinemaContextOptimized } = await import('../src/services/ai/cinemaContextService.js');
  const { generateChatResponse } = await import('../src/services/aiService.js');
  const start = new Date('2031-01-01T12:00:00+07:00');
  const hour = 3600000;
  const opening = +start - 72 * hour;
  t.mock.timers.enable({ apis: ['Date'], now: opening - 1 });
  t.after(async () => {
    await BookingPolicyConfig.deleteOne({ _id: POLICY_ID });
    await BookingPolicyAudit.deleteMany({ adminId: admin._id });
    await Movie.updateOne({ _id: movie._id }, { $unset: { releaseMonths: 1 } });
  });

  const path = '/admin/booking-policy';
  const put = (data, account = admin) => request(path, { method: 'PUT', account, data });
  assert.equal((await request(path)).status, 401);
  assert.ok([401, 403].includes((await request(path, { account: first })).status));
  assert.equal((await request(path, { account: admin })).data.salesLeadHours, 72);
  assert.equal(await BookingPolicyConfig.countDocuments(), 0);
  const initial = { version: 0, salesLeadHours: 72, cancelCutoffHours: 12, exchangeCutoffHours: 24 };
  assert.equal((await put({ ...initial, salesLeadHours: 24 })).status, 400);
  assert.equal((await put({ ...initial, salesLeadHours: 73 })).status, 400);
  assert.equal((await put({ ...initial, cancelCutoffHours: 12.5 })).status, 400);
  assert.ok([401, 403].includes((await put(initial, first)).status));
  const results = await Promise.all([put(initial), put(initial)]);
  assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
  const [log] = await BookingPolicyAudit.find({ adminId: admin._id }).lean();
  assert.equal(await BookingPolicyAudit.countDocuments({ adminId: admin._id }), 1);
  assert.equal(log.before.cancelCutoffHours, 24);
  assert.equal(log.after.cancelCutoffHours, 12);
  assert.equal(String(log.adminId), admin.id);
  assert.equal((await request(path, { account: admin })).data.version, 1);
  const failingAudit = t.mock.method(BookingPolicyAudit, 'create', async () => { throw new Error('Isolated audit write failure'); });
  try {
    assert.equal((await put({ ...initial, version: 1, salesLeadHours: 120 })).status, 503);
  } finally {
    failingAudit.mock.restore();
  }
  assert.equal((await request(path, { account: admin })).data.salesLeadHours, 72);
  const failingRead = t.mock.method(BookingPolicyConfig, 'findById', () => { throw new Error('Isolated read failure'); });
  try {
    assert.equal((await request(path, { account: admin })).status, 503);
  } finally {
    failingRead.mock.restore();
  }

  const slot = await makeShowtime(72 + 1 / hour);
  const feature = await Movie.create({
    title: 'Cross-year policy feature', posterUrl: '/test.jpg', genre: 'Test', duration: 100,
    releaseMonths: ['2031-01'], status: 'COMING_SOON',
  });
  const outsideRelease = await makeShowtime(72 + 1 / hour);
  const oldSlot = await makeShowtime(48 + 1 / hour);
  await Movie.updateOne({ _id: movie._id }, { $set: { releaseMonths: ['2030-12'] } });
  await Showtime.updateOne({ _id: slot._id }, { $set: { movieId: feature._id, startTime: start } });
  const unpublished = await Movie.create({
    title: 'Outside release feature', posterUrl: '/test.jpg', genre: 'Test', duration: 100,
    releaseMonths: ['2031-02'], status: 'COMING_SOON',
  });
  await Showtime.updateOne({ _id: outsideRelease._id }, { $set: { movieId: unpublished._id, startTime: start } });
  const schedulePath = '/movies/' + feature.id + '/schedule?date=2031-01-01';
  const seatPath = '/showtimes/' + slot.id + '/seats';
  const cinemaPath = '/cinemas/' + cinema.id + '/showtimes?date=2031-01-01&view=published';
  const availability = async expected => {
    assert.equal((await request(schedulePath)).data.showtimes[0].saleStatus, expected);
    assert.equal((await request(seatPath)).data.saleStatus, expected);
    const cinemaSlots = (await request(cinemaPath)).data.movies.flatMap(item => item.rooms.flatMap(entry => entry.showtimes));
    assert.equal(cinemaSlots.find(found => found.id === slot.id).saleStatus, expected);
    const context = await fetchCinemaContextOptimized({ targetMovieId: feature.id });
    assert.equal(Boolean(context.movies[0].showtimes[0].bookingLink), expected === 'OPEN_FOR_SALE');
    const detail = await statistics.getShowtimeDetailStats(slot.id);
    assert.equal(detail.stats.bookableAvailableCount, expected === 'OPEN_FOR_SALE' ? 3 : 0);
  };
  await availability('COMING_SOON');
  assert.equal((await checkout(slot, first, ['A1'])).status, 400);
  t.mock.timers.setTime(opening);
  await availability('OPEN_FOR_SALE');
  assert.equal((await checkout(outsideRelease, first, ['A1'])).status, 409);
  const key = randomUUID();
  const purchased = await checkout(slot, first, ['A1'], {}, key);
  assert.equal(purchased.status, 201, JSON.stringify(purchased.data));
  assert.equal(purchased.data.booking.policySnapshot.cancelCutoffHours, 12);
  const toExchange = await checkout(oldSlot, first, ['A1']);
  assert.equal(toExchange.status, 201);
  const legacy = await checkout(slot, second, ['A2']);
  assert.equal(legacy.status, 201);
  await Booking.updateOne({ _id: legacy.data.booking.id }, { $unset: { policySnapshot: 1 } });
  assert.equal((await checkout(slot, first, ['A1'], {}, key)).data.booking.id, purchased.data.booking.id);
  assert.equal((await put({ ...initial, version: 1, salesLeadHours: 48, cancelCutoffHours: 6, exchangeCutoffHours: 12 })).status, 200);
  const answer = await generateChatResponse('Chính sách hủy vé ra sao?', { skipLog: true });
  assert.match(answer.reply, /12 giờ/);
  assert.equal((await checkout(slot, first, ['A1'], {}, key)).data.booking.id, purchased.data.booking.id);

  t.mock.timers.setTime(+start - 48 * hour);
  const target = { targetShowtimeId: slot.id, newSeatNumbers: ['B1'], confirmedAmount: 0 };
  const exchanged = await request('/bookings/' + toExchange.data.booking.id + '/exchange', {
    method: 'POST', account: first, data: target,
  });
  assert.equal(exchanged.status, 200, JSON.stringify(exchanged.data));
  assert.equal(exchanged.data.booking.policySnapshot.exchangeCutoffHours, 24);
  assert.equal(String(exchanged.data.booking.showtimeId), slot.id);

  t.mock.timers.setTime(+start - 12 * hour);
  const cancel = (booking, account) => request('/bookings/' + booking.id + '/cancel', { method: 'POST', account });
  assert.equal((await cancel(legacy.data.booking, second)).status, 400);
  assert.equal((await cancel(purchased.data.booking, first)).status, 200);
});
