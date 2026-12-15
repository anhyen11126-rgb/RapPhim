import Movie from '../models/Movie.js';
import Room from '../models/Room.js';
import Showtime from '../models/Showtime.js';
import ShowtimeSeat from '../models/ShowtimeSeat.js';
import Booking from '../models/Booking.js';
import Expense from '../models/Expense.js';
import PaymentRefund from '../models/PaymentRefund.js';
import PlannedExpense from '../models/PlannedExpense.js';
import MovieLicense from '../models/MovieLicense.js';
import Cinema from '../models/Cinema.js';
import { computeShowtimeLifecycle } from './showtimeLifecycleService.js';
import { bookingSalesStages, readBookingSales } from './bookingSalesService.js';
import { countSeatsFromString, getVietnamParts, parseDateFilter } from '../utils/statisticsUtils.js';

const levels = [0, 10, 25, 50, 75, 90, 100];
const sources = ['VERIFIED', 'SIMULATED'];
const costCategories = ['utilities', 'staff', 'marketing', 'maintenance', 'depreciation', 'overhead'];
const operatingBudget = rate => rate?.breakdown
  ? costCategories.reduce((sum,category)=>sum+(category==='depreciation'?0:rate.breakdown[category]),0)
  : 0;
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
const validDate = value => typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)
  &&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
const total = (rows, field) => rows.reduce((sum,row) => sum + row[field], 0);
const moneyField = (row,k) => money(row?.[k]);
const financeTicketCount = booking => booking.seatCount ?? (Array.isArray(booking.seats) ? booking.seats.length : countSeatsFromString(booking.seats));

// Keep the original snapshot for legacy values that are not safe to sum as MongoDB numbers.
const priceTotals = {
  $let: {
    vars: {tickets: {$ifNull: ['$priceSnapshot.tickets', []]}, combos: {$ifNull: ['$priceSnapshot.combos', []]}},
    in: {$cond: [
      {$and: [
        {$allElementsTrue: [{$map: {input: '$$tickets', in: {$isNumber: '$$this.price'}}}]},
        {$allElementsTrue: [{$map: {input: '$$combos', in: {$and: [{$isNumber: '$$this.price'}, {$isNumber: '$$this.quantity'}]}}}]},
      ]},
      {
        ticket: {$reduce: {input: '$$tickets', initialValue: 0, in: {$add: ['$$value', '$$this.price']}}},
        combo: {$reduce: {input: '$$combos', initialValue: 0, in: {$add: ['$$value', {$multiply: ['$$this.price', '$$this.quantity']}]}}},
        hasTickets: {$gt: [{$size: '$$tickets'}, 0]},
        hasCombos: {$gt: [{$size: '$$combos'}, 0]},
        discount: '$priceSnapshot.discount',
      },
      {legacy: '$priceSnapshot'},
    ]},
  },
};

function readFinanceBookings(match) {
  return Booking.aggregate([{ $match: match }, ...bookingSalesStages(), {$project: {
    createdAt:1, showtimeId:1, movieId:1, roomId:1, paymentStatus:1, status:1, totalAmount:1,
    concessions:1, salesNet:1, refundStatus:1, refundAmount:1,
    seatCount: {$cond: [{$isArray: '$seats'}, {$size: '$seats'}, '$$REMOVE']},
    seats: {$cond: [{$isArray: '$seats'}, '$$REMOVE', '$seats']},
    priceTotals,
  }}]).option({batchSize:1000});
}

function financePrices(booking) {
  const totals=booking.priceTotals;
  if(totals && !totals.legacy)return totals;
  const snapshot=totals?.legacy??booking.priceSnapshot;
  return {
    ticket:(snapshot?.tickets??[]).reduce((sum,row)=>sum+row.price,0),
    combo:(snapshot?.combos??[]).reduce((sum,row)=>sum+row.price*row.quantity,0),
    discount:snapshot?.discount,
    hasTickets:Boolean(snapshot?.tickets?.length),
    hasCombos:Boolean(snapshot?.combos?.length),
  };
}

function financeSalesSplit(booking) {
  const {ticket:tickets,combo:combos,discount=0,hasTickets,hasCombos}=financePrices(booking);
  const known=hasTickets&&tickets+combos-(discount??0)===booking.totalAmount;
  return {tickets,combos,known,missingComboCost:!known&&
    (typeof booking.concessions!=='string'||Boolean(booking.concessions.trim())||hasCombos)};
}
const blank = () => ({ completed:0, advance:0, refunded:0, tickets:0, occupiedTickets:0, splitUnknown:0,
  ticketRevenue:0, comboRevenue:0, discount:0, completedTicketRevenue:0, completedComboRevenue:0,
  completedMissingSplit:0,completedMissingComboCost:0,completedFeeBase:0 });
const saleTotals = () => ({ net:0, tickets:0, orders:0, ticketGross:0, comboGross:0, missingSplit:0, missingComboCost:0 });
function addSale(target, booking) {
  const split=financeSalesSplit(booking);
  target.net+=booking.salesNet;
  target.orders++;
  target.tickets+=financeTicketCount(booking);
  target.ticketGross+=split.known?split.tickets:0;
  target.comboGross+=split.known?split.combos:0;
  target.missingSplit+=Number(!split.known);
  target.missingComboCost+=Number(split.missingComboCost);
}
const saleVariable=(sale,assumptions)=>!assumptions||sale.missingComboCost?null:
  sale.comboGross*assumptions.comboCostRate+sale.net*assumptions.paymentRate;

