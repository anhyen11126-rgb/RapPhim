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
import AuditLog from '../src/models/AuditLog.js';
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




test('fixed batch assignments, supplements and safe single/range/future transfers', async () => {
  const batch = '/api/admin/showtimes/schedule-batch';
  const transfer = '/api/admin/showtimes/room-transfers';
  const initial = {
    ...dates('05'), roomIds: rooms.slice(0, 3).map(id), movieIds: movies.map(id),
    scheduleMode: 'manual', timeSlots: ['10:30'],
  };
  await expect(400, batch, 'POST', { ...initial, preview: true });
  const roomAssignments = rooms.slice(0, 3).map((room, i) => ({ roomId: id(room), movieId: id(movies[i]) }));
  for (const [mode, day] of [['manual', '05'], ['smart', '06']]) {
    const input = { ...initial, ...dates(day), scheduleMode: mode, roomAssignments };
    const preview = await expect(200, batch, 'POST', { ...input, preview: true });
    assert(preview.validCount >= 3);
    assert(preview.validSlots.every(slot => roomAssignments.some(item => item.roomId === slot.roomId && item.movieId === slot.movieId)));
    await expect(200, batch, 'POST', { ...input, expectedSignature: preview.validSignature });
  }
  const changed = {...initial,...dates('09'),roomIds:[id(rooms[1])],movieIds:[id(movies[0])],
    roomAssignments:[{roomId:id(rooms[1]),movieId:id(movies[0])}]};
  await expect(409,batch,'POST',{...changed,preview:true});
  await expect(409,batch,'POST',{...changed,acceptRoomChanges:true});
  const {showtime} = await expect(201,'/api/admin/showtimes','POST',single(rooms[3],movies[0],'10'));
  const change = { mode:'SINGLE', showtimeId:id(showtime),toRoomId:id(rooms[4]),reason:'Sandbox maintenance' };
  const booking = await Booking.collection.insertOne({ showtimeId:new mongoose.Types.ObjectId(id(showtime)),status:'PAID',paymentStatus:'SIMULATED' });
  const blocked = await expect(200,transfer+'/preview','POST',change);
  assert.equal(blocked.blockers.length,1);
  await expect(409,transfer+'/confirm','POST',{...change,signature:blocked.signature});
  await Booking.collection.deleteOne({_id:booking.insertedId});
  const intents=mongoose.connection.db.collection('paymentintents');
  const pending=await intents.insertOne({ticket:{showtimeId:id(showtime)},status:'PENDING'});
  assert.equal((await expect(200,transfer+'/preview','POST',change)).blockers.length,1);
  await intents.deleteOne({_id:pending.insertedId});
  const result = await expect(200,transfer+'/preview','POST',change);
  const moved = await expect(200,transfer+'/confirm','POST',{...change,signature:result.signature});
  const fresh = moved.replacements[0].showtimeId;
  assert.equal((await Showtime.findById(showtime._id)).lifecycleStatus,'CANCELLED');
  assert.equal((await expect(200,'/api/showtimes/'+fresh+'/seats')).seats.length,88);
  assert.equal(await ShowtimeSeat.countDocuments({showtimeId:showtime._id,roomId:rooms[3]._id}),88);
  for (const day of ['11','12'])await expect(201,'/api/admin/showtimes','POST',single(rooms[3],movies[1],day));
  const range={mode:'RANGE',fromRoomId:id(rooms[3]),toRoomId:id(rooms[4]),...dates('11'),reason:'Range fixture'};
  const rangePreview=await expect(200,transfer+'/preview','POST',range);
  assert.equal(rangePreview.move.length,1);
  await expect(200,transfer+'/confirm','POST',{...range,signature:rangePreview.signature});
  const future={mode:'FUTURE',fromRoomId:id(rooms[3]),toRoomId:id(rooms[4]),reason:'Future fixture'};
  const futurePreview=await expect(200,transfer+'/preview','POST',future);
  assert.equal(futurePreview.move.length,1);
  const confirmations=await Promise.all([1,2].map(()=>req(transfer+'/confirm','POST',{...future,signature:futurePreview.signature})));
  assert.deepEqual(confirmations.map(item=>item.status).sort(),[200,409]);
  assert.equal((await expect(200,transfer+'?cinemaId='+id(cinema))).length,3);
});

