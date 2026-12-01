import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import bookingRoutes from '../src/routes/bookingRoutes.js';
import showtimeRoutes from '../src/routes/showtimeRoutes.js';
import adminRoutes from '../src/routes/adminRoutes.js';
import AdminUser from '../src/models/AdminUser.js';
import Booking from '../src/models/Booking.js';
import Cinema from '../src/models/Cinema.js';
import Movie from '../src/models/Movie.js';
import Room from '../src/models/Room.js';
import Showtime from '../src/models/Showtime.js';
import ShowtimeSeat from '../src/models/ShowtimeSeat.js';
import User from '../src/models/User.js';

let server;
let mongo;
let url;
let movie;
let cinema;
let room;
let first;
let second;
let admin;
const modulePath = process.env.DAVENOR_TEST_MONGO_MODULE || 'mongodb-memory-server';

before(async () => {
  process.env.PAYMENT_MODE = 'simulated'; process.env.BOOKING_SIMULATION_ENABLED = 'true';
  process.env.JWT_SECRET = 'isolated-hold-test-secret';
  const { MongoMemoryReplSet } = createRequire(import.meta.url)(modulePath);
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri('davenor_hold_integration'));
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));

  const password = await bcrypt.hash('hold-test-pass', 4);
  [first, second] = await User.create([
    { name: 'User One', email: 'u1@test.local', phone: '0901111111', password },
    { name: 'User Two', email: 'u2@test.local', phone: '0902222222', password },
  ]);
  admin = await AdminUser.create({ name: 'Admin', email: 'admin@test.local', password });
  cinema = await Cinema.create({ name: 'Davenor Test Cinema', address: 'Da Nang' });
  room = await Room.create({ name: 'Phòng 01 - IMAX Laser', roomType: 'IMAX Laser', cinemaId: cinema._id, totalSeats: 6 });
  movie = await Movie.create({ title: 'Hold Test Movie', posterUrl: '/p.jpg', genre: 'Action', duration: 120 });

  const app = express();
  app.use(express.json());
  app.use('/bookings', bookingRoutes);
  app.use('/showtimes', showtimeRoutes);
  app.use('/admin', adminRoutes);
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  url = 'http://127.0.0.1:' + server.address().port;
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
  if (mongoose.connection.readyState) await mongoose.disconnect();
  if (mongo) await mongo.stop();
});

function token(account) {
  return jwt.sign({ id: String(account._id) }, process.env.JWT_SECRET, { expiresIn: '1h' });
}

async function req(path, { account, method = 'GET', data, key } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (account) headers.authorization = 'Bearer ' + token(account);
  if (key) headers['idempotency-key'] = key;
  const res = await fetch(url + path, { method, headers, body: data && JSON.stringify(data) });
  const type = res.headers.get('content-type');
  return { status: res.status, data: type?.includes('json') ? await res.json() : await res.text() };
}

async function makeSlot(hoursFromNow = 30, overrides = {}) {
  const slot = await Showtime.create({
    movieId: movie._id,
    cinemaId: cinema._id,
    roomId: room._id,
    roomName: room.name,
    startTime: new Date(Date.now() + hoursFromNow * 3600000),
    price: 150000,
    ...overrides,
  });
  await ShowtimeSeat.insertMany(
    ['A1', 'A2', 'A3', 'B1', 'B2', 'B3'].map((seatNumber, idx) => ({
      showtimeId: slot._id,
      roomId: room._id,
      seatNumber,
      row: seatNumber[0],
      col: (idx % 3) + 1,
      type: 'STANDARD',
      status: 'AVAILABLE',
    }))
  );
  return slot;
}

function submit(slot, account, seatNumbers, overrides = {}) {
  return req('/bookings/checkout', {
    account, method: 'POST', data: {
      showtimeId: String(slot._id), seatNumbers, customerName: account.name, customerPhone: account.phone,
      ...overrides,
    },
  });
}

test('seat-map reads and old hold endpoints never reserve or create seats', async () => {
  const slot = await makeSlot();
  const snapshot = () => ShowtimeSeat.find({ showtimeId: slot._id }).sort({ _id: 1 }).lean();
  const before = await snapshot();
  for (const account of [first, second]) {
    const read = await req('/showtimes/' + slot._id + '/seats', { account });
    assert.equal(read.status, 200);
    assert.ok(read.data.seats.every(seat => seat.status === 'AVAILABLE'));
    assert.equal((await req('/bookings/hold', { account, method: 'POST', data: {
      showtimeId: String(slot._id), seatNumbers: ['A1'],
    } })).status, 410);
  }
  assert.deepEqual(await snapshot(), before);
  assert.equal(await Booking.countDocuments({ showtimeId: slot._id }), 0);
});