export function validateFilmBusinessModel(model) {
  const { version, cinemaId, films, roomMonths, reserves, assumptions, plannedSlots=[], capacityPlan=null,
    operationStart=null, officialStart=null, depreciationStart=null, preparationCosts=[] } = model || {};
  if (typeof version !== 'string' || !version.trim() || version.length > 100 || !oid(cinemaId)
    || !Array.isArray(films) || !films.length
    || !Array.isArray(roomMonths) || !roomMonths.length
    || !Array.isArray(reserves) || !Array.isArray(plannedSlots)
    || [operationStart,officialStart,depreciationStart].some(value=>value!=null&&!validDate(value))
    || !Array.isArray(preparationCosts) || preparationCosts.some(item=>!validDate(item?.date)||!money(item.amount)
      ||typeof item.title!=='string'||!item.title.trim()||item.title.length>150)
    || (capacityPlan != null && (!Number.isSafeInteger(capacityPlan.seats) || capacityPlan.seats < 1 || capacityPlan.seats > 1e9
      || !Number.isInteger(capacityPlan.operatingDays) || capacityPlan.operatingDays < 1 || capacityPlan.operatingDays > 366))
    || !['ticketPrice','comboPrice'].every(k=>moneyField(assumptions,k))
    || !['comboRate','comboCostRate','paymentRate','taxRate','forecastFill'].every(k=>moneyField(assumptions,k) && assumptions[k] <= 1)) fail();
  const filmKeys = new Set();
  const months = new Set();
  for (const item of films) {
    if (!oid(item?.movieId) || !monthPattern.test(item.month) || !money(item.license)) fail();
    const filmKey=key(item.movieId,item.month);
    if(filmKeys.has(filmKey)) fail();
    filmKeys.add(filmKey); months.add(item.month);
  }
  const roomKeys = new Set();
  for (const item of roomMonths) {
    const id=key(item?.month,item?.roomId);
    if (!monthPattern.test(item?.month) || !oid(item.roomId) || roomKeys.has(id)
      || !money(item.budget) || !Number.isInteger(item.standardMinutes) || item.standardMinutes <= 0 || item.standardMinutes > 44640
      || (item.breakdown != null && (!costCategories.every(category => money(item.breakdown[category]))
        || Math.abs(costCategories.reduce((sum, category) => sum + item.breakdown[category], 0) - item.budget) > 1))) fail();
    roomKeys.add(id);
    months.add(item.month);
  }
  if (new Set(reserves.map(item=>item?.month)).size!==reserves.length
    || reserves.some(item=>!months.has(item?.month)||!money(item.amount))) fail();
  const planKeys=new Set();
  for (const slot of plannedSlots) {
    const id=key(key(slot?.month,slot?.roomId),slot?.movieId);
    if (!filmKeys.has(key(slot?.movieId,slot?.month)) || !roomKeys.has(key(slot.month,slot.roomId)) || planKeys.has(id)
      || !Number.isInteger(slot.count) || slot.count<0 || slot.count>744
      || !Number.isInteger(slot.minutes) || slot.minutes<1 || slot.minutes>1440) fail();
    planKeys.add(id);
  }
  return { version, cinemaId, films, roomMonths, reserves, assumptions, plannedSlots, operationStart, officialStart, depreciationStart,
    preparationCosts:preparationCosts.map(({date,amount,title})=>({date,amount,title:title.trim()})),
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
    const refundKnown=b.refundStatus==='REFUNDED'||(b.paymentStatus==='SIMULATED'&&b.refundStatus==='SIMULATED');
    const refund=ledger.get(String(b._id)) ?? (refundKnown?Number(b.refundAmount||0):0);
    item.refunded+=refund;
    if(b.status!=='PAID') continue;
    const amount=Number(b.totalAmount||0);
    const net=b.salesNet;
    const tickets=financeTicketCount(b);
    item.occupiedTickets+=tickets;
    if(lifecycle==='COMPLETED'){item.completed+=net;item.tickets+=tickets;item.completedFeeBase+=Math.max(0,net);}
    else if(lifecycle!=='CANCELLED')item.advance+=net;
    const {ticket,combo,discount:rawDiscount,hasTickets,hasCombos}=financePrices(b);
    const discount=Number(rawDiscount||0);
    if(hasTickets && Math.abs(ticket+combo-discount-amount)<1){
      item.ticketRevenue+=ticket;item.comboRevenue+=combo;item.discount+=discount;
      if(lifecycle==='COMPLETED'){
        item.completedTicketRevenue+=ticket;
        item.completedComboRevenue+=combo;
      }
    }else{
      item.splitUnknown+=amount;
      if(lifecycle==='COMPLETED'){
        item.completedMissingSplit++;
        if(typeof b.concessions!=='string'||b.concessions.trim()||hasCombos)item.completedMissingComboCost++;
      }
    }
  }
  return out;
}

const monthsStart = month => midnight(month+'-01');
const nextMonth = month => {
  const d=new Date(month+'-01T00:00:00Z');
  d.setUTCMonth(d.getUTCMonth()+1);
  return +d-7*3600000;
};
const financeRange = (months,period,officialStart) => ({
  from:Math.max(monthsStart(months[0]),period?.start?+period.start:-Infinity,officialStart?midnight(officialStart):-Infinity),
  to:Math.min(nextMonth(months.at(-1)),period?.end?+period.end+1:Infinity),
});
const reportPeriod = (period,from,to) => period?{start:day(from<to?new Date(from):period.start),end:day(new Date(to-1))}:null;

export function getFinanceReportPeriod(year,filters,officialStart) {
  if(filters.scope!=='period')return null;
  const period=parseDateFilter(filters);
  const yearText=String(year).padStart(4,'0');
  const {from,to}=financeRange([yearText+'-01',yearText+'-12'],period,officialStart);
  return reportPeriod(period,from,to);
}

const sumRevenue=(target,source)=>{
  for(const mode of sources)for(const k of Object.keys(target[mode]))target[mode][k]+=source[mode][k];
};

const DAY_MS=86400000;
const HOUR_MS=3600000;

function liveFinancePointSeries({slots,ledger,values,assumptions,source,start,end,at,sales}){
  const simulated=source==='SIMULATED';
  const events=new Map();
  const event=time=>{
    const timestamp=Math.max(start,+time);
    if(!events.has(timestamp))events.set(timestamp,{revenue:0,cost:0});
    return events.get(timestamp);
  };
  const variable=slot=>slot.revenue[source].completedComboRevenue*(assumptions?.comboCostRate??0)
    +slot.revenue[source].completedFeeBase*(assumptions?.paymentRate??0);
  for(const slot of slots){
    if(slot.status==='CANCELLED')continue;
    if(simulated&&slot.roomCost)event(slot.startTime).cost+=slot.roomCost;
    if(!sales&&slot.status==='COMPLETED'){
      const point=event(slot.cleaningEndTime);
      point.revenue+=slot.revenue[source].completed;
      if(simulated)point.cost+=variable(slot);
    }
  }
  if(sales)for(const booking of sales){
    if(booking.paymentStatus!==source)continue;
    const point=event(booking.createdAt);
    point.revenue+=booking.salesNet;
    if(simulated){
      const split=financeSalesSplit(booking);
      point.cost+=(split.known?split.combos:0)*(assumptions?.comboCostRate??0)+booking.salesNet*(assumptions?.paymentRate??0);
    }
  }
  if(!simulated)for(const item of ledger)event(item.date).cost+=item.amount;
  const elapsed=Math.max(start,Math.min(+at,end));
  const points=[...events].filter(([time])=>time<=elapsed).sort(([a],[b])=>a-b);
  let revenue=0,cost=values.cost==null?null:values.cost-points.reduce((sum,[,point])=>sum+point.cost,0);
  const sample=time=>({time,revenue,cost,profit:cost==null?null:revenue-cost});
  const samples=[sample(start)];
  for(const [time,point] of points){
    revenue+=point.revenue;
    if(cost!=null)cost+=point.cost;
    samples.push(sample(time));
  }
  if(samples.at(-1).time!==elapsed)samples.push(sample(elapsed));
  return samples;
}

function recoveryEstimate(fixed,assumptions,revenue,variable,films,salesBasis=false){
  if(fixed==null||!assumptions)return null;
  const combo=assumptions.comboPrice*assumptions.comboRate;
  const gross=assumptions.ticketPrice+combo;
  const {contribution}=calculateBusinessPlan(fixed,0,assumptions);
  const rate=contribution/gross;
  if(!Number.isFinite(rate)||rate<=0)return null;
  const threshold=fixed/rate;
  const collected=variable==null?null:revenue-variable;
  const remainingRevenue=collected==null?null:Math.max(0,fixed-collected)/rate;
  const capacity=films.reduce((sum,row)=>sum+row.futureCapacity+row.plannedCapacity,0);
  const projectedRevenue=capacity>0?films.reduce((sum,row)=>sum+(salesBasis?0:row.revenue.SIMULATED.advance)
    +Math.max(0,(row.futureCapacity+row.plannedCapacity)*assumptions.forecastFill-row.futureSold)*gross,0):null;
  return {threshold,estimatedVariable:threshold-fixed,remainingRevenue,projectedRevenue,contributionRate:rate,
    progress:collected==null||fixed<=0?null:Math.max(0,collected/fixed)};
}

