import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { MongoClient, ObjectId, BSON } from 'mongodb';
import { buildStandard88SeatTemplates } from '../src/utils/roomLayoutConfig.js';
import { computeShowtimeLifecycle } from '../src/services/showtimeLifecycleService.js';
import { roomUnavailable } from '../src/services/roomMaintenance.js';
import { countSeatsFromString } from '../src/utils/statisticsUtils.js';

const month = '2026-12';
const date = day => new Date(day+'T00:00:00+07:00');
const from = date('2026-12-01'), to = date('2027-01-01');
const agendaWindow = { $gte: date('2026-11-30'), $lt: date('2027-01-02') };
const assignments = [
  { title:/Moana 2/i, numbers:[1,4,7] },
  { title:/Mufasa/i, numbers:[2,5,8] },
  { title:/Venom/i, numbers:[3,6,9] },
];
const id = String;
const json = value => BSON.EJSON.stringify(value,{relaxed:false});
const hash = value => createHash('sha256').update(value).digest('hex');
const byId = list => new Map(list.map(item=>[id(item._id),item]));
const group = (list, key) => Map.groupBy(list,item=>id(item[key]));
const strip = (item, ignored) => Object.fromEntries(Object.entries(item).filter(([key])=>!ignored.includes(key)));
const stable = (list, fields) => list.map(item=>strip(item,fields));
const calendarSlot = row => row.startTime >= from && row.startTime < to;
const active = row => !row.cancelledAt && row.lifecycleStatus !== 'CANCELLED';
const layoutKey = seat => [seat.seatNumber,seat.row,seat.col,seat.type].join('/');
const layout = new Set(buildStandard88SeatTemplates().map(layoutKey));
const fingerprint = state => hash(json({
  ...state, rooms:stable(state.rooms,['scheduleRevision']), movies:stable(state.movies,['releaseScheduleRevision']),
  agenda:state.agenda.map(slot=>strip(slot,active(slot)?['bookingRevision','lifecycleStatus']:['bookingRevision'])),
}));

export async function readDecemberState(db, session) {
  const read = (name, filter) => db.collection(name).find(filter,{session}).sort({_id:1}).toArray();
  const rooms = await read('rooms',{roomNumber:{$gte:1,$lte:9}});
  assert.equal(rooms.length,9,'Expected one nine-room cinema');
  assert.equal(new Set(rooms.map(room=>room.roomNumber)).size,9);
  const cinemaId = rooms[0].cinemaId;
  assert(rooms.every(room=>id(room.cinemaId)===id(cinemaId)));
  const movies = await read('movies',{title:{$in:assignments.map(item=>item.title)}});
  assert.equal(movies.length,3);
  const agenda = await read('showtimes',{cinemaId,startTime:agendaWindow});
  const ids = agenda.filter(calendarSlot).map(slot=>slot._id);
  const seats = await read('showtimeseats',{showtimeId:{$in:ids}});
  const bookings = await read('bookings',{showtimeId:{$in:ids}});
  const intents = await read('paymentintents',{$or:[
    {'ticket.showtimeId':{$in:[...ids,...ids.map(id)]}},
    {bookingId:{$in:bookings.map(booking=>booking._id)}},
    {_id:{$in:bookings.map(booking=>booking.paymentIntentId).filter(Boolean)}},
  ]});
  const refunds = await read('paymentrefunds',{$or:[
    {bookingId:{$in:bookings.map(booking=>booking._id)}},{intentId:{$in:intents.map(intent=>intent._id)}},
  ]});
  const ledger = await read('batchmonthlyrooms',{cinemaId,month});
  return {cinemaId,rooms,movies,agenda,seats,bookings,intents,refunds,ledger};
}

