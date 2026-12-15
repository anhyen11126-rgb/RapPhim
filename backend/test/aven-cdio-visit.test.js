import assert from 'node:assert/strict';
import test from 'node:test';
import {generateChatResponse} from '../src/services/aiService.js';

const nowDate = new Date('2026-08-04T03:00:00Z');
const slot = (showtimeId, dateKey, time, roomType = 'Dolby Atmos', priceStandard = 52000) => ({
  showtimeId, dateKey, time, roomType, roomName:roomType, date:dateKey,
  dayMinutes:time.split(':').reduce((hours, part) => hours*60+Number(part),0),
  startTime:dateKey+'T'+time+':00:00+07:00', format:roomType==='IMAX Laser'?'IMAX':'2D',
  priceStandard, priceVip:priceStandard+21000, priceFormatted:String(priceStandard),
  bookingLink:'/booking/'+showtimeId, availableSeats:12, seatsInitialized:true, saleStatus:'OPEN_FOR_SALE',
  rawSeats:Array.from({length:12}, (_, i)=>({seatNumber:'D'+(i+1),row:'D',col:i+1,status:'AVAILABLE',type:i<6?'STANDARD':'VIP'})),
});
const mockContext = {
  nowIso:nowDate.toISOString(), cinemas:[], rooms:[],
  roomSummary:{roomTypes:[
    {roomType:'Dolby Atmos',sampleFeature:'Âm thanh vòm'},
    {roomType:'IMAX Laser',sampleFeature:'Chiếu Laser 4K'},
    {roomType:'Gold Class',sampleFeature:'Ghế ngả lưng'},
  ]},
  movies:[{_id:'000000000000000000000381',title:'Mùa Trăng Biển',genre:'Adventure',verifiedAgeRating:'P',showtimes:[
    slot('early','2026-08-05','16:50'),
    slot('evening','2026-08-05','19:20'),
    slot('next','2026-08-06','19:20'),
    slot('imax','2026-08-05','19:20','IMAX Laser',98000),
  ]},{_id:'000000000000000000000382',title:'Đường Qua Mây',genre:'Adventure',verifiedAgeRating:'P',showtimes:[
    slot('other','2026-08-06','19:20'),
  ]},{_id:'000000000000000000000383',title:'Biển Đêm Xa',genre:'Horror',verifiedAgeRating:'T16',showtimes:[]}],
  concessions:[
    {_id:'duo',name:'Combo Hai Bạn',category:'COMBO',price:116000,stock:8,
      components:[{kind:'POPCORN',quantity:1},{kind:'DRINK',quantity:2}]},
    {_id:'corn',name:'Bắp rang',category:'POPCORN',price:33000,stock:8},
    {_id:'soda',name:'Nước ngọt',category:'DRINK',price:24000,stock:8},
  ],
};

function conversation({ initial, context=mockContext } = {}) {
  let sessionContext=initial;
  const history=[];
  return async message=>{
    const response=await generateChatResponse(message,history,{},{
      aiFirst:true, skipLog:true, authenticatedUser:null, sessionContext, nowDate,
      mockConfig:{isEnabled:true}, mockContext:context,
    });
    sessionContext=response.sessionContext;
    history.push({sender:'user',text:message},{sender:'bot',text:response.reply});
    return response;
  };
}

const selectionContext={...mockContext,movies:mockContext.movies.map((movie,index)=>({
  ...movie,alternateTitles:[['Sea Moon','Trang Bien','The Sea Moon'],['Cloud Road'],['Far Night']][index],
  showtimes:movie.showtimes.map(showtime=>({...showtime,showtimeId:'st_'+showtime.showtimeId,
    startTime:showtime.dateKey+'T'+showtime.time+':00+07:00'})),
}))};

