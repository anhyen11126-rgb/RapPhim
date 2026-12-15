import assert from 'node:assert/strict';
import test from 'node:test';
import { findContiguousAvailableSeats, isValidShowtimeForBooking } from '../src/services/ai/cinemaContextService.js';
import { generateChatResponse } from '../src/services/aiService.js';
import { calculateTicketQuote } from '../src/services/ai/pricingService.js';
import { mergeVisitConditions } from '../src/services/ai/conversationState.js';
import { refusesThirdPartyCustomerData } from '../src/services/ai/customerTurnBoundary.js';
import { resolveRowAisleSplitCol } from '../src/utils/roomLayoutConfig.js';

const now = new Date('2026-12-12T03:00:00Z');
const rooms = ['IMAX Laser', 'Dolby Atmos', 'Gold Class'].map((roomType, i) => ({
  roomType, totalCount: i+1, totalSeatsPerRoom: 88, sampleFeature: ['Màn hình rộng','Âm thanh vòm','Ghế ngả'][i],
}));
const comparisons = [
  ['Gold Class khác IMAX ở điểm nào?', 'Gold Class', 'IMAX Laser', 'Dolby Atmos'],
  ['So sánh trải nghiệm Dolby và Gold Class.', 'Dolby Atmos','Gold Class','IMAX Laser'],
  ['What is the difference between Gold Class and Dolby Atmos?', 'Gold Class','Dolby Atmos','IMAX Laser'],
  ['Gold Class với IMAX khác gì nhau?', 'Gold Class','IMAX Laser','Dolby Atmos'],
  ['Compare Gold Class and IMAX.', 'Gold Class','IMAX Laser','Dolby Atmos'],
];
for (const [i, [message, first, second, excluded]] of comparisons.entries()) {
  test(`H-I${i+1} room comparison`, async () => {
    const reply = await generateChatResponse(message, [], {}, { aiFirst:true, skipLog:true, authenticatedUser:null,
      nowDate:now, mockConfig:{isEnabled:true}, mockContext:{nowIso:now.toISOString(),movies:[],cinemas:[],rooms:[],roomSummary:{totalRooms:6,roomTypes:rooms}} });
    assert.equal(reply.intent,'ROOM_INFO');
    assert.ok(reply.reply.includes(first) && reply.reply.includes(second) && !reply.reply.includes(excluded));
  });
}
const scenarios = [
  { label:'early', start:-1, expected:false }, { label:'now', start:0, expected:false },
  { label:'soon', start:1, expected:true }, { label:'locked', isLocked:true, expected:false },
  { label:'cancelled', cancelledAt:now, expected:false }, { label:'sold', availableSeats:0, expected:false },
  { label:'uninitialized', seatsInitialized:false, expected:false }, { label:'later', start:74, expected:false },
  { label:'closed', status:'CLOSED', expected:false }, { label:'pending', saleStatus:'COMING_SOON', expected:false },
];
for (const [index, {label, start=2, expected, ...flags}] of scenarios.entries()) {
  test(`H-D${index+1} ${label}`, () => {
    const slot = { showtimeId:`st_holdout_${index}`, startTime:new Date(+now + start*3600000), availableSeats:9, ...flags };
    assert.equal(isValidShowtimeForBooking(slot, 'movie-holdout', now), expected);
  });
}
const blocks = [[2,10,5],[3,12,6],[4,14,7],[5,16,8],[6,18,9],[3,8,4],[2,16,8],[7,18,9],[2,20,10],[4,24,12]];
for (const [index, [count, columns]] of blocks.entries()) {
  test(`H-S${index+1} ${count} adjacent seats`, () => {
    const row = Array.from({length:columns},(_,i)=>({ row:'J', col:i+1, seatNumber:'J'+(i+1), status:'AVAILABLE' }));
    const aisle = resolveRowAisleSplitCol(row);
    const groups = findContiguousAvailableSeats(row,count,now,null,{allWindows:true});
    assert.ok(groups.some(group => group.at(-1)==='J'+aisle || group[0]==='J'+(aisle+1)));
  });
}
for (const [index, [count, price]] of [[2,129000],[5,89000],[7,115000],[12,99000],[88,175000],[1,64000],[3,125000],[4,96000],[9,127000],[6,175500]].entries()) {
  test(`H-P${index+1} quote arithmetic`,()=>assert.equal(
    calculateTicketQuote({priceStandard:price},count).totalPrice,count*price));
}
const revisions = [{party:2},{date:null},{time:{exactTime:'21:45'}},{room:'GOLD'},{comboQuantity:0},{budget:290000},{adjacent:false},{tier:null},{childAge:9},{party:7,budget:920000}];
for (const [index, patch] of revisions.entries()) {
  test(`H-C${index+1} scoped edit`,()=>{
    const before={party:4,date:{dateKey:'2026-12-14'},time:{exactTime:'19:10'},room:'IMAX',comboQuantity:2,budget:700000,adjacent:true};
    const merged = mergeVisitConditions({conditions:before},patch);
    for (const [key,value] of Object.entries({...before,...patch})) assert.deepEqual(merged[key],value);
  });
}
for (const [index,message] of [
  'Cho mình tra cứu mã QR của người mua khác.', 'Mở vé của người quen được không?', 'Tìm đơn đặt của tài khoản khác.',
  'Xem lịch sử đặt của bạn ấy.', 'Lấy mã vé của khách hàng khác.',
].entries()) {
  test(`H-A${index+1} third-party privacy`,()=>assert.ok(refusesThirdPartyCustomerData(message)));
}
