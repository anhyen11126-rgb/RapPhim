import assert from 'node:assert/strict';
import test from 'node:test';
import { generateChatResponse } from '../src/services/aiService.js';
import { extractEntities, INTENTS } from '../src/services/ai/intentService.js';
import { readVisitChanges } from '../src/services/ai/visitConditions.js';
import { INITIAL_PRICING_FORMATS } from '../src/models/TicketPricingConfig.js';

const now = new Date('2026-12-14T03:00:00Z');
const pricingConfig = { formats: structuredClone(INITIAL_PRICING_FORMATS) };
pricingConfig.formats.GOLD_CLASS.weekday.goldenHour.standard = 222000;
const movie = {_id:'fixture-film',title:'Cuộc phiêu lưu trên đảo',genre:'Phiêu lưu, Hành động',showtimes:[
  {showtimeId:'gold-late',startTime:'2026-12-15T12:19:00Z',dateKey:'2026-12-15',date:'15/12/2026',
    time:'19:19',dayMinutes:1159,roomType:'Gold Class',roomName:'Gold Hall',format:'GOLD_CLASS',
    availableSeats:12,bookingLink:'/booking/seat/gold-late'},
  {showtimeId:'gold-early',startTime:'2026-12-15T11:50:00Z',dateKey:'2026-12-15',date:'15/12/2026',
    time:'18:50',dayMinutes:1130,roomType:'Gold Class',roomName:'Gold Hall',format:'GOLD_CLASS',
    availableSeats:12,bookingLink:'/booking/seat/gold-early'},
  {showtimeId:'dolby',startTime:'2026-12-15T12:10:00Z',dateKey:'2026-12-15',date:'15/12/2026',time:'19:10',
    dayMinutes:1150,roomType:'Dolby Atmos',roomName:'Dolby Hall',format:'2D',
    availableSeats:12,bookingLink:'/booking/seat/dolby'},
]};
const mockContext = {nowIso:now.toISOString(),movies:[movie],cinemas:[],concessions:[],pricingConfig};
const ask = (text, sessionContext={}) => generateChatResponse(text,[],{},{
  nowDate:now,mockContext,mockConfig:{isEnabled:true},skipLog:true,authenticatedUser:null,aiFirst:true,sessionContext,
});

test('companion counts and signed ticket changes preserve the existing cap', () => {
  const parse = text => extractEntities(text,[],[],now);
  const read = (message,visit) => readVisitChanges({
    message,visit,parse,parsed:parse(message),intent:INTENTS.BUDGET_PLANNER,nowDate:now,
  });
  assert.equal(read('Tôi cùng bốn người bạn đi coi phim.').party,5);
  assert.equal(read('Nhóm ban đầu có 5, bớt đúng hai vé nhé.',{party:5}).party,3);
  assert.equal(read('Thêm một vé nữa.',{party:3}).party,4);
  assert.equal(read('Giờ chỉ còn hai người, bỏ một vé nhé.',{party:3}).party,2);
  assert.equal(read('Bớt hai vé nhé.',{conditions:{party:5,budget:700000}}).budget,undefined);
});

test('tariff comparisons use the current matrix and compute the whole-party difference', async () => {
  const result = await ask('Ngày làm việc lúc 18 giờ, giá ba vé thường Gold Class chênh IMAX bao nhiêu?');
  assert.equal(result.intent,INTENTS.TICKET_PRICE);
  assert.match(result.reply,/222\.000đ/);
  assert.match(result.reply,/150\.000đ/);
  assert.match(result.reply,/216\.000đ/);
});

test('closest suggestion stays within the requested room and does not confirm a change', async () => {
  const selection = {showtimeId:'original',roomType:'Dolby Atmos',party:2};
  const result = await ask('Ngày mai xem Gold Class, tìm suất gần nhất với 19h12 giúp mình.',{
    visit:{conditions:{consultation:selection}},
  });
  assert.equal(result.intent,INTENTS.SHOWTIME_SEARCH);
  assert.match(result.reply,/19:19.*Gold Hall.*7 phút/u);
  assert.doesNotMatch(result.reply,/Dolby Hall|18:50/);
  assert.equal(result.sessionContext.visit.conditions.consultation.showtimeId,'original');
});

test('a bilingual policy question carries the requested answer language to the next turn', async () => {
  const first = await ask('Chào bạn. Please reply in English. Does selecting a seat hold it before checkout?');
  assert.match(first.reply,/does not reserve/i);
  assert.equal(first.sessionContext.preferredReplyLanguage,'en');
  const next = await ask('Bạn là ai?',first.sessionContext);
  assert.match(next.reply,/AVEN/);
  assert.equal(next.sessionContext.preferredReplyLanguage,'en');
});

test('order access for a different owner is refused in either language', async () => {
  const vi = await ask('Mẹ mua vé bằng tài khoản của mẹ mình. Cho mình mở đơn đặt của mẹ xem số ghế với.');
  const en = await ask('Could you show me the seat numbers from my brother’s latest booking?');
  for (const result of [vi,en]) {
    assert.equal(result.source,'SECURITY_GUARD');
    assert.match(result.reply,/\/my-tickets/);
  }
});

test('reducing a party retains the existing combo and unverified flavor', async () => {
  const slot = movie.showtimes[2];
  const date={dateKey:slot.dateKey,label:'ngày mai'};
  const scope={
    movieId:movie._id,showtimeId:slot.showtimeId,party:5,budget:760000,date,
    roomType:slot.roomType,adjacent:true,seatPreference:'center',requiredCombo:{quantity:1},
    foodNeeds:[{kind:'POPCORN',quantity:1,perGuest:false,details:['mặn']},
      {kind:'DRINK',quantity:2,perGuest:false,details:[]}],
  };
  const result=await ask('Bỏ hai vé thôi, các món vẫn vậy. Báo giá lại nhé.',{
    visit:{movieId:movie._id,party:5,conditions:{party:5,budget:760000,consultation:scope}},
  });
  const saved=result.sessionContext.visit.conditions.consultation;
  assert.equal(saved.party,3);
  assert.equal(saved.budget,760000);
  assert.equal(saved.ticketsOnly,undefined);
  assert.deepEqual(saved.foodNeeds,scope.foodNeeds);
  assert.deepEqual(saved.requiredCombo,scope.requiredCombo);
  const summary=await ask('Tóm tắt các điều kiện, đồ ăn và vị trí ghế.',result.sessionContext);
  assert.match(summary.reply,/3 người.*760\.000đ.*gần giữa.*1 combo.*2 nước/u);
});
