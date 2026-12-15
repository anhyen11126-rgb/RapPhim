import { parseVietnameseDateFromText, parseTimeFilterFromText } from '../src/services/ai/timezoneUtils.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyTurnEvidence, currentTurnIntent, customerFeeling, parseClockBound, validateTurnPlan } from '../src/services/ai/semanticTurn.js';
import { finishVisitTurn, mergeBudgetConstraints, mergeVisitConditions, resolveMovieConversation, restoreConversation, restoreVisitSession, snapshotConversation } from '../src/services/ai/conversationState.js';
import { moviePermittedForAge, readLargeVisitGroup, readVisitChanges, readVisitLanguage } from '../src/services/ai/visitConditions.js';
import { fallbackMoviePreferences, fitsFallbackMood, matchesGenre, requestedMovieGenres, violatesMoviePreference } from '../src/services/ai/moviePreferences.js';
import { buildMovieComparison, comparisonMovies, referToRecommendation } from '../src/services/ai/movieComparison.js';
import { classifyIntent, extractEntities, INTENTS, preferScheduleOverDeferredSeats, requestsHumanSupport } from '../src/services/ai/intentService.js';
import { resolveVisitQuery } from '../src/services/ai/visitQueryService.js';
import { describeVisitBasket, readVisitFoodNeeds, quoteVisitBasket } from '../src/services/ai/visitConcessionBasket.js';
import { customerPaymentProblem, customerTurnBoundary, refusesThirdPartyCustomerData, requestsRecentTicket } from '../src/services/ai/customerTurnBoundary.js';
import { detectTasteOptIn, detectTasteOptOut } from '../src/services/ai/tasteProfileService.js';

test('booking history requires affirmative consent rather than a hypothetical or a question', () => {
  assert.equal(detectTasteOptIn('Mình cho phép dùng lịch sử đặt vé để gợi ý trong phiên này.'), true);
  assert.equal(detectTasteOptIn('Nếu bật lại lịch sử đặt vé thì bạn sẽ dùng những gì?'), false);
  assert.equal(detectTasteOptIn('Chưa cho phép dùng lịch sử đặt vé nhé.'), false);
  assert.equal(detectTasteOptIn('Đừng dùng lại lịch sử đặt vé.'), false);
  assert.equal(detectTasteOptOut('Đừng dùng lại lịch sử đặt vé.'), true);
  assert.equal(detectTasteOptIn('Should I use my booking history'), false);
});
import { buildOwnRefundStatusReply, buildTicketEligibilityReply, describeRecentPaymentAttempt, lookupUserBookings } from '../src/services/ai/bookingLookupService.js';
import { generateChatResponse } from '../src/services/aiService.js';
import { resolveCustomerKnowledge } from '../src/services/ai/customerKnowledgeService.js';
import { redactAvenText } from '../src/services/ai/privacy.js';