function annualResult({annual,now,rows,model,expenses,plannedExpenses,knownMonths,idleByMonth,commonByDay,wholeRoom,scoped,filters,from,to,
  durationShare,accruedShare,roomTargets,details,incompleteCosts,preparations,accruedTo,salesBasis,sales}) {
  const current=day(now).slice(0,7);
  const selectExpenses=items=>Map.groupBy(items.filter(item=>scoped(item.movieId,filters.movieId)
    &&scoped(item.roomId,filters.roomId)
    &&(!filters.roomType||filters.roomType==='ALL'||filters.roomIdsByType?.includes(String(item.roomId)))),
  item=>day(item.date).slice(0,7));
  const actual=selectExpenses(expenses), planned=selectExpenses(plannedExpenses);
  const totals=items=>items.length ? total(items,'amount') : null;
  const byMonth=Map.groupBy(rows,row=>row.month);
  const reserves=new Map(model.reserves.map(item=>[item.month,item.amount]));
  const prepMonths=Map.groupBy(preparations,item=>item.date.slice(0,7));
  const revenueFor=(row,source)=>salesBasis?row.sales[source].net:row.revenue[source].completed;
  const metrics=(revenue,cost,common,status)=>{
    const profit=cost!=null&&status!=='FUTURE'?revenue-cost:null;
    return {revenue,cost,common,profit,margin:profit!=null&&revenue>0?profit/revenue:null};
  };
  const reconcile=(values,films,costField)=>{
    const filmCost=values.cost!=null&&films.every(film=>film[costField]!=null)?total(films,costField):null;
    const filmProfit=values.profit!=null&&films.every(film=>film.profit!=null)?total(films,'profit'):null;
    return {...values,filmCost,filmProfit};
  };
  const monthly=annual.months.filter(month=>!model.officialStart||nextMonth(month)>midnight(model.officialStart)).map(month=>{
    const films=byMonth.get(month)??[], actualItems=actual.get(month)??[], plannedItems=planned.get(month)??[];
    const actualFilms=Map.groupBy(actualItems,item=>String(item.movieId)), plannedFilms=Map.groupBy(plannedItems,item=>String(item.movieId));
    const prep=prepMonths.get(month)??[];
    const preparation=total(prep.filter(item=>midnight(item.date)<accruedTo),'amount');
    const common=(idleByMonth.get(month)??0)+preparation;
    const status=month>current||Math.max(from,monthsStart(month))>+now?'FUTURE':month===current?'CURRENT':'CLOSED';
    for(const row of films){
      const actualForFilm=actualFilms.get(row.movieId)??[];
      row.actual={...metrics(revenueFor(row,'VERIFIED'),totals(actualForFilm),0,status),
        license:totals(actualForFilm.filter(item=>item.type==='MOVIE_LICENSE'))};
      row.ledgerPlan=totals(plannedFilms.get(row.movieId)??[]);
      row.depreciation=status==='FUTURE'||row.missingRates||!knownMonths.has(month)||!row.roomBreakdown?null:row.roomBreakdown.depreciation;
      row.allocatedCost=status==='FUTURE'||row.missingRates||!knownMonths.has(month)?null:row.roomCost;
      row.operatingCost=incompleteCosts.has(month)?null:row.allocatedCost;
      for(const source of sources){
        if(status==='FUTURE')Object.assign(row.operatingResult[source],{profit:null,margin:null});
      }
    }
    const attached=new Set(films.map(row=>row.movieId));
    const aggregateModel=source=>{
      const revenue=films.reduce((sum,row)=>sum+revenueFor(row,source),0);
      const prepOnly=prep.length>0&&!films.length&&model.operationStart
        &&Math.min(to,nextMonth(month))<=midnight(model.operationStart);
      const covered=(knownMonths.has(month)||prepOnly)&&durationShare(month)>0;
      const fixed=covered&&accruedShare(month)>0&&films.every(row=>row.license!=null&&!row.missingRates)?total(films,'fixed')+common:null;
      const cost=fixed!=null&&!incompleteCosts.has(month)&&films.every(row=>row.operatingResult[source].totalCost!=null)
        ? films.reduce((sum,row)=>sum+row.operatingResult[source].totalCost,common):null;
      const target=covered&&!incompleteCosts.has(month)&&films.every(row=>row.targetFixed!=null)
        ? wholeRoom?(roomTargets.get(month)??0)+total(films,'targetLicense')+total(prep,'amount'):total(films,'targetFixed'):null;
      return {...reconcile(metrics(revenue,cost,covered?common:null,status),films.map(row=>row.operatingResult[source]),'totalCost'),fixed,preparation,
        license:fixed==null?null:total(films,'license'),allocated:fixed==null?null:total(films,'allocatedCost'),
        variable:cost==null?null:cost-fixed,target};
    };
    const actualRevenue=films.reduce((sum,row)=>sum+revenueFor(row,'VERIFIED'),0);
    const simulated=aggregateModel('SIMULATED');
    const assumptions=annual.monthAssumptions[month]??model.assumptions;
    return {month,status,filmCount:films.length,showtimes:total(films,'slots'),
      tickets:Object.fromEntries(sources.map(source=>[source,films.reduce((sum,row)=>sum+(salesBasis?row.sales[source].tickets:row.revenue[source].tickets),0)])),
      completedRevenue:Object.fromEntries(sources.map(source=>[source,films.reduce((sum,row)=>sum+row.revenue[source].completed,0)])),
      hasData:durationShare(month)>0&&Boolean(films.length||actualItems.length||plannedItems.length||knownMonths.has(month)||prep.length),
      reserve:wholeRoom&&reserves.has(month)?reserves.get(month)*durationShare(month):null,
      actual:reconcile(metrics(actualRevenue,totals(actualItems),
        actualItems.length?total(actualItems.filter(item=>!attached.has(String(item.movieId))),'amount'):null,status),
        films.map(row=>row.actual),'cost'),
      plannedLedger:totals(plannedItems),
      recovery:recoveryEstimate(simulated.target,assumptions,simulated.revenue,simulated.variable,films,salesBasis),
      model:{SIMULATED:simulated,VERIFIED:aggregateModel('VERIFIED')}};
  });
  const summarize=selector=>{
    const elapsed=monthly.filter(item=>item.hasData&&item.status!=='FUTURE').map(selector);
    const measured=elapsed.filter(item=>item.profit!=null);
    const closed=monthly.filter(item=>item.hasData&&item.status==='CLOSED').map(selector).filter(item=>item.profit!=null);
    const revenue=total(elapsed,'revenue'),cost=elapsed.length&&measured.length===elapsed.length?total(measured,'cost'):null;
    const knownCommon=elapsed.filter(item=>item.common!=null);
    const targets=monthly.filter(item=>item.hasData).map(selector);
    return {...metrics(revenue,cost,knownCommon.length?total(knownCommon,'common'):null,'CLOSED'),
      ...Object.fromEntries(['fixed','license','allocated','variable','preparation','filmCost','filmProfit'].map(field=>[field,
        elapsed.length&&elapsed.every(item=>item[field]!=null)?total(elapsed,field):null])),
      target:targets.length&&targets.every(item=>item.target!=null)?total(targets,'target'):null,
      profitMonths:closed.filter(item=>item.profit>0).length,lossMonths:closed.filter(item=>item.profit<0).length,
      breakEvenMonths:closed.filter(item=>item.profit===0).length,incompleteMonths:elapsed.length-measured.length};
  };
  const daily=[];
  const nowDay=midnight(day(now));
  const activityDay=day(new Date(!salesBasis&&+now<nowDay+2*HOUR_MS?nowDay-DAY_MS:nowDay));
  const firstHour=salesBasis?0:8, lastHour=salesBasis?24:26;
  const start=midnight(activityDay)+firstHour*HOUR_MS;
  const end=midnight(activityDay)+lastHour*HOUR_MS;
  const timelineThrough=+now<start?day(new Date(midnight(activityDay)-DAY_MS)):activityDay;
  let live=null;
  let hourly=null;
  if(annual.period&&(to-from<=31*DAY_MS||filters.timeline)){
    const slotsByDay=Map.groupBy(details,slot=>slot.date);
    const salesByDay=Map.groupBy(sales,booking=>day(booking.createdAt));
    const prepByDay=Map.groupBy(preparations,item=>item.date);
    const actualByDay=Map.groupBy([...actual.values()].flat(),item=>day(item.date));
    const daysByMonth=new Map(monthly.map(item=>[item.month,item]));
    for(let at=from;at<to;at+=DAY_MS){
      const date=day(new Date(at)),month=date.slice(0,7),monthRow=daysByMonth.get(month);
      const slots=slotsByDay.get(date)??[], ledger=actualByDay.get(date)??[];
      const daySales=salesByDay.get(date)??[];
      const salesBySource=Object.fromEntries(sources.map(source=>[source,saleTotals()]));
      for(const booking of daySales)addSale(salesBySource[booking.paymentStatus],booking);
      const dayRevenue=source=>salesBasis?salesBySource[source].net:
        slots.reduce((sum,item)=>sum+item.revenue[source].completed,0);
      const status=date>day(now)?'FUTURE':date===day(now)?'CURRENT':'CLOSED';
      const assumptions=annual.monthAssumptions[month]??model.assumptions;
      const modelForDay=source=>{
        const monthFinance=monthRow.model[source];
        const share=accruedShare(month);
        const revenue=dayRevenue(source);
        if(status==='FUTURE'||monthFinance.fixed==null||!share||!assumptions||incompleteCosts.has(month))return metrics(revenue,null,null,status);
        const elapsedDays=share*(nextMonth(month)-monthsStart(month))/DAY_MS;
        const allocated=total(slots,'roomCost');
        const common=(commonByDay.get(date)??0)+total(prepByDay.get(date)??[],'amount');
        const fixed=allocated+monthFinance.license/elapsedDays+common;
        const variable=salesBasis?saleVariable(salesBySource[source],assumptions):
          slots.some(slot=>slot.revenue[source].completedMissingComboCost)?null:slots.reduce((sum,slot)=>
          sum+slot.revenue[source].completedComboRevenue*assumptions.comboCostRate
          +slot.revenue[source].completedFeeBase*assumptions.paymentRate,0);
        return metrics(revenue,variable==null?null:fixed+variable,common,status);
      };
      const row={date,month,dateLabel:date.slice(8)+'/'+date.slice(5,7),status,hasData:monthRow.hasData,
        advance:Object.fromEntries(sources.map(source=>[source,slots.reduce((sum,slot)=>sum+slot.revenue[source].advance,0)])),
        completedRevenue:Object.fromEntries(sources.map(source=>[source,slots.reduce((sum,item)=>sum+item.revenue[source].completed,0)])),
        actual:metrics(dayRevenue('VERIFIED'),totals(ledger),null,status),
        model:{SIMULATED:modelForDay('SIMULATED'),VERIFIED:modelForDay('VERIFIED')}};
      daily.push(row);
      if(filters.timeline&&to-from===DAY_MS&&date<=timelineThrough){
        const opens=at+firstHour*HOUR_MS,closes=at+lastHour*HOUR_MS;
        const traces=Object.fromEntries(sources.map(source=>[source,liveFinancePointSeries({
          slots,ledger,values:source==='SIMULATED'?row.model.SIMULATED:row.actual,assumptions,source,
          start:opens,end:closes,at:now,sales:salesBasis?daySales:null,
        })]));
        hourly=Array.from({length:lastHour-firstHour},(_,index)=>{
          const time=opens+index*HOUR_MS;
          const bucket=source=>{
            const points=traces[source];
            const first=points[0];
            const before=index===0?{revenue:0,cost:first.cost==null?null:0}:points.findLast(point=>point.time<time)??first;
            const after=points.findLast(point=>time+HOUR_MS===closes?point.time<=closes:point.time<time+HOUR_MS)??before;
            const revenue=after.revenue-before.revenue;
            const cost=after.cost==null||before.cost==null?null:after.cost-before.cost;
            return metrics(revenue,cost,null,'CLOSED');
          };
          return {date:new Date(time).toISOString(),dateLabel:String((index+firstHour)%24).padStart(2,'0')+':00',
            hasData:row.hasData&&time<=+now,actual:bucket('VERIFIED'),model:{SIMULATED:bucket('SIMULATED')}};
        });
      }
      if(filters.timeline&&date===activityDay&&+now>=start&&+now<end){
        const activeSlots=slots.filter(slot=>slot.status!=='CANCELLED');
        if(salesBasis||!activeSlots.length||activeSlots.some(slot=>slot.status!=='COMPLETED')){
          live={date,start,end,points:Object.fromEntries(sources.map(source=>[source,liveFinancePointSeries({
            slots,ledger,values:source==='SIMULATED'?row.model.SIMULATED:row.actual,assumptions,source,start,end,at:now,
            sales:salesBasis?daySales:null,
          })]))};
        }
      }
    }
  }
  const activeMonth=timelineThrough.slice(0,7);
  const monthDays=filters.timeRange==='this_year'?daily.filter(row=>row.month===activeMonth&&row.date<=timelineThrough):[];
  const yearLive=monthDays.some(row=>row.hasData)?{
    date:activeMonth,start:monthsStart(activeMonth),end:nextMonth(activeMonth)+2*HOUR_MS,
    points:Object.fromEntries(sources.map(source=>{
      let revenue=0,cost=0;
      const points=[{time:monthsStart(activeMonth),revenue,cost:null,profit:null}];
      for(const row of monthDays){
        const values=source==='SIMULATED'?row.model.SIMULATED:row.actual;
        revenue+=values.revenue;
        cost=!row.hasData||values.cost==null||cost==null?null:cost+values.cost;
        const time=Math.min(+now,midnight(row.date)+lastHour*HOUR_MS);
        points.push({time,revenue,cost,profit:cost==null?null:revenue-cost});
      }
      return [source,points];
    })),
  }:null;
  const elapsedMonths=new Set(monthly.filter(item=>item.status!=='FUTURE').map(item=>item.month));
  const revenueRanking=Object.fromEntries(sources.map(source=>{
    const movies=new Map();
    for(const row of rows){
      if(!elapsedMonths.has(row.month))continue;
      const sale=row.sales[source];
      const profit=source==='SIMULATED'?row.operatingResult[source].profit:row.actual.profit;
      const movie=movies.get(row.movieId)??{id:row.movieId,title:row.title,revenue:0,profit:0,orders:0};
      movie.revenue+=sale.net;
      movie.profit=movie.profit==null||profit==null?null:movie.profit+profit;
      movie.orders+=sale.orders;
      movies.set(row.movieId,movie);
    }
    const netRevenue=total([...movies.values()],'revenue');
    return [source,[...movies.values()].filter(movie=>movie.orders>0)
      .sort((a,b)=>b.revenue-a.revenue||a.title.localeCompare(b.title,'vi'))
      .map(movie=>({...movie,share:netRevenue>0?movie.revenue/netRevenue:null}))];
  }));
  return {year:annual.year,asOf:day(now),revenueBasis:salesBasis?'BOOKING_DATE':'COMPLETED_SHOWTIME',revenueRanking,
    completedRevenue:Object.fromEntries(sources.map(source=>[source,monthly.reduce((sum,item)=>sum+item.completedRevenue[source],0)])),
    soldTickets:Object.fromEntries(sources.map(source=>[source,monthly.reduce((sum,item)=>sum+item.tickets[source],0)])),
    operationStart:model.operationStart??null,officialStart:model.officialStart??null,
    depreciationStart:model.depreciationStart??null,
    incompleteCostMonths:[...incompleteCosts],timelineThrough,
    period:reportPeriod(annual.period,from,to),
    rows:rows.sort((a,b)=>a.month.localeCompare(b.month)||a.title.localeCompare(b.title,'vi')),monthly,daily,live,hourly,yearLive,
    summary:{actual:summarize(item=>item.actual),model:Object.fromEntries(sources.map(source=>[source,summarize(item=>item.model[source])]))}};
}

