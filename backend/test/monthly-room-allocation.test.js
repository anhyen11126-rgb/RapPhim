import assert from 'node:assert/strict';
import { once } from 'node:events';
import { after, before, test } from 'node:test';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import adminRoutes from '../src/routes/adminRoutes.js';
import showtimeRoutes from '../src/routes/showtimeRoutes.js';
import AdminUser from '../src/models/AdminUser.js';
import Cinema from '../src/models/Cinema.js';
import Room from '../src/models/Room.js';
import Movie from '../src/models/Movie.js';
import Booking from '../src/models/Booking.js';
import Showtime from '../src/models/Showtime.js';
import ShowtimeSeat from '../src/models/ShowtimeSeat.js';
import { ACTIVE_CINEMA_ROOM_TYPES } from '../src/utils/roomLayoutConfig.js';
import { businessDate, nextBusinessMonth } from '../src/services/bookingPolicy.js';

let mongo, server, url, token, cinema, rooms, movies;
const month = nextBusinessMonth(businessDate(new Date()).slice(0, 7));
const date = (day, time = '09:30') => month + '-' + day + 'T' + time;
const dates = day => ({ startDate: month + '-' + day, endDate: month + '-' + day });
const id = value => String(value._id);
const req = async (route, method = 'GET', body, authenticated = true) => {
  const response = await fetch(url + route, { method,
    headers: { 'content-type': 'application/json', ...(authenticated && { authorization: 'Bearer ' + token }) },
    body: body && JSON.stringify(body) });
  const data = await response.json();
  return { status: response.status, body: data };
};
const expect = async (status, path, method, body) => {
  const result = await req(path, method, body);
  assert.equal(result.status, status, JSON.stringify(result.body));
  return result.body;
};
const single = (room, movie, day, time) => ({
  roomId: id(room), movieId: id(movie), cinemaId: id(cinema), startTime: date(day, time), price: 120000,
});

before(async () => {
  process.env.JWT_SECRET = 'monthly-room-allocation-isolated-test';
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri('davenor_monthly_room_allocation_test'));
  assert.equal(mongoose.connection.name, 'davenor_monthly_room_allocation_test');
  await Promise.all(Object.values(mongoose.models).map(model => model.init()));
  const admin = await AdminUser.create({ name: 'Admin fixture', email: 'monthly@example.invalid', password: 'unused-by-fixture' });
  token = jwt.sign({ id: id(admin) }, process.env.JWT_SECRET);
  cinema = await Cinema.create({ name: 'Cinema fixture', slug: 'room-allocation-fixture', city: 'Đà Nẵng', address: 'Sandbox' });
  rooms = await Room.create(ACTIVE_CINEMA_ROOM_TYPES.flatMap((roomType, i) => Array.from({ length: 3 }, (_, j) => ({
    cinemaId: cinema._id, name: 'Room ' + (i * 3 + j + 1), roomNumber: i * 3 + j + 1, roomType, totalSeats: 88,
  }))));
  movies = await Movie.create(Array.from({ length: 3 }, (_, i) => ({ title: 'Film ' + i, slug: 'fixture-' + i,
    posterUrl: '/fixture', genre: 'Fixture', duration: 105, releaseMonths: [month], releaseDate: new Date(month + '-01T00:00:00+07:00') })));
  const app = express().use(express.json()).use('/api/admin', adminRoutes).use('/api/showtimes', showtimeRoutes);
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  url = 'http://127.0.0.1:' + server.address().port;
});

after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  await mongoose.disconnect();
  if (mongo) await mongo.stop();
});