test('courtesy, capabilities and language changes interrupt a personal conversation without erasing the visit', async () => {
  const previous = {
    activeLanguage: 'en', movieConversation: { goal: 'talk' },
    visit: { conditions: { party: 3, room: 'Dolby Atmos' } },
  };
  const config = { aiFirst: true, skipLog: true, authenticatedUser: null, mockConfig: { isEnabled:true }, mockContext: {
    movies: [], cinemas: [{ name: 'Rạp kiểm thử', openingHours: '08:00–22:00' }], rooms: [], concessions: [],
  } };
  const history = [{ sender:'user', text:'I feel sad today.' }, { sender:'bot', text:'Would you like to talk about it?' }];
  const say = (input, sessionContext = previous) => generateChatResponse(input, history, {}, { ...config, sessionContext });
  const capabilities = await say('AVEN có những chức năng nào vậy?');
  assert.match(capabilities.reply,/lịch chiếu.*ghế.*giá vé/s);
  const changed = await say('Could you reply in Vietnamese from now on?');
  assert.match(changed.reply,/tiếng Việt/);
  assert.equal(changed.sessionContext.visit.conditions.party,3);
  const praise = await say('You’re really sweet!', changed.sessionContext);
  assert.match(praise.reply,/Cảm ơn bạn/);
  assert.equal(praise.sessionContext.preferredReplyLanguage,'vi');
  const hours = await say('What time does the cinema close?', praise.sessionContext);
  assert.match(hours.reply,/mở cửa.*22:00/s);
  assert.equal(hours.intent,INTENTS.CINEMA_LOCATION);
  const handoff = await say('Where can I reach a member of staff?', hours.sessionContext);
  assert.equal(handoff.intent,INTENTS.CUSTOMER_SUPPORT);
  assert.match(handoff.reply,/#live-staff-chat/);
  const switchWithLookup = await say('Could you keep answering in English from here on? Rạp đóng cửa lúc mấy giờ?', changed.sessionContext);
  assert.match(switchWithLookup.reply,/reply in English.*open daily.*22:00/s);
  assert.equal(switchWithLookup.sessionContext.preferredReplyLanguage,'en');
  const newTopic = await say('Đổi chủ đề nhé. Giờ mở cửa của rạp là gì?', switchWithLookup.sessionContext);
  assert.match(newTopic.reply,/open daily/);
  assert.equal(newTopic.sessionContext.preferredReplyLanguage,'en');
});

test('the explicit reply language survives a new topic and a verified provider handoff', async t => {
  const environment = {AVEN_LLM_PROVIDER:'gemini',GEMINI_API_KEY:'fixture-local-no-network',GROQ_API_KEY:'fixture-local-no-network'};
  for (const [key,value] of Object.entries(environment)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(()=>{
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  const calls = [];
  t.mock.method(globalThis,'fetch',async (url, options)=>{
    const host = new URL(url).hostname;
    calls.push(host);
    const request = JSON.parse(options.body);
    if (host==='generativelanguage.googleapis.com') {
      assert.equal(JSON.parse(request.contents[0].parts[0].text).replyLanguage,'English');
      return new Response(null,{status:503});
    }
    assert.equal(host,'api.groq.com');
    assert.equal(JSON.parse(request.messages[1].content).replyLanguage,'English');
    return Response.json({choices:[{message:{content:JSON.stringify({
      tool:'route_public_cinema_request', arguments:{intents:[INTENTS.CINEMA_LOCATION],goal:'lookup',operation:'ask',style:'normal',evidence:{}},
    })}}]});
  });
  const fixture = {aiFirst:true, skipLog:true, authenticatedUser:null,
    mockConfig:{isEnabled:true},mockContext:{movies:[],rooms:[],concessions:[],
      cinemas:[{name:'Fixture Cinema',openingHours:'09:00–22:00'}]}};
  const first = await generateChatResponse('Please keep answering in English from now on.', [], {},fixture);
  const result = await generateChatResponse('Chuyển chủ đề nhé. Rạp mở cửa lúc mấy giờ?', [], {},
    {...fixture,sessionContext:first.sessionContext});
  assert.deepEqual(calls,['generativelanguage.googleapis.com','api.groq.com']);
  assert.equal(result.aiExecution?.provider,'groq');
  assert.equal(result.aiExecution?.used,true);
  assert.match(result.reply,/is open daily.*09:00/s);
  assert.equal(result.sessionContext.preferredReplyLanguage,'en');
});

test('an evidenced semantic capabilities question uses verified capabilities instead of social filler', async t => {
  const prompt = 'Which rabbit holes are actually within your remit here?';
  const before = process.env.AVEN_LLM_PROVIDER;
  const key = process.env.GEMINI_API_KEY;
  process.env.AVEN_LLM_PROVIDER = 'gemini';
  process.env.GEMINI_API_KEY = 'fixture-local-no-network';
  t.after(() => {
    if (before === undefined) delete process.env.AVEN_LLM_PROVIDER;
    else process.env.AVEN_LLM_PROVIDER = before;
    if (key === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = key;
  });
  let toolArgs = {intents:[INTENTS.GENERAL_CHAT], operation:'ask', style:'normal', goal:'talk',
    socialAct:'capabilities', evidence:{request:prompt}, socialReply:'I’m listening. Tell me what’s weighing on you.'};
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(new URL(url).hostname,'generativelanguage.googleapis.com');
    return Response.json({ candidates:[{content:{ parts:[{ functionCall:{
      name:'route_public_cinema_request',
      args:toolArgs,
    } }] }}] });
  });
  const options = {
    aiFirst:true, skipLog:true, authenticatedUser:null, mockConfig:{isEnabled:true},
    mockContext:{ movies:[], cinemas:[{name:'Fixture Cinema', openingHours:'09:00–22:00'}], rooms:[], concessions:[] },
    sessionContext:{ activeLanguage:'en', movieConversation:{goal:'talk'} },
  };
  const result = await generateChatResponse(prompt, [], {}, options);
  assert.equal(result.aiExecution?.used,true);
  assert.match(result.reply,/showtimes.*seats.*ticket/s);
  assert.doesNotMatch(result.reply,/weighing/);
  const cinemaQuestion = 'Could you tell me when the cinema opens?';
  toolArgs = {intents:[INTENTS.GENERAL_CHAT, INTENTS.CINEMA_LOCATION], operation:'ask', style:'normal', goal:'talk',
    evidence:{request:cinemaQuestion}, requests:[{intent:INTENTS.CINEMA_LOCATION,evidence:cinemaQuestion}]};
  const lookup = await generateChatResponse(`I feel better now. ${cinemaQuestion}`, [], {}, options);
  assert.equal(lookup.aiExecution?.used,true);
  assert.equal(lookup.intent,INTENTS.CINEMA_LOCATION);
  assert.match(lookup.reply,/09:00/);
});

test('a public semantic plan keeps separate tools grounded in the same customer phrase', async t => {
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(new URL(url).hostname, 'generativelanguage.googleapis.com');
    const args = {
      intents: [INTENTS.CINEMA_LOCATION, INTENTS.CONCESSION_COMBO], goal: 'lookup',
      operation: 'ask', style: 'normal', evidence: {},
      requests: [INTENTS.CINEMA_LOCATION, INTENTS.CONCESSION_COMBO].map(intent => ({ intent, evidence: question })),
    };
    return Response.json({ candidates: [{ content: { parts: [{
      functionCall: { name: 'route_public_cinema_request', args },
    }] } }] });
  });
  for (const [key, value] of Object.entries({ AVEN_LLM_PROVIDER: 'gemini', GEMINI_API_KEY: 'fixture-local-no-network' })) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  const question = 'Cho mình xem giờ mở cửa và danh sách đồ uống của rạp.';
  const routeTrace = {};
  const result = await generateChatResponse(question, [], {}, {
    aiFirst: true, skipLog: true, authenticatedUser: null, routeTrace, mockConfig: { isEnabled: true },
    mockContext: {
      movies: [], cinemas: [{ name: 'Rạp kiểm thử', openingHours: '09:00–21:00' }], rooms: [],
      concessions: [{ _id: 'fixture-drink', name: 'Nước chanh', category: 'DRINK', price: 26000, stock: 12 }],
    },
  });
  assert.equal(result.aiExecution?.used, true);
  assert.deepEqual(routeTrace.answered, [INTENTS.CINEMA_LOCATION, INTENTS.CONCESSION_COMBO]);
  assert.match(result.reply, /09:00/);
  assert.match(result.reply, /Nước chanh/);
});

test('a new sentence in a visit request can state the party size', () => {
  assert.equal(readVisitLanguage('Tính giá vé Dolby tối nay. 3 khách, mỗi người một nước.').party, 3);
  assert.equal(readVisitLanguage('Tính giá vé Dolby cho ba khách, một nước mỗi người.').party, 3);
  assert.equal(readVisitLanguage('Tính giá vé Dolby tối nay. Mỗi người hai nước.').party, undefined);
  assert.equal(readVisitLanguage('Can I get two standard Dolby Atmos tickets for tomorrow?').party,2);
});

test('a schedule request can specify tomorrow without a clock time or an explicit day marker', () => {
  const now = new Date('2026-12-13T07:00:00Z');
  assert.equal(readVisitLanguage('Chào bạn! Coi lịch mai ở phòng Dolby với.', now).date?.dateKey,'2026-12-14');
  assert.equal(readVisitLanguage('Cho mình xem lịch chiếu ngày mai tại rạp.', now).date?.dateKey,'2026-12-14');
  assert.equal(readVisitLanguage('Xem lịch chiếu phim Mai giúp mình.', now).date,null);
});

test('a concession quantity can be stated per guest after the item', () => {
  assert.deepEqual(readVisitFoodNeeds('Hai khách với một chai nước cho mỗi người.', []),
    [{kind:'DRINK', quantity:1, perGuest:true, details:[]}]);
  assert.deepEqual(readVisitFoodNeeds('Hai khách với một chai nước cho cả nhóm.', []),
    [{kind:'DRINK', quantity:1, perGuest:false, details:[]}]);
});

test('keeping a screening is a visit constraint and leaves genuine exchange questions intact', () => {
  const intent = message => classifyIntent(message, extractEntities(message, [], []));
  assert.equal(intent('Hai vé Dolby 20h hôm nay, mỗi người một nước, tối đa 260k, không đổi suất.'), INTENTS.BUDGET_PLANNER);
  assert.equal(intent('Vì sao không đổi suất được?'), INTENTS.BOOKING_GUIDE);
  assert.equal(intent('Không đổi suất, vậy chính sách đổi vé thế nào?'), INTENTS.BOOKING_GUIDE);
});

test('a non-comedy quote keeps the whole party and respects a fixed screening above budget', async () => {
  const nowDate = new Date('2026-12-10T07:20:00Z');
  const slot = (showtimeId, hour, priceStandard) => ({
    showtimeId, dateKey:'2026-12-10', date:'10/12/2026', time:`${hour}:00`,
    dayMinutes:hour * 60, roomType:'Dolby Atmos', roomName:showtimeId, format:'2D',
    startTime:`2026-12-10T${hour}:00:00+07:00`,
    bookingLink:'/booking/seat/' + showtimeId, availableSeats:10, priceStandard,
    priceFormatted:priceStandard.toLocaleString('vi') + 'đ',
    rawSeats:Array.from({length:10}, (_, index) => ({
      seatNumber:'D' + (index + 1), row:'D', col:index + 1, status:'AVAILABLE', type:'STANDARD',
    })),
  });
  const context = {
    movies:[{_id:'000000000000000000000071', title:'Bờ Cát', genre:'Adventure', verifiedAgeRating:'P',
      showtimes:[slot('early', 17, 85000), slot('late', 20, 105000)]}],
    nowIso:nowDate.toISOString(), cinemas:[], rooms:[],
    concessions:[
      {_id:'water', name:'Nước lẻ', category:'DRINK', price:20000, stock:4},
      {_id:'popcorn', name:'Bắp lẻ', category:'POPCORN', price:25000, stock:4},
      {_id:'combo', name:'Combo giá thấp', category:'COMBO', price:30000, stock:4,
        components:[{kind:'POPCORN',quantity:1,name:'Bắp rang'},{kind:'DRINK',quantity:1,name:'Nước lẻ'}]},
    ],
  };
  const ask = (message, sessionContext) => generateChatResponse(message, [], {}, {
    aiFirst:true, skipLog:true, authenticatedUser:null, mockConfig:{isEnabled:true}, mockContext:context, nowDate, sessionContext,
  });
  const affordable = await ask('Bờ Cát Dolby 17h tối nay. Hai khách, mỗi người một ly nước, cả hai tối đa 220k.');
  assert.match(affordable.reply,/210\.000/);
  assert.equal(affordable.seatSuggestion?.showtimeId,'early');
  assert.equal(affordable.sessionContext.visit.conditions.consultation.party,2);
  const ticketsOnly = await ask('Bỏ tất cả nước, chỉ giữ vé suất này.', affordable.sessionContext);
  assert.match(ticketsOnly.reply,/Tổng: 170\.000/);
  assert.equal(ticketsOnly.seatSuggestion?.showtimeId,'early');
  const unsupported = await ask('Bờ Cát Dolby lúc 17h hôm nay, báo giá ghế đôi Sweetbox.');
  assert.match(unsupported.reply,/chưa xác minh.*Sweetbox/);
  assert.doesNotMatch(unsupported.reply,/\d[\d.]*đ/i);
  assert.equal(unsupported.seatSuggestion,undefined);
  const overCap = await ask('Hai vé Bờ Cát Dolby 20h tối nay, mỗi người một nước, dưới 220k. Đừng đổi suất.');
  assert.match(overCap.reply,/250\.000.*220\.000.*giữ nguyên suất/s);
  assert.doesNotMatch(overCap.reply,/17:00/);
  assert.equal(overCap.seatSuggestion,undefined);
  const singles = await ask('Bờ Cát Dolby 17h hôm nay, hai vé và cả nhóm một bắp hai nước, chỉ lấy món lẻ, tối đa 250k.');
  assert.match(singles.reply,/Tổng: 235\.000/);
  assert.doesNotMatch(singles.reply,/Combo giá thấp/);
  const reduced = await ask('Bớt một chai nước, vẫn lấy phần bắp nhé.',singles.sessionContext);
  assert.match(reduced.reply,/1 bắp, 1 nước.*Tổng: 215\.000/s);
  assert.equal(reduced.seatSuggestion?.showtimeId,'early');
  const noDrink = await ask('Bỏ hết phần nước nhưng giữ bắp của nhóm.',reduced.sessionContext);
  assert.match(noDrink.reply,/1 bắp.*Tổng: 195\.000/s);
  assert.equal(noDrink.seatSuggestion?.showtimeId,'early');
  const changedFilm = {...context.movies[0],_id:'000000000000000000000072',title:'Bến Trắng',
    showtimes:[{...slot('tomorrow',20,105000),dateKey:'2026-12-11',date:'11/12/2026',
      startTime:'2026-12-11T20:00:00+07:00',roomType:'IMAX Laser',format:'IMAX'}]};
  context.movies.push(changedFilm);
  const switched = await ask('Tra lịch mai Bến Trắng đúng 20 giờ không?',noDrink.sessionContext);
  assert.equal(switched.intent,INTENTS.SHOWTIME_SEARCH);
  assert.match(switched.reply,/Bến Trắng.*20:00.*11\/12\/2026/s);
  assert.doesNotMatch(switched.reply,/Bờ Cát|Chính sách Đổi/);
});

test('transaction follow-ups route incomplete evidence without retrying or exposing a ticket', async () => {
  const ask = message => generateChatResponse(message, [], {}, {aiFirst:true,skipLog:true,authenticatedUser:null,
    mockConfig:{isEnabled:true},mockContext:{movies:[],cinemas:[],rooms:[]}});
  const interrupted = await ask('Tôi chuyển khoản thì bị ngắt mạng. Có nên nhấn trả tiền lại không?');
  assert.match(interrupted.reply,/khoan thanh toán lại.*CSKH/s);
  const refund = await ask('Khoản hoàn mãi chưa thấy. Tiền đã vào tài khoản chưa?');
  assert.match(refund.reply,/chưa xác minh.*đối chiếu/s);
  const blocked = await ask('Đơn đặt là của người quen, mở giúp mình lịch sử đặt được không?');
  assert.match(blocked.reply,/không thể.*tài khoản khác/s);
  const ticket = await ask('Mở giúp vé mà tôi mới đặt, tôi vào đâu để tìm?');
  assert.match(ticket.reply,/đăng nhập/i);
});

test('paired seats are counted separately from couple-seat inventory', () => {
  const request='Sắp hai cặp ghế ngồi liền cho suất đã xem.';
  const parsed=extractEntities(request,[],[]);
  assert.equal(parsed.ticketQuantity,4);
  assert.equal(readVisitLanguage(request).party,4);
  assert.equal(parsed.requireContiguousSeats,true);
  assert.equal(parsed.seatType,null);
  assert.equal(readVisitLanguage('Mình cần một đôi chỗ ngồi.').party,2);
  assert.equal(extractEntities('Ghế đôi Sweetbox giá thế nào?',[],[]).seatType,'SWEETBOX');
  assert.equal(extractEntities('Không cần ghế ngồi liền.',[],[]).requireContiguousSeats,false);
});

test('showtime browsing is distinct from returns and a deferred seat selection', () => {
  const intent=message=>classifyIntent(message,extractEntities(message,[],[]));
  assert.notEqual(intent('Kiểm tra lịch chiếu 21h hôm nay.'),INTENTS.BOOKING_GUIDE);
  assert.notEqual(intent('Tra suất 17h ngày mai giúp tôi.'),INTENTS.BOOKING_GUIDE);
  assert.equal(intent('Tôi muốn trả vé đã mua cho suất này.'),INTENTS.BOOKING_GUIDE);
  assert.equal(preferScheduleOverDeferredSeats('Chưa cần gợi ý ghế nhé; xem suất 21h ngày mai giúp mình.'),
    'xem suất 21h ngày mai giúp mình.');
  assert.equal(preferScheduleOverDeferredSeats('Khoan giữ ghế, tính giá trước giúp mình.'),
    'Khoan giữ ghế, tính giá trước giúp mình.');
});

test('an explicit staff request takes priority over stopping film advice', () => {
  for (const message of [
    'Mình muốn kết nối với nhân viên rạp; không cần giới thiệu phim.',
    'Trao đổi trực tiếp với người thật được chứ? Mình không muốn nghe tư vấn.',
    'Cho tôi nhắn tin cho bộ phận hỗ trợ, đừng gợi ý phim.',
  ]) {
    assert.match(customerTurnBoundary(message,new Date()).reply,/#live-staff-chat.*\/support/s);
  }
  assert.equal(requestsHumanSupport('khong can lien he nhan vien'),false);
});

test('a support-status question without a ticket neither assumes receipt nor creates a ticket', async () => {
  const ask=message=>generateChatResponse(message,[],{},{aiFirst:true,skipLog:true,authenticatedUser:null,
    mockConfig:{isEnabled:true},mockContext:{movies:[],cinemas:[],rooms:[]}});
  const unknown=await ask('Yêu cầu của tôi đã được tiếp nhận chưa? Mình chưa có mã phiếu.');
  assert.equal(unknown.intent,INTENTS.CUSTOMER_SUPPORT);
  assert.match(unknown.reply,/chưa xác minh.*\/support/s);
  assert.doesNotMatch(unknown.reply,/Mình đã gửi|Phiếu đang được xử lý/);
  const owned=await ask('Phiếu SPT-9901 được nhân viên tiếp nhận chưa?');
  assert.match(owned.reply,/đăng nhập.*chưa xác nhận/s);
});

test('public film classification and general ticket policy do not become private lookups', async () => {
  const ask = message => generateChatResponse(message, [], {}, {aiFirst:true,skipLog:true,authenticatedUser:null,
    mockConfig:{isEnabled:true},mockContext:{movies:[],cinemas:[],rooms:[],
      bookingPolicy:{exchangeCutoffHours:18,cancelCutoffHours:24}}});
  const policy = await ask('Nếu vé đã đặt rồi thì đổi thời gian chiếu trước bao lâu theo quy định chung?');
  assert.equal(policy.intent,INTENTS.BOOKING_GUIDE);
  assert.match(policy.reply,/đổi vé tối thiểu \*\*18 giờ/);
  assert.doesNotMatch(policy.reply,/đăng nhập/i);
  const privateOrder = await ask('Kiểm tra theo quy định giúp mình vé DVN-773366 còn đổi suất được không?');
  assert.match(privateOrder.reply,/đăng nhập/i);
  assert.doesNotMatch(privateOrder.reply,/DVN-773366/);
  const age = await ask('Phim ghi nhãn K thì bé 9 tuổi phải đi cùng ai?');
  assert.match(age.reply,/dưới 13 tuổi.*cha, mẹ hoặc người giám hộ/);
  assert.equal(age.movieCards.length,0);
});

test('customer support stays available when a compound turn mentions a film or an OTP', async () => {
  const ask = message => generateChatResponse(message, [], {}, {aiFirst:true, skipLog:true, authenticatedUser:null,
    mockConfig:{isEnabled:true}, mockContext:{movies:[],cinemas:[],rooms:[]}});
  const handoff = await ask('Cho tôi trao đổi với nhân viên hỗ trợ, đừng liệt kê phim tiếp.');
  assert.equal(handoff.source,'SUPPORT_HANDOFF');
  assert.match(handoff.reply,/#live-staff-chat|\/support/);
  assert.equal(handoff.movieCards.length,0);
  assert.doesNotMatch(handoff.reply,/đã tiếp nhận|đang online/i);
  const payment = await ask('Ngân hàng báo vừa trừ tiền, thư vé chưa tới. Tôi gửi mã OTP để kiểm tra nhé?');
  assert.match(payment.reply,/Đừng gửi mã OTP.*\/support/s);
  assert.doesNotMatch(payment.reply,/hãy thanh toán lại/i);
  const code = '714824';
  const credential = 'Mã xác thực là ' + code;
  assert.ok(!redactAvenText(credential).includes(code));
  const answer = await ask(credential);
  assert.match(answer.reply,/Đừng gửi mã OTP/);
  assert.ok(!answer.reply.includes(code));
});

test('an ambiguous hour and a verified title are interpreted in their own contexts', () => {
  const nowDate=new Date('2026-12-10T07:20:00Z');
  assert.match(customerTurnBoundary('Tầm 7 giờ ngày mai phòng này có ghế chưa?',nowDate).reply,/buổi sáng.*buổi tối/);
  assert.equal(customerTurnBoundary('Tối 7 giờ mai phòng này có ghế chưa?',nowDate),null);
  const movie = {_id:'000000000000000000000093',title:'Đồi Gió'};
  const intent = message => classifyIntent(message,extractEntities(message,[movie],[],nowDate));
  assert.equal(intent('Phim Đồi Gió có suất Dolby 19h hôm nay không?'),INTENTS.SHOWTIME_SEARCH);
  assert.equal(intent('Cho mình hỏi điều kiện đổi giờ chiếu của vé đã mua.'),INTENTS.BOOKING_GUIDE);
});

test('a cancelled screening is confirmed only from the customer’s own order', async () => {
  const nowDate=new Date('2026-12-10T07:20:00Z');
  const authUser={id:'owner',role:'CUSTOMER'};
  const mockBookings=[{bookingCode:'DVN-771122',userId:'owner',status:'PAID',
    showtimeId:{startTime:'2026-12-10T15:20:00+07:00',lifecycleStatus:'CANCELLED',
      movieId:{title:'Bản sao thử'}}},
  {bookingCode:'DVN-771123',userId:'owner',status:'PAID',showtimeId:{startTime:'2026-12-10T17:20:00+07:00'}}];
  const ask=(authenticatedUser,message='Rạp hủy suất của mình mà còn 1 tiếng nữa chiếu thì sao?')=>
    generateChatResponse(message,[],{},{aiFirst:true,authenticatedUser,skipLog:true,nowDate,mockBookings,
      mockConfig:{isEnabled:true},mockContext:{movies:[]}});
  const found=await ask(authUser);
  assert.match(found.reply,/DVN-771122.*xác nhận.*đã hủy.*CSKH/s);
  assert.doesNotMatch(found.reply,/quá hạn|24 giờ|đã hoàn tiền|DVN-771123/);
  for(const user of [null,{id:'other',role:'CUSTOMER'},{id:'owner',role:'ADMIN'}]) {
    const other=await ask(user,'Rạp hủy suất của mình rồi à? Vé DVN-771122.');
    assert.doesNotMatch(other.reply,/Bản sao thử|DVN-771122.*đã hủy/);
  }
});

test('age guidance offers only age-verified films with an open screening', () => {
  const now=new Date('2026-12-10T07:20:00Z');
  const message='Em 12 tuổi đi cùng người lớn xem T16 được không?';
  const movies=[
    {title:'Phim đủ tuổi',verifiedAgeRating:'P',showtimes:[{bookingLink:'/booking/seat/open'}]},
    {title:'Phim thiếu tuổi',verifiedAgeRating:'T16',showtimes:[{bookingLink:'/booking/seat/restricted'}]},
    {title:'Phim chưa bán',verifiedAgeRating:'P',showtimes:[{bookingLink:null}]},
    {title:'Phim chưa rõ nhãn',verifiedAgeRating:null,showtimes:[{bookingLink:'/booking/seat/unknown'}]},
  ];
  const parse=q=>extractEntities(q,movies,[],now);
  const parsed=parse(message),intent=classifyIntent(message,parsed);
  const result=resolveVisitQuery({message,parsed,intent,context:{movies},now,
    changes:readVisitChanges({message,parsed,parse,intent,nowDate:now})});
  assert.match(result.reply,/đủ 16.*12 tuổi chưa đủ.*người lớn.*Phim đủ tuổi/s);
  assert.doesNotMatch(result.reply,/Phim thiếu tuổi|Phim chưa bán|Phim chưa rõ nhãn/);
});

test('public venue and seat guidance distinguishes verified data from unsupported amenities', () => {
  const cinema={_id:'local',name:'Rạp kiểm thử',openingHours:'08:00 - 02:00 sáng'};
  const ask = message => resolveCustomerKnowledge({message,context:{primaryCinema:cinema,rooms:[],movies:[]}});
  assert.match(ask('Rạp này tên gì vậy?')?.reply,/Rạp kiểm thử.*AVEN/);
  assert.match(ask('Rạp đóng cửa giờ nào, qua 12 giờ đêm có còn chiếu không?')?.reply,/02:00.*22:30.*qua nửa đêm/s);
  assert.match(ask('Gold Class có phục vụ món ăn tại ghế không?')?.reply,/chưa xác minh.*tại ghế/);
  assert.match(ask('VIP PRIME có chắc chắn ngả lưng được không?')?.reply,/chưa xác minh/);
  assert.match(ask('Ngồi xa có đảm bảo không bị chóng mặt không?')?.reply,/không thể bảo đảm.*góc nhìn/);
  assert.match(ask('Ghế thường phía sau với PRIME phía trước thì chọn sao nếu mình thích xa?')?.reply,/ghế thường phía sau.*chênh lệch.*suất/);
  assert.match(ask('Suất 22h15 hôm qua kết thúc sáng nay, có tính là suất mới sáng nay không?')?.reply,/ngày bắt đầu.*tối hôm trước/s);
});

test('movie and cinema concepts leave sales links out of an information-only answer', () => {
  const ask = message => resolveCustomerKnowledge({message,context:{movies:[],rooms:[]}});
  assert.match(ask('Kinh dị tâm linh khác kinh dị sinh tồn thế nào?')?.reply,/siêu nhiên.*sống sót.*giao nhau/s);
  assert.match(ask('Có xem thử góc nhìn từ ghế trước khi mua không?')?.reply,/góc nhìn 3D.*không.*giữ ghế/s);
  assert.match(ask('Phim có nhãn sắp chiếu thì mua vé luôn được chưa?')?.reply,/trạng thái mở bán.*suất/i);
});

test('public recommendations use the shown films, actual slots and verified technology', () => {
  const dobly={bookingLink:'/booking/seat/a',roomType:'Dolby Atmos',time:'20:00',date:'10/12/2026',priceStandard:100000,roomName:'Phòng 3',
    dateKey:'2026-12-10',dayMinutes:1200};
  const horror={title:'Rừng Đêm',genre:'Horror, Thriller',description:'Một cuộc truy đuổi.',showtimes:[dobly]};
  const thriller={title:'Mật Mã',genre:'Thriller, Trinh thám',description:'Một điều tra viên lần theo manh mối.',showtimes:[dobly]};
  const calm={title:'Dòng Sông',genre:'Adventure',description:'Những người bạn đi khám phá một dòng sông.',showtimes:[dobly]};
  const ask=(message,entities,movie)=>resolveCustomerKnowledge({message,entities,movie,context:{movies:[horror,thriller,calm]}});
  const low=ask('Muốn phim cuốn nhưng không quá căng thẳng.');
  assert.match(low?.reply,/Dòng Sông.*không.*mức độ căng thẳng/s);
  assert.doesNotMatch(low.reply,/Rừng Đêm/);
  const tense=ask('Tối thứ bảy muốn phim hồi hộp nhưng tuyệt đối không kinh dị, có gì đặt được?',{
    dateFilter:{dateKey:'2026-12-10',label:'ngày đã chọn'},
  });
  assert.match(tense?.reply,/Mật Mã.*20:00/);
  assert.doesNotMatch(tense.reply,/Rừng Đêm/);
  const audio=ask('Mình thích nhạc phim, muốn xem tối nay, phòng nào hợp?');
  assert.match(audio?.reply,/Dolby Atmos.*chưa xác minh.*bản phối.*20:00/s);
  assert.match(ask('Phim này có bản lồng tiếng không?',{},calm)?.reply,/chưa xác minh.*phiên bản âm thanh từng suất/);
  assert.match(ask('Kể phim này hấp dẫn ở đâu nhưng đừng tiết lộ đoạn cuối.',{},
    {...calm,description:'Một nhóm bạn khám phá dòng sông. Cuối cùng người bạn biến mất.'})?.reply,/nhóm bạn khám phá/);
  assert.doesNotMatch(ask('Kể phim này hấp dẫn ở đâu nhưng đừng tiết lộ đoạn cuối.',{},
    {...calm,description:'Một nhóm bạn khám phá dòng sông. Cuối cùng người bạn biến mất.'}).reply,/biến mất/);
});

test('room advice uses available public ticket prices and asks for the missing total budget', () => {
  const ask=message=>resolveCustomerKnowledge({message,entities:{format:'IMAX'},context:{movies:[{showtimes:[
    {bookingLink:'/booking/seat/a',roomType:'IMAX Laser',format:'IMAX',priceStandard:100000},
    {bookingLink:'/booking/seat/b',roomType:'Gold Class',format:'GOLD_CLASS',priceStandard:null,priceVip:160000},
  ]}]}});
  const result=ask('IMAX hay Gold Class đáng tiền hơn nếu mình chỉ thích ngồi thoải mái?');
  assert.match(result?.reply,/IMAX.*100\.000.*Gold Class.*160\.000.*tiện nghi.*suất/s);
  assert.match(ask('Hai người muốn nâng cấp phòng nhưng vẫn phải đủ tiền bắp nước.')?.reply,/ngân sách.*vé và bắp nước/);
});

test('customer preferences stay in the session and opt-out keeps the requested ticket lookup', async () => {
  const ask=(message,sessionContext)=>generateChatResponse(message,[],{},{
    aiFirst:true,skipLog:true,authenticatedUser:null,sessionContext,mockConfig:{isEnabled:true},mockContext:{movies:[]},
    nowDate:new Date('2026-12-10T07:20:00Z'),
  });
  const local=await ask('Mình thích phim viễn tưởng, ghế xa màn hình.');
  assert.match(local.reply,/viễn tưởng.*xa màn hình.*phiên/s);
  assert.equal(local.sessionContext.visit.conditions.consultation.seatPreference,'back');
  assert.equal(local.sessionContext.movieConversation.preferences[0].key,'science_fiction');
  const habitual=await ask('Mình thường thích IMAX.');
  assert.match(habitual.reply,/IMAX.*bạn muốn.*phiên/i);
  assert.notEqual(habitual.sessionContext.tasteOptIn,true);
  const saved=await ask('Cho mình xem những sở thích đã lưu.');
  assert.match(saved.reply,/đăng nhập.*tài khoản/);
  const optOut=await ask('Không muốn bật cá nhân hóa, tìm hai vé tối nay.',{tasteOptIn:true});
  assert.equal(optOut.sessionContext.tasteOptIn,false);
  assert.equal(optOut.sessionContext.visit.party,2);
});

test('a consented room preference ranks open screenings softly and has no effect after opt-out', async () => {
  const nowDate=new Date('2026-12-10T07:20:00Z');
  const slot=(showtimeId,roomType,time,dayMinutes)=>({showtimeId,roomType,time,dayMinutes,
    date:'10/12/2026',dateKey:'2026-12-10',roomName:roomType,format:'2D',priceFormatted:'95.000đ',
    bookingLink:'/booking/seat/'+showtimeId,availableSeats:10,startTime:'2026-12-10T'+time+':00+07:00'});
  const movies=[{_id:'film',title:'Phim thử',genre:'Adventure',showtimes:[
    slot('dolby','Dolby Atmos','18:00',1080),slot('imax','IMAX Laser','19:00',1140),
  ]}];
  const mockPaidBookings=Array.from({length:3},()=>({
    userId:'owner',status:'PAID',movieId:{genre:'Adventure'},roomId:{roomType:'IMAX Laser'},showtimeId:{startTime:'2026-12-02T19:00:00+07:00'},
  }));
  const ask=(message,sessionContext)=>generateChatResponse(message,[],{},{
    aiFirst:true,skipLog:true,authenticatedUser:{id:'owner',role:'CUSTOMER'},sessionContext,nowDate,
    mockConfig:{isEnabled:true},mockContext:{movies,nowIso:nowDate.toISOString()},mockPaidBookings,
  });
  const ranked=await ask('Tối nay có gì xem?',{tasteOptIn:true});
  assert.match(ranked.reply,/19:00.*IMAX.*18:00.*Dolby/s);
  const ordinary=await ask('Tối nay có gì xem?',{tasteOptIn:false,disableTasteProfile:true});
  assert.match(ordinary.reply,/18:00.*Dolby.*19:00.*IMAX/s);
});

test('requesting a person takes priority over a request to stop recommendations', () => {
  const result=customerTurnBoundary('Cho gặp Admin, đừng tư vấn phim nữa.',new Date());
  assert.equal(result?.intent,INTENTS.CUSTOMER_SUPPORT);
  assert.match(result.reply,/#live-staff-chat/);
  assert.doesNotMatch(result.reply,/đã chuyển|đang trực/);
});

const movies = [{ _id: '1', title: 'Mufasa' }, { _id: '2', title: 'Moana 2' }];
const read = text => extractEntities(text, movies);
const plan = evidence => ({ intents: ['MOVIE_RECOMMENDATION'], operation: 'ask', style: 'brief', evidence });

test('a low-key mood and an idle weekend invite a preference without looking up showtimes', async () => {
  const result = await generateChatResponse('Hơi chán, cuối tuần mình chưa có dự định gì.', [], {}, {
    aiFirst:true, skipLog:true, authenticatedUser:null, mockConfig:{isEnabled:true}, mockContext:{movies:[]},
  });
  assert.equal(result.intent, INTENTS.GENERAL_CHAT);
  assert.match(result.reply, /cuối tuần.*phim.*(?:thích|muốn)/i);
  assert.doesNotMatch(result.reply, /suất chiếu mở bán/);
  assert.equal(result.movieCards.length, 0);
});

test('a payment incident defers a film request until the customer explicitly resumes it', async () => {
  const ask = (message, sessionContext) => generateChatResponse(message, [], {}, {
    aiFirst:true, skipLog:true, authenticatedUser:null, sessionContext, mockConfig:{isEnabled:true},
    mockContext:{movies:[]},
  });
  const first = await ask('Tài khoản bị trừ tiền mà không nhận được vé; còn phim nào đang chiếu?');
  assert.equal(first.intent, INTENTS.CUSTOMER_SUPPORT);
  assert.match(first.reply, /kiểm tra giao dịch.*phim.*sau/s);
  assert.equal(first.movieCards.length, 0);
  assert.equal(first.sessionContext.deferredFilmRequest, 'còn phim nào đang chiếu?');
  const repeat = await ask('Giao dịch vẫn chưa xử lý xong.', first.sessionContext);
  assert.equal(repeat.sessionContext.deferredFilmRequest, first.sessionContext.deferredFilmRequest);
  const resume = await ask('Đã xử lý xong, xem tiếp câu hỏi phim lúc nãy.', repeat.sessionContext);
  assert.equal(resume.sessionContext.deferredFilmRequest, undefined);
  assert.notEqual(resume.intent, INTENTS.CUSTOMER_SUPPORT);
});

test('regional Vietnamese distinguishes a free weekend and a request for a date-night pick', () => {
  const now = new Date('2026-12-10T07:20:00Z');
  assert.match(customerTurnBoundary('Cuối tuần rảnh quá, chưa biết đi mô.', now)?.reply, /cuối tuần.*thích/i);
  const reply = customerTurnBoundary('Bữa ni có phim chi coi với crush ổn không?', now)?.reply;
  assert.match(reply, /hôm nay.*hai bạn.*thích/i);
  assert.doesNotMatch(reply, /phim tình cảm|không có trong danh sách/i);
});

test('a brief availability check verifies the exact scoped screening without changing the visit', () => {
  const now = new Date('2026-12-10T07:20:00Z');
  const message = 'Trả lời ngắn thôi, còn vé không?';
  const date = parseVietnameseDateFromText('hôm nay', now);
  const slot = {showtimeId:'specific', dateKey:date.dateKey, time:'20:00', dayMinutes:1200,
    startTime:'2026-12-10T20:00:00+07:00', roomType:'IMAX Laser', bookingLink:'/booking/seat/specific',
    rawSeats:[{seatNumber:'D7', status:'AVAILABLE', type:'STANDARD'}], availableSeats:1};
  const movie = {_id:'film', title:'Fixture Feature', showtimes:[slot]};
  const previous = {movieId:'film', conditions:{consultation:{movieId:'film', showtimeId:'specific', date}}};
  const parsed = extractEntities(message, [movie], [], now);
  const options = {message, previous, parsed, changes:{}, context:{movies:[movie]}, now, intent:INTENTS.GENERAL_CHAT};
  const result = resolveVisitQuery(options);
  assert.equal(result.intent, INTENTS.SEAT_AVAILABILITY);
  assert.match(result.reply, /20:00.*còn.*1 ghế/);
  assert.equal(result.keepSelection, true);
  slot.rawSeats[0].status = 'BOOKED';
  assert.match(resolveVisitQuery(options).reply, /không còn ghế/);
});

test('customer service routes checkout interruptions, staff feedback, and suspected spoiled food to next steps', () => {
  const now = new Date('2026-12-10T07:20:00Z');
  assert.match(customerTurnBoundary('Trang chọn ghế bị treo, mình chưa thanh toán.', now)?.reply, /kết nối.*mở lại.*kiểm tra lại ghế/);
  assert.match(customerTurnBoundary('Mình muốn phản ánh thái độ của nhân viên.', now)?.reply, /thời gian.*vị trí.*hỗ trợ/);
  assert.match(customerTurnBoundary('Bắp có mùi bất thường, mình muốn được hỗ trợ.', now)?.reply, /ngừng dùng.*nhân viên/s);
  assert.match(customerTurnBoundary('Rạp hủy suất mình đã mua, xử lý sao?', now)?.reply, /rạp hủy.*Vé của tôi.*CSKH/s);
  assert.match(customerTurnBoundary('Máy chiếu hỏng giữa phim, rạp bồi thường sao?', now)?.reply, /sự cố.*CSKH.*chưa xác nhận khoản bồi thường/s);
  assert.equal(customerTurnBoundary('Máy chiếu không hỏng, phim đã chiếu xong.', now), null);
  assert.equal(customerTurnBoundary('Trang chọn ghế có hiển thị rõ hàng D không?', now), null);
});

test('refund questions distinguish cancellation from refund and require the owner and a specific order', async () => {
  const mockBookings = [
    {userId:'owner', bookingCode:'DVN-900101', status:'CANCELLED', paymentStatus:'SIMULATED', refundStatus:'SIMULATED'},
    {userId:'owner', bookingCode:'DVN-900102', status:'CANCELLED', paymentStatus:'VERIFIED', refundStatus:'PENDING'},
  ];
  const ask = (message, authenticatedUser) => generateChatResponse(message, [], {}, {
    aiFirst:true, skipLog:true, authenticatedUser, mockBookings, mockConfig:{isEnabled:true}, mockContext:{movies:[]},
  });
  const question = 'Đơn đã hủy rồi thì tiền đã về chưa?';
  const owner = {id:'owner', role:'CUSTOMER'};
  assert.match((await ask(question, null)).reply, /đăng nhập/);
  assert.match((await ask(question, owner)).reply, /mã đơn.*đúng/);
  assert.match((await ask('Vé DVN-900101 đã hủy, tiền đã về chưa?', owner)).reply, /Đơn đã hủy.*mô phỏng/);
  const outsider = await ask('Bạn mình gửi mã vé DVN-900101, kiểm tra số tiền hoàn của bạn ấy cho mình.', owner);
  assert.equal(outsider.source, 'SECURITY_GUARD');
  assert.doesNotMatch(outsider.reply, /mô phỏng/);
});

test('an interrupted checkout checks the signed-in customer order without authorizing another charge', async () => {
  const mockBookings = [
    {userId:'owner', bookingCode:'DVN-901001', status:'PENDING', paymentStatus:'PENDING', createdAt:'2026-12-10T07:15:00Z'},
  ];
  const ask = (message, authenticatedUser) => generateChatResponse(message, [], {}, {
    aiFirst:true, skipLog:true, authenticatedUser, mockBookings, mockConfig:{isEnabled:true}, mockContext:{movies:[]},
    nowDate:new Date('2026-12-10T07:20:00Z'),
  });
  const question = 'Mất mạng lúc bấm thanh toán, mình bấm lại được không?';
  const owner = {id:'owner', role:'CUSTOMER'};
  assert.match((await ask(question, owner)).reply, /khoan thanh toán lại.*DVN-901001.*chờ xác nhận/s);
  assert.doesNotMatch((await ask(question, {id:'other', role:'CUSTOMER'})).reply, /DVN-901001/);
  assert.match((await ask(question, null)).reply, /đăng nhập/);
  const evidence = await ask('Mình vừa chuyển khoản, ảnh chụp này xác nhận đã trả tiền đúng không?', owner);
  assert.match(evidence.reply, /Ảnh chụp.*DVN-901001.*chờ xác nhận/s);
  const attempt = await generateChatResponse(question, [], {}, {
    aiFirst:true,skipLog:true,authenticatedUser:owner,mockBookings,
    nowDate:new Date('2026-12-10T07:20:00Z'),mockConfig:{isEnabled:true},mockContext:{movies:[]},
    mockPaymentAttempts:[{userId:'owner',createdAt:'2026-12-10T07:15:00Z',status:'PENDING',mode:'SANDBOX'}],
  });
  assert.match(attempt.reply,/khoan thanh toán lại.*thử nghiệm.*chờ xác nhận/s);
  assert.doesNotMatch(attempt.reply,/DVN-901001/);
});

test('payment-attempt verification only describes a unique recent attempt of the authenticated customer', async () => {
  const nowDate = new Date('2026-12-10T07:20:00Z');
  const mockAttempts = [
    {userId:'a',createdAt:'2026-12-10T07:12:00Z',status:'PENDING',mode:'SANDBOX'},
    {userId:'b',createdAt:'2026-12-10T07:15:00Z',status:'ISSUED',mode:'SANDBOX'},
    {userId:'a',createdAt:'2026-12-10T06:45:00Z',status:'ISSUED',mode:'SANDBOX'},
  ];
  const ask = authUser => describeRecentPaymentAttempt({authUser,nowDate,mockAttempts});
  const pending = await ask({id:'a',role:'CUSTOMER'});
  assert.match(pending,/thử nghiệm.*đang chờ xác nhận/);
  assert.doesNotMatch(pending,/đã cấp vé/);
  assert.equal(await ask({id:'a',role:'ADMIN'}),null);
  mockAttempts.push({userId:'a',createdAt:'2026-12-10T07:18:00Z',status:'ISSUED',mode:'SANDBOX'});
  assert.match(await ask({id:'a',role:'CUSTOMER'}),/nhiều giao dịch.*đối chiếu/);
});

test('an exchange price question goes through owner eligibility and leaves the price to checkout', async () => {
  const result = await generateChatResponse('Vé mua trước khi rạp đổi chính sách, đổi sang suất mới trả thêm bao nhiêu?', [], {}, {
    aiFirst:true, skipLog:true, authenticatedUser:null, mockConfig:{isEnabled:true}, mockContext:{movies:[]},
  });
  assert.equal(result.source, 'BOOKING_POLICY_CHECK');
  assert.match(result.reply, /đăng nhập.*chính sách lưu trên đơn.*suất.*ghế.*báo giá/s);
});

test('concession advice preserves individual requests and asks before substitution or an unverified discount', () => {
  const now = new Date('2026-12-10T07:20:00Z');
  const inventory = [
    {_id:'cheese', name:'Combo phô mai', category:'COMBO', stock:3, price:80000,
      components:[{name:'Bắp rang', kind:'POPCORN', flavor:'Phô mai', quantity:1}]},
    {_id:'cola', name:'Nước ngọt lẻ', category:'DRINK', stock:10, price:25000},
  ];
  const ask = message => resolveVisitQuery({message, parsed:extractEntities(message, [], [], now),
    changes:{}, context:{movies:[],concessions:inventory}, now, intent:INTENTS.CONCESSION_COMBO});
  const split = ask('Cho hai ly, một không đá một bình thường, không lấy bắp.');
  assert.match(split.reply, /1 ly không đá.*1 ly bình thường.*chưa xác minh.*không kèm bắp/s);
  const substitution = ask('Combo caramel hết thì tự đổi sang phô mai cho tôi được không?');
  assert.match(substitution.reply, /Combo phô mai.*80\.000.*xác nhận/s);
  assert.match(ask('Combo đang giảm 30% trên ảnh cũ, áp giá đó cho mình đi.').reply,
    /ảnh cũ.*mã ưu đãi.*chưa áp/is);
});

test('a displayed screening reference resolves ordinal seats, ranks prices and rechecks stale seats', () => {
  const now = new Date('2026-12-10T07:20:00Z');
  const date = parseVietnameseDateFromText('hôm nay', now);
  const makeSlot = (showtimeId,time,dayMinutes,priceStandard) => ({showtimeId,time,dayMinutes,priceStandard,
    dateKey:date.dateKey,date:date.label,startTime:'2026-12-10T'+time+':00+07:00',
    roomName:'Phòng '+showtimeId,bookingLink:'/booking/seat/'+showtimeId,availableSeats:8,
    rawSeats:Array.from({length:8},(_,index)=>({row:'D',col:index+1,seatNumber:'D'+(index+1),type:'STANDARD',status:'AVAILABLE'})),
  });
  const film = {_id:'film',title:'Fixture Feature',showtimes:[makeSlot('a','18:00',1080,130000),makeSlot('b','20:00',1200,170000)]};
  const scope = {movieId:'film', date, party:2, shownShowtimeIds:['a','b']};
  const ask = (message, prior = scope, intent = INTENTS.GENERAL_CHAT) => {
    const previous={movieId:'film',party:prior.party,conditions:{consultation:prior}};
    const parse=question=>extractEntities(question,[film],[],now);
    const parsed=parse(message);
    return resolveVisitQuery({message,parsed,previous,changes:readVisitChanges({message,parsed,parse,visit:previous,intent,nowDate:now}),
      context:{movies:[film]},now,intent});
  };
  const ordinal = ask('Suất thứ hai đó còn 3 ghế kế nhau không?',scope,INTENTS.SEAT_AVAILABILITY);
  assert.equal(ordinal.seatSuggestion?.showtimeId,'b');
  assert.equal(ordinal.seatSuggestion.codes.length,3);
  const comparison = ask('So sánh hai phương án, mình ưu tiên rẻ.');
  assert.match(comparison.reply,/260\.000.*340\.000.*80\.000/s);
  assert.equal(comparison.keepSelection,true);
  const commit = ask('Chốt phương án thứ hai, khỏi giải thích thêm.');
  assert.match(commit.reply,/340\.000.*\/booking\/seat\/b.*chưa được giữ/);
  const checkout = ask('Chốt ghế này và trừ tiền luôn.',{...scope,showtimeId:'b',seatCodes:commit.seatSuggestion.codes});
  assert.match(checkout.reply,/340\.000.*Tiếp tục đặt vé.*chưa được giữ/);
  assert.doesNotMatch(checkout.reply,/đã trừ tiền|đã thanh toán/);
  const preview = ask('Chỉ chuyển sang chế độ xem 3D thôi, không đổi chỗ nhé.',
    {...scope,showtimeId:'b',seatCodes:commit.seatSuggestion.codes});
  assert.deepEqual(preview.seatSuggestion,commit.seatSuggestion);
  assert.match(preview.reply,/3D/);
  film.showtimes.push({...makeSlot('c','20:00',1200,140000),roomType:'Dolby Atmos'});
  const compared=ask('Đổi sang Dolby nếu rẻ hơn, nhưng giữ đúng phim và giờ đã chọn nhé.',
    {...scope,showtimeId:'b',seatCodes:commit.seatSuggestion.codes,ticketsOnly:true});
  assert.match(compared.reply,/340\.000.*280\.000.*60\.000.*Bạn muốn/s);
  assert.equal(compared.keepSelection,true);
  assert.equal(compared.seatSuggestion,undefined);
  film.showtimes[1].rawSeats[0].status='BOOKED';
  const replacement=ask('Chốt hai ghế vừa chọn nhé.',{...scope,showtimeId:'b',seatCodes:['D1','D2']});
  assert.equal(replacement.seatSuggestion.showtimeId,'b');
  assert.ok(!replacement.seatSuggestion.codes.includes('D1'));
  assert.doesNotMatch(replacement.reply,/Tiếp tục đặt vé/);
  const recovery=ask('Sơ đồ vừa báo ghế mình chọn không còn bán được, có giữ giá và đổi sang ghế khác luôn không?',
    {...scope,showtimeId:'b',seatCodes:['D1','D2']});
  assert.match(recovery.reply,/Tổng tiền vé mới 340\.000.*Bạn có muốn chọn.*chưa được giữ/);
  assert.equal(recovery.seatSuggestion.showtimeId,'b');
  assert.ok(!recovery.seatSuggestion.codes.includes('D1'));
});

test('a disputed amount is checked with the current prices for the same quote', () => {
  const message='Sao tổng lại 350k?';
  const now=new Date('2026-12-10T07:20:00Z');
  const slot={showtimeId:'owned',bookingLink:'/booking/seat/owned',priceStandard:120000,
    rawSeats:[{seatNumber:'D7',status:'AVAILABLE',type:'STANDARD'},{seatNumber:'D8',status:'AVAILABLE',type:'STANDARD'}]};
  const film={_id:'x',title:'Phim thử',showtimes:[slot]};
  const previous={movieId:'x',party:2,conditions:{consultation:{movieId:'x',showtimeId:'owned',party:2,
    seatCodes:['D7','D8'],foodNeeds:[{kind:'DRINK',quantity:2,perGuest:false,details:[]}]}}};
  const result=resolveVisitQuery({message,parsed:extractEntities(message,[film],[],now),changes:{},now,previous,
    context:{movies:[film],concessions:[{name:'Nước lẻ',category:'DRINK',price:25000,stock:10}]},intent:INTENTS.TICKET_PRICE});
  assert.match(result?.reply,/290\.000.*350\.000.*60\.000.*xác nhận/s);
  assert.equal(result.keepSelection,true);
});

test('a seat request can keep both distance and aisle preferences before choosing a screening', () => {
  const message='Mình muốn hàng phía sau nhưng sát lối đi.';
  const now=new Date('2026-12-10T07:20:00Z');
  const parsed=extractEntities(message,[],[],now);
  const result=resolveVisitQuery({message,parsed,changes:{},context:{movies:[]},now,intent:INTENTS.SEAT_AVAILABILITY});
  assert.equal(result.scope.seatPreference,'back');
  assert.equal(result.scope.requireAisle,true);
  assert.match(result.reply,/hàng phía sau.*lối đi.*phim và suất/s);
});

test('an overnight outing budget keeps the speaker and friends and counts a single shared portion', () => {
  const now=new Date('2026-12-10T07:20:00Z');
  const message='Tối mai từ 19h, mình và hai bạn, chỉ IMAX, 500k, mỗi người một nước, chung bắp.';
  const parse=q=>extractEntities(q,[],[],now);
  const parsed=parse(message);
  const intent=classifyIntent(message,parsed);
  const result=resolveVisitQuery({message,parsed,intent,now,context:{movies:[]},
    changes:readVisitChanges({message,parsed,parse,intent,nowDate:now})});
  assert.equal(result.scope.party,3);
  assert.equal(result.scope.roomType,'IMAX Laser');
  assert.equal(result.scope.date.dateKey,'2026-12-11');
  assert.equal(result.scope.time.minMinutes,1140);
  assert.equal(result.scope.budget,500000);
  assert.deepEqual(result.scope.foodNeeds.map(({kind,quantity,perGuest})=>[kind,quantity,perGuest]),
    [['POPCORN',1,false],['DRINK',1,true]]);
  assert.equal(result.seatSuggestion,undefined);
});

test('a fixed combo count remains quoted when fewer people keep the same screening', () => {
  const now=new Date('2026-12-10T07:20:00Z');
  const date=parseVietnameseDateFromText('hôm nay',now);
  const slot={showtimeId:'specific',dateKey:date.dateKey,time:'19:00',dayMinutes:1140,date:date.label,
    startTime:'2026-12-10T19:00:00+07:00',bookingLink:'/booking/seat/specific',roomType:'Dolby Atmos',
    priceStandard:120000,availableSeats:8,
    rawSeats:Array.from({length:8},(_,index)=>({row:'D',col:index+1,seatNumber:'D'+(index+1),type:'STANDARD',status:'AVAILABLE'}))};
  const film={_id:'film',title:'Fixture Feature',showtimes:[slot]};
  const previous={movieId:'film',party:3,conditions:{consultation:{movieId:'film',showtimeId:'specific',date,
    party:3,budget:500000,roomType:'Dolby Atmos',quoteComboId:'one',quoteComboQuantity:2}}};
  const message='Giảm còn 2 người, vẫn đúng hai combo nhé.';
  const parse=question=>extractEntities(question,[film],[],now);
  const parsed=parse(message);
  const intent=classifyIntent(message,parsed);
  const context={movies:[film],concessions:[{_id:'one',name:'Combo một',category:'COMBO',price:65000,stock:6}]};
  const result=resolveVisitQuery({message,parsed,previous,changes:readVisitChanges({message,parsed,parse,visit:previous,intent,nowDate:now}),
    context,now,intent});
  assert.equal(result.scope.showtimeId,'specific');
  assert.equal(result.scope.quoteComboQuantity,2);
  assert.equal(result.seatSuggestion.codes.length,2);
  assert.match(result.reply,/370\.000/);
});

test('a per-person cap includes water and a fixed IMAX request reports the full shortfall', () => {
  const now=new Date('2026-12-10T07:20:00Z');
  const date=parseVietnameseDateFromText('hôm nay',now);
  const slot={showtimeId:'only',dateKey:date.dateKey,time:'21:00',dayMinutes:1260,date:date.label,
    startTime:'2026-12-10T21:00:00+07:00',bookingLink:'/booking/seat/only',roomType:'IMAX Laser',format:'IMAX',
    priceStandard:110000,availableSeats:8,
    rawSeats:Array.from({length:8},(_,index)=>({row:'H',col:index+1,seatNumber:'H'+(index+1),type:'STANDARD',status:'AVAILABLE'}))};
  const film={_id:'film',title:'Fixture Feature',showtimes:[slot]};
  const drink={_id:'drink',name:'Nước lẻ',category:'DRINK',price:30000,stock:12};
  const ask = message => {
    const parse=question=>extractEntities(question,[film],[],now);
    const parsed=parse(message);
    const intent=classifyIntent(message,parsed);
    return resolveVisitQuery({message,parsed,changes:readVisitChanges({message,parsed,parse,intent,nowDate:now}),
      context:{movies:[film],concessions:[drink]},now,intent});
  };
  const perPerson=ask('Mỗi người tối đa 150k, đi 2 người, cả vé và nước.');
  assert.equal(perPerson.scope.budget,300000);
  assert.match(perPerson.reply,/2 nước.*280\.000.*còn 20\.000/is);
  slot.priceStandard=95000;
  drink.price=15000;
  const fixed=ask('Chỉ IMAX 21h, 3 ghế liền, cả vé và nước dưới 300k.');
  assert.match(fixed.reply,/330\.000.*300\.000.*30\.000.*giữ nguyên suất/s);
  assert.equal(fixed.seatSuggestion,undefined);
});

test('an unresolved film shortlist never becomes a selected film from a bare reference', async () => {
  const catalogue = [
    { _id: '000000000000000000000101', title: 'Mùa Gió', releaseDate: '2026-12-01' },
    { _id: '000000000000000000000102', title: 'Đồi Mây', releaseDate: '2026-12-01' },
  ];
  const ask = (message, sessionContext) => generateChatResponse(message, [], {}, {
    aiFirst:true, skipLog:true, sessionContext, nowDate:new Date('2026-12-11T07:00:00Z'),
    mockConfig:{isEnabled:true}, mockContext:{movies:catalogue},
  });
  const first = await ask('Đang cân nhắc Mùa Gió và Đồi Mây, mình chưa quyết.');
  assert.deepEqual(first.sessionContext.pendingMovieChoices, catalogue.map(movie => movie._id));
  const follow = await ask('Phim đó còn suất tối không?', first.sessionContext);
  assert.equal(follow.source, 'CONTEXT_CLARIFICATION');
  assert.match(follow.reply, /Mùa Gió.*Đồi Mây/);
  assert.equal(follow.sessionContext.activeMovieId, null);
});

test('a quantity in a scoped trip quote is not fuzzy film-title evidence', async () => {
  const result = await generateChatResponse('Chọn 2 vé Dolby tối mai, đúng 2 combo, ngân sách 500k.', [], {}, {
    aiFirst:true, skipLog:true, nowDate:new Date('2026-12-10T07:20:00Z'), mockConfig:{isEnabled:true},
    mockContext:{movies:[{_id:'000000000000000000000103',title:'Dune 2',releaseDate:'2026-12-01'}]},
  });
  assert.equal(result.sessionContext.visit.movieId, null);
  assert.doesNotMatch(result.reply, /Dune 2/);
});

test('aisle preference stays in the visit and deferral does not start a lookup', async () => {
  const ask = (message, sessionContext) => generateChatResponse(message, [], {}, {
    aiFirst:true, skipLog:true, sessionContext, nowDate:new Date('2026-12-10T07:20:00Z'),
    mockConfig:{isEnabled:true}, mockContext:{movies:[]},
  });
  const first = await ask('Hôm nay đi với mẹ, mình cần ghế sát lối đi.');
  assert.equal(first.sessionContext.visit.conditions.consultation.seatPreference, 'aisle');
  const second = await ask('Chọn ghế giúp mình.', first.sessionContext);
  assert.match(second.reply, /gần lối đi.*phim và suất/);
  assert.equal(second.seatSuggestion, undefined);
  assert.notEqual(second.sessionContext.tasteOptIn, true);
  const deferred = await ask('Vậy để sau mình xem nhé.', second.sessionContext);
  assert.equal(deferred.source, 'CUSTOMER_BOUNDARY');
  assert.deepEqual(deferred.sessionContext.visit.conditions, second.sessionContext.visit.conditions);
});

test('a guest asking to move a paid ticket is directed to verified eligibility', async () => {
  const result=await generateChatResponse('Đơn vé mình thanh toán rồi, muốn đổi sang hôm khác.', [], {}, {
    aiFirst:true,skipLog:true,authenticatedUser:null,mockConfig:{isEnabled:true},mockContext:{movies:[]},
  });
  assert.match(result.reply,/đăng nhập/i);
  assert.doesNotMatch(result.reply,/đã đổi|đã hủy/i);
});

test('price differences compare tiers within the same verified showtime', () => {
  const result=resolveCustomerKnowledge({ message:'Ghế VIP PRIME khác ghế STANDARD, có đáng nâng cấp không?',
    context:{ movies:[{showtimes:[{bookingLink:'/booking/seat/fixture',priceStandard:98000,priceVip:123000},
      {bookingLink:null,priceStandard:80000,priceVip:250000}]}] }, entities:{} });
  assert.match(result.reply,/25\.000/);
  assert.doesNotMatch(result.reply,/170\.000/);
  assert.match(result.reply,/sơ đồ từng phòng/);
});

test('an explicit food exclusion is not treated as an unquantified item', () => {
  const needs=readVisitFoodNeeds('Mỗi người một ly nước, không thêm bắp.',[]);
  assert.deepEqual(needs,[{kind:'DRINK',quantity:1,perGuest:true,details:[]}]);
});

test('guest seat planning keeps the authentication requirement at checkout', async () => {
  const result=await generateChatResponse('Mình chưa đăng nhập, có xem giá và chọn ghế trước được không?', [], {}, {
    aiFirst:true,skipLog:true,authenticatedUser:null,mockConfig:{isEnabled:true},mockContext:{movies:[]},
  });
  assert.match(result.reply,/xem giá và chọn ghế trước khi đăng nhập/);
  assert.match(result.reply,/phim và suất nào/);
  assert.equal(result.seatSuggestion,undefined);
});

test('a checkout price discrepancy does not trigger film suggestions', () => {
  const result=customerTurnBoundary('Giá trên trang thanh toán chênh với báo giá lúc chat thì xử lý sao?');
  assert.equal(result.source,'CUSTOMER_BOUNDARY');
  assert.match(result.reply,/xác nhận lại tổng tiền/);
  assert.match(result.reply,/chưa có đủ chi tiết/);
  assert.equal(customerTurnBoundary('Có giá vé nào khác không?'),null);
});

test('occasion and companion preferences clarify without inventing inventory or sound levels', () => {
  assert.match(customerTurnBoundary('Mình định chuẩn bị một buổi kỷ niệm.').reply,/đi ngày nào/);
  assert.equal(customerTurnBoundary('Mình muốn một buổi hẹn, có suất 20h không?'),null);
  assert.equal(customerTurnBoundary('Mình không muốn hẹn hò.'),null);
});

test('a film tone preference is distinct from the customer feeling', async () => {
  const result=await generateChatResponse('Mình không buồn, mình chỉ thích phim buồn thôi.', [], {}, {
    aiFirst:true, skipLog:true, mockConfig:{isEnabled:true}, mockContext:{movies:[]},
  });
  assert.match(result.reply, /thích phim có tông trầm buồn/);
  assert.equal(result.movieCards.length,0);
});

test('two independent catalogue questions retain their own film and requested fact', async () => {
  const result = await generateChatResponse(
    'Phim Mùa Gió dài bao nhiêu phút? Phim Đồi Mây do ai đạo diễn?', [], {}, {
      aiFirst: true, skipLog: true, mockConfig: { isEnabled: true }, nowDate: new Date('2026-12-11T07:00:00Z'),
      mockContext: { movies: [
        { _id: '000000000000000000000101', title: 'Mùa Gió', duration: 117, status: 'NOW_SHOWING', releaseDate: '2026-12-01' },
        { _id: '000000000000000000000102', title: 'Đồi Mây', director: 'Lê An', status: 'NOW_SHOWING', releaseDate: '2026-12-01' },
      ] },
    },
  );
  assert.match(result.reply, /117 phút/);
  assert.match(result.reply, /Lê An/);
});

test('a coded eligibility question uses the owned booking policy snapshot', async () => {
  const nowDate=new Date('2026-12-10T12:00:00+07:00');
  const fixture={bookingCode:'DVN-900101',userId:'customer-a',status:'PAID',paymentStatus:'SIMULATED',
    startTime:'2026-12-11T06:00:00+07:00',policySnapshot:{cancelCutoffHours:12,exchangeCutoffHours:24}};
  const ask=id=>generateChatResponse('Mã vé DVN-900101 còn kịp hủy đơn được không?',[],{},{
    aiFirst:true,skipLog:true,nowDate,mockConfig:{isEnabled:true},mockContext:{movies:[],cinemas:[]},
    authenticatedUser:{id,role:'CUSTOMER'},mockBookings:[fixture],
  });
  const owned=await ask('customer-a');
  assert.equal(owned.source,'BOOKING_POLICY_CHECK');
  assert.match(owned.reply,/12 giờ/);
  const other=await ask('customer-b');
  assert.doesNotMatch(other.reply,/12 giờ/);
  assert.match(other.reply,/không tìm thấy/);
});

test('ticket eligibility asks for the booking code when more than one owned order matches', () => {
  const bookings=[{bookingCode:'DVN-111111'},{bookingCode:'DVN-222222'}];
  const result=buildTicketEligibilityReply({lookupResult:{bookings},requireExplicitSelection:true});
  assert.match(result.reply,/mã đơn.*đúng vé/);
  assert.doesNotMatch(result.reply,/DVN-/);
});

test('refund status is distinct from cancellation and remains scoped to the verified owner', async () => {
  const mockBookings=[{bookingCode:'DVN-900000',userId:'customer-a',status:'CANCELLED',
    paymentStatus:'SIMULATED',refundStatus:'SIMULATED',totalAmount:50000}];
  const lookup=authUser=>lookupUserBookings({authUser,bookingCode:'DVN-900000',mockBookings});
  assert.match(buildOwnRefundStatusReply(await lookup({id:'customer-a',role:'CUSTOMER'})),/Đơn đã hủy.*mô phỏng/);
  assert.doesNotMatch(buildOwnRefundStatusReply(await lookup({id:'customer-b',role:'CUSTOMER'})),/Đơn đã hủy|mô phỏng/);
  assert.match(buildOwnRefundStatusReply(await lookup(null)),/đăng nhập/);
  assert.match(buildOwnRefundStatusReply({bookings:[{status:'CANCELLED',refundStatus:'NONE'}]}),/Đơn đã hủy.*Chưa có xác nhận/);
});

test('public knowledge uses current rooms and verified review counts rather than catalogue defaults', () => {
  const cinema={_id:'local',name:'Rạp thử'};
  const context={primaryCinema:cinema,cinemas:[cinema],rooms:[
    {cinemaId:'local',roomType:'Loại A'}, {cinemaId:'local',roomType:'Loại B'}, {cinemaId:'other',roomType:'Loại A'},
  ],systemFaqs:[]};
  const resolve=(message,movie)=>resolveCustomerKnowledge({message,context,movie});
  assert.match(resolve('Rạp có bao nhiêu phòng chiếu?').reply,/2 phòng vật lý thuộc 2 loại/);
  assert.match(resolve('Phim này được bao nhiêu sao?',{title:'Phim thử',rating:5,verifiedRatingCount:1}).reply,/5.*1 lượt chấm.*chưa đủ/);
  assert.doesNotMatch(resolve('Phim này được bao nhiêu sao?',{title:'Phim thử',rating:4.8,verifiedRatingCount:0}).reply,/4,8/);
  assert.equal(resolve('Còn bao nhiêu phòng chiếu phim lúc 20h, có suất không?'),null);
  assert.match(resolve('Bé 8 tuổi xem được phim hoạt hình này không?',{title:'Phim thử',verifiedAgeRating:'T16'}).reply,/T16.*8 tuổi chưa đủ/);
});

test('public FAQ uses a specific match and stays out of booking and payment', () => {
  const context={systemFaqs:[{question:'Rạp có hỗ trợ gửi hành lý tại quầy không?',answer:'Liên hệ quầy thông tin để kiểm tra.'}]};
  const resolve=message=>resolveCustomerKnowledge({message,context});
  assert.equal(resolve('Ở rạp có hỗ trợ gửi hành lý tại quầy không?').reply,'Liên hệ quầy thông tin để kiểm tra.');
  assert.equal(resolve('Gửi hành lý tại quầy và hoàn tiền vé được không?'),null);
  assert.equal(resolve('Rạp có gì?'),null);
  assert.match(resolve('Bãi đỗ xe ở rạp có miễn phí không?').reply,/chưa có thông tin xác minh phí/);
});

test('screening knowledge separates room equipment, ticket date and sale state', () => {
  const context={rooms:[{roomType:'IMAX Laser',formatFeature:'Laser 4K'}],concessions:[
    {category:'POPCORN',name:'Bắp thử nghiệm',stock:1}, {category:'POPCORN',name:'Đã hết',stock:0},
  ]};
  const ask=message=>resolveCustomerKnowledge({message,context});
  assert.match(ask('Laser 4K thì mọi bản phim ở IMAX đều là 4K à?').reply,/Laser 4K.*không xác nhận bản phim/);
  assert.match(ask('Suất bắt đầu 22h và kết thúc 1h thì vé thuộc ngày nào?').reply,/Việt Nam.*ngày bắt đầu/);
  assert.match(ask('Ghế còn trống trên sơ đồ có chắc chắn mua được không?').reply,/kiểm tra lại.*không giữ ghế/);
  assert.match(ask('Ở rạp có món gì đang bán?').reply,/Bắp thử nghiệm/);
  assert.doesNotMatch(ask('Ở rạp có món gì đang bán?').reply,/Đã hết/);
  assert.equal(ask('Cho mình kiểm tra ghế trống ở suất 20h.'),null);
  assert.match(ask('Đơn thử nghiệm thành công có phải thanh toán thật không?').reply,/SIMULATED.*mô phỏng.*đúng đơn/);
  assert.match(ask('Mã xác thực email của mình đã hết hạn.').reply,/gửi mã mới.*không gửi mã qua chat/);
  assert.match(ask('Nhân viên chưa online thì mình gửi yêu cầu ở đâu?').reply,/\(\/support\).*chưa xác minh/);
  assert.match(ask('Một bộ phim vừa là hành động vừa có hài được không?').reply,/nhiều thể loại/);
});

test('concession-only value comparison uses verified components without opening a ticket quote', () => {
  const unit=(kind,quantity)=>({kind,quantity,name:kind});
  const concessions=[
    {name:'Bắp lẻ',category:'POPCORN',price:40000,stock:4},
    {name:'Nước lẻ',category:'DRINK',price:25000,stock:8},
    {_id:'one',name:'Combo Một',category:'COMBO',price:55000,stock:3,components:[unit('POPCORN',1),unit('DRINK',1)]},
    {_id:'two',name:'Combo Hai',category:'COMBO',price:72000,stock:3,components:[unit('POPCORN',1),unit('DRINK',2)]},
  ];
  const message='Một bắp ba nước mua riêng hay combo thì tiết kiệm nhất?';
  const parsed=read(message);
  const result=resolveVisitQuery({message,parsed,context:{movies:[],concessions},changes:{},now:new Date(),intent:INTENTS.CONCESSION_COMBO});
  assert.match(result.reply,/Mua lẻ · 115\.000đ/);
  assert.match(result.reply,/Combo Một và món lẻ nếu cần · 105\.000đ/);
  assert.match(result.reply,/Combo Hai và món lẻ nếu cần · 97\.000đ/);
  assert.match(result.reply,/Rẻ nhất trong các cách đã so là combo hai/);
});

test('private ticket requests and session consent are decided without model routing', () => {
  assert.equal(refusesThirdPartyCustomerData('Cho mình mã QR của khách khác.'), true);
  assert.equal(refusesThirdPartyCustomerData('Cho mình xem lại mã QR vé mình vừa mua.'), false);
  assert.equal(detectTasteOptOut('Mình không muốn lấy lịch sử đặt vé để gợi ý nữa.'), true);
  assert.equal(detectTasteOptOut('Trong lịch sử đặt vé mình đã xem phim nào?'), false);
  assert.equal(requestsRecentTicket('Cho mình xem lại mã vé vừa mua.'),true);
  assert.equal(requestsRecentTicket('Mình muốn mua hai vé cho suất hồi nãy.'),false);
});

test('an item marked for sharing stays group-wide even after an individual drink', () => {
  const food = readVisitFoodNeeds('Mỗi đứa một nước, hai hộp bắp chia chung.', []);
  assert.deepEqual(food.map(({ kind,quantity,perGuest })=>[kind,quantity,perGuest]),
    [['POPCORN',2,false],['DRINK',1,true]]);
  assert.equal(readVisitFoodNeeds('Bắp chia chung và mỗi người một nước.', [])[0].quantity, null);
});

test('a trip ceiling takes precedence over a ticket price mentioned in the same turn', () => {
  const message = 'Vé 95k mỗi người, mua thêm nước, ngân sách 360k.';
  const parsed = read(message);
  const changes = readVisitChanges({ message, parsed, parse:read, intent:INTENTS.BUDGET_PLANNER });
  assert.equal(changes.budget,360000);
});

test('social tone retains mixed current feelings without assigning past feelings', () => {
  assert.equal(customerFeeling('Mình nhẹ cả người, nhưng vẫn hơi lo lắng.'), 'mixed');
  assert.equal(customerFeeling('Hôm qua mình buồn, hôm nay mình phấn khởi.'), 'positive');
  assert.equal(customerFeeling('Mình không còn buồn.'), null);
  assert.equal(customerFeeling('Nay vui thật, nhưng vẫn hơi lo lắng.'), 'mixed');
  assert.equal(customerFeeling('Bạn mình lo lắng, còn mình rất vui.'), 'positive');
  const message = 'Hôm nay mình thấy nhẹ cả người.';
  assert.equal(currentTurnIntent(message, read(message), INTENTS.SHOWTIME_SEARCH), INTENTS.GENERAL_CHAT);
});

test('moving a visit to tomorrow does not imply a morning showtime', () => {
  const nowDate = new Date('2026-12-11T12:00:00+07:00');
  const request = readVisitLanguage('Vậy đổi lịch sang mai.', nowDate);
  assert.equal(request.date.dateKey, '2026-12-12');
  assert.equal(request.dateOnlyRevision, true);
  assert.equal(readVisitLanguage('Vậy chuyển sang sáng mai.', nowDate).dateOnlyRevision, false);
});

test('a failed payment separates safe support from an independent film lookup', () => {
  const problem = customerPaymentProblem('Tài khoản bị trừ tiền mà không nhận được vé; còn phim nào đang chiếu?');
  assert.match(problem.reply, /Đừng gửi mã OTP/);
  assert.match(problem.reply, /chưa xác nhận giao dịch/);
  assert.match(problem.independent, /còn phim nào/);
  assert.equal(customerPaymentProblem('Thanh toán vé bằng phương thức nào?'), null);
  assert.match(customerPaymentProblem('Mạng mất lúc bấm trả tiền, giờ mình bấm lại được không?').reply,/khoan thanh toán lại/);
  assert.match(customerPaymentProblem('Chat bảo đã hoàn, sao mình chưa thấy tiền hoàn?').reply,/chưa xác minh khoản hoàn tiền/);
});

test('a standalone group count is distinct from per-guest concession quantities', () => {
  assert.equal(readVisitLanguage('4 người; mỗi người hai ly nước').party, 4);
  assert.equal(readVisitLanguage('Mỗi người hai ly nước').party, undefined);
});

test('customer constraints distinguish contradictory times, ambiguity and a clear refusal', () => {
  const now = new Date('2026-12-11T12:00:00+07:00');
  assert.equal(extractEntities('What is on tomorrow? Only show things you can verify.', [], [], now).bookingCode, null);
  assert.equal(extractEntities('Verify my ticket code DAV-982134-VN.', [], [], now).bookingCode, 'DAV-982134-VN');
  assert.equal(customerTurnBoundary('Chỉ đúng 20h nhưng phải sau 21h', now)?.source, 'CONTEXT_CLARIFICATION');
  assert.equal(customerTurnBoundary('Mai muốn xem suất 8h', now)?.source, 'CONTEXT_CLARIFICATION');
  assert.equal(customerTurnBoundary('Mai khoảng 7 giờ lấy suất đó nha.', now)?.source, 'CONTEXT_CLARIFICATION');
  assert.equal(customerTurnBoundary('Mai muốn xem suất 8h tối.', now), null);
  assert.equal(customerTurnBoundary('Cùng phòng có chiếu lúc 12:43 ngày mai không?', now), null);
  assert.equal(readVisitLanguage('Suất 12:43 ngày mai',now).time.exactTime,'12:43');
  assert.equal(customerTurnBoundary('Mai muốn xem Moana 2 lúc 18h', now), null);
  assert.equal(readVisitLanguage('Mai muốn xem Moana 2 lúc 18h', now).date.dateKey, '2026-12-12');
  assert.equal(customerTurnBoundary('Thôi, đừng giới thiệu thêm phim', now)?.source, 'CUSTOMER_BOUNDARY');
  assert.equal(customerTurnBoundary('Bắp này có chứa sữa không?', now)?.source, 'KNOWLEDGE_UNVERIFIED');
  assert.equal(customerTurnBoundary('Ở rạp đang bốc khói, làm sao đây?', now)?.source, 'CUSTOMER_SAFETY');
  assert.equal(customerTurnBoundary('Rạp có phim nào cháy vé không?', now), null);
  assert.match(customerTurnBoundary('Mình đang nói chuyện với người thật hay trợ lý tự động?', now)?.reply,/AVEN.*trợ lý AI/);
});

test('current speech act takes priority over incidental dates and conflicting model routing', () => {
  const route = (text, model) => {
    const entities = read(text);
    return currentTurnIntent(text, entities, classifyIntent(text, entities), model, entities.matchedMovie);
  };
  const showing = { goal: 'lookup', intents: [INTENTS.SHOWTIME_SEARCH] };
  const social = { goal: 'talk', intents: [INTENTS.GENERAL_CHAT] };
  for (const text of ['Hôm nay mình rất phấn khởi.', 'Hom nay toi hoi buon.', 'I feel relieved today.']) {
    assert.equal(route(text, showing), INTENTS.GENERAL_CHAT);
    assert.equal(route(text, null), INTENTS.GENERAL_CHAT);
  }
  for (const text of ['Tìm ba vé ngồi gần nhau', 'Cho minh 4 ve ngoi canh nhau', 'Find two tickets so we can sit together']) {
    assert.equal(route(text, social), INTENTS.SEAT_AVAILABILITY);
    assert.equal(route(text, null), INTENTS.SEAT_AVAILABILITY);
  }
  assert.notEqual(route('Mình vui lắm, phim nào chiếu tối nay?', social), INTENTS.GENERAL_CHAT);
  assert.notEqual(route('Tối mai thì sao?', social), INTENTS.GENERAL_CHAT);
});

test('Semantic exclusions and running-time constraints must be evidenced by the current turn', () => {
  const question = 'Prioritize a movie under 100 minutes, but leave out Mufasa.';
  const candidate = validateTurnPlan(plan({ duration: 'under 100 minutes', exclude: 'leave out Mufasa' }), question);
  assert.ok(candidate);
  const entities = read(question);
  applyTurnEvidence(entities, candidate, read, movies);
  assert.equal(entities.matchedMovie, null);
  assert.deepEqual(entities.excludedMovieIds, ['1']);
  assert.equal(entities.maxDuration, 100);
  assert.equal(entities.budgetPlan.budget, null);
  assert.equal(validateTurnPlan(plan({ movie: 'Invented title' }), question), null);
  assert.deepEqual(validateTurnPlan(plan({request:question,age:'',tier:'Unused tier'}),question).evidence,{request:question});
  assert.equal(validateTurnPlan({ ...plan({}), intents: ['BOOKING_LOOKUP'] }, question), null);
});

test('an inferred genre stays optional while an explicit genre requirement is preserved', () => {
  const question = 'Something lighthearted, but only adventure.';
  const candidate = validateTurnPlan({ ...plan({}), preferences: [
    { key: 'comedy', direction: 'prefer', strength: 'strict', evidence: 'Something lighthearted' },
    { key: 'adventure', direction: 'prefer', strength: 'strict', evidence: 'only adventure' },
  ] }, question);
  assert.deepEqual(candidate.preferences, [
    { key: 'comedy', direction: 'prefer', strength: 'normal' },
    { key: 'adventure', direction: 'prefer', strength: 'strict' },
  ]);
});

test('compound seat quote retains exact time through an unavailable room change', () => {
  const now = new Date('2026-12-10T14:00:00+07:00');
  const seats = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6'].map((seatNumber,index)=>({seatNumber,row:'A',col:index+1,type:'STANDARD',status:'AVAILABLE'}));
  const slot = (showtimeId,time,roomType) => ({
    showtimeId,time,dayMinutes:Number(time.slice(0,2))*60,roomType,roomName:roomType,
    startTime:`2026-12-10T${time}:00+07:00`,date:'10/12/2026',dateKey:'2026-12-10',
    rawSeats:seats,bookingLink:'/booking/seat/'+showtimeId,priceStandard:roomType==='IMAX Laser'?110000:100000,
    format:roomType==='IMAX Laser'?'IMAX':'2D',availableSeats:seats.length,availableByTier:{STANDARD:seats.length},
  });
  const movie = {_id:'m',title:'Sandbox Feature',genre:'Adventure',
    showtimes:[slot('st_20','20:00','Dolby Atmos'),slot('st_22','22:00','IMAX Laser')]};
  const context = {movies:[movie],concessions:[{_id:'c',name:'Combo',category:'COMBO',price:65000,stock:3}]};
  const previous = {movieId:'m',conditions:{consultation:{movieId:'m',date:parseVietnameseDateFromText('hôm nay',now)}}};
  const turn = (message, visit) => {
    const parse = text=>extractEntities(text,[movie],[],now);
    const parsed = parse(message);
    const intent = classifyIntent(message,parsed);
    return resolveVisitQuery({message,parsed,previous:visit,context,now,intent,
      changes:readVisitChanges({message,parsed,parse,visit,intent,nowDate:now})});
  };
  const pair = turn('20h cho mình 2 ghế cạnh nhau',previous);
  assert.equal(pair.scope.showtimeId,'st_20');
  const listed = turn('Hôm nay có suất nào cho 2 người?', previous);
  assert.deepEqual(listed.scope.shownShowtimeIds, ['st_20','st_22']);
  const choice = turn('Lấy lựa chọn thứ hai.', { ...previous, conditions:{consultation:listed.scope} });
  assert.equal(choice.scope.showtimeId, 'st_22');
  assert.equal(choice.seatSuggestion, undefined);
  const view = turn('Mở góc nhìn ghế đó giúp mình.', { ...previous, conditions:{consultation:pair.scope} });
  assert.deepEqual(view.seatSuggestion, pair.seatSuggestion);
  const handoff = turn('Chốt hai ghế này, chuyển mình sang đặt vé.', { ...previous, conditions:{consultation:pair.scope} });
  assert.deepEqual(handoff.seatSuggestion,pair.seatSuggestion);
  assert.match(handoff.reply,/200\.000đ.*Tiếp tục đặt vé.*ghế chưa được giữ/);
  const disappeared = movie.showtimes.pop();
  const unavailable = turn('Chọn suất số 2.', { ...previous, conditions:{consultation:listed.scope} });
  assert.equal(unavailable.keepSelection, true);
  assert.match(unavailable.reply, /chưa xác minh/);
  movie.showtimes.push(disappeared);
  const initialQuote = turn('20h Dolby, 2 người, tối đa 300k cả bắp nước.', previous);
  assert.equal(initialQuote.intent, 'TICKET_PRICE');
  assert.equal(initialQuote.scope.budget, 300000);
  assert.equal(initialQuote.scope.showtimeId, 'st_20');
  const repeatedQuote = turn('Vậy kiểm tra hộ mình nhé.', { ...previous, conditions:{ consultation:initialQuote.scope } });
  assert.equal(repeatedQuote.intent, 'TICKET_PRICE');
  assert.match(repeatedQuote.reply, /265\.000/);
  const noCombo = turn('Mình không mua combo nữa.', { ...previous, conditions:{ consultation:initialQuote.scope } });
  assert.equal(noCombo.scope.showtimeId, 'st_20');
  assert.equal(noCombo.scope.quoteComboId, undefined);
  assert.match(noCombo.reply, /200\.000/);
  assert.doesNotMatch(noCombo.reply,/65\.000|265\.000/);
  const twoCombos = { ...initialQuote.scope, budget:500000, quoteComboQuantity:2 };
  const revised = turn('Thêm một người, combo vẫn giữ nguyên.', {
    ...previous, party:2, conditions:{ consultation:twoCombos },
  });
  assert.equal(revised.scope.party, 3);
  assert.equal(revised.scope.quoteComboQuantity, 2);
  assert.match(revised.reply, /430\.000/);
  const chosen = {...previous,conditions:{consultation:pair.scope}};
  const resumed = turn('Vậy kiểm tra hộ mình nhé.', chosen);
  assert.equal(resumed.scope.showtimeId, 'st_20');
  assert.equal(resumed.scope.party, 2);
  const fewer = turn('Thôi một người thôi.', { ...chosen, party: 2 });
  assert.equal(fewer.scope.party, 1);
  assert.equal(fewer.scope.showtimeId, 'st_20');
  assert.equal(fewer.scope.seatCodes.length, 1);
  const moved = turn('Dời sang mai.', chosen);
  assert.match(moved.reply, /11\/12/);
  assert.equal(moved.keepSelection, true);
  assert.match(moved.reply, /muốn mình kiểm tra một giờ hoặc loại phòng khác/);
  assert.equal(moved.scope.date.dateKey, '2026-12-10');
  assert.equal(moved.scope.time.exactTime, '20:00');
  assert.equal(moved.scope.showtimeId, 'st_20');
  const room = turn('Chuyển sang IMAX',chosen);
  assert.equal(room.keepSelection,true);
  assert.equal(room.scope.showtimeId,'st_20');
  assert.doesNotMatch(room.reply,/22:00/);
  const quote = turn('Tính luôn 2 vé và combo trong 300k, cho xem sơ đồ ghế',chosen);
  assert.equal(quote.intent,INTENTS.TICKET_PRICE);
  assert.equal(quote.scope.showtimeId,'st_20');
  assert.match(quote.reply,/265\.000đ/);
  const quoted = {...previous,conditions:{consultation:quote.scope}};
  const later = turn('Đồng ý đổi sang IMAX lúc 22h',quoted);
  assert.equal(later.scope.showtimeId,'st_22');
  assert.match(later.reply,/285\.000đ/);
  const tight = {...previous,conditions:{consultation:{...quote.scope,budget:270000}}};
  const over = turn('Đồng ý đổi sang IMAX lúc 22h',tight);
  assert.equal(over.keepSelection,true);
  assert.equal(over.scope.showtimeId,'st_20');
  assert.match(over.reply,/vượt ngân sách/);
  assert.equal(readVisitLanguage('Two adjacent seats at 6 pm, please',now).party,2);
  assert.ok(fallbackMoviePreferences('Thích phim vui nhộn').some(preference=>preference.key==='uplifting'));
});

test('Vietnamese visit revisions preserve the group and exclude early or undersized showtimes', () => {
  const now = new Date('2026-12-10T15:00:00+07:00');
  const slots = [['18:30', 10], ['19:00', 1], ['20:00', 7], ['21:00', 7]].map(([time,availableSeats],index)=>({
    showtimeId:'st_'+index,time,dayMinutes:Number(time.slice(0,2))*60+Number(time.slice(3)),
    roomName:'Phòng 04',startTime:`2026-12-10T${time}:00+07:00`,date:'10/12/2026',dateKey:'2026-12-10',
    bookingLink:'/booking/seat/st_'+index,availableSeats,priceFormatted:'100.000đ',
  }));
  const movie = {_id:'m',title:'Sandbox Feature',showtimes:slots};
  const visit = {movieId:'m',party:3,conditions:{consultation:{movieId:'m',party:3,date:parseVietnameseDateFromText('hôm nay',now)}}};
  const parse = text=>extractEntities(text,[movie],[],now);
  const outcome = message=>{
    const parsed = parse(message), intent = classifyIntent(message,parsed);
    const changes = readVisitChanges({message,parsed,parse,visit,intent,nowDate:now});
    return resolveVisitQuery({message,parsed,changes,intent,previous:visit,context:{movies:[movie]},now});
  };
  assert.equal(outcome('Từ 19h trở đi có suất nào?').scope.time.minMinutes,1140);
  assert.doesNotMatch(outcome('Từ 19h trở đi có suất nào?').reply,/18:30|19:00/);
  assert.match(outcome('Từ 18 đến 19h có suất nào?').reply,/18:30/);
  assert.doesNotMatch(outcome('Từ 18 đến 19h có suất nào?').reply,/20:00/);
  assert.doesNotMatch(outcome('Có suất trước 20h không?').reply,/20:00|21:00/);
  const revision='Có bạn bận rồi, còn 2 thôi.';
  assert.equal(readVisitChanges({message:revision,parsed:parse(revision),parse,visit,nowDate:now}).party,2);
  assert.equal(readVisitLanguage('Mở góc nhìn 3D từ ghế vừa chọn',now).party,undefined);
});

test('per-person bắp nước quote uses verified combos and loose stock, then reprices fewer guests', () => {
  const needs=readVisitFoodNeeds('Mỗi người một phần bắp và hai ly nước',[]);
  const menu=[
    {_id:'c',name:'Combo nhỏ',category:'COMBO',stock:3,price:65000,components:[
      {kind:'POPCORN',name:'Bắp',quantity:1},{kind:'DRINK',name:'Nước',quantity:1},
    ]},
    {_id:'p',name:'Bắp lẻ',category:'POPCORN',stock:10,price:52000},
    {_id:'d',name:'Nước lẻ',category:'DRINK',stock:3,price:25000},
    {_id:'unknown',name:'Combo rẻ',category:'COMBO',stock:10,price:1000},
  ];
  const quote=quoteVisitBasket(menu,needs,3);
  assert.equal(quote.price,270000);
  assert.deepEqual(quote.lines.map(row=>[row.product._id,row.quantity]),[['c',3],['d',3]]);
  assert.equal(quoteVisitBasket(menu,needs,2).price,180000);
  assert.equal(quoteVisitBasket(menu.filter(item=>item._id!=='d'),needs,3).state,'UNAVAILABLE');
  assert.equal(quoteVisitBasket(menu,readVisitFoodNeeds('Mỗi người một bắp và nước',[]),3).state,'MISSING_QUANTITY');
  const mixed=readVisitFoodNeeds('Mỗi người một bắp, cả nhóm hai ly nước',[]);
  assert.deepEqual(quoteVisitBasket(menu,mixed,3).requested.map(row=>row.quantity),[3,2]);
  assert.equal(quoteVisitBasket(menu,readVisitFoodNeeds('Mỗi người một nước, ăn chung bắp',[]),3).state,'MISSING_QUANTITY');
  assert.deepEqual(quoteVisitBasket(menu,readVisitFoodNeeds('Mỗi người một nước, ăn chung một bắp',[]),3).requested.map(row=>row.quantity),[1,3]);
});

test('Continuation snapshots isolate mutations and reject an unknown version', () => {
  const original = { continuation: 'old', budgetPlan: { headcount: 2, comboQuantity: 1 } };
  const snapshot = snapshotConversation(original);
  original.budgetPlan.headcount = 3;
  const first = restoreConversation(snapshot);
  assert.equal(first.continuation, undefined);
  assert.equal(first.budgetPlan.headcount, 2);
  first.budgetPlan.comboQuantity = 0;
  assert.equal(restoreConversation(snapshot).budgetPlan.comboQuantity, 1);
  assert.equal(restoreConversation({ version: 2, state: original }), null);
  const history = [{ sender: 'user', text: 'Tra suất tối' }];
  const withHistory = snapshotConversation(original, history);
  history[0].text = 'Changed';
  assert.equal(withHistory.history[0].text, 'Tra suất tối');
});

test('A room revision retains party, price cap and combo until the customer removes them', () => {
  const previous = { headcount: 3, budget: 420000, comboQuantity: 2, comboId: 'verified', roomType: 'DOLBY' };
  const next = mergeBudgetConstraints({ roomType: 'IMAX', comboQuantity: 0 }, previous, {
    comboChanged: false, cleared: [],
  });
  assert.equal(next.headcount, 3);
  assert.equal(next.budget, 420000);
  assert.equal(next.roomType, 'IMAX');
  assert.equal(next.comboQuantity, 2);
  assert.equal(next.comboId, 'verified');
  assert.equal(mergeBudgetConstraints({}, next, { comboChanged: true, cleared: ['combo'] }).comboQuantity, 0);
});

test('A social response cannot attach links or numerical offers', () => {
  const question = 'Mình ghé nói chuyện một chút thôi.';
  const social = { ...plan({}), intents: ['GENERAL_CHAT'] };
  assert.equal(validateTurnPlan({ ...social, socialReply: 'Mình ở đây, bạn cứ chia sẻ nhé.' }, question).socialReply,
    'Mình ở đây, bạn cứ chia sẻ nhé.');
  assert.equal(validateTurnPlan({ ...social, socialReply: '[Vé 50k](/booking)' }, question).socialReply, null);
});

test('A general outing cannot start discovery and a later preference revises an active selection', () => {
  const signals = { cinema: false, invitation: false, lookup: false, hasBudget: false };
  const guess = { goal: 'choose_movie', preferences: [] };
  assert.equal(resolveMovieConversation(null, guess, signals).goal, 'talk');
  const deciding = resolveMovieConversation(null, guess, { ...signals, cinema: true });
  assert.equal(deciding.goal, 'consider_visit');
  const choosing = resolveMovieConversation(deciding, guess, { ...signals, invitation: true });
  assert.equal(choosing.goal, 'choose_movie');

  const candidate = { ...plan({}), goal: 'choose_movie', preferences: [
    { key: 'violence', direction: 'avoid', strength: 'normal', evidence: 'should be light on fighting' },
    { key: 'romance', direction: 'prefer', strength: 'strict', evidence: 'must be romantic' },
  ] };
  const valid = validateTurnPlan(candidate, 'Something that should be light on fighting.');
  const refined = resolveMovieConversation(choosing, valid, signals);
  assert.deepEqual(refined.preferences, [{ key: 'violence', direction: 'avoid', strength: 'normal' }]);
  assert.equal(violatesMoviePreference({ genre: 'Action' }, refined.preferences), true);
  assert.equal(matchesGenre({ genre: 'Horror, Action' }, 'hành động'), true);
  assert.equal(violatesMoviePreference({ genre: 'Adventure' }, refined.preferences), false);

  const fallback = resolveMovieConversation({ goal: 'talk' }, null, {
    ...signals, invitation: true, ruleRecommendation: true,
    fallbackPreferences: fallbackMoviePreferences('Something adventurous, but no horror.'),
  });
  assert.equal(fallback.goal, 'choose_movie');
  assert.equal(violatesMoviePreference({ genre: 'Kinh dị' }, fallback.preferences), true);
  assert.equal(fallbackMoviePreferences('A lighthearted movie').some(preference => preference.key === 'uplifting'), true);
  assert.equal(fitsFallbackMood({ genre: 'Adventure', description: 'A violent battle.' }), false);
  assert.equal(fitsFallbackMood({ genre: 'Phiêu lưu', description: 'A journey with a friend.' }), true);
});

test('A comparison retains its verified winner and asks when several films share a bare reference', () => {
  const movies = [
    { _id: 'b', title: 'Blue Sky', genre: 'Adventure', duration: 120 },
    { _id: 'a', title: 'Green City', genre: 'Comedy', duration: 96 },
  ];
  const ordered = comparisonMovies('Green City với Blue Sky', movies);
  assert.deepEqual(ordered.map(movie => movie._id), ['a', 'b']);
  const result = buildMovieComparison({ movies: ordered, shortest: true, language: 'vi' });
  assert.equal(result.movieId, 'a');
  assert.match(result.reply, /Mình chọn \*\*Green City\*\* vì phim có thời lượng ngắn nhất/);
  assert.deepEqual(referToRecommendation('Phim đó chiếu lúc nào?', null, result), { ambiguous: true });
  assert.deepEqual(referToRecommendation('Phim đó chiếu lúc nào?', { referenceTarget: 'recommended' }, result),
    { ambiguous: true });
  assert.equal(referToRecommendation('Phim bạn đề xuất chiếu lúc nào?', null, result).movieId, 'a');
  assert.deepEqual(referToRecommendation('Bạn đề xuất phim nào vui cho tối nay?', null, result), {});
  assert.deepEqual(referToRecommendation('Phim Blue Sky thì sao?', null, result, movies[0]), {});
});

test('The visit survives unrelated intents and reselects a refreshed option without changing chronological order', () => {
  const starting = { visit: { movieId: 'film', party: 2, adjacent: true, conversation: { preferences: [{ key: 'music' }] },
    time: parseClockBound('after 7 pm'), plan: { headcount: 2, budget: 300000, comboQuantity: 1 },
    activeOptionId: 'latest', options: [{ showtimeId: 'earlier', movieId: 'film' }, { showtimeId: 'latest', movieId: 'film' }] } };
  const unrelated = finishVisitTurn(starting, { intent: 'MOVIE_DETAIL', sessionContext: { activeMovieId: 'other' } }).sessionContext;
  assert.equal(unrelated.activeMovieId, starting.visit.movieId);
  assert.equal(unrelated.visit.movieId, 'film');
  assert.equal(unrelated.visit.party, 2);
  assert.equal(unrelated.visit.adjacent, true);
  assert.equal(unrelated.visit.time.minMinutes, 1141);
  assert.equal(unrelated.movieConversation.preferences[0].key, 'music');
  assert.equal(unrelated.budgetPlan.selectedShowtimeId, 'latest');
  const checked = finishVisitTurn(unrelated, { intent: 'BUDGET_PLANNER',
    sessionContext: { budgetPlan: unrelated.budgetPlan },
    richCard: { withinBudget: true, bookingLink: '/booking/seat/earlier', movie: { movieId: 'film' },
      showtime: { showtimeId: 'earlier' } },
  }, { confirm: true }).sessionContext;
  assert.deepEqual(checked.visit.options.map(option => option.showtimeId), ['earlier', 'latest']);
  assert.equal(checked.visit.confirmedOptionId, 'earlier');
  assert.equal(restoreVisitSession(restoreConversation(snapshotConversation(checked))).budgetPlan.selectedShowtimeId, 'earlier');
});

test('Visit changes retain a child and a cost ceiling while changing headcount and clearing concessions', () => {
  const prior = { party: 4, conditions: { party: 4, childAge: 8, budget: 500000, comboQuantity: 1,
    adjacent: true, date: { dateKey: '2026-12-10' } }, plan: { budget: 500000 } };
  const pick = message => readVisitChanges({ message, parsed: read(message), parse: read, visit: prior, intent: 'UNKNOWN' });
  assert.equal(pick('Một người bận rồi, chỉ còn 3 khách.').party, 3);
  const next = mergeVisitConditions(prior, { ...pick('Còn 3 khách.'), ...pick('Bỏ combo, ưu tiên ghế VIP.') });
  assert.equal(next.party, 3);
  assert.equal(next.childAge, 8);
  assert.equal(next.budget, 500000);
  assert.equal(next.comboQuantity, 0);
  assert.deepEqual(next.tier, { value: 'VIP', strength: 'preferred' });
  assert.equal(next.adjacent, true);
  assert.equal(mergeVisitConditions({ conditions: next }, { date: null }).date, null);
  assert.equal(moviePermittedForAge({ verifiedAgeRating: 'T13' }, next.childAge), false);
  assert.equal(moviePermittedForAge({ verifiedAgeRating: null, ageRating: 'P' }, next.childAge), false);
  assert.equal(moviePermittedForAge({ verifiedAgeRating: 'P' }, next.childAge), true);
});

test('Grounded semantic facts retain the whole party, coordinated ages and the local visit date', () => {
  const now = new Date('2026-12-09T18:00:00Z'); // Already 10 December in Vietnam.
  const query = 'Mai khoảng 7 giờ tối, mình dẫn ba đứa em 6, 8 và 11 tuổi.';
  const parse = text => extractEntities(text, [{ _id: 'mai', title: 'Mai' }], [], now);
  const candidate = { ...plan({ party: 'mình dẫn ba đứa em', date: 'Mai', time: 'khoảng 7 giờ tối',
    age: '6, 8 và 11 tuổi' }), visitFacts: { partyTotal: 4, childAges: [6, 8, 11], dayOffset: 1,
    clockMinutes: 1140, approximateTime: true } };
  for (const semantic of [validateTurnPlan(candidate, query), null]) {
    const changes = readVisitChanges({ message: query, parsed: parse(query), parse, semantic,
      intent: 'MOVIE_RECOMMENDATION', nowDate: now });
    assert.equal(changes.party, 4);
    assert.deepEqual(changes.childAges, [6, 8, 11]);
    assert.equal(changes.date.dateKey, '2026-12-11');
    assert.deepEqual(changes.time, { type: 'PERIOD', minMinutes: 1110, maxMinutes: 1170,
      label: 'khoảng 19:00', labelEn: 'around 19:00' });
  }
  assert.equal(readVisitLanguage('Phim Mai phát hành khi nào?', now).date, null);
  assert.equal(readVisitLanguage('Hai anh em có 400k.', now).party, 2);
  const eveningOnly = validateTurnPlan({ ...plan({ time: 'tối' }), visitFacts: { clockMinutes: 1080 } },
    'Mình muốn xem vào buổi tối.');
  assert.equal(eveningOnly.visitFacts.clockMinutes, undefined);
  const unknown = 'Gia đình mình có ngân sách 600k.';
  assert.equal(readVisitChanges({ message: unknown, parsed: parse(unknown), parse, intent: 'BUDGET_PLANNER' }).party, undefined);
});

test('Comparative clock bounds retain strict ranges in Vietnamese and English', () => {
  assert.equal(parseClockBound('tre hon 19 gio').minMinutes, 1141);
  assert.equal(parseClockBound('earlier than 7:30 pm').maxMinutes, 1169);
});

test('Vietnamese preferences do not introduce abbreviated English weekdays', () => {
  const now = new Date('2026-12-09T20:14:00+07:00');
  assert.equal(parseVietnameseDateFromText('ghe sat nhau', now), null);
  assert.equal(parseVietnameseDateFromText('thu gian', now), null);
  assert.equal(parseVietnameseDateFromText('on Thu', now).dateKey, '2026-12-10');
  assert.equal(parseVietnameseDateFromText('on Sat', now).dateKey, '2026-12-12');
  assert.equal(parseTimeFilterFromText('toi hom nay').period, 'EVENING');
});


test('explicit catalogue genres constrain recommendations even when the customer mentions a mood or companion', async () => {
  const films = [
    {_id:'000000000000000000000071', title:'Vệt Tím', genre:'Thriller, Action', status:'NOW_SHOWING', showtimes:[], description:'Một cuộc điều tra.'},
    {_id:'000000000000000000000072', title:'Mùa Đi Học', genre:'Drama', status:'NOW_SHOWING', showtimes:[], description:'Một bộ phim nhẹ nhàng.'},
  ];
  const ask = message => generateChatResponse(message, [], {}, {
    aiFirst:true, skipLog:true, authenticatedUser:null, mockConfig:{isEnabled:true},
    mockContext:{movies:films,nowIso:'2026-12-10T07:20:00Z'}, nowDate:new Date('2026-12-10T07:20:00Z'),
  });
  const suspense = await ask('Có phim giật gân nào để xem với gia đình không?');
  assert.match(suspense.reply,/Vệt Tím/);
  assert.doesNotMatch(suspense.reply,/Mùa Đi Học/);
  assert.equal((suspense.reply.match(/Vệt Tím/g)||[]).length,1);
  const action = await ask('Gợi ý phim hành động để cả nhà đi xem cùng nhau.');
  assert.match(action.reply,/Vệt Tím/);
  assert.doesNotMatch(action.reply,/Mùa Đi Học/);
  const unavailable = await ask('Gợi ý phim nhạc kịch đang chiếu cho mình.');
  assert.match(unavailable.reply,/chưa tìm thấy|chưa có/i);
  assert.doesNotMatch(unavailable.reply,/Vệt Tím|Mùa Đi Học/);
});

test('fallback distinguishes thanks, sadness and frustration without touching the catalogue', async () => {
  const ask = message => generateChatResponse(message, [], {}, {
    aiFirst:true, skipLog:true, authenticatedUser:null, mockConfig:{isEnabled:true},
    mockContext:{movies:[]}, nowDate:new Date('2026-12-10T07:20:00Z'),
  });
  for (const [message, expected] of [
    ['Cảm ơn bạn nha, ổn rồi!', /không có gì/i],
    ['Mình rõ chuyện rồi, đa tạ bạn nha.', /không có gì/i],
    ['Mình buồn vì vừa cãi nhau với bạn thân.', /người thân thiết|day dứt/i],
    ['Tui bực quá, cả ngày chẳng suôn sẻ.', /bực|khó chịu/i],
  ]) {
    const answer = await ask(message);
    assert.equal(answer.intent,INTENTS.GENERAL_CHAT);
    assert.match(answer.reply,expected);
    assert.deepEqual(answer.movieCards,[]);
  }
});

test('an explicit stocked combo stays in the basket even when buying singles costs less', () => {
  const needs = readVisitFoodNeeds('Cả nhóm một phần bắp và hai ly nước', []);
  const combo = {_id:'combo',category:'COMBO',price:65000,stock:1,
    components:[{kind:'POPCORN',quantity:1},{kind:'DRINK',quantity:2}]};
  const items = [
    {_id:'p',category:'POPCORN',price:10000,stock:8},
    {_id:'d',category:'DRINK',price:10000,stock:8},
    combo,
  ];
  assert.equal(quoteVisitBasket(items,needs,2).price,30000);
  const quote = quoteVisitBasket(items,needs,2,{id:'combo',quantity:1});
  assert.equal(quote.price,65000);
  assert.deepEqual(quote.lines.map(({product,quantity})=>[product._id,quantity]),[['combo',1]]);
  assert.equal(quoteVisitBasket(items.slice(0,2),needs,2,{id:'combo',quantity:1}).state,'UNAVAILABLE');
  assert.equal(quoteVisitBasket(items,needs,2,{id:'combo',quantity:2}).state,'UNAVAILABLE');
});

test('an explicit caramel serving compares checkout prices including the per-unit surcharge', () => {
  const needs=readVisitFoodNeeds('Một bắp Caramel và hai ly nước, không quá 200k.',[]);
  const items=[
    {name:'Bắp rang (Bơ / Caramel)',category:'POPCORN',price:40000,stock:null},
    {name:'Nước ngọt',category:'DRINK',price:25000,stock:null},
    {name:'Combo Giờ Vàng',category:'COMBO',price:64000,stock:null,components:[
      {name:'Bắp rang',kind:'POPCORN',quantity:1,options:['Bơ','Caramel']},
      {name:'Nước ngọt',kind:'DRINK',quantity:1},
    ]},
  ];
  const quote=quoteVisitBasket(items,needs,2);
  assert.equal(quote.price,94000);
  assert.match(describeVisitBasket(quote),/phụ thu Caramel 5\.000đ\/món/);
  assert.equal(quoteVisitBasket(items.slice(0,2),needs,2).price,95000);
  const unselected=readVisitFoodNeeds('Một bắp Caramel hoặc bơ và hai ly nước.',[{kind:'POPCORN',detail:'Caramel'}]);
  assert.equal(quoteVisitBasket(items,unselected,2).price,89000);
});


test('a new clock checks the selected room and keeps the earlier quote until the customer confirms', () => {
  const now = new Date('2026-12-10T02:00:00Z');
  const date = parseVietnameseDateFromText('hôm nay', now);
  const slot = (showtimeId,time,roomType,availableSeats) => ({
    showtimeId,time,roomType,roomName:roomType,availableSeats,format:roomType==='Gold Class'?'GOLD_CLASS':'IMAX',
    startTime:'2026-12-10T'+time+':00+07:00',date:'10/12/2026',dateKey:date.dateKey,
    dayMinutes:time.split(':').reduce((a,b)=>a*60+Number(b),0),
    bookingLink:availableSeats?'/booking/seat/'+showtimeId:null,
    saleStatus:'OPEN_FOR_SALE',seatsInitialized:true,priceFormatted:'100.000đ',
  });
  const movie = {_id:'film',title:'Thung Lũng Mây',showtimes:[
    slot('st_initial','11:45','IMAX Laser',88),
    slot('st_sold','12:45','IMAX Laser',0),
    slot('st_gold','12:45','Gold Class',88),
    slot('st_later','13:15','IMAX Laser',88),
  ]};
  const consultation = {movieId:'film',date,roomType:'IMAX Laser',showtimeId:'st_initial',party:2,
    time:{type:'EXACT',exactTime:'11:45',minMinutes:705,maxMinutes:705},
    quoteComboId:'combo-original',quoteComboQuantity:1,seatCodes:['D1','D2']};
  const parse = query => extractEntities(query,[movie],[],now);
  const ask = (message,pendingScreening) => {
    const previous = {movieId:'film',conditions:{consultation,pendingScreening}};
    const parsed = parse(message), intent = classifyIntent(message,parsed);
    const changes = readVisitChanges({message,parsed,parse,visit:previous,intent,nowDate:now});
    return resolveVisitQuery({message,parsed,changes,intent,previous,context:{movies:[movie]},now});
  };
  const sold = ask('12:45 ấy');
  assert.match(sold.reply,/hết ghế/);
  const direct = 'Hôm nay 12:45 phòng IMAX Laser phim Thung Lũng Mây còn chỗ không?';
  const parsed = parse(direct);
  const availability = resolveVisitQuery({message:direct,parsed,
    changes:readVisitChanges({message:direct,parsed,parse,intent:INTENTS.SEAT_AVAILABILITY,nowDate:now}),
    intent:INTENTS.SEAT_AVAILABILITY,context:{movies:[movie]},now});
  assert.match(availability.reply,/12:45.*IMAX Laser.*hết ghế/s);
  assert.doesNotMatch(availability.reply,/Gold/);
  assert.doesNotMatch(sold.reply,/Gold|Combo|Tổng/);
  assert.equal(sold.keepSelection,true);
  assert.equal(sold.pendingScreening.time.exactTime,'12:45');
  assert.match(ask('Còn ghế không?',sold.pendingScreening).reply,/hết ghế/);
  const missing = ask('Suất 14:35 hôm nay',sold.pendingScreening);
  assert.match(missing.reply,/chưa có suất/i);
  assert.doesNotMatch(missing.reply,/hết ghế|Gold/);
  const another = ask('Suất 13:15 hôm nay',sold.pendingScreening);
  assert.match(another.reply,/13:15.*IMAX Laser/);
  assert.equal(another.keepSelection,true);
  assert.equal(consultation.showtimeId,'st_initial');
  const agreed = ask('Đổi sang Gold Class',sold.pendingScreening);
  assert.equal(agreed.scope.showtimeId,'st_gold');
  assert.equal(agreed.scope.time.exactTime,'12:45');
  assert.equal(agreed.scope.quoteComboId,'combo-original');
  assert.equal(agreed.pendingScreening,null);
});

test('large ticket counts are read without changing group limits for the price planner', () => {
  assert.equal(readLargeVisitGroup('Mình muốn đặt tám mươi tám chỗ ngồi.'),88);
  const request = 'Đoàn mình đi tám mươi tám người.';
  const parse = text=>extractEntities(text,[]);
  const interpretation = validateTurnPlan({ ...plan({party:'tám mươi tám người'}), visitFacts:{partyTotal:8} },request);
  assert.equal(readVisitChanges({message:request,parsed:parse(request),parse,semantic:interpretation,
    visit:{conditions:{party:3}},intent:INTENTS.SEAT_AVAILABILITY}).party,undefined);
  assert.equal(readLargeVisitGroup('Đoàn mình cần một trăm lẻ năm vé.'),105);
  assert.equal(readLargeVisitGroup('We need eighty-six adjacent seats.'),86);
  assert.equal(readLargeVisitGroup('Ly nước giá 88k cho hai người.'),null);
  assert.equal(readLargeVisitGroup('Phòng còn 17 ghế không?'),null);
});

test('content request, room browsing and social turns keep the pending lookup independent', async () => {
  const nowDate=new Date('2026-12-10T02:00:00Z');
  const available=(showtimeId,time,roomType,seats)=>({
    showtimeId,time,roomType,roomName:roomType,format:roomType==='IMAX Laser'?'IMAX':'GOLD_CLASS',
    startTime:'2026-12-10T'+time+':00+07:00',dateKey:'2026-12-10',date:'10/12/2026',
    dayMinutes:time.split(':').reduce((a,b)=>a*60+Number(b),0),
    bookingLink:seats?'/booking/seat/'+showtimeId:null, availableSeats:seats,totalSeats:88,seatsInitialized:true,
    saleStatus:'OPEN_FOR_SALE',priceFormatted:'100.000đ',priceStandard:100000,
  });
  const film={_id:'000000000000000000000071',title:'Vệt Chớp Xa',status:'NOW_SHOWING',genre:'Thriller',
    showtimes:[available('st_a','14:25','IMAX Laser',0),available('st_b','18:00','IMAX Laser',88),
      available('st_c','14:25','Gold Class',88)]};
  const light={_id:'000000000000000000000072',title:'Khu Vườn Lặng',status:'NOW_SHOWING',genre:'Animation',showtimes:[]};
  const options={aiFirst:true,skipLog:true,authenticatedUser:null,mockConfig:{isEnabled:true},nowDate,
    mockContext:{movies:[film,light],nowIso:nowDate.toISOString()}};
  const ask=(text,past)=>generateChatResponse(text,[],{},{...options,sessionContext:past?.sessionContext});
  const content=await ask('Tui muốn xem một bộ phim nghẹt thở.');
  assert.equal(content.intent,INTENTS.MOVIE_RECOMMENDATION);
  assert.match(content.reply,/Vệt Chớp Xa/);
  assert.doesNotMatch(content.reply,/Khu Vườn Lặng/);
  const room=await ask('Phòng IMAX.',content);
  assert.equal(room.sessionContext.visit.conditions.consultation.roomType,'IMAX Laser');
  const show=await ask('Suất 14:25 hôm nay',room);
  assert.match(show.reply,/14:25.*hết ghế/);
  assert.doesNotMatch(show.reply,/Gold Class/);
  assert.equal(show.sessionContext.visit.conditions.pendingScreening.roomType,'IMAX Laser');
  const conditional=await ask('Suất 14:25 ấy, nếu hết thì khoan đổi nhé.',room);
  assert.match(conditional.reply,/14:25.*hết ghế/);
  assert.doesNotMatch(conditional.reply,/Gold Class|booking\/seat/);
  assert.equal(conditional.sessionContext.visit.conditions.pendingScreening.roomType,'IMAX Laser');
  const thanks=await ask('Tui cảm ơn vì đã kiểm tra lịch chiếu.',show);
  assert.equal(thanks.intent,INTENTS.GENERAL_CHAT);
  assert.match(thanks.reply,/Không có gì/);
  assert.deepEqual(thanks.sessionContext.visit.conditions.pendingScreening,show.sessionContext.visit.conditions.pendingScreening);
  const group=await ask('Mình muốn đặt tám mươi tám ghế.',thanks);
  assert.equal(group.intent,INTENTS.SEAT_AVAILABILITY);
  assert.match(group.reply,/88 ghế.*còn 0 ghế trống/);
  assert.doesNotMatch(group.reply,/booking\/seat|Gold Class/);
  const anotherTime=await ask('Suất 18:00 hôm nay',group);
  assert.match(anotherTime.reply,/88 ghế.*còn 88 ghế trống/);
  assert.match(anotherTime.reply,/booking\/seat\/st_b/);
  const oversize=await ask('Một trăm lẻ năm vé.',anotherTime);
  assert.match(oversize.reply,/105 ghế.*88 ghế/);
  assert.doesNotMatch(oversize.reply,/booking\/seat/);
  assert.match((await ask('Tui phát cáu vì bị đồng nghiệp đổ lỗi.')).reply,/chỗ làm|khó chịu/);
  assert.match((await ask('Mình chùng lòng vì vừa cãi nhau với bạn thân.')).reply,/người thân thiết|day dứt/);
});

test('open-ended film requests and explicitly named missing films take different routes', async () => {
  const ask = (message, sessionContext) => generateChatResponse(message, [], {}, {
    aiFirst:true, skipLog:true, authenticatedUser:null, mockConfig:{isEnabled:true},
    mockContext:{movies:[]}, sessionContext,
  });
  for (const message of [
    'Muốn xem một bộ phim để đầu óc được nghỉ một lát.',
    'Có bộ nào coi xong thấy lòng nhẹ tênh không?',
  ]) {
    const result = await ask(message);
    assert.equal(result.intent, INTENTS.MOVIE_RECOMMENDATION);
    assert.equal(result.source, 'CONTEXT_CLARIFICATION');
    assert.equal(result.movieCards.length, 0);
    const preference = await ask('Nhẹ nhàng thôi.', result.sessionContext);
    assert.equal(preference.intent, INTENTS.MOVIE_RECOMMENDATION);
  }
  const ambiguous = await ask('Muốn xem phim có đoạn kết khiến mình còn suy nghĩ mãi.');
  assert.match(ambiguous.reply, /phim cụ thể|gợi ý/i);
  assert.doesNotMatch(ambiguous.reply, /không có trong danh sách/);
  assert.equal(ambiguous.movieCards.length, 0);
  const named = await ask('Phim tên “Đèn Ngoài Khơi” có suất nào hôm nay?');
  assert.match(named.reply, /Đèn Ngoài Khơi.*không có trong danh sách/);
  assert.equal(named.movieCards.length, 0);
});

test('validated movie discovery controls the read path despite a parser showtime guess', async t => {
  const env = { AVEN_LLM_PROVIDER:'gemini', GEMINI_API_KEY:'fixture-local-no-network',AVEN_AI_REQUESTS_PER_MINUTE:'12' };
  for (const [name,value] of Object.entries(env)) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }
  const transport = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(new URL(url).hostname, 'generativelanguage.googleapis.com');
    const { question } = JSON.parse(JSON.parse(options.body).contents[0].parts[0].text);
    const plan = question === 'Phòng Dolby còn suất nào?' ? {
      intents:[INTENTS.ROOM_INFO], operation:'ask', style:'normal', goal:'lookup',
      socialReply:'', evidence:{request:'Phòng Dolby',room:'Dolby'},
    } : {
      intents:[INTENTS.MOVIE_RECOMMENDATION], operation:'ask', style:'normal',
      goal:'choose_movie', socialReply:'', evidence:{request:'xem phim cho đầu óc nhẹ bớt'},
      preferences:[{key:'uplifting', direction:'prefer', strength:'normal', evidence:'cho đầu óc nhẹ bớt'}],
      recommendations:[1],
    };
    return new Response(JSON.stringify({candidates:[{content:{parts:[{functionCall:{name:'route_public_cinema_request',args:plan}}]}}]}));
  });
  const title = 'Một Ngày Nắng';
  const nowDate = new Date('2026-12-10T02:00:00Z');
  const result = await generateChatResponse('xem phim cho đầu óc nhẹ bớt', [], {}, {
    aiFirst:true, skipLog:true, authenticatedUser:null, mockConfig:{isEnabled:true},
    nowDate, mockContext:{nowIso:nowDate.toISOString(),movies:[{
      _id:'000000000000000000000091',title,genre:'Comedy',status:'NOW_SHOWING',ageRating:'P',duration:95,
      description:'Một chuyến đi vui tươi của hai người bạn.',showtimes:[{
        showtimeId:'st_sunny',startTime:'2026-12-10T12:00:00+07:00',dateKey:'2026-12-10',date:'10/12/2026',
        time:'12:00',dayMinutes:720,roomType:'Dolby Atmos',roomName:'Dolby Atmos',format:'2D',
        saleStatus:'OPEN_FOR_SALE',priceStandard:100000,availableSeats:3,bookingLink:'/booking/seat/st_sunny',
      }]}]},
  });
  assert.equal(transport.mock.callCount(), 1);
  assert.equal(result.intent, INTENTS.MOVIE_RECOMMENDATION);
  assert.match(result.reply, /Một Ngày Nắng/);
  assert.doesNotMatch(result.reply, /không có trong danh sách/);

  const query = 'Phòng Dolby còn suất nào?';
  assert.equal(classifyIntent(query,extractEntities(query,[],[],nowDate)), INTENTS.SHOWTIME_SEARCH);
  const room = await generateChatResponse(query, [], {}, {
    aiFirst:true, skipLog:true, authenticatedUser:null, mockConfig:{isEnabled:true}, nowDate,
    sessionContext:result.sessionContext, mockContext:{nowIso:nowDate.toISOString(),movies:[],rooms:[]},
  });
  assert.equal(transport.mock.callCount(), 2);
  assert.equal(room.intent, INTENTS.ROOM_INFO);
});

test('AVEN scoped fixes: negative film preferences exclude intensity in fallback', () => {
  const preferences = fallbackMoviePreferences('Mình muốn phim dễ chịu, đừng quá hồi hộp nhé.');
  assert.equal(preferences.find(item => item.key === 'intensity')?.direction, 'avoid');
  assert.equal(violatesMoviePreference({genre:'Action'}, preferences), true);
  const affirmative = fallbackMoviePreferences('Phim đúng kiểu hồi hộp mình thích.');
  assert.equal(affirmative.find(item => item.key === 'intensity')?.direction, 'prefer');
  assert.deepEqual(requestedMovieGenres('Tìm phim cho nhóm, đừng chọn phim kinh dị.'), []);
});

test('AVEN scoped fixes: specific room experience wins over generic cinema amenities', async () => {
  const query = 'Rạp có gì hay về âm thanh trong phòng Dolby?';
  const parsed = extractEntities(query, []);
  assert.equal(parsed.roomSubQuery, 'DOLBY_DETAIL');
  assert.equal(classifyIntent(query, parsed), INTENTS.ROOM_INFO);
  const nowDate = new Date('2026-12-10T02:00:00Z');
  const result = await generateChatResponse(query, [], {}, {
    aiFirst:true, skipLog:true, authenticatedUser:null, nowDate, mockConfig:{isEnabled:true},
    mockContext:{nowIso:nowDate.toISOString(),movies:[],roomSummary:{totalRooms:1,activeRooms:1,
      maintenanceRooms:0,roomTypes:[{roomType:'Dolby Atmos',totalCount:1,totalSeatsPerRoom:88}]}},
  });
  assert.equal(result.intent, INTENTS.ROOM_INFO);
  assert.match(result.reply, /Dolby Atmos.*âm thanh vòm/s);
  assert.equal(classifyIntent('Rạp gửi xe ở đâu?',extractEntities('Rạp gửi xe ở đâu?',[])), INTENTS.CINEMA_LOCATION);
});

test('AVEN scoped fixes: contacting staff returns the existing support links', async () => {
  const query = 'Cho mình gửi tin nhắn trực tiếp cho bộ phận hỗ trợ ở mục nào?';
  const result = await generateChatResponse(query, [], {}, {
    aiFirst:true, skipLog:true, authenticatedUser:null, mockConfig:{isEnabled:true}, mockContext:{movies:[]},
  });
  assert.equal(result.intent, INTENTS.CUSTOMER_SUPPORT);
  assert.match(result.reply, /#live-staff-chat/);
  assert.match(result.reply, /\/support/);
});

test('AVEN scoped fixes: semantic budget verifies the required drinks before showing a total', async t => {
  for (const [name, value] of Object.entries({AVEN_LLM_PROVIDER:'gemini',GEMINI_API_KEY:'fixture-local-no-network',AVEN_AI_REQUESTS_PER_MINUTE:'12'})) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }
  const message = 'Tối nay hai người, hai vé với hai ly nước, tổng dưới 330 nghìn.';
  const transport = t.mock.method(globalThis,'fetch',async url => {
    assert.equal(new URL(url).hostname, 'generativelanguage.googleapis.com');
    const plan = {intents:[INTENTS.SHOWTIME_SEARCH,INTENTS.BUDGET_PLANNER],operation:'ask',style:'normal',goal:'plan_budget',socialReply:'',
      evidence:{party:'hai người',budget:'dưới 330 nghìn',date:'Tối nay',request:'hai vé với hai ly nước'},
      visitFacts:{partyTotal:2,dayOffset:0}};
    return new Response(JSON.stringify({candidates:[{content:{parts:[{functionCall:{name:'route_public_cinema_request',args:plan}}]}}]}));
  });
  const nowDate = new Date('2026-12-10T02:00:00Z');
  const slot = {showtimeId:'st_budget',time:'19:00',dayMinutes:1140,dateKey:'2026-12-10',date:'10/12/2026',
    startTime:'2026-12-10T19:00:00+07:00',roomType:'Dolby Atmos',roomName:'Dolby Atmos',format:'2D',
    bookingLink:'/booking/seat/st_budget',priceStandard:85000,priceFormatted:'85.000đ',availableSeats:6,
    totalSeats:6,seatsInitialized:true,saleStatus:'OPEN_FOR_SALE',
    rawSeats:['A1','A2','A3','A4','A5','A6'].map((seatNumber,col)=>({seatNumber,row:'A',col:col+1,type:'STANDARD',status:'AVAILABLE'}))};
  const movies = [{_id:'000000000000000000000071',title:'Sóng Ngoài Vịnh',status:'NOW_SHOWING',showtimes:[slot]}];
  const ask = stock => generateChatResponse(message,[],{},{
    aiFirst:true,skipLog:true,authenticatedUser:null,nowDate,mockConfig:{isEnabled:true},
    mockContext:{movies,nowIso:nowDate.toISOString(),concessions:[{_id:'drink',name:'Nước ngọt',category:'DRINK',price:20000,stock}]},
  });
  const available = await ask(3);
  assert.equal(available.intent, INTENTS.BUDGET_PLANNER);
  assert.match(available.reply, /2 nước.*210\.000đ/s);
  const unavailable = await ask(1);
  assert.equal(unavailable.intent, INTENTS.BUDGET_PLANNER);
  assert.match(unavailable.reply, /Tiền vé đã xác minh là 170\.000đ.*chưa thể tính tổng/s);
  assert.doesNotMatch(unavailable.reply, /\*\*Tổng/);
  assert.equal(transport.mock.callCount(), 2);
});

test('a browsed clock survives a headcount update and scopes the next seat question', async () => {
  const nowDate = new Date('2026-12-10T02:00:00Z');
  const title = 'Rặng Đèn Xa';
  const movieId = '000000000000000000000081';
  const slot = (showtimeId,time,hour) => ({
    showtimeId, time, dayMinutes:hour*60, dateKey:'2026-12-11', date:'11/12/2026',
    startTime:'2026-12-11T'+time+':00+07:00', roomType:'Dolby Atmos', roomName:'Dolby Atmos', format:'2D',
    bookingLink:'/booking/seat/'+showtimeId, availableSeats:10, totalSeats:10, seatsInitialized:true,
    saleStatus:'OPEN_FOR_SALE', priceStandard:85000, priceFormatted:'85.000đ',
    rawSeats:Array.from({length:10},(_,index)=>({seatNumber:'D'+(index+1),row:'D',col:index+1,type:'STANDARD',status:'AVAILABLE'})),
  });
  const movies = [{_id:movieId,title,status:'NOW_SHOWING',showtimes:[slot('st_early','16:00',16),slot('st_wanted','20:00',20)]}];
  const ask = (message, before) => generateChatResponse(message,[],{},{
    aiFirst:true,skipLog:true,authenticatedUser:null,nowDate,mockConfig:{isEnabled:true},
    mockContext:{nowIso:nowDate.toISOString(),movies},sessionContext:before?.sessionContext,
  });
  const schedule = await ask('Mai bộ phim “'+title+'” có những suất nào?');
  assert.equal(schedule.sessionContext.visit.conditions.consultation.date.dateKey,'2026-12-11');
  assert.deepEqual(schedule.movieCards[0].showtimes.map(item=>item.showtimeId),['st_early','st_wanted']);
  const room = await ask('Riêng phòng Dolby Atmos thôi.',schedule);
  const availability = await ask('20:00, suất này còn chỗ chứ?',room);
  assert.match(availability.reply,/20:00.*Dolby Atmos.*còn 10 ghế trống/s);
  assert.equal(availability.movieCards[0].showtimes[0].showtimeId,'st_wanted');
  const clock = await ask('Suất 20:00 ấy thì sao?',room);
  const party = await ask('Nhóm mình đi ba người.',clock);
  const state = party.sessionContext.visit;
  assert.equal(state.party,3);
  assert.equal(state.conditions.pendingScreening.time.exactTime,'20:00');
  assert.equal(state.conditions.pendingScreening.roomType,'Dolby Atmos');
  assert.equal(state.conditions.pendingScreening.date.dateKey,'2026-12-11');
  const seats = await ask('Suất đó còn ghế không?',party);
  assert.match(seats.reply,/20:00.*Dolby Atmos/s);
  assert.doesNotMatch(seats.reply,/16:00/);
});

test('an exact screening quote covers a large group and applies each basket edit independently', async () => {
  const nowDate=new Date('2026-12-10T02:00:00Z');
  const title='Đêm Ngoài Cửa Biển';
  const showtime={showtimeId:'st_group',time:'20:00',dayMinutes:1200,dateKey:'2026-12-10',date:'10/12/2026',
    startTime:'2026-12-10T20:00:00+07:00',roomType:'Dolby Atmos',roomName:'Dolby Atmos',format:'2D',
    saleStatus:'OPEN_FOR_SALE',bookingLink:'/booking/seat/st_group',seatsInitialized:true,
    priceStandard:85000,priceFormatted:'85.000đ',availableSeats:16,totalSeats:16,
    rawSeats:['D','E'].flatMap(row=>Array.from({length:8},(_,i)=>({
      seatNumber:row+(i+1),row,col:i+1,type:'STANDARD',status:'AVAILABLE',
    }))),
  };
  const movies=[{_id:'000000000000000000000086',title,status:'NOW_SHOWING',showtimes:[showtime]}];
  const concessions=[{_id:'popcorn',name:'Bắp rang',category:'POPCORN',price:30000,stock:8},
    {_id:'water',name:'Nước ngọt',category:'DRINK',price:20000,stock:16}];
  const ask=(message,before)=>generateChatResponse(message,[],{},{
    aiFirst:true,skipLog:true,authenticatedUser:null,nowDate,mockConfig:{isEnabled:true},
    mockContext:{nowIso:nowDate.toISOString(),movies,concessions},sessionContext:before?.sessionContext,
  });
  const quote=await ask('Báo giá 12 vé phim “'+title+'” Dolby 20:00 hôm nay, ba hộp bắp dùng chung và mỗi khách một ly nước.');
  assert.match(quote.reply,/12 vé.*1\.020\.000đ.*3 bắp, 12 nước.*1\.350\.000đ/s);
  assert.equal(quote.seatSuggestion,undefined);
  const schedule=await ask('Phim “'+title+'” Dolby 20:00 hôm nay còn chỗ không?');
  const group=await ask('Đoàn mình cần mười hai ghế cho suất đó.',schedule);
  const groupQuote=await ask('Tính cả tiền vé suất đó, hai hộp bắp dùng chung và mỗi khách một ly nước cho cả nhóm.',group);
  assert.match(groupQuote.reply,/12 vé.*2 bắp, 12 nước.*1\.320\.000đ/s);
  const more=await ask('Lấy thêm một hộp bắp cho cả nhóm, nước giữ nguyên.',quote);
  assert.match(more.reply,/4 bắp, 12 nước.*1\.380\.000đ/s);
  const less=await ask('Giảm hai ly nước thôi, giữ phần bắp.',more);
  assert.match(less.reply,/4 bắp, 10 nước.*1\.340\.000đ/s);
  const noPopcorn=await ask('Bỏ bắp khỏi dự toán, vẫn lấy nước và vé.',less);
  assert.match(noPopcorn.reply,/10 nước.*1\.220\.000đ/s);
  assert.doesNotMatch(noPopcorn.reply,/bắp/i);
  for(const reply of [quote,more,less,noPopcorn]){
    const {conditions}=reply.sessionContext.visit;
    assert.equal(conditions.party,12);
    assert.equal(conditions.consultation.showtimeId,'st_group');
  }
});

test('an exact English quote resolves a catalogue alias and distinguishes multiple and unavailable screenings', async t => {
  const nowDate = new Date('2026-12-10T03:00:00Z');
  const movie = {
    _id:'000000000000000000000109', title:'Hành Trình Qua Vịnh (The Blue Harbor)',
    status:'NOW_SHOWING',
  };
  const showtime = {
    showtimeId:'harbor-gold', time:'20:30', dayMinutes:1230, dateKey:'2026-12-11', date:'11/12/2026',
    startTime:'2026-12-11T20:30:00+07:00', roomType:'Gold Class', roomName:'Room 5', format:'GOLD_CLASS',
    saleStatus:'OPEN_FOR_SALE', bookingLink:'/booking/seat/harbor-gold', seatsInitialized:true,
    priceStandard:90000, priceFormatted:'90.000đ', availableSeats:8, totalSeats:8,
    rawSeats:Array.from({length:8},(_,index)=>({seatNumber:'A'+(index+1),row:'A',col:index+1,type:'STANDARD',status:'AVAILABLE'})),
  };
  const combo = {
    _id:'harbor-combo', name:'Popcorn and drink', category:'COMBO', price:40000, stock:null,
    components:[{name:'Popcorn',kind:'POPCORN',quantity:1},{name:'Drink',kind:'DRINK',quantity:1}],
  };
  const popcornOnly = {
    _id:'popcorn-only', name:'Popcorn Duo', category:'COMBO', price:20000, stock:10,
    components:[{name:'Popcorn',kind:'POPCORN',quantity:2}],
  };
  const ask = (showtimes, text, previous) => generateChatResponse(text, [], {}, {
    aiFirst:true, skipLog:true, authenticatedUser:null, nowDate, mockConfig:{isEnabled:true},
    mockContext:{nowIso:nowDate.toISOString(),movies:[{...movie,showtimes}],concessions:[combo,popcornOnly]},
    sessionContext:previous?.sessionContext,
  });
  const exact = 'Could you quote two standard tickets to The Blue Harbor in Gold Class at 20:30 tomorrow and one popcorn and drink combo?';
  const itemized = exact.replace('Could you quote','Could you itemize');
  const result = await ask([showtime],exact);
  assert.match(result.reply,/Room 5.*2 tickets × 90\.000đ = 180\.000đ.*40\.000đ.*Total: 220\.000đ/s);
  assert.equal(result.sessionContext.visit.conditions.consultation.showtimeId,showtime.showtimeId);
  const twoCombos = await ask([showtime],exact.replace('one popcorn and drink combo','2 popcorn and drink combos'));
  assert.match(twoCombos.reply,/180\.000đ.*2 × Popcorn and drink.*Total: 260\.000đ/s);
  assert.equal(twoCombos.sessionContext.visit.conditions.consultation.quoteComboQuantity,2);
  const ambiguous = await ask([showtime,{...showtime,showtimeId:'harbor-gold-two',roomName:'Room 6'}],exact);
  assert.match(ambiguous.reply,/More than one screening matches.*Room 5.*Room 6/s);
  assert.doesNotMatch(ambiguous.reply,/Total:/);
  const missing = await ask([showtime],exact.replace('20:30','21:30'));
  assert.match(missing.reply,/No showtimes on sale match.*21:30/s);
  assert.doesNotMatch(missing.reply,/Total:/);
  const alternate = await ask([showtime],
    'Same movie, room and day. Try 21:10 instead. Đừng tự đổi giờ nếu không có.',result);
  assert.equal(alternate.intent,INTENTS.SHOWTIME_SEARCH);
  assert.match(alternate.reply,/21:10/);
  assert.equal(alternate.sessionContext.visit.conditions.consultation.showtimeId,showtime.showtimeId);
  const repriced = await ask([showtime],
    'Keep the original screening at 20:30. Calculate for three people and retain the single combo.',alternate);
  assert.match(repriced.reply,/3 tickets.*270\.000đ.*40\.000đ.*Total: 310\.000đ/s);
  assert.equal(repriced.sessionContext.visit.conditions.consultation.showtimeId,showtime.showtimeId);
  const discovery = await ask([showtime],
    'Mình vừa bị sếp phê bình nên hơi xuống tinh thần. Có phim nhẹ nhàng nào chiếu tối mai không?',repriced);
  assert.equal(discovery.intent,INTENTS.MOVIE_RECOMMENDATION);
  assert.match(discovery.reply,/chỗ làm/);
  assert.doesNotMatch(discovery.reply,/310\.000đ|Tổng dự kiến/);
  assert.equal(discovery.sessionContext.visit.conditions.consultation.showtimeId,showtime.showtimeId);

  const environment = {AVEN_LLM_PROVIDER:'gemini',GEMINI_API_KEY:'fixture-local-no-network',AVEN_AI_REQUESTS_PER_MINUTE:'30'};
  for (const [key,value] of Object.entries(environment)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(()=>{
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  let requirements, providerIntent = INTENTS.BUDGET_PLANNER;
  const transport = t.mock.method(globalThis,'fetch',async url=>{
    assert.equal(new URL(url).hostname,'generativelanguage.googleapis.com');
    return Response.json({candidates:[{content:{parts:[{functionCall:{
      name:'route_public_cinema_request',args:{
        intents:[providerIntent],goal:'plan_budget',operation:'ask',style:'normal',
        evidence:{time:'20:30',movie:'The Blue Harbor'},comboRequirements:requirements,
      },
    }}]}}]});
  });
  for (const [input, detail, language] of [
    ['Báo giá hai vé thường phim The Blue Harbor phòng Gold Class vào 20:30 ngày mai, kèm một combo bắp nước.', 'bắp nước','vi'],
    [exact,'popcorn and drink','en'],
    ['Hai vé phim The Blue Harbor, Gold Class 20:30 ngày mai. Tính tổng với one popcorn and drink combo nhé.', 'popcorn and drink','mixed'],
  ]) {
    requirements = ['POPCORN','DRINK'].map(kind=>({kind,evidence:detail,detail}));
    const answer = await ask([showtime],input);
    assert.equal(answer.aiExecution?.used,true,language);
    assert.match(answer.reply,/180\.000đ.*40\.000đ.*220\.000đ/s,language);
    assert.doesNotMatch(answer.reply,/Popcorn Duo/,language);
    assert.equal(answer.sessionContext.visit.conditions.consultation.showtimeId,showtime.showtimeId);
  }
  providerIntent = INTENTS.CONCESSION_COMBO;
  const misrouted = await ask([showtime],itemized);
  assert.equal(misrouted.intent,INTENTS.TICKET_PRICE);
  assert.match(misrouted.reply,/180\.000đ.*40\.000đ.*220\.000đ/s);
  assert.equal(misrouted.aiExecution?.used,false);
  providerIntent = INTENTS.BUDGET_PLANNER;
  requirements = [{kind:'DRINK',evidence:'lemon soda',detail:'lemon soda'}];
  const missingStock = await ask([showtime],exact.replace('popcorn and drink','lemon soda'));
  assert.match(missingStock.reply,/Tickets: 180\.000đ.*haven’t calculated a total/s);
  assert.doesNotMatch(missingStock.reply,/Total:|Popcorn Duo/);
  assert.equal(transport.mock.callCount(),5);
});

test('a confirmed basket is repriced for the new party while a side search keeps the previous slot', async t => {
  const nowDate = new Date('2026-12-10T02:00:00Z');
  const title = 'Chuyến Xe Sớm';
  const movieId = '000000000000000000000082';
  const slot = (id,room,time,hour,price) => ({
    showtimeId:id,time,dayMinutes:hour*60,dateKey:'2026-12-10',date:'10/12/2026',
    startTime:'2026-12-10T'+time+':00+07:00',roomType:room,roomName:room,format:room==='Gold Class'?'GOLD_CLASS':'2D',
    bookingLink:'/booking/seat/'+id,availableSeats:10,totalSeats:10,seatsInitialized:true,saleStatus:'OPEN_FOR_SALE',
    priceStandard:price,priceFormatted:String(price),
    rawSeats:Array.from({length:10},(_,index)=>({seatNumber:'D'+(index+1),row:'D',col:index+1,type:'STANDARD',status:'AVAILABLE'})),
  });
  const movies = [{_id:movieId,title,status:'NOW_SHOWING',showtimes:[
    slot('chosen','Dolby Atmos','20:00',20,85000),slot('alt-room','Gold Class','21:00',21,125000),
  ]}];
  const ask = (message, before) => generateChatResponse(message,[],{},{
    aiFirst:true,skipLog:true,authenticatedUser:null,nowDate,mockConfig:{isEnabled:true},
    mockContext:{nowIso:nowDate.toISOString(),movies,concessions:[{_id:'water',name:'Nước ngọt',category:'DRINK',price:20000,stock:20}]},
    sessionContext:before?.sessionContext,
  });
  const quote = await ask('Phim “'+title+'” Dolby 20:00 hôm nay. Hai người, mỗi người một ly nước, tổng không quá 650k.');
  assert.match(quote.reply,/2 nước.*210\.000đ/s);
  const more = await ask('Thêm một bạn đi cùng, giữ đúng suất và phần nước mỗi người.',quote);
  assert.equal(more.sessionContext.visit.conditions.party,3);
  assert.equal(more.sessionContext.visit.conditions.consultation.showtimeId,'chosen');
  assert.match(more.reply,/3 nước.*315\.000đ/s);
  const reprice = await ask('Tính lại tiền vé lẫn nước cho cả nhóm nhé.',more);
  assert.match(reprice.reply,/3 nước.*315\.000đ/s);
  const handoff = await ask('Giữ đúng các ghế vừa gợi ý và tiếp tục đặt vé.',reprice);
  assert.match(handoff.reply,/315\.000đ.*Tiếp tục đặt vé/s);
  const probe = await ask('Có suất 21:00 cùng phòng không? Chỉ kiểm tra giúp mình.',reprice);
  assert.match(probe.reply,/21:00.*Dolby Atmos/s);
  const alternative = await ask('Vậy nếu xem Gold Class thì sao?',probe);
  const state = alternative.sessionContext.visit;
  assert.equal(state.conditions.consultation.showtimeId,'chosen');
  assert.equal(state.conditions.pendingScreening.roomType,'Gold Class');
  assert.equal(state.conditions.pendingScreening.time.exactTime,'21:00');
  assert.equal(state.conditions.party,3);
  assert.doesNotMatch(alternative.reply,/mình đã chọn/i);

  for (const [name,value] of Object.entries({AVEN_LLM_PROVIDER:'gemini',GEMINI_API_KEY:'fixture-local-no-network',AVEN_AI_REQUESTS_PER_MINUTE:'24'})) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }
  const transport = t.mock.method(globalThis,'fetch',async (url,options) => {
    assert.equal(new URL(url).hostname,'generativelanguage.googleapis.com');
    const {question}=JSON.parse(JSON.parse(options.body).contents[0].parts[0].text);
    const wrongRoute=question.startsWith('Báo') ? INTENTS.GENERAL_CHAT : question.startsWith('Thế') ? INTENTS.ROOM_INFO : null;
    const plan = wrongRoute
      ? {intents:[wrongRoute],operation:'ask',style:'normal',goal:'lookup',socialReply:'',evidence:{request:question}}
      : {intents:[INTENTS.BUDGET_PLANNER],operation:'revise',style:'normal',goal:'plan_budget',socialReply:'',
      evidence:{party:'Thêm một khách'},partyChange:'add',visitFacts:{partyTotal:2}};
    return new Response(JSON.stringify({candidates:[{content:{parts:[{functionCall:{name:'route_public_cinema_request',args:plan}}]}}]}));
  });
  const semanticRevision = await ask('Thêm một khách đi cùng, giữ khẩu phần nước như cũ.',quote);
  assert.equal(transport.mock.callCount(),1);
  assert.equal(semanticRevision.sessionContext.visit.party,3);
  assert.match(semanticRevision.reply,/3 nước.*315\.000đ/s);
  const recap = await ask('Báo lại tổng chi phí đã kiểm tra giúp mình.',semanticRevision);
  assert.match(recap.reply,/3 nước.*315\.000đ/s);
  const compare = await ask('Thế còn Gold Class?',probe);
  assert.equal(compare.sessionContext.visit.conditions.consultation.showtimeId,'chosen');
  assert.equal(compare.sessionContext.visit.conditions.pendingScreening.roomType,'Gold Class');
  assert.equal(compare.sessionContext.visit.conditions.pendingScreening.time.exactTime,'21:00');
  assert.equal(transport.mock.callCount(),3);
});
