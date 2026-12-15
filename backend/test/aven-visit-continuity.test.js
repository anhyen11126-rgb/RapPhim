import assert from 'node:assert/strict';
import test from 'node:test';
import { generateChatResponse } from '../src/services/aiService.js';
import { quoteVisitBasket, readMenuInquiry, readServingOrder } from '../src/services/ai/visitConcessionBasket.js';
import { readVisitGenreRevision } from '../src/services/ai/visitTurnPolicy.js';

const popcorn = {kind:'POPCORN',name:'Bắp bơ',quantity:1};
const soda = {kind:'DRINK',name:'Nước trái cây',quantity:1,options:['Cam','Táo']};
const concessions = [
  {_id:'single-pair',name:'Combo Ban Mai (bắp và nước)',category:'COMBO',price:63000,stock:8,components:[popcorn,soda]},
  {_id:'shared',name:'Combo Sân Ga',category:'COMBO',price:87000,stock:8,components:[popcorn,{...soda,quantity:2}]},
];

test('serving quantity multiplies the bill of materials while a menu question stays a read', () => {
  const order=readServingOrder('Mua ba phần gồm 1 bắp và 1 chai để ở bàn.',[]);
  assert.equal(order.quantity,3);
  assert.deepEqual(order.needs.map(({kind,quantity,perGuest})=>[kind,quantity,perGuest]),[
    ['POPCORN',3,false],['DRINK',3,false],
  ]);
  const quote=quoteVisitBasket(concessions,order.needs,5,{quantity:3},{exact:true});
  assert.equal(quote.price,189000);
  assert.deepEqual(quote.lines.map(({product,quantity})=>[product._id,quantity]),[['single-pair',3]]);
  assert.equal(readServingOrder('Đừng mua ba phần gồm một bắp và một chai.',[]),null);
  const menu=readMenuInquiry('Có set nào gồm 1 bắp và 2 chai? Đổi vị Táo được không?',concessions);
  assert.deepEqual(menu.matches.map(item=>item._id),['shared']);
  assert.deepEqual(menu.requestedOptions,['Táo']);
});

test('a genre replacement scopes its target and separate exclusion', () => {
  assert.deepEqual(readVisitGenreRevision('doi the loai tu chinh kich sang hai, tranh kinh di'),{
    genres:['comedy'],excludedGenres:['horror'],
  });
  assert.equal(readVisitGenreRevision('dung doi the loai sang hai'),null);
});

test('from a blank conversation, menu exploration and a topic pause retain the same quoted basket', async () => {
  const nowDate=new Date('2026-12-14T03:00:00Z');
  const mockContext={
    nowIso:nowDate.toISOString(),cinemas:[],rooms:[],concessions,
    movies:[{_id:'000000000000000000000078',title:'Ga Mùa Xuân',genre:'Drama',showtimes:[{
      showtimeId:'morning-express',dateKey:'2026-12-14',date:'14/12/2026',time:'18:00',dayMinutes:1080,
      roomType:'Dolby Atmos',roomName:'Dolby 3',format:'2D',startTime:'2026-12-14T18:00:00+07:00',
      bookingLink:'/booking/seat/morning-express',availableSeats:8,priceStandard:58000,priceVip:78000,
      priceFormatted:'58.000đ',rawSeats:Array.from({length:8},(_,index)=>({
        seatNumber:'E'+(index+1),row:'E',col:index+1,status:'AVAILABLE',type:'STANDARD',
      })),
    }]}],
  };
  const options = {aiFirst:true,skipLog:true,authenticatedUser:null,nowDate,mockConfig:{isEnabled:true},mockContext};
  let state;
  const history=[];
  const ask=async text=>{
    const result=await generateChatResponse(text,history,{}, {...options,sessionContext:state});
    state=result.sessionContext;
    history.push({sender:'user',text},{sender:'bot',text:result.reply});
    return result;
  };
  const opening=await ask('Ga Mùa Xuân, Dolby 18h hôm nay. Ba ghế thường, tổng quỹ 350k và một Combo Ban Mai.');
  assert.match(opening.reply,/237\.000/);
  const basket=structuredClone(state.visit.conditions.consultation);
  assert.equal(basket.party,3);
  assert.equal(basket.requiredCombo.id,'single-pair');

  const question=await ask('Quầy có set nào có 1 bắp với 2 chai? Nếu lấy vị Táo được thì cho mình cân nhắc.');
  assert.match(question.reply,/Combo Sân Ga/);
  assert.deepEqual(state.visit.conditions.consultation,basket);
  const pause=await ask('Cho mình tâm sự về chuyện gia đình. Đừng nói về vé lúc này.');
  assert.equal(pause.intent,'GENERAL_CHAT');
  assert.deepEqual(state.visit.conditions.consultation,basket);
  const recap=await ask('Tóm tắt yêu cầu của chuyến đi và mục hỏi thử thành hai phần.');
  assert.match(recap.reply,/3 người.*350\.000/s);
  assert.match(recap.reply,/Suất đang tham khảo.*18:00.*Dolby 3/s);
  assert.match(recap.reply,/Mục đang cân nhắc.*Táo/s);
  assert.deepEqual(state.visit.conditions.consultation,basket);
});