test('published allocations bind all scheduling entry points and transfer only unsold inventory', async () => {
  const base = '/api/admin/monthly-room-allocations/' + id(cinema) + '/' + month;
  assert.equal((await req(base, 'GET', undefined, false)).status, 401);
  assert.equal((await expect(200, base)).showtimes, 0);
  const assignments = rooms.map((room, i) => ({ roomId: id(room), movieId: id(movies[i % 3]) }));
  await expect(400, base, 'PUT', { expectedRevision: 0, assignments: [assignments[0], assignments[0]] });
  await expect(200, base, 'PUT', { expectedRevision: 0, assignments });
  await expect(409, '/api/admin/showtimes', 'POST', single(rooms[0], movies[0], '05'));
  await expect(200, base + '/publish', 'POST', { expectedRevision: 1 });
  await expect(409, '/api/admin/showtimes', 'POST', single(rooms[0], movies[1], '05'));
  const following = nextBusinessMonth(month);
  await Movie.updateOne({ _id: movies[0]._id }, { $addToSet: { releaseMonths: following } });
  const noPlan = await expect(409, '/api/admin/showtimes', 'POST', {
    ...single(rooms[0], movies[0], '05'), startTime: following + '-05T09:30',
  });
  assert.match(noPlan.message, /chưa công bố/);
  const manual = {
    ...dates('05'), roomIds: rooms.slice(0, 3).map(id), movieIds: movies.map(id),
    scheduleMode: 'manual', timeSlots: ['10:30'],
  };
  const batch = '/api/admin/showtimes/schedule-batch';
  const earlier = await expect(200, batch, 'POST', { ...manual, preview: true });
  assert.equal(earlier.validCount, 3);
  await expect(200, base, 'PUT', { expectedRevision: 2, assignments });
  await expect(409, batch, 'POST', { ...manual, expectedSignature: earlier.validSignature });
  for (const [mode, day] of [['manual', '05'], ['smart', '06']]) {
    const input = { ...manual, ...dates(day), scheduleMode: mode, optimizeMaxSlots: mode === 'smart' };
    const preview = await expect(200, batch, 'POST', { ...input, preview: true });
    assert(preview.validCount >= 3);
    assert(preview.validSlots.every(slot => assignments.find(item => item.roomId === slot.roomId)?.movieId === slot.movieId));
    const committed = await expect(200, batch, 'POST', { ...input, expectedSignature: preview.validSignature });
    assert.equal(committed.totalCreatedShowtimes, preview.validCount);
  }

  const recurring = { ...dates('07'), movieId: id(movies[0]), roomId: id(rooms[0]), cinemaId: id(cinema),
    daysOfWeek: [new Date(month + '-07T10:00:00Z').getUTCDay()], timeSlots: ['09:30'], pricingMode: 'auto' };
  const path = '/api/admin/showtimes/recurring';
  assert.equal((await expect(200, path + '/preview', 'POST', { ...recurring, movieId: id(movies[1]) })).validCount, 0);
  const oldRecurring = await expect(200, path + '/preview', 'POST', recurring);
  assert.equal(oldRecurring.validCount, 1);
  await expect(200, base, 'PUT', { expectedRevision: 3, assignments });
  await expect(409, path + '/commit', 'POST', { ...recurring, previewSignature: oldRecurring.previewSignature });
  const preview = await expect(200, path + '/preview', 'POST', recurring);
  await expect(201, path + '/commit', 'POST', { ...recurring, previewSignature: preview.previewSignature });

  const { showtime } = await expect(201, '/api/admin/showtimes', 'POST', single(rooms[0], movies[0], '08'));
  const change = { expectedRevision: 4, fromRoomId: id(rooms[0]), toRoomId: id(rooms[1]), from: date('08', '08:00'),
    until: date('09', '08:00'), reason: 'Maintenance fixture' };
  const transfer = base + '/transfers';
  const order = await Booking.collection.insertOne({ showtimeId: new mongoose.Types.ObjectId(id(showtime)), status: 'PAID', paymentStatus: 'SIMULATED', seats: 'A1' });
  const sold = await expect(200, transfer + '/preview', 'POST', change);
  assert.equal(sold.blockers.length, 1);
  await expect(409, transfer + '/confirm', 'POST', { ...change, signature: sold.signature });
  assert.equal((await Showtime.findById(showtime._id)).cancelledAt, undefined);
  await Booking.collection.deleteOne({ _id: order.insertedId });
  const intents = mongoose.connection.db.collection('paymentintents');
  const pending = await intents.insertOne({ ticket: { showtimeId: id(showtime) }, status: 'PENDING' });
  assert.equal((await expect(200, transfer + '/preview', 'POST', change)).blockers.length, 1);
  await intents.deleteOne({ _id: pending.insertedId });
  const occupied = (await expect(201, '/api/admin/showtimes', 'POST', single(rooms[1], movies[1], '08', '15:00'))).showtime;
  const overlap = await expect(200, transfer + '/preview', 'POST', change);
  assert(overlap.blockers.some(item => String(item.id) === id(occupied)));
  await Showtime.updateOne({ _id: occupied._id }, { $set: { lifecycleStatus: 'CANCELLED', cancelledAt: new Date() } });
  const clean = await expect(200, transfer + '/preview', 'POST', change);
  assert.equal(clean.move.length, 1);
  const results = await Promise.all(Array.from({ length: 2 }, () =>
    req(transfer + '/confirm', 'POST', { ...change, signature: clean.signature })));
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
  const moved = results.find(r => r.status === 200).body;
  const old = await Showtime.findById(showtime._id);
  const fresh = await Showtime.findById(moved.replacements[0].showtimeId);
  assert.equal(old.lifecycleStatus, 'CANCELLED');
  assert.equal(keyRoom(old), id(rooms[0]));
  assert.equal(keyRoom(fresh), id(rooms[1]));
  assert.equal(id(await Showtime.findById(fresh.replacesShowtimeId)), id(old));
  assert.equal(await ShowtimeSeat.countDocuments({ showtimeId: old._id, roomId: rooms[0]._id }), 88);
  assert.equal((await expect(200, '/api/showtimes/' + id(fresh) + '/seats')).seats.length, 88);
  await expect(409, '/api/admin/showtimes', 'POST', single(rooms[1], movies[1], '08', '14:00'));
  await expect(409, '/api/admin/showtimes', 'POST', single(rooms[0], movies[0], '08', '14:00'));
  await expect(201, '/api/admin/showtimes', 'POST', single(rooms[1], movies[0], '08', '14:00'));
  const restore = { restoreId: id(moved.plan.transfers[0]), expectedRevision: 5, from: date('08', '08:30') };
  const returnPreview = await expect(200, transfer + '/preview', 'POST', restore);
  assert.equal(returnPreview.move.length, 2);
  const returned = await expect(200, transfer + '/confirm', 'POST', { ...restore, signature: returnPreview.signature });
  assert(returned.plan.transfers[0].restoredAt);
  for (const replacement of returned.replacements)assert.equal(keyRoom(await Showtime.findById(replacement.showtimeId)), id(rooms[0]));
  await expect(201, '/api/admin/showtimes', 'POST', single(rooms[0], movies[0], '08', '17:00'));
  const monthEnd = { ...change, expectedRevision: 6, from: date('16', '08:00'), untilMonthEnd: true };
  const endPreview = await expect(200, transfer + '/preview', 'POST', monthEnd);
  assert.equal(+new Date(endPreview.change.until), +new Date(following + '-01T00:00:00+07:00'));
  await expect(200, transfer + '/confirm', 'POST', { ...monthEnd, signature: endPreview.signature });
});

const keyRoom = show => String(show.roomId);