export async function getFilmBusinessReport(body) {
  const model=validateFilmBusinessModel(body?.model);
  if(model.roomMonths.some(rate=>rate.budget>0&&!rate.breakdown)){
    throw Object.assign(new Error('Cần tách khấu hao khỏi ngân sách phòng trước khi tính hiệu quả khai thác.'),{status:400});
  }
  const licenseRows=await MovieLicense.find({movieId:{$in:model.films.map(film=>film.movieId)},month:{$in:model.films.map(film=>film.month)}}).lean();
  const fees=new Map(licenseRows.map(fee=>[key(fee.movieId,fee.month),fee.amount]));
  model.films=model.films.map(film=>({...film,license:fees.get(key(film.movieId,film.month))??film.license}));
  return buildReport(model,body?.filters || {});
}

export async function getFilmBusinessYearReport({ year,model,filters={},monthAssumptions={},respectPeriod=false,salesContributionsOnly=false,requestReads }) {
  if (!Number.isInteger(year)||year<1||year>9999) fail();
  const months=Array.from({length:12},(_,i)=>String(year).padStart(4,'0')+'-'+String(i+1).padStart(2,'0'));
  const findCinema=()=>Cinema.findOne().sort({_id:1}).select('_id').lean().exec();
  const cinemaId=model?.cinemaId ?? String((await (requestReads?(requestReads.cinema??=findCinema()):findCinema()))?._id??'');
  if(!oid(cinemaId)) return salesContributionsOnly ? [] : {year,rows:[],monthly:months.map(month=>({month,status:'NO_DATA'})),summary:null};
  return buildReport(model??{cinemaId,films:[],roomMonths:[],reserves:[],plannedSlots:[],capacityPlan:null,assumptions:null},
    filters,{year,months,monthAssumptions,period:respectPeriod?parseDateFilter(filters):null,salesContributionsOnly,requestReads});
}

