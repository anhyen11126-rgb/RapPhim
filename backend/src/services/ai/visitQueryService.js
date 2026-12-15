import { INTENTS, normalizeGenZVietnamese, withoutScreeningRetention } from './intentService.js';
import { allowedRatings, moviePermittedForAge, readLargeVisitGroup, readVisitLanguage, readVisitPartyRevision } from './visitConditions.js';
import { asksForSeatPreviewMode } from './customerTurnBoundary.js';
import { animalThemeMatch, canonicalGenres, fallbackMoviePreferences, moviePreferenceScore } from './moviePreferences.js';
import { findContiguousAvailableSeats, isSeatAvailableAt } from './cinemaContextService.js';
import { buildInteractiveMovieCards, filterShowtimesByEntities } from './responseBuilder.js';
import { concessionRequirements, describeConcession as comboLine, matchesConcession } from './concessionQuery.js';
import { calculateTicketQuote, formatVND } from './pricingService.js';
import { getVNDateParts, parseVietnameseDateFromText } from './timezoneUtils.js';
import { resolveCanonicalRoomType, resolveRowAisleSplitCol } from '../../utils/roomLayoutConfig.js';
import { parseClockBound } from './semanticTurn.js';
import { budgetedAmount, budgetScopeLabel } from './quoteBudget.js';
import { mergeVisitConditions } from './conversationState.js';
import { findExplicitVisitTitle } from './catalogueTitle.js';
import { readVisitGenreRevision, relativeVisitClock } from './visitTurnPolicy.js';
import { ambiguousVisitStart, asksAboutGuardians, asksAvailableSeatCount, namedChildAge, readDrinkExclusion, readVisitStartWindow, readVisitTurnFacts, requestedFilmLimit, requestedScreeningLimit, requestsTicketQuote, withoutScheduleCounts } from './visitTurnFacts.js';
import { describeVisitBasket, describeVisitNeeds, excludesPopcorn, quoteVisitBasket, readMenuInquiry, readServingOrder, readVisitFoodEdits, readVisitFoodNeeds, reviseVisitFoodNeeds } from './visitConcessionBasket.js';

const namedCounts = { mot: 1, hai: 2, ba: 3, bon: 4, nam: 5, sau: 6, bay: 7, tam: 8 };
const clockToken = '(\\d{1,2})(?::(\\d{2})|\\s*(?:gio|h)(\\d{2})?)';
const clock = (hour, minute, suffix) => {
  const h = Number(hour), m = Number(minute || suffix || 0);
  return h < 24 && m < 60 ? h * 60 + m : null;
};
const rawScheduleReference = text => /\b(?:suat (?:ay|do|nay)|gio (?:ay|do|nay)|con (?:ve|ghe)|what about that time)\b/.test(text);
const displayClock = minutes => [Math.floor(minutes / 60), minutes % 60].map(n => String(n).padStart(2, '0')).join(':');
const eligibleCombo = item => item.category === 'COMBO' && item.isActive!==false && (item.stock == null || item.stock > 0);
const tierTotal = tiers => Object.values(tiers).reduce((sum,quantity)=>sum+quantity,0);
const ticketLines = (slot, tiers) => Object.entries(tiers).filter(([,quantity])=>quantity>0)
  .map(([tier,quantity])=>calculateTicketQuote(slot,quantity,tier));
const ticketLineText = quotes => quotes.map(quote=>
  quote.quantity+' × '+quote.seatType+' × '+formatVND(quote.unitPrice)+' = '+formatVND(quote.totalPrice)).join(' + ');
function verifiedTierQuote(slot, tiers, adjacent, now) {
  const lines=ticketLines(slot,tiers);
  if (!lines.length || lines.some(line=>!line.hasValidPrice)) return null;
  const free=(slot.rawSeats||[]).filter(seat=>isSeatAvailableAt(seat,now));
  const byTier=Map.groupBy(free,seat=>seat.type);
  if (lines.some(line=>(byTier.get(line.seatType)?.length||0)<line.quantity)) return null;
  const seatByCode=new Map(free.map(seat=>[seat.seatNumber,seat.type]));
  const codes=adjacent ? findContiguousAvailableSeats(slot.rawSeats||[],tierTotal(tiers),now,null,{allWindows:true})
    .find(block=>lines.every(line=>block.filter(code=>seatByCode.get(code)===line.seatType).length===line.quantity)) :
    lines.flatMap(line=>byTier.get(line.seatType).slice(0,line.quantity).map(seat=>seat.seatNumber));
  return codes ? {seats:{codes},quote:{lines,totalPrice:lines.reduce((sum,line)=>sum+line.totalPrice,0)}} : null;
}
const genreLabels = { action:'hành động',adventure:'phiêu lưu',animation:'hoạt hình',comedy:'hài',
  family:'gia đình',horror:'kinh dị',romance:'tình cảm',drama:'chính kịch',musical:'nhạc kịch' };
const genreNames = (genres, english) => genres?.map(genre=>english ? genre : genreLabels[genre] || genre).join(', ');

function describeConsultation(scope, context, language) {
  const english = language === 'en';
  const movie = context.movies.find(item=>String(item._id)===scope.movieId);
  const food = scope.foodNeeds?.map(need=>{
    const kind = need.kind === 'DRINK' ? (english?'drinks':'nước') : (english?'popcorn':'bắp');
    const each = need.perGuest ? (english?' per person':' mỗi người') : '';
    return [need.quantity,kind,...need.details].filter(value=>value!=null).join(' ')+each;
  }).join(', ');
  const combo = scope.requiredCombo?.quantity ?? scope.quoteComboQuantity;
  const genres = genreNames(scope.genres,english);
  const date = scope.date?.[english?'labelEn':'label'] || scope.date?.dateKey;
  const time = scope.time?.[english?'labelEn':'label'] || scope.time?.exactTime ||
    (scope.time?.maxMinutes===1439 && scope.time.minMinutes>0
      ? (english?'from ':'từ ')+displayClock(scope.time.minMinutes) : '');
  const fields = [
    scope.party && `${scope.party} ${english?'people':'người'}`,
    scope.budget && (english?'budget ':'ngân sách tối đa ')+formatVND(scope.budget),
    genres,
    scope.excludedGenres?.length && (english?'excluding ':'loại trừ ')+scope.excludedGenres.map(genre=>
      !english && genre==='horror'?'kinh dị':genre).join(', '),
    scope.excludedRatings?.length && (english?'excluding ratings ':'loại nhãn ')+scope.excludedRatings.join(', '),
    scope.excludedMovieIds?.length && (english?'excluding films ':'loại phim ')+context.movies
      .filter(movie=>scope.excludedMovieIds.includes(String(movie._id))).map(movie=>movie.title).join(', '),
    [date,time].filter(Boolean).join(' '),
    scope.roomType || scope.format,
    scope.tier,
    scope.adjacent && (english?'adjacent seats':'ghế liền nhau'),
    scope.seatPreference==='center' && (english?'near the center':'ưu tiên gần giữa'),
    scope.noSoftDrinkGuests && scope.noSoftDrinkGuests+(english?' guest(s) without soft drinks':' người không uống nước ngọt'),
    [combo && `${combo} combo`,food && (combo ? `(${food})` : food)].filter(Boolean).join(' '),
  ].filter(Boolean);
  const proposal = movie && (scope.confirmed
    ? (english?' Selected film: ':' Phim đã chọn: ')
    : (english?' Current film suggestion: ':' Phim đang được tư vấn: '))+movie.title+'.';
  const fallback=scope.fallbackGenres?.length && (english?' Flexible fallback: ':' Linh động: chỉ dùng thể loại ')+
    genreNames(scope.fallbackGenres,english)+(english?' if the preferred genre has no matching screening.':' nếu không có suất phù hợp thuộc thể loại ưu tiên.');
  return (english?'Your current requirements: ':'Yêu cầu hiện tại: ')+fields.join(' · ')+'.'+(fallback || '')+(proposal || '');
}

export function reviewsScopedQuote(message, visit) {
  return Boolean(visit?.conditions?.consultation?.showtimeId && /\b(?:sao|vi sao|tai sao)\b.*\b(?:tong|gia)\b.*\d/.test(normalizeGenZVietnamese(message)));
}

export function asksForLowestRoomPrice(message) {
  const text=normalizeGenZVietnamese(message);
  return /\b(?:phong|auditoriums?|rooms?|imax|dolby|gold class)\b/.test(text) &&
    /\b(?:re nhat|gia thap nhat|(?:tien )?ve thap nhat|it ton(?: tien)? nhat|tiet kiem nhat|cheapest|lowest (?:price|cost|fare)|least expensive|costs? (?:the )?least)\b/.test(text) &&
    !/\b(?:khong can re nhat|khong phai re nhat|not (?:the )?cheapest)\b/.test(text);
}

export function compareActualRoomPrices({message, parsed, previous, changes, context, now, language, needSeatDetails}) {
  const en=language==='en';
  const text=normalizeGenZVietnamese(message);
  const conditions=mergeVisitConditions(previous,changes);
  const scope=conditions.consultation;
  const confirmed=previous?.confirmedScreening;
  const namedRoomTypes=[...new Set([...text.matchAll(/\b(?:imax|dolby|gold(?:[\s-]+class)?)\b/g)]
    .map(match=>resolveCanonicalRoomType(match[0])))].filter(Boolean);
  const movieId=String(parsed.matchedMovie?._id || confirmed?.movieId || previous?.movieId || scope?.movieId || '');
  const {date,time,party}=readVisitLanguage(message,now);
  const day=date || (confirmed?.dateKey ? {type:'DATE',dateKey:confirmed.dateKey} : conditions.date ?? scope?.date);
  const clock=time || (confirmed?.time ? {type:'EXACT',exactTime:confirmed.time} : conditions.time ?? scope?.time);
  const count=party || conditions.party || scope?.party;
  const budget=parsed.budgetPlan?.budget ?? conditions.budget ?? scope?.budget;
  const tier=/\b(?:vip|prime)\b/.test(text) ? 'VIP' : parsed.seatType || conditions.tier?.value || scope?.tier || 'STANDARD';
  const slots=filterShowtimesByEntities(context.movies.filter(movie=>!movieId || String(movie._id)===movieId)
    .flatMap(movie=>movie.showtimes || []),{dateFilter:day,timeFilter:clock})
    .filter(slot=>slot.roomType && (!namedRoomTypes.length || namedRoomTypes.includes(slot.roomType)) &&
      slot.saleStatus==='OPEN_FOR_SALE' && !slot.isRoomUnavailable && slot.seatsInitialized && new Date(slot.startTime)>now);
  const requiresAdjacent=Boolean(count>1 && (conditions.adjacent ?? scope?.adjacent));
  if (requiresAdjacent) needSeatDetails?.(slots);
  const rows=new Map();
  for (const slot of slots) {
    const quote=calculateTicketQuote(slot,count || 1,tier);
    if (!quote.hasValidPrice) continue;
    const tierFree=slot.availableByTier?.[tier] ?? slot.rawSeats?.filter(seat=>seat.type===tier && isSeatAvailableAt(seat,now)).length;
    const enough=requiresAdjacent
      ? verifiedTierQuote(slot,{[tier]:count},true,now)!==null
      : slot.availableSeats===0 ? false : tierFree===undefined ? null : tierFree>=(count || 1);
    const feasible=enough===true && (budget==null || quote.totalPrice<=budget);
    const candidate={slot,quote,enough,feasible};
    const prior=rows.get(slot.roomType);
    if(!prior || (feasible!==prior.feasible ? feasible : quote.totalPrice<prior.quote.totalPrice)) rows.set(slot.roomType,candidate);
  }
  const ranked=[...rows.values()].sort((a,b)=>a.quote.totalPrice-b.quote.totalPrice);
  if(!ranked.length) return en?'I couldn’t verify room prices for the requested screening.':
    'Mình chưa có giá suất thực tế để so theo các điều kiện này. Bạn muốn thử ngày hoặc giờ khác không?';
  const lines=ranked.map(({slot,quote,enough})=>{
    const difference=count&&budget!=null ? budget-quote.totalPrice : null;
    const balance=difference==null ? '' : ' · '+(en?(difference<0?'over by ':'remaining '):(difference<0?'thiếu ':'dư '))+formatVND(Math.abs(difference));
    const availability=enough===false ? (en?' · insufficient seats':' · không đủ ghế'+(requiresAdjacent?' liền nhau':'')) :
      enough===null && count ? (en?' · availability unverified':' · chưa xác minh đủ ghế') : '';
    const total=count ? ' × '+count+' = '+formatVND(quote.totalPrice) : (en?'/ticket':'/vé');
    return slot.roomType+' · '+quote.unitPriceFormatted+total+balance+availability+
      ' · '+slot.time+' ('+slot.date+')';
  });
  const best=ranked.find(row=>row.feasible);
  const tied=best && ranked.filter(row=>row.feasible&&row.quote.totalPrice===best.quote.totalPrice).map(row=>row.slot.roomType);
  const heading=en?'Room prices from matching screenings, ':'Giá theo suất chiếu phù hợp, ';
  const recommendation=best ? (en?'Lowest matching price: ':'Rẻ nhất trong các suất đáp ứng: ')+tied.join(', ')+'.' :
    (en?'I found no option with verified seats within the stated constraints. Which constraint would you like to revisit?':
      'Chưa có phương án xác minh đủ ghế và đáp ứng các điều kiện. Bạn muốn cân nhắc đổi khung giờ, hạng ghế hay ngân sách?');
  return [heading+(tier==='VIP'?'VIP PRIME':'STANDARD')+':',...lines,recommendation].join('\n');
}

export function resolveVisitFollowUp({message, previous, context, now, language, parse, readChanges, needSeatDetails}) {
  const text=normalizeGenZVietnamese(message);
  const en=language==='en';
  const conditions=mergeVisitConditions(previous);
  const movie=context.movies.find(item=>String(item._id)===previous?.movieId);
  const namedTier=/\b(?:vip|prime|standard|ghe thuong)\b/.test(text);
  const asksPrice=/\b(?:bao nhieu tien|gia bao nhieu|tinh gia|how much|price)\b/.test(text);
  const asksAffordability=/\b(?:du khong|vua ngan sach|within (?:the |our )?budget|can we afford)\b/.test(text);
  const otherRooms=/\b(?:phong (?:nao )?khac|other (?:rooms?|auditoriums?))\b/.test(text);
  const moreTimes=/\b(?:con lai nhung suat nao|nhung suat (?:nao )?khac|cac suat (?:con lai|khac)|(?:other|remaining) (?:showtimes?|screenings?))\b/.test(text);
  const replacement=/\b(?:neu|if)\b.*\b(?:het ghe|khong du ghe|sold out|not enough seats)\b.*\b(?:suat khac|another (?:showtime|screening))\b/.test(text);
  const {date,time,party}=readVisitLanguage(message,now);
  const seatGroup=movie && !conditions.room &&
    (party && /\b(?:canh nhau|lien nhau|adjacent|sit together)\b/.test(text) ||
      conditions.party && conditions.adjacent && readVisitPartyRevision(message)?.type==='delta');
  const clockRequest=time && !(conditions.room || conditions.consultation?.roomType) &&
    /^(?:(?:vay|the|ok|minh)\s+)*(?:(?:cho (?:minh|toi)|chuyen sang|doi sang|chon|xem)\s+)?(?:suat|showtime)\b/.test(text);
  const keepTerms=movie && /^(?:(?:van|cu)\s+)?giu (?:nguyen )?(?:gio(?: chieu)?|so (?:nguoi|ve))\b/.test(text) && !date && !time && !party;
  if(!clockRequest && !(movie && (moreTimes || otherRooms || replacement || keepTerms || seatGroup || asksAffordability || namedTier&&asksPrice)))return null;
  const parsed=parse(message);
  if(clockRequest && parsed.matchedMovie && String(parsed.matchedMovie._id)!==previous?.movieId)return null;
  const changes=readChanges(parsed,INTENTS.BUDGET_PLANNER);
  if (namedTier && asksPrice) changes.tier={value:/\b(?:vip|prime)\b/.test(text)?'VIP':'STANDARD',strength:'required'};
  if (seatGroup && party) Object.assign(changes,{party,adjacent:true});
  const view=mergeVisitConditions(previous,changes);
  if (keepTerms) return {intent:INTENTS.SHOWTIME_SEARCH,reply:describeConsultation({...conditions,
    movieId:previous.movieId,roomType:conditions.room,tier:conditions.tier?.value},context,language)};
  if (movie && (otherRooms || seatGroup || asksAffordability || namedTier&&asksPrice) && !moreTimes && !replacement) {
    return {intent:INTENTS.TICKET_PRICE,changes,reply:compareActualRoomPrices({message,parsed,previous,changes,
      context,now,language,needSeatDetails})};
  }
  const day=date || conditions.date;
  const earlierTime=conditions.time?.exactTime;
  const showtimes=(movie ? [movie] : context.movies).flatMap(item=>filterShowtimesByEntities(item.showtimes,{dateFilter:day})
    .map(slot=>({movie:item,slot}))).filter(({slot})=>(!conditions.room || slot.roomType===conditions.room) &&
      (!moreTimes || slot.time!==earlierTime));
  const pool=showtimes.filter(({slot})=>slot.bookingLink);
  let matches=clockRequest ? pool.filter(({slot})=>filterShowtimesByEntities([slot],{timeFilter:time}).length) : pool;
  if(replacement){
    const qty=view.party || 1;
    const tier=view.tier?.value || 'STANDARD';
    const current=pool.filter(({slot})=>!earlierTime || slot.time===earlierTime);
    needSeatDetails?.(current.map(({slot})=>slot));
    const fits=({slot})=>{
      const quote=verifiedTierQuote(slot,{[tier]:qty},view.adjacent,now);
      return quote && (view.budget==null || quote.quote.totalPrice<=view.budget);
    };
    if(current.some(fits))return {intent:INTENTS.SEAT_AVAILABILITY,
      reply:en?'The current time still has seats that meet the request. I kept your selection.':
        'Khung giờ hiện tại vẫn có ghế đáp ứng yêu cầu. Mình giữ nguyên lựa chọn.'};
    const alternatives=pool.filter(({slot})=>slot.time!==earlierTime);
    needSeatDetails?.(alternatives.map(({slot})=>slot));
    matches=alternatives.filter(fits);
  }
  const nearest=clockRequest&&!matches.length;
  const exactSoldOut=nearest && showtimes.some(({slot})=>slot.time===time.exactTime &&
    slot.seatsInitialized && slot.saleStatus==='OPEN_FOR_SALE' && slot.availableSeats===0);
  if(nearest) {
    const distance=({slot})=>Math.abs(slot.dayMinutes-time.minMinutes);
    const sorted=[...pool].sort((a,b)=>distance(a)-distance(b));
    const sameDistance=sorted.filter(row=>distance(row)===distance(sorted[0]));
    matches=(sameDistance.length>3 ? sameDistance : sorted.slice(0,3)).slice(0,12);
  }
  const unique=matches.slice(0,12);
  if(!unique.length)return {intent:INTENTS.SHOWTIME_SEARCH,reply:en?'No verified alternate screening meets those conditions.':
    'Chưa tìm thấy suất khác đang mở bán đáp ứng các điều kiện.'};
  const heading=nearest ? exactSoldOut
    ? (en?time.exactTime+' is sold out. Closest screenings:':'Suất '+time.exactTime+' đã hết ghế. Các suất gần nhất:')
    : (en?'No exact match. Closest screenings:':'Không có suất đúng giờ. Các suất gần nhất:')
    : en?'Available screenings:':'Các suất đang mở bán:';
  return {intent:INTENTS.SHOWTIME_SEARCH,
    changes:clockRequest&&!nearest ? {date:day,time} : undefined,
    selectedTime:clockRequest&&!nearest ? time : null,
    movieCards:buildInteractiveMovieCards([...Map.groupBy(unique,entry=>entry.movie)].map(([movie,entries])=>
      ({movie,showtimes:entries.map(({slot})=>slot)})),now),
    reply:[heading,...unique.map(({movie,slot})=>[movie.title,slot.time,slot.date,slot.roomName].join(' · '))].join('\n')};
}

export function inspectSeatInventory({message, parse, inquiry, context, now, language, needSeatDetails}) {
  const text=normalizeGenZVietnamese(message);
  const countRequest=asksAvailableSeatCount(text) ||
    /\b(?:so ghe (?:con )?trong|con (?:lai )?bao nhieu|so cho (?:con )?trong|remaining seats?)\b/.test(text);
  const independent=/\b(?:doc lap|tra rieng|chi (?:hoi|tra)|giu (?:nguyen )?(?:lua chon|phuong an)|separately|keep (?:the )?(?:current|same) (?:selection|plan))\b/.test(text);
  const refersToInspection=inquiry?.seatInspection &&
    /\b(?:cung suat|suat (?:ay|do|nay)|same screening|that showtime)\b/.test(text);
  if(!countRequest || !independent && !refersToInspection) return null;
  const parsed=parse(message);
  const en=language==='en';
  const {date,time}=readVisitLanguage(message,now);
  const explicitMovie=findExplicitVisitTitle(message,context.movies) || parsed.matchedMovie;
  const movieId=String(explicitMovie?._id || (refersToInspection ? inquiry.movieId : ''));
  const room=resolveCanonicalRoomType(parsed.budgetPlan?.roomType || (refersToInspection ? inquiry.roomType : null));
  const matches=filterShowtimesByEntities(context.movies.filter(movie=>String(movie._id)===movieId)
    .flatMap(movie=>movie.showtimes || []),{dateFilter:date || parsed.dateFilter || (refersToInspection ? inquiry.date : null),
    timeFilter:time || parsed.timeFilter || (refersToInspection ? inquiry.time : null)})
    .filter(slot=>!room || room===slot.roomType);
  if(matches.length!==1) return {reply:en?'Which film, date, time and room should I check?':
    'Bạn muốn mình đếm ghế cho phim, ngày, giờ và phòng nào?'};
  const [slot]=matches;
  needSeatDetails?.([slot]);
  const tier=parsed.seatType || (/\b(?:vip|prime)\b/.test(text)?'VIP':null);
  const free=slot.rawSeats?.filter(seat=>isSeatAvailableAt(seat,now) && (!tier || seat.type===tier));
  const count=free?.length ?? (tier ? slot.availableByTier?.[tier] : slot.availableSeats);
  if(!slot.seatsInitialized || !Number.isInteger(count)) return {reply:en?'The current seat inventory could not be verified.':
    'Mình chưa xác minh được số ghế từ sơ đồ của suất này.'};
  const movie=context.movies.find(row=>String(row._id)===movieId);
  return {reply:[movie?.title,slot.time+' ('+slot.date+')',slot.roomName,
    en ? count+' seats available'+(tier?' ('+tier+')':'') : 'còn '+count+' ghế trống'+(tier?' ('+tier+')':'')].join(' · '),
    inquiry:{seatInspection:true,movieId,showtimeId:slot.showtimeId,roomType:slot.roomType,
      date:{type:'DATE',dateKey:slot.dateKey},time:{type:'EXACT',exactTime:slot.time,minMinutes:slot.dayMinutes,maxMinutes:slot.dayMinutes}}};
}