test('maintenance windows block scheduling and seat sales, and room options explain conflicts', async t => {
  const [source, occupied, maintenance, alternative] = rooms;
  const [movie, rival] = movies;
  const { showtime } = await expect(201, '/api/admin/showtimes', 'POST', single(source, movie, '20'));
  const bookedSlot = await expect(201, '/api/admin/showtimes', 'POST', single(occupied, rival, '20'));
  const urlFor = room => '/api/admin/rooms/' + id(room) + '/maintenance';
  const interval = { reason: 'Sửa thiết bị', startTime: date('20', '09:45') + ':00+07:00', endTime: date('20', '13:00') + ':00+07:00' };
  await expect(200, urlFor(maintenance), 'PUT', interval);
  await expect(200, urlFor(source), 'PUT', interval);
  const blocked = await req('/api/admin/showtimes', 'POST', single(maintenance, movie, '20'));
  assert.equal(blocked.status, 409, JSON.stringify(blocked.body));
  await expect(409, '/api/admin/showtimes', 'POST', single(maintenance, movie, '20', '15:00'));
  const batch = { ...dates('20'), movieIds: [id(movie)], roomIds: [id(maintenance)], scheduleMode: 'manual', timeSlots: ['09:30'], preview: true };
  assert.equal((await expect(200, '/api/admin/showtimes/schedule-batch', 'POST', batch)).validCount, 0);
  const transfer = '/api/admin/showtimes/room-transfers';
  const options = await expect(200, transfer + '/options', 'POST', { mode: 'FUTURE', fromRoomId: id(source), maintenanceOnly: true });
  const byRoom = id => options.find(option => option.roomId === id);
  assert.equal(byRoom(id(occupied)).status, 'CONFLICT');
  assert.equal(byRoom(id(occupied)).blockers[0].conflict.id, id(bookedSlot.showtime));
  assert.equal(byRoom(id(maintenance)).status, 'MAINTENANCE');
  assert.equal(byRoom(id(alternative)).status, 'AVAILABLE');
  t.mock.timers.enable({ apis: ['Date'], now: new Date(date('20', '08:00') + ':00+07:00') });
  const seatRoute = '/api/showtimes/' + id(showtime) + '/seats';
  const locked = await expect(200, seatRoute);
  assert.equal(locked.saleStatus, 'LOCKED');
  await expect(200, urlFor(source), 'PUT', { resume: true });
  assert.equal((await expect(200, seatRoute)).saleStatus, 'OPEN_FOR_SALE');
  await expect(200, urlFor(maintenance), 'PUT', { resume: true });
});

