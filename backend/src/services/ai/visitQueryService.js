import { INTENTS, normalizeGenZVietnamese, withoutScreeningRetention } from './intentService.js';
import { allowedRatings, moviePermittedForAge, readLargeVisitGroup, readVisitLanguage } from './visitConditions.js';
import { canonicalGenres } from './moviePreferences.js';
import { findContiguousAvailableSeats, isSeatAvailableAt } from './cinemaContextService.js';
import { buildInteractiveMovieCards, filterShowtimesByEntities } from './responseBuilder.js';
import { concessionRequirements, describeConcession as comboLine, matchesConcession } from './concessionQuery.js';
import { calculateTicketQuote, formatVND } from './pricingService.js';
import { getVNDateParts, parseVietnameseDateFromText } from './timezoneUtils.js';
import { resolveCanonicalRoomType, resolveRowAisleSplitCol } from '../../utils/roomLayoutConfig.js';
import { parseClockBound } from './semanticTurn.js';
import { budgetedAmount, budgetScopeLabel } from './quoteBudget.js';
import { describeVisitBasket, describeVisitNeeds, excludesPopcorn, quoteVisitBasket, readVisitFoodEdits, readVisitFoodNeeds, reviseVisitFoodNeeds } from './visitConcessionBasket.js';

const namedCounts = { mot: 1, hai: 2, ba: 3, bon: 4, nam: 5, sau: 6, bay: 7, tam: 8 };
const clockToken = '(\\d{1,2})(?::(\\d{2})|\\s*(?:gio|h)(\\d{2})?)';
const clock = (hour, minute, suffix) => {
  const h = Number(hour), m = Number(minute || suffix || 0);
  return h < 24 && m < 60 ? h * 60 + m : null;
};
const rawScheduleReference = text => /\b(?:suat (?:ay|do|nay)|gio (?:ay|do|nay)|con (?:ve|ghe)|what about that time)\b/.test(text);
const displayClock = minutes => [Math.floor(minutes / 60), minutes % 60].map(n => String(n).padStart(2, '0')).join(':');
const eligibleCombo = item => item.category === 'COMBO' && item.isActive!==false && (item.stock == null || item.stock > 0);

export function reviewsScopedQuote(message, visit) {
  return Boolean(visit?.conditions?.consultation?.showtimeId && /\b(?:sao|vi sao|tai sao)\b.*\b(?:tong|gia)\b.*\d/.test(normalizeGenZVietnamese(message)));
}

