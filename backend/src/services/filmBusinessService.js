import Movie from '../models/Movie.js';
import Room from '../models/Room.js';
import Showtime from '../models/Showtime.js';
import ShowtimeSeat from '../models/ShowtimeSeat.js';
import Booking from '../models/Booking.js';
import Expense from '../models/Expense.js';
import PaymentRefund from '../models/PaymentRefund.js';
import { computeShowtimeLifecycle } from './showtimeLifecycleService.js';
import { countSeatsFromString, getVietnamParts, parseDateFilter } from '../utils/statisticsUtils.js';

const levels = [0, 10, 25, 50, 75, 90, 100];
const sources = ['VERIFIED', 'SIMULATED'];
const costCategories = ['utilities', 'staff', 'marketing', 'maintenance', 'depreciation', 'overhead'];
const roomCosts = () => Object.fromEntries(costCategories.map(category => [category, 0]));
const addRoomCosts = (target, rate, fraction) => {
  if (!rate?.breakdown) return;
  for (const category of costCategories) target[category] += rate.breakdown[category] * fraction;
};
const money = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1e12;
const oid = value => typeof value === 'string' && /^[a-f\d]{24}$/.test(value);
const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;
const fail = () => { throw Object.assign(new Error('Tệp mô hình có tham số, kỳ hoặc mã phim/phòng không hợp lệ.'), { status: 400 }); };
const key = (a,b) => String(a) + '/' + String(b);
const grouped = (rows,name) => Map.groupBy(rows,row=>String(row[name]));
const day = value => {
  const parts=getVietnamParts(value);
  return [parts.year,parts.month,parts.day].map((p,i)=>String(p).padStart(i?2:4,'0')).join('-');
};
const midnight = text => +new Date(text+'T00:00:00+07:00');
const total = (rows, field) => rows.reduce((sum,row) => sum + row[field], 0);
const moneyField = (row,k) => money(row?.[k]);
const blank = () => ({ completed:0, advance:0, refunded:0, tickets:0, occupiedTickets:0, splitUnknown:0,
  ticketRevenue:0, comboRevenue:0, discount:0, completedTicketRevenue:0, completedComboRevenue:0, completedMissingSplit:0 });

export function validateFilmBusinessModel(model) {
  const { version, cinemaId, films, roomMonths, reserves, assumptions, plannedSlots=[], capacityPlan=null } = model || {};
  if (typeof version !== 'string' || !version.trim() || version.length > 100 || !oid(cinemaId)
    || !Array.isArray(films) || !films.length || films.length > 60
    || !Array.isArray(roomMonths) || !roomMonths.length || roomMonths.length > 180
    || !Array.isArray(reserves) || reserves.length > 12 || !Array.isArray(plannedSlots) || plannedSlots.length > 600
    || (capacityPlan != null && (!Number.isSafeInteger(capacityPlan.seats) || capacityPlan.seats < 1 || capacityPlan.seats > 1e9
      || !Number.isInteger(capacityPlan.operatingDays) || capacityPlan.operatingDays < 1 || capacityPlan.operatingDays > 366))
    || !['ticketPrice','comboPrice'].every(k=>moneyField(assumptions,k))
    || !['comboRate','comboCostRate','paymentRate','taxRate','forecastFill'].every(k=>moneyField(assumptions,k) && assumptions[k] <= 1)) fail();
  const filmIds = new Set();
  const months = new Set();
  for (const item of films) {
    if (!oid(item?.movieId) || !monthPattern.test(item.month) || !money(item.license) || filmIds.has(item.movieId)) fail();
    filmIds.add(item.movieId); months.add(item.month);
  }
  if (months.size > 12) fail();
  const roomKeys = new Set();
  for (const item of roomMonths) {
    const id=key(item?.month,item?.roomId);
    if (!months.has(item?.month) || !oid(item.roomId) || roomKeys.has(id)
      || !money(item.budget) || !Number.isInteger(item.standardMinutes) || item.standardMinutes <= 0 || item.standardMinutes > 44640
      || (item.breakdown != null && (!costCategories.every(category => money(item.breakdown[category]))
        || Math.abs(costCategories.reduce((sum, category) => sum + item.breakdown[category], 0) - item.budget) > 1))) fail();
    roomKeys.add(id);
  }
  if ([...months].some(m=>!roomMonths.some(r=>r.month===m))
    || new Set(reserves.map(item=>item?.month)).size!==reserves.length
    || reserves.some(item=>!months.has(item?.month)||!money(item.amount))) fail();
  const planKeys=new Set();
  for (const slot of plannedSlots) {
    const id=key(key(slot?.month,slot?.roomId),slot?.movieId);
    if (!filmIds.has(slot?.movieId) || !roomKeys.has(key(slot.month,slot.roomId)) || planKeys.has(id)
      || !films.some(f=>f.movieId===slot.movieId&&f.month===slot.month)
      || !Number.isInteger(slot.count) || slot.count<0 || slot.count>744
      || !Number.isInteger(slot.minutes) || slot.minutes<1 || slot.minutes>1440) fail();
    planKeys.add(id);
  }
  return { version, cinemaId, films, roomMonths, reserves, assumptions, plannedSlots,
    capacityPlan: capacityPlan && { seats: capacityPlan.seats, operatingDays: capacityPlan.operatingDays } };
}