test('committing a catalogue alias keeps the visit constraints and presents only the selected film',async()=>{
  for (const phrase of ['Vậy chọn cho mình phim Sea Moon nhé', 'Mình chọn Mua Trang Bien', 'Chốt Trăng Biển nha']) {
    const ask=conversation({context:selectionContext,initial:{visit:{conditions:{
      date:{type:'DATE',dateKey:'2026-08-05'},room:'Dolby Atmos',party:3,budget:270000,
    }}}});
    const result=await ask(phrase);
    assert.equal(result.sessionContext.visit.movieId,'000000000000000000000381',result.reply);
    assert.equal(result.sessionContext.visit.conditions.party,3);
    assert.equal(result.sessionContext.visit.conditions.budget,270000);
    assert.equal(result.sessionContext.visit.conditions.room,'Dolby Atmos');
    assert.equal(result.sessionContext.visit.conditions.date.dateKey,'2026-08-05');
    assert.deepEqual(result.movieCards.map(card=>card.movieId),['000000000000000000000381'],result.reply);
    assert.ok(result.movieCards[0].showtimes.every(slot=>slot.roomType==='Dolby Atmos'&&slot.date==='2026-08-05'));
    assert.match(result.reply,/Mùa Trăng Biển/);
  }
  const english=await conversation({context:selectionContext})('I choose The Sea Moon.');
  assert.equal(english.sessionContext.visit.movieId,'000000000000000000000381');
  assert.match(english.reply,/What day would you like to go/);
  assert.equal(english.sessionContext.activeLanguage,'en');
});

test('ordinal and demonstrative movie choices resolve against the delivered cards',async()=>{
  const ask=conversation({context:selectionContext});
  const offered=await ask('Cho mình các phim phiêu lưu đang có suất ngày kia.');
  assert.ok(offered.movieCards.length>1,offered.reply);
  const target=offered.movieCards[1].movieId;
  const unclear=await ask('Mình chọn phim đó.');
  assert.match(unclear.reply,/phim nào|tên phim|thứ tự/i);
  const chosen=await ask('Vậy chọn bộ phim thứ hai trong danh sách giúp mình.');
  assert.equal(chosen.sessionContext.visit.movieId,target,chosen.reply);
  const again=await ask('Mình chọn phim đó nhé.');
  assert.equal(again.sessionContext.visit.movieId,target,again.reply);
  assert.deepEqual(again.movieCards.map(card=>card.movieId),[target]);
});

test('a hypothetical movie is not selected and an unavailable selection preserves the requested date',async()=>{
  const ask=conversation({context:selectionContext,initial:{visit:{movieId:'000000000000000000000381',conditions:{
    date:{type:'DATE',dateKey:'2026-08-05'},room:'Dolby Atmos',party:2,
  }}}});
  const hypothetical=await ask('Nếu mình chọn Cloud Road thì sao?');
  assert.equal(hypothetical.sessionContext.visit.movieId,'000000000000000000000381');
  const chosen=await ask('Mình chọn Cloud Road.');
  assert.equal(chosen.sessionContext.visit.movieId,'000000000000000000000382',chosen.reply);
  assert.equal(chosen.sessionContext.visit.conditions.date.dateKey,'2026-08-05');
  assert.equal(chosen.movieCards.length,0);
  assert.match(chosen.reply,/chưa có|chưa tìm/);
  assert.doesNotMatch(chosen.reply,/Mùa Trăng Biển/);
});

test('a personalized recommendation ranks the shown set and waits for a separate film selection',async()=>{
  const context={...selectionContext,movies:selectionContext.movies.map((movie,index)=>index===0
    ? {...movie,genre:'Adventure, Family, Animation',description:'Một chuyện tình bạn nhẹ nhàng với những bài hát vui tươi.'}
    : {...movie,genre:'Adventure, Action',description:'Một trận chiến và cuộc truy đuổi.'})};
  const ask=conversation({context});
  await ask('Tuần này mình đuối vì công việc, đầu óc cứ căng thẳng.');
  const preferences=await ask('Mình thích phim có âm nhạc và tránh hành động.');
  assert.deepEqual(preferences.sessionContext.movieConversation.viewerTaste.preferences.map(({key,direction})=>[key,direction]),
    [['music','prefer'],['action','avoid']]);
  const offered=await ask('Liệt kê phim phiêu lưu có suất ở Dolby ngày kia.');
  assert.equal(offered.movieCards.length,2);
  const advice=await ask('Trong các phim vừa kể, bộ nào hợp với mình nhất?');
  assert.match(advice.reply,/Mùa Trăng Biển/);
  assert.match(advice.reply,/âm nhạc|bài hát|căng thẳng/);
  assert.match(advice.reply,/muốn (?:xem|mình tra).*suất chiếu/i);
  assert.equal(advice.sessionContext.visit.movieId,offered.sessionContext.visit.movieId);
  assert.equal(advice.sessionContext.movieConversation.recommendation.movieId,'000000000000000000000381');
  const chosen=await ask('Vậy mình lấy phim bạn vừa đề xuất.');
  assert.equal(chosen.sessionContext.visit.movieId,'000000000000000000000381');
});

