import assert from 'node:assert/strict';
import test from 'node:test';
import { extractEntities, normalizeGenZVietnamese } from '../src/services/ai/intentService.js';
import { mergeVisitConditions } from '../src/services/ai/conversationState.js';
import { buildValidBookingLink, findContiguousAvailableSeats } from '../src/services/ai/cinemaContextService.js';
import { calculateTicketQuote } from '../src/services/ai/pricingService.js';
import { quoteVisitBasket } from '../src/services/ai/visitConcessionBasket.js';
import { customerFeeling, currentTurnIntent, socialAcknowledgment } from '../src/services/ai/semanticTurn.js';

const now = new Date('2026-12-12T06:00:00Z');
const id = (group, i) => `D-${group}${String(i+1).padStart(2,'0')}`;
const formats = [
  ['IMAX Laser','IMAX'],['Dolby Atmos','DOLBY'],['Gold Class','GOLD'],['imax','IMAX'],
  ['dolby','DOLBY'],['gold','GOLD'],['IMAX','IMAX'],['Dolby','DOLBY'],
];
const prompts = [room=>`Còn suất ${room} tối nay không?`,room=>`Phòng ${room} hôm nay chiếu lúc mấy giờ?`,
  room=>`Tomorrow, showtimes for ${room}?`,room=>`Cho bốn khách, mình ưu tiên ${room}.`,room=>`Giá vé phòng ${room} tuần này?`];
for (const [i,[ask,[name,format]]] of prompts.flatMap(ask=>formats.map(room=>[ask,room])).entries()) {
  test(`${id('I',i)} ${ask(name)}`,()=>assert.equal(extractEntities(ask(name),[],[],now).budgetPlan.roomType,format));
}

const edits = [
  ['party',3], ['time',{exactTime:'19:25'}], ['room','GOLD'], ['comboQuantity',0], ['adjacent',false],
  ['budget',420000], ['date',null], ['tier',null], ['childAge',12], ['time',null],
];
for(const [i,[group,[field,value]]] of [2,4,5,6,7].flatMap(group=>edits.map(edit=>[group,edit])).entries()) {
  test(`${id('C',i)} revise ${field} for a party of ${group}`,()=>{
    const previous={party:group,date:{dateKey:'2026-12-13'},time:{exactTime:'16:45'},
      room:'DOLBY',comboQuantity:2,adjacent:true,budget:600000,tier:{value:'VIP'},childAge:8};
    const visit={conditions:previous};
    const unchanged = mergeVisitConditions(visit, {[field]:undefined});
    assert.deepEqual(unchanged[field], previous[field]);
    const result=mergeVisitConditions(visit,{[field]:value});
    for(const [key,expected] of Object.entries({...previous,[field]:value})) assert.deepEqual(result[key],expected);
    assert.deepEqual(visit.conditions,previous);
  });
}

const slotCases = [
  ['sellable',{},true], ['ended',{startTime:new Date(+now-1)},false], ['too early',{startTime:new Date(+now+73*3600000)},false],
  ['sold out',{availableSeats:0},false], ['no layout',{seatsInitialized:false},false],
  ['blocked room',{isLocked:true},false], ['cancelled',{cancelledAt:now},false], ['not yet on sale',{saleStatus:'COMING_SOON'},false],
];
for (const [i,[n,[label,patch,allowed]]] of [1,3,7,24,88].flatMap(n=>slotCases.map(slot=>[n,slot])).entries()) {
  test(`${id('D',i)} ${label} with ${n} seats`,()=>{
    const showtimeId='st_dev_'+i;
    const slot={showtimeId,startTime:new Date(+now+3600000),availableSeats:n,...patch};
    assert.equal(buildValidBookingLink(slot,'dev-film',now),allowed?'/booking/seat/'+showtimeId:null);
  });
}

