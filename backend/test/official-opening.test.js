import assert from 'node:assert/strict';
import { test } from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { applyOpening, previewOpening } from '../scripts/official-opening-cutover.mjs';
import { getYearFinanceConfiguration } from '../src/services/filmBusinessConfigService.js';
import { getFilmBusinessYearReport } from '../src/services/filmBusinessService.js';
import statistics from '../src/services/statisticsService.js';
import { readCash } from '../src/services/cinemaCashService.js';
import { getEffectiveReleaseDate, getMovieReleaseStatus } from '../src/services/bookingPolicy.js';

test('opening cutover archives the November program and exposes May without changing showtimes or orders',async t=>{
  const mongo=await MongoMemoryReplSet.create({replSet:{count:1}});
  t.after(async()=>{await mongoose.disconnect();await mongo.stop();});
  await mongoose.connect(mongo.getUri('official_opening_test'));
  const db=mongoose.connection.db;
  const id=()=>new mongoose.Types.ObjectId();
  const cinemaId=id(),roomId=id(),actor=id(),showtimeId=id(),decSlot=id(),decMovie=id();
  const nov='2026-11',may='2027-05';
  const movies=['Dune 2','Mai','Deadpool & Wolverine'].map(title=>({_id:id(),title,releaseMonths:[nov],
    status:'ENDED',duration:120,poster:'poster-'+title}));
  const films=movies.map((movie,index)=>({movieId:String(movie._id),month:nov,license:[450e6,350e6,650e6][index]}));
  const fees=films.map(film=>({_id:film.movieId+'/'+nov,movieId:new mongoose.Types.ObjectId(film.movieId),month:nov,amount:film.license}));
  const slots=[
    {_id:showtimeId,cinemaId,roomId,movieId:movies[0]._id,startTime:new Date('2026-11-25T08:00:00+07:00')},
    {_id:decSlot,cinemaId,roomId,movieId:decMovie,startTime:new Date('2026-12-01T08:00:00+07:00')},
  ];
  const orders=[{_id:id(),bookingCode:'NOV-HISTORY',showtimeId,status:'PAID',paymentStatus:'SIMULATED',
    createdAt:new Date('2026-11-25T07:00:00+07:00'),totalAmount:150000,seats:'A1'}];
  const assumptions={ticketPrice:150000,comboPrice:100000,comboRate:.5,comboCostRate:.306,paymentRate:.01,taxRate:.2,forecastFill:.5};
  const roomMonths=[nov,'2026-12'].map(month=>({roomId:String(roomId),month,budget:31000,standardMinutes:2000,
    breakdown:{staff:31000,utilities:0,marketing:0,maintenance:0,overhead:0,depreciation:0}}));
  const model={version:'cutover-test',cinemaId:String(cinemaId),operationStart:'2026-11-25',depreciationStart:'2026-11-25',
    films:[...films,{movieId:String(decMovie),month:'2026-12',license:450000}],roomMonths,reserves:[],plannedSlots:[],assumptions};
  await Promise.all([
    db.collection('movies').insertMany([...movies,{_id:decMovie,title:'December',duration:100,releaseMonths:['2026-12']}]),
    db.collection('rooms').insertOne({_id:roomId,cinemaId,totalSeats:2}),
    db.collection('showtimes').insertMany(slots),
    db.collection('bookings').insertMany(orders),
    db.collection('movielicenses').insertMany(fees),
    db.collection('filmbusinessrevisions').insertOne({_id:2,model,createdAt:new Date(),updatedBy:actor}),
    db.collection('cinemacashaccounts').insertOne({_id:'SIMULATED',start:'2026-11-25',operating:20e9,reserve:40e9,
      monthlyBudget:200e6,version:1,sequence:0}),
  ]);
  const before=await previewOpening(db);
  await mongoose.connection.transaction(session=>applyOpening(db,before,session));
  await assert.rejects(previewOpening(db));
  assert.deepEqual(await db.collection('showtimes').find().toArray(),slots);
  assert.deepEqual(await db.collection('bookings').find().toArray(),orders);
  assert.equal(await db.collection('movielicenses').countDocuments({month:nov}),3);
  const config=await getYearFinanceConfiguration(2026);
  const officialStart=config.model.officialStart;
  const novFilters={year:2026,month:11,timeRange:'by_month',officialStart};
  assert.equal((await statistics.getShowtimesStats(novFilters)).total,0);
  const finance=await getFilmBusinessYearReport({year:2026,...config,respectPeriod:true,filters:novFilters});
  assert.equal(finance.rows.length,0);
  assert.equal(finance.summary.model.SIMULATED.revenue,0);
  assert.equal(finance.summary.model.SIMULATED.cost,null);
  const cash=await readCash({start:'2026-11-01',end:'2026-12-08'},'SIMULATED','2026-12-08',officialStart);
  assert.equal(cash.ticketActivity.received,0);
  assert.equal(cash.account.start,officialStart);
  assert.equal(cash.totals.operating,20e9);
  assert.equal(cash.totals.reserve,40e9);
  const mayConfig=await getYearFinanceConfiguration(2027);
  const mayFinance=await getFilmBusinessYearReport({year:2027,...mayConfig,respectPeriod:true,
    filters:{year:2027,month:5,timeRange:'by_month'}});
  assert.equal(mayFinance.rows.reduce((sum,row)=>sum+row.targetLicense,0),1_450_000_000);
  assert.equal(mayFinance.rows.reduce((sum,row)=>sum+row.slots,0),0);
  for(const movie of movies){
    const fresh=await db.collection('movies').findOne({_id:movie._id});
    assert.equal(getMovieReleaseStatus(fresh,[],new Date('2026-12-08')),'COMING_SOON');
    assert.equal(+getEffectiveReleaseDate(fresh,new Date('2026-12-08')),+new Date(may+'-01T00:00:00+07:00'));
    assert.equal(fresh.poster,movie.poster);
  }
});