test('list advice excludes films outside the age and schedule and keeps the saved selection',async()=>{
  const mature=selectionContext.movies[2];
  const context={...selectionContext,movies:[...selectionContext.movies.slice(0,2),{
    ...mature,genre:'Adventure, Musical',description:'Music and a joyful story.',showtimes:selectionContext.movies[1].showtimes,
  }]};
  const ask=conversation({context,initial:{lastDisplayedMovieIds:[context.movies[1]._id,mature._id],visit:{
    movieId:context.movies[0]._id,conditions:{childAge:9,date:{dateKey:'2026-08-06'},room:'Dolby Atmos'},
  }}});
  const result=await ask('Of those films, which would you recommend for me?');
  assert.match(result.reply,/Đường Qua Mây/);
  assert.doesNotMatch(result.reply,/Biển Đêm Xa|Mùa Trăng Biển/);
  assert.equal(result.sessionContext.visit.movieId,context.movies[0]._id);
});

test('references and abbreviated tier counts carry group totals into read-only room comparisons',async()=>{
  const ask=conversation({context:selectionContext});
  await ask('Chọn phim Sea Moon nhé.');
  const quote=await ask('Cho mình tính ba vé Standard cho phim ấy lúc 19:20 ngày mai tại Dolby, ngân sách 250k chỉ vé.');
  assert.match(quote.reply,/156\.000/);
  assert.equal(quote.sessionContext.visit.conditions.party,3);
  const comparison=await ask('Tính thử cùng giờ đổi sang IMAX có chênh bao nhiêu? Giữ phương án hiện tại.');
  assert.match(comparison.reply,/294\.000/);
  assert.match(comparison.reply,/138\.000/);
  assert.equal(comparison.sessionContext.visit.conditions.consultation.roomType,'Dolby Atmos');
  const edit=await ask('Thêm một vé Standard và tính lại tổng.');
  assert.match(edit.reply,/208\.000/);
  assert.equal(edit.sessionContext.visit.conditions.party,4);
});

test('a standalone expression of excitement and a declared preference are acknowledged',async()=>{
  const ask=conversation({context:selectionContext});
  const feeling=await ask('I feel excited today. I prefer adventures and family stories.');
  assert.match(feeling.reply,/excited|looking forward/i);
  assert.match(feeling.reply,/adventure.*family/i);
  const preference=await ask('Mình thích âm nhạc và tránh phim kinh dị.');
  assert.match(preference.reply,/âm nhạc.*kinh dị/i);
  assert.equal(preference.sessionContext.visit.movieId,null);
});

test('indirect taste and mood statements stay in conversation until the guest actually requests films',async()=>{
  const context={...selectionContext,movies:selectionContext.movies.map((movie,index)=>index===0
    ? {...movie,genre:'Adventure, Family'} : movie)};
  const ask=conversation({context});
  const stress=await ask('Sau buổi họp, thần kinh mình căng như dây đàn.');
  assert.match(stress.reply,/căng thẳng/);
  assert.ok(stress.sessionContext.visit.conversation.viewerTaste.moods.includes('stressed'));
  const taste=await ask('Thể loại mình mê là phiêu lưu, còn phim kinh dị thì xin kiếu.');
  assert.match(taste.reply,/phiêu lưu.*kinh dị/i);
  assert.equal(taste.sessionContext.visit.movieId,null);
  assert.deepEqual(taste.movieCards,[]);
  const films=await ask('Liệt kê phim phiêu lưu có suất ở Dolby ngày kia.');
  assert.equal(films.movieCards.length,2);
  const suggestion=await ask('Giữa các phim vừa nêu, bộ nào hợp tâm trạng mình hơn?');
  assert.match(suggestion.reply,/căng thẳng/i);
  assert.equal(suggestion.sessionContext.visit.movieId,null);
});

test('anticipation and enjoyment inform an English recommendation from the referenced list',async()=>{
  const ask=conversation({context:selectionContext});
  const intro=await ask('I’m looking forward to a film. I enjoy adventure stories.');
  assert.match(intro.reply,/looking forward.*adventure/i);
  assert.equal(intro.sessionContext.visit.movieId,null);
  await ask('Show me adventure films playing the day after tomorrow.');
  const suggestion=await ask('Of the listed films, which would you pick for me?');
  assert.match(suggestion.reply,/your interest in adventure/i);
});