const demands=[1,2,3,4,5,6,7,8,10,12];
const offers=[
  {ticket:89000,drink:18000,combo:29000,popcorn:15000},
  {ticket:155000,drink:25000,combo:52000,popcorn:24000},
  {ticket:104000,drink:19000,combo:46000,popcorn:19000},
  {ticket:125000,drink:35000,combo:49000,popcorn:24000},
  {ticket:205000,drink:30000,combo:60000,popcorn:30000},
];
for(const [i,[party,prices]] of demands.flatMap(n=>offers.map(p=>[n,p])).entries()){
  test(`${id('R',i)} full quote for ${party} customers`,()=>{
    const inventory=[
      {_id:'p',name:'Bắp rang',category:'POPCORN',price:prices.popcorn,stock:null},
      {_id:'d',name:'Nước',category:'DRINK',price:prices.drink,stock:party},
      {_id:'c',name:'Combo',category:'COMBO',price:prices.combo,stock:party,components:[{kind:'POPCORN',quantity:1},{kind:'DRINK',quantity:1}]},
    ];
    const needs=['POPCORN','DRINK'].map(kind=>({kind,quantity:1,perGuest:true,details:[]}));
    const food=quoteVisitBasket(inventory,needs,party);
    const tickets=calculateTicketQuote({priceStandard:prices.ticket},party);
    assert.equal(food.state,'QUOTED');
    assert.deepEqual(food.counts,[party,party]);
    assert.equal(food.price+tickets.totalPrice,party*(prices.ticket+Math.min(prices.combo,prices.drink+prices.popcorn)));
  });
}

const emotions=[
  ['vui', 'positive'], ['nhẹ nhõm','positive'], ['phấn khởi','positive'], ['hạnh phúc','positive'], ['háo hức','positive'],
  ['buồn','negative'], ['mệt','negative'], ['thất vọng','negative'], ['lo lắng','negative'], ['áp lực','negative'],
];
for (const [i,[lead,[word,mood]]] of ['Mình đang','Hôm nay tôi thấy','Tui thật sự'].flatMap(lead=>emotions.map(row=>[lead,row])).entries()) {
  test(`${id('E',i)} ${lead} ${word}`,()=>{
    const message=`${lead} ${word}.`;
    assert.equal(customerFeeling(message),mood);
    assert.equal(currentTurnIntent(message,{},'UNKNOWN',null,false),'GENERAL_CHAT');
  });
}

const slang=[
  ['lich chieu', 'lichchieu'], ['suat chieu','suatchieu'], ['gia ve','giave'], ['ghe trong','ghetrong'],
  ['showtimes','showtiems'], ['tickets','tikets'], ['available','avaliable'], ['suat chieu','xuat chieu'],
  ['lich chieu','lịch chếu'.replace('chếu','cheiu')], ['ghe trong','ghe trnog'],
];
for(const [i,[prefix,[normalized,raw]]] of ['Tìm','Cho mình hỏi','mai kiểm tra','hi AVEN,'].flatMap(prefix=>slang.map(s=>[prefix,s])).entries()){
  test(`${id('L',i)} ${prefix} ${raw}`,()=>{
    assert.ok(normalizeGenZVietnamese(`${prefix} ${raw}?`).includes(normalized));
  });
}

test('Regression: differentiate relationship, work incident and stress in fallback',()=>{
  const lines=['Mình vừa chia tay.', 'Tôi vừa bị sếp mắng.', 'Hôm nay mình căng thẳng.'].map(s=>socialAcknowledgment(s,'vi'));
  assert.ok(lines.every(Boolean));
  assert.equal(new Set(lines).size,3);
});

test('Regression: enumerate all legal seat windows without crossing the aisle',()=>{
  const seats=Array.from({length:11},(_,i)=>({row:'D',col:i+1,seatNumber:'D'+(i+1),status:i===2?'BOOKED':'AVAILABLE'}));
  const groups=findContiguousAvailableSeats(seats,2,now,null,{allWindows:true});
  assert.ok(groups.some(group=>group.join()==='D5,D6'));
  assert.ok(groups.some(group=>group.join()==='D7,D8'));
  assert.ok(!groups.some(group=>group.join()==='D6,D7' || group.includes('D3')));
});