test('incident planning protects paid and in-flight tickets across nine occupied rooms and explicit recovery', async () => {
  const base = '/api/admin/showtimes/room-transfers/incident';
  const long = await Movie.create({ title: 'Incident full-day fixture', duration: 240, genre: 'Fixture', posterUrl: '/fixture',
    releaseMonths: [month], releaseDate: new Date(month + '-01T00:00:00+07:00') });
  const slotByRoom = [];
  for (const room of rooms) {
    const slots = [];
    for (const time of ['08:00', '12:30', '17:00', '21:30']) {
      const { showtime } = await expect(201, '/api/admin/showtimes', 'POST', single(room, long, '26', time));
      slots.push(showtime);
    }
    slotByRoom.push(slots);
  }
  const change = (room, body) => expect(200, '/api/admin/rooms/' + id(room) + '/maintenance', 'PUT', body);
  const outage = { reason: 'Projector fault', startTime: date('26', '07:30') + ':00+07:00', endTime: date('26', '09:00') + ':00+07:00' };
  await change(rooms[0], outage);
  const chosen = slotByRoom[0][0];
  const scope = { mode: 'SINGLE', showtimeId: id(chosen) };
  const first = await expect(200, base + '/analyze', 'POST', scope);
  assert.equal(first.rooms, 9);
  assert(first.plans.some(plan => plan.strategy === 5));
  assert(first.plans.every(plan => plan.strategy >= 5));
  await change(rooms[1], outage);
  await change(rooms[2], outage);
  const fresh = await expect(200, base + '/analyze', 'POST', scope);
  assert(fresh.plans.every(plan => plan.changes.every(item => !item.after || !rooms.slice(0, 3).some(room => id(room) === item.after.roomId))));
  const pending = mongoose.connection.db.collection('paymentintents');
  const session = await mongoose.startSession();
  try {
    let inserted;
    let release;
    const continuePayment = new Promise(resolve => { release = resolve; });
    const intentStarted = new Promise(resolve => { inserted = resolve; });
    const payment = session.withTransaction(async () => {
      await Room.updateOne({ _id: rooms[0]._id }, { $inc: { scheduleRevision: 1 } }, { session });
      await Showtime.updateOne({ _id: chosen._id }, { $inc: { bookingRevision: 1 } }, { session });
      await pending.insertOne({ ticket: { showtimeId: id(chosen) }, status: 'PENDING' }, { session });
      inserted();
      await continuePayment;
    });
    await intentStarted;
    const confirm = req(base + '/confirm', 'POST', { scope, signature: fresh.plans[0].signature, reason: 'Incident race' });
    release();
    await payment;
    assert.equal((await confirm).status, 409);
  } finally { await session.endSession(); }
  const unavailable = await expect(200, base + '/analyze', 'POST', scope);
  assert.equal(unavailable.plans.length, 0);
  assert.equal(unavailable.protected[0].payment, true);
  await expect(200, base + '/handoff', 'POST', { scope, reason: 'Customer support' });
  await expect(200, base + '/handoff', 'POST', { scope, reason: 'Customer support retry' });
  assert.equal((await expect(200, base + '/analyze', 'POST', scope)).protected[0].handedOff, true);
  await ShowtimeSeat.updateOne({ showtimeId: chosen._id }, { $set: { status: 'BOOKED' } });
  assert.equal((await expect(200, base + '/analyze', 'POST', scope)).protected[0].sold, 1);
  assert.equal((await Showtime.findById(chosen._id)).cancelledAt ?? null, null);
  await expect(409, '/api/admin/showtimes', 'POST', single(rooms[2], long, '27', '08:00'));
  await change(rooms[2], { resume: true });
  await expect(201, '/api/admin/showtimes', 'POST', single(rooms[2], long, '27', '08:00'));
});

test('incident handoff preserves a valid plan for nine unsold slots beside a screening in progress', async t => {
  const route = '/api/admin/showtimes/room-transfers/incident';
  const source = rooms[8];
  const film = movies[0];
  const slots = [];
  for (let day = 1; day <= 10; day++) {
    const { showtime } = await expect(201, '/api/admin/showtimes', 'POST', single(source, film, String(day).padStart(2, '0')));
    slots.push(showtime);
  }
  t.mock.timers.enable({ apis: ['Date'], now: new Date(date('01', '09:45') + ':00+07:00') });
  const scope = { mode: 'RANGE', fromRoomId: id(source), startDate: month + '-01', endDate: month + '-10' };
  const before = await expect(200, route + '/analyze', 'POST', scope);
  assert.equal(before.count, 10);
  assert.equal(before.protected.length, 1);
  assert.equal(before.protected[0].status, 'NOW_SHOWING');
  assert.equal(before.protected[0].sold, 0);
  const plan = before.plans.find(item => item.strategy === 1);
  assert.equal(plan.changes.length, 9);
  assert(!plan.changes.some(item => item.id === id(slots[0])));
  const saved = await expect(200, route + '/handoff', 'POST', { scope, reason: 'Suất đang chiếu cần trực vận hành' });
  assert.equal(saved.cases.length, 1);
  assert.equal(saved.cases[0].kind, 'OPERATIONS');
  assert.equal(saved.cases[0].status, 'NEEDS_REVIEW');
  assert.match(saved.cases[0].code, /^SC-[A-F0-9]{24}$/);
  const repeated = await expect(200, route + '/handoff', 'POST', { scope, reason: 'Do not overwrite' });
  assert.deepEqual(repeated.cases, saved.cases);
  const after = await expect(200, route + '/analyze', 'POST', scope);
  assert.deepEqual(after.protected[0].incidentCase, saved.cases[0]);
  assert(after.plans.some(item => item.signature === plan.signature));
  const result = await expect(200, route + '/confirm', 'POST', { scope, signature: plan.signature, reason: 'Điều phối 9 suất' });
  assert.equal(result.replacements.length, 9);
  assert.equal((await Showtime.findById(slots[0]._id)).cancelledAt ?? null, null);
});