function readReportCatalogue(model,roomIds,movieIds,months,scheduleRange,annual){
  return Promise.all([
    Movie.find(annual?{}:{_id:{$in:movieIds}}).select('title duration releaseMonths releaseDate releaseEndDate').lean(),
    Room.find({...(annual?{}:{_id:{$in:roomIds}}),cinemaId:model.cinemaId}).select('name roomType totalSeats').lean(),
    Showtime.find({cinemaId:model.cinemaId,...(annual?{}:{roomId:{$in:roomIds}}),startTime:scheduleRange})
      .select('movieId roomId startTime endTime cleaningMinutes cancelledAt lifecycleStatus isLocked').batchSize(2000).lean(),
    annual?MovieLicense.find({month:{$in:months}}).lean():[],
  ]);
}

function readReportFacts(ids,from,to,now,salesBasis,salesContributionsOnly){
  const screenings={showtimeId:{$in:ids}};
  const purchases={createdAt:{$gte:new Date(from),$lt:new Date(to),$lte:now},status:'PAID'};
  return Promise.all([
    (salesContributionsOnly?readBookingSales:readFinanceBookings)({paymentStatus:{$in:sources},status:{$in:['PAID','CANCELLED','EXCHANGED']},
      ...(salesBasis?{$or:[screenings,purchases]}:screenings)}),
    salesContributionsOnly||!ids.length?[]:ShowtimeSeat.aggregate([{$match:{showtimeId:{$in:ids}}},{$group:{_id:'$showtimeId',count:{$sum:1}}}])
      .option({batchSize:2000}),
  ]);
}