export function planDecemberReassignment(state, now) {
  const { rooms, movies, agenda } = state;
  const index = byId(rooms), movieIndex = byId(movies);
  const target = new Map(), owners = new Map();
  for (const assignment of assignments) {
    const matches = movies.filter(movie=>assignment.title.test(movie.title));
    assert.equal(matches.length,1);
    for (const number of assignment.numbers) {
      const room = rooms.find(item=>item.roomNumber===number);
      assert(room && room.totalSeats===88);
      const key = id(matches[0]._id)+'/'+room.roomType;
      assert(!target.has(key),'Duplicate room type');
      target.set(key,room);
      owners.set(id(room._id),id(matches[0]._id));
    }
  }
  const seats = group(state.seats,'showtimeId'), bookings = group(state.bookings,'showtimeId');
  const bookingIds = byId(state.bookings), intents = new Set();
  for(const intent of state.intents) {
    if(intent.ticket?.showtimeId) intents.add(id(intent.ticket.showtimeId));
    const booking = bookingIds.get(id(intent.bookingId));
    if(booking) intents.add(id(booking.showtimeId));
  }
  const moves = [], blocked = [], kept = [], historical = [];
  for (const slot of agenda.filter(calendarSlot)) {
    const slotId = id(slot._id);
    if (!active(slot) || +slot.startTime<=+now) { historical.push(slotId); continue; }
    const source=index.get(id(slot.roomId));
    const room=target.get(id(slot.movieId)+'/'+source?.roomType);
    if (!room) { blocked.push({slotId,reason:'Unknown movie or room'}); continue; }
    if (id(room._id)===id(slot.roomId)) { kept.push(slotId); continue; }
    const life=computeShowtimeLifecycle({...slot,movieDuration:movieIndex.get(id(slot.movieId))?.duration},now);
    const orders=bookings.get(slotId)||[], inventory=seats.get(slotId)||[], booked=inventory.filter(seat=>seat.status==='BOOKED');
    const orderMap=byId(orders);
    const bookingSeatsValid=orders.every(order=>{
      const owned=booked.filter(seat=>id(seat.bookingId)===id(order._id)).map(seat=>seat.seatNumber);
      const ticketNames=String(order.seats||'').split(',').map(name=>name.trim()).filter(Boolean);
      return id(order.roomId)===id(slot.roomId)&&id(order.movieId)===id(slot.movieId)&&order.status==='PAID'
        &&order.paymentStatus==='SIMULATED'&&!order.paymentIntentId&&!order.isCheckedIn
        &&owned.length>0&&owned.length===countSeatsFromString(order.seats)
        &&ticketNames.length===owned.length&&ticketNames.every(name=>owned.includes(name));
    });
    let reason;
    if(slot.isLocked||slot.replacesShowtimeId) reason='Locked or incident replacement';
    else if(room.status!=='ACTIVE'||roomUnavailable(room,life.startTime,life.cleaningEndTime)) reason='Target unavailable';
    else if(intents.has(slotId)||!bookingSeatsValid) reason='Payment or booking protected';
    else if(inventory.length!==88||new Set(inventory.map(layoutKey)).size!==88||inventory.some(seat=>
      !layout.has(layoutKey(seat))||id(seat.roomId)!==id(slot.roomId)||seat.holdId||seat.holdOwnerId||seat.holdExpiresAt||seat.holdCreatedAt
      ||(seat.status==='AVAILABLE'?Boolean(seat.bookingId):seat.status!=='BOOKED'||!orderMap.has(id(seat.bookingId))))) reason='Seat inventory protected';
    if(reason) blocked.push({slotId,reason});
    else moves.push({slotId,movieId:id(slot.movieId),source:id(slot.roomId),target:id(room._id),start:+slot.startTime,
      cleaningEnd:+life.cleaningEndTime,bookings:orders.map(order=>id(order._id))});
  }
  const pending=new Map(moves.map(move=>[move.slotId,move]));
  const grouped=Map.groupBy(agenda.filter(active),slot=>pending.get(id(slot._id))?.target||id(slot.roomId));
  const conflicts=[];
  for(const queue of grouped.values()){
    const intervals=queue.map(slot=>({slotId:id(slot._id),start:+slot.startTime,
      end:+computeShowtimeLifecycle({...slot,movieDuration:movieIndex.get(id(slot.movieId))?.duration},now).cleaningEndTime}))
      .sort((a,b)=>a.start-b.start);
    for(let i=0;i<intervals.length;i++)for(let j=i+1;j<intervals.length&&intervals[j].start<intervals[i].end;j++){
      if(pending.has(intervals[i].slotId)||pending.has(intervals[j].slotId)) conflicts.push([intervals[i].slotId,intervals[j].slotId]);
    }
  }
  const matrix=(planned)=>Object.fromEntries(movies.map(movie=>[movie.title,Object.fromEntries(rooms.map(room=>[
    room.roomNumber,agenda.filter(slot=>active(slot)&&calendarSlot(slot)&&slot.startTime>now&&id(slot.movieId)===id(movie._id)
      &&(planned?pending.get(id(slot._id))?.target||id(slot.roomId):id(slot.roomId))===id(room._id)).length,
  ]))]));
  return {moves,blocked,conflicts,kept,historical,owners:[...owners],before:matrix(false),after:matrix(true)};
}