function priceScopedFood(scope, inventory) {
  if (scope.ticketsOnly) return 0;
  if (scope.foodNeeds?.length) {
    const quote=quoteVisitBasket(inventory.filter(item=>(!scope.excludeCombo||item.category!=='COMBO') &&
      (!scope.excludePopcorn||item.category==='DRINK')),scope.foodNeeds,scope.party,scope.requiredCombo);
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
  const groups = findContiguousAvailableSeats(raw, party, now, tier);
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

export function readScopedVisitRequest(message, visit) {
  const scope=visit?.conditions?.consultation;
  if (!scope?.movieId) return null;
  const text=normalizeGenZVietnamese(message);
  if ((scope.foodNeeds?.length || scope.quoteComboId || scope.foodQuotePending) && scopedPriceRecap(text)) {
    return INTENTS.TICKET_PRICE;
  }
  if ((visit.conditions.pendingScreening?.time?.exactTime || scope.time?.exactTime) && scopedRoomComparison(text)) {
    return INTENTS.SHOWTIME_SEARCH;
  }
  return null;
}

/** Resolve constrained customer queries against one session scope and verified inventory. */
export function resolveVisitQuery({message, parsed, previous, changes, context, now, semantic, intent, language, needSeatDetails, preferredRoom}) {
  const t=normalizeGenZVietnamese(message).replace(/\b(ve (?:va|lan)) nc\b/g,'$1 nuoc');
  const keepsScreening = withoutScreeningRetention(t) !== t ||
    /\bgiu (?:dung|nguyen) (?:gio|suat)\b/.test(t) ||
    /\bchi (?:dung )?(?:imax|dolby|gold class)\s+\d{1,2}\s*(?:h|gio|:)/.test(t);
  const old=previous?.conditions?.consultation;
  const pending=previous?.conditions?.pendingScreening;
  const refersToOldScreening = /\b(?:(?:suat|phuong an) (?:cu|da chon|ban dau)|ghe luc nay|previous (?:option|showtime))\b/.test(t);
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
  const choiceIndex=old?.shownShowtimeIds?.length && readShowtimeChoice(t);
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
  const snack=/\b(?:combo|bap|popcorn|nuoc ngot|ly nuoc|chai nuoc|lon nuoc)\b/.test(t);
  const tickets=/\b(?:ve|tickets?|suat|showtimes?|ghe|seats?)\b/.test(t);
  const priceIntent=[INTENTS.TICKET_PRICE,INTENTS.BUDGET_PLANNER].includes(intent) ||
    /\b(?:tinh|bao|kiem tra)\s+(?:(?:ca|luon|lai|giup|minh|toi)\s+)*(?:tien|gia|tong|chi phi)\b/.test(t);
  const quotesPendingParty=priceIntent && pending?.party>8 && !refersToOldScreening &&
    !changes.party && !parsed.ticketQuantity && !parsed.matchedMovie && rawScheduleReference(t);
  const quotedLargeParty=priceIntent ? largeParty || (quotesPendingParty ? pending.party : null) : null;
  const singlesOnly=language!=='en' && /\b(?:chi\s+(?:(?:lay|mua|chon|tinh)\s+)?mon le|(?:lay|mua|tinh)\s+tung mon(?: le)?)\b/.test(t);
  const excludeCombo=singlesOnly || language!=='en' && /\b(?:khong (?:(?:lay|mua|can|kem|them|dung|chot) )?combo|dung them combo|bo combo|chi (?:muon )?(?:mua|lay|tinh) ve\b.*\bdung gioi thieu do an)\b/.test(t);
  const foodEdits = language!=='en' && (old?.foodNeeds?.length || old?.quoteComboId || old?.requiredCombo || old?.ticketsOnly)
    ? readVisitFoodEdits(t) : [];
  const editsFood=foodEdits.length>0;
  const asksSeatView=/\b(?:goc nhin|mo phong|seat view)\b/.test(t) && /\b(?:ghe|seats?|3d)\b/.test(t) ||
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
  const genreText=(ordinalSeatQuestion ? t.replace(/^suat thu \w+/,'') : t)
    .replace(/\bca hai\b|\b(?:hai|two)\s+(?:nguoi|ve|ghe|cho|nuoc|khach|ban|dua|ly|chai|lon|phan|people|tickets?|seats?|drinks?)\b/g,'');
  const exclusions=canonicalGenres([...(parsed.excludedGenres || []), ...(genreText.match(/\b(?:tranh|khong (?:xem|thich)|avoid|exclude)\s+[^,.!?]+/g) || [])].join(' '));
  const genreClauses=genreText.split(/[,;.!?]/).filter(clause=>
    /\b(?:the loai|genre|chi xem|only watch)\b/.test(clause) ||
    !/\b(?:thich|uu tien|prefer|ideally|neu co|if possible)\b/.test(clause));
  const genre=canonicalGenres(genreClauses.join(' ')).filter(key=>!exclusions.includes(key));
  const date=ordinalSeatQuestion ? null : changes.date || parsed.dateFilter ||
    (fromText && /^mai\b/.test(t) ? parseVietnameseDateFromText('ngày mai',now) : null);
  const aisle=/\b(?:loi di|aisle)\b/.test(t) && /\b(?:canh|sat|gan|next to|near)\b/.test(t);
  const backCleared=/\b(?:khong (?:can|muon|uu tien)|bo uu tien)\s+(?:ngoi\s+)?(?:xa man hinh|hang sau|phia sau|cuoi phong)\b/.test(t);
  const backRequested=!backCleared&&/\b(?:xa man hinh|hang sau|phia sau|cuoi phong|xa san khau)\b/.test(t);
  const excludeFront=/\b(?:khong (?:ngoi |lay |chon )?|tranh |tru )hang (?:dau|sat man hinh)\b/.test(t);
  const total=t.match(/\b(?:tong cong|tong so|total of|in total)\s+(\d+|mot|hai|ba|bon|nam|sau|bay|tam)\s+(?:nguoi|khach|people|guests)\b/);
  const seatRequest=resumesTickets || rechecksSeats || maps || backRequested || backCleared || aisle || intent===INTENTS.SEAT_AVAILABILITY || parsed.requireContiguousSeats || changes.adjacent===true ||
    parsed.seatAdviceMode==='SEAT_ADVICE';
  let party=quotedLargeParty || (total ? Number(total[1])||namedCounts[total[1]] :
    changes.party || (seatRequest ? parsed.ticketQuantity || previous?.conditions?.party || old?.party || previous?.party : null));
  const age=changes.childAge;
  const combos=(context.concessions || []).filter(eligibleCombo).sort((a,b)=>a.price-b.price);
  const simple=(reply,intent=INTENTS.GENERAL_CHAT)=>({reply,intent});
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
    return simple(`${rating} là phân loại dành cho người từ đủ ${minimum} tuổi. ${Number.isInteger(viewerAge) ? eligible ? `Khán giả ${viewerAge} tuổi đáp ứng mức phân loại này.` : `Trẻ ${viewerAge} tuổi chưa đủ tuổi xem phim phân loại ${rating}, kể cả khi đi cùng người lớn.` : ''}`+choices);
  }
  const requirements=concessionRequirements(t, semantic?.comboRequirements, combos);
  if (/\b(?:popcorn|bap rang)\s+(?:and|va|with)\s+(?:drinks?|sodas?|nuoc)\b/.test(t)) {
    for (const kind of ['POPCORN','DRINK']) {
      if (!requirements.some(requirement=>requirement.kind===kind)) requirements.push({kind,quantity:1});
    }
  }
  const menuCap=changes.budget || parsed.budgetPlan?.budget;
  const foodNeeds=language==='en'?[]:readVisitFoodNeeds(t,requirements);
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
  const removeBasket=excludeCombo && !requestsSeparateSnacks;
  const ticketsOnly=language!=='en' && (removeBasket || /\b(?:chi (?:mua|lay|tinh) (?:tien )?ve|chi (?:tien )?ve|ve thoi)\b/.test(t));
  const specificIngredients=/\b(?:co chua|chua thanh phan|contains?|ingredients?|tuy chon|options?|thanh phan)\b/.test(t);
  const totalSpending=/\b(?:tong|ca nhom|tinh luon|tinh ca|bao gom|gom ca|kem theo|ngan sach)\b/.test(t) ||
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
  if (!tickets && !changesGroupSize && !old?.showtimeId && !old?.movieId && !previous?.movieId &&
      !parsed.matchedMovie && !parsed.dateFilter && !parsed.timeFilter &&
      foodNeeds.length && (party || foodNeeds.every(need=>!need.perGuest)) && !specificIngredients) {
    const basket=quoteVisitBasket((context.concessions||[]).filter(eligibleFood),foodNeeds,party);
    if(basket.state==='QUOTED')return simple(describeVisitBasket(basket)+'\nTổng bắp nước: '+formatVND(basket.price)+'.',INTENTS.CONCESSION_COMBO);
    if(basket.state==='UNAVAILABLE')return simple('Mình chưa xác minh được giỏ còn hàng đáp ứng đủ số lượng bạn yêu cầu.',INTENTS.CONCESSION_COMBO);
  }
  const groupQuote=Boolean((foodNeeds.length && (!specificIngredients || totalSpending) || snack && menuCap && totalSpending && !specificIngredients) &&
    (party||old?.party||previous?.party||menuCap&&foodNeeds.some(row=>row.perGuest)) &&
    !menuOnly&&!/\b(?:rieng (?:combo|bap)|chi (?:tinh|xem) (?:combo|bap)|chi combo)\b/.test(t));
  const hasPricedBasket=Boolean(old?.foodNeeds?.length || old?.quoteComboId || old?.foodQuotePending);
  const budgetRecap=hasPricedBasket && (intent===INTENTS.BUDGET_PLANNER || intent===INTENTS.TICKET_PRICE) &&
    (semantic?.operation==='summarize' || scopedPriceRecap(t));
  const recalculate=budgetRecap || /\b(?:tinh lai|bao gia lai|tong moi|het bao nhieu)\b/.test(t);
  const revisingPricedVisit = !menuOnly && old?.showtimeId && (old.foodNeeds?.length || old.quoteComboId) &&
    (recalculate || (party && party!==old.party));
  const menu=snack&&!tickets&&!excludeCombo&&!groupQuote&&!revisingPricedVisit&&(!old || !/\b(?:bo sung|them nguoi|doi phuong an)\b/.test(t))&&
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
  const chosenSlotId = old?.showtimeId || activeOption?.showtimeId;
  const chosenSlot = chosenSlotId && context.movies.flatMap(movie=>movie.showtimes).find(slot=>slot.showtimeId===chosenSlotId);
  const pendingFollowUp = pending && !refersToOldScreening &&
    (!parsed.matchedMovie || String(parsed.matchedMovie._id) === pending.movieId) &&
    (explicitClock || changes.time || changes.party || roomType || date || confirmsPending || largeParty || seatRequest || rawScheduleReference(t));
  if (!largeParty && pendingFollowUp && pending.party>8 && !changes.party && !parsed.ticketQuantity) largeParty=pending.party;
  const roomLookup = roomType && !snack && !menuCap && !parsed.matchedMovie && scopedRoomComparison(t);
  const approvesChange = /\b(?:dong y|xac nhan|agree|confirm)\s+(?:doi|chuyen|to change|to switch)\b/.test(t);
  const scheduleProbe = intent === INTENTS.SHOWTIME_SEARCH && !seatRequest && !snack && !menuCap &&
    !fromText && !range && !approvesChange;
  const explicitScreening = Boolean((old?.roomType || old?.movieId || previous?.movieId || parsed.matchedMovie) &&
    (explicitClock || pendingFollowUp ||
      scheduleProbe && (changes.time?.exactTime || roomType && (chosenSlotId || old?.time?.exactTime)) ||
      roomLookup && chosenSlotId));
  const clockBound=endBefore==null ? parseClockBound(t) : null;
  const summary=semantic?.operation==='summarize'||/\b(?:tom tat|tong hop|noi lai|nhac lai|recap|summari[sz]e|remind me)\b/.test(t);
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
  const existingScope = (old?.movieId || old?.roomType || old?.date || old?.time || old?.party || old?.genres?.length || old?.shownShowtimeIds?.length) ? old :
    previous?.movieId && (explicitScreening || seatRequest || roomType || scopeReference || dateFollowUp || snack || (date && rawSchedule)) ? {
      movieId:previous.movieId,date:previous.conditions?.date??previous.date,
      time:previous.conditions?.time??previous.time,party:previous.conditions?.party??previous.party,
    } : null;
  const activeMovieId = existingScope?.movieId || previous?.movieId;
  const referentScope = followUp && activeMovieId ? { ...existingScope, movieId: activeMovieId } : existingScope;
  const opensScope=Boolean(range||fromText||endBefore!=null||dubbed||requestedSubtitles||aisle||roomSwitch&&(date||roomType)||(genre.length&&(date||age!=null))||
    groupQuote || (party&&(rawSchedule||seatRequest||ticketsOnly||/\b(?:nhom|di xem|muon xem)\b/.test(t)))||
    (age!=null&&date&&rawSchedule)||((date||clockBound||changes.time)&&(rawSchedule||seatRequest)&&!parsed.unmatchedMovieTitle));
  const restoreRequest = /\b(?:quay lai|tro lai|restore|go back to)\b.*\b(?:phuong an|suat|option|showtime)\b/.test(t);
  const restore = restoreRequest && old?.history?.at(-1);
  const revision=referentScope && (choiceIndex || comparesShownPrices || removeBasket || editsFood || restore || summary || seatRequest || (parsed.matchedMovie && /\b(?:doi|thay|instead|switch)\b/.test(t)) ||
    date || clockBound || changes.time || changes.party || changes.budget || changes.tier || recalculate || continueSearch ||
    fromText || roomType || (rawSchedule && (tickets||followUp)));
  if(!largeParty && !roomLookup && !explicitScreening && !opensScope && !revision && !removeBasket && !(referentScope&&(snack||maps))) return null;

  const changesFilm = !restore && date && parsed.matchedMovie && referentScope?.movieId &&
    String(parsed.matchedMovie._id)!==referentScope.movieId && !keepsScreening && !scopeReference;
  const startsFilmSchedule = changesFilm && rawSchedule && !snack && !menuCap && !seatRequest &&
    !/\b(?:giu|van|nhu cu|nhu truoc|tinh lai)\b/.test(t);
  let scope={...(restore || (!startsFilmSchedule && referentScope) || {}), ...(old?.menuItemId && { menuItemId: old.menuItemId })};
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
  if(old?.history)scope.history=old.history;
  if(changes.comboQuantity===0){
    delete scope.quoteComboId;
    delete scope.quoteComboQuantity;
  }
  if(groupQuote&&foodNeeds.length){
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
  if (quotedLargeParty && !snack && !scope.foodNeeds?.length && !scope.requiredCombo) scope.ticketsOnly=true;
  if (excludeCombo || ticketsOnly || changes.comboQuantity === 0) {
    delete scope.requiredCombo;
    if (excludeCombo) scope.excludeCombo=true;
  } else if (groupQuote && /\bcombos?\b/.test(t) && !/\b(?:combo hay|or singles|hoac mon le|so sanh)\b/.test(t)) {
    const nameMatch = (context.concessions || []).find(item => item.category === 'COMBO' &&
      item.name && t.includes(normalizeGenZVietnamese(item.name)));
    scope.excludeCombo=false;
    scope.requiredCombo = { quantity: changes.comboQuantity || parsed.budgetPlan?.comboQuantity || scope.requiredCombo?.quantity || 1,
      id: nameMatch ? String(nameMatch._id) : scope.requiredCombo?.id };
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
  const temporal=explicitClock||range||clockBound||(endText||fromText ? null : changes.time||
    (!readVisitLanguage(message,now).dateOnlyRevision && parsed.timeFilter));
  if(Object.hasOwn(changes,'time')&&changes.time===null)delete scope.time;
  else if(temporal)scope.time=temporal;
  else if(fromText){
    const minMinutes=clock(...fromText.slice(1,4));
    if(minMinutes!=null)scope.time={type:'AFTER',minMinutes,maxMinutes:1439,label:'từ '+displayClock(minMinutes)};
  }
  if(endBefore!=null)scope.endBefore=endBefore;
  if(genre.length&&(!old||/\b(?:the loai|phim|genre|movie|film)\b/.test(t)))scope.genres=genre;
  if(exclusions.length)scope.excludedGenres=exclusions;
  if(dubbed)scope.dubbed=true;
  if(requestedSubtitles)scope.requiresSubtitles=true;
  if(age!=null)scope.age=age;
  if(Object.hasOwn(changes,'childAge')&&age===null)delete scope.age;
  if(party)scope.party=party;
  if(Object.hasOwn(changes,'adjacent')&&changes.adjacent===null)delete scope.adjacent;
  else if(seatRequest && (changes.adjacent || parsed.requireContiguousSeats))scope.adjacent=true;
  if(Object.hasOwn(changes,'budget')&&changes.budget===null){
    delete scope.budget;
    delete scope.budgetPerGuest;
    delete scope.budgetExclusive;
    delete scope.budgetScope;
  } else if(menuCap){
    const perGuestCap=/\b(?:moi (?:nguoi|khach|ban)\s+(?:toi da|duoi|khong qua)|(?:toi da|duoi|khong qua)\s+\d[\d., ]*(?:k|nghin|ngan|trieu|d)?\s*(?:\/|moi)\s*(?:nguoi|khach))\b/.test(t);
    scope.budgetPerGuest=perGuestCap?menuCap:null;
    scope.budget=perGuestCap&&scope.party?menuCap*scope.party:menuCap;
    scope.budgetExclusive=/\b(?:duoi|nho hon|it hon)\s+\d/.test(t);
    scope.budgetScope=parsed.budgetPlan?.budgetScope || scope.budgetScope || 'TOTAL';
  }
  if (!menuCap&&scope.budgetPerGuest&&scope.party) scope.budget=scope.budgetPerGuest*scope.party;
  if(Object.hasOwn(changes,'tier')&&changes.tier===null)delete scope.tier;
  else if(changes.tier?.value||parsed.seatType)scope.tier=changes.tier?.value||parsed.seatType;
  if(aisle)scope.seatPreference='aisle';
  if(aisle && backRequested)scope.requireAisle=true;
  if(/\b(?:khong can|khong nhat thiet) (?:canh|sat|gan) loi di\b/.test(t))delete scope.requireAisle;
  if(excludeFront)scope.excludeFront=true;
  if(/\b(?:hang dau cung duoc|chap nhan hang dau)\b/.test(t))delete scope.excludeFront;
  if(backCleared && ['back','back_required'].includes(scope.seatPreference))delete scope.seatPreference;
  if(backRequested){
    scope.seatPreference=/\b(?:bat buoc|nhat dinh|phai|chi chon|chi ngoi)\b/.test(t)?'back_required':'back';
  }
  if(parsed.matchedMovie)scope.movieId=String(parsed.matchedMovie._id);
  if(parsed.excludedMovieIds?.length) {
    scope.excludedMovieIds=[...new Set([...(scope.excludedMovieIds||[]),...parsed.excludedMovieIds])];
    if(scope.excludedMovieIds.includes(scope.movieId))delete scope.movieId;
  }
  if(parsed.matchedMovie && scope.movieId)scope.excludedMovieIds=scope.excludedMovieIds?.filter(id=>id!==scope.movieId);
  if(Object.hasOwn(changes,'room')&&changes.room===null)delete scope.roomType;
  else if(roomType) {
    if (explicitScreening && roomType!==scope.roomType) delete scope.format;
    scope.roomType=roomType;
  }
  if(parsed.cinemaLocation)scope.cinema=parsed.cinemaLocation;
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
  const collectSlots=(timeFilter, includeUnavailable=false)=>context.movies.flatMap(movie=>{
    if(scope.movieId&&String(movie._id)!==scope.movieId) return [];
    if(scope.excludedMovieIds?.includes(String(movie._id)))return [];
    if(scope.genres?.length&&!canonicalGenres(movie.genre).some(genre=>scope.genres.includes(genre)))return [];
    if(scope.excludedGenres?.some(genre=>canonicalGenres(movie.genre).includes(genre)))return [];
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
  const slots=collectSlots(laterTime||scope.time);
  const matchesFormat=(slot,format)=>!format||slot.format===format;
  const matching=slots.filter(({slot})=>matchesFormat(slot,requestedFormat));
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
  if (choiceIndex && seatRequest && !changedSlotConstraints) {
    const requested=old.shownShowtimeIds[choiceIndex-1];
    if (!requested || !matching.some(({slot})=>slot.showtimeId===requested)) {
      return {intent:INTENTS.SEAT_AVAILABILITY,keepSelection:true,
        reply:'Mình chưa xác minh được ghế của đúng suất bạn chọn trong danh sách.'};
    }
    scope.showtimeId=requested;
    if (scope.showtimeId!==old.showtimeId) delete scope.seatCodes;
  }
  const unresolvedScreening = explicitScreening && !restore ? {
    movieId:scope.movieId, roomType:scope.roomType, date:scope.date, time:scope.time, format:scope.format,
    party:scope.party,
  } : null;
  const selected=matching.find(({slot})=>slot.showtimeId===scope.showtimeId);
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
  const pricingSignal=Boolean(menuCap)||[INTENTS.BUDGET_PLANNER,INTENTS.TICKET_PRICE].includes(intent) ||
    semantic?.intents?.includes(INTENTS.BUDGET_PLANNER) ||
    /\b(?:tien|gia|ngan sach|toi da|re nhat|vuot|cost|budget|total)\b/.test(t);
  const queryQuote=quotedLargeParty || reuseQuote || ticketsOnly && Boolean(menuCap||recalculate||removeBasket&&scope.showtimeId&&scope.party) ||
    editsFood && Boolean(scope.party) ||
    groupQuote && (changes.comboQuantity!==0 || scope.foodNeeds?.length) ||
    changes.comboQuantity!==0 && snack&&(tickets||scope.budget||scope.party)&&pricingSignal;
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
    const movieCards=buildInteractiveMovieCards([...groups.values()].slice(0,8),now,null,{ completeSchedule:intent===INTENTS.SHOWTIME_SEARCH && Boolean(scope.movieId && scope.date?.dateKey) });
    return {
      reply,intent,scope, movieCard:choices.length===1?movieCards[0]:null,movieCards,
      ...(suggestion ? {seatSuggestion:{showtimeId:choices[0].slot.showtimeId,codes:suggestion.codes}} : {}),
    };
  };
  if (removeBasket && !queryQuote && !tickets && !date && !temporal && !roomType) {
    return result('Mình bỏ combo khỏi phương án tư vấn và giữ các điều kiện vé hiện có.',INTENTS.TICKET_PRICE);
  }
  if (removeBasket && !scope.showtimeId && !scope.movieId && !date && !temporal && !roomType) {
    return result('Mình sẽ chỉ tư vấn vé. Bạn muốn xem phim hoặc suất chiếu nào?',INTENTS.TICKET_PRICE);
  }
  if (ticketsOnly && !menuCap && !scope.movieId && !date && !temporal && !roomType && !scope.showtimeId) {
    return result('Bạn muốn mình kiểm tra giá vé cho phim hoặc suất chiếu nào?',INTENTS.TICKET_PRICE);
  }
  if (choiceIndex && !commitsDisplayedOption && !changedSlotConstraints && !queryQuote && !seatRequest) {
    const choiceId=old.shownShowtimeIds[choiceIndex-1];
    const choice=matching.find(({slot})=>slot.showtimeId===choiceId);
    if (!choice) return { ...result('Mình chưa xác minh được phương án đó còn phù hợp. Bạn muốn xem lại các suất đang mở bán không?'),keepSelection:true };
    const {movie,slot}=choice;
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
    if (!matching.length || !pricingSignal || !snack && !recalculate && !quotedLargeParty) {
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
    const quoteIntent = intent === INTENTS.BUDGET_PLANNER && semantic?.intents?.[0] === intent
      ? intent : INTENTS.TICKET_PRICE;
    if (changesGroupSize && !scope.showtimeId && !scope.movieId && !scope.date && !scope.time) {
      const basket = foodNeeds.map(need=>need.quantity+' '+(need.kind==='POPCORN'?'bắp':'nước')).join(', ');
      return result('Mình tính lại cho '+scope.party+' vé và giữ '+basket+'. Bạn cho mình phim và suất chiếu để kiểm tra ghế và tổng tiền nhé.',quoteIntent);
    }
    const unavailableQuote=reply=>{
      if(editsFood||!reuseQuote||scope.party!==old.party&&!changedSlotConstraints)return result(reply,quoteIntent);
      scope=old;
      return {...result(reply+' Mình giữ phương án đang chọn.',quoteIntent),keepSelection:true};
    };
    const qty=scope.party;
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
    const stocked=combos.filter(item=>!scope.excludeCombo&&(!reuseQuote||!old.quoteComboId||String(item._id)===old.quoteComboId) &&
      (item.stock==null||item.stock>=comboQuantity));
    const list=stocked.filter(item=>(!scope.requiredCombo?.id || String(item._id)===scope.requiredCombo.id) &&
      matchesConcession(item,requirements));
    const basket=scope.foodNeeds?.length?quoteVisitBasket(
      (context.concessions||[]).filter(item=>(!scope.excludeCombo||item.category!=='COMBO') &&
        (!scope.excludePopcorn||item.category==='DRINK')),scope.foodNeeds,qty,scope.requiredCombo):null;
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
      const missingFood='Tiền vé đã xác minh là '+formatVND(amount)+
        (scope.requiredCombo
          ? '. Mình chưa xác minh được combo đủ khẩu phần và tồn kho. Bạn muốn đổi combo hay cho phép mình tính món lẻ?'
          : '. Danh mục hiện chưa xác minh đủ số lượng, thành phần hoặc tồn kho bắp nước đã yêu cầu, nên chưa thể tính tổng.')+
        (editsFood || quotedLargeParty ? '\n'+describeVisitNeeds(basket.requested) : '');
      return quotesPendingParty ? scopedQuote(missingFood,quoteIntent) : unavailableQuote(missingFood);
    }
    const quoteFoods=!basket&&!foodOptions.length&&conditional?stocked.map(item=>({item,price:item.price*comboQuantity})):foodOptions;
    const opts=quoteFoods.map(food=>({
      ...food,total:amount+food.price,spent:budgetedAmount(scope.budgetScope,amount,food.price),
    }));
    if(reuseQuote&&!opts.length)return unavailableQuote('Combo đã chọn hiện chưa xác minh được cho phương án này.');
    if(!basket && (conditional || !opts.length)) return scopedQuote('Vé: '+formatVND(amount)+'. '+(!opts.length?'Chưa xác minh được combo theo thành phần đã yêu cầu. ' : '')+
      opts.map(({item,total,spent})=>comboLine(item)+' → '+formatVND(total)+(scope.budget&&spent>scope.budget?' (vượt mức đã nêu)':'')).join('\n')+
      (conditional?'\nBạn có thể xác nhận phương án sau khi xem giá.':''),quoteIntent,[preferred],preferred.seats.codes.length ? preferred.seats : null);
    const option=opts.find(item=>fitsCap(item.spent));
    if(!option){
      const minimum=opts.reduce((best,item)=>Math.min(best,item.spent),Infinity);
      const failure='Khoản '+budgetScopeLabel(scope.budgetScope)+' thấp nhất đã xác minh '+formatVND(minimum)+
        (scope.budgetExclusive?' không thấp hơn giới hạn ':' vượt ngân sách ')+formatVND(scope.budget)+'.'+
        (keepsScreening && minimum>scope.budget?' Chênh '+formatVND(minimum-scope.budget)+'.':'');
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
      scope.showtimeId=preferred.slot.showtimeId;
      if(vietnameseQuote)scope.foodQuotePending=false;
      if(option.item){
        scope.quoteComboId=String(option.item._id);
        scope.quoteComboQuantity=comboQuantity;
      }
      scope.seatCodes=preferred.seats.codes;
    }
    const balance=scope.budget?' Còn '+formatVND(scope.budget-option.spent)+' cho '+budgetScopeLabel(scope.budgetScope)+'.':'';
    const unitPrice=preferred.quote.unitPrice;
    const ticketLine=unitPrice==null ? `${qty} vé: ${formatVND(amount)}` :
      `${qty} vé × ${formatVND(unitPrice)} = ${formatVND(amount)}`;
    const pricingLines=scope.ticketsOnly ? ticketLine+'\n' : option.basket ? ticketLine+'\n'+describeVisitBasket(option.basket)+'\n' :
      ticketLine+'; '+comboQuantity+' × '+comboLine(option.item)+'. ';
    return scopedQuote((alternative ? 'Suất cũ chưa đáp ứng. Bạn có thể cân nhắc phương án khác sau đây. ' : '')+`${preferred.movie.title} · ${preferred.slot.time} (${preferred.slot.date}) · ${preferred.slot.roomName}\n${pricingLines}**Tổng: ${formatVND(option.total)}**.${balance}${preferred.seats.aisle&&aisle?' Ghế cạnh lối đi: '+preferred.seats.codes.join(', ')+'.':''} Chỉ báo giá tham khảo.`,quoteIntent,[preferred],preferred.seats.codes.length ? preferred.seats : null);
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
      return result(noMatch+' Chưa xác nhận được cụm ghế phù hợp. Bạn có muốn đổi giờ hoặc vị trí ghế không?',INTENTS.SEAT_AVAILABILITY,candidates);
    }
    scope.showtimeId=best.slot.showtimeId;
    scope.seatCodes=best.group.codes;
    return result(`${best.movie.title} lúc ${best.slot.time} (${best.slot.date}) · ${best.slot.roomName}: ${count} ghế ${best.group.codes.join(', ')} ${best.group.near?'gần nhau, không phải cụm liền kề':'cùng hàng và không cắt lối đi'}${best.group.aisle?' · cạnh lối đi':''}. Xem sơ đồ 2D bên dưới hoặc dùng nút **Xem góc nhìn 3D**. Ghế chỉ được gợi ý.`,INTENTS.SEAT_AVAILABILITY,[best],best.group);
  }
  if(!matching.length)return dateChanged?keepCurrent(noMatch,INTENTS.SHOWTIME_SEARCH,otherTimes()[0]):result(noMatch+(scope.genres?.length
    ? language==='en'?' Would you like to change the genre or time?':' Bạn có muốn nới thể loại hoặc đổi giờ không?' : ''));
  if(roomChanged&&matching.length===1)scope.showtimeId=matching[0].slot.showtimeId;
  if(summary && (selected || matching.length===1)){
    const {movie,slot}=selected||matching[0];
    return result([movie.title, slot.time+' ('+slot.date+')', slot.roomName, scope.party && scope.party+' người'].filter(Boolean).join(' · '),
      INTENTS.SHOWTIME_SEARCH,[selected||matching[0]]);
  }
  scope.shownShowtimeIds=matching.slice(0,8).map(({slot})=>slot.showtimeId);
  if (roomLookup && !scope.movieId && matching.every(({movie})=>movie._id===matching[0].movie._id)) {
    scope.movieId=String(matching[0].movie._id);
  }
  return result(matching.map(({movie,slot})=>`**${movie.title}** (${movie.verifiedAgeRating||'chưa rõ phân loại'}) · ${slot.time} ${slot.date} · ${slot.roomName} · ${slot.roomTypeLabel||slot.format} · ${movie.verifiedDuration ? movie.verifiedDuration+' phút · ' : ''}${slot.priceFormatted}`).join('\n'),INTENTS.SHOWTIME_SEARCH,matching);
}
