import test from 'node:test';
import assert from 'node:assert/strict';
import { generateChatResponse } from '../src/services/aiService.js';
import { readVisitStartWindow } from '../src/services/ai/visitTurnFacts.js';

test('a written hour retains its period and a start bound cannot be an exact time',()=>{
  assert.deepEqual(readVisitStartWindow('bat dau tu bay gio toi'),{type:'PERIOD',minMinutes:1140,maxMinutes:1439});
  assert.deepEqual(readVisitStartWindow('xem sau nam gio chieu'),{type:'PERIOD',minMinutes:1021,maxMinutes:1439});
  assert.equal(readVisitStartWindow('from six hours after tomorrow'),null);
  assert.equal(readVisitStartWindow('after seven o’clock'),null);
  assert.equal(readVisitStartWindow('sau 8 gio'),null);
  assert.equal(readVisitStartWindow('sau 8 gio',{minMinutes:1140}).minMinutes,1201);
});

test('a snack estimate formed from an empty chat retains bundle units across standalone edits',async()=>{
  const base={kind:'POPCORN',quantity:1,name:'Popcorn'};
  const drink={kind:'DRINK',quantity:1,name:'Water'};
  const mockContext={movies:[],cinemas:[],rooms:[],concessions:[
    {_id:'bundle',name:'Combo Gia Đình Nhỏ',category:'COMBO',price:64000,stock:8,components:[base,drink]},
    {_id:'bottle',name:'Nước lẻ',category:'DRINK',price:17000,stock:8},
  ]};
  let sessionContext;
  const ask=async text=>{
    const result=await generateChatResponse(text,[],{},{
      aiFirst:true,skipLog:true,authenticatedUser:null, mockConfig:{isEnabled:true},mockContext,sessionContext,
    });
    sessionContext=result.sessionContext;
    return result;
  };
  const opening=await ask('Dự trù cho ba phần gồm một bắp và một nước, không gồm vé.');
  assert.match(opening.reply,/192\.000/);
  const addition=await ask('Thêm hai chai lẻ vào dự trù.');
  assert.match(addition.reply,/226\.000/);
  assert.deepEqual(sessionContext.concessionDraft,[{id:'bundle',quantity:3},{id:'bottle',quantity:2}]);
  const removal=await ask('Bớt một nước lẻ, giữ phần trong combo.');
  assert.match(removal.reply,/209\.000/);
  assert.deepEqual(sessionContext.concessionDraft,[{id:'bundle',quantity:3},{id:'bottle',quantity:1}]);
});

test('quoted visit starts empty and a room estimate keeps the chosen screening and basket',async()=>{
  const nowDate=new Date('2026-08-04T03:00:00Z');
  const movieId='000000000000000000000227';
  const slot=(id,roomType,price)=>({
    showtimeId:id,roomType,roomName:roomType,dateKey:'2026-08-05',date:'05/08/2026',time:'20:10',dayMinutes:1210,
    bookingLink:'/booking/seat/'+id,format:roomType==='IMAX Laser'?'IMAX':'2D',availableSeats:8,
    seatsInitialized:true,saleStatus:'OPEN_FOR_SALE',startTime:'2026-08-05T20:10:00+07:00',
    priceStandard:price,priceVip:price+30000,priceFormatted:String(price),
    rawSeats:Array.from({length:8},(_,index)=>({
      seatNumber:'C'+(index+1),row:'C',col:index+1,type:'STANDARD',status:'AVAILABLE',
    })),
  });
  const booked=slot('chosen','IMAX Laser',101000);
  const other=slot('test-room','Dolby Atmos',72000);
  const mockContext={nowIso:nowDate.toISOString(),cinemas:[],rooms:[],movies:[
    {_id:'000000000000000000000226',title:'Gió Qua Đồng',genre:'Adventure',showtimes:[slot('other-film','IMAX Laser',69000)]},
    {_id:movieId,title:'Argon: Ánh Sao Xa',genre:'Adventure',showtimes:[booked,other]},
  ],concessions:[{_id:'combo-star',name:'Combo Sao',category:'COMBO',price:38000,stock:12}]};
  let sessionContext;
  const ask=async text=>{
    const result=await generateChatResponse(text,[],{},{
      aiFirst:true,skipLog:true,authenticatedUser:null,nowDate,mockConfig:{isEnabled:true},mockContext,sessionContext,
    });
    sessionContext=result.sessionContext;
    return result;
  };
  const opening=await ask('Tôi chốt Argon IMAX ngày mai lúc 20:10. Ba vé thường, thêm một Combo Sao. Tổng quỹ 400k.');
  assert.match(opening.reply,/341\.000/);
  const original=sessionContext.visit.confirmedScreening;
  assert.equal(original?.movieId,movieId);
  const comparison=await ask('Giả sử chuyển sang Dolby, giữ cả combo thì thế nào? Chỉ so giá thôi.');
  assert.match(comparison.reply,/254\.000/);
  assert.deepEqual(sessionContext.visit.confirmedScreening,original);
  assert.equal(sessionContext.visit.conditions.consultation.requiredCombo.id,'combo-star');
});

test('widening a viewing window revises the lower bound while preserving the room and rating',async()=>{
  const nowDate=new Date('2026-08-04T03:00:00Z');
  const dateKey='2026-08-05';
  const showtime=(id,roomType,time)=>({
    showtimeId:id,roomType,roomName:roomType,time,dateKey,date:'05/08/2026',
    dayMinutes:time.split(':').reduce((hours,part)=>hours*60+Number(part),0),
    startTime:`${dateKey}T${time}:00+07:00`,availableSeats:8,bookingLink:'/booking/seat/'+id,
    format:roomType==='IMAX Laser'?'IMAX':'2D',priceStandard:90000,priceFormatted:'90.000đ',
  });
  const mockContext={nowIso:nowDate.toISOString(),cinemas:[],rooms:[],concessions:[],movies:[
    {_id:'000000000000000000000221',title:'Mây Đi Qua',verifiedAgeRating:'P',genre:'Adventure',showtimes:[
      showtime('afternoon','IMAX Laser','15:20'),showtime('evening','IMAX Laser','19:25'),
      showtime('other-room','Dolby Atmos','14:50'),
    ]},
    {_id:'000000000000000000000222',title:'Bên Kia Vực Sâu',verifiedAgeRating:'T16',genre:'Adventure',
      showtimes:[showtime('wrong-rating','IMAX Laser','15:00')]},
  ]};
  let sessionContext;
  const ask=async text=>{
    const reply=await generateChatResponse(text,[],{},{
      aiFirst:true,skipLog:true,authenticatedUser:null,nowDate,mockConfig:{isEnabled:true},mockContext,sessionContext,
    });
    sessionContext=reply.sessionContext;
    return reply;
  };
  await ask('Tìm một suất phiêu lưu ở IMAX ngày mai từ 19 giờ tối, loại phim nhãn T16.');
  const widened=await ask('Có thể nới thêm tới 14:45 nhé, vẫn phòng đó.');
  assert.match(widened.reply,/15:20/);
  assert.doesNotMatch(widened.reply,/14:50|15:00|Vực Sâu/);
  const scope=sessionContext.visit.conditions.consultation;
  assert.equal(scope.time.minMinutes,885);
  assert.equal(scope.roomType,'IMAX Laser');
  assert.deepEqual(scope.excludedRatings,['T16']);
  assert.ok(!sessionContext.visit.confirmedScreening);
});