async function runSandboxMigration() {
const [mode, port, directory, expectedHash] = process.argv.slice(2);
assert(['preview','apply'].includes(mode)&&/^\d{4,5}$/.test(port||'')&&directory,'Expected preview|apply, sandbox port, run directory');
const client=new MongoClient('mongodb://127.0.0.1:'+port+'/movietix_sandbox_db?replicaSet=testset');
try {
  await client.connect();
  const db=client.db();
  assert.equal(db.databaseName,'movietix_sandbox_db');
  assert.equal((await db.command({hello:1})).setName,'testset');
  assert(await db.collection('sandboxpreviewmetadata').findOne({_id:'catalog-complete'}),'Unrecognized sandbox');
  const session=client.startSession();
  try {
    const manifestPath=join(directory,'manifest.ejson'), backupPath=join(directory,'before.ejson');
    const transaction={readConcern:{level:'snapshot'},writeConcern:{w:'majority'}};
    if(mode==='preview'){
      const cutoff=new Date();
      const state=await session.withTransaction(()=>readDecemberState(db,session),transaction);
      const plan=planDecemberReassignment(state,cutoff);
      writeFileSync(backupPath,json(state),{flag:'wx'});
      const bytes=json({cutoff,snapshot:fingerprint(state),backupHash:hash(readFileSync(backupPath)),...plan});
      writeFileSync(manifestPath,bytes,{flag:'wx'});
      console.log(JSON.stringify({manifest:hash(bytes),backup:hash(readFileSync(backupPath)),cutoff,
        moved:plan.moves.length,kept:plan.kept.length,historical:plan.historical.length,
        blocked:plan.blocked.length,conflicts:plan.conflicts.length,before:plan.before,after:plan.after}));
    }else{
      const bytes=readFileSync(manifestPath);
      assert.equal(hash(bytes),expectedHash,'Manifest hash differs');
      const manifest=BSON.EJSON.parse(bytes.toString(),{relaxed:true});
      assert.equal(hash(readFileSync(backupPath)),manifest.backupHash,'Backup hash differs');
      assert(!manifest.blocked.length&&!manifest.conflicts.length,'Preview contains unresolved showtimes');
      const result=await session.withTransaction(async()=>{
        const state=await readDecemberState(db,session);
        assert.equal(fingerprint(state),manifest.snapshot,'State changed since backup');
        const now=new Date(), plan=planDecemberReassignment(state,now);
        assert(!plan.blocked.length&&!plan.conflicts.length);
        assert.equal(json(plan.moves),json(manifest.moves),'Move set changed since backup');
        assert.equal(state.ledger.length,0,'A December ledger already exists');
        for(const room of state.rooms)await db.collection('rooms').updateOne({_id:room._id},{$inc:{scheduleRevision:1}},{session});
        for(const movie of state.movies)await db.collection('movies').updateOne({_id:movie._id},{$inc:{releaseScheduleRevision:1}},{session});
        const slotIndex=byId(state.agenda), roomIndex=byId(state.rooms);
        const affected=plan.moves.map(move=>({
          ...move, slot:slotIndex.get(move.slotId), destination:roomIndex.get(move.target),
        }));
        const movesById=new Map(affected.map(move=>[move.slotId,move]));
        if(affected.length){
          const moved=await db.collection('showtimes').bulkWrite(affected.map(({slot,destination})=>({updateOne:{
            filter:{_id:slot._id,roomId:slot.roomId,startTime:{$eq:slot.startTime,$gt:now},price:slot.price,isLocked:{$ne:true},cancelledAt:null},
            update:{$set:{roomId:destination._id,roomName:destination.name,updatedAt:now},$inc:{bookingRevision:1}},
          }})),{session});
          assert.equal(moved.modifiedCount,affected.length);
          const seats=await db.collection('showtimeseats').bulkWrite(affected.map(({slot,destination})=>({updateMany:{
            filter:{showtimeId:slot._id,roomId:slot.roomId},update:{$set:{roomId:destination._id,updatedAt:now}},
          }})),{session});
          assert.equal(seats.modifiedCount,affected.length*88);
          const writes=affected.flatMap(({slot,destination,bookings})=>bookings.map(booking=>({updateOne:{
            filter:{_id:new ObjectId(booking),showtimeId:slot._id,roomId:slot.roomId,status:'PAID',paymentStatus:'SIMULATED'},
            update:{$set:{roomId:destination._id,updatedAt:now}},
          }})));
          if(writes.length)assert.equal((await db.collection('bookings').bulkWrite(writes,{session})).modifiedCount,writes.length);
        }
        await db.collection('batchmonthlyrooms').insertMany(plan.owners.map(([roomId,movieId])=>({
          cinemaId:state.cinemaId,month,roomId:new ObjectId(roomId),movieId:new ObjectId(movieId),
          roomType:roomIndex.get(roomId).roomType,historicalCutoff:manifest.cutoff,migrationId:expectedHash,createdAt:now,updatedAt:now,
        })),{session});
        const after=await readDecemberState(db,session);
        const verify=(before,updated,fields,lookup)=>{
          assert.equal(before.length,updated.length);
          for(let i=0;i<before.length;i++){
            const move=movesById.get(id(lookup(before[i])));
            assert.equal(json(strip(before[i],move?fields:[])),json(strip(updated[i],move?fields:[])));
            if(move)assert.equal(id(updated[i].roomId),move.target);
          }
        };
        verify(state.agenda,after.agenda,['roomId','roomName','bookingRevision','updatedAt'],item=>item._id);
        verify(state.seats,after.seats,['roomId','updatedAt'],item=>item.showtimeId);
        verify(state.bookings,after.bookings,['roomId','updatedAt'],item=>item.showtimeId);
        assert.equal(json(state.intents),json(after.intents));
        assert.equal(json(state.refunds),json(after.refunds));
        assert.equal(after.ledger.length,9);
        assert(affected.every(move=>move.start>Date.now()),'A moved showtime has now started');
        await db.collection('roommigrationjournal').insertOne({migrationId:expectedHash,month,at:now,moves:plan.moves},{session});
        return {moved:affected.length,bookings:affected.reduce((sum,move)=>sum+move.bookings.length,0),seats:affected.length*88,ledger:9,before:plan.before,after:plan.after};
      },transaction);
      writeFileSync(join(directory,'result.json'),JSON.stringify(result,null,2),{flag:'wx'});
      console.log(JSON.stringify(result));
    }
  } finally { await session.endSession(); }
} finally { await client.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await runSandboxMigration();