test('a mixed primary estimate and a tier-specific increment use both database tariffs',async()=>{
  const ask=conversation();
  const first=await ask('Tính vé Mùa Trăng Biển ở Dolby vào 19:20 ngày mai. Nhóm ba khách gồm hai ghế thường và một VIP, ngân sách 300k chỉ tính vé.');
  assert.match(first.reply,/177\.000/);
  assert.deepEqual(first.sessionContext.visit.conditions.consultation.seatTiers,{STANDARD:2,VIP:1});
  const edit=await ask('Thêm một vé thường vào nhóm, giữ hạng vé của mọi người. Báo lại tổng tiền.');
  assert.match(edit.reply,/229\.000/);
  assert.deepEqual(edit.sessionContext.visit.conditions.consultation.seatTiers,{STANDARD:3,VIP:1});
  const testPrice=await ask('Giả sử đổi hết sang hạng thường thì tổng thế nào? Chỉ so giá.');
  assert.match(testPrice.reply,/208\.000/);
  assert.deepEqual(testPrice.sessionContext.visit.conditions.consultation.seatTiers,{STANDARD:3,VIP:1});
});

test('the nearest displayed screening can be referenced by its actual time on the next date',async()=>{
  const ask=conversation();
  await ask('Liệt kê lịch chiếu Mùa Trăng Biển phòng Dolby ngày mai từ 16:00 đến 21:00.');
  const nearest=await ask('Đi xe đến khoảng 18:35. Trong danh sách đó, giờ nào ít lệch nhất và lệch mấy phút?');
  assert.match(nearest.reply,/19:20/);
  assert.match(nearest.reply,/45 phút/);
  assert.equal(nearest.sessionContext.visitInquiry?.showtimeId,'evening');
  const next=await ask('Ở ngày kia, cùng phòng và bộ đó có giờ đúng bằng suất vừa xem không?');
  assert.match(next.reply,/19:20/);
  assert.match(next.reply,/2026-08-06/);
  assert.doesNotMatch(next.reply,/Đường Qua Mây/);
});

test('named bundles and replacement of a standalone line stay in one concession estimate',async()=>{
  const ask=conversation();
  const first=await ask('Bỏ phần vé qua một bên, tính giúp 2 Combo Hai Bạn và tổng số món kèm theo.');
  assert.match(first.reply,/232\.000/);
  assert.deepEqual(first.sessionContext.concessionDraft,[{id:'duo',quantity:2}]);
  const addition=await ask('Thêm 1 bắp lẻ, giữ phần trong combo.');
  assert.match(addition.reply,/265\.000/);
  const replacement=await ask('Đổi món bắp lẻ sang một nước lẻ, báo giá giỏ.');
  assert.match(replacement.reply,/256\.000/);
  assert.deepEqual(replacement.sessionContext.concessionDraft,[{id:'duo',quantity:2},{id:'soda',quantity:1}]);
});

test('an explicit conditional room change only commits an affordable verified screening',async()=>{
  const ask=conversation();
  await ask('Tính phương án Mùa Trăng Biển lúc 19:20 ngày mai ở Dolby, ba vé thường, quỹ vé 250k.');
  const denied=await ask('Chuyển thật sang IMAX nếu tổng không vượt ngân sách. Nếu vượt, giữ phòng đang chọn.');
  assert.match(denied.reply,/294\.000/);
  assert.match(denied.reply,/44\.000/);
  assert.equal(denied.sessionContext.visit.conditions.consultation.showtimeId,'evening');
  const askAgain=conversation();
  await askAgain('Tính ba vé thường cho Mùa Trăng Biển lúc 19:20 ngày mai ở Dolby, quỹ 350k chỉ tiền vé.');
  const allowed=await askAgain('Chuyển thật sang IMAX nếu tổng không vượt ngân sách.');
  assert.match(allowed.reply,/294\.000/);
  assert.equal(allowed.sessionContext.visit.confirmedScreening?.showtimeId,'imax');
});

test('a public own-ticket navigation question and a bilingual recap do not become new searches',async()=>{
  const ask=conversation();
  const guide=await ask('Where do I find the tickets I bought on my own account, and do I sign in first?');
  assert.match(guide.reply,/My Tickets/);
  assert.match(guide.reply,/sign in/i);
  await ask('Cho hai người tham khảo suất Mùa Trăng Biển Dolby 19:20 ngày mai.');
  const recap=await ask('Quay lại kế hoạch lúc nãy. Reply in English: remind me which movie, room, time and group size we had.');
  assert.match(recap.reply,/Mùa Trăng Biển/);
  assert.match(recap.reply,/19:20/);
  assert.match(recap.reply,/2 people/);
  assert.equal(recap.sessionContext.visit.conditions.consultation.time.exactTime,'19:20');
});