test('three films stay in nine physical rooms across days and supplements and can change next month', async () => {
  const batch = '/api/admin/showtimes/schedule-batch';
  const theatre = await Cinema.create({ name: 'Monthly mapping fixture', slug: 'monthly-mapping-fixture', city: 'Da Nang', address: 'Sandbox' });
  const block = await Room.create(ACTIVE_CINEMA_ROOM_TYPES.flatMap((roomType, tier) => Array.from({ length: 3 }, (_, seat) => ({
    name: 'Monthly ' + (tier * 3 + seat + 1), roomNumber: tier * 3 + seat + 1, roomType, totalSeats: 88, cinemaId: theatre._id,
  }))));
  const following = nextBusinessMonth(month);
  const films = await Movie.create([1, 2, 3].map(n => ({ title: 'Monthly fixture ' + n, slug: 'monthly-fixture-' + n,
    duration: 100, genre: 'Fixture', posterUrl: '/fixture', releaseMonths: [month, following], releaseDate: new Date(month + '-01T00:00:00+07:00') })));
  const mappings = offset => block.map((room, i) => ({ roomId: id(room), movieId: id(films[(i + offset) % 3]) }));
  const batchData = (period, from, to, offset = 0) => ({ roomIds: block.map(id), movieIds: films.map(id),
    roomAssignments: mappings(offset), scheduleMode: 'manual', timeSlots: ['10:00'],
    startDate: period + '-' + from, endDate: period + '-' + to });
  const base = batchData(month, '14', '16');
  const preview = await expect(200, batch, 'POST', { ...base, preview: true });
  assert.equal(preview.validSlots.length, 27);
  assert.equal(await mongoose.connection.db.collection('batchmonthlyrooms').countDocuments({ cinemaId: theatre._id }), 0);
  const saved = await expect(200, batch, 'POST', { ...base, expectedSignature: preview.validSignature });
  const slots = await Showtime.find({ _id: { $in: saved.createdSlotIds } }).lean();
  assert.equal(slots.length, 27);
  assert(slots.every(slot => mappings(0).some(pair => id({ _id: slot.movieId }) === pair.movieId && String(slot.roomId) === pair.roomId)));
  assert.equal(await ShowtimeSeat.countDocuments({ showtimeId: { $in: saved.createdSlotIds } }), 27 * 88);
  assert.equal((await expect(200, '/api/showtimes/' + saved.createdSlotIds[0] + '/seats')).seats.length, 88);
  assert.equal((await expect(200, '/api/admin/showtimes?viewDate=' + month + '-14&cinemaId=' + id(theatre))).length, 9);
  const supplementary = batchData(month, '17', '17');
  const later = await expect(200, batch, 'POST', { ...supplementary, preview: true });
  assert.equal(later.validCount, 9);
  await expect(200, batch, 'POST', { ...supplementary, expectedSignature: later.validSignature });
  await expect(409, batch, 'POST', { ...batchData(month, '18', '18', 1), preview: true });
  await expect(409, batch, 'POST', batchData(month, '18', '18', 1));
  const next = batchData(following, '03', '03', 1);
  const nextPreview = await expect(200, batch, 'POST', { ...next, preview: true });
  const nextSaved = await expect(200, batch, 'POST', { ...next, expectedSignature: nextPreview.validSignature });
  assert.equal(nextSaved.totalCreatedShowtimes, 9);
  assert.equal(await mongoose.connection.db.collection('batchmonthlyrooms').countDocuments({ cinemaId: theatre._id }), 18);
  const lone = { ...batchData(month, '18', '18'), movieIds: [id(films[0])], roomIds: [id(block[0])],
    roomAssignments: [mappings(0)[0]], timeSlots: ['15:00'] };
  const replaceable = await expect(200, batch, 'POST', lone);
  const transfer = '/api/admin/showtimes/room-transfers';
  const shift = { mode: 'SINGLE', showtimeId: replaceable.createdSlotIds[0], toRoomId: id(block[1]), reason: 'Sandbox incident exception' };
  const shiftPreview = await expect(200, transfer + '/preview', 'POST', shift);
  await expect(200, transfer + '/confirm', 'POST', { ...shift, signature: shiftPreview.signature });
  await expect(200, batch, 'POST', { ...batchData(month, '19', '19'), preview: true });
  const options = await expect(200, '/api/admin/showtimes/room-suggestions', 'POST', {
    cinemaId: id(theatre), movieIds: films.map(id), startDate: month + '-19', endDate: month + '-19',
  });
  assert.equal(options.preferences.length, 9);
  assert(options.preferences.every(row => !row.legacyConflict));
});