function priceScopedFood(scope, inventory) {
  if (scope.ticketsOnly) return 0;
  if (scope.foodNeeds?.length) {
    const quote=quoteVisitBasket(inventory.filter(item=>(!scope.excludeCombo||item.category!=='COMBO') &&
      (!scope.excludePopcorn||item.category==='DRINK')),scope.foodNeeds,scope.party,scope.requiredCombo,{exact:scope.exactFood});
    return quote.state==='QUOTED' ? quote.price : null;
  }
  if (!scope.quoteComboId) return scope.requiredCombo || scope.quoteComboQuantity ? null : 0;
  const combo=inventory.find(item=>eligibleCombo(item) && String(item._id)===scope.quoteComboId &&
    Number.isSafeInteger(scope.quoteComboQuantity) && (item.stock==null||item.stock>=scope.quoteComboQuantity));
  return combo && Number.isSafeInteger(combo.price) && combo.price>=0 ? combo.price*scope.quoteComboQuantity : null;
}

function reviewCurrentQuote(scope, movie, context, displayed, targetRoom, now, needSeatDetails) {
  const answer=reply=>({intent:INTENTS.TICKET_PRICE,reply,keepSelection:true});
  const current=movie?.showtimes?.find(slot=>slot.showtimeId===scope.showtimeId && slot.bookingLink);
  if (!current || !scope.party || scope.seatCodes?.length!==scope.party) {
    return answer('Mình cần đúng suất và các ghế đã chọn để kiểm tra lại báo giá.');
  }
  const candidates=targetRoom ? movie.showtimes.filter(slot=>slot.bookingLink && slot.roomType===targetRoom &&
    slot.dateKey===current.dateKey && slot.time===current.time && slot.showtimeId!==current.showtimeId) : [];
  needSeatDetails?.([current,...candidates]);
  const seats=scope.seatCodes.map(code=>current.rawSeats?.find(seat=>seat.seatNumber===code));
  if (!seats.every(seat=>seat && isSeatAvailableAt(seat,now) && seat.type===seats[0].type)) {
    return answer('Mình chưa xác minh được tất cả ghế đã chọn còn trống để đối chiếu tổng tiền.');
  }
  const tier=seats[0].type;
  const quote=calculateTicketQuote(current,scope.party,tier);
  const food=priceScopedFood(scope,context.concessions||[]);
  if (!quote.hasValidPrice || food==null) return answer('Mình chưa xác minh đủ giá vé và bắp nước của phương án này.');
  const total=quote.totalPrice+food;
  if (!targetRoom) {
    const comparison=Number.isFinite(displayed) && displayed!==total ? ' Mức '+formatVND(displayed)+' chênh '+formatVND(Math.abs(total-displayed))+'.' : '';
    return answer('Tổng dự toán mình kiểm tra lại là '+formatVND(total)+
      ' gồm vé '+formatVND(quote.totalPrice)+' và bắp nước '+formatVND(food)+'.'+comparison+
      ' Bạn xác nhận số cuối cùng trên trang đặt vé trước khi thanh toán nhé.');
  }
  const lower=candidates.flatMap(slot=>{
    const seats=findSeatGroup(slot,scope.party,tier,scope.seatPreference,false,now,scope.excludeFront,scope.requireAisle);
    const quote=seats && calculateTicketQuote(slot,scope.party,tier);
    return quote?.hasValidPrice && quote.totalPrice+food<total ? [{slot,total:quote.totalPrice+food}] : [];
  }).sort((a,b)=>a.total-b.total)[0];
  return answer('Tổng phương án hiện tại là '+formatVND(total)+'. '+(lower
    ? targetRoom+' cùng phim và giờ có tổng '+formatVND(lower.total)+' tại '+lower.slot.roomName+
      ', thấp hơn '+formatVND(total-lower.total)+'. Bạn muốn chọn phương án đó để kiểm tra lại ghế không?'
    : 'Mình chưa thấy suất '+targetRoom+' cùng phim và giờ có đủ ghế và tổng thấp hơn. Mình giữ suất đang chọn.'));
}

export function readShowtimeChoice(text) {
  const ordinal = /\b(?:lay|chon|chot)\s+(?:phuong an|lua chon|suat)\s+(?:so\s+|thu\s+)?([1-8]|nhat|hai|ba|tu|nam|sau|bay|tam)\b/.exec(text);
  const seatQuestion = /^suat thu (nhat|hai|ba|tu|nam|sau|bay|tam)\s+(?:(?:do|ay|nay)\s+)?con\b/.exec(text);
  const token = (ordinal || seatQuestion)?.[1];
  return token ? Number(token) || (token === 'nhat' ? 1 : namedCounts[token === 'tu' ? 'bon' : token]) : null;
}

function rangeOf(text) {
  const range = new RegExp(clockToken + '\\s*(?:den|toi|va|[-–])\\s*' + clockToken).exec(text);
  const hours = !range && new RegExp('\\btu\\s+(\\d{1,2})\\s+(?:den|toi)\\s+'+clockToken).exec(text);
  if (!range && !hours) return null;
  const minMinutes = range ? clock(...range.slice(1, 4)) : clock(hours[1]);
  const maxMinutes = range ? clock(...range.slice(4, 7)) : clock(...hours.slice(2, 5));
  return minMinutes != null && maxMinutes != null && minMinutes <= maxMinutes
    ? { type:'RANGE', minMinutes, maxMinutes, label:displayClock(minMinutes)+'–'+displayClock(maxMinutes) } : null;
}

function findSeatGroup(slot, party, tier, preference, allowNear, now, excludeFront = false, requireAisle = false) {
  const raw = slot.rawSeats || [];
  const byCode = new Map(raw.map(seat => [seat.seatNumber, seat]));
  const groups = findContiguousAvailableSeats(raw, party, now, tier, { allWindows: true });
  const rowMap = Map.groupBy(raw, seat => seat.row);
  const rows = [...rowMap.keys()].sort();
  const score = codes => {
    const first = byCode.get(codes[0]);
    const row = [...(rowMap.get(first.row) || [])].sort((a,b)=>a.col-b.col);
    const split = resolveRowAisleSplitCol(row);
    const cols = codes.map(code => byCode.get(code).col);
    const aisle = cols.includes(split) || cols.includes(split+1);
    const middle = Math.abs(cols.reduce((sum,col)=>sum+col,0)/cols.length-(split+.5));
    const depth = Math.abs(rows.indexOf(first.row) - (rows.length - 1) * 0.6);
    return {codes,aisle,middle,depth,rowIndex:rows.indexOf(first.row)};
  };
  const back = preference==='back' || preference==='back_required';
  const isBack = group => group.rowIndex >= Math.ceil(rows.length*2/3);
  const permitted = group => (!excludeFront || group.rowIndex>0) && (!requireAisle || group.aisle) &&
    (preference!=='back_required'||isBack(group));
  const ranked = groups.map(score).filter(permitted).sort((a,b) =>
    (back ? b.rowIndex-a.rowIndex : 0) ||
    (preference==='aisle' ? Number(b.aisle)-Number(a.aisle) : 0) ||
    (preference==='center' ? a.middle-b.middle : 0) ||
    (a.middle + a.depth) - (b.middle + b.depth));
  if (ranked.length) return ranked[0];
  if (!allowNear || party!==2) return null;
  // Offer a nearby pair, explicitly distinguished from a contiguous block.
  for(const rowKey of back?[...rows].reverse():rows){
    const row=rowMap.get(rowKey);
    const inRow=row.filter(seat=>isSeatAvailableAt(seat,now)&&(!tier||seat.type===tier)).sort((a,b)=>a.col-b.col);
    const pair=inRow.slice(1).map((seat,i)=>[inRow[i],seat]).sort((a,b)=>(a[1].col-a[0].col)-(b[1].col-b[0].col))[0];
    if(pair && pair[1].col-pair[0].col<=3){
      const group=score(pair.map(seat=>seat.seatNumber));
      if(permitted(group))return {...group,near:true};
    }
  }
  return null;
}

export function resumesScopedTickets(message, visit) {
  const scope = visit?.conditions?.consultation;
  if (!scope?.showtimeId || !scope.seatCodes?.length) return false;
  const text = normalizeGenZVietnamese(message);
  return (/\b(?:tiep tuc dat ve|mo trang dat ve|sang trang dat ve|chuyen (?:minh |toi |tui )?sang dat ve|dua (?:minh |toi |tui )?(?:sang|qua) mua ve|continue booking|proceed to booking)\b/.test(text) ||
    /\bchot (?:\d+ |hai |ba |bon )?ghe (?:vua chon|luc nay|hoi nay|nay)\b/.test(text)) &&
    !/\b(?:doi|thay|khac|them|bot|giam|switch|change|different|instead|more|fewer)\b/.test(text);
}

export function rechecksScopedSeats(message, visit) {
  const scope=visit?.conditions?.consultation;
  if (!scope?.showtimeId || !scope.seatCodes?.length) return false;
  const text=normalizeGenZVietnamese(message);
  return /\bghe\s+(?:luc nay|hoi nay|vua chon|cu|do|ay)\b/.test(text) &&
    /\b(?:con|trong|kiem tra|xac minh)\b/.test(text) &&
    !/\b(?:doi|thay|khac|them|bot|giam)\b/.test(text);
}

export function asksScopedAvailability(message, visit) {
  const scope = visit?.conditions?.consultation;
  if (!scope?.showtimeId && !(scope?.movieId && scope.date?.dateKey && scope.time?.exactTime)) return false;
  const text = normalizeGenZVietnamese(message);
  return /^(?:(?:(?:noi|tra loi)\s+)?ngan(?: gon)?(?: thoi)?[,.;:\s]+)?(?:suat (?:do|ay|nay)\s+)?(?:co )?con (?:ve|ghe)(?: trong)? (?:khong|ko)[?.!\s]*$/.test(text);
}

function scopedPriceRecap(text) {
  return /\b(?:nhac|noi|doc|bao|tom tat|recap|remind)\b[^,;.!?]*\b(?:tong|gia|chi phi|total|cost)\b/.test(text);
}

function scopedRoomComparison(text) {
  return /^(?:(?:con|the con|vay con|what about|how about)\s+)?(?:phong\s+)?(?:imax(?: laser)?|dolby(?: atmos)?|gold class)(?: thi sao)?\s*$/.test(text.split(/[?.!;]/,1)[0]);
}

export function prepareSelectedMovieVisit(movie, session, changes, now, language, needSeatDetails) {
  const old=session.visit?.conditions?.consultation || {};
  const conditions=mergeVisitConditions(session.visit,changes);
  const movieId=String(movie._id);
  const pick=(key,former)=>conditions[key] === undefined ? former : conditions[key];
  const room=resolveCanonicalRoomType(pick('room',old.roomType ?? session.roomPreference));
  const date=pick('date',old.date);
  const time=pick('time',old.time);
  const scope={...old,movieId,roomType:room || null,date,time,party:pick('party',old.party),
    budget:pick('budget',old.budget),tier:pick('tier',old.tier?.value ? old.tier : old.tier && {value:old.tier})?.value};
  const newScreeningScope=scope.movieId!==old.movieId || room!==(old.roomType||'') ||
    JSON.stringify(date)!==JSON.stringify(old.date) || JSON.stringify(time)!==JSON.stringify(old.time);
  if (newScreeningScope) {
    delete scope.showtimeId;
    delete scope.quoteProposalId;
    delete scope.seatCodes;
  }
  const eligible=filterShowtimesByEntities(movie.showtimes,{dateFilter:date,timeFilter:time,format:scope.format,cinemaLocation:scope.cinema})
    .filter(slot=>!room || slot.roomType===room);
  const exact=room && date?.dateKey && time?.exactTime && eligible.length===1 ? eligible[0] : null;
  const en=language==='en';
  const group=scope.party;
  const tier=scope.tier || 'STANDARD';
  const tiers=group && (scope.seatTiers && tierTotal(scope.seatTiers)===group ? scope.seatTiers : {[tier]:group});
  const adjacent=conditions.adjacent ?? old.adjacent;
  let failure=exact?.seatsInitialized && exact.availableSeats===0
    ? (en?'This screening is sold out.':'Suất này đã hết ghế.') : null;
  if (exact?.bookingLink && group) {
    needSeatDetails?.([exact]);
    const quotes=ticketLines(exact,tiers);
    const price=quotes.every(quote=>quote.hasValidPrice) ? quotes.reduce((sum,quote)=>sum+quote.totalPrice,0) : null;
    if (price==null) failure=en?'The ticket price could not be verified.':'Chưa xác minh được giá vé.';
    else if (scope.budget!=null && price>scope.budget) {
      failure=(en?'Tickets exceed the budget by ':'Tiền vé vượt ngân sách ')+formatVND(price-scope.budget)+'.';
    } else if (!verifiedTierQuote(exact,tiers,adjacent,now)) {
      failure=adjacent ? (en?'There are not enough adjacent seats in the requested tiers.':'Suất này không đủ ghế liền nhau theo hạng yêu cầu.') :
        (en?'There are not enough seats in the requested tiers.':'Suất này không đủ ghế theo hạng yêu cầu.');
    }
  }
  const cards=buildInteractiveMovieCards([{movie,showtimes:failure ? [] : eligible}],now,scope.tier);
  const showtimes=cards[0]?.showtimes || [];
  scope.shownShowtimeIds=showtimes.map(slot=>slot.showtimeId);
  const constraints=[date?.[en?'labelEn':'label']||date?.dateKey,time?.[en?'labelEn':'label']||time?.exactTime,room].filter(Boolean).join(' · ');
  const prompt=!date ? (en?'What day would you like to go?':'Bạn muốn đi xem ngày nào?') :
    !room ? (en?'Which auditorium or showtime would you prefer?':'Bạn muốn chọn phòng hay suất giờ nào?') :
      (en?'Which of these showtimes would you like?':'Bạn muốn chọn suất nào trong danh sách?');
  const unavailable=constraints
    ? (en?`I couldn’t verify an available screening for ${constraints}. Which condition would you like to change?` :
      `Mình chưa tìm được suất đang mở bán phù hợp với ${constraints}. Bạn muốn đổi điều kiện nào?`)
    : (en?'I couldn’t verify any screenings currently on sale.':'Mình chưa xác minh được suất nào đang mở bán.');
  if (failure || (!showtimes.length && session.visit?.confirmedScreening)) {
    const alternatives=filterShowtimesByEntities(movie.showtimes,{dateFilter:date,format:scope.format,cinemaLocation:scope.cinema})
      .filter(slot=>slot.bookingLink && (!room || slot.roomType===room) && slot.showtimeId!==exact?.showtimeId);
    if(group)needSeatDetails?.(alternatives);
    const candidates=alternatives.flatMap(slot=>{
      if(!group)return [{slot}];
      const verified=verifiedTierQuote(slot,tiers,adjacent,now);
      return verified && (scope.budget==null || verified.quote.totalPrice<=scope.budget)
        ? [{slot,total:verified.quote.totalPrice}] : [];
    }).slice(0,2);
    const suggestions=candidates.map(({slot,total})=>[slot.time,slot.date,slot.roomName,total!=null && formatVND(total)].filter(Boolean).join(' · '));
    return {reply:[movie.title, constraints, failure || unavailable,
      session.visit?.confirmedScreening && (en?'Your confirmed screening remains selected.':'Suất đã xác nhận vẫn được giữ.'),
      suggestions.length && (en?'Other available showtimes: ':'Suất khác để tham khảo: ')+suggestions.join('; '),
      en?'Would you like to compare other screenings?':'Bạn muốn mình tìm thêm suất hoặc so giá phòng khác không?'].filter(Boolean).join(' · '),
      movieCards:[], conditions:{pendingScreening:{movieId,date,time,roomType:room,party:group}}, keepSelection:true};
  }
  const confirmation=en?`I’ve noted **${movie.title}**.`:`Mình ghi nhận bạn chọn **${movie.title}**.`;
  const confirmedScreening=changes.time?.exactTime && exact?.bookingLink && showtimes.length===1 ? {
    showtimeId:exact.showtimeId,movieId,dateKey:exact.dateKey,time:exact.time,roomType:exact.roomType,
  } : null;
  if(confirmedScreening) scope.showtimeId=confirmedScreening.showtimeId;
  const scheduleLabel=confirmedScreening ? (en?'Selected showtime:':'Suất đã chọn:') : prompt;
  const reply=[confirmation,showtimes.length ? `${scheduleLabel}\n${showtimes.map(slot=>
    `• ${slot.time} (${slot.date}) · ${slot.room} · ${slot.price}${scope.tier==='VIP'?' (VIP PRIME)':''}`).join('\n')}` : unavailable].join('\n\n');
  return {reply,movieCards:cards,confirmedScreening,conditions:{...changes,...(room&&{room}),date,time,party:scope.party,budget:scope.budget,consultation:scope,
    ...(newScreeningScope&&{pendingScreening:null})},newScreeningScope};
}

export function readScopedVisitRequest(message, visit) {
  const scope=visit?.conditions?.consultation;
  if (!scope?.movieId) return null;
  const text=normalizeGenZVietnamese(message);
  const changesPrice = /\b(?:calculate|recalculate|reprice|work out|tinh lai|bao gia lai)\b/.test(text) &&
    Boolean(readVisitLanguage(message).party);
  if (scope.showtimeId && changesPrice) return INTENTS.TICKET_PRICE;
  if (scope.date?.dateKey && scope.roomType &&
      /\b(?:same (?:film|movie|room|date|day)|giu (?:nguyen )?(?:phim|ngay|phong))\b/.test(text) &&
      readVisitLanguage(message).time?.exactTime) return INTENTS.SHOWTIME_SEARCH;
  if ((scope.foodNeeds?.length || scope.quoteComboId || scope.foodQuotePending) && scopedPriceRecap(text)) {
    return INTENTS.TICKET_PRICE;
  }
  if ((visit.conditions.pendingScreening?.time?.exactTime || scope.time?.exactTime) && scopedRoomComparison(text)) {
    return INTENTS.SHOWTIME_SEARCH;
  }
  return null;
}