test('a chat booking capability question and another guest’s assigned seat stay out of the catalogue',async()=>{
  const ask=conversation();
  const guide=await ask('Before coordinating the group, what could you look up for us, and should I book tickets in this chat?');
  assert.match(guide.reply,/booking page/);
  assert.match(guide.reply,/showtimes/);
  assert.equal(guide.movieCards.length,0);
  const refusal=await ask('A person on my team was there last night. Could you confirm their assigned seat?');
  assert.match(refusal.reply,/only help look up tickets for a verified account/i);
  assert.equal(refusal.movieCards.length,0);
});

test('a request for one suitable title and a guardian follow-up honor the requested scope',async()=>{
  const ask=conversation();
  const recommendation=await ask('Ngày mai chọn cho bé 8 tuổi duy nhất một phim phiêu lưu có suất, tránh kinh dị.');
  assert.match(recommendation.reply,/Mùa Trăng Biển/);
  assert.doesNotMatch(recommendation.reply,/Đường Qua Mây/);
  const rating=await ask('Với Biển Đêm Xa, trẻ 8 tuổi ngồi cùng bố mẹ thì được không?');
  assert.match(rating.reply,/T16/);
  assert.match(rating.reply,/kể cả khi đi cùng phụ huynh/);
});

test('room experience comparison does not become a schedule for the previously named movie',async()=>{
  const ask=conversation();
  await ask('Mùa Trăng Biển còn những suất nào ở Dolby ngày mai?');
  const compared=await ask('Mình coi trọng lời thoại. So giữa Dolby với IMAX và Gold Class thì nên chọn bên nào?');
  assert.equal(compared.intent,'ROOM_INFO');
  assert.match(compared.reply,/Dolby Atmos[\s\S]*IMAX Laser[\s\S]*Gold Class/);
  assert.equal(compared.movieCards.length,0);
});

test('a count request targets the actual tier and screening independently of the saved group size',async()=>{
  const ask=conversation();
  await ask('Tính cho ba người vé Mùa Trăng Biển phòng Dolby 19:20 ngày mai, ngân sách 240k.');
  const count=await ask('Ở suất vừa nhắc còn bao nhiêu ghế VIP?');
  assert.match(count.reply,/6 ghế/);
  assert.equal(count.sessionContext.visit.conditions.consultation.party,3);
  assert.equal(count.seatSuggestion??null,null);
});

test('a named concession order survives a substitution with a relative qualifier and a recap',async()=>{
  const ask=conversation();
  const first=await ask('Dự tính riêng phần đồ uống và thức ăn cho hai Combo Hai Bạn, mỗi loại tổng bao nhiêu?');
  assert.match(first.reply,/232\.000/);
  await ask('Thêm một bắp lẻ nhưng để nguyên phần có sẵn.');
  const changed=await ask('Đổi bắp lẻ mới thêm thành một ly nước ngọt nhé.');
  assert.match(changed.reply,/256\.000/);
  const recap=await ask('Đọc lại giỏ bắp nước giúp mình và cho biết tổng tiền.');
  assert.match(recap.reply,/256\.000/);
  assert.deepEqual(recap.sessionContext.concessionDraft,[{id:'duo',quantity:2},{id:'soda',quantity:1}]);
  const reduction=await ask('Bớt một Combo Hai Bạn, còn lại giữ như cũ.');
  assert.match(reduction.reply,/140\.000/);
  assert.deepEqual(reduction.sessionContext.concessionDraft,[{id:'duo',quantity:1},{id:'soda',quantity:1}]);
});

test('a follow-up sentence after a film choice supplies the schedule filters', async () => {
  const result = await conversation({context:selectionContext})('I choose Sea Moon. Show me Dolby tomorrow.');
  assert.equal(result.sessionContext.visit.movieId, '000000000000000000000381', result.reply);
  assert.equal(result.sessionContext.visit.conditions.room, 'Dolby Atmos');
  assert.equal(result.sessionContext.visit.conditions.date.dateKey, '2026-08-05');
  const explicitDate = await conversation({context:selectionContext})('Chọn Sea Moon. Cho mình xem lịch Dolby ngày 05/08/2026.');
  assert.equal(explicitDate.sessionContext.visit.conditions.date.dateKey, '2026-08-05', explicitDate.reply);
});