test('monthly catalogue uses release boundaries and keeps historically scheduled films', async t => {
  const boundary = await Movie.create({ title: 'Boundary film', slug: 'boundary-film', posterUrl: '/fixture', genre: 'Fixture',
    duration: 100, releaseMonths: [month], releaseDate: new Date(month + '-10T00:00:00+07:00'),
    releaseEndDate: new Date(month + '-12T23:59:00+07:00') });
  const catalogue = await expect(200, '/api/admin/showtimes/batch-movies?startDate=' + month + '-09&endDate=' + month + '-13');
  assert.deepEqual(catalogue.movies.find(item => item.id === id(boundary)).eligibleDates, ['10', '11', '12'].map(day => month + '-' + day));
  const old = await Movie.create({ title: 'Historic film', slug: 'historic-film', posterUrl: '/fixture', genre: 'Fixture',
    duration: 100, status: 'ENDED', releaseDate: new Date('2025-01-01') });
  const view = '/api/admin/showtimes/batch-movies?viewMonth=' + month;
  assert.ok(!(await expect(200, view)).movies.some(item => item.id === id(old)));
  await Showtime.create({ movieId: old._id, cinemaId: cinema._id, roomId: rooms[0]._id, roomName: rooms[0].name,
    startTime: new Date(date('03') + ':00+07:00'), price: 120000, cancelledAt: new Date() });
  assert.ok((await expect(200, view)).movies.some(item => item.id === id(old)));
  t.mock.timers.enable({ apis: ['Date'], now: new Date(month + '-12T00:01:00+07:00') });
  const historical = await expect(200, '/api/admin/showtimes/batch-movies?startDate=' + month + '-10&endDate=' + month + '-11');
  const film = historical.movies.find(item => item.id === id(boundary));
  assert.deepEqual(film.eligibleDates, ['10', '11'].map(day => month + '-' + day));
  assert.deepEqual(film.schedulableDates, []);
  assert.equal(historical.coverage[0].daysWithAllMoviesScheduled.length, 0);
  const mixed = await expect(200, '/api/admin/showtimes/batch-movies?startDate=' + month + '-11&endDate=' + month + '-13');
  assert.deepEqual(mixed.movies.find(item => item.id === id(boundary)).schedulableDates, [month + '-12']);
});

