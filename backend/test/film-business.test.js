import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { calculateBusinessPlan, getFilmBusinessReport, getFilmBusinessYearReport } from '../src/services/filmBusinessService.js';
import { getFilmBusinessRevision, saveFilmBusinessRevision } from '../src/services/filmBusinessConfigService.js';
import { exportFilmBusiness, readFilmBusinessYear, readMovieLicenses, writeMovieLicense } from '../src/controllers/filmBusinessController.js';
import ExcelJS from 'exceljs';
import { configureCash, postCash, readCash } from '../src/services/cinemaCashService.js';
import { readBookingSales } from '../src/services/bookingSalesService.js';

const assumptions = {
  ticketPrice: 150000, comboPrice: 100000, comboRate: 0.5,
  comboCostRate: 0.306, paymentRate: 0.01, taxRate: 0.2, forecastFill: 0.5,
};

test('zero occupancy retains fixed costs and seven scenarios use the same contribution', () => {
  const result = calculateBusinessPlan(365400, 10, assumptions);
  assert.equal(result.contribution, 182700);
  assert.equal(result.breakEven, 2);
  assert.equal(result.breakEvenFill, 0.2);
  assert.deepEqual(result.scenarios.map(row => row.fill), [0, 10, 25, 50, 75, 90, 100]);
  assert.equal(result.scenarios[0].profit, -365400);
  assert.equal(result.scenarios[0].afterTax, -365400);
  assert.equal(result.scenarios.at(-1).profit, 1461600);
});