test('a reminder of the visit after a policy question preserves the quote', async () => {
  const ask = conversation({context:selectionContext});
  await ask('Chọn Sea Moon ngày mai phòng Dolby.');
  await ask('Tính 3 vé Standard lúc 19:20 với ngân sách 300 nghìn chỉ tính vé.');
  await ask('Chọn ghế trên sơ đồ có giữ chỗ không?');
  const result = await ask('Quay lại phương án lúc nãy. Nhắc lại phim, phòng, giờ, số vé và ngân sách.');
  assert.match(result.reply, /Mùa Trăng Biển/);
  assert.match(result.reply, /19:20/);
  assert.match(result.reply, /Dolby/);
  assert.match(result.reply, /300[.,]000/);
  assert.equal(result.sessionContext.visit.conditions.party, 3);
});

test('an atmosphere change does not negate the positive film request', async () => {
  const { fallbackMoviePreferences, requestedMovieGenres } = await import('../src/services/ai/moviePreferences.js');
  const question = 'Tôi muốn đổi không khí bằng phim hoạt hình, tránh thể loại kinh dị. Có gì xem?';
  assert.deepEqual(requestedMovieGenres(question), ['animation']);
  assert.ok(!fallbackMoviePreferences(question).some(pref => pref.key === 'animation' && pref.direction === 'avoid'));
  assert.ok(fallbackMoviePreferences(question).some(pref => pref.key === 'horror' && pref.direction === 'avoid'));
});

test('a film switch with a clock keeps the group terms and recap survives an intervening policy question', async () => {
  const ask = conversation({context:selectionContext});
  const start = await ask('Chốt phim Sea Moon, suất 16:50 phòng Dolby ngày 05/08/2026.');
  assert.equal(start.sessionContext.visit.movieId, '000000000000000000000381', start.reply);
  assert.equal(start.sessionContext.visit.conditions.time.exactTime, '16:50');
  await ask('Tính 3 vé VIP PRIME ngân sách 390 nghìn chỉ tính vé.');
  const change = await ask('Đổi sang Cloud Road suất 19:20 ngày 06/08/2026. Giữ các điều kiện khác.');
  assert.equal(change.sessionContext.visit.movieId, '000000000000000000000382', change.reply);
  assert.equal(change.sessionContext.visit.conditions.time.exactTime, '19:20');
  assert.equal(change.sessionContext.visit.conditions.party, 3);
  assert.equal(change.sessionContext.visit.conditions.budget, 390000);
  assert.equal(change.sessionContext.visit.conditions.tier.value, 'VIP');
  const policy = await ask('À, bấm vào ghế thì có giữ được chỗ luôn không?');
  assert.match(policy.reply, /chưa giữ chỗ/);
  const recap = await ask('Quay lại phương án lúc nãy, đọc lại phim, giờ, phòng, hạng ghế, số vé và ngân sách nhé.');
  for (const item of [/Đường Qua Mây/, /19:20/, /Dolby/, /VIP/, /3 người/, /390.000/]) assert.match(recap.reply, item);
});

test('a room price ranking uses the actual tier prices without changing the visit', async () => {
  const ask = conversation({context:selectionContext});
  await ask('Chọn Sea Moon. Xem lịch Dolby ngày 05/08/2026.');
  await ask('Tính 3 vé VIP PRIME lúc 19:20, tối đa 330 nghìn.');
  const comparison = await ask('Xét riêng tiền vé thì loại phòng nào ít tốn nhất cho phương án đó?');
  assert.match(comparison.reply, /Dolby Atmos.*73.000/);
  assert.match(comparison.reply, /IMAX Laser.*119.000/);
  assert.match(comparison.reply, /219.000/);
  assert.equal(comparison.sessionContext.visit.conditions.party, 3);
  assert.equal(comparison.sessionContext.visit.conditions.room, 'Dolby Atmos');
  const allRooms = {...selectionContext, movies:selectionContext.movies.map((movie,index)=>index ? movie :
    {...movie,showtimes:[...movie.showtimes,{...slot('st_gold','2026-08-05','19:20','Gold Class',123000),
      startTime:'2026-08-05T19:20:00+07:00'}]})};
  const conditional = await conversation({context:allRooms})('Trong IMAX, Dolby và Gold, loại phòng nào có vé thấp nhất nếu mua hạng PRIME?');
  for (const row of [/Dolby Atmos.*73.000/, /IMAX Laser.*119.000/, /Gold Class.*144.000/]) assert.match(conditional.reply,row);
});