/** Resolve constrained customer queries against one session scope and verified inventory. */
export function resolveVisitQuery({message, parsed, previous, changes, context, now, semantic, requestEdit, intent, language, needSeatDetails, preferredRoom, turnPolicy = {}}) {
  const t=normalizeGenZVietnamese(message).replace(/\b(ve (?:va|lan)) nc\b/g,'$1 nuoc');
  const keepsScreening = withoutScreeningRetention(t) !== t ||
    /\bgiu (?:dung|nguyen) (?:gio|suat)\b/.test(t) ||
    /\b(?:chi (?:doi|chinh|ha|tang)(?:\s+\w+){0,3}\s+(?:ngan sach|muc toi da|tran)|(?:con lai|moi thu khac)\b[^,.!?]*\bgiu nguyen|only (?:change|raise|lower) (?:the )?(?:budget|cap)|keep everything else)\b/.test(t) ||
    /\bchi (?:dung )?(?:imax|dolby|gold class)\s+\d{1,2}\s*(?:h|gio|:)/.test(t);
  const old=previous?.conditions?.consultation;
  if (turnPolicy.recap && (previous?.movieId || old?.movieId)) {
    const constraints=mergeVisitConditions(previous);
    const confirmed=previous.confirmedScreening;
    const scope = { ...old, movieId:confirmed?.movieId || previous.movieId || old.movieId,
      roomType:resolveCanonicalRoomType(confirmed?.roomType || constraints.room || old?.roomType) ||
        confirmed?.roomType || constraints.room || old?.roomType,
      date:confirmed?.dateKey ? {dateKey:confirmed.dateKey} : constraints.date ?? old?.date,
      time:confirmed?.time ? {exactTime:confirmed.time} : constraints.time ?? old?.time,
      party:constraints.party ?? old?.party, budget:constraints.budget ?? old?.budget,
      tier:constraints.tier?.value ?? old?.tier, adjacent:constraints.adjacent ?? old?.adjacent,
      confirmed:Boolean(confirmed) };
    return {intent:INTENTS.SHOWTIME_SEARCH,keepSelection:true,reply:describeConsultation(scope,context,language)};
  }
  const facts=readVisitTurnFacts(message);
  const childAge=namedChildAge(t);
  const ratingQuestion = Number.isInteger(childAge ?? old?.age) && parsed.matchedMovie?.verifiedAgeRating &&
    asksAboutGuardians(t);
  if (ratingQuestion) {
    const movie=parsed.matchedMovie;
    const age=childAge ?? old.age;
    const allowed=moviePermittedForAge(movie,age);
    return {intent:INTENTS.MOVIE_DETAIL,keepSelection:true,conditionUpdates:{
      childAge:age,consultation:{...old,age,discussedMovieId:String(movie._id)},
    },reply:language==='en'
      ? movie.title+' is rated '+movie.verifiedAgeRating+'. '+(allowed? 'A '+age+'-year-old meets this rating.' :
        'A '+age+'-year-old is below this age limit even if accompanied by a parent.')
      : movie.title+' có nhãn '+movie.verifiedAgeRating+'. '+(allowed?'Trẻ '+age+' tuổi phù hợp với nhãn này.' :
        'Trẻ '+age+' tuổi chưa đủ tuổi xem, kể cả khi đi cùng phụ huynh.')};
  }
  const excludedReference=old?.discussedMovieId && /\b(?:bo|loai|skip|exclude)\s+(?:han\s+)?(?:bo|phim|movie|film)\s+(?:do|ay|that)\b/.test(t)
    ? old.discussedMovieId : null;
  const tierRevision=old?.seatTiers && facts.tierDelta;
  const explicitSeatTiers=semantic?.visitFacts?.seatTiers || facts.mixedTiers;
  const seatTiers=explicitSeatTiers || (tierRevision ? {
    ...old.seatTiers,[tierRevision.tier]:(old.seatTiers[tierRevision.tier]||0)+tierRevision.quantity,
  } : old?.seatTiers);
  const limit=requestedScreeningLimit(t);
  const filmLimit=requestedFilmLimit(t);
  const startWindow=readVisitStartWindow(t,old?.time);
  const alternateFilm=old?.suggestedMovieId && /\b(?:phuong an|lua chon|phim|bo|option|film|movie)\s+khac\b|\b(?:another|different) (?:option|film|movie)\b/.test(t);
  const recallAge=Number.isInteger(old?.age) && /\b(?:qua tuoi|hop tuoi|age.appropriate|age rating)\b/.test(t);
  const noSoftDrinkGuests=readDrinkExclusion(t);
  const referencedFilm=old?.suggestedMovieId && /\b(?:phim|bo) (?:vua nhac|vua goi y|ay|do)\b|\b(?:that film|the suggested movie)\b/.test(t);
  if (referencedFilm && /\b(?:the loai|thien ve|genre|musical|action)\b/.test(t) && !alternateFilm) {
    const movie=context.movies.find(item=>String(item._id)===old.suggestedMovieId);
    const genres=genreNames(canonicalGenres(movie?.genre),language==='en');
    if (genres) return {intent:INTENTS.MOVIE_DETAIL,keepSelection:true,
      reply:language==='en' ? movie.title+' is listed as '+genres+'.' :
        movie.title+' được xếp vào thể loại '+genres+'.'};
  }
  const partyRevision=readVisitPartyRevision(message);
  const pending=previous?.conditions?.pendingScreening;
  const refersToOldScreening = /\b(?:(?:suat|phuong an) (?:cu|da chon|ban dau)|ghe luc nay|(?:previous|original) (?:option|showtime|screening))\b/.test(t);
  let largeParty=readLargeVisitGroup(message);
  const confirmsPending = pending && /\b(?:chon|chot|lay|xac nhan|confirm|choose)\s+(?:suat|gio|phuong an|that showtime)\b/.test(t) &&
    !/\b(?:cu|previous)\b/.test(t);
  if (pending && resumesScopedTickets(message,previous) && !refersToOldScreening) {
    return {intent:INTENTS.SHOWTIME_SEARCH,keepSelection:true,pendingScreening:pending,
      reply:'Bạn muốn tiếp tục với suất cũ hay chọn suất vừa hỏi? Mình sẽ kiểm tra lại trước khi mở trang đặt vé.'};
  }
  const cheaperRoom = /\bdoi sang (dolby(?: atmos)?|imax|gold class) neu re hon\b/.exec(t)?.[1];
  if (reviewsScopedQuote(message,previous) || cheaperRoom && /\bgiu dung phim va gio\b/.test(t)) {
    const movie=context.movies.find(movie=>String(movie._id)===old?.movieId);
    return reviewCurrentQuote(old||{},movie,context,parsed.budgetPlan?.budget,resolveCanonicalRoomType(cheaperRoom),now,needSeatDetails);
  }
  const staleSeatRequest = /\bghe (?:minh|toi|tui)?\s*(?:vua )?chon\b.*\bkhong con (?:ban duoc|trong|kha dung)\b/.test(t) &&
    /\b(?:giu gia|doi sang|ghe khac)\b/.test(t);
  if (staleSeatRequest && !old?.seatCodes?.length) return {intent:INTENTS.SEAT_AVAILABILITY,keepSelection:true,
    reply:'Mình cần đúng suất và mã ghế để kiểm tra tồn và giá mới. Bạn cho mình biết suất và ghế đã chọn nhé. Giá sẽ được xác nhận trên trang đặt vé.'};
  const viewedLast = /\b(?:dong (?:cuoi|duoi)|last (?:row|option|screening))\b/.test(t);
  const choiceIndex=old?.shownShowtimeIds?.length && (readShowtimeChoice(t) || (viewedLast ? old.shownShowtimeIds.length : null));
  if (pending && choiceIndex && !/\b(?:danh sach cu|phuong an cu|previous list)\b/.test(t)) {
    return {intent:INTENTS.SHOWTIME_SEARCH,keepSelection:true,pendingScreening:pending,
      reply:'Bạn đang hỏi suất nào trong yêu cầu mới? Cho mình giờ và loại phòng để kiểm tra đúng trước khi chọn.'};
  }
  const resumesTickets = resumesScopedTickets(message, previous) &&
    (!pending || refersToOldScreening);
  const rechecksSeats = rechecksScopedSeats(message, previous) || Boolean(staleSeatRequest && old?.showtimeId);
  const commitsDisplayedOption = choiceIndex && /\bchot (?:phuong an|lua chon|suat)\b/.test(t);
  if (!old?.showtimeId && !choiceIndex && /\bchot (?:phuong an|lua chon) (?:vua tu van|luc nay|truoc do)\b/.test(t)) {
    return {intent:INTENTS.BOOKING_GUIDE,keepSelection:true,
      reply:'Mình chưa có phương án cụ thể để kiểm tra lại. Bạn chọn phim và suất chiếu trước nhé, rồi mình sẽ kiểm tra ghế và giá.'};
  }
  if (asksScopedAvailability(message, previous) &&
      (!pending || refersToOldScreening)) {
    const movie = context.movies.find(item => String(item._id) === old.movieId);
    const answer = reply => ({intent:INTENTS.SEAT_AVAILABILITY, reply, keepSelection:true});
    const matches = movie?.showtimes?.filter(item => item.bookingLink && (old.showtimeId
      ? item.showtimeId === old.showtimeId : item.dateKey===old.date.dateKey && item.time===old.time.exactTime &&
        (!old.roomType || item.roomType===old.roomType))) || [];
    if (matches.length > 1) return answer('Có nhiều phòng cùng giờ. Bạn muốn kiểm tra ghế ở phòng nào?');
    const [slot] = matches;
    if (!slot) return answer('Mình chưa xác minh được suất đó còn mở bán.');
    needSeatDetails?.([slot]);
    if (!slot.rawSeats?.length) return answer('Mình chưa xác minh được tình trạng ghế của suất đó.');
    const available = slot.rawSeats.filter(seat => isSeatAvailableAt(seat,now)).length;
    return answer(`${movie.title} lúc ${slot.time} ${available ? 'còn '+available+' ghế trống' : 'không còn ghế trống'} khi mình kiểm tra.`);
  }
  const reactsToOption = /^(?:(?:suat|phuong an|lua chon)\s+(?:do|ay|nay)\s+)?(?:nghe|co ve)\s+(?:cung |kha )?(?:on|hay|hop ly|duoc)\b/.test(t) &&
    !/\b(?:dat|chot|lay|doi|xac nhan|nhung)\b/.test(t);
  if (old?.movieId && reactsToOption) {
    return {intent:INTENTS.GENERAL_CHAT,reply:'Bạn muốn mình kiểm tra ghế trống cho suất đó không?',keepSelection:true};
  }
  const capabilities=/\b(?:giup (?:duoc )?(?:nhung )?gi|co the lam gi|what can you (?:do|help))\b/.test(t);
  const rating=t.match(/\b(t11|t13|t16|t18)\b/)?.[1]?.toUpperCase();
  const policy=rating && !parsed.matchedMovie && (/\b(?:phan loai|quy dinh|age rating|age restriction)\b/.test(t) ||
    /\b\d{1,2}\s*(?:tuoi|years? old)\b/.test(t));
  const snack=requestEdit?.comboQuantity !== undefined || /\b(?:combo|bap|popcorn|nuoc ngot|ly nuoc|chai nuoc|lon nuoc)\b/.test(t);
  const tickets=/\b(?:ve|tickets?|suat|showtimes?|ghe|seats?)\b/.test(t);
  if (intent === INTENTS.CONCESSION_COMBO && !tickets) largeParty = null;
  const priceIntent=[INTENTS.TICKET_PRICE,INTENTS.BUDGET_PLANNER].includes(intent) ||
    requestsTicketQuote(t) || /\b(?:tinh|bao|kiem tra)\s+(?:(?:ca|luon|lai|giup|minh|toi)\s+)*(?:tien|gia|tong|chi phi)\b/.test(t);
  const exactPriceRequest = priceIntent && parsed.matchedMovie &&
    (changes.time || parsed.timeFilter)?.type === 'EXACT';
  const quotesPendingParty=priceIntent && pending?.party>8 && !refersToOldScreening &&
    !changes.party && !parsed.ticketQuantity && !parsed.matchedMovie && rawScheduleReference(t);
  const quotedLargeParty=priceIntent ? largeParty || (quotesPendingParty ? pending.party : null) : null;
  const singlesOnly=language!=='en' && /\b(?:chi\s+(?:(?:lay|mua|chon|tinh)\s+)?mon le|(?:lay|mua|tinh)\s+tung mon(?: le)?)\b/.test(t);
  const retainsExistingBasket = Boolean(old?.quoteComboId || old?.requiredCombo || old?.foodNeeds?.length) &&
    /\b(?:(?:khong|dung) (?:them|bo|bot) (?:\S+ )?combo|(?:do not|don[’']t) (?:add|remove) (?:any |the )?combo)\b/.test(t);
  const excludeCombo=singlesOnly || !retainsExistingBasket && language!=='en' &&
    /\b(?:khong (?:(?:lay|mua|can|kem|them|dung|chot) )?combo|dung them combo|bo combo|chi (?:muon )?(?:mua|lay|tinh) ve\b.*\bdung gioi thieu do an)\b/.test(t);
  const ordersCombo = /\b(?:them|lay|mua|kem|add|buy)\s+(?:(?:dung|just)\s+)?(?:\d+|mot|hai|ba|bon|one|two|three)\s+combos?\b/.test(t);
  const asksSeatView=asksForSeatPreviewMode(message) ||
    /\b(?:goc nhin|mo phong|seat view)\b/.test(t) && /\b(?:ghe|seats?|3d)\b/.test(t) ||
    Boolean(old?.showtimeId && /\b(?:xem|mo)\s+(?:goc\s+)?3d\b/.test(t) &&
      !/\b(?:phim|suat|dinh dang)\s+3d\b/.test(t));
  const maps=asksSeatView || /\b(?:so do|goc nhin|seat map|seat view)\b/.test(t)&&/\b(?:ghe|seats?|2d|3d)\b/.test(t);
  const range=rangeOf(t);
  const endText=t.match(new RegExp('(?:ket thuc|xong|ends?|finish(?:es)?)\\s+(?:(?:thi|van|phai|can|must|still)\\s+)*(?:truoc|before)\\s*'+clockToken));
  const fromText=t.match(new RegExp('(?:ranh\\s+)?(?:tu|from)\\s*'+clockToken)) ||
    t.match(new RegExp(clockToken+'\\s*(?:tro di|tro len)\\b'));
  const endBefore=endText ? clock(...endText.slice(1,4)) : null;
  const dubbed=/\b(?:long tieng|dubbed)\b/.test(t);
  const requestedSubtitles=/\b(?:phu de|subtitles?|subbed)\b/.test(t);
  const ordinalSeatQuestion = choiceIndex && /^suat thu \w+\s+(?:(?:do|ay|nay)\s+)?con\b/.test(t);
  const genreText=withoutScheduleCounts(ordinalSeatQuestion ? t.replace(/^suat thu \w+/,'') : t)
    .replace(/\bca hai\b|\b(?:hai|two)\s+(?:nguoi|ve|ghe|cho|nuoc|khach|ban|dua|ly|chai|lon|phan|people|tickets?|seats?|drinks?)\b/g,'');
  const exclusions=canonicalGenres([...(parsed.excludedGenres || []), ...(genreText.match(/\b(?:tranh|so (?:canh|phim)|khong (?:xem|thich)|avoid|exclude)\s+[^,.!?]+/g) || [])].join(' '));
  const genreClauses=genreText.split(/[,;.!?]/).filter(clause=>
    /\b(?:the loai|genre|chi xem|only watch)\b/.test(clause) ||
    !/\b(?:thich|uu tien|prefer|ideally|neu co|if possible)\b/.test(clause));
  const genreRevision=readVisitGenreRevision(genreText);
  const fallbackClause=/\b(?:neu khong co|if no)\s+([^,;.!?]+?)(?:[,;]\s*(?:thi )?(?:moi )?|\s+(?:thi (?:moi )?|moi ))(?:quay ve|tro ve|fall back to)\s+([^,;.!?]+)/.exec(genreText);
  const fallbackGenres=fallbackClause && {
    primary:canonicalGenres(fallbackClause[1]),secondary:canonicalGenres(fallbackClause[2]),
  };
  const excludesRatings=[...t.matchAll(/\b(?:bo|tru|tranh|loai|exclude|avoid)\s+(?:phim nao |phim |co )?(?:nhan |phan loai |rated )?(t(?:11|13|16|18))\b/g)]
    .map(([,rating])=>rating.toUpperCase());
  const genre=(genreRevision?.genres || canonicalGenres(genreClauses.join(' ')))
    .filter(key=>!exclusions.includes(key) && !genreRevision?.excludedGenres.includes(key));
  const relativeScreeningDate=turnPolicy.inquiry?.date?.dateKey && /\b(?:hom sau|the following day|day after that)\b/.test(t) ?
    getVNDateParts(new Date(Date.parse(turnPolicy.inquiry.date.dateKey+'T12:00:00+07:00')+86_400_000)) : null;
  const date=ordinalSeatQuestion ? null :
    (relativeScreeningDate && parseVietnameseDateFromText(relativeScreeningDate.displayDate,now)) || changes.date || parsed.dateFilter ||
    ((fromText || startWindow || ambiguousVisitStart(t) || childAge!=null || excludedReference) && /\bmai\b/.test(t)
      ? parseVietnameseDateFromText('ngày mai',now) : null);
  const ambiguousStart=Boolean(!startWindow && date && ambiguousVisitStart(t) && (limit || parsed.budgetPlan?.roomType));
  const aisle=/\b(?:loi di|aisle)\b/.test(t) && /\b(?:canh|sat|gan|next to|near)\b/.test(t);
  const backCleared=/\b(?:khong (?:can|muon|uu tien)|bo uu tien)\s+(?:ngoi\s+)?(?:xa man hinh|hang sau|phia sau|cuoi phong)\b/.test(t);
  const backRequested=!backCleared&&/\b(?:xa man hinh|hang sau|phia sau|cuoi phong|xa san khau)\b/.test(t);
  const excludeFront=/\b(?:khong (?:ngoi |lay |chon )?|tranh |tru )hang (?:dau|sat man hinh)\b/.test(t);
  const total=t.match(/\b(?:tong cong|tong so|total of|in total)\s+(\d+|mot|hai|ba|bon|nam|sau|bay|tam)\s+(?:nguoi|khach|people|guests)\b/);
  const countsSeats=asksAvailableSeatCount(t);
  const seatRequest=countsSeats || resumesTickets || rechecksSeats || maps || backRequested || backCleared || aisle || intent===INTENTS.SEAT_AVAILABILITY && !partyRevision || parsed.requireContiguousSeats || changes.adjacent===true ||
    parsed.seatAdviceMode==='SEAT_ADVICE';
  let party=quotedLargeParty || (total ? Number(total[1])||namedCounts[total[1]] :
    changes.party || (noSoftDrinkGuests && readVisitLanguage(message,now).party) ||
    (seatRequest ? parsed.ticketQuantity || previous?.conditions?.party || old?.party || previous?.party : null));
  const age=changes.childAge ?? childAge;
  const combos=(context.concessions || []).filter(eligibleCombo).sort((a,b)=>a.price-b.price);
  const simple=(reply,intent=INTENTS.GENERAL_CHAT)=>({reply,intent});
  const english=language==='en';
  if ((explicitSeatTiers || tierRevision) && (Object.values(seatTiers).some(quantity=>quantity<0) ||
      tierTotal(seatTiers)<1 || tierTotal(seatTiers)>8 ||
      explicitSeatTiers && facts.party && facts.party!==tierTotal(seatTiers))) {
    return {...simple(english ? 'Please confirm the number of tickets in each tier.' :
      'Bạn xác nhận lại số vé từng hạng giúp mình nhé. Mình giữ phương án trước.',INTENTS.TICKET_PRICE),keepSelection:true};
  }
  if (explicitSeatTiers || tierRevision) party=tierTotal(seatTiers);
  const rememberedParty=old?.party ?? previous?.conditions?.party ?? previous?.party;
  const asksOnlyParty = /\b(?:nhac lai so nguoi|nhac lai nhom|bao lai so nguoi|(?:confirm|repeat) (?:the )?(?:headcount|party size))\b/.test(t);
  const revisesPerGuestCap = Boolean(changes.budget && readVisitTurnFacts(t).perGuest);
  if (partyRevision?.type==='keep' && rememberedParty && !changes.party && !revisesPerGuestCap) {
    return { ...simple(english ? 'The group still has '+rememberedParty+' people.' :
      'Nhóm vẫn giữ nguyên '+rememberedParty+' người.',INTENTS.TICKET_PRICE),keepSelection:true };
  }
  if (partyRevision?.type==='keep' && rememberedParty &&
      (asksOnlyParty || !snack && !changes.budget && !changes.date && !changes.time && !changes.room && !changes.tier && !changes.adjacent)) {
    return {...simple(english ? `The group remains at ${rememberedParty} people.` : `Nhóm vẫn giữ nguyên ${rememberedParty} người.`),keepSelection:true};
  }
  if (partyRevision?.type==='conditional' && !changes.party) {
    return {...simple(english ? 'I’ve kept the current group size. Please confirm the change once the condition is met.' :
      'Mình đang giữ số người hiện tại. Bạn xác nhận thay đổi khi điều kiện đó được đáp ứng nhé.'),keepSelection:true};
  }
  if (partyRevision?.type==='delta' && !changes.party && !readLargeVisitGroup(message)) {
    return {...simple(english ? 'What is the final number of people in the group?' : 'Bạn xác nhận giúp mình tổng số người cuối cùng của nhóm nhé.'),keepSelection:true};
  }
  if (date && /\b(?:suat|ve)\b.*\bchua (?:mo )?ban\b/.test(t) &&
      /\b(?:mo link|link mua|dat ve|mua ve)\b/.test(t)) {
    const movies = parsed.matchedMovie ? [parsed.matchedMovie] : context.movies;
    const upcoming = movies.flatMap(movie=>(movie.showtimes||[]).filter(slot=>slot.dateKey===date.dateKey &&
      slot.saleStatus==='COMING_SOON' && slot.seatsInitialized && !slot.isRoomUnavailable));
    const time = upcoming.length===1 && upcoming[0].bookingOpenTime && getVNDateParts(upcoming[0].bookingOpenTime);
    return simple(time ? 'Suất chưa mở bán. Hệ thống ghi nhận mốc mở bán '+time.timeStr+' ngày '+time.displayDate+'.' :
      'Mình chưa xác minh được suất mở bán hoặc mốc mở bán cho ngày đó. Bạn muốn kiểm tra phim và suất nào?',
    INTENTS.SHOWTIME_SEARCH);
  }
  if (/\b(?:2|hai) ly\b/.test(t) && /\b(?:1|mot) (?:ly )?khong da\b/.test(t) &&
      /\b(?:1|mot) (?:ly )?(?:binh thuong|co da)\b/.test(t) && excludesPopcorn(t)) {
    const drinks = (context.concessions||[]).filter(item => item.category==='DRINK' && item.isActive!==false &&
      Number.isFinite(item.price) && (item.stock==null||item.stock>=2));
    const menu = drinks.slice(0,3).map(item => item.name+' '+formatVND(item.price)+'/ly').join(', ');
    return simple('Bạn muốn 1 ly không đá và 1 ly bình thường. Mình chưa xác minh được tùy chỉnh đá tại quầy. '+
      (menu ? 'Nước lẻ không kèm bắp đang có: '+menu+'.' : 'Bạn có thể hỏi quầy về nước lẻ không kèm bắp.'),INTENTS.CONCESSION_COMBO);
  }
  const substituteFlavor = /\bcombo\b.*\b(?:het|khong con)\b.*\b(?:doi|thay) sang\s+(?:vi\s+)?(pho mai|caramel|bo|man)\b/.exec(t)?.[1];
  if (substituteFlavor) {
    const alternatives = combos.filter(item => matchesConcession(item,[{kind:'POPCORN',detail:substituteFlavor}])).slice(0,3);
    return simple(alternatives.length
      ? alternatives.map(comboLine).join('\n')+'\nBạn xác nhận có muốn chọn phương án này trước khi đổi nhé.'
      : 'Mình chưa xác minh được combo còn hàng có vị thay thế và giá tương ứng. Bạn muốn chọn vị khác để mình kiểm tra không?',
    INTENTS.CONCESSION_COMBO);
  }
  if (/\bcombo\b/.test(t) && /\b(?:anh|hinh|poster) cu\b/.test(t) && /\b(?:giam|uu dai|khuyen mai)\b/.test(t)) {
    return simple('Ảnh cũ chưa xác nhận được ưu đãi hiện hành. Bạn gửi tên hoặc mã ưu đãi để đối chiếu hạn và điều kiện áp dụng. Mình chưa áp mức giảm đó.',INTENTS.CONCESSION_COMBO);
  }
  if(capabilities) return simple('Chào bạn! Mình có thể giúp bạn chọn phim hợp độ tuổi, xem lịch chiếu, giải thích các loại phòng, kiểm tra ghế và góc nhìn 3D, tính giá vé và combo, hoặc hướng dẫn đặt vé. Bạn muốn bắt đầu từ đâu?');
  if(policy){
    const minimum=Number(rating.slice(1));
    const viewerAge=age ?? Number(t.match(/\b(\d{2})\s+tuoi\b/)?.[1]);
    const eligible=Number.isInteger(viewerAge)&&allowedRatings(viewerAge).includes(rating);
    const alternatives=Number.isInteger(viewerAge) && !eligible && context.movies.filter(movie=>
      movie.verifiedAgeRating && moviePermittedForAge(movie,age) &&
      filterShowtimesByEntities(movie.showtimes,{dateFilter:date,timeFilter:parsed.timeFilter,cinemaLocation:parsed.cinemaLocation})
        .some(slot=>slot.bookingLink && (slot.availableSeats==null || slot.availableSeats>0))).slice(0,3);
    const choices=alternatives?.length ? ' Các phim có nhãn phù hợp và đang có suất mở bán: '+alternatives.map(movie=>movie.title).join(', ')+'.' : '';
    const reply=rating+' là phân loại dành cho người từ đủ '+minimum+' tuổi. '+
      (Number.isInteger(viewerAge) ? (eligible ? 'Khán giả '+viewerAge+' tuổi đáp ứng mức phân loại này.' :
        'Trẻ '+viewerAge+' tuổi chưa đủ tuổi xem phim phân loại '+rating+', kể cả khi đi cùng người lớn.') : '')+choices;
    return {...simple(reply),...(Number.isInteger(viewerAge) && {conditionUpdates:{
      childAge:viewerAge, consultation:{...old,age:viewerAge},
    }})};
  }
  const requirements=concessionRequirements(t, semantic?.comboRequirements, combos);
  const menuCap=changes.budget || parsed.budgetPlan?.budget;
  const servingOrder=readServingOrder(message,requirements);
  const foodEdits = !servingOrder && !ordersCombo && language!=='en' &&
    (old?.foodNeeds?.length || old?.quoteComboId || old?.requiredCombo || old?.ticketsOnly) ? readVisitFoodEdits(t) : [];
  const editsFood=foodEdits.length>0;
  const scenarioQuote=turnPolicy.hypothetical && Boolean(old?.showtimeId);
  const menuInquiry=!servingOrder && !scenarioQuote && requestEdit?.comboQuantity==null && readMenuInquiry(message,combos);
  if (menuInquiry) {
    const {needs,matches,requestedOptions}=menuInquiry;
    const choices=matches.filter(item=>requestedOptions.every(detail=>matchesConcession(item,[{kind:'DRINK',detail}])));
    const explanation=requestedOptions.length
      ? ' Mình thấy '+requestedOptions.join(', ')+' trong tùy chọn nước. Bạn có thể hỏi quầy để xác nhận cách chọn riêng từng ly.' : '';
    return { ...simple(choices.length ? choices.slice(0,3).map(comboLine).join('\n')+explanation+
      ' Mình chưa thêm món vào phương án.' : 'Mình chưa xác minh được combo đúng thành phần đang hỏi. Giỏ hiện tại vẫn được giữ.',INTENTS.CONCESSION_COMBO),
      keepSelection:true,exploration:{foodNeeds:needs,options:requestedOptions} };
  }
  const foodNeeds=servingOrder?.needs || (language==='en'?[]:readVisitFoodNeeds(t,requirements));
  const quantifiedFood=foodNeeds.some(need=>Number.isSafeInteger(need.quantity));
  if (ordersCombo && foodNeeds.length) {
    const popcorn = foodNeeds.find(need=>need.kind==='POPCORN');
    if (popcorn && popcorn.quantity == null) popcorn.quantity=1;
  }
  const changesGroupSize=/\bnhom(?: minh)? giam tu .+ xuong\b/.test(t) && Boolean(party);
  if (party && menuCap && /[,;]\s*chung bap[.!?\s]*$/.test(t)) {
    const snack=foodNeeds.find(need=>need.kind==='POPCORN'&&!need.perGuest);
    if (snack && snack.quantity==null) snack.quantity=1;
  }
  if (language!=='en' && /\bca ve (?:va|lan) nuoc\b/.test(t) && (party || old?.party || previous?.party) &&
      !/\b(?:chia|chung|tong(?: cong)? \d+ ly)\b/.test(t)) {
    const drink = foodNeeds.find(need=>need.kind==='DRINK');
    if (!drink) foodNeeds.push({kind:'DRINK',quantity:1,perGuest:true,details:[]});
    else if (drink.quantity==null) Object.assign(drink,{quantity:1,perGuest:true});
  }
  if (!party && foodNeeds.some(row=>row.perGuest)) {
    party=previous?.conditions?.party || old?.party || previous?.party || null;
  }
  const requestsSeparateSnacks=singlesOnly || foodNeeds.length>0 ||
    /\b(?:van lay|them|giu)\s+(?:bap|nuoc|mon)\b/.test(t);
  const removeBasket=(excludeCombo || /\b(?:bo|gach|loai|remove|skip)\s+(?:do an|phan an|food|snacks)\b/.test(t)) && !requestsSeparateSnacks;
  const ticketsOnly=readVisitTurnFacts(t).ticketsOnly || language!=='en' && (removeBasket ||
    /\b(?:chi (?:mua|lay|tinh) (?:tien )?ve|chi (?:tien )?ve)\b/.test(t) ||
    !changes.party && /\bve thoi\b/.test(t));
  const specificIngredients=/\b(?:co chua|chua thanh phan|contains?|ingredients?|tuy chon|options?|thanh phan)\b/.test(t);
  const totalSpending=/\b(?:tong|ca nhom|tinh luon|tinh ca|bao gom|gom ca|kem theo|ngan sach|total|quote|itemi[sz]e)\b/.test(t) ||
    Boolean(menuCap && (parsed.matchedMovie || parsed.dateFilter || parsed.timeFilter || old?.movieId) &&
      /\bca\s+(?:bap nuoc|combo)\b/.test(t));
  const menuOnly=!tickets&&!totalSpending&&/\b(?:combo nao|combo co gi|menu|thuc don)\b/.test(t);
  const noPopcorn=excludesPopcorn(t);
  const eligibleFood=item=>(!excludeCombo || item.category!=='COMBO') && (!noPopcorn || item.category==='DRINK');
  const comparesFoodOnly=!tickets&&!totalSpending&&foodNeeds.length&&
    /\b(?:tiet kiem(?: nhat)?|re nhat|re hon|gia thap nhat)\b/.test(t);
  if (comparesFoodOnly) {
    if (foodNeeds.some(need=>need.quantity==null || (need.perGuest&&!party))) {
      return simple('Bạn muốn tính bao nhiêu phần mỗi món cho cả nhóm?',INTENTS.CONCESSION_COMBO);
    }
    const inventory=context.concessions||[];
    const singles=inventory.filter(item=>item.category!=='COMBO');
    const options=[
      {label:'Mua lẻ',quote:quoteVisitBasket(singles,foodNeeds,party)},
      ...combos.filter(combo=>!excludeCombo&&Array.isArray(combo.components)&&combo.components.length).slice(0,15).map(combo=>({
        label:combo.name+' và món lẻ nếu cần',
        quote:quoteVisitBasket([...singles,combo],foodNeeds,party),
        comboId:String(combo._id),
      })),
    ].filter(({quote,comboId})=>quote.state==='QUOTED' &&
      (!comboId||quote.lines.some(({product})=>String(product._id)===comboId)));
    if(!options.length)return simple('Mình chưa xác minh đủ thành phần, số lượng hoặc tồn kho để so giá.',INTENTS.CONCESSION_COMBO);
    const best=options.reduce((a,b)=>a.quote.price<=b.quote.price?a:b);
    return simple(options.map(({label,quote})=>label+' · '+formatVND(quote.price)).join('\n')+
      '\nRẻ nhất trong các cách đã so là '+best.label.toLowerCase()+'.\n'+describeVisitBasket(best.quote),INTENTS.CONCESSION_COMBO);
  }
  if (!tickets && !(ordersCombo && rememberedParty) && !changesGroupSize && !old?.showtimeId && !old?.movieId && !previous?.movieId &&
      !parsed.matchedMovie && !parsed.dateFilter && !parsed.timeFilter &&
      foodNeeds.length && (party || foodNeeds.every(need=>!need.perGuest)) && !specificIngredients) {
    const basket=quoteVisitBasket((context.concessions||[]).filter(eligibleFood),foodNeeds,party);
    if(basket.state==='QUOTED')return simple(describeVisitBasket(basket)+'\nTổng bắp nước: '+formatVND(basket.price)+'.',INTENTS.CONCESSION_COMBO);
    if(basket.state==='UNAVAILABLE')return simple('Mình chưa xác minh được giỏ còn hàng đáp ứng đủ số lượng bạn yêu cầu.',INTENTS.CONCESSION_COMBO);
  }
  const quoteConfirmedPlan = turnPolicy.commitsScreening && Boolean(
    (party||old?.party) && (menuCap||old?.budget) && (parsed.matchedMovie||old?.movieId) &&
    (date||old?.date) && (changes.time||parsed.timeFilter||old?.time));
  const groupQuote=Boolean((foodNeeds.length && (!specificIngredients || totalSpending) ||
    snack && quoteConfirmedPlan ||
    snack && (menuCap || priceIntent && tickets) && totalSpending && !specificIngredients ||
    ordersCombo && (old?.party || previous?.party)) &&
    (party||old?.party||previous?.party||menuCap&&foodNeeds.some(row=>row.perGuest)) &&
    !menuOnly&&!/\b(?:rieng (?:combo|bap)|chi (?:tinh|xem) (?:combo|bap)|chi combo)\b/.test(t));
  const hasPricedBasket=Boolean(old?.foodNeeds?.length || old?.quoteComboId || old?.foodQuotePending);
  const budgetRecap=hasPricedBasket && (intent===INTENTS.BUDGET_PLANNER || intent===INTENTS.TICKET_PRICE) &&
    (semantic?.operation==='summarize' || scopedPriceRecap(t));
  const recalculate=budgetRecap || /\b(?:tinh lai|bao gia lai|tong moi|het bao nhieu|(?:doc|gui|bao) lai so tien|(?:gio(?: hang)?|so du) goc|recalculate|reprice)\b/.test(t) ||
    intent===INTENTS.TICKET_PRICE && Boolean(old?.showtimeId && changes.party) && /\bcalculate\b/.test(t);
  const revisingPricedVisit = !menuOnly && old?.showtimeId && (old.foodNeeds?.length || old.quoteComboId) &&
    (recalculate || (party && party!==old.party));
  const menu=snack&&!tickets&&!excludeCombo&&!groupQuote&&!revisingPricedVisit&&!scenarioQuote&&requestEdit?.comboQuantity==null&&
    (!old || !/\b(?:bo sung|them nguoi|doi phuong an)\b/.test(t))&&
    (requirements.length || menuCap || semantic?.intents?.includes(INTENTS.CONCESSION_COMBO) ||
      specificIngredients || /\b(?:gia|bao nhieu|price)\b/.test(t));
  const menuReference=snack&&!tickets&&/\b(?:combo (?:do|nay|ay)|that combo|this combo)\b/.test(t);
  const surcharge=/\b(?:phu thu|extra charge|surcharge|add-on price)\b/.test(t);
  if(surcharge && !tickets && (snack || old?.menuItemId)){
    return simple('Mình chưa có giá phụ thu được xác minh cho tùy chọn đó. Bạn có thể xác nhận tại quầy bắp nước.',INTENTS.CONCESSION_COMBO);
  }
  if(menuReference && (specificIngredients || requirements.length)){
    const item=combos.find(combo=>combo._id===old?.menuItemId);
    if(!item)return simple('Bạn đang hỏi combo nào? Mình sẽ kiểm tra thành phần của combo đó.',INTENTS.CONCESSION_COMBO);
    return simple(comboLine(item),INTENTS.CONCESSION_COMBO);
  }
  if(menu){
    const items=menuCap ? combos.filter(item=>item.price<=menuCap) : combos;
    const verified=specificIngredients&&!requirements.length ? [] : items.filter(item=>matchesConcession(item,requirements));
    return {...simple((verified.length ? 'Combo khớp yêu cầu:\n'+verified.map(comboLine).join('\n') :
      'Mình chưa xác minh được combo nào khớp đủ thành phần bạn yêu cầu. '+(items.length?'Các lựa chọn có giá đã xác minh:\n'+items.map(comboLine).join('\n'):'Hiện chưa có lựa chọn còn bán trong mức giá này.')),INTENTS.CONCESSION_COMBO),
      scope:{...old,menuItemId:verified.length===1?verified[0]._id:null}};
  }
  const roomSwitch=/\b(?:thu|chon)\s+(gold class|dolby atmos|dolby|imax)\b.*\bkhong (?:chon )?(?:imax|dolby|gold class)\b/.exec(t)?.[1];
  const roomType=resolveCanonicalRoomType(roomSwitch || changes.room || parsed.budgetPlan?.roomType);
  const vietnameseQuote=language!=='en';
  const timeRequest = t.split(/[,;]\s*(?:neu|if)\b/, 1)[0];
  const exactFollowUp = timeRequest.match(new RegExp('^(?:(?:con|vay|the|doi sang|chuyen sang)\\s+)?(?:suat\\s+)?'+clockToken+
    '\\s*(?:(?:hom nay|ngay mai|toi nay|ngay kia)\\s*)?(?:ay|do|nay)?(?:\\s+thi sao)?[?.!\\s]*$'));
  const requestedMinutes = exactFollowUp && clock(...exactFollowUp.slice(1,4));
  const explicitClock = Number.isInteger(requestedMinutes)
    ? {type:'EXACT', exactTime:displayClock(requestedMinutes), minMinutes:requestedMinutes, maxMinutes:requestedMinutes, label:displayClock(requestedMinutes)}
    : null;
  const activeOption = previous?.options?.find(option => option.showtimeId===previous.activeOptionId);
  const chosenSlotId = old?.showtimeId || old?.quoteProposalId || activeOption?.showtimeId;
  const chosenSlot = chosenSlotId && context.movies.flatMap(movie=>movie.showtimes).find(slot=>slot.showtimeId===chosenSlotId);
  const conditionalRoomChange=old && roomType && roomType!==old.roomType &&
    (turnPolicy.commitsScreening ||
      /^(?:(?:gio|bay gio|vay|please|now)\s+)?(?:(?:doi|chuyen)(?: that| han)? sang|(?:switch|change) to)\b/.test(t)) &&
    /\b(?:neu|chi khi|if|only when)\b[^;.!?]*\b(?:khong vuot|trong|within|does not exceed|under|(?<!khong )du)\b[^;.!?]*\b(?:quy|ngan sach|budget|cap)\b/.test(t);
  if (conditionalRoomChange && !turnPolicy.hypothetical) {
    const reply=(text)=>({intent:INTENTS.TICKET_PRICE,reply:text,keepSelection:true});
    const movie=context.movies.find(item=>String(item._id)===old.movieId);
    const screeningTime=changes.time?.exactTime || old.time?.exactTime || chosenSlot?.time;
    const screeningDate=date?.dateKey || old.date?.dateKey || chosenSlot?.dateKey;
    const candidates=movie?.showtimes?.filter(slot=>slot.bookingLink && slot.roomType===roomType &&
      slot.dateKey===screeningDate && slot.time===screeningTime) || [];
    const cap=menuCap ?? old.budget;
    if (candidates.length!==1 || !Number.isSafeInteger(cap) || !old.party) {
      return reply(english?'Please confirm the exact screening and group budget. I’ve kept the original option.' :
        'Bạn xác nhận đúng suất và ngân sách cả nhóm nhé. Mình vẫn giữ phương án trước.');
    }
    const [slot]=candidates;
    needSeatDetails?.([slot]);
    const tiers=old.seatTiers || {[old.tier||'STANDARD']:old.party};
    const verified=verifiedTierQuote(slot,tiers,old.adjacent,now);
    const food=priceScopedFood(old,context.concessions||[]);
    if (!verified || food==null || tierTotal(tiers)!==old.party) {
      return reply(english?'I could not verify all seats and prices. Your earlier option is unchanged.' :
        'Mình chưa xác minh đủ ghế và giá. Phương án trước vẫn được giữ.');
    }
    const ticketPrice=verified.quote.totalPrice, total=ticketPrice+food;
    const charged=budgetedAmount(old.budgetScope,ticketPrice,food);
    const balance=cap-charged;
    const message=movie.title+' · '+slot.time+' · '+slot.date+' · '+slot.roomName+
      '\n'+ticketLineText(verified.quote.lines)+(food ? (english?' · Snacks: ':' · Bắp nước: ')+formatVND(food):'')+
      '\n'+(english?'Total: ':'Tổng: ')+formatVND(total)+'. ';
    if (balance<0 || old.budgetExclusive && balance===0) {
      return reply(message+(balance<0?(english?'Short by ':'Thiếu ')+formatVND(-balance)+'. ':
        (english?'The total reaches the strict cap. ':'Tổng chạm mức trần yêu cầu. '))+
        (english?'I’ve kept the earlier screening.':'Mình giữ suất đã chọn trước đó.'));
    }
    const scope={...old,showtimeId:slot.showtimeId,movieId:String(movie._id),roomType:slot.roomType,format:slot.format,
      date:{type:'DATE',dateKey:slot.dateKey,label:slot.date},
      time:{type:'EXACT',exactTime:slot.time,minMinutes:slot.dayMinutes,maxMinutes:slot.dayMinutes},
      budget:cap,seatTiers:tiers,seatCodes:verified.seats.codes};
    const confirmedScreening={showtimeId:slot.showtimeId,movieId:scope.movieId,dateKey:slot.dateKey,time:slot.time,roomType:slot.roomType};
    return {intent:INTENTS.TICKET_PRICE,scope,confirmedScreening,pendingScreening:null,
      quoteEvidence:{ticketPrice,foodPrice:food,total,charged,budget:cap,balance,ticketLines:verified.quote.lines},
      reply:message+(english?'Within budget. I’ve updated the plan. Seats are not held.':
        'Trong ngân sách, còn '+formatVND(balance)+'. Mình đã đổi suất trong phương án tư vấn. Ghế chưa được giữ.')};
  }
  const exploredTiers=turnPolicy.exploration?.seatTiers;
  if (exploredTiers?.STANDARD && exploredTiers?.VIP && chosenSlot &&
      /\b(?:hai hang|hai loai ghe|mixed tiers|both tiers)\b/.test(t) &&
      /\b(?:canh nhau|lien nhau|adjacent|together)\b/.test(t)) {
    needSeatDetails?.([chosenSlot]);
    const tierBySeat=new Map((chosenSlot.rawSeats||[]).map(seat=>[seat.seatNumber,seat.type]));
    const blocks=findContiguousAvailableSeats(chosenSlot.rawSeats||[],old.party,now,null,{allWindows:true});
    const block=blocks.find(codes=>codes.filter(code=>tierBySeat.get(code)==='VIP').length===exploredTiers.VIP &&
      codes.filter(code=>tierBySeat.get(code)==='STANDARD').length===exploredTiers.STANDARD);
    return {intent:INTENTS.SEAT_AVAILABILITY,keepSelection:true,
      reply:(block
        ? 'Sơ đồ hiện có một cụm liền kề đúng cơ cấu hai hạng: '+block.join(', ')+'.'
        : 'Mình chưa xác minh được cụm ghế liền nhau có đủ cả hai hạng theo số lượng đã thử.')+
        ' Ghế và phương án chính vẫn giữ nguyên trong cuộc tư vấn.'};
  }
  if (turnPolicy.hypothetical && old) {
    const scenario = turnPolicy.scenario || t;
    const scenarioFacts=readVisitTurnFacts(scenario);
    const vipRequested = /\b(?:vip|cao cap|premium)\b/.test(scenario);
    const standardRequested = /\b(?:thuong|standard|regular)\b/.test(scenario);
    const oldMovie = context.movies.find(movie=>String(movie._id)===old.movieId ||
      movie.showtimes?.some(slot=>slot.showtimeId===chosenSlotId));
    const original = chosenSlot || oldMovie?.showtimes?.find(slot=>slot.bookingLink &&
      slot.dateKey === old.date?.dateKey && slot.time === old.time?.exactTime && slot.roomType === old.roomType);
    const targetRoom = roomType || original?.roomType;
    if ((vipRequested || standardRequested || scenarioFacts.ticketsOnly || targetRoom !== original?.roomType) && original) {
      const candidate = targetRoom === original.roomType ? original : oldMovie?.showtimes?.find(slot=>
        slot.bookingLink && slot.dateKey === original.dateKey && slot.time === original.time && slot.roomType === targetRoom);
      const comparesRoom = targetRoom !== original.roomType && !vipRequested;
      const comparisonOnly = comparesRoom && !/\b(?:do an|bap nuoc|combo|snacks?|basket)\b/.test(scenario);
      const refersToParty = /\b(?:ca nhom|ca \w+ nguoi|same \w+ tickets|same tickets|same group|all of us)\b/.test(scenario);
      const singlePrice=/\b(?:mot ve|moi ve|per ticket|one ticket|single ticket)\b/.test(scenario);
      const partyCount = comparisonOnly && !refersToParty
        ? (changes.party || (turnPolicy.comparesVisitRoom && !singlePrice ? old.party : 1)) : old.party;
      // A split is only inferred for two people and an explicit one-seat bound.
      // Larger mixed groups require quantities for both tiers.
      const explicitTiers=scenarioFacts.mixedTiers;
      const mixed = vipRequested && standardRequested;
      const oneSeat = /\b(?:mot|one|1)\s+(?:ghe|seat)\b/.test(scenario);
      const vipCount = explicitTiers ? (explicitTiers.VIP+explicitTiers.STANDARD===partyCount ? explicitTiers.VIP : null) :
        vipRequested ? (mixed ? (partyCount === 2 && oneSeat ? 1 : null) : partyCount) : 0;
      const baseTier = old.tier || 'STANDARD';
      if (!candidate || !partyCount || vipCount == null) return {
        reply:english ? 'Please confirm the screening and how many seats of each tier to compare.' :
          'Bạn xác nhận suất và số ghế từng hạng để mình so giá nhé. Phương án đã chọn vẫn được giữ.',
        intent:INTENTS.TICKET_PRICE,keepSelection:true,
      };
      const counts = comparisonOnly ? (partyCount===old.party && old.seatTiers || {[baseTier]:partyCount}) : {STANDARD:partyCount-vipCount,VIP:vipCount};
      const priorLines=ticketLines(original,old.seatTiers && partyCount===old.party ? old.seatTiers : {[baseTier]:partyCount});
      needSeatDetails?.([candidate]);
      const quotes = Object.entries(counts).filter(([,quantity])=>quantity>0).map(([tier,quantity])=>({
        tier, quantity, quote:calculateTicketQuote(candidate,quantity,tier),
      }));
      if (priorLines.some(quote=>!quote.hasValidPrice) || quotes.some(({tier,quantity,quote})=>!quote.hasValidPrice ||
        (candidate.rawSeats||[]).filter(seat=>seat.type===tier && isSeatAvailableAt(seat,now)).length<quantity)) return {
        reply:english ? 'I could not verify the price and available seats for that comparison.' :
          'Mình chưa xác minh đủ ghế và giá cho phương án so sánh này.',
        intent:INTENTS.TICKET_PRICE,keepSelection:true,
      };
      const ticketTotal=quotes.reduce((sum,{quote})=>sum+quote.totalPrice,0);
      const priorFood=comparisonOnly ? 0 : priceScopedFood(old,context.concessions||[]);
      const food=comparisonOnly || scenarioFacts.ticketsOnly ? 0 : priceScopedFood(old,context.concessions||[]);
      const total=food==null ? null : ticketTotal+food;
      const comparesBasket=scenarioFacts.ticketsOnly && priorFood>0;
      const priorTickets=priorLines.reduce((sum,quote)=>sum+quote.totalPrice,0);
      const delta=comparesBasket ? ticketTotal-priorTickets-priorFood : ticketTotal-priorTickets;
      const balance=old.budget && total!==null && !comparisonOnly
        ? old.budget-budgetedAmount(old.budgetScope,ticketTotal,food) : null;
      const difference = delta === 0 ? (english?'same price':'bằng giá') :
        (english ? (delta>0?'more by ':'less by ') : (delta>0?'tăng ':'tiết kiệm '))+formatVND(Math.abs(delta));
      const amounts=quotes.map(({tier,quantity,quote})=>quantity+' × '+tier+' = '+formatVND(quote.totalPrice));
      return {intent:INTENTS.TICKET_PRICE,keepSelection:true,scope:{showtimeId:candidate.showtimeId,party:partyCount,seatTiers:counts},
        ...(total!==null && {quoteEvidence:{ticketPrice:ticketTotal,foodPrice:food,total,
          charged:comparisonOnly ? ticketTotal : budgetedAmount(old.budgetScope,ticketTotal,food),
          budget:balance!==null ? old.budget : null,balance}}),
        reply:[candidate.roomName+' · '+candidate.time+' · '+amounts.join(' + '),
          (comparesBasket ? (english?'Basket difference: ':'Chênh lệch tổng: ') :
            (english?'Ticket difference: ':'Chênh lệch tiền vé: '))+difference+'.',
          !comparisonOnly && (total===null ? (english?'Snack prices remain unverified.':'Chưa xác minh được tiền bắp nước.') :
            (english?'Scenario total: ':'Tổng phương án thử: ')+formatVND(total)+'.'),
          balance!==null && (english?(balance<0?'Short by ':'Remaining: '):(balance<0?'Thiếu ':'Còn '))+formatVND(Math.abs(balance))+'.',
        ].filter(Boolean).join('\n')};
    }
  }
  const pendingFollowUp = pending && !refersToOldScreening &&
    (!parsed.matchedMovie || String(parsed.matchedMovie._id) === pending.movieId) &&
    (explicitClock || changes.time || changes.party || roomType || date || confirmsPending || largeParty || seatRequest || rawScheduleReference(t));
  if (!largeParty && pendingFollowUp && pending.party>8 && !changes.party && !parsed.ticketQuantity) largeParty=pending.party;
  const roomLookup = roomType && !snack && !menuCap && !parsed.matchedMovie && scopedRoomComparison(t);
  const approvesChange = /\b(?:dong y|xac nhan|agree|confirm)\s+(?:doi|chuyen|to change|to switch)\b/.test(t);
  const scheduleProbe = intent === INTENTS.SHOWTIME_SEARCH && !seatRequest && !snack && !menuCap &&
    !startWindow && !fromText && !range && !approvesChange;
  const explicitScreening = Boolean((old?.roomType || old?.movieId || previous?.movieId || parsed.matchedMovie) &&
    (explicitClock || pendingFollowUp ||
      scheduleProbe && (changes.time?.exactTime || roomType && (chosenSlotId || old?.time?.exactTime)) ||
      roomLookup && chosenSlotId));
  const clockBound=endBefore==null ? parseClockBound(t) : null;
  const summary=semantic?.operation==='summarize'||/\b(?:tom tat|tom lai|tong hop|goi gon|noi lai|nhac lai|doc lai|recap|summari[sz]e|remind me)\b/.test(t);
  const fullSummary = summary && /\b(?:toan bo|yeu cau|dieu kien|uu tien|da thong nhat|bat buoc|linh dong|requirements|preferences|constraints|everything)\b/.test(t);
  const updatesSeats=changes.adjacent===true && /\b(?:them|add|bo sung|kiem tra|check|verify)\b/.test(t);
  const asksForBoth = /\b(?:hai phan|two parts|va (?:phan |muc )?(?:hoi thu|can nhac)|and (?:the )?(?:hypothetical|exploration))\b/.test(t);
  const distinguishesExploration = summary && asksForBoth;
  const comparesShownPrices = old?.shownShowtimeIds?.length===2 && /\bso sanh\b.*\bphuong an\b/.test(t) &&
    /\b(?:re|tiet kiem|gia thap)\b/.test(t);
  const rawSchedule=intent===INTENTS.SHOWTIME_SEARCH||intent===INTENTS.SHOWTIME_3D||/\b(?:lich|suat|showtimes?|screenings?)\b/.test(t);
  const scopeReference = /\b(?:phim|bo|suat|phuong an)\s+(?:do|ay|nay)|\b(?:that|this)\s+(?:film|movie|showtime|option)\b/.test(t);
  const continueSearch = Boolean(old?.movieId || old?.date || old?.party) &&
    /^(?:(?:vay|the)\s+)?(?:tim|kiem tra|tra cuu)\s+(?:(?:ho|giup)\s+)?(?:minh|toi|tui)(?:\s+nhe|\s+voi)?[.!?]*$/.test(t);
  const dateFollowUp = Boolean(date && /^\s*(?:con|the con|vay con|what about|how about)\s+(?:(?:toi|chieu|sang|ngay)\s+)?(?:mai|kia|hom nay|thu\s+\w+|tomorrow|tonight)\b/.test(t));
  const asksLater = semantic?.operation === 'later' || /\b(?:muon hon|tre hon|later|next (?:showtime|screening))\b/.test(t);
  const followUp = scopeReference || dateFollowUp || asksLater ||
    (Boolean(previous?.movieId) && rawSchedule && /\b(?:tiep theo|ke tiep|muon hon|som hon|later|next|earlier)\b/.test(t));
  const activeConditions = requestEdit && previous?.movieId ? mergeVisitConditions(previous) : null;
  const revisedScope = activeConditions && {
    ...old, movieId: previous.movieId, date: activeConditions.date, time: activeConditions.time,
    roomType: resolveCanonicalRoomType(activeConditions.room), party: activeConditions.party,
    budget: activeConditions.budget, adjacent: activeConditions.adjacent,
    quoteComboQuantity: activeConditions.comboQuantity ?? old?.quoteComboQuantity,
  };
  const inquiry = turnPolicy.inquiry;
  const viewedTime=inquiry?.time && /\b(?:gio trung|dung gio|cung gio|same time|gio vua (?:tim|xem)|gio (?:dung bang|giong) suat|dung moc do)\b/.test(t);
  const chooseViewed=inquiry?.time && /\b(?:phuong an chinh|main option|primary option)\b/.test(t) &&
    /\b(?:giu|chon|keep|choose)\b/.test(t);
  const mainPrice=old?.showtimeId && /\b(?:suat chinh|phuong an chinh|main (?:option|screening))\b/.test(t) &&
    /\b(?:gia|price|cost)\b/.test(t);
  const relativeClock = relativeVisitClock(t,inquiry?.targetMinutes);
  const referentInquiry = inquiry && (scopeReference || relativeClock!=null || turnPolicy.commitsScreening) ? inquiry : null;
  const viewedScope = viewedTime && !parsed.matchedMovie && {
    ...old, movieId:inquiry.movieId, roomType:inquiry.roomType, date:inquiry.date, time:inquiry.time,
  };
  const existingScope = revisedScope || viewedScope ||
    ((old?.movieId || old?.roomType || old?.date || old?.time || old?.party || old?.genres?.length || old?.shownShowtimeIds?.length) ? old :
    previous?.movieId && (explicitScreening || seatRequest || roomType || scopeReference || dateFollowUp || snack || (date && rawSchedule)) ? {
      movieId:previous.movieId,date:previous.conditions?.date??previous.date,
      time:previous.conditions?.time??previous.time,party:previous.conditions?.party??previous.party,
    } : referentInquiry);
  const activeMovieId = existingScope?.movieId || previous?.movieId;
  const referentScope = followUp && activeMovieId ? { ...existingScope, movieId: activeMovieId } : existingScope;
  const opensScope=Boolean(relativeClock!=null||exactPriceRequest||range||fromText||limit && date && (startWindow || ambiguousStart)||
    endBefore!=null||dubbed||requestedSubtitles||aisle||roomSwitch&&(date||roomType)||(genre.length&&(date||age!=null))||
    groupQuote || quoteConfirmedPlan || (party&&(rawSchedule||seatRequest||ticketsOnly||/\b(?:nhom|di xem|muon xem)\b/.test(t)))||
    (age!=null&&date&&rawSchedule)||((date||clockBound||changes.time)&&(rawSchedule||seatRequest)&&!parsed.unmatchedMovieTitle));
  const restoreRequest = /\b(?:quay lai|tro lai|restore|go back to)\b.*\b(?:phuong an|suat|option|showtime)\b/.test(t);
  const restore = restoreRequest && old?.history?.at(-1);
  const revision=referentScope && (viewedTime || chooseViewed || mainPrice || alternateFilm || recallAge || excludedReference ||
    tierRevision ||
    noSoftDrinkGuests || genreRevision || fallbackGenres || excludesRatings.length || parsed.excludedMovieIds?.length ||
    choiceIndex || comparesShownPrices || removeBasket || editsFood || restore || summary || seatRequest || (parsed.matchedMovie && /\b(?:doi|thay|instead|switch)\b/.test(t)) ||
    date || clockBound || changes.time || changes.party || changes.budget || changes.tier || recalculate || continueSearch ||
    startWindow || fromText || roomType || (rawSchedule && (tickets||followUp)));
  if(!largeParty && !roomLookup && !explicitScreening && !opensScope && !revision && !removeBasket && !(referentScope&&(snack||maps))) return null;
  if (distinguishesExploration && referentScope) {
    const exploration=turnPolicy.exploration;
    const basket=exploration?.foodNeeds?.length ? describeVisitNeeds(exploration.foodNeeds) : '';
    const options=exploration?.options?.join(', ');
    const unresolved=referentScope.unmatchedPreference ? (english?' No matching screening has been verified.':' Chưa xác minh được suất đáp ứng đủ yêu cầu.') : '';
    const screeningId=referentScope.showtimeId || referentScope.quoteProposalId;
    const screening=screeningId && context.movies.flatMap(movie=>movie.showtimes||[])
      .find(slot=>slot.showtimeId===screeningId && slot.bookingLink);
    const confirmed=Boolean(screening && previous?.confirmedScreening?.showtimeId===screeningId);
    const screeningLine=screening ? '\n'+(confirmed
      ? (english?'Screening selected: ':'Suất đã chọn: ')
      : (english?'Suggested screening: ':'Suất đang tham khảo: '))+screening.time+' · '+screening.date+' · '+screening.roomName+'.' : '';
    return {...simple(describeConsultation(referentScope,context,language)+unresolved+screeningLine+'\n\n'+
      (english?'Options still under consideration: ':'Mục đang cân nhắc: ')+
      [basket,options,exploration?.showtimeId && !basket && (english?'Screening comparison':'So sánh suất chiếu')]
        .filter(Boolean).join(' · '),INTENTS.TICKET_PRICE),keepSelection:true};
  }
  if (fullSummary && referentScope && !partyRevision && !changes.party && !ordersCombo && !updatesSeats) {
    const bookingStatus=/\b(?:goi y|da thong nhat|bat buoc|linh dong|confirmed|suggestion)\b/.test(t) &&
      referentScope.showtimeId && !previous?.confirmedScreening
      ? (english?' The screening is still a suggestion.':' Suất chiếu vẫn là phương án tham khảo.') : '';
    return { ...simple(describeConsultation(referentScope,context,language)+bookingStatus,INTENTS.TICKET_PRICE), keepSelection:true };
  }

  const changesFilm = !restore && date && parsed.matchedMovie && referentScope?.movieId &&
    String(parsed.matchedMovie._id)!==referentScope.movieId && !keepsScreening && !scopeReference;
  const startsFilmSchedule = changesFilm && rawSchedule && !snack && !menuCap && !seatRequest &&
    !/\b(?:giu|van|nhu cu|nhu truoc|tinh lai)\b/.test(t);
  let scope={...(restore || (!startsFilmSchedule && referentScope) || {}), ...(old?.menuItemId && { menuItemId: old.menuItemId })};
  if (noSoftDrinkGuests) scope.noSoftDrinkGuests=noSoftDrinkGuests;
  if (explicitScreening) {
    const target = pendingFollowUp ? pending : null;
    scope.movieId = target?.movieId || scope.movieId || previous?.movieId;
    scope.roomType = target?.roomType || (pendingFollowUp ? null : scope.roomType) || chosenSlot?.roomType || resolveCanonicalRoomType(activeOption?.roomType || previous?.conditions?.room);
    scope.time = target?.time || scope.time || (chosenSlot && {
      type:'EXACT',exactTime:chosenSlot.time,minMinutes:chosenSlot.dayMinutes,maxMinutes:chosenSlot.dayMinutes,label:chosenSlot.time,
    });
    if (target) scope.format=target.format;
    scope.date = target?.date || scope.date || (chosenSlot?.dateKey && {type:'DATE',dateKey:chosenSlot.dateKey, label:chosenSlot.date});
    delete scope.showtimeId;
    delete scope.seatCodes;
  }
  if (changesFilm) {
    delete scope.roomType;
    delete scope.time;
    delete scope.format;
  }
  if (editsFood && (old.quoteComboId || old.requiredCombo) && foodEdits.some(edit=>edit.direction<0)) {
    const item=foodEdits[0].kind==='DRINK'?'Nước':'Bắp';
    return {intent:INTENTS.CONCESSION_COMBO,keepSelection:true,
      reply:item+' trong combo đang chọn không tách giá riêng được. Mình giữ suất và ghế đang chọn. Bạn muốn bỏ combo để mình kiểm tra các món lẻ còn bán không?'};
  }
  const namedCombos=combos.filter(item=>{
    const label=normalizeGenZVietnamese(item.name?.split(/\s*\(/,1)[0] || '');
    return /\bcombo\s+\S/.test(label) && (' '+t.replace(/[^\w]+/g,' ')+' ').includes(' '+label+' ');
  });
  const namedCombo=namedCombos.length===1 ? namedCombos[0] : null;
  const requestedCombo=namedCombo || combos.find(item=>item.name && t.includes(normalizeGenZVietnamese(item.name)));
  if(old?.history)scope.history=old.history;
  if(changes.comboQuantity===0){
    delete scope.quoteComboId;
    delete scope.quoteComboQuantity;
  }
  if (requestEdit?.comboQuantity > 0) {
    scope.quoteComboQuantity = requestEdit.comboQuantity;
    scope.requiredCombo = { ...scope.requiredCombo, quantity: requestEdit.comboQuantity };
    scope.ticketsOnly = false;
  }
  if(groupQuote&&foodNeeds.length&&!retainsExistingBasket){
    const savedNeeds=scope.foodNeeds || [];
    const updates=foodNeeds.filter(need=>!foodEdits.some(edit=>edit.kind===need.kind)).map(need=>{
      const saved=savedNeeds.find(row=>row.kind===need.kind);
      // Mentioning a previously quantified item again is not a new quantity.
      return need.quantity==null && saved?.quantity!=null
        ? {...saved, details:need.details.length ? need.details : saved.details} : need;
    });
    const changed=updates.some(need=>JSON.stringify(need)!==JSON.stringify(savedNeeds.find(row=>row.kind===need.kind)));
    if (changed) {
      scope.foodNeeds=[...savedNeeds.filter(row=>!updates.some(need=>need.kind===row.kind)),...updates];
      scope.exactFood=quantifiedFood || scope.exactFood;
      delete scope.quoteComboId;
      delete scope.quoteComboQuantity;
    }
  }
  if (ticketsOnly) {
    scope.ticketsOnly=true;
    delete scope.foodNeeds;
    delete scope.quoteComboId;
    delete scope.quoteComboQuantity;
  } else if (groupQuote) {
    scope.ticketsOnly=false;
  }
  if (editsFood) {
    const revised=reviseVisitFoodNeeds(scope.foodNeeds||[],foodEdits,party||old.party);
    if (!revised) {
      return {...simple('Bạn muốn thay đổi bao nhiêu phần? Mình giữ phương án đang chọn.',INTENTS.TICKET_PRICE),keepSelection:true};
    }
    scope.foodNeeds=revised;
    if (foodEdits.some(edit=>edit.direction<0)) scope.excludeCombo=true;
    if (foodEdits.some(edit=>edit.kind==='POPCORN' && edit.direction>0)) delete scope.excludePopcorn;
    scope.ticketsOnly=!revised.length;
  }
  if ((quotedLargeParty || exactPriceRequest) && !snack && !scope.foodNeeds?.length && !scope.requiredCombo) scope.ticketsOnly=true;
  if (quoteConfirmedPlan && !snack && !scope.foodNeeds?.length && !scope.requiredCombo && !scope.quoteComboId) scope.ticketsOnly=true;
  if (excludeCombo || ticketsOnly || changes.comboQuantity === 0) {
    delete scope.requiredCombo;
    if (excludeCombo) scope.excludeCombo=true;
  } else if (groupQuote && !retainsExistingBasket && (servingOrder || /\bcombos?\b/.test(t)) && !/\b(?:combo hay|or singles|hoac mon le|so sanh)\b/.test(t)) {
    scope.excludeCombo=false;
    scope.requiredCombo = { quantity: servingOrder?.quantity || changes.comboQuantity || parsed.budgetPlan?.comboQuantity || scope.requiredCombo?.quantity || 1,
      id: requestedCombo ? String(requestedCombo._id) : scope.requiredCombo?.id };
  }
  if (noPopcorn) {
    scope.excludePopcorn=true;
    scope.foodNeeds=scope.foodNeeds?.filter(need=>need.kind!=='POPCORN');
    delete scope.quoteComboId;
  }
  if (groupQuote && !foodNeeds.length && changes.comboQuantity > 0) scope.quoteComboQuantity=changes.comboQuantity;
  if(Object.hasOwn(changes,'date')&&changes.date===null)delete scope.date;
  else if(date?.dateKey)scope.date=date;
  const explicitFormat=t.match(/\b(?:chi|sang|dinh dang|phim|only|in)\s+(2d|3d)\b/)?.[1]?.toUpperCase();
  const conditionalWindow=ambiguousStart && readVisitStartWindow(t,{minMinutes:720});
  const window=startWindow || conditionalWindow;
  const temporal=(viewedTime||chooseViewed ? inquiry.time:null)||explicitClock||range||window||clockBound||(endText||fromText ? null : changes.time||
    (!readVisitLanguage(message,now).dateOnlyRevision && parsed.timeFilter));
  if(Object.hasOwn(changes,'time')&&changes.time===null)delete scope.time;
  else if(temporal)scope.time=temporal;
  else if(fromText){
    const minMinutes=clock(...fromText.slice(1,4));
    if(minMinutes!=null)scope.time={type:'AFTER',minMinutes,maxMinutes:1439,label:'từ '+displayClock(minMinutes)};
  }
  if (temporal) scope.conditionalTime=Boolean(conditionalWindow);
  if(endBefore!=null)scope.endBefore=endBefore;
  const changesGenre = Boolean(genreRevision);
  if(genre.length&&(!old||changesGenre||/\b(?:the loai|phim|genre|movie|film)\b/.test(t)))scope.genres=genre;
  if (changesGenre && genre.length && scope.movieId) {
    delete scope.movieId;
    delete scope.showtimeId;
    delete scope.seatCodes;
  }
  if (fallbackGenres?.primary.length && fallbackGenres.secondary.length) {
    scope.genres=fallbackGenres.primary;
    scope.fallbackGenres=fallbackGenres.secondary;
  }
  if(exclusions.length || genreRevision?.excludedGenres.length)scope.excludedGenres=[...new Set([
    ...(scope.excludedGenres||[]).filter(key=>!genreRevision?.genres.includes(key)),
    ...exclusions,...(genreRevision?.excludedGenres||[]),
  ])];
  if (excludesRatings.length) scope.excludedRatings=[...new Set([...(scope.excludedRatings||[]),...excludesRatings])];
  if(dubbed)scope.dubbed=true;
  if(requestedSubtitles)scope.requiresSubtitles=true;
  if(age!=null)scope.age=age;
  if(Object.hasOwn(changes,'childAge')&&age===null)delete scope.age;
  if(party)scope.party=party;
  if (changes.party && scope.seatCodes?.length && scope.seatCodes.length!==changes.party) delete scope.seatCodes;
  if(Object.hasOwn(changes,'adjacent')&&changes.adjacent===null)delete scope.adjacent;
  else if(seatRequest && (changes.adjacent || parsed.requireContiguousSeats))scope.adjacent=true;
  if(Object.hasOwn(changes,'budget')&&changes.budget===null){
    delete scope.budget;
    delete scope.budgetPerGuest;
    delete scope.budgetExclusive;
    delete scope.budgetScope;
  } else if(menuCap){
    const perGuestCap = /\b(?:moi (?:nguoi|khach|ban)\s+(?:toi da|duoi|khong qua)|(?:toi da|duoi|khong qua)\s+\d[\d., ]*(?:k|nghin|ngan|trieu|d)?\s*(?:\/|moi)\s*(?:nguoi|khach))\b/.test(t) ||
      /\b(?:(?:moi (?:nguoi|khach) co|everyone (?:has|can spend))\s+\d[\d., ]*\s*(?:k|nghin|ngan|trieu|million|vnd|dong|d)|\d[\d., ]*\s*(?:k|vnd|dong)\s+(?:per person|each))\b/.test(t);
    scope.budgetPerGuest=perGuestCap||changes.budgetPerGuest ? menuCap : null;
    scope.budget=scope.budgetPerGuest&&scope.party?menuCap*scope.party:menuCap;
    scope.budgetExclusive=/\b(?:duoi|nho hon|it hon)\s+\d/.test(t);
    scope.budgetScope=parsed.budgetPlan?.budgetScope || scope.budgetScope || 'TOTAL';
  }
  if (!menuCap&&scope.budgetPerGuest&&scope.party) scope.budget=scope.budgetPerGuest*scope.party;
  if (explicitSeatTiers || tierRevision) {
    scope.seatTiers=seatTiers;
    if (!snack && !scope.requiredCombo && !scope.quoteComboId && !scope.foodNeeds?.length) scope.ticketsOnly=true;
  }
  if (scope.seatTiers) delete scope.tier;
  else if(Object.hasOwn(changes,'tier')&&changes.tier===null)delete scope.tier;
  else if(changes.tier?.value||parsed.seatType)scope.tier=changes.tier?.value||parsed.seatType;
  if(aisle)scope.seatPreference='aisle';
  const prefersCenter = /\b(?:o giua|gan giua|chinh giua|giua man hinh|near the cent(?:er|re))\b/.test(t);
  const prefersCenterOverAisle = prefersCenter && aisle && /\b(?:hon|rather than|instead of)\b/.test(t);
  if (prefersCenter && (seatRequest && !aisle || prefersCenterOverAisle)) {
    scope.seatPreference='center';
    delete scope.requireAisle;
  }
  if(aisle && backRequested)scope.requireAisle=true;
  if(/\b(?:khong can|khong nhat thiet) (?:canh|sat|gan) loi di\b/.test(t))delete scope.requireAisle;
  if(excludeFront)scope.excludeFront=true;
  if(/\b(?:hang dau cung duoc|chap nhan hang dau)\b/.test(t))delete scope.excludeFront;
  if(backCleared && ['back','back_required'].includes(scope.seatPreference))delete scope.seatPreference;
  if(backRequested){
    scope.seatPreference=/\b(?:bat buoc|nhat dinh|phai|chi chon|chi ngoi)\b/.test(t)?'back_required':'back';
  }
  if(parsed.matchedMovie && !changesGenre)scope.movieId=String(parsed.matchedMovie._id);
  if(parsed.excludedMovieIds?.length) {
    scope.excludedMovieIds=[...new Set([...(scope.excludedMovieIds||[]),...parsed.excludedMovieIds])];
    if(scope.excludedMovieIds.includes(scope.movieId))delete scope.movieId;
  }
  if(parsed.matchedMovie && scope.movieId)scope.excludedMovieIds=scope.excludedMovieIds?.filter(id=>id!==scope.movieId);
  if (excludedReference) {
    scope.excludedMovieIds=[...new Set([...(scope.excludedMovieIds||[]),excludedReference])];
    if (scope.movieId===excludedReference) delete scope.movieId;
  }
  if(Object.hasOwn(changes,'room')&&changes.room===null)delete scope.roomType;
  else if(roomType) {
    if (explicitScreening && roomType!==scope.roomType) delete scope.format;
    scope.roomType=roomType;
  }
  if(parsed.cinemaLocation)scope.cinema=parsed.cinemaLocation;
  if (fullSummary && referentScope && !updatesSeats || asksOnlyParty && scope.party) {
    return {...simple(asksOnlyParty && !fullSummary
      ? (english ? `The group has ${scope.party} people.` : `Nhóm hiện có ${scope.party} người.`)
      : describeConsultation(scope,context,language),INTENTS.TICKET_PRICE),scope};
  }
  const roomChanged=Boolean(roomType && old?.showtimeId && scope.roomType!==old.roomType);
  if(roomChanged && !pendingFollowUp && !temporal && !fromText && !Object.hasOwn(changes,'time')){
    const priorSlot=context.movies.flatMap(movie=>movie.showtimes).find(slot=>slot.showtimeId===old.showtimeId);
    if(priorSlot){
      scope.time={type:'EXACT',exactTime:priorSlot.time,minMinutes:priorSlot.dayMinutes,maxMinutes:priorSlot.dayMinutes,label:priorSlot.time};
      if(!date && !scope.date && priorSlot.dateKey)scope.date={type:'DATE',dateKey:priorSlot.dateKey,label:priorSlot.date};
    }
  }
  const requestedFormat=explicitFormat || (!maps && !roomSwitch ? parsed.format : null) || (!roomSwitch ? scope.format : null);
  const anchor=asksLater && !temporal && !fromText && scope.showtimeId
    ? context.movies.flatMap(movie=>movie.showtimes).find(slot=>slot.showtimeId===scope.showtimeId) : null;
  const laterEdge=anchor?.dayMinutes ?? (asksLater && !temporal && !fromText && scope.time?.type==='EXACT'
    ? scope.time.minMinutes : null);
  const laterTime=Number.isInteger(laterEdge)
    ? { ...scope.time,type:'PERIOD',exactTime:undefined,minMinutes:Math.max(laterEdge+1,scope.time?.minMinutes??0),
      maxMinutes:scope.time?.type==='EXACT'?1439:scope.time?.maxMinutes??1439 } : null;
  const collectSlots=(timeFilter, includeUnavailable=false, allowedGenres=scope.genres)=>context.movies.flatMap(movie=>{
    if(scope.movieId&&String(movie._id)!==scope.movieId) return [];
    if(alternateFilm && String(movie._id)===old.suggestedMovieId) return [];
    if(scope.excludedMovieIds?.includes(String(movie._id)))return [];
    if(allowedGenres?.length&&!canonicalGenres(movie.genre).some(genre=>allowedGenres.includes(genre)))return [];
    if(scope.excludedGenres?.some(genre=>canonicalGenres(movie.genre).includes(genre)))return [];
    if(scope.excludedRatings?.includes(String(movie.verifiedAgeRating || movie.ageRating).toUpperCase()))return [];
    if(!moviePermittedForAge(movie,scope.age))return [];
    if(scope.dubbed&&!/\b(?:long tieng|dubbed)\b/.test(normalizeGenZVietnamese(movie.language)))return [];
    // The catalogue does not describe subtitle tracks at showtime level.
    if(scope.requiresSubtitles)return [];
    return filterShowtimesByEntities(movie.showtimes,{dateFilter:scope.date,timeFilter,cinemaLocation:scope.cinema}).filter(slot=>{
      if(!includeUnavailable && (!slot.bookingLink || (scope.party && slot.availableSeats<scope.party)))return false;
      if(scope.roomType && slot.roomType!==scope.roomType)return false;
      if(scope.endBefore!=null&&(!Number.isFinite(slot.endMinutes)||slot.endMinutes>=scope.endBefore))return false;
      return true;
    }).map(slot=>({movie,slot}));
  }).sort((a,b)=>a.slot.startTime.localeCompare(b.slot.startTime));
  const matchesFormat=(slot,format)=>!format||slot.format===format;
  const oneResult = /\b(?:mot suat|one (?:showtime|screening)|a (?:showtime|screening))\b/.test(t);
  const minDistance = /\b(?:gan (?:gio|nhat|(?:moc|gio)(?: \w+){0,3} nhat|\d{1,2}(?::\d{2}|\s*(?:gio|h)\s*\d{0,2}))|closest|nearest|lech (?:gio )?it nhat|it (?:phai cho )?lech (?:gio )?nhat)\b/.test(t);
  const asksClosest = !choiceIndex && (rawSchedule || relativeClock!=null) && !seatRequest &&
    (relativeClock!=null || minDistance || semantic?.visitFacts?.scheduleMode==='closest' ||
      oneResult && /\b(?:tam|quanh|khoang|around|about)\b/.test(t)) &&
    (!priceIntent || !menuCap);
  const anchorText=/\b(?:so voi|gio hen|compared with)\s+(.+)/.exec(t)?.[1];
  const targetMinutes = asksClosest ? relativeClock ?? (anchorText && readVisitLanguage(anchorText,now).clockMinutes) ??
    readVisitLanguage(message,now).clockMinutes : null;
  const keepsTimeBound = endBefore != null || clockBound || fromText || range;
  if (asksClosest && scope.date?.dateKey && Number.isInteger(targetMinutes)) {
    const periodFloor = /\b(?:buoi toi|evening)\b/.test(t) ? 17 * 60 : 0;
    const displayedOnly=old?.shownShowtimeIds?.length &&
      /\b(?:trong (?:danh sach|cac suat|nhung suat)|among (?:those|the listed))\b/.test(t);
    const options = collectSlots(keepsTimeBound ? scope.time : null)
      .filter(({slot})=>slot.dayMinutes>=periodFloor)
      .filter(({slot})=>!displayedOnly || old.shownShowtimeIds.includes(slot.showtimeId))
      .filter(({slot})=>matchesFormat(slot,requestedFormat))
      .sort((a,b)=>Math.abs(a.slot.dayMinutes-targetMinutes)-Math.abs(b.slot.dayMinutes-targetMinutes));
    const nearest = options[0];
    if (nearest) {
      const {movie,slot} = nearest;
      const delta = slot.dayMinutes-targetMinutes;
      const offset = !delta ? (language==='en' ? 'at the requested time' : 'đúng giờ bạn muốn') : language==='en'
        ? `${Math.abs(delta)} minutes ${delta>0?'later':'earlier'}` : `${delta>0?'muộn':'sớm'} hơn ${Math.abs(delta)} phút`;
      const reply = `${movie.title} · ${slot.time} (${slot.date}) · ${slot.roomName} · ${offset}.`;
      const movieCards = buildInteractiveMovieCards([{movie,showtimes:[slot]}],now);
      return {reply, intent:INTENTS.SHOWTIME_SEARCH, movieCards, movieCard:movieCards[0], keepSelection:true,
        inquiry:{movieId:String(movie._id),roomType:slot.roomType,date:scope.date,showtimeId:slot.showtimeId,
          time:{type:'EXACT',exactTime:slot.time,minMinutes:slot.dayMinutes,maxMinutes:slot.dayMinutes,label:slot.time},
          targetMinutes:inquiry?.targetMinutes ?? targetMinutes}};
    }
  }
  const slots=collectSlots(laterTime||scope.time);
  const matching=slots.filter(({slot})=>matchesFormat(slot,requestedFormat));
  const appliesFallback=!matching.length && scope.fallbackGenres?.length;
  if (appliesFallback) matching.push(...collectSlots(laterTime||scope.time,false,scope.fallbackGenres)
    .filter(({slot})=>matchesFormat(slot,requestedFormat)));
  if ((turnPolicy.commitsScreening || chooseViewed) && !scope.party && !menuCap && !snack &&
      scope.date?.dateKey && scope.time?.exactTime && matching.length === 1) {
    const [{ movie,slot }] = matching;
    scope.showtimeId=slot.showtimeId;
    scope.movieId=String(movie._id);
    scope.roomType=slot.roomType;
    delete scope.seatCodes;
    const movieCards=buildInteractiveMovieCards([{movie,showtimes:[slot]}],now);
    return {reply:movie.title+' · '+slot.time+' ('+slot.date+') · '+slot.roomName+' · '+slot.priceFormatted,
      intent:INTENTS.SHOWTIME_SEARCH,scope,movieCards,movieCard:movieCards[0],
      confirmedScreening:{showtimeId:slot.showtimeId,movieId:scope.movieId,dateKey:slot.dateKey,time:slot.time,roomType:slot.roomType}};
  }
  if (preferredRoom && !scope.roomType && !choiceIndex) {
    matching.sort((a,b)=>Number(b.slot.roomType===preferredRoom)-Number(a.slot.roomType===preferredRoom));
  }
  const conditionalFormat=explicitFormat&&/\b(?:neu co|if available)\b/.test(t);
  const formatUnavailable=conditionalFormat&&!matching.length;
  if(!formatUnavailable)scope.format=requestedFormat;
  const formatBackup=formatUnavailable?slots.filter(({slot})=>matchesFormat(slot,scope.format||(/\b2d\b/.test(t)?'2D':null))):[];
  const changedSlotConstraints = Boolean((date?.dateKey && date.dateKey!==old?.date?.dateKey) ||
    (parsed.matchedMovie && scope.movieId!==old?.movieId) || (explicitFormat && scope.format!==old?.format) ||
    ((temporal || fromText || Object.hasOwn(changes,'time') && changes.time===null) &&
      (scope.time?.exactTime!==old?.time?.exactTime || scope.time?.minMinutes!==old?.time?.minMinutes || scope.time?.maxMinutes!==old?.time?.maxMinutes)) ||
    (Object.hasOwn(changes,'date')&&changes.date===null&&old?.date) || (scope.roomType!==old?.roomType));
  if(changedSlotConstraints&&!restore){
    if(old?.showtimeId){
      const {history=[],...saved}=old;
      scope.history=[...history.filter(item=>item.showtimeId!==saved.showtimeId),saved].slice(-4);
    }
    delete scope.showtimeId;
  }
  if (!restore && (changedSlotConstraints || scope.party !== old?.party)) delete scope.seatCodes;
  if (choiceIndex && seatRequest && !viewedLast && !changedSlotConstraints) {
    const requested=old.shownShowtimeIds[choiceIndex-1];
    if (!requested || !matching.some(({slot})=>slot.showtimeId===requested)) {
      return {intent:INTENTS.SEAT_AVAILABILITY,keepSelection:true,
        reply:'Mình chưa xác minh được ghế của đúng suất bạn chọn trong danh sách.'};
    }
    scope.showtimeId=requested;
    if (scope.showtimeId!==old.showtimeId) delete scope.seatCodes;
  }
  const requestedScreening = () => ({
    movieId:scope.movieId, roomType:scope.roomType, date:scope.date, time:scope.time, format:scope.format,
    party:scope.party,
  });
  const unresolvedScreening = explicitScreening && !restore ? requestedScreening() : null;
  const selected=matching.find(({slot})=>slot.showtimeId===scope.showtimeId);
  if (countsSeats && !maps && !parsed.requireContiguousSeats && !partyRevision && !changes.party) {
    const answer = reply=>({intent:INTENTS.SEAT_AVAILABILITY,reply,keepSelection:true});
    const exact = selected || (matching.length===1 ? matching[0] : null);
    if (!exact) return answer(matching.length ? (english?'Which screening and room should I check?':'Bạn muốn đếm ghế ở suất và phòng nào?') :
      (english?'I could not verify an open screening for that request.':'Mình chưa xác minh được suất đang mở bán theo yêu cầu.'));
    const {movie,slot} = exact;
    needSeatDetails?.([slot]);
    if (!slot.rawSeats?.length) return answer(english?'I could not verify the seating inventory.':'Mình chưa xác minh được sơ đồ ghế của suất này.');
    const asksVip = /\bvip(?: prime)?\b/.test(t);
    const asksStandard = /\b(?:standard|ghe thuong|cho thuong)\b/.test(t);
    const tier = asksVip===asksStandard ? null : asksVip ? 'VIP' : 'STANDARD';
    const counts={STANDARD:0,VIP:0};
    for (const seat of slot.rawSeats) {
      if ((!seat.showtimeId || String(seat.showtimeId)===String(slot.showtimeId)) &&
          (!seat.roomId || String(seat.roomId)===String(slot.roomId)) && Object.hasOwn(counts,seat.type) && isSeatAvailableAt(seat,now)) {
        counts[seat.type]++;
      }
    }
    const quantity=tier ? counts[tier] : counts.STANDARD+counts.VIP;
    const breakdown=tier || `${counts.STANDARD} Standard + ${counts.VIP} VIP`;
    return answer(`${movie.title} · ${slot.time} (${slot.date}) · ${slot.roomName}: `+
      (english ? `${quantity} seats available (${breakdown}).` : `còn ${quantity} ghế trống (${breakdown}).`));
  }
  if (mainPrice && selected) {
    const quantity=changes.party || 1;
    const quote=calculateTicketQuote(selected.slot,quantity,parsed.seatType || 'STANDARD');
    if (quote.hasValidPrice) return {intent:INTENTS.TICKET_PRICE,keepSelection:true,
      reply:selected.movie.title+' · '+selected.slot.time+' ('+selected.slot.date+') · '+selected.slot.roomName+
        '. '+quantity+(english?' ticket(s): ':' vé: ')+formatVND(quote.totalPrice)+'.'};
  }
  if (viewedTime && !chooseViewed && matching.length===1) {
    const [{movie,slot}]=matching;
    return {intent:INTENTS.SHOWTIME_SEARCH,keepSelection:true,
      reply:movie.title+' · '+slot.time+' ('+slot.date+') · '+slot.roomName+'.'};
  }
  const pinned=Boolean(scope.showtimeId);
  const recalculatesExistingBasket = recalculate && old?.foodNeeds?.length && !foodNeeds.length;
  const statesComboCount=/\b(?:\d+|mot|hai|ba|bon|nam|sau|bay|tam)\s+combo\b/.test(t);
  const retainsCombo = old?.quoteComboQuantity && !foodNeeds.length && !specificIngredients &&
    (!statesComboCount || parsed.budgetPlan?.comboQuantity===old.quoteComboQuantity) &&
    /\bcombo\b/.test(t) && /\b(?:giu|van|nhu cu|nhu truoc)\b/.test(t);
  const reuseQuote=!explicitScreening && !startsFilmSchedule && Boolean((old?.quoteComboId || vietnameseQuote&&(old?.foodNeeds?.length || old?.foodQuotePending || old?.ticketsOnly)) &&
    (continueSearch || changedSlotConstraints || scope.party!==old.party || backRequested || backCleared || aisle ||
      vietnameseQuote&&(scope.budget!==old.budget || scope.tier!==old.tier || recalculate)) &&
    (!snack || recalculatesExistingBasket || retainsCombo) && changes.comboQuantity!==0);
  const pricingSignal=recalculate || Boolean(menuCap)||[INTENTS.BUDGET_PLANNER,INTENTS.TICKET_PRICE].includes(intent) ||
    semantic?.intents?.includes(INTENTS.BUDGET_PLANNER) ||
    /\b(?:tien|gia|ngan sach|toi da|re nhat|vuot|cost|budget|total)\b/.test(t);
  const repriceRevision = requestEdit?.intent === INTENTS.BUDGET_PLANNER && Boolean(scope.party);
  const budgetCheck = scope.party && scope.budget && !snack && !scope.foodNeeds?.length && !scope.requiredCombo &&
    !scope.quoteComboId && /\b(?:vua (?:tien|ngan sach)|(?:nam|vua) trong (?:quy|muc chi|ngan sach)|du (?:tien|(?:\d+|mot|hai|ba|bon|nam|sau|bay|tam) ve)|within (?:our |the )?budget|can we afford)\b/.test(t);
  if (budgetCheck) scope.ticketsOnly = true;
  const selectedQuote = quoteConfirmedPlan && scope.party && scope.movieId && scope.date?.dateKey && scope.time?.exactTime;
  const scopedTicketQuote=priceIntent && tickets && !snack && scope.party && scope.movieId &&
    scope.date?.dateKey && scope.time?.exactTime && !scope.foodNeeds?.length && !scope.requiredCombo && !scope.quoteComboId &&
    /\b(?:tinh|bao gia|estimate|quote|calculate)\b/.test(t);
  if(scopedTicketQuote)scope.ticketsOnly=true;
  const queryQuote=budgetCheck || exactPriceRequest || quotedLargeParty || repriceRevision || reuseQuote || selectedQuote || scopedTicketQuote || explicitSeatTiers || tierRevision ||
    Boolean(scope.party && recalculate && (scope.showtimeId || scope.ticketsOnly || scope.quoteComboId || scope.requiredCombo)) ||
    ticketsOnly && Boolean(menuCap||recalculate||removeBasket&&scope.showtimeId&&scope.party) ||
    editsFood && Boolean(scope.party) ||
    groupQuote && (changes.comboQuantity!==0 || scope.foodNeeds?.length) ||
    changes.comboQuantity!==0 && snack&&(tickets||scope.budget||scope.party)&&pricingSignal ||
    Boolean(partyRevision?.type==='delta' && changes.party && (scope.ticketsOnly || scope.foodNeeds?.length || scope.quoteComboId));
  const result=(reply,intent=INTENTS.SHOWTIME_SEARCH,choices=[],suggestion=null)=>{
    const verified=choices.find(({slot})=>slot.showtimeId===scope.showtimeId);
    if (verified) {
      const {movie,slot}=verified;
      scope.movieId=String(movie._id);
      scope.date ||= {type:'DATE',dateKey:slot.dateKey,label:slot.date};
      scope.time ||= {type:'EXACT',exactTime:slot.time,minMinutes:slot.dayMinutes,maxMinutes:slot.dayMinutes,label:slot.time};
      scope.roomType ||= slot.roomType;
    }
    const groups=new Map();
    for(const {movie,slot} of choices){
      const key=String(movie._id);
      if(!groups.has(key))groups.set(key,{movie,showtimes:[]});
      groups.get(key).showtimes.push(slot);
    }
    const movieCards=buildInteractiveMovieCards([...groups.values()].slice(0,8),now,null,{
      completeSchedule:intent===INTENTS.SHOWTIME_SEARCH && Boolean(scope.movieId && scope.date?.dateKey && !limit && !recallAge),
    });
    return {
      reply,intent,scope, movieCard:choices.length===1?movieCards[0]:null,movieCards,
      ...(suggestion ? {seatSuggestion:{showtimeId:choices[0].slot.showtimeId,codes:suggestion.codes}} : {}),
    };
  };
  if (old?.quoteProposalId && !old.showtimeId && changes.party && !changes.date && !changes.time && !changes.room &&
      !changesGenre && !snack && !menuCap && !scope.foodNeeds?.length) {
    const proposal=matching.find(({slot})=>slot.showtimeId===old.quoteProposalId);
    const quote=proposal && calculateTicketQuote(proposal.slot,scope.party,scope.tier||'STANDARD');
    if (quote?.hasValidPrice) {
      needSeatDetails?.([proposal.slot]);
      const hasSeats=(proposal.slot.rawSeats||[]).filter(seat=>seat.type===quote.seatType && isSeatAvailableAt(seat,now)).length>=scope.party;
      if (hasSeats) return result(english
        ? 'The group now has '+scope.party+' people. The suggested '+proposal.slot.time+' screening is still available; tickets: '+formatVND(quote.totalPrice)+'. Please confirm if you want this screening.'
        : 'Nhóm hiện có '+scope.party+' người. Suất đang tham khảo '+proposal.slot.time+' ngày '+proposal.slot.date+
          ' ở '+proposal.slot.roomName+' còn đủ ghế. Tổng vé '+formatVND(quote.totalPrice)+'. Bạn xác nhận nếu muốn chọn suất này nhé.',
      INTENTS.TICKET_PRICE,[proposal]);
    }
  }
  if (partyRevision?.type==='delta' && changes.party && !queryQuote && !seatRequest) {
    return result(english ? `The group now has ${scope.party} people. Other requirements stay the same.` :
      `Nhóm hiện có ${scope.party} người. Mình giữ các điều kiện còn lại.`,INTENTS.TICKET_PRICE);
  }
  if (removeBasket && !queryQuote && !tickets && !date && !temporal && !roomType) {
    return result('Mình bỏ combo khỏi phương án tư vấn và giữ các điều kiện vé hiện có.',INTENTS.TICKET_PRICE);
  }
  if (removeBasket && !scope.showtimeId && !scope.movieId && !date && !temporal && !roomType) {
    return result('Mình sẽ chỉ tư vấn vé. Bạn muốn xem phim hoặc suất chiếu nào?',INTENTS.TICKET_PRICE);
  }
  if (ticketsOnly && !menuCap && !scope.movieId && !date && !temporal && !roomType && !scope.showtimeId) {
    return result('Bạn muốn mình kiểm tra giá vé cho phim hoặc suất chiếu nào?',INTENTS.TICKET_PRICE);
  }
  if (choiceIndex && !commitsDisplayedOption && !changedSlotConstraints && !queryQuote && (!seatRequest || viewedLast)) {
    const choiceId=old.shownShowtimeIds[choiceIndex-1];
    const choice=matching.find(({slot})=>slot.showtimeId===choiceId);
    if (!choice) return { ...result('Mình chưa xác minh được phương án đó còn phù hợp. Bạn muốn xem lại các suất đang mở bán không?'),keepSelection:true };
    const {movie,slot}=choice;
    if (viewedLast) return {
      ...result(movie.title+' · '+slot.time+' ('+slot.date+') · '+slot.roomName+'. Đây là thông tin suất đang xem.',INTENTS.SHOWTIME_SEARCH,[choice]),
      keepSelection:true,inquiry:{movieId:String(movie._id),roomType:slot.roomType,date:scope.date,
        time:{type:'EXACT',exactTime:slot.time,minMinutes:slot.dayMinutes,maxMinutes:slot.dayMinutes}},
    };
    scope.movieId=String(movie._id);
    scope.showtimeId=slot.showtimeId;
    if (old.showtimeId!==slot.showtimeId) delete scope.seatCodes;
    return result(`${movie.title} · ${slot.time} (${slot.date}) · ${slot.roomName}. Bạn có thể tiếp tục chọn ghế.`,
      INTENTS.SHOWTIME_SEARCH,[choice]);
  }
  if (resumesTickets || rechecksSeats) {
    if (!selected || selected.slot.showtimeId!==old.showtimeId) {
      return result('Suất trước đó chưa xác minh được là còn mở bán. Bạn muốn kiểm tra suất khác không?',INTENTS.SEAT_AVAILABILITY);
    }
    needSeatDetails?.([selected.slot]);
    const seats = old.seatCodes.map(code=>selected.slot.rawSeats?.find(seat=>seat.seatNumber===code));
    if (!seats.every(seat=>seat&&isSeatAvailableAt(seat,now)&&seat.type===seats[0].type)) {
      if (resumesTickets || staleSeatRequest) {
        delete scope.seatCodes;
        const tier=scope.tier || seats.find(Boolean)?.type;
        const replacement = findSeatGroup(selected.slot,old.seatCodes.length,tier,scope.seatPreference,false,now,scope.excludeFront,scope.requireAisle);
        if (replacement) {
          const price = staleSeatRequest ? calculateTicketQuote(selected.slot,old.seatCodes.length,tier) : null;
          return result('Ghế trước không còn đủ. Cùng suất còn cụm '+replacement.codes.join(', ')+
            (price?.hasValidPrice ? '. Tổng tiền vé mới '+formatVND(price.totalPrice) : '')+
            '. Bạn có muốn chọn cụm mới không? Ghế chưa được giữ.',INTENTS.SEAT_AVAILABILITY,[selected],replacement);
        }
      }
      return result('Các ghế trước đó chưa xác minh được là còn trống. Bạn muốn mình kiểm tra cụm ghế khác trong suất này không?',INTENTS.SEAT_AVAILABILITY,[selected]);
    }
    if (rechecksSeats && !resumesTickets) {
      return result('Ghế '+old.seatCodes.join(', ')+' của suất '+selected.slot.time+' đang trống khi mình kiểm tra. Tình trạng có thể thay đổi trước khi bạn đặt vé.',
        INTENTS.SEAT_AVAILABILITY,[selected],{codes:old.seatCodes});
    }
    const quote=calculateTicketQuote(selected.slot,seats.length,seats[0].type);
    if (!quote.hasValidPrice || !selected.slot.bookingLink) {
      return result('Mình chưa xác minh được giá hiện tại để tiếp tục đặt vé.',INTENTS.TICKET_PRICE,[selected]);
    }
    const food = priceScopedFood(scope, context.concessions||[]);
    if (food==null) {
      return {...result('Mình đã kiểm tra ghế, nhưng chưa xác minh đủ món đã chọn. Bạn muốn xem lại bắp nước hay tiếp tục chỉ với vé?',
        INTENTS.TICKET_PRICE),keepSelection:true};
    }
    const foodSummary = !scope.ticketsOnly && (scope.quoteComboId || scope.foodNeeds?.length) ? ' Bắp nước '+formatVND(food)+'; tổng dự toán '+formatVND(quote.totalPrice+food)+
      '. Bạn sẽ chọn lại bắp nước trên trang đặt vé.' : '';
    return result('Mình đã kiểm tra lại '+selected.movie.title+' · '+selected.slot.time+' ('+selected.slot.date+') · ghế '+
      old.seatCodes.join(', ')+'. Tổng tiền vé '+formatVND(quote.totalPrice)+'.'+foodSummary+' [Tiếp tục đặt vé]('+selected.slot.bookingLink+
      '). Bạn có thể xác nhận tại trang đặt vé; ghế chưa được giữ.',INTENTS.SEAT_AVAILABILITY,[selected],{codes:old.seatCodes});
  }
  const scopedMovie = scope.movieId && context.movies.find(movie=>String(movie._id)===scope.movieId)?.title;
  const description=[scopedMovie,scope.date?.label,scope.time?.label,scope.roomType,scope.party&&scope.party+' ghế',
    scope.seatPreference==='back_required'?'hàng xa màn hình':null,scope.genres?.join('/'),scope.format,scope.dubbed?'lồng tiếng':null,
    scope.requiresSubtitles?'phụ đề chưa xác minh':null,
    scope.endBefore!=null?'kết thúc trước '+displayClock(scope.endBefore):null].filter(Boolean).join(' · ');
  const englishDescription=[scopedMovie,scope.date?.labelEn || scope.date?.displayDate,
    scope.time?.labelEn || (Number.isInteger(scope.time?.minMinutes) && Number.isInteger(scope.time?.maxMinutes)
      ? displayClock(scope.time.minMinutes)+'–'+displayClock(scope.time.maxMinutes) : null),
    scope.genres?.join('/'),scope.format,scope.dubbed?'dubbed':null,
    scope.requiresSubtitles?'subtitles unverified':null,
    scope.endBefore!=null?'ending before '+displayClock(scope.endBefore):null].filter(Boolean).join(' · ');
  const noMatch=language==='en'
    ? 'No showtimes on sale match all the requirements'+(englishDescription?' ('+englishDescription+')':'')+'.'
    : 'Chưa có suất mở bán đáp ứng đồng thời các điều kiện'+(description?' ('+description+')':'')+'.';
  const dateChanged=Boolean(old?.showtimeId && date?.dateKey && old.date?.dateKey!==date.dateKey);
  const otherTimes=()=>dateChanged&&scope.time
    ? collectSlots(null).filter(({slot})=>matchesFormat(slot,requestedFormat) &&
      !filterShowtimesByEntities([slot],{timeFilter:scope.time}).length)
    : [];
  const keepCurrent=(reply,intent,alternative)=>{
    const proposed=alternative
      ? ' Nếu bạn đồng ý đổi giờ, '+alternative.movie.title+' có suất '+alternative.slot.time+' ngày '+alternative.slot.date+
        (alternative.total!=null?' với tổng '+formatVND(alternative.total):'')+'.'
      : '';
    scope=old;
    const clarification = !alternative && !reply.includes('?') ? ' Bạn có muốn mình kiểm tra một giờ hoặc loại phòng khác không?' : '';
    return {...result(reply+proposed+' Mình giữ phương án đang chọn.'+clarification,intent,
      alternative?[alternative]:[],alternative?.seats),keepSelection:true};
  };
  const seatOptions=(slot,count,near)=>{
    if((asksSeatView || editsFood) && slot.showtimeId===old?.showtimeId && old.seatCodes?.length===count){
      const seats=old.seatCodes.map(code=>slot.rawSeats?.find(seat=>seat.seatNumber===code));
      return seats.every(seat=>seat&&isSeatAvailableAt(seat,now))
        ? [{codes:old.seatCodes,tier:seats[0].type}] : [];
    }
    const back=['back','back_required'].includes(scope.seatPreference);
    const tiers=scope.tier?[scope.tier]:back?['VIP','STANDARD']:['STANDARD'];
    return tiers.map(tier=>{
      const group=findSeatGroup(slot,count,tier,scope.seatPreference,near,now,scope.excludeFront,scope.requireAisle);
      return group&&{...group,tier};
    }).filter(Boolean).sort((a,b)=>back?b.rowIndex-a.rowIndex:0);
  };
  if (comparesShownPrices) {
    const candidates = matching.filter(({slot})=>old.shownShowtimeIds.includes(slot.showtimeId));
    const count = scope.party;
    if (!count) return {...result('Bạn cần bao nhiêu vé để mình so giá hai phương án?',INTENTS.TICKET_PRICE),keepSelection:true};
    needSeatDetails?.(candidates.map(({slot})=>slot));
    const prices = candidates.flatMap(({slot})=>{
      const seats=seatOptions(slot,count,false)[0];
      const quote=seats && calculateTicketQuote(slot,count,seats.tier);
      return quote?.hasValidPrice ? [{slot,amount:quote.totalPrice}] : [];
    }).sort((a,b)=>a.amount-b.amount);
    if (prices.length!==2) return {...result('Mình chưa xác minh đủ hai phương án để so giá.',INTENTS.TICKET_PRICE),keepSelection:true};
    const [first,second]=prices;
    return {...result(prices.map(({slot,amount})=>slot.time+' · '+slot.roomName+' · '+formatVND(amount)).join('\n')+
      '\nChênh lệch '+formatVND(second.amount-first.amount)+'. Bạn có thể chọn phương án phù hợp.',INTENTS.TICKET_PRICE),keepSelection:true};
  }
  if (commitsDisplayedOption) {
    const choice = matching.find(({slot})=>slot.showtimeId===old.shownShowtimeIds[choiceIndex-1]);
    if (!choice) return {...result('Mình chưa xác minh được suất đã chọn còn mở bán.'),keepSelection:true};
    if (!scope.party) return {...result('Bạn cần bao nhiêu vé để mình kiểm tra ghế và giá?',INTENTS.SEAT_AVAILABILITY),keepSelection:true};
    needSeatDetails?.([choice.slot]);
    const suggestion = seatOptions(choice.slot,scope.party,false)[0];
    const quote = suggestion && calculateTicketQuote(choice.slot,scope.party,suggestion.tier);
    if (!quote?.hasValidPrice) return {...result('Mình chưa xác minh được đủ ghế và giá cho suất đã chọn.',INTENTS.SEAT_AVAILABILITY),keepSelection:true};
    const food = priceScopedFood(scope, context.concessions||[]);
    const tickets = formatVND(quote.totalPrice);
    if (food==null) return {...result('Tiền vé đã xác minh là '+tickets+
      '. Chưa xác minh đủ bắp nước đã yêu cầu để tính tổng.',INTENTS.TICKET_PRICE),keepSelection:true};
    const total = quote.totalPrice + food;
    const spent = budgetedAmount(scope.budgetScope, quote.totalPrice, food);
    if (scope.budget && (scope.budgetExclusive ? spent>=scope.budget : spent>scope.budget)) {
      return {...result('Tổng dự toán '+formatVND(total)+' vượt điều kiện ngân sách đang giữ.',INTENTS.TICKET_PRICE),keepSelection:true};
    }
    scope.movieId=String(choice.movie._id);
    scope.showtimeId=choice.slot.showtimeId;
    scope.seatCodes=suggestion.codes;
    const price = !scope.ticketsOnly && (scope.quoteComboId || scope.foodNeeds?.length)
      ? 'vé '+tickets+' + bắp nước '+formatVND(food)+' = '+formatVND(total) : tickets;
    return result(choice.movie.title+' · '+choice.slot.time+' · '+price+
      '. [Tiếp tục đặt vé]('+choice.slot.bookingLink+'). Ghế chưa được giữ.',INTENTS.SEAT_AVAILABILITY,[choice],suggestion);
  }
  if(restore){
    if(!selected){
      scope=old;
      return result(language==='en'?'The previous showtime is no longer verified as available. Your current option is unchanged.':
        'Suất trước không còn khả dụng theo dữ liệu hiện tại. Mình vẫn giữ phương án bạn đang xem.');
    }
    const {movie,slot}=selected;
    return result([movie.title,slot.time+' ('+slot.date+')',slot.roomName,scope.party&&scope.party+' người'].filter(Boolean).join(' · '),
      INTENTS.SHOWTIME_SEARCH,[selected]);
  }
  if(largeParty&&!quotedLargeParty){
    const exactScope = Boolean(scope.time?.exactTime || scope.showtimeId);
    const statusMatches=exactScope ? collectSlots(scope.time,true).filter(({slot})=>
      matchesFormat(slot,requestedFormat) && (!scope.showtimeId || slot.showtimeId===scope.showtimeId)) : [];
    needSeatDetails?.(statusMatches.map(({slot})=>slot));
    const target = statusMatches.length===1 ? statusMatches[0] : null;
    const keep = reply => ({
      ...result(reply,INTENTS.SEAT_AVAILABILITY), keepSelection:true,
      pendingScreening:{ movieId:scope.movieId,roomType:scope.roomType,date:scope.date,time:scope.time,format:scope.format,party:largeParty },
    });
    const count = largeParty.toLocaleString(language==='en'?'en-US':'vi-VN');
    if (!target) return keep(language==='en'
      ? count+' seats. '+(exactScope && !statusMatches.length?noMatch+' ':'')+'Which showtime should I check with you?'
      : 'Mình đã ghi nhận '+count+' ghế. '+(exactScope && !statusMatches.length?noMatch+' ':'')+'Bạn xác nhận phim, ngày, giờ và phòng muốn kiểm tra nhé.');
    const {movie,slot}=target;
    const label=movie.title+' · '+slot.time+' ('+slot.date+') · '+slot.roomName+'. ';
    const adjacent = parsed.requireContiguousSeats || changes.adjacent===true;
    if (!slot.seatsInitialized || !Number.isFinite(slot.totalSeats) || !Number.isFinite(slot.availableSeats)) {
      return keep(label+(language==='en'?'Seat inventory is not verified.':'Mình chưa xác minh được sơ đồ và sức chứa.'));
    }
    const capacity=slot.totalSeats;
    const available=slot.availableSeats;
    const facts=language==='en'
      ? 'You asked for '+count+' seats. Capacity: '+capacity+'; available: '+available+'. '
      : 'Bạn cần '+count+' ghế. Phòng có '+capacity+' ghế, hiện còn '+available+' ghế trống. ';
    if (largeParty>capacity || largeParty>available || !slot.bookingLink) return keep(label+facts+
      (language==='en'?'This showtime cannot accommodate the request.':'Suất này không đáp ứng đủ yêu cầu.'));
    if (adjacent && !findContiguousAvailableSeats(slot.rawSeats || [],largeParty,now).length) return keep(label+facts+
      (language==='en'?'There is no verified adjacent block of that size.':'Chưa có cụm ghế liền nhau đủ chỗ cho nhóm.'));
    return keep(label+facts+(language==='en'?'[Check and select seats](':'[Kiểm tra và chọn ghế](')+slot.bookingLink+
      (language==='en'?'). Seats are not held.':'). Ghế chưa được giữ.'));
  }
  const screeningShortage=()=>{
    const statusMatches=collectSlots(laterTime||scope.time,true).filter(({slot})=>matchesFormat(slot,requestedFormat));
    needSeatDetails?.(statusMatches.map(({slot})=>slot));
    const activeSlots=statusMatches.filter(({slot})=>!slot.isRoomUnavailable && slot.seatsInitialized!==false &&
      (!slot.saleStatus||slot.saleStatus==='OPEN_FOR_SALE'));
    if (!activeSlots.length) return null;
    if (activeSlots.every(({slot})=>slot.availableSeats===0)) {
      const [entry]=activeSlots;
      const label=activeSlots.length===1 ? `${entry.movie.title} · ${entry.slot.time} (${entry.slot.date}) · ${entry.slot.roomName}: ` : '';
      return label+(language==='en'?'That showtime is sold out.':'Suất này đã hết ghế.');
    }
    if (scope.party && activeSlots.every(({slot})=>slot.availableSeats<scope.party)) {
      return language==='en'?'That showtime does not have enough seats for your group.':'Suất này không còn đủ ghế cho nhóm.';
    }
    return null;
  };
  if(unresolvedScreening){
    const shortage=screeningShortage();
    if (!exactPriceRequest && (!matching.length || !pricingSignal || !snack && !recalculate && !quotedLargeParty)) {
      if ((confirmsPending || pendingFollowUp && roomType && /\b(?:doi|chuyen) sang\b/.test(t)) && matching.length===1) {
        scope.showtimeId=matching[0].slot.showtimeId;
        return {...result('Mình đã chọn '+matching[0].movie.title+' · '+matching[0].slot.time+
          ' · '+matching[0].slot.roomName+'. Bạn có muốn kiểm tra giá và ghế cho suất này không?',INTENTS.SHOWTIME_SEARCH,matching),
          pendingScreening:null};
      }
      const choices=matching;
      const reply = shortage || (!matching.length ? noMatch
        : matching.map(({movie,slot})=>movie.title+' · '+slot.time+' ('+slot.date+') · '+slot.roomName+
          ' · '+slot.availableSeats+' ghế trống · '+slot.priceFormatted).join('\n'));
      const keepSelection = Boolean(chosenSlotId || old?.roomType || old?.movieId || pending);
      const availability = intent === INTENTS.SEAT_AVAILABILITY && !maps &&
        !parsed.requireContiguousSeats && !changes.adjacent;
      return {...result(reply,availability ? INTENTS.SEAT_AVAILABILITY : INTENTS.SHOWTIME_SEARCH,choices),
        ...(keepSelection && old && {scope:old}),keepSelection,
        pendingScreening:keepSelection ? unresolvedScreening : undefined};
    }
  }
  if(roomChanged&&!matching.length){
    const requestedTime=scope.time?.label || scope.time?.exactTime;
    scope=old;
    return {...result(language==='en'
      ? `No ${roomType} showtime matches${requestedTime?' '+requestedTime:''}. I’ve kept your current option. Would you like to change the time?`
      : `Chưa có suất ${roomType} khớp${requestedTime?' '+requestedTime:''}. Mình giữ phương án đang chọn. Bạn có muốn đổi giờ không?`),
      keepSelection:true};
  }
  if(formatUnavailable){
    return result('Chưa có suất chiếu phim '+explicitFormat+' phù hợp. '+(maps&&formatBackup.length
      ? 'Bạn có thể chọn một suất 2D bên dưới để xem sơ đồ và bấm **Xem góc nhìn 3D** sau khi chọn vị trí xem. Góc nhìn phòng 3D là mô phỏng, độc lập với định dạng phim.'
      : 'Khi có suất, mở sơ đồ 2D của suất đó để xem tùy chọn góc nhìn 3D. Chưa thay đổi phương án.'), maps?INTENTS.SEAT_AVAILABILITY:INTENTS.SHOWTIME_SEARCH,formatBackup);
  }
  if(queryQuote){
    // The scoped quote verifies the basket for both a price inquiry and a budget plan.
    const quoteIntent = intent === INTENTS.BUDGET_PLANNER && (semantic?.intents?.[0] === intent || repriceRevision || scopedTicketQuote)
      ? intent : INTENTS.TICKET_PRICE;
    if (exactPriceRequest && !pinned && matching.length > 1) {
      const options = matching.slice(0, 5);
      const prompt = language === 'en' ? 'More than one screening matches. Which date or room should I quote?' :
        'Có nhiều suất phù hợp. Bạn muốn mình báo giá ngày hoặc phòng nào?';
      return { ...result(prompt+'\n'+options.map(({slot})=>
        `${slot.time} · ${slot.date} · ${slot.roomName}`).join('\n'),quoteIntent,options),keepSelection:true };
    }
    if (changesGroupSize && !scope.showtimeId && !scope.movieId && !scope.date && !scope.time) {
      const basket = foodNeeds.map(need=>need.quantity+' '+(need.kind==='POPCORN'?'bắp':'nước')).join(', ');
      return result('Mình tính lại cho '+scope.party+' vé và giữ '+basket+'. Bạn cho mình phim và suất chiếu để kiểm tra ghế và tổng tiền nhé.',quoteIntent);
    }
    const unavailableQuote=reply=>{
      if(editsFood||!reuseQuote||scope.party!==old.party&&!changedSlotConstraints)return result(reply,quoteIntent);
      const pendingScreening = !matching.length && changedSlotConstraints ? requestedScreening() : undefined;
      const conditionUpdates = menuCap && !changedSlotConstraints && scope.budget !== old.budget ? {
        budget:menuCap,
        consultation:{...old,budget:scope.budget,budgetPerGuest:scope.budgetPerGuest,
          budgetExclusive:scope.budgetExclusive,budgetScope:scope.budgetScope},
      } : undefined;
      scope=old;
      return {...result(reply+' Mình giữ phương án đang chọn.',quoteIntent),keepSelection:true,pendingScreening,conditionUpdates};
    };
    const qty=scope.party || (exactPriceRequest && !snack ? 1 : null);
    if (qty>8 && !pinned && !(scope.movieId && scope.date?.dateKey && scope.time?.exactTime && matching.length<=1)) {
      return unavailableQuote('Mình cần một suất chiếu cụ thể để kiểm tra giá và đủ ghế cho '+qty+' người. Bạn muốn suất nào?');
    }
    if(vietnameseQuote)scope.foodQuotePending=true;
    const sharedPopcorn=scope.foodNeeds?.some(need=>need.kind==='POPCORN'&&!need.perGuest&&need.quantity==null);
    if(sharedPopcorn){
      const question='Cả nhóm muốn dùng chung bao nhiêu phần bắp?';
      return result(qty?question:question+' Nhóm mình có bao nhiêu người?',quoteIntent);
    }
    if(!qty)return result('Bạn muốn mình báo giá cho bao nhiêu người?',quoteIntent);
    const comboQuantity=retainsCombo ? old.quoteComboQuantity :
      changes.comboQuantity || parsed.budgetPlan?.comboQuantity || scope.quoteComboQuantity || 1;
    const stocked=combos.filter(item=>!scope.excludeCombo&&(!(reuseQuote||retainsCombo)||!old?.quoteComboId||String(item._id)===old.quoteComboId) &&
      (item.stock==null||item.stock>=comboQuantity));
    const list=stocked.filter(item=>(!scope.requiredCombo?.id || String(item._id)===scope.requiredCombo.id) &&
      matchesConcession(item,requirements));
    const basket=scope.foodNeeds?.length?quoteVisitBasket(
      (context.concessions||[]).filter(item=>(!scope.excludeCombo||item.category!=='COMBO') &&
        (!scope.excludePopcorn||item.category==='DRINK')),scope.foodNeeds,qty,scope.requiredCombo,{exact:scope.exactFood}):null;
    if(basket?.state==='MISSING_QUANTITY'){
      const missing=basket.requested.filter(need=>need.quantity==null)
        .map(need=>need.kind==='POPCORN'?'số phần bắp':'số ly nước').join(' và ');
      return unavailableQuote(missing
        ? 'Bạn cho mình biết '+missing+' cần cho cả nhóm hoặc mỗi người nhé.'
        : 'Mình chưa thể xác minh khẩu phần theo số lượng này. Bạn kiểm tra lại số lượng giúp mình nhé.');
    }
    const foodOptions=scope.ticketsOnly?[{price:0}]:basket
      ? basket.state==='QUOTED'?[{price:basket.price,basket}]:[]
      : list.map(item=>({item,price:item.price*comboQuantity}));
    const buildProposals=pairs=>{
      needSeatDetails?.(pairs.map(({slot})=>slot));
      return pairs.flatMap(pair=>{
        if (scope.seatTiers) {
          const verified=tierTotal(scope.seatTiers)===qty && verifiedTierQuote(pair.slot,scope.seatTiers,scope.adjacent,now);
          return verified ? [{...pair,...verified}] : [];
        }
        const tier=scope.tier||'STANDARD';
        const available=qty>8 && !scope.adjacent && !scope.seatPreference
          ? (pair.slot.rawSeats||[]).filter(seat=>seat.type===tier && isSeatAvailableAt(seat,now)).length : 0;
        const groups=available>=qty ? [{tier,codes:[]}] : seatOptions(pair.slot,qty,false);
        return groups.flatMap(seats=>{
          const quote=calculateTicketQuote(pair.slot,qty,seats.tier);
          return quote.hasValidPrice?[{...pair,quote,seats}]:[];
        });
      }).sort((a,b)=>(['back','back_required'].includes(scope.seatPreference)?b.seats.rowIndex-a.seats.rowIndex:0)
        || a.quote.totalPrice-b.quote.totalPrice);
    };
    const mayOfferAnother=!keepsScreening && /\b(?:neu|if)\b.*\b(?:gio khac|suat khac|another time|another showtime)\b/.test(t);
    const proposals=buildProposals(pinned?(selected?[selected]:[]):matching);
    const fitsCap=amount=>!scope.budget||(scope.budgetExclusive?amount<scope.budget:amount<=scope.budget);
    const inBudget=pair=>foodOptions.some(food=>fitsCap(budgetedAmount(scope.budgetScope,pair.quote.totalPrice,food.price)));
    const lowest=proposals.reduce((best,pair)=>!best||pair.quote.totalPrice<best.quote.totalPrice?pair:best,null);
    const preferred=proposals.find(inBudget) || lowest ||
      (pinned&&mayOfferAnother ? buildProposals(matching.filter(pair=>pair!==selected)).find(inBudget) : null);
    const alternative=Boolean(pinned&&preferred&&scope.showtimeId!==preferred.slot.showtimeId);
    const conditional=/\b(?:vuot|over|exceeds?)\b/.test(t);
    const pickDateAlternative=()=>buildProposals(otherTimes()).flatMap(pair=>foodOptions.map(food=>({
      ...pair,total:pair.quote.totalPrice+food.price,
      spent:budgetedAmount(scope.budgetScope,pair.quote.totalPrice,food.price),
    }))).find(pair=>fitsCap(pair.spent));
    if(!preferred){
      if(dateChanged)return keepCurrent(noMatch,quoteIntent,keepsScreening ? null : pickDateAlternative());
      if(scope.ticketsOnly)return unavailableQuote(noMatch+' Bạn muốn mình kiểm tra ngày hoặc giờ nào cho vé?');
      if(basket)return unavailableQuote(noMatch+' Mình chưa xác minh được suất để tính tổng vé và bắp nước.');
      const stock=combos.length?'Giá combo riêng: '+combos.map(comboLine).join('; ')+'.':'Chưa có giá combo còn bán.';
      return unavailableQuote(noMatch+' Chưa có giá vé và tổng cho suất phù hợp. '+stock+
        (conditional?' Chưa thể xác định phương án ban đầu có vượt mức tiền để đổi sang combo nhỏ hơn.':''));
    }
    const amount=preferred.quote.totalPrice;
    const scopedQuote=(...args)=>{
      const answer=result(...args);
      return quotesPendingParty && chosenSlotId && chosenSlotId!==preferred.slot.showtimeId
        ? {...answer,scope:old,keepSelection:true,pendingScreening:unresolvedScreening||pending} : answer;
    };
    if(basket&&!foodOptions.length){
      if (quotedLargeParty && !alternative) scope.showtimeId=preferred.slot.showtimeId;
      const fallbackCombo = scope.requiredCombo && scope.foodNeeds?.some(need=>need.details.length) &&
        stocked.find(item=>matchesConcession(item,basket.requested.filter(need=>need.quantity>0)
          .map(need=>({kind:need.kind,quantity:Math.ceil(need.quantity/comboQuantity)}))));
      if (fallbackCombo) {
        const choices = scope.foodNeeds.flatMap(need=>need.details).join(', ');
        const reply = `Tiền vé đã xác minh cho ${qty} người là ${formatVND(amount)}. `+
          `Mình chưa xác minh được tùy chọn ${choices} cho combo. `+
          '\n'+describeVisitNeeds(basket.requested)+'\n'+
          'Lựa chọn đủ số phần: '+comboLine(fallbackCombo)+'. Bạn có muốn dùng lựa chọn này không?';
        return quotesPendingParty ? scopedQuote(reply,quoteIntent) : unavailableQuote(reply);
      }
      const missingFood='Tiền vé đã xác minh là '+formatVND(amount)+
        (scope.requiredCombo
          ? '. Mình chưa xác minh được combo đủ khẩu phần và tồn kho. Bạn muốn đổi combo hay cho phép mình tính món lẻ?'
          : '. Danh mục hiện chưa xác minh đủ số lượng, thành phần hoặc tồn kho bắp nước đã yêu cầu, nên chưa thể tính tổng.')+
        (editsFood || quotedLargeParty || scope.exactFood ? '\n'+describeVisitNeeds(basket.requested) : '');
      return quotesPendingParty ? scopedQuote(missingFood,quoteIntent) : unavailableQuote(missingFood);
    }
    const quoteFoods=!basket&&!foodOptions.length&&conditional?stocked.map(item=>({item,price:item.price*comboQuantity})):foodOptions;
    const opts=quoteFoods.map(food=>({
      ...food,total:amount+food.price,spent:budgetedAmount(scope.budgetScope,amount,food.price),
    }));
    if(reuseQuote&&!opts.length)return unavailableQuote('Combo đã chọn hiện chưa xác minh được cho phương án này.');
    if(!basket && !opts.length) {
      const reply = language === 'en'
        ? 'Tickets: '+formatVND(amount)+'. I couldn’t verify a combo that meets your requirements and is in stock, so I haven’t calculated a total. Would you like to name another combo or check individual items?'
        : 'Vé: '+formatVND(amount)+'. Mình chưa xác minh được combo còn bán đáp ứng yêu cầu, nên chưa tính tổng. Bạn muốn chọn combo khác hoặc kiểm tra món lẻ không?';
      return scopedQuote(reply,quoteIntent,[preferred],preferred.seats.codes.length ? preferred.seats : null);
    }
    if(!basket && !scope.ticketsOnly && conditional && !scope.requiredCombo?.id) return scopedQuote('Vé: '+formatVND(amount)+'. '+
      opts.map(({item,total,spent})=>comboLine(item)+' → '+formatVND(total)+(scope.budget&&spent>scope.budget?' (vượt mức đã nêu)':'')).join('\n')+
      (conditional?'\nBạn có thể xác nhận phương án sau khi xem giá.':''),quoteIntent,[preferred],preferred.seats.codes.length ? preferred.seats : null);
    const option=opts.find(item=>fitsCap(item.spent));
    if(!option){
      const minimum=opts.reduce((best,item)=>Math.min(best,item.spent),Infinity);
      const failure='Khoản '+budgetScopeLabel(scope.budgetScope)+' thấp nhất đã xác minh '+formatVND(minimum)+
        (scope.budgetExclusive?' không thấp hơn giới hạn ':' vượt ngân sách ')+formatVND(scope.budget)+'.'+
        (minimum>scope.budget ? ' Thiếu '+formatVND(minimum-scope.budget)+'.' : '');
      if(keepsScreening) return unavailableQuote(failure+' Mình giữ nguyên suất. Bạn muốn điều chỉnh '+
        (scope.ticketsOnly?'ngân sách':'khẩu phần hay ngân sách')+'?');
      if(dateChanged) {
        const alternative = pickDateAlternative();
        return keepCurrent(alternative?failure:failure+' Bạn muốn điều chỉnh giờ, giỏ đồ ăn hay ngân sách?',
          quoteIntent,alternative);
      }
      const alternateTimes = scope.time ? collectSlots(null)
        .filter(({slot})=>matchesFormat(slot,requestedFormat) &&
          !filterShowtimesByEntities([slot],{timeFilter:scope.time}).length).slice(0,6) : [];
      const alternateQuote = buildProposals(alternateTimes).flatMap(pair=>foodOptions.map(food=>({
        ...pair,total:pair.quote.totalPrice+food.price,
        spent:budgetedAmount(scope.budgetScope,pair.quote.totalPrice,food.price),
      }))).find(pair=>fitsCap(pair.spent));
      if(alternateQuote) {
        return unavailableQuote(failure+' Nếu bạn đồng ý đổi giờ, '+alternateQuote.movie.title+' có suất '+
          alternateQuote.slot.time+' ngày '+alternateQuote.slot.date+' với tổng '+formatVND(alternateQuote.total)+
          '. Bạn muốn mình kiểm tra lại suất này không?');
      }
      return unavailableQuote(failure+' Bạn muốn điều chỉnh '+(scope.ticketsOnly?'giờ hay ngân sách':'giờ, giỏ đồ ăn hay ngân sách')+'?');
    }
    if(!alternative){
      const initialSuggestion=!turnPolicy.commitsScreening && !old?.showtimeId && (budgetCheck || namedCombo);
      if (initialSuggestion) scope.quoteProposalId=preferred.slot.showtimeId;
      else scope.showtimeId=preferred.slot.showtimeId;
      if(vietnameseQuote)scope.foodQuotePending=false;
      if(option.item){
        scope.quoteComboId=String(option.item._id);
        scope.quoteComboQuantity=comboQuantity;
      }
      if (!initialSuggestion) scope.seatCodes=preferred.seats.codes;
    }
    const english = language === 'en';
    const balance = scope.budget ? (changes.budgetPerGuest
      ? (english?' Group budget: ':' Quỹ cả nhóm: ')+formatVND(scope.budget)+'.' : '')+(english
      ? ' Remaining budget: '+formatVND(scope.budget-option.spent)+'.'
      : ' Còn '+formatVND(scope.budget-option.spent)+' cho '+budgetScopeLabel(scope.budgetScope)+'.') : '';
    const unitPrice=preferred.quote.unitPrice;
    const ticketLabel = english ? qty === 1 ? 'ticket' : 'tickets' : 'vé';
    const ticketLine=preferred.quote.lines ? ticketLineText(preferred.quote.lines) :
      unitPrice==null ? `${qty} ${ticketLabel}: ${formatVND(amount)}` :
      `${qty} ${ticketLabel} × ${formatVND(unitPrice)} = ${formatVND(amount)}`;
    const premium = preferred.quote.seatType === 'VIP' && Number.isFinite(preferred.slot.priceStandard)
      ? unitPrice-preferred.slot.priceStandard : 0;
    const premiumDetail = surcharge && premium > 0 ? (english
      ? ` (standard fare ${formatVND(preferred.slot.priceStandard)} + VIP surcharge ${formatVND(premium)} per ticket)`
      : ` (giá thường ${formatVND(preferred.slot.priceStandard)} + phụ thu VIP ${formatVND(premium)}/vé)`) : '';
    const ticketDetail = ticketLine + premiumDetail;
    const pricingLines=scope.ticketsOnly ? ticketDetail+'\n' : option.basket ? ticketDetail+'\n'+describeVisitBasket(option.basket)+'\n' :
      ticketDetail+'; '+comboQuantity+' × '+comboLine(option.item)+'. ';
    const alternativeNotice = !alternative ? '' : english ? 'The previous screening does not fit. Here is an alternative. ' :
      'Suất cũ chưa đáp ứng. Bạn có thể cân nhắc phương án khác sau đây. ';
    const seatNotice = preferred.seats.aisle && aisle ? (english ? ' Aisle seats: ' : ' Ghế cạnh lối đi: ')+preferred.seats.codes.join(', ')+'.' : '';
    const totalLabel = english ? 'Total' : 'Tổng';
    const quoteNotice = english ? ' Estimate only.' : ' Chỉ báo giá tham khảo.';
    const answer=scopedQuote(alternativeNotice+`${preferred.movie.title} · ${preferred.slot.time} (${preferred.slot.date}) · ${preferred.slot.roomName}\n${pricingLines}**${totalLabel}: ${formatVND(option.total)}**.${balance}${seatNotice}${quoteNotice}`,quoteIntent,[preferred],preferred.seats.codes.length ? preferred.seats : null);
    return {...answer,...(turnPolicy.commitsScreening && !alternative && {confirmedScreening:{
      showtimeId:preferred.slot.showtimeId,movieId:String(preferred.movie._id),dateKey:preferred.slot.dateKey,
      time:preferred.slot.time,roomType:preferred.slot.roomType,
    }}),quoteEvidence:{ticketPrice:amount,foodPrice:option.price,total:option.total,charged:option.spent,
      budget:scope.budget,balance:scope.budget==null?null:scope.budget-option.spent,
      ...(preferred.quote.lines && {ticketLines:preferred.quote.lines}),
      ...(unitPrice!=null && scope.party===qty && !preferred.quote.seatPrefRelaxed &&
        (!scope.tier || preferred.quote.seatType===scope.tier) &&
        {tickets:{quantity:qty,unitPrice,tier:preferred.quote.seatType}}),
      ...(option.item && !option.basket && {combo:{id:String(option.item._id),quantity:comboQuantity,unitPrice:option.item.price}})}};
  }
  if(seatRequest || (scope.party && (scope.adjacent || scope.seatPreference) && !summary)){
    if (!selected && !scope.movieId && !scope.time && scope.requireAisle && scope.seatPreference?.startsWith('back')) {
      return result('Mình sẽ kiểm tra hàng phía sau sát lối đi. Bạn chọn phim và suất nào'+(scope.party ? '?' : ', và nhóm có bao nhiêu người?'),
        INTENTS.SEAT_AVAILABILITY);
    }
    if (!selected && !scope.movieId && !scope.time && scope.seatPreference === 'aisle') {
      const missing = scope.party ? 'Bạn chọn phim và suất nào?' : 'Bạn chọn phim và suất nào, và nhóm có bao nhiêu người?';
      return result('Mình sẽ ưu tiên ghế gần lối đi cho lần xem này. '+missing,
        INTENTS.SEAT_AVAILABILITY);
    }
    if (asksSeatView && !selected && matching.length !== 1) {
      return { ...result('Bạn muốn xem góc nhìn của ghế nào và suất nào? Mình sẽ kiểm tra đúng sơ đồ trước khi mở góc nhìn 3D.',
        INTENTS.SEAT_AVAILABILITY), keepSelection:true };
    }
    if(!matching.length && scope.time?.type==='EXACT') {
      const shortage=screeningShortage();
      if (shortage) return result(shortage,INTENTS.SEAT_AVAILABILITY);
    }
    if(pinned&&!selected)return result('Suất bạn hỏi không còn đủ điều kiện mở sơ đồ. Bạn có muốn xem suất khác không?',INTENTS.SEAT_AVAILABILITY);
    if(!scope.party && !matching.length)return result(noMatch,INTENTS.SEAT_AVAILABILITY);
    const exactAvailability = selected || (scope.time?.type==='EXACT' && matching.length===1 ? matching[0] : null);
    if (!scope.party && !maps && exactAvailability) {
      const {movie,slot}=exactAvailability;
      needSeatDetails?.([slot]);
      if (slot.seatsInitialized && Number.isInteger(slot.availableSeats)) {
        const count=slot.availableSeats;
        const status=language==='en' ? `${count} seats available` : `còn ${count} ghế trống`;
        scope.showtimeId=slot.showtimeId;
        return result(`${movie.title} · ${slot.time} (${slot.date}) · ${slot.roomName}: ${status}.`,
          INTENTS.SEAT_AVAILABILITY,[exactAvailability]);
      }
    }
    if(!scope.party)return result('Bạn có thể mở sơ đồ 2D và xem góc nhìn 3D bên dưới. Nếu muốn mình gợi ý ghế, bạn đi bao nhiêu người?',INTENTS.SEAT_AVAILABILITY,selected?[selected]:matching);
    const count=scope.party;
    const near=/\b(?:gan nhau|nearby)\b/.test(t);
    needSeatDetails?.((selected?[selected]:matching).map(({slot})=>slot));
    const candidates=(selected?[selected]:matching).map(pair=>({...pair,group:seatOptions(pair.slot,count,near)[0]}));
    const best=candidates.find(pair=>pair.group);
    if(!best){
      const acceptsOnlySelectedTime=/\b(?:khong (?:doi|thay) gio|giu (?:dung|nguyen) gio|chi suat|chi dung gio)\b/.test(t);
      if (candidates.length && scope.adjacent && count > 1) {
        const canSplit=candidates.some(({slot})=>(slot.rawSeats||[]).filter(seat=>isSeatAvailableAt(seat,now) &&
          (!scope.tier || seat.type===scope.tier)).length>=count);
        if (canSplit) {
          const reply='Mình chưa tìm được '+count+' ghế liền nhau trong suất phù hợp. Bạn có chấp nhận tách nhóm trong cùng suất không?';
          return dateChanged?keepCurrent(reply,INTENTS.SEAT_AVAILABILITY,null):result(reply,INTENTS.SEAT_AVAILABILITY);
        }
        if (acceptsOnlySelectedTime) {
          const reply='Mình chưa tìm được '+count+' ghế liền nhau vào giờ đã chọn. Bạn muốn kiểm tra lại sau không?';
          return dateChanged?keepCurrent(reply,INTENTS.SEAT_AVAILABILITY,null):result(reply,INTENTS.SEAT_AVAILABILITY);
        }
      }
      const alternatives=otherTimes();
      needSeatDetails?.(alternatives.map(({slot})=>slot));
      const proposed=alternatives.map(pair=>({...pair,seats:seatOptions(pair.slot,count,near)[0]})).find(pair=>pair.seats);
      if(dateChanged)return keepCurrent(noMatch,INTENTS.SEAT_AVAILABILITY,proposed);
      if (changesGenre) scope.unmatchedPreference=true;
      return result(noMatch+' Chưa xác nhận được cụm ghế phù hợp. Bạn có muốn đổi giờ hoặc vị trí ghế không?',INTENTS.SEAT_AVAILABILITY,candidates);
    }
    scope.showtimeId=best.slot.showtimeId;
    scope.seatCodes=best.group.codes;
    const drinkNote=scope.noSoftDrinkGuests ? ' Ghi chú: '+scope.noSoftDrinkGuests+' người không uống nước ngọt.' : '';
    const position=best.group.near?'gần nhau, không phải cụm liền kề':'cùng hàng và không cắt lối đi';
    return result(`${best.movie.title} lúc ${best.slot.time} (${best.slot.date}) · ${best.slot.roomName}: ${count} ghế ${best.group.codes.join(', ')} ${position}${scope.seatPreference==='center'?' · cụm gần giữa khả dụng nhất':best.group.aisle?' · cạnh lối đi':''}. Xem sơ đồ 2D bên dưới hoặc dùng nút **Xem góc nhìn 3D**. Ghế chỉ được gợi ý.`+drinkNote,INTENTS.SEAT_AVAILABILITY,[best],best.group);
  }
  if(!matching.length)return dateChanged?keepCurrent(noMatch,INTENTS.SHOWTIME_SEARCH,otherTimes()[0]):result(noMatch+(scope.genres?.length
    ? language==='en'?' Would you like to change the genre or time?':' Bạn có muốn nới thể loại hoặc đổi giờ không?' : ''));
  if(roomChanged&&matching.length===1)scope.showtimeId=matching[0].slot.showtimeId;
  if(summary && (selected || matching.length===1)){
    const {movie,slot}=selected||matching[0];
    return result([movie.title, slot.time+' ('+slot.date+')', slot.roomName, scope.party && scope.party+' người'].filter(Boolean).join(' · '),
      INTENTS.SHOWTIME_SEARCH,[selected||matching[0]]);
  }
  const displayLimit=limit || filmLimit || (appliesFallback || alternateFilm ? 1 : null);
  const preferences=fallbackMoviePreferences(message);
  if (alternateFilm && canonicalGenres(t).includes('animation')) {
    preferences.push({key:'animation',direction:'prefer'});
  }
  if (displayLimit) {
    const score=movie=>moviePreferenceScore(movie,preferences)+Number(animalThemeMatch(movie,message));
    matching.sort((a,b)=>score(b.movie)-score(a.movie));
  }
  const uniqueFilms=recallAge || filmLimit ? [...new Set(matching.map(({movie})=>movie._id))]
    .map(id=>matching.find(({movie})=>movie._id===id)) : matching;
  const displayed=displayLimit ? uniqueFilms.slice(0,displayLimit) : uniqueFilms;
  scope.shownShowtimeIds=displayed.slice(0,8).map(({slot})=>slot.showtimeId);
  if (displayed.length===1 && !scope.showtimeId) scope.suggestedMovieId=String(displayed[0].movie._id);
  if (roomLookup && !scope.movieId && matching.every(({movie})=>movie._id===matching[0].movie._id)) {
    scope.movieId=String(matching[0].movie._id);
  }
  const conditional=conditionalWindow ? (english ? 'Did you mean the afternoon? If so:\n' :
    'Bạn muốn nói giờ sáng hay chiều? Nếu là buổi chiều:\n') : '';
  const fallbackNotice=appliesFallback && displayed.length
    ? (english?'No screening matched the preferred genre. Fallback genre: ':'Chưa có suất phù hợp cho thể loại ưu tiên. Thể loại dự phòng: ')+
      genreNames(scope.fallbackGenres,english)+'.\n' : '';
  const drinkNote=noSoftDrinkGuests && scope.party ? '\nNhóm '+scope.party+' người. Ghi chú '+noSoftDrinkGuests+
    ' người không uống nước ngọt. Chưa thêm món.' : '';
  const answer=result(conditional+fallbackNotice+displayed.map(({movie,slot})=>`**${movie.title}** (${movie.verifiedAgeRating||'chưa rõ phân loại'}) · ${slot.time} ${slot.date} · ${slot.roomName} · ${slot.roomTypeLabel||slot.format} · ${movie.verifiedDuration ? movie.verifiedDuration+' phút · ' : ''}${slot.priceFormatted}`).join('\n')+drinkNote,INTENTS.SHOWTIME_SEARCH,displayed);
  return {...answer,screeningEvidence:{limit:displayLimit,time:laterTime||scope.time,entries:displayed.map(({movie,slot})=>({
    movieId:String(movie._id),dateKey:slot.dateKey,roomType:slot.roomType,dayMinutes:slot.dayMinutes,
    ageRating:String(movie.verifiedAgeRating||movie.ageRating).toUpperCase(),genres:canonicalGenres(movie.genre),
  }))}};
}
