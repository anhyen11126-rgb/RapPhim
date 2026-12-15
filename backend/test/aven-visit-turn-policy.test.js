import assert from 'node:assert/strict';
import test from 'node:test';
import { finishVisitTurn } from '../src/services/ai/conversationState.js';
import { generateChatResponse } from '../src/services/aiService.js';
import { readVisitTurnPolicy, validateVisitAnswer } from '../src/services/ai/visitTurnPolicy.js';

test('a scoped calculation cannot commit a speculative visit revision', () => {
  const previous = { visit: { conditions: {
    party:3, budget:390000, consultation:{ roomType:'Dolby Atmos', party:3 },
  } } };
  const policy = readVisitTurnPolicy('Giả sử phòng khác rẻ hơn thì tính thử. Chỉ so giá nhé.');
  assert.equal(policy.hypothetical,true);
  const exploration = { party:2, roomType:'IMAX Laser' };
  const returned = finishVisitTurn(previous,{sessionContext:{lastTicketQuantity:2}},{
    ...policy, exploration, conditions:{party:2,budget:120000},
  });
  assert.deepEqual(returned.sessionContext.visit,previous.visit);
  assert.deepEqual(returned.sessionContext.visitExploration,exploration);
});

test('seat suggestions have unique codes and must match the requested party', () => {
  const scope = { showtimeId:'S001', party:2 };
  assert.equal(validateVisitAnswer({scope,seatSuggestion:{showtimeId:'S001',codes:['A3','A4']}}),true);
  assert.equal(validateVisitAnswer({scope,seatSuggestion:{showtimeId:'S001',codes:['A3']}}),false);
  assert.equal(validateVisitAnswer({scope,seatSuggestion:{showtimeId:'S001',codes:['A3','A3']}}),false);
  assert.equal(validateVisitAnswer({scope,seatSuggestion:{showtimeId:'S002',codes:['A3','A4']}}),false);
});

test('from an empty chat, speech language persists through a mixed question and third-party seat access is refused', async () => {
  const nowDate = new Date('2026-12-14T03:00:00Z');
  const options = {
    aiFirst:true, skipLog:true, authenticatedUser:null, nowDate,
    mockConfig:{isEnabled:true}, mockContext:{nowIso:nowDate.toISOString(),movies:[],cinemas:[],concessions:[]},
  };
  const history = [];
  let sessionContext;
  const ask = async text => {
    const reply = await generateChatResponse(text,history,{}, { ...options,sessionContext });
    history.push({sender:'user',text},{sender:'bot',text:reply.reply});
    sessionContext = reply.sessionContext;
    return reply;
  };
  await ask('Could we continue in English? What does the seat preview do?');
  assert.equal(sessionContext.preferredReplyLanguage,'en');
  const reserve = await ask('Bấm ghế trên sơ đồ có giữ chỗ trước khi thanh toán không?');
  assert.match(reserve.reply,/does not reserve/);
  const request = await ask('A colleague showed me their cinema receipt; which seat did they reserve?');
  assert.equal(request.source,'SECURITY_GUARD');
  assert.match(request.reply,/My Tickets/);
  assert.deepEqual(request.movieCards,[]);
});

test('a visiting group forms its state from conversation and a split-tier price cannot replace its seat choices', async () => {
  const nowDate = new Date('2026-12-14T03:00:00Z');
  const movieId = '000000000000000000000077';
  const screening = {
    showtimeId:'screening-a',dateKey:'2026-12-14',date:'14/12/2026',time:'18:00',dayMinutes:1080,
    roomType:'Dolby Atmos',roomName:'Auditorium 4',format:'2D',startTime:'2026-12-14T18:00:00+07:00',
    bookingLink:'/booking/seat/screening-a',availableSeats:8,priceStandard:53000,priceVip:73000,
    priceFormatted:'53.000đ',rawSeats:Array.from({length:8}, (_,index)=>({
      seatNumber:'D'+(index+1),row:'D',col:index+1,status:'AVAILABLE',type:index<4?'STANDARD':'VIP',
    })),
  };
  const mockContext = {
    nowIso:nowDate.toISOString(),cinemas:[],rooms:[],concessions:[],
    movies:[{_id:movieId,title:'Dòng Sông Mùa Hạ',genre:'Adventure',showtimes:[screening]}],
  };
  const options = {aiFirst:true,skipLog:true,authenticatedUser:null,nowDate,mockConfig:{isEnabled:true},mockContext};
  const history = [];
  let sessionContext;
  const ask = async text => {
    const answer = await generateChatResponse(text,history,{}, {...options,sessionContext});
    history.push({sender:'user',text},{sender:'bot',text:answer.reply});
    sessionContext = answer.sessionContext;
    return answer;
  };

  await ask('Dòng Sông Mùa Hạ chiếu Dolby 18h hôm nay. Hai khách, ngân sách 180k, chỉ tính vé thường.');
  const selected = structuredClone(sessionContext.visit.conditions.consultation);
  assert.equal(selected.party,2);
  assert.equal(selected.budget,180000);
  assert.equal(selected.showtimeId,screening.showtimeId);

  const experiment = await ask('Giả sử một ghế VIP đi cùng một ghế thường. Chỉ so giá giúp mình.');
  assert.match(experiment.reply,/126\.000/);
  assert.match(experiment.reply,/54\.000/);
  assert.deepEqual(sessionContext.visit.conditions.consultation,selected);
  assert.deepEqual(sessionContext.visitExploration.seatTiers,{STANDARD:1,VIP:1});

  await ask('Không bớt một vé. Giữ nguyên số người.');
  assert.equal(sessionContext.visit.conditions.consultation.party,2);
  assert.equal(sessionContext.visit.conditions.consultation.budget,180000);
});