async function buildReport(model,filters,annual=null) {
  for(const field of ['movieId','roomId','showtimeId']){
    if(filters[field]&&filters[field]!=='ALL'&&!oid(filters[field])) fail();
  }
  const now=annual?.requestReads?.now??new Date();
  const modelMonths=[...new Set([...model.films,...model.roomMonths].map(item=>item.month))].sort();
  const months=annual?.months??modelMonths;
  const period=annual?.period??(!annual&&filters.wholeModel===false?parseDateFilter(filters):null);
  const {from,to}=financeRange(months,period,model.officialStart);
  const accruedTo=annual?Math.min(to,midnight(day(now))+DAY_MS):to;
  const salesBasis=Boolean(annual&&filters.revenueBasis==='sales');
  const share=(month,end)=>Math.max(0,Math.min(end,nextMonth(month))-Math.max(from,monthsStart(month)))/(nextMonth(month)-monthsStart(month));
  const durationShare=month=>share(month,to);
  const accruedShare=month=>share(month,accruedTo);
  const operation=model.operationStart?midnight(model.operationStart):null;
  const depreciation=model.depreciationStart?midnight(model.depreciationStart):null;
  const costAt=(rate,at)=>operation!=null&&at>=operation?operatingBudget(rate):0;
  const roomIds=[...new Set(model.roomMonths.map(r=>r.roomId))];
  const filmsById=new Map(model.films.map(f=>[f.movieId,f]));
  const expenseMatch={date:{$gte:new Date(from),$lt:new Date(to)},$or:[{cinemaId:model.cinemaId},{cinemaId:null}]};
  const scheduleRange={
    $gte:new Date(Math.max(monthsStart(months[0]),model.officialStart?midnight(model.officialStart):-Infinity,
      annual&&from<to?monthsStart(day(new Date(from)).slice(0,7)):-Infinity)),
    $lt:new Date(Math.min(nextMonth(months.at(-1)),annual&&from<to?nextMonth(day(new Date(to-1)).slice(0,7)):Infinity)),
  };
  const readCatalogue=()=>readReportCatalogue(model,roomIds,[...filmsById.keys()],months,scheduleRange,annual);
  const requestReads=annual?.requestReads;
  const catalogueKey=key(+scheduleRange.$gte,+scheduleRange.$lt);
  if(requestReads&&!requestReads.catalogues.has(catalogueKey))requestReads.catalogues.set(catalogueKey,readCatalogue());
  const [[movies,rooms,schedule,licenseRows],expenses,plannedExpenses]=await Promise.all([
    requestReads?requestReads.catalogues.get(catalogueKey):readCatalogue(),
    Expense.find({...expenseMatch,type:{$ne:'DEPRECIATION'},...(annual&&{date:{...expenseMatch.date,$lte:now}})})
      .select('movieId roomId amount date type').lean(),
    annual?PlannedExpense.find(expenseMatch).select('movieId roomId amount date type').lean():[],
  ]);
  if(!annual&&(movies.length!==filmsById.size || rooms.length!==roomIds.length)) fail();
  const byMovie=new Map(movies.map(m=>[String(m._id),m]));
  const byRoom=new Map(rooms.map(r=>[String(r._id),r]));
  const scoped = (value,filter)=>!filter||filter==='ALL'||String(value)===filter;
  const roomMatch=room=>scoped(room?._id,filters.roomId)&&scoped(room?.roomType,filters.roomType);
  const incompleteCosts=new Set(model.roomMonths.filter(rate=>durationShare(rate.month)>0&&roomMatch(byRoom.get(rate.roomId))
    &&rate.budget>0&&(!rate.breakdown||operatingBudget(rate)>0&&operation==null)).map(rate=>rate.month));
  const configuredFilms=new Map(model.films.map(f=>[key(f.movieId,f.month),f]));
  const fees=new Map(licenseRows.map(fee=>[key(fee.movieId,fee.month),fee.amount]));
  const filmPeriods=new Map();
  const addPeriod=(movieId,month)=>{
    const filmKey=key(movieId,month);
    if(!byMovie.has(movieId)||!months.includes(month)||filmPeriods.has(filmKey)) return;
    filmPeriods.set(filmKey,{movieId,month,license:fees.get(filmKey)??configuredFilms.get(filmKey)?.license??null});
  };
  for(const film of model.films)addPeriod(film.movieId,film.month);
  if(annual){
    for(const movie of movies){
      const start=movie.releaseDate&&day(movie.releaseDate).slice(0,7);
      const end=movie.releaseEndDate?day(movie.releaseEndDate).slice(0,7):start;
      for(const month of movie.releaseMonths??months.filter(m=>start&&m>=start&&m<=end))addPeriod(String(movie._id),month);
    }
    for(const slot of schedule)addPeriod(String(slot.movieId),day(slot.startTime).slice(0,7));
    for(const item of [...expenses,...plannedExpenses])if(item.movieId)addPeriod(String(item.movieId),day(item.date).slice(0,7));
    for(const fee of licenseRows)addPeriod(String(fee.movieId),fee.month);
  }
  const scopeSelected=['movieId','roomId','roomType','showtimeId'].some(k=>filters[k]&&filters[k]!=='ALL');
  const roomOrSlotScoped=['roomId','roomType','showtimeId'].some(k=>filters[k]&&filters[k]!=='ALL');
  const matchesSlot=s=>scoped(s.movieId,filters.movieId)&&scoped(s._id,filters.showtimeId)
    &&roomMatch(byRoom.get(String(s.roomId)))&&filmPeriods.has(key(s.movieId,day(s.startTime).slice(0,7)));
  const selected=schedule.filter(s=>+s.startTime>=from&&+s.startTime<to&&matchesSlot(s));
  const applicablePlan=model.plannedSlots.filter(slot=>scoped(slot.movieId,filters.movieId)
    &&roomMatch(byRoom.get(slot.roomId))&&scoped(undefined,filters.showtimeId)
    &&from<=monthsStart(slot.month)&&to>=nextMonth(slot.month));
  const scopedFilmKeys=new Set([...selected.map(slot=>key(slot.movieId,day(slot.startTime).slice(0,7))),
    ...applicablePlan.filter(slot=>slot.count>0).map(slot=>key(slot.movieId,slot.month))]);
  const ids=selected.map(s=>s._id);
  let facts;
  if(requestReads?.shareMonth&&from<to){
    // The three reports have the same filters and cover parts of this one month.
    const factFrom=+scheduleRange.$gte;
    const factTo=+scheduleRange.$lt;
    if(!requestReads.financeFacts.has(catalogueKey)){
      const monthSlotIds=schedule.filter(matchesSlot).map(slot=>slot._id);
      requestReads.financeFacts.set(catalogueKey,readReportFacts(monthSlotIds,factFrom,factTo,now,salesBasis,annual.salesContributionsOnly));
    }
    facts=requestReads.financeFacts.get(catalogueKey);
  }else facts=readReportFacts(ids,from,to,now,salesBasis,annual?.salesContributionsOnly);
  const [bookingFacts,counts]=await facts;
  const screeningIds=new Set(ids.map(String));
  const bookings=bookingFacts.filter(booking=>screeningIds.has(String(booking.showtimeId)));
  const periodSales=salesBasis?bookingFacts.filter(booking=>booking.createdAt && booking.status==='PAID'
    && +booking.createdAt>=from&&+booking.createdAt<to&&+booking.createdAt<=+now):[];
  const purchaseSlotMap=new Map(schedule.map(slot=>[String(slot._id),slot]));
  const missingSlots=new Map(periodSales.filter(booking=>!purchaseSlotMap.has(String(booking.showtimeId)))
    .map(booking=>[String(booking.showtimeId),booking.showtimeId]));
  const purchaseSlots=missingSlots.size?await Showtime.find({
    _id:{$in:[...missingSlots.values()]},
    cinemaId:model.cinemaId,
  }).select('movieId roomId').lean():[];
  for(const slot of purchaseSlots)purchaseSlotMap.set(String(slot._id),slot);
  const sales=periodSales.flatMap(booking=>{
    const slot=purchaseSlotMap.get(String(booking.showtimeId));
    if(!slot)return [];
    const movieId=String(booking.movieId??slot.movieId);
    const roomId=String(booking.roomId??slot.roomId);
    if(!byMovie.has(movieId)||!scoped(movieId,filters.movieId)||!roomMatch(byRoom.get(roomId))
      ||!scoped(booking.showtimeId,filters.showtimeId))return [];
    const month=day(booking.createdAt).slice(0,7),filmKey=key(movieId,month);
    if(!filmPeriods.has(filmKey))filmPeriods.set(filmKey,{movieId,month,license:0});
    scopedFilmKeys.add(filmKey);
    return [{...booking,movieId,month}];
  });
  if (annual?.salesContributionsOnly) return sales;
  const verified=bookings.filter(b=>b.paymentStatus==='VERIFIED').map(b=>b._id);
  const refunds=verified.length?await PaymentRefund.aggregate([
    {$match:{bookingId:{$in:verified},status:'REFUNDED'}},{$group:{_id:'$bookingId',amount:{$sum:'$amount'}}},
  ]):[];
  const ledger=new Map(refunds.map(r=>[String(r._id),r.amount]));
  const seats=new Map(counts.map(c=>[String(c._id),c.count]));
  const orders=grouped(bookings,'showtimeId');
  const roomBudget=new Map(model.roomMonths.map(entry=>[key(entry.month,entry.roomId),entry]));
  const used=new Map();
  const scheduledDayMinutes=new Map(),accruedDayMinutes=new Map();
  const lifecycle=slot=>computeShowtimeLifecycle({...slot,movieDuration:byMovie.get(String(slot.movieId))?.duration,
    cancelledAt:slot.cancelledAt??(slot.lifecycleStatus==='CANCELLED'?slot.startTime:null)},now);
  const add=(map,index,value)=>map.set(index,(map.get(index)||0)+value);
  const dayFraction=(map,roomId,when,minutes)=>{
    const rate=roomBudget.get(key(when.slice(0,7),roomId));
    if(!rate||!minutes)return 0;
    const totalMinutes=map.get(key(when,roomId))||0;
    if(!totalMinutes)return 0;
    const dailyStandard=rate.standardMinutes*DAY_MS/(nextMonth(rate.month)-monthsStart(rate.month));
    return minutes/rate.standardMinutes*Math.min(1,dailyStandard/totalMinutes);
  };
  for(const slot of schedule){
    const life=lifecycle(slot);
    const when=day(life.startTime),index=key(when.slice(0,7),slot.roomId);
    if(life.lifecycleStatus!=='CANCELLED' && +life.startTime>=from && +life.startTime<to) {
      const minutes=(+life.cleaningEndTime-+life.startTime)/60000;
      if(annual){
        add(scheduledDayMinutes,key(when,slot.roomId),minutes);
        if(+life.startTime<=+now)add(accruedDayMinutes,key(when,slot.roomId),minutes);
      }else add(used,index,minutes);
    }
  }
  const rows=[...filmPeriods.values()].filter(f=>scoped(f.movieId,filters.movieId)&&monthsStart(f.month)<to&&nextMonth(f.month)>from
    &&(!roomOrSlotScoped||scopedFilmKeys.has(key(f.movieId,f.month))))
    .map(f=>({...f,title:byMovie.get(f.movieId).title,slots:0,completed:0,cancelled:0,capacity:0,futureCapacity:0,futureSold:0,
      roomCost:0,targetRoomCost:0,plannedRoomCost:0,missingRates:0,missingTargetRates:false,missingBreakdown:false,roomBreakdown:roomCosts(),plannedCapacity:0,planSlots:0,expenses:null,
      sales:{VERIFIED:saleTotals(),SIMULATED:saleTotals()},revenue:{VERIFIED:blank(),SIMULATED:blank()}}));
  const filmRows=new Map(rows.map(row=>[key(row.movieId,row.month),row]));
  for(const booking of sales)addSale(filmRows.get(key(booking.movieId,booking.month)).sales[booking.paymentStatus],booking);
  const details=[];
  let missingSeats=0,missingRates=0;
  for(const slot of selected){
    const movie=filmRows.get(key(slot.movieId,day(slot.startTime).slice(0,7)));
    if(!movie) continue;
    const life=lifecycle(slot);
    const when=day(life.startTime), booking=realized(orders.get(String(slot._id))||[],life.lifecycleStatus,ledger);
    sumRevenue(movie.revenue,booking);
    const isCancelled=life.lifecycleStatus==='CANCELLED';
    const capacity=seats.get(String(slot._id))||0;
    if(!isCancelled&&!capacity)missingSeats++;
    const minutes=isCancelled?0:(+life.cleaningEndTime-+life.startTime)/60000;
    const rate=roomBudget.get(key(when.slice(0,7),slot.roomId));
    const accrued=annual&&+life.startTime>+now?0:minutes;
    if(accrued&&!rate){missingRates++;movie.missingRates++;}
    if(annual&&minutes&&!rate)movie.missingTargetRates=true;
    const fraction=annual?dayFraction(accruedDayMinutes,slot.roomId,when,accrued):rate?minutes/rate.standardMinutes:0;
    const roomCost=fraction*(annual?costAt(rate,midnight(when)):operatingBudget(rate));
    if(annual&&rate)movie.targetRoomCost+=dayFraction(scheduledDayMinutes,slot.roomId,when,minutes)*costAt(rate,midnight(when));
    if(accrued&&!rate?.breakdown)movie.missingBreakdown=true;
    if(annual&&rate?.breakdown){
      for(const category of costCategories){
        const start=category==='depreciation'?depreciation:operation;
        if(start!=null&&midnight(when)>=start)movie.roomBreakdown[category]+=rate.breakdown[category]*fraction;
      }
    }else if(!annual)addRoomCosts(movie.roomBreakdown,rate,fraction);
    const carry=life.lifecycleStatus==='UPCOMING'&&!slot.isLocked;
    movie.slots++;movie.completed+=Number(life.lifecycleStatus==='COMPLETED');movie.cancelled+=Number(isCancelled);
    movie.capacity+=isCancelled?0:capacity;movie.roomCost+=roomCost;
    if(carry){
      movie.futureCapacity+=capacity;
      movie.futureSold+=total(Object.values(booking),'occupiedTickets');
    }
    details.push({date:when,month:when.slice(0,7),movieId:movie.movieId,roomId:String(slot.roomId),showtimeId:String(slot._id),
      startTime:life.startTime,cleaningEndTime:life.cleaningEndTime,minutes,capacity:isCancelled?0:capacity,roomCost,status:life.lifecycleStatus,revenue:booking});
  }
  const additionalMinutes=new Map();
  if(annual)for(const plan of model.plannedSlots)add(additionalMinutes,key(plan.month,plan.roomId),plan.count*plan.minutes);
  for(const plan of applicablePlan){
    const film=filmRows.get(key(plan.movieId,plan.month)),room=byRoom.get(plan.roomId),rate=roomBudget.get(key(plan.month,plan.roomId));
    if(!film) continue;
    film.planSlots+=plan.count;
    film.plannedCapacity+=plan.count*(room.totalSeats||0);
    const index=key(plan.month,plan.roomId);
    if(annual){
      const demand=additionalMinutes.get(index);
      if(demand){
        const dailyStandard=rate.standardMinutes*DAY_MS/(nextMonth(plan.month)-monthsStart(plan.month));
        let unusedBudget=0,unusedMinutes=0;
        for(let at=Math.max(from,monthsStart(plan.month));at<Math.min(to,nextMonth(plan.month));at+=DAY_MS){
          if(operation==null||at<operation)continue;
          const scheduled=scheduledDayMinutes.get(key(day(new Date(at)),plan.roomId))??0;
          const free=Math.max(0,dailyStandard-scheduled);
          unusedMinutes+=free;
          unusedBudget+=free/rate.standardMinutes*costAt(rate,at);
        }
        if(unusedMinutes)film.targetRoomCost+=plan.count*plan.minutes/demand*Math.min(1,demand/unusedMinutes)*unusedBudget;
      }
      continue;
    }
    film.plannedRoomCost+=plan.count*plan.minutes*operatingBudget(rate)/rate.standardMinutes;
    if(plan.count&&!rate.breakdown)film.missingBreakdown=true;
    addRoomCosts(film.roomBreakdown,rate,plan.count*plan.minutes/rate.standardMinutes);
    used.set(index,(used.get(index)||0)+plan.count*plan.minutes);
  }
  const wholeRoom=!scopeSelected;
  const idleByMonth=new Map(),roomTargets=new Map(),commonByDay=new Map(),budgetBreakdown=roomCosts();
  let roomBudgetTotal=0, overCapacity=0;
  for(const rate of model.roomMonths){
    if(!roomMatch(byRoom.get(rate.roomId)))continue;
    if(annual){
      if(!wholeRoom)continue;
      const fraction=DAY_MS/(nextMonth(rate.month)-monthsStart(rate.month));
      for(let at=Math.max(from,monthsStart(rate.month));at<Math.min(to,nextMonth(rate.month));at+=DAY_MS){
        const budget=costAt(rate,at);
        add(roomTargets,rate.month,budget*fraction);
        if(at>=accruedTo)continue;
        const date=day(new Date(at)),minutes=accruedDayMinutes.get(key(date,rate.roomId))??0;
        const idle=Math.max(0,fraction-dayFraction(accruedDayMinutes,rate.roomId,date,minutes))*budget;
        add(commonByDay,date,idle);
        add(idleByMonth,rate.month,idle);
      }
      continue;
    }
    const fraction=accruedShare(rate.month);
    const standard=rate.standardMinutes*fraction;
    if(!standard)continue;
    const consumed=used.get(key(rate.month,rate.roomId))||0;
    if(consumed>standard)overCapacity++;
    if(wholeRoom){
      roomBudgetTotal+=operatingBudget(rate)*fraction;
      addRoomCosts(budgetBreakdown,rate,fraction);
      const unused=Math.max(0,standard-consumed)*operatingBudget(rate)/rate.standardMinutes;
      idleByMonth.set(rate.month,(idleByMonth.get(rate.month)||0)+unused);
    }
  }
  const directExpenseItems=Map.groupBy(expenses.filter(e=>e.movieId&&!e.roomId),e=>key(e.movieId,day(e.date).slice(0,7)));
  const knownMonths=new Set(model.roomMonths.map(rate=>rate.month));
  const coveredMonths=annual&&wholeRoom ? new Set([...knownMonths].filter(month=>
    rooms.every(room=>roomBudget.has(key(month,room._id))))) : knownMonths;
  for(const row of rows){
    const actual=roomOrSlotScoped?[]:directExpenseItems.get(key(row.movieId,row.month))||[];
    row.expenses=actual.length?total(actual,'amount'):null;
    row.targetLicense=roomOrSlotScoped?0:row.license==null?null:row.license*durationShare(row.month);
    row.license=roomOrSlotScoped?0:row.license==null?null:row.license*accruedShare(row.month);
    row.fixed=(row.license??0)+row.roomCost+row.plannedRoomCost;
    const assumptions=annual?.monthAssumptions[row.month]??model.assumptions;
    const ratesKnown=knownMonths.has(row.month)&&!row.missingRates&&(!annual||!incompleteCosts.has(row.month));
    row.targetFixed=annual&&ratesKnown&&!row.missingTargetRates&&row.targetLicense!=null
      ? row.targetLicense+row.targetRoomCost:null;
    row.profit=Object.fromEntries(sources.map(mode=>[mode,row.expenses==null?null:row.revenue[mode].completed-row.expenses]));
    row.operatingResult=Object.fromEntries(sources.map(source=>{
      const recorded=row.revenue[source];
      const salesData=row.sales[source];
      const revenue=salesBasis?salesData.net:recorded.completed;
      const variable=salesBasis?saleVariable(salesData,assumptions):!assumptions||recorded.completedMissingComboCost ? null
        : recorded.completedComboRevenue*assumptions.comboCostRate
          + recorded.completedFeeBase*assumptions.paymentRate;
      const totalCost=variable==null||!ratesKnown||row.license==null||!accruedShare(row.month) ? null : row.fixed+variable;
      const profit=totalCost==null ? null : revenue-totalCost;
      return [source,{variable,totalCost,profit,margin:profit==null||revenue<=0 ? null : profit/revenue}];
    }));
    if(annual)row.recovery=recoveryEstimate(row.targetFixed,assumptions,
      salesBasis?row.sales.SIMULATED.net:row.revenue.SIMULATED.completed,row.operatingResult.SIMULATED.variable,[row],salesBasis);
    const recovery=annual?row.targetFixed:row.fixed;
    row.model=assumptions&&recovery!=null ? calculateBusinessPlan(recovery,row.capacity+row.plannedCapacity,assumptions)
      : {breakEven:null,breakEvenFill:null};
    row.scheduledBreakEvenFill=row.capacity&&row.model.breakEven!=null ? row.model.breakEven/row.capacity : null;
    if(model.capacityPlan && !row.planSlots)row.model.breakEvenFill=null;
    if(!ratesKnown||row.license==null){
      row.model.breakEven=null;
      row.model.breakEvenFill=null;
      row.scheduledBreakEvenFill=null;
    }
    if(annual)continue;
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
  if(annual){
    for(const row of rows) if(row.missingBreakdown)row.roomBreakdown=null;
    const roomIdsByType=rooms.filter(room=>room.roomType===filters.roomType).map(room=>String(room._id));
    const preparations=wholeRoom?(model.preparationCosts??[]).filter(item=>midnight(item.date)>=from&&midnight(item.date)<to):[];
    return annualResult({annual,now,rows,model,expenses,plannedExpenses,knownMonths:coveredMonths,idleByMonth,commonByDay,wholeRoom,scoped,
      filters:{...filters,roomIdsByType},from,to,durationShare,accruedShare,roomTargets,details,incompleteCosts,preparations,accruedTo,salesBasis,sales});
  }
  const idle=[...idleByMonth.values()].reduce((a,b)=>a+b,0);
  const fixed=total(rows,'fixed')+idle;
  const capacity=total(rows,'capacity'),planned=total(rows,'plannedCapacity');
  const completePlan=rows.length>0&&rows.every(r=>r.capacity+r.plannedCapacity>0)&&!missingSeats&&!missingRates;
  const modelDuration=modelMonths.reduce((sum,m)=>sum+nextMonth(m)-monthsStart(m),0);
  const elapsedTo=date=>modelMonths.reduce((sum,m)=>sum+Math.max(0,Math.min(date,nextMonth(m))-monthsStart(m)),0);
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