test('a scoped ticket request quotes the group and a separate seat count leaves that visit intact', async () => {
  const ask = conversation({context:selectionContext});
  await ask('Chọn Sea Moon suất 19:20 phòng Dolby ngày 05/08/2026.');
  const quote = await ask('Ba vé VIP PRIME, gom được 390 nghìn. Tính tiền và cho biết còn dư bao nhiêu.');
  assert.match(quote.reply, /219.000/);
  assert.match(quote.reply, /171.000/);
  const peek = await ask('Tra độc lập số ghế còn trống của Cloud Road lúc 19:20 ngày 06/08/2026 phòng Dolby. Giữ nguyên phương án.');
  assert.match(peek.reply, /Đường Qua Mây.*12 ghế/);
  assert.equal(peek.sessionContext.visit.movieId, '000000000000000000000381');
  const tier = await ask('Cùng suất đó, còn bao nhiêu ghế VIP PRIME?');
  assert.match(tier.reply, /Đường Qua Mây.*6 ghế/);
  assert.deepEqual(tier.sessionContext.visit.confirmedScreening, quote.sessionContext.visit.confirmedScreening);
});

test('a sold-out or over-budget revision preserves the confirmed screening', async () => {
  const makeContext = soldOut => ({
    ...selectionContext,
    movies: selectionContext.movies.map((movie,index)=>index!==1 ? movie : {
      ...movie,
      showtimes: [...movie.showtimes.map(showtime=>soldOut ? {...showtime,bookingLink:null,availableSeats:0,
        rawSeats:showtime.rawSeats.map(seat=>({...seat,status:'BOOKED'}))} : {...showtime,priceVip:210000}),
        {...slot('later-alternative','2026-08-06','21:00'),startTime:'2026-08-06T21:00:00+07:00'}],
    }),
  });
  for (const soldOut of [true,false]) {
    const ask=conversation({context:makeContext(soldOut)});
    await ask('Chọn Sea Moon suất 19:20 phòng Dolby ngày 05/08/2026.');
    const quote=await ask('Báo giá 3 vé VIP, ngân sách tối đa 390 nghìn.');
    const revised=await ask('Đổi sang Cloud Road suất 19:20 ngày 06/08/2026. Giữ các điều kiện khác.');
    assert.match(revised.reply,soldOut ? /hết ghế/ : /vượt ngân sách/);
    assert.match(revised.reply,/21:00.*219.000/);
    assert.equal(revised.sessionContext.visit.movieId, '000000000000000000000381');
    assert.equal(revised.sessionContext.visit.confirmedScreening.showtimeId, quote.sessionContext.visit.confirmedScreening.showtimeId);
    assert.equal(revised.sessionContext.visit.conditions.pendingScreening.movieId, '000000000000000000000382');
  }
});

test('time browsing, tier quotes and film changes keep the visit without choosing a room', async () => {
  const ask=conversation({context:selectionContext});
  await ask('Mai có suất 16h không?');
  const correction=await ask('Mình chưa chọn phim mà.');
  assert.equal(correction.sessionContext.visit.movieId,null);
  await ask('Mình chọn Trăng.');
  const evening=await ask('Thế suất 19:20 đi.');
  assert.equal(evening.sessionContext.visit.movieId,'000000000000000000000381');
  assert.equal(evening.sessionContext.visit.confirmedScreening,null);
  const other=await ask('Thế còn lại những suất nào?');
  assert.match(other.reply,/16:50/);
  assert.doesNotMatch(other.reply,/19:20/);
  await ask('Thế suất 19:20 thì sao?');
  await ask('Mình đi 2 người, muốn ngồi cạnh nhau.');
  const tier=await ask('Thế chọn ghế PRIME thì bao nhiêu tiền?');
  assert.match(tier.reply,/VIP PRIME/);
  assert.match(tier.reply,/146.000/);
  const funds=await ask('Mình có tổng cộng 130k, đủ không?');
  assert.match(funds.reply,/thiếu 16.000/);
  assert.ok(!funds.sessionContext.visit.conditions.room);
});