test('report reconciles idle and booked cost without mixing payment sources or reserves', async t => {
  const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  t.after(async () => { await mongoose.disconnect(); await mongo.stop(); });
  await mongoose.connect(mongo.getUri('davenor_film_business_test'));
  const db = mongoose.connection.db;
  const id = () => new mongoose.Types.ObjectId();
  const cinemaId = id(), movieId = id(), roomId = id(), showtimeId = id(), cancelled = id(), verifiedId = id();
  const future = id();
  const tickets = [{ seatNumber: 'A1', price: 150000 }];
  const insert = (model, docs) => db.collection(mongoose.model(model).collection.name).insertMany(docs);
  await Promise.all([
    insert('Movie', [{ _id: movieId, title: 'Film', duration: 100 }]),
    insert('Room', [{ _id: roomId, cinemaId, totalSeats: 10 }]),
    insert('Showtime', [
      { _id: showtimeId, cinemaId, roomId, movieId, startTime: new Date('2020-01-01T01:00Z') },
      { _id: cancelled, cinemaId, roomId, movieId, startTime: new Date('2020-01-03T01:00Z'), cancelledAt: new Date('2020-01-02') },
      { _id: future, cinemaId, roomId, movieId, startTime: new Date('2020-02-01T01:00Z') },
    ]),
    insert('ShowtimeSeat', [{ showtimeId, seatNumber: 'A1' }, { showtimeId, seatNumber: 'A2' }]),
    insert('Booking', [
      { _id: verifiedId, bookingCode: 'VER', showtimeId, status: 'PAID', paymentStatus: 'VERIFIED', seats: 'A1', totalAmount: 150000,
        createdAt: new Date('2020-01-01T00:05:00+07:00'), priceSnapshot: { tickets } },
      { bookingCode: 'SIM', showtimeId, status: 'PAID', paymentStatus: 'SIMULATED', seats: 'A2', totalAmount: 240000,
        createdAt: new Date('2020-01-01T00:06:00+07:00'),
        priceSnapshot: { tickets, combos: [{ quantity: 1, price: 100000 }], discount: 10000 } },
      { bookingCode: 'PENDING', showtimeId, status: 'PENDING', paymentStatus: 'VERIFIED', seats: 'A3', totalAmount: 150000 },
    ]),
    insert('PaymentRefund', [{ bookingId: verifiedId, operation: 'test-refund', requestId: 'test-refund', amount: 10000, status: 'REFUNDED' }]),
    insert('Expense', [
      { cinemaId, movieId, date: new Date('2020-01-02'), amount: 8000 },
      { cinemaId, movieId, date: new Date('2020-01-02'), amount: 60000, type:'DEPRECIATION', costCode:'LEGACY-DEPRECIATION' },
    ]),
  ]);
  const model = {
    version: 'test', cinemaId: String(cinemaId), assumptions,operationStart:'2020-01-01',depreciationStart:'2020-01-01',
    films: [{ movieId: String(movieId), month: '2020-01', license: 100000 }],
    roomMonths: [{ roomId: String(roomId), month: '2020-01', budget: 120000, standardMinutes: 1200,
      breakdown: { utilities: 10000, staff: 30000, marketing: 5000, maintenance: 10000, depreciation: 60000, overhead: 5000 } }],
    reserves: [{ month: '2020-01', amount: 30000 }],
    plannedSlots: [{ movieId: String(movieId), roomId: String(roomId), month: '2020-01', count: 1, minutes: 120 }],
  };
  const report = await getFilmBusinessReport({ model });
  const [film] = report.rows;
  assert.equal(report.details.length, 2);
  assert.equal(film.cancelled, 1);
  assert.equal(film.roomCost, 6000);
  assert.equal(film.plannedRoomCost, 6000);
  assert.equal(film.roomBreakdown.depreciation, 12000);
  assert.equal(report.summary.budgetBreakdown.depreciation, 60000);
  assert.equal(report.summary.idle, 48000);
  assert.equal(report.summary.fixed, 160000);
  assert.equal(report.summary.reserve, 30000);
  assert.equal(report.summary.recordedExpense, 8000);
  assert.equal(report.summary.allocationVariance, 0);
  assert.equal(report.summary.scheduledBreakEvenFill, 0.5);
  assert.equal(report.summary.breakEvenFill, 1/12);
  assert.equal(film.revenue.VERIFIED.completed, 140000);
  assert.equal(film.revenue.VERIFIED.refunded, 10000);
  assert.equal(film.revenue.SIMULATED.completed, 240000);
  assert.equal(film.revenue.SIMULATED.discount, 10000);
  assert.equal(film.revenue.SIMULATED.comboRevenue, 100000);
  assert.equal(film.revenue.SIMULATED.completedTicketRevenue, 150000);
  assert.equal(film.revenue.SIMULATED.completedComboRevenue, 100000);
  assert.deepEqual(film.operatingResult.SIMULATED, { variable: 33000, totalCost: 145000, profit: 95000, margin: 95000/240000 });
  assert.deepEqual(film.operatingResult.VERIFIED, { variable: 1400, totalCost: 113400, profit: 26600, margin: 26600/140000 });
  const scoped = await getFilmBusinessReport({ model, filters: { showtimeId: String(showtimeId) } });
  assert.equal(scoped.details.length, 1);
  assert.equal(scoped.summary.fixed, 6000);
  assert.equal(scoped.summary.reserve, null);
  const incorrect = structuredClone(model);
  incorrect.roomMonths[0].breakdown.overhead++;
  incorrect.roomMonths[0].breakdown.staff++;
  await assert.rejects(getFilmBusinessReport({ model: incorrect }), { status: 400 });

  const operatingPlan = { ...model, capacityPlan: { seats: 712800, operatingDays: 180 } };
  const full = await getFilmBusinessReport({ model: operatingPlan });
  assert.equal(full.summary.capacity, 2);
  assert.equal(full.summary.capacityPlan.seats, 712800);
  assert.equal(full.summary.scenarios.at(-1).tickets, 712800);
  assert.equal(full.summary.breakEvenFill, 1/712800);
  const day = date => ({ wholeModel:false,timeRange:'custom',customStart:date,customEnd:date });
  const partial = await getFilmBusinessReport({ model:operatingPlan,filters:day('2020-01-01') });
  assert.equal(partial.summary.capacityPlan.seats, Math.round(712800/31));
  assert.equal(partial.summary.capacity, 2);
  assert.equal(partial.summary.breakEvenFill, partial.summary.breakEven/partial.summary.capacityPlan.seats);
  const empty = await getFilmBusinessReport({ model:operatingPlan,filters:day('2020-02-01') });
  assert.equal(empty.summary.capacityPlan, null);
  assert.equal(empty.summary.breakEvenFill, null);
  const filtered = await getFilmBusinessReport({ model:operatingPlan,filters:{movieId:String(movieId)} });
  assert.equal(filtered.summary.capacityPlan, null);
  assert.equal(filtered.summary.scenarioCapacity, 2);

  const adminId = id();
  const v1 = await saveFilmBusinessRevision({ expectedRevision:0,model:operatingPlan }, adminId);
  assert.equal(v1._id, 1);
  const next = { expectedRevision:1, model:{ ...operatingPlan, version:'test update' } };
  const concurrent = await Promise.allSettled([
    saveFilmBusinessRevision(next,adminId), saveFilmBusinessRevision(next,adminId),
  ]);
  assert.equal(concurrent.filter(result=>result.status==='fulfilled').length, 1);
  assert.equal(concurrent.find(result=>result.status==='rejected').reason.status, 409);
  assert.equal((await getFilmBusinessRevision())._id, 2);
  assert.equal((await getFilmBusinessRevision(1)).model.version, 'test');
  assert.equal(String((await getFilmBusinessRevision(1)).updatedBy), String(adminId));

  const newFilm=id();
  await insert('Movie',[{_id:newFilm,title:'New film',releaseMonths:['2020-01','2020-02','2099-01']}]);
  await db.collection(mongoose.model('Movie').collection.name).updateOne({_id:movieId},{$set:{releaseMonths:['2020-01','2020-02']}});
  const response={json(body){this.body=body;return this;},status(code){this.code=code;return this;}};
  const req={params:{id:String(newFilm)},admin:{id:String(adminId)},body:{month:'2020-01',amount:5000}};
  await writeMovieLicense(req,response);
  assert.equal(response.code,undefined);
  await readMovieLicenses(req,response);
  assert.equal(response.body.data[0].amount,5000);
  await writeMovieLicense({...req,params:{id:String(movieId)},body:{month:'2020-01',amount:95000}},response);
  assert.equal(response.code,undefined);
  await insert('Expense',[{cinemaId,date:new Date('2020-01-02'),amount:4000,costCode:'SHARED'}]);
  const yearModel={...operatingPlan,reserves:[...model.reserves,{month:'2020-02',amount:0}],
    films:[...model.films,{movieId:String(movieId),month:'2020-02',license:10000}],
    roomMonths:[...model.roomMonths,{...model.roomMonths[0],month:'2020-02'}]};
  const year=await getFilmBusinessYearReport({year:2020,model:yearModel});
  assert.equal(year.monthly.length,12);
  assert.deepEqual(year.rows.filter(row=>row.movieId===String(movieId)).map(row=>row.month),['2020-01','2020-02']);
  assert.deepEqual(year.rows.filter(row=>row.movieId===String(movieId)).map(row=>row.license),[95000,10000]);
  assert.deepEqual(year.rows.filter(row=>row.movieId===String(newFilm)).map(row=>row.license),[5000,null]);
  assert.equal(year.monthly[0].actual.cost,12000);
  assert.equal(year.monthly[0].actual.common,4000);
  assert.equal(year.summary.actual.revenue,140000);
  assert.equal(year.summary.actual.incompleteMonths,1);
  assert.equal(year.summary.actual.common,4000);
  const reconciled=await getFilmBusinessYearReport({year:2020,model:{...yearModel,films:[...yearModel.films,
    {movieId:String(newFilm),month:'2020-02',license:0}]}});
  const [january, february]=reconciled.monthly;
  assert(Math.abs(january.model.SIMULATED.cost-
    (reconciled.rows.filter(row=>row.month==='2020-01').reduce((sum,row)=>sum+row.operatingResult.SIMULATED.totalCost,0)+january.model.SIMULATED.common))<1e-7);
  assert(february.model.SIMULATED.profit<0);
  assert(Math.abs(reconciled.summary.model.SIMULATED.profit-january.model.SIMULATED.profit-february.model.SIMULATED.profit)<1e-7);
  const dayReport=await getFilmBusinessYearReport({year:2020,model:yearModel,filters:day('2020-01-01'),respectPeriod:true});
  assert.deepEqual(dayReport.period,{start:'2020-01-01',end:'2020-01-01'});
  assert.equal(dayReport.summary.model.SIMULATED.revenue,240000);
  assert(Math.abs(dayReport.summary.model.SIMULATED.license-100000/31)<1e-8);
  assert(dayReport.summary.model.SIMULATED.cost<january.model.SIMULATED.cost);
  assert(dayReport.rows.every(row=>row.month==='2020-01'));
  const filmDay=await getFilmBusinessYearReport({year:2020,model:yearModel,filters:{...day('2020-01-01'),movieId:String(movieId)},respectPeriod:true});
  assert.equal(filmDay.rows.length,1);
  assert.equal(filmDay.summary.model.SIMULATED.cost,filmDay.rows[0].operatingResult.SIMULATED.totalCost);
  const priorMode=process.env.PAYMENT_MODE;
  t.after(()=>{if(priorMode==null)delete process.env.PAYMENT_MODE;else process.env.PAYMENT_MODE=priorMode;});
  const query={year:'2020',timeRange:'by_month',month:'1',scope:'period'};
  process.env.PAYMENT_MODE='simulated';
  await readFilmBusinessYear({query},response);
  assert.equal(response.body.data.source,'SIMULATED');
  const expected=response.body.data.summary.model.SIMULATED;
  const cashDate='2020-01-01';
  await configureCash({start:cashDate,operating:20_000_000_000,reserve:40_000_000_000,monthlyBudget:200_000_000,
    version:0,confirmed:true},'admin','SIMULATED',cashDate);
  const register=(kind,amount,id,date=cashDate,reference='')=>postCash({kind,amount,requestId:id,note:kind,
    reference,confirmed:true},'admin','SIMULATED',date);
  await insert('Booking',[{bookingCode:'CASH-PAID',showtimeId:future,status:'PAID',paymentStatus:'SIMULATED',
    totalAmount:500_000,seats:'A1',priceSnapshot:{tickets:[{seatNumber:'A1',price:500_000}]},
    createdAt:new Date('2020-01-01T10:00:00+07:00')}]);
  const payable=()=>register('PAYABLE',300_000,'test-payable-00001');
  const duplicate=await Promise.all([payable(),payable()]);
  assert.equal(String(duplicate[0]._id),String(duplicate[1]._id));
  await assert.rejects(register('RECEIPT',500_000,'test-receipt-00001'),{status:400});
  await register('RESERVE_IN',100_000,'test-reserve-00001');
  await register('PAYMENT',100_000,'test-payment-00001','2020-01-02','test-payable-00001');
  await assert.rejects(register('PAYMENT',300_000,'test-payment-00002','2020-01-02','test-payable-00001'),{status:409});
  await register('RESERVE_OUT',40_000,'test-reserve-00002','2020-01-02');
  const cash=await readCash({start:cashDate,end:'2020-01-31'},'SIMULATED','2020-01-31');
  assert.deepEqual(cash.totals,{opening:20_000_000_000,received:740_000,refunds:0,due:300_000,paid:100_000,remaining:200_000,
    operating:20_000_580_000,shortfall:0,reserveOpening:40_000_000_000,added:100_000,used:40_000,reserve:40_000_060_000});
  assert.equal((await readCash({start:'2020-01-02',end:'2020-01-02'},'SIMULATED','2020-01-31')).totals.opening,20_000_640_000);
  assert.equal((await readCash({start:cashDate,end:'2020-12-31'},'SIMULATED')).totals.reserve,cash.totals.reserve);
  assert.equal((await readCash({start:cashDate,end:'2020-01-31'},'VERIFIED')).totals,null);
  const cashVerified=id(),cashSandbox=id();
  await insert('Booking',[
    {_id:cashVerified,bookingCode:'CASH-VERIFIED',showtimeId:future,status:'CANCELLED',paymentStatus:'VERIFIED',
      totalAmount:600_000,createdAt:new Date('2020-02-02T10:00:00+07:00'),refundAmount:200_000,refundStatus:'REFUNDED'},
    {_id:cashSandbox,bookingCode:'CASH-SANDBOX',showtimeId:future,status:'PAID',paymentStatus:'VERIFIED',
      paymentMode:'SANDBOX',totalAmount:999,createdAt:new Date('2020-02-02T10:00:00+07:00')},
    {bookingCode:'CASH-EXCHANGE',showtimeId:future,status:'CANCELLED',paymentStatus:'SIMULATED',totalAmount:190_000,
      createdAt:new Date('2020-02-02T10:00:00+07:00'),updatedAt:new Date('2020-02-04T10:00:00+07:00'),
      exchangeHistory:[{paymentStatus:'SIMULATED',priceDiff:-10_000,refundStatus:'SIMULATED',exchangedAt:new Date('2020-02-03T10:00:00+07:00')}],
      refundStatus:'SIMULATED',refundAmount:190_000},
  ]);
  await insert('PaymentRefund',[{bookingId:cashVerified,status:'REFUNDED',operation:'cash-refund',requestId:'cash-refund',
    amount:200_000,updatedAt:new Date('2020-02-04T10:00:00+07:00')}]);
  const feb={start:'2020-02-01',end:'2020-02-05'};
  assert.deepEqual((await readCash(feb,'VERIFIED')).ticketActivity,{received:600_000,refunds:200_000});
  const febCash=await readCash(feb,'SIMULATED');
  assert.deepEqual(febCash.ticketActivity,{received:200_000,refunds:200_000});
  assert.equal(febCash.totals.operating,cash.totals.operating);
  assert.equal(febCash.totals.reserve,cash.totals.reserve);
  const excel={type(){return this;},attachment(){return this;},send(buffer){this.buffer=buffer;},status(code){this.code=code;return this;},json(body){this.body=body;}};
  await exportFilmBusiness({query},excel);
  assert.equal(excel.code,undefined);
  const workbook=new ExcelJS.Workbook();
  await workbook.xlsx.load(excel.buffer);
  assert.equal(workbook.getWorksheet('Tổng hợp').getCell('B1').value,'SIMULATED');
  assert.equal(workbook.getWorksheet('Tổng hợp').getCell('B3').value,expected.revenue+500_000);
  const ranking=workbook.getWorksheet('Đóng góp doanh thu');
  const rankingRows=ranking.getRows(2,ranking.rowCount-1);
  assert.equal(rankingRows.reduce((sum,row)=>sum+row.getCell(3).value,0),expected.revenue+500_000);
  assert.ok(Math.abs(rankingRows.reduce((sum,row)=>sum+row.getCell(4).value,0)-1)<1e-7);
  const month=workbook.getWorksheet('Theo tháng trong kỳ').getRow(2);
  assert.ok(Math.abs(month.getCell(10).value+month.getCell(5).value-month.getCell(3).value)<1e-7);
  assert.ok(Math.abs(month.getCell(11).value-month.getCell(5).value-month.getCell(4).value)<1e-7);
  assert.ok(Math.abs(workbook.getWorksheet('Tổng hợp').getCell('B4').value-(expected.cost+5000))<1e-7);
  assert.ok(Math.abs(workbook.getWorksheet('Tổng hợp').getCell('B7').value-(expected.profit+495_000))<1e-7);
  const recovery=response.body.data.recovery;
  assert(recovery.threshold>expected.target);
  assert.equal(workbook.getWorksheet('Tổng hợp').getCell('B11').value,recovery.threshold);
  assert.equal(workbook.getWorksheet('Tổng hợp').getCell('B12').value,recovery.estimatedVariable);
  assert.equal(workbook.getWorksheet('Theo ngày').rowCount,32);
  assert.equal(workbook.getWorksheet('Nguồn tiền toàn rạp').getCell('B15').value,cash.totals.reserve);
  assert.equal(workbook.getWorksheet('Sổ tiền toàn rạp').rowCount,7);
  const dailyQuery={...query,...day('2020-01-01')};
  await readFilmBusinessYear({query:dailyQuery},response);
  assert.equal(response.body.data.monthToDate.model.SIMULATED.cost,dayReport.summary.model.SIMULATED.cost+5000);
  assert.equal(response.body.data.summary.model.SIMULATED.revenue,740000);
  assert.equal(response.body.data.completedRevenue.SIMULATED,240000);
  assert.equal(response.body.data.recovery.threshold,recovery.threshold);
  process.env.PAYMENT_MODE='production';
  await readFilmBusinessYear({query},response);
  assert.equal(response.body.data.source,'VERIFIED');
  assert.equal(response.body.data.summary.actual.revenue,140000);
  assert.equal(response.body.data.summary.actual.cost,12000);
  const futureYear=await getFilmBusinessYearReport({year:2099,model});
  assert.equal(futureYear.rows.length,1);
  assert.equal(futureYear.monthly[0].status,'FUTURE');
  assert.equal(futureYear.monthly[0].model.SIMULATED.profit,null);

  t.mock.timers.enable({apis:['Date'],now:new Date('2020-01-02T12:00:00+07:00')});
  try{
    const inProgress=await getFilmBusinessYearReport({year:2020,model:yearModel,filters:{timeRange:'by_month',year:2020,month:1},respectPeriod:true});
    const dayOne=await getFilmBusinessYearReport({year:2020,model:yearModel,filters:day('2020-01-01'),respectPeriod:true});
    const dayTwo=await getFilmBusinessYearReport({year:2020,model:yearModel,filters:day('2020-01-02'),respectPeriod:true});
    const inYear=await getFilmBusinessYearReport({year:2020,model:yearModel});
    const current=inProgress.summary.model.SIMULATED;
    const close=(a,b)=>assert(Math.abs(a-b)<1e-7,`${a} != ${b}`);
    close(current.fixed,160000*2/31);
    close(current.cost,dayOne.summary.model.SIMULATED.cost+dayTwo.summary.model.SIMULATED.cost);
    close(current.profit,dayOne.summary.model.SIMULATED.profit+dayTwo.summary.model.SIMULATED.profit);
    close(inYear.summary.model.SIMULATED.cost,current.cost);
    const plotted=inProgress.daily.filter(item=>item.status!=='FUTURE').map(item=>item.model.SIMULATED);
    for(const metric of ['revenue','cost','profit']){
      close(plotted.reduce((sum,item)=>sum+item[metric],0),current[metric]);
    }
    assert.equal(inProgress.daily[2].model.SIMULATED.profit,null);
    close(inProgress.monthly[0].model.SIMULATED.target,160000);
    assert.equal(dayTwo.summary.model.SIMULATED.revenue,0);
    assert(dayTwo.summary.model.SIMULATED.profit<0);
    assert.equal(inYear.summary.model.SIMULATED.lossMonths,0);
    assert.equal(inYear.monthly[1].model.SIMULATED.profit,null);
  }finally{t.mock.timers.reset();}

  const season={
    ...model,operationStart:'2026-11-16',depreciationStart:'2026-11-11',
    assumptions:{...assumptions,paymentRate:0},
    films:[{movieId:String(movieId),month:'2026-11',license:3000},{movieId:String(movieId),month:'2026-12',license:3100}],
    roomMonths:[['2026-11',18000,12000],['2026-12',18600,12400]].map(([month,staff,depreciation])=>({
      roomId:String(roomId),month,budget:staff+depreciation,standardMinutes:3000,
      breakdown:{staff,depreciation,utilities:0,marketing:0,maintenance:0,overhead:0},
    })),
    preparationCosts:[{date:'2026-11-05',amount:700,title:'Chuẩn bị'}],reserves:[],plannedSlots:[],
  };
  const beforeOpening=id();
  await insert('Showtime',[{_id:beforeOpening,cinemaId,roomId,movieId,startTime:new Date('2026-11-05T01:00Z')}]);
  await insert('Booking',[{bookingCode:'NOV-EARLY',showtimeId:beforeOpening,status:'PAID',paymentStatus:'SIMULATED',
    totalAmount:150000,seats:'A1',priceSnapshot:{tickets}}]);
  const previous=await getFilmBusinessRevision();
  await saveFilmBusinessRevision({expectedRevision:previous._id,model:season},adminId);
  const saved=await getFilmBusinessRevision();
  assert.equal(saved.model.operationStart,season.operationStart);
  assert.equal(saved.model.depreciationStart,season.depreciationStart);
  assert.deepEqual(saved.model.preparationCosts,season.preparationCosts);
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-07T12:00:00+07:00')});
  try {
    const load=(filters,model=season)=>getFilmBusinessYearReport({year:2026,model,filters,respectPeriod:Boolean(filters)});
    const [nov,dec,year,noDate,prepDay,depreciationDay,noAudience]=await Promise.all([
      load({timeRange:'by_month',year:2026,month:11}),load({timeRange:'by_month',year:2026,month:12}),load(),
      load({timeRange:'by_month',year:2026,month:11},{...season,operationStart:null}),
      load({...day('2026-11-05'),year:2026}),load({...day('2026-11-12'),year:2026}),load({...day('2026-11-17'),year:2026}),
    ]);
    const basis=report=>report.summary.model.SIMULATED;
    const near=(a,b)=>assert(Math.abs(a-b)<1e-7,`${a} != ${b}`);
    near(basis(nov).cost,12700);
    near(basis(dec).cost,4900);
    near(basis(year).cost,17600);
    near(basis(prepDay).cost,800);
    near(basis(depreciationDay).cost,100);
    near(basis(noAudience).cost,700);
    assert.equal(basis(noAudience).revenue,0);
    near(basis(noAudience).profit,-700);
    assert.equal(basis(nov).revenue,150000);
    assert.equal(basis(noDate).revenue,150000);
    assert.equal(basis(noDate).cost,null);
    assert.equal(basis(noDate).profit,null);
    near(basis(noDate).fixed,3700);
    const withoutDepreciationDate=await load({timeRange:'by_month',year:2026,month:11},{...season,depreciationStart:null});
    near(basis(withoutDepreciationDate).cost,basis(nov).cost);
    const byRoom=await load({timeRange:'by_month',year:2026,month:11,roomId:String(roomId)});
    assert.equal(byRoom.rows[0].targetFixed,0);
    assert.equal(byRoom.rows[0].operatingResult.SIMULATED.totalCost,0);
    near(nov.daily.reduce((sum,row)=>sum+row.model.SIMULATED.cost,0),basis(nov).cost);
    near(dec.daily.filter(row=>row.status!=='FUTURE').reduce((sum,row)=>sum+row.model.SIMULATED.cost,0),basis(dec).cost);
  }finally{t.mock.timers.reset();}

  const first=id(),last=id();
  await insert('Showtime',[
    {_id:first,cinemaId,roomId,movieId,startTime:new Date('2026-12-07T08:00:00+07:00')},
    {_id:last,cinemaId,roomId,movieId,startTime:new Date('2026-12-07T22:30:00+07:00')},
  ]);
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-07T12:00:00+07:00')});
  try{
    const liveQuery={year:'2026',scope:'period',timeRange:'by_month',month:'12',timeline:'true',movieId:String(movieId)};
    const liveReport=async()=>{
      await readFilmBusinessYear({query:liveQuery},response);
      return response.body.data;
    };
    process.env.PAYMENT_MODE='simulated';
    const empty=await liveReport();
    assert.equal(empty.live.date,'2026-12-07');
    assert.equal(empty.live.points.SIMULATED.at(-1).revenue,0);
    await insert('Booking',[
      {bookingCode:'LIVE-RECOGNIZED',showtimeId:first,status:'PAID',paymentStatus:'SIMULATED',totalAmount:150000,seats:'A1',
        createdAt:new Date('2026-12-07T06:00:00+07:00'),priceSnapshot:{tickets}},
      {bookingCode:'LIVE-ADVANCE',showtimeId:last,status:'PAID',paymentStatus:'SIMULATED',totalAmount:150000,seats:'A1',
        createdAt:new Date('2026-12-07T11:00:00+07:00'),priceSnapshot:{tickets}},
    ]);
    const active=await liveReport(),points=active.live.points.SIMULATED;
    assert.equal(points.at(-1).revenue,300000);
    assert.equal(active.completedRevenue.SIMULATED,150000);
    const today=active.daily.find(row=>row.date===active.live.date);
    assert.equal(today.advance.SIMULATED,150000);
    assert(Math.abs(today.model.SIMULATED.cost-points.at(-1).cost)<1e-7);
    assert.deepEqual((await liveReport()).live,active.live);
    await exportFilmBusiness({query:liveQuery},excel);
    await workbook.xlsx.load(excel.buffer);
    const liveSheet=workbook.getWorksheet('Trong ngày hoạt động');
    assert.equal(liveSheet.getRow(liveSheet.rowCount).getCell(2).value,300000);
    t.mock.timers.setTime(+new Date('2026-12-08T00:10:00+07:00'));
    assert.equal((await liveReport()).live.date,'2026-12-08');
    t.mock.timers.setTime(+new Date('2026-12-08T01:00:00+07:00'));
    const closed=await liveReport();
    assert.equal(closed.completedRevenue.SIMULATED,300000);
    assert.equal(closed.summary.model.SIMULATED.revenue,300000);
    assert.equal(closed.daily.find(row=>row.date==='2026-12-07').model.SIMULATED.revenue,300000);
    t.mock.timers.setTime(+new Date('2026-12-08T08:00:00+07:00'));
    const nextDay=await liveReport();
    assert.equal(nextDay.live.date,'2026-12-08');
    assert.equal(nextDay.live.points.SIMULATED.at(-1).revenue,0);
    assert.equal(nextDay.live.start,+new Date('2026-12-08T00:00:00+07:00'));
    const dailyQueryClosed={...liveQuery,timeRange:'custom',customStart:'2026-12-07',customEnd:'2026-12-07'};
    await readFilmBusinessYear({query:dailyQueryClosed},response);
    const hourly=response.body.data.hourly;
    assert.equal(hourly.length,24);
    assert.equal(hourly.reduce((sum,row)=>sum+row.model.SIMULATED.revenue,0),300000);
    assert.equal(hourly[6].model.SIMULATED.revenue,150000);
    assert.equal(hourly[11].model.SIMULATED.revenue,150000);
    await mongoose.connection.db.collection('bookings').updateOne({bookingCode:'LIVE-RECOGNIZED'},
      {$set:{refundStatus:'SIMULATED',refundAmount:10000}});
    const adjusted=await liveReport();
    assert.equal(adjusted.daily.find(row=>row.date==='2026-12-07').model.SIMULATED.revenue,290000);
    assert.equal(adjusted.live.points.SIMULATED.at(-1).revenue,0);
    await readFilmBusinessYear({query:{...liveQuery,timeRange:'this_year'}},response);
    const annual=response.body.data;
    assert.equal(annual.yearLive.date,'2026-12');
    assert.equal(annual.yearLive.points.SIMULATED.at(-1).revenue,290000);
    const exchangedId=id(), voidId=id();
    await insert('Booking',[
      {_id:exchangedId,bookingCode:'ACCOUNTING-EXCHANGE',showtimeId:last,status:'PAID',paymentStatus:'VERIFIED',
        totalAmount:130000,createdAt:new Date('2026-12-07T11:00:00+07:00'),
        exchangeHistory:[{priceDiff:-20000}],refundStatus:'REFUNDED',refundAmount:20000},
      {_id:voidId,bookingCode:'ACCOUNTING-VOID',showtimeId:last,status:'CANCELLED',paymentStatus:'VERIFIED',
        totalAmount:130000,createdAt:new Date('2026-12-07T11:00:00+07:00')},
    ]);
    await insert('PaymentRefund',[
      {bookingId:exchangedId,status:'REFUNDED',operation:'exchange:accounting-test',amount:20000},
      {bookingId:exchangedId,status:'REFUNDED',operation:'partial:accounting-test',amount:10000},
      {bookingId:exchangedId,status:'REFUND_PENDING',operation:'pending:accounting-test',amount:10000},
      {bookingId:voidId,status:'REFUNDED',operation:'cancel:accounting-test',amount:130000},
    ]);
    const facts=await readBookingSales({_id:{$in:[exchangedId,voidId]}});
    assert.equal(facts.find(row=>String(row._id)===String(exchangedId)).salesNet,120000);
    assert.equal(facts.find(row=>String(row._id)===String(voidId)).salesNet,0);

    for(const amount of [40000,30000,20000]){
      const movieId=id(),showtimeId=id();
      await insert('Movie',[{_id:movieId,title:`Rank ${amount}`,duration:100}]);
      await insert('Showtime',[{_id:showtimeId,cinemaId,roomId,movieId,startTime:new Date('2026-12-10T11:00:00+07:00')}]);
      await insert('Booking',[{bookingCode:`RANK-${amount}`,showtimeId,status:'PAID',paymentStatus:'SIMULATED',
        totalAmount:amount,createdAt:new Date('2026-12-07T11:00:00+07:00')}]);
    }
    await readFilmBusinessYear({query:{...dailyQueryClosed,movieId:undefined}},response);
    const rank=response.body.data.revenueRanking.SIMULATED;
    assert.equal(rank.length,4);
    assert.deepEqual(rank.map(movie=>movie.revenue),[290000,40000,30000,20000]);
    assert.equal(rank[0].share,290000/380000);
  }finally{t.mock.timers.reset();}

  const cashAccount=mongoose.model('CinemaCashAccount').collection;
  const priorCash=await cashAccount.findOne({_id:'SIMULATED'});
  const priorSequence=priorCash.sequence;
  await mongoose.model('CinemaCashEntry').collection.insertOne({source:'SIMULATED',kind:'RECEIPT',date:'2020-02-05',
    sequence:priorSequence+1,requestId:'legacy-unmatched-1',amount:200_000,note:'Legacy manual receipt'});
  await cashAccount.updateOne({_id:'SIMULATED'},{$inc:{sequence:1}});
  const legacyCash=await readCash(feb,'SIMULATED');
  assert.equal(legacyCash.legacyTicketEntries,true);
  assert.equal(legacyCash.totals.received,200_000);
  assert.equal(legacyCash.totals.refunds,0);
  assert.deepEqual(legacyCash.ticketActivity,febCash.ticketActivity);
  assert.equal((await readCash({start:cashDate,end:'2020-01-31'},'SIMULATED')).legacyTicketEntries,true);

  await insert('Booking', [{ bookingCode: 'LEGACY', showtimeId, status: 'PAID', paymentStatus: 'VERIFIED', seats: 'A3', totalAmount: 123000 }]);
  const [legacy] = (await getFilmBusinessReport({ model })).rows;
  assert.equal(legacy.revenue.VERIFIED.completed, 263000);
  assert.equal(legacy.revenue.VERIFIED.completedMissingSplit, 1);
  assert.deepEqual(legacy.operatingResult.VERIFIED, { variable: null, totalCost: null, profit: null, margin: null });
});