test('selected incident only changes requested slots and keeps literal reason and before/after history', async () => {
  const route = '/api/admin/showtimes/room-transfers/incident';
  const [first, second] = await Promise.all(['08:10', '13:10'].map(async time =>
    (await expect(201, '/api/admin/showtimes', 'POST', single(rooms[7], movies[0], '06', time))).showtime));
  const scope = { mode: 'RANGE', fromRoomId: id(rooms[7]), ...dates('06'), showtimeIds: [id(first)] };
  const initial = await expect(200, route + '/analyze', 'POST', scope);
  assert.deepEqual(initial.affected.map(item => item.id), [id(first)]);
  const reason = '  Máy chiếu lỗi\n Cầu chì đã ngắt.  ';
  const { replacements } = await expect(200, route + '/confirm', 'POST', { scope, signature: initial.plans[0].signature, reason });
  assert.equal(replacements.length, 1);
  assert.equal(await Showtime.findById(second._id).distinct('cancelledAt').then(values => values.filter(Boolean).length), 0);
  const slots = await expect(200, '/api/admin/showtimes?viewDate=' + month + '-06&includeCoordination=true&includeCancelled=true&readOnly=true');
  const history = slots.find(slot => id(slot) === replacements[0].showtimeId).coordination;
  assert.equal(history[0].reason, reason);
  assert.equal(String(history[0].before.roomId), id(rooms[7]));
  assert.notEqual(String(history[0].after.roomId), id(rooms[7]));
  const target = replacements[0].showtimeId;
  const archived = await expect(200, '/api/admin/showtimes/' + target, 'DELETE');
  assert.equal(archived.deletedCompletely, true);
  const audit = await AuditLog.findOne({ actionType: 'SINGLE_DELETE', showtimeIds: target }).lean();
  assert.equal(audit.deletedShowtimesInfo[0].startTime.toISOString(), history[0].after.start);
  // Reproduce earlier records that stored IDs only.
  const transfers = mongoose.connection.collection('showtimeroomtransfers');
  await transfers.updateOne({ 'replacements.showtimeId': new mongoose.Types.ObjectId(target) }, { $unset: { 'replacements.0.after': '' } });
  const historical = await expect(200, '/api/admin/showtimes?viewDate=' + month + '-06&includeCoordination=true&includeCancelled=true&readOnly=true');
  const change = historical.find(slot => id(slot) === id(first)).coordination[0];
  assert.equal(change.after.start, history[0].after.start);
  assert.equal(change.after.room, history[0].after.room);
  assert.equal(change.reason, reason);
});

test('cross-month batch can use the same physical room for separate monthly film assignments', async () => {
  const next = nextBusinessMonth(month);
  const theatre = await Cinema.create({ name: 'Cross-month fixture', slug: 'cross-month-fixture', city: 'Đà Nẵng', address: 'Fixture' });
  const room = await Room.create({ cinemaId: theatre._id, roomNumber: 1, name: 'Cross-month room',
    roomType: ACTIVE_CINEMA_ROOM_TYPES[0], totalSeats: 88 });
  const [earlier, later] = await Movie.create([month, next].map(key => ({
    title: 'Cross month ' + key, genre: 'Fixture', duration: 100, posterUrl: '/fixture',
    releaseMonths: [key], releaseDate: new Date(key + '-01T00:00:00+07:00'),
  })));
  const endOfMonth = new Date(Date.UTC(Number(next.slice(0, 4)), Number(next.slice(5, 7)) - 1, 0)).toISOString().slice(0, 10);
  const roomId = id(room);
  const input = {
    startDate: endOfMonth, endDate: next + '-01', movieIds: [id(earlier), id(later)], roomIds: [roomId],
    roomAssignments: [earlier, later].map(movie => ({ roomId, movieId: id(movie) })),
    scheduleMode: 'manual', timeSlots: ['09:30'],
  };
  const route = '/api/admin/showtimes/schedule-batch';
  const preview = await expect(200, route, 'POST', { ...input, preview: true });
  assert.deepEqual(preview.validSlots.map(slot => [slot.date, slot.roomId, slot.movieId]), [
    [endOfMonth, roomId, id(earlier)], [next + '-01', roomId, id(later)],
  ]);
  const confirmed = await expect(200, route, 'POST', { ...input, expectedSignature: preview.validSignature });
  assert.equal(confirmed.createdSlotIds.length, 2);
  assert.equal(await ShowtimeSeat.countDocuments({ showtimeId: { $in: confirmed.createdSlotIds } }), 176);
});