export function calculateBusinessPlan(fixed, capacity, assumptions) {
  const combo = assumptions.comboRate * assumptions.comboPrice;
  const unitRevenue = assumptions.ticketPrice + combo;
  const unitVariable = combo * assumptions.comboCostRate + unitRevenue * assumptions.paymentRate;
  const contribution = unitRevenue - unitVariable;
  const breakEven = contribution > 0 ? Math.ceil(fixed / contribution) : null;
  return {
    contribution, breakEven, breakEvenFill: breakEven != null && capacity > 0 ? breakEven / capacity : null,
    scenarios: levels.map(fill=>{
      const tickets=capacity*fill/100, revenue=tickets*unitRevenue, variable=tickets*unitVariable;
      const profit=revenue-variable-fixed;
      return {fill,tickets,revenue,variable,profit,afterTax:profit-Math.max(0,profit)*assumptions.taxRate};
    }),
  };
}

function realized(bookings, lifecycle, ledger) {
  const out=Object.fromEntries(sources.map(source=>[source,blank()]));
  for(const b of bookings){
    const item=out[b.paymentStatus];
    if(!item) continue;
    const refund=ledger.get(String(b._id)) ?? (['REFUNDED','SIMULATED'].includes(b.refundStatus)?Number(b.refundAmount||0):0);
    item.refunded+=refund;
    if(b.status!=='PAID') continue;
    const amount=Number(b.totalAmount||0);
    const net=amount-refund;
    const tickets=Array.isArray(b.seats)?b.seats.length:countSeatsFromString(b.seats);
    item.occupiedTickets+=tickets;
    if(lifecycle==='COMPLETED'){item.completed+=net;item.tickets+=tickets;}
    else if(lifecycle!=='CANCELLED')item.advance+=net;
    const snapshot=b.priceSnapshot;
    const ticket=(snapshot?.tickets||[]).reduce((sum,t)=>sum+t.price,0);
    const combo=(snapshot?.combos||[]).reduce((sum,c)=>sum+c.price*c.quantity,0);
    const discount=Number(snapshot?.discount||0);
    if(snapshot?.tickets?.length && Math.abs(ticket+combo-discount-amount)<1){
      item.ticketRevenue+=ticket;item.comboRevenue+=combo;item.discount+=discount;
      if(lifecycle==='COMPLETED'){
        item.completedTicketRevenue+=ticket;
        item.completedComboRevenue+=combo;
      }
    }else{
      item.splitUnknown+=amount;
      if(lifecycle==='COMPLETED')item.completedMissingSplit++;
    }
  }
  return out;
}

const monthsStart = month => midnight(month+'-01');
const nextMonth = month => {
  const d=new Date(month+'-01T00:00:00Z');
  return Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,1)-7*3600000;
};
const sumRevenue=(target,source)=>{
  for(const mode of sources)for(const k of Object.keys(target[mode]))target[mode][k]+=source[mode][k];
};