test('two competing checkouts for overlapping seats create one whole booking', async () => {
  const slot = await makeSlot();
  const results = await Promise.all([submit(slot, first, ['A1', 'A2']), submit(slot, second, ['A2', 'A3'])]);
  assert.deepEqual(results.map(result => result.status).sort(), [201, 409]);
  const bookings = await Booking.find({ showtimeId: slot._id }).lean();
  assert.equal(bookings.length, 1);
  assert.equal(await ShowtimeSeat.countDocuments({ showtimeId: slot._id, bookingId: bookings[0]._id, status: 'BOOKED' }), 2);
  assert.equal(await ShowtimeSeat.countDocuments({ showtimeId: slot._id, status: 'AVAILABLE' }), 4);
});

test('provider unavailable and invalid payment leave inventory and bookings intact', async () => {
  const slot = await makeSlot();
  process.env.BOOKING_SIMULATION_ENABLED = 'false';
  try {
    const rejected = await submit(slot, first, ['A1']);
    assert.equal(rejected.status, 503);
    assert.equal(rejected.data.code, 'PAYMENT_PROVIDER_UNAVAILABLE');
  } finally {
    process.env.BOOKING_SIMULATION_ENABLED = 'true';
  }
  assert.equal((await submit(slot, first, ['A1'], { paymentMethod: 'FAILED' })).status, 400);
  assert.equal(await ShowtimeSeat.countDocuments({ showtimeId: slot._id, status: 'AVAILABLE' }), 6);
  assert.equal(await Booking.countDocuments({ showtimeId: slot._id }), 0);
});

test('expired historical hold does not reserve inventory in the new checkout', async () => {
  const slot = await makeSlot();
  await ShowtimeSeat.updateOne({ showtimeId: slot._id, seatNumber: 'A1' }, {
    $set: { status: 'HOLDING', holdOwnerId: second._id, holdExpiresAt: new Date(Date.now() - 1000) },
  });
  const result = await submit(slot, first, ['A1']);
  assert.equal(result.status, 201);
  const seat = await ShowtimeSeat.findOne({ showtimeId: slot._id, seatNumber: 'A1' }).lean();
  assert.equal(seat.status, 'BOOKED');
  assert.equal(seat.holdOwnerId, null);
});

test('production and unconfigured sandbox cannot fall back to simulated checkout', async () => {
  const slot = await makeSlot();
  const original = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    assert.equal((await submit(slot, first, ['A1'])).status, 503);
    if (original === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = original;
    for (const mode of ['sandbox', 'production']) {
      process.env.PAYMENT_MODE = mode;
      assert.equal((await submit(slot, first, ['A1'])).status, 503);
    }
  } finally {
    if (original === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = original;
    process.env.PAYMENT_MODE = 'simulated';
  }
  assert.equal(await Booking.countDocuments({ showtimeId: slot._id }), 0);
  assert.equal(await ShowtimeSeat.countDocuments({ showtimeId: slot._id, status: 'AVAILABLE' }), 6);
});

test('a backend-declined simulation ignores client payment claims and rolls back inventory', async () => {
  const slot = await makeSlot();
  const original = process.env.SIMULATED_PAYMENT_OUTCOME;
  try {
    process.env.SIMULATED_PAYMENT_OUTCOME = 'declined';
    const declined = await submit(slot, first, ['A1'], { paymentStatus: 'VERIFIED', totalAmount: 1 });
    assert.equal(declined.status, 402);
    assert.equal(declined.data.code, 'SIMULATED_PAYMENT_DECLINED');
  } finally {
    if (original === undefined) delete process.env.SIMULATED_PAYMENT_OUTCOME;
    else process.env.SIMULATED_PAYMENT_OUTCOME = original;
  }
  assert.equal(await Booking.countDocuments({ showtimeId: slot._id }), 0);
  assert.equal(await ShowtimeSeat.countDocuments({ showtimeId: slot._id, status: 'AVAILABLE' }), 6);
});
