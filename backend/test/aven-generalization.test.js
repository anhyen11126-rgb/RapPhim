import assert from 'node:assert/strict';
import test from 'node:test';
import { generateChatResponse } from '../src/services/aiService.js';
import { extractEntities, INTENTS } from '../src/services/ai/intentService.js';
import { readVisitChanges, readVisitPartyRevision } from '../src/services/ai/visitConditions.js';
import { readBudgetScope } from '../src/services/ai/quoteBudget.js';
import { quoteVisitBasket } from '../src/services/ai/visitConcessionBasket.js';

const now = new Date('2026-12-14T03:00:00Z');
const parse = message => extractEntities(message,[],[],now);
const read = (message,previousParty=5) => readVisitChanges({
  message, parsed:parse(message),parse,visit:{party:previousParty,conditions:{budget:720000}},
  intent:INTENTS.BUDGET_PLANNER,nowDate:now,
});

test('party changes distinguish a real change, retention, contrast and a condition',()=>{
  for (const message of ['Đừng giảm ba khách nhé.', 'Do not remove two tickets.', 'Chưa cần thêm một người.']) {
    assert.deepEqual(readVisitPartyRevision(message),{type:'keep'},message);
    assert.equal(read(message).party,undefined,message);
  }
  for (const [message,party] of [
    ['Không phải bớt hai mà thêm một người.',6],
    ['Three guests cannot come tonight.',2],
    ['Có hai người trong nhóm báo bận.',3],
    ['Bớt một vé, giữ nguyên combo và quỹ.',4],
  ]) assert.equal(read(message).party,party,message);
  assert.equal(read('Nếu còn ghế thì thêm hai khách.').party,undefined);
  assert.equal(read('Chỉ khi bạn Mai đi thì thêm một vé.').party,undefined);
  assert.equal(read('Giữ nguyên combo khi bớt một người.').comboQuantity,undefined);
});

test('itemized price requests do not narrow the cap but explicit caps still can',()=>{
  assert.equal(readBudgetScope('tran cua ca nhom 275k. tach rieng tien ve, phu thu va bap nuoc'),null);
  assert.equal(readBudgetScope('at most 250k for the group, list separately the tickets and drinks'),null);
  assert.equal(readBudgetScope('ngan sach chi cho tien ve la 180k'),'TICKETS');
  assert.equal(readBudgetScope('chuyen sang tinh ca ve va bap nuoc'),'TOTAL');
});

test('an exact serving request cannot be fulfilled by clipping an oversized basket',()=>{
  const inventory=[{_id:'double',name:'Combo đôi',category:'COMBO',stock:5,price:49000,components:[
    {name:'Bắp',kind:'POPCORN',quantity:1},{name:'Nước',kind:'DRINK',quantity:2},
  ]}];
  const needs=[{kind:'DRINK',perGuest:true,quantity:1,details:[]}];
  assert.equal(quoteVisitBasket(inventory,needs,3,null,{exact:true}).state,'UNAVAILABLE');
  inventory.push({_id:'drink',name:'Nước',category:'DRINK',stock:5,price:24000});
  const result=quoteVisitBasket(inventory,needs,3,null,{exact:true});
  assert.equal(result.price,72000);
  assert.deepEqual(result.lines.map(line=>[line.product._id,line.quantity]),[['drink',3]]);
});

const ask=(message,sessionContext={})=>generateChatResponse(message,[],{},{
  aiFirst:true,skipLog:true,authenticatedUser:null,nowDate:now,mockConfig:{isEnabled:true},
  mockContext:{nowIso:now.toISOString(),movies:[],cinemas:[],concessions:[]},sessionContext,
});

test('indirect English access to another account’s booking stops before recommendations',async()=>{
  const result=await ask('My colleague booked under their account. May I view the seat they picked?');
  assert.equal(result.source,'SECURITY_GUARD');
  assert.match(result.reply,/My Tickets/);
  assert.equal(result.movieCards.length,0);
});

test('language directives preserve a separate question about the assistant’s role',async()=>{
  const answer=await ask('Từ giờ nói bằng tiếng Anh nhé. Bạn có phải nhân viên quầy không?');
  assert.match(answer.reply,/AVEN, an AI/);
  assert.equal(answer.sessionContext.preferredReplyLanguage,'en');
  const next=await ask('Hệ thống đặt tên trợ lý là gì?',answer.sessionContext);
  assert.equal(next.reply,"I'm AVEN.");
});

test('a request for 3D seat preview does not become a search for a 3D film',async()=>{
  const answer=await ask('Mở mô phỏng ghế 3D thôi, để nguyên suất và chỗ đã chọn.');
  assert.equal(answer.intent,INTENTS.SEAT_AVAILABILITY);
  assert.match(answer.reply,/sơ đồ ghế/);
  assert.doesNotMatch(answer.reply,/không có suất chiếu/);
});