export async function getFilmBusinessReport(body) {
  const model=validateFilmBusinessModel(body?.model), filters=body?.filters || {};
  for(const field of ['movieId','roomId','showtimeId']){
    if(filters[field]&&filters[field]!=='ALL'&&!oid(filters[field])) fail();
  }
  const now=new Date();
  const months=[...new Set(model.films.map(f=>f.month))].sort();
  const period=filters.wholeModel===false?parseDateFilter(filters):null;
  const from=Math.max(monthsStart(months[0]),period?.start?+period.start:-Infinity);
  const to=Math.min(nextMonth(months.at(-1)),period?.end?+period.end+1:Infinity);
  const roomIds=[...new Set(model.roomMonths.map(r=>r.roomId))];
  const filmsById=new Map(model.films.map(f=>[f.movieId,f]));
  const [movies,rooms,schedule,expenses]=await Promise.all([
    Movie.find({_id:{$in:[...filmsById.keys()]}}).select('title duration').lean(),
    Room.find({_id:{$in:roomIds},cinemaId:model.cinemaId}).select('name roomType totalSeats').lean(),
    Showtime.find({cinemaId:model.cinemaId,roomId:{$in:roomIds},startTime:{$gte:new Date(monthsStart(months[0])),$lt:new Date(nextMonth(months.at(-1)))}})
      .select('cinemaId movieId roomId startTime endTime cleaningMinutes cancelledAt isLocked').lean(),
    Expense.find({date:{$gte:new Date(from),$lt:new Date(to)},$or:[{cinemaId:model.cinemaId},{cinemaId:null}]})
      .select('movieId roomId amount date type').lean(),
  ]);
  if(movies.length!==filmsById.size || rooms.length!==roomIds.length) fail();
  const byMovie=new Map(movies.map(m=>[String(m._id),m]));
  const byRoom=new Map(rooms.map(r=>[String(r._id),r]));
  const scoped = (value,filter)=>!filter||filter==='ALL'||String(value)===filter;
  const roomMatch=room=>scoped(room._id,filters.roomId)&&scoped(room.roomType,filters.roomType);
  const scopeSelected=['movieId','roomId','roomType','showtimeId'].some(k=>filters[k]&&filters[k]!=='ALL');
  const roomOrSlotScoped=['roomId','roomType','showtimeId'].some(k=>filters[k]&&filters[k]!=='ALL');
  const selected=schedule.filter(s=>+s.startTime>=from&&+s.startTime<to&&scoped(s.movieId,filters.movieId)
    &&scoped(s._id,filters.showtimeId)&&roomMatch(byRoom.get(String(s.roomId)))&&filmsById.has(String(s.movieId)));
  const applicablePlan=model.plannedSlots.filter(slot=>scoped(slot.movieId,filters.movieId)
    &&roomMatch(byRoom.get(slot.roomId))&&scoped(undefined,filters.showtimeId)
    &&from<=monthsStart(slot.month)&&to>=nextMonth(slot.month));
  const scopedFilmIds=new Set([...selected.map(slot=>String(slot.movieId)),
    ...applicablePlan.filter(slot=>slot.count>0).map(slot=>slot.movieId)]);
  const ids=selected.map(s=>s._id);
  const [bookings,counts]=await Promise.all([
    Booking.find({showtimeId:{$in:ids},paymentStatus:{$in:sources},status:{$in:['PAID','CANCELLED','EXCHANGED']}})
      .select('showtimeId totalAmount paymentStatus status seats priceSnapshot refundStatus refundAmount').lean(),
    ShowtimeSeat.aggregate([{$match:{showtimeId:{$in:ids}}},{$group:{_id:'$showtimeId',count:{$sum:1}}}]),
  ]);
  const verified=bookings.filter(b=>b.paymentStatus==='VERIFIED').map(b=>b._id);
  const refunds=verified.length?await PaymentRefund.aggregate([
    {$match:{bookingId:{$in:verified},status:'REFUNDED'}},{$group:{_id:'$bookingId',amount:{$sum:'$amount'}}},
  ]):[];
  const ledger=new Map(refunds.map(r=>[String(r._id),r.amount]));
  const seats=new Map(counts.map(c=>[String(c._id),c.count]));
  const orders=grouped(bookings,'showtimeId');
  const roomBudget=new Map(model.roomMonths.map(entry=>[key(entry.month,entry.roomId),entry]));
  const used=new Map();
  for(const slot of schedule){
    const life=computeShowtimeLifecycle({...slot,movieDuration:byMovie.get(String(slot.movieId))?.duration},now);
    const month=day(life.startTime).slice(0,7), index=key(month,slot.roomId);
    if(life.lifecycleStatus!=='CANCELLED' && +life.startTime>=from && +life.startTime<to) {
      used.set(index,(used.get(index)||0)+(+life.cleaningEndTime-+life.startTime)/60000);
    }
  }
  const rows=model.films.filter(f=>scoped(f.movieId,filters.movieId)&&monthsStart(f.month)<to&&nextMonth(f.month)>from
    &&(!roomOrSlotScoped||scopedFilmIds.has(f.movieId)))
    .map(f=>({...f,title:byMovie.get(f.movieId).title,slots:0,completed:0,cancelled:0,capacity:0,futureCapacity:0,futureSold:0,
      roomCost:0,plannedRoomCost:0,missingRates:0,roomBreakdown:roomCosts(),plannedCapacity:0,planSlots:0,expenses:null,revenue:{VERIFIED:blank(),SIMULATED:blank()}}));
  const filmRows=new Map(rows.map(row=>[row.movieId,row]));
  const details=[];
  let missingSeats=0,missingRates=0;
  for(const slot of selected){
    const movie=filmRows.get(String(slot.movieId));
    if(!movie) continue;
    const life=computeShowtimeLifecycle({...slot,movieDuration:byMovie.get(movie.movieId).duration},now);
    const when=day(life.startTime), booking=realized(orders.get(String(slot._id))||[],life.lifecycleStatus,ledger);
    sumRevenue(movie.revenue,booking);
    const isCancelled=life.lifecycleStatus==='CANCELLED';
    const capacity=seats.get(String(slot._id))||0;
    if(!isCancelled&&!capacity)missingSeats++;
    const minutes=isCancelled?0:(+life.cleaningEndTime-+life.startTime)/60000;
    const rate=roomBudget.get(key(when.slice(0,7),slot.roomId));
    if(minutes&&!rate){missingRates++;movie.missingRates++;}
    const fraction=rate?minutes/rate.standardMinutes:0;
    const roomCost=rate?fraction*rate.budget:0;
    addRoomCosts(movie.roomBreakdown,rate,fraction);
    const carry=life.lifecycleStatus==='UPCOMING'&&!slot.isLocked;
    movie.slots++;movie.completed+=Number(life.lifecycleStatus==='COMPLETED');movie.cancelled+=Number(isCancelled);
    movie.capacity+=isCancelled?0:capacity;movie.roomCost+=roomCost;
    if(carry){
      movie.futureCapacity+=capacity;
      movie.futureSold+=total(Object.values(booking),'occupiedTickets');
    }
    details.push({date:when,month:when.slice(0,7),movieId:movie.movieId,roomId:String(slot.roomId),showtimeId:String(slot._id),
      startTime:life.startTime,minutes,capacity:isCancelled?0:capacity,roomCost,status:life.lifecycleStatus,revenue:booking});
  }
  for(const plan of applicablePlan){
    const film=filmRows.get(plan.movieId),room=byRoom.get(plan.roomId),rate=roomBudget.get(key(plan.month,plan.roomId));
    if(!film) continue;
    film.planSlots+=plan.count;
    film.plannedCapacity+=plan.count*(room.totalSeats||0);
    film.plannedRoomCost+=plan.count*plan.minutes*rate.budget/rate.standardMinutes;
    addRoomCosts(film.roomBreakdown,rate,plan.count*plan.minutes/rate.standardMinutes);
    const index=key(plan.month,plan.roomId);
    used.set(index,(used.get(index)||0)+plan.count*plan.minutes);
  }
  const durationShare=month=>Math.max(0,Math.min(to,nextMonth(month))-Math.max(from,monthsStart(month)))/(nextMonth(month)-monthsStart(month));
  const wholeRoom=!scopeSelected;
  const idleByMonth=new Map(), budgetBreakdown=roomCosts();
  let roomBudgetTotal=0, overCapacity=0;
  for(const rate of model.roomMonths){
    if(!roomMatch(byRoom.get(rate.roomId)))continue;
    const fraction=durationShare(rate.month);
    const standard=rate.standardMinutes*fraction;
    if(!standard)continue;
    const consumed=used.get(key(rate.month,rate.roomId))||0;
    if(consumed>standard)overCapacity++;
    if(wholeRoom){
      roomBudgetTotal+=rate.budget*fraction;
      addRoomCosts(budgetBreakdown,rate,fraction);
      const unused=Math.max(0,standard-consumed)*rate.budget/rate.standardMinutes;
      idleByMonth.set(rate.month,(idleByMonth.get(rate.month)||0)+unused);
    }
  }
  const directExpenseItems=grouped(expenses.filter(e=>e.movieId&&!e.roomId),'movieId');
  for(const row of rows){
    const actual=roomOrSlotScoped?[]:directExpenseItems.get(row.movieId)||[];
    row.expenses=actual.length?total(actual,'amount'):null;
    row.license=roomOrSlotScoped?0:row.license*durationShare(row.month);
    row.fixed=row.license+row.roomCost+row.plannedRoomCost;
    row.profit=Object.fromEntries(sources.map(mode=>[mode,row.expenses==null?null:row.revenue[mode].completed-row.expenses]));
    row.operatingResult=Object.fromEntries(sources.map(source=>{
      const recorded=row.revenue[source];
      const variable=recorded.completedMissingSplit ? null
        : recorded.completedComboRevenue*model.assumptions.comboCostRate
          + Math.max(0,recorded.completed)*model.assumptions.paymentRate;
      const totalCost=variable==null||row.missingRates ? null : row.fixed+variable;
      const profit=totalCost==null ? null : recorded.completed-totalCost;
      return [source,{variable,totalCost,profit,margin:profit==null||recorded.completed<=0 ? null : profit/recorded.completed}];
    }));
    row.model=calculateBusinessPlan(row.fixed,row.capacity+row.plannedCapacity,model.assumptions);
    row.scheduledBreakEvenFill=row.capacity&&row.model.breakEven!=null ? row.model.breakEven/row.capacity : null;
    if(model.capacityPlan && !row.planSlots)row.model.breakEvenFill=null;
    if(row.missingRates){
      row.model.breakEven=null;
      row.model.breakEvenFill=null;
      row.scheduledBreakEvenFill=null;
    }
    const projectedSeats=Math.max(0,row.futureCapacity*model.assumptions.forecastFill-row.futureSold)
      +row.plannedCapacity*model.assumptions.forecastFill;
    const projected=calculateBusinessPlan(row.fixed,projectedSeats,model.assumptions).scenarios.at(-1);
    row.forecast={projectedRevenue:projected.revenue,variable:projected.variable,
      bySource:Object.fromEntries(sources.map(mode=>{
        const recorded=row.revenue[mode];
        const revenue=recorded.completed+recorded.advance+projected.revenue;
        const unknown=recorded.splitUnknown!==0;
        const variable=projected.variable+recorded.comboRevenue*model.assumptions.comboCostRate+
          (recorded.completed+recorded.advance)*model.assumptions.paymentRate;
        const profit=unknown?null:revenue-row.fixed-variable;
        return [mode,{revenue,profit,margin:profit==null||revenue<=0?null:profit/revenue}];
      }))};
  }
  const idle=[...idleByMonth.values()].reduce((a,b)=>a+b,0);
  const fixed=total(rows,'fixed')+idle;
  const capacity=total(rows,'capacity'),planned=total(rows,'plannedCapacity');
  const completePlan=rows.length>0&&rows.every(r=>r.capacity+r.plannedCapacity>0)&&!missingSeats&&!missingRates;
  const modelDuration=months.reduce((sum,m)=>sum+nextMonth(m)-monthsStart(m),0);
  const elapsedTo=date=>months.reduce((sum,m)=>sum+Math.max(0,Math.min(date,nextMonth(m))-monthsStart(m)),0);
  const planFor=(start,end)=>{
    if(!wholeRoom||!model.capacityPlan||start>=end)return null;
    const startShare=elapsedTo(start)/modelDuration, endShare=elapsedTo(end)/modelDuration;
    if(endShare<=startShare)return null;
    const {seats,operatingDays}=model.capacityPlan;
    return {seats:Math.round(seats*endShare)-Math.round(seats*startShare),operatingDays:operatingDays*(endShare-startShare)};
  };
  const capacityPlan=planFor(from,to);
  const completeBreakdown=model.roomMonths.every(rate=>rate.breakdown)&&!missingRates;
  if(!completeBreakdown)rows.forEach(row=>{row.roomBreakdown=null;});
  const reserve=wholeRoom?model.reserves.reduce((sum,r)=>sum+r.amount*durationShare(r.month),0):null;
  const revenue={VERIFIED:blank(),SIMULATED:blank()};
  rows.forEach(row=>sumRevenue(revenue,row.revenue));
  const recognizedExpense=wholeRoom&&expenses.length?total(expenses,'amount'):null;
  const allocatedRecorded=total(rows.map(row=>({amount:row.expenses||0})),'amount');
  const scenarioCapacity=capacityPlan?.seats ?? (model.capacityPlan ? capacity : capacity+planned);
  const modelTotals=calculateBusinessPlan(fixed,scenarioCapacity,model.assumptions);
  const monthly=months.filter(m=>durationShare(m)>0).map(month=>{
    const group=rows.filter(row=>row.month===month), idle=idleByMonth.get(month)||0;
    const revenue={VERIFIED:blank(),SIMULATED:blank()};
    group.forEach(row=>sumRevenue(revenue,row.revenue));
    const forecast=Object.fromEntries(sources.map(source=>{
      const projections=group.map(row=>row.forecast.bySource[source]);
      return [source,{revenue:total(projections,'revenue'),profit:projections.some(item=>item.profit==null)?null:total(projections,'profit')-idle}];
    }));
    return {month,revenue,forecast,capacityPlan:planFor(Math.max(from,monthsStart(month)),Math.min(to,nextMonth(month))),reserve:wholeRoom?(model.reserves.find(r=>r.month===month)?.amount||0)*durationShare(month):null,license:total(group,'license'),roomCost:total(group,'roomCost'),plannedRoomCost:total(group,'plannedRoomCost'),
      idle,fixed:total(group,'fixed')+idle,capacity:total(group,'capacity'),plannedCapacity:total(group,'plannedCapacity')};
  });
  return { version:model.version,asOf:now,rows,details,monthly,rooms:rooms.map(r=>({id:String(r._id),name:r.name})),
    summary:{fixed,allocationVariance:wholeRoom?fixed-total(rows,'license')-roomBudgetTotal:null,capacity,plannedCapacity:planned,capacityPlan,hasCapacityPlan:Boolean(model.capacityPlan),scenarioCapacity,completePlan:Boolean(capacityPlan)||(!model.capacityPlan&&completePlan),reserve,idle,roomBudgetTotal,revenue,
      budgetBreakdown:wholeRoom&&completeBreakdown?budgetBreakdown:null,
      recordedExpense:recognizedExpense,unallocatedRecorded:recognizedExpense==null?null:recognizedExpense-allocatedRecorded,
      forecastRevenue:total(rows.map(r=>r.forecast),'projectedRevenue'),forecastVariable:total(rows.map(r=>r.forecast),'variable'),
      ...modelTotals, scheduledBreakEvenFill:capacity&&modelTotals.breakEven!=null?modelTotals.breakEven/capacity:null,
      breakEvenFill:(capacityPlan||(!model.capacityPlan&&completePlan))?modelTotals.breakEvenFill:null},
    diagnostics:{missingSeats,missingRates,overCapacity,scopeSelected} };
}
