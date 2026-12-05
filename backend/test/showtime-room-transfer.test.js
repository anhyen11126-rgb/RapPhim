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
  const warnings = await expect(200,batch,'POST',{...changed,preview:true});
  assert.equal(warnings.roomChanges.length,1);
  await expect(409,batch,'POST',{...changed,expectedSignature:warnings.validSignature});
  await expect(200,batch,'POST',{...changed,expectedSignature:warnings.validSignature,acceptRoomChanges:true});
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
  await expect(201, '/api/admin/showtimes', 'POST', single(maintenance, movie, '20', '15:00'));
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
});
