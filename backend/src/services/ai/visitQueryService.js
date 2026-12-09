import { INTENTS, normalizeGenZVietnamese } from './intentService.js';
import { allowedRatings, moviePermittedForAge } from './visitConditions.js';
import { canonicalGenres } from './moviePreferences.js';
import { findContiguousAvailableSeats, isSeatAvailableAt } from './cinemaContextService.js';
import { buildSafeMovieCard, filterShowtimesByEntities } from './responseBuilder.js';
import { calculateTicketQuote, formatVND } from './pricingService.js';
import { parseVietnameseDateFromText } from './timezoneUtils.js';
import { resolveRowAisleSplitCol } from '../../utils/roomLayoutConfig.js';

const namedCounts = { mot: 1, hai: 2, ba: 3, bon: 4, nam: 5, sau: 6, bay: 7, tam: 8 };
const clockToken = '(\\d{1,2})(?::(\\d{2})|\\s*(?:gio|h)(\\d{2})?)';
const clock = (hour, minute, suffix) => {
  const h = Number(hour), m = Number(minute || suffix || 0);
  return h < 24 && m < 60 ? h * 60 + m : null;
};
const displayClock = minutes => [Math.floor(minutes / 60), minutes % 60].map(n => String(n).padStart(2, '0')).join(':');
const eligibleCombo = item => item.category === 'COMBO' && (item.stock == null || item.stock > 0);
const comboLine = item => `${item.name}: ${formatVND(item.price)} · ${item.description || 'chưa có dữ liệu thành phần'}`;

function rangeOf(text) {
  const range = new RegExp(clockToken + '\\s*(?:den|toi|va|[-–])\\s*' + clockToken).exec(text);
  if (!range) return null;
  const minMinutes = clock(...range.slice(1, 4)), maxMinutes = clock(...range.slice(4, 7));
  return minMinutes != null && maxMinutes != null && minMinutes <= maxMinutes
    ? { type:'RANGE', minMinutes, maxMinutes, label:displayClock(minMinutes)+'–'+displayClock(maxMinutes) } : null;
}

function findSeatGroup(slot, party, tier, preference, allowNear, now) {
  const raw = slot.rawSeats || [];
  const byCode = new Map(raw.map(seat => [seat.seatNumber, seat]));
  const groups = findContiguousAvailableSeats(raw, party, now, tier);
  const rowMap = Map.groupBy(raw, seat => seat.row);
  const score = codes => {
    const first = byCode.get(codes[0]);
    const row = [...(rowMap.get(first.row) || [])].sort((a,b)=>a.col-b.col);
    const split = resolveRowAisleSplitCol(row);
    const cols = codes.map(code => byCode.get(code).col);
    const aisle = cols.includes(split) || cols.includes(split+1);
    const middle = Math.abs(cols.reduce((sum,col)=>sum+col,0)/cols.length-(split+.5));
    return {codes,aisle,middle};
  };
  const ranked = groups.map(score).sort((a,b) =>
    (preference==='aisle' ? Number(b.aisle)-Number(a.aisle) : 0) || a.middle-b.middle);
  if (ranked.length) return ranked[0];
  if (!allowNear || party!==2) return null;
  // Offer a nearby pair, explicitly distinguished from a contiguous block.
  for(const row of rowMap.values()){
    const inRow=row.filter(seat=>isSeatAvailableAt(seat,now)&&(!tier||seat.type===tier)).sort((a,b)=>a.col-b.col);
    const pair=inRow.slice(1).map((seat,i)=>[inRow[i],seat]).sort((a,b)=>(a[1].col-a[0].col)-(b[1].col-b[0].col))[0];
    if(pair && pair[1].col-pair[0].col<=3) return {...score(pair.map(seat=>seat.seatNumber)),near:true};
  }
  return null;
}

/** Resolve constrained customer queries against one session scope and verified inventory. */
export function resolveVisitQuery({message, parsed, previous, changes, context, now, semantic}) {
  const t=normalizeGenZVietnamese(message);
  const old=previous?.conditions?.consultation;
  const capabilities=/\b(?:giup (?:duoc )?(?:nhung )?gi|co the lam gi|what can you (?:do|help))\b/.test(t);
  const rating=t.match(/\b(t11|t13|t16|t18)\b/)?.[1]?.toUpperCase();
  const policy=rating && /\b(?:phan loai|quy dinh|age rating|age restriction)\b/.test(t);
  const snack=/\b(?:combo|bap|popcorn)\b/.test(t);
  const tickets=/\b(?:ve|tickets?|suat|showtimes?)\b/.test(t);
  const menu=snack&&!tickets&&/\b(?:thanh phan|gia|bao nhieu|price|ingredients)\b/.test(t);
  const maps=/\b(?:so do|goc nhin|seat map|seat view)\b/.test(t)&&/\b(?:ghe|seats?|2d|3d)\b/.test(t);
  const range=rangeOf(t);
  const endText=t.match(new RegExp('(?:ket thuc|xong|ends?|finish(?:es)?)\\s+(?:(?:thi|van|phai|can|must|still)\\s+)*(?:truoc|before)\\s*'+clockToken));
  const fromText=t.match(new RegExp('(?:ranh\\s+)?(?:tu|from)\\s*'+clockToken));
  const endBefore=endText ? clock(...endText.slice(1,4)) : null;
  const dubbed=/\b(?:long tieng|dubbed)\b/.test(t);
  const genre=canonicalGenres(t.replace(/\b(?:hai|two)\s+(?:nguoi|ve|ghe|cho|nuoc|khach|people|tickets?|seats?|drinks?)\b/g,''));
  const date=changes.date || parsed.dateFilter || (fromText && /^mai\b/.test(t) ? parseVietnameseDateFromText('ngày mai',now) : null);
  const aisle=/\b(?:loi di|aisle)\b/.test(t) && /\b(?:canh|sat|next to|near)\b/.test(t);
  const total=t.match(/\b(?:tong cong|tong so|total of|in total)\s+(\d+|mot|hai|ba|bon|nam|sau|bay|tam)\s+(?:nguoi|khach|people|guests)\b/);
  const party=total ? Number(total[1])||namedCounts[total[1]] : changes.party;
  const age=changes.childAge;
  const combos=(context.concessions || []).filter(eligibleCombo).sort((a,b)=>a.price-b.price);
  const simple=(reply,intent=INTENTS.GENERAL_CHAT)=>({reply,intent});
  if(capabilities) return simple('Chào bạn! Mình có thể giúp bạn chọn phim hợp độ tuổi, xem lịch chiếu, giải thích các loại phòng, kiểm tra ghế và góc nhìn 3D, tính giá vé và combo, hoặc hướng dẫn đặt vé. Bạn muốn bắt đầu từ đâu?');
  if(policy){
    const minimum=Number(rating.slice(1));
    const eligible=Number.isInteger(age)&&allowedRatings(age).includes(rating);
    return simple(`${rating} là phân loại dành cho người từ đủ ${minimum} tuổi. ${Number.isInteger(age) ? eligible ? `Khán giả ${age} tuổi đáp ứng mức phân loại này.` : `Trẻ ${age} tuổi chưa đủ tuổi xem phim phân loại ${rating}, kể cả khi đi cùng người lớn.` : ''}`);
  }
  const itemDetails=/\b(?:vi man|bap man|salty|salted)\b/.test(t);
  const drinkCount=t.match(/\b(\d+|mot|hai|ba|bon)\s*(?:ly |chai |lon )?(?:nuoc|drinks?)\b/);
  const menuCap=changes.budget || parsed.budgetPlan?.budget;
  if(menu){
    const items=menuCap ? combos.filter(item=>item.price<=menuCap) : combos;
    const verified=items.filter(item=>{
      const details=normalizeGenZVietnamese(item.description);
      const quantity=drinkCount ? Number(drinkCount[1])||namedCounts[drinkCount[1]] : null;
      return (!itemDetails||/\b(?:man|salty|salted)\b/.test(details))&&(!quantity||new RegExp('\\b'+quantity+'\\s*(?:ly |chai |lon )?(?:nuoc|drinks?)\\b').test(details));
    });
    return simple((verified.length ? 'Combo khớp yêu cầu:\n'+verified.map(comboLine).join('\n') :
      'Mình chưa xác minh được combo nào khớp đủ thành phần bạn yêu cầu. '+(items.length?'Các lựa chọn có giá đã xác minh:\n'+items.map(comboLine).join('\n'):'Hiện chưa có lựa chọn còn bán trong mức giá này.')),INTENTS.CONCESSION_COMBO);
  }
  const opensScope=Boolean(range||endBefore!=null||dubbed||(genre.length&&(date||age!=null)));
  if(!opensScope && !(old&&(tickets||snack||maps||/(?:doi|thay|instead)\b/.test(t)))) return null;

  const scope={...(old||{})};
  if(date?.dateKey)scope.date=date;
  const explicitFormat=t.match(/\b(?:chi|sang|dinh dang|phim|only|in)\s+(2d|3d)\b/)?.[1]?.toUpperCase();
  const temporal=range||(endText ? null : parsed.timeFilter);
  if(temporal)scope.time=temporal;
  else if(fromText){
    const minMinutes=clock(...fromText.slice(1,4));
    if(minMinutes!=null)scope.time={type:'AFTER',minMinutes,maxMinutes:1439,label:'từ '+displayClock(minMinutes)};
  }
  if(endBefore!=null)scope.endBefore=endBefore;
  if(genre.length&&(!old||/\b(?:the loai|phim|genre|movie|film)\b/.test(t)))scope.genres=genre;
  if(dubbed)scope.dubbed=true;
  if(age!=null)scope.age=age;
  if(Object.hasOwn(changes,'childAge')&&age===null)delete scope.age;
  if(party)scope.party=party;
  if(menuCap)scope.budget=menuCap;
  if(changes.tier?.value||parsed.seatType)scope.tier=changes.tier?.value||parsed.seatType;
  if(aisle)scope.seatPreference='aisle';
  if(parsed.matchedMovie)scope.movieId=String(parsed.matchedMovie._id);
  if(parsed.cinemaLocation)scope.cinema=parsed.cinemaLocation;
  const requestedFormat=explicitFormat || (!maps ? parsed.format : null) || scope.format;
  const filters={dateFilter:scope.date,timeFilter:scope.time,cinemaLocation:scope.cinema};
  const slots=context.movies.flatMap(movie=>{
    if(scope.movieId&&String(movie._id)!==scope.movieId) return [];
    if(scope.genres?.length&&!canonicalGenres(movie.genre).some(genre=>scope.genres.includes(genre)))return [];
    if(!moviePermittedForAge(movie,scope.age))return [];
    if(scope.dubbed&&!/\b(?:long tieng|dubbed)\b/.test(normalizeGenZVietnamese(movie.language)))return [];
    return filterShowtimesByEntities(movie.showtimes,filters).filter(slot=>{
      if(!slot.bookingLink)return false;
      if(scope.endBefore!=null&&(!Number.isFinite(slot.endMinutes)||slot.endMinutes>=scope.endBefore))return false;
      return true;
    }).map(slot=>({movie,slot}));
  }).sort((a,b)=>a.slot.startTime.localeCompare(b.slot.startTime));
  const matchesFormat=(slot,format)=>!format||slot.format===format;
  const matching=slots.filter(({slot})=>matchesFormat(slot,requestedFormat));
  const conditionalFormat=explicitFormat&&/\b(?:neu co|if available)\b/.test(t);
  const formatUnavailable=conditionalFormat&&!matching.length;
  if(!formatUnavailable)scope.format=requestedFormat;
  const formatBackup=formatUnavailable?slots.filter(({slot})=>matchesFormat(slot,scope.format||(/\b2d\b/.test(t)?'2D':null))):[];
  const selected=matching.find(({slot})=>slot.showtimeId===scope.showtimeId);
  const changedSlotConstraints = Boolean((date?.dateKey && date.dateKey!==old?.date?.dateKey) ||
    (parsed.matchedMovie && scope.movieId!==old?.movieId) || (explicitFormat && scope.format!==old?.format) ||
    ((temporal || fromText) && scope.time?.label!==old?.time?.label));
  const pinned = Boolean(scope.showtimeId && !changedSlotConstraints);
  const queryQuote=snack&&(tickets||scope.budget)&&!maps && (semantic?.intents?.includes(INTENTS.BUDGET_PLANNER) || /\b(?:tien|gia|ngan sach|toi da|re nhat|vuot|cost|budget|total)\b/.test(t));
  const cards=pairs=>pairs.slice(0,8).map(({movie,slot})=>buildSafeMovieCard(slot,movie,now)).filter(Boolean);
  const result=(reply,intent=INTENTS.SHOWTIME_SEARCH,choices=[],suggestion=null)=>({
    reply,intent,scope, movieCard:choices.length===1?cards(choices)[0]:null,movieCards:cards(choices),
    ...(suggestion ? {seatSuggestion:{showtimeId:choices[0].slot.showtimeId,codes:suggestion.codes}} : {}),
  });
  const description=[scope.date?.label,scope.time?.label,scope.genres?.join('/'),scope.format,scope.dubbed?'lồng tiếng':null,
    scope.endBefore!=null?'kết thúc trước '+displayClock(scope.endBefore):null].filter(Boolean).join(' · ');
  const noMatch='Chưa có suất mở bán đáp ứng đồng thời các điều kiện'+(description?' ('+description+')':'')+'.';
  if(formatUnavailable){
    return result('Chưa có suất chiếu phim '+explicitFormat+' phù hợp. '+(maps&&formatBackup.length
      ? 'Bạn có thể chọn một suất 2D bên dưới để xem sơ đồ và bấm **Xem góc nhìn 3D** sau khi chọn vị trí xem. Góc nhìn phòng 3D là mô phỏng, độc lập với định dạng phim.'
      : 'Khi có suất, mở sơ đồ 2D của suất đó để xem tùy chọn góc nhìn 3D. Chưa thay đổi phương án.'), maps?INTENTS.SEAT_AVAILABILITY:INTENTS.SHOWTIME_SEARCH,formatBackup);
  }
  if(queryQuote){
    const qty=scope.party;
    const explicitTier=scope.tier||'STANDARD';
    if(!qty)return result('Bạn muốn mình báo giá cho bao nhiêu người?',INTENTS.TICKET_PRICE);
    const buildProposals=pairs=>pairs.flatMap(pair=>{
      const quote=calculateTicketQuote(pair.slot,qty,explicitTier);
      const seats=findSeatGroup(pair.slot,qty,explicitTier,scope.seatPreference,false,now);
      return quote.hasValidPrice&&seats?[{...pair,quote,seats}]:[];
    }).sort((a,b)=>a.quote.totalPrice-b.quote.totalPrice);
    const mayOfferAnother=/\b(?:neu|if)\b.*\b(?:gio khac|suat khac|another time|another showtime)\b/.test(t);
    const proposals=buildProposals(pinned?(selected?[selected]:[]):matching);
    const preferred=proposals[0] || (pinned&&mayOfferAnother ? buildProposals(matching.filter(pair=>pair!==selected))[0] : null);
    const alternative=Boolean(pinned&&preferred&&scope.showtimeId!==preferred.slot.showtimeId);
    const conditional=/\b(?:vuot|over|exceeds?)\b/.test(t);
    if(!preferred){
      const stock=combos.length?'Giá combo riêng: '+combos.map(comboLine).join('; ')+'.':'Chưa có giá combo còn bán.';
      return result(noMatch+' Chưa có giá vé và tổng cho suất phù hợp. '+stock+
        (conditional?' Chưa thể xác định phương án ban đầu có vượt mức tiền để đổi sang combo nhỏ hơn.':''),INTENTS.TICKET_PRICE);
    }
    const list=combos.filter(item=>!itemDetails||/\b(?:man|salted|salty)\b/.test(normalizeGenZVietnamese(item.description)));
    const amount=preferred.quote.totalPrice;
    const opts=(list.length?list:conditional?combos:[]).map(item=>({item,total:amount+item.price}));
    if(conditional || !opts.length) return result('Vé: '+formatVND(amount)+'. '+(!opts.length?'Chưa xác minh được combo theo thành phần đã yêu cầu. ' : '')+
      opts.map(({item,total})=>comboLine(item)+' → '+formatVND(total)+(scope.budget&&total>scope.budget?' (vượt mức đã nêu)':'')).join('\n')+
      (conditional?'\nBạn có thể xác nhận phương án sau khi xem giá.':''),INTENTS.TICKET_PRICE,[preferred],preferred.seats);
    const option=opts.find(item=>!scope.budget||item.total<=scope.budget);
    if(!option)return result('Phương án thấp nhất đã xác minh '+formatVND(opts[0].total)+' vượt ngân sách '+formatVND(scope.budget)+'.',INTENTS.TICKET_PRICE);
    if(!alternative)scope.showtimeId=preferred.slot.showtimeId;
    return result((alternative ? 'Suất cũ chưa đáp ứng. Bạn có thể cân nhắc phương án khác sau đây. ' : '')+`${preferred.movie.title} · ${preferred.slot.time} (${preferred.slot.date}) · ${preferred.slot.roomName}\n${qty} vé: ${formatVND(amount)}; ${comboLine(option.item)}. **Tổng: ${formatVND(option.total)}**.${preferred.seats.aisle&&aisle?' Ghế cạnh lối đi: '+preferred.seats.codes.join(', ')+'.':''} Chỉ báo giá tham khảo.`,INTENTS.TICKET_PRICE,[preferred],preferred.seats);
  }
  if(maps){
    if(pinned&&!selected)return result('Suất bạn hỏi không còn đủ điều kiện mở sơ đồ. Bạn có muốn xem suất khác không?',INTENTS.SEAT_AVAILABILITY);
    if(!matching.length)return result(noMatch+' Chưa có suất phù hợp để mở sơ đồ. Khi chọn được suất, mở sơ đồ 2D và dùng nút **Xem góc nhìn 3D**.',INTENTS.SEAT_AVAILABILITY);
    if(!scope.party)return result('Bạn có thể mở sơ đồ 2D và xem góc nhìn 3D bên dưới. Nếu muốn mình gợi ý ghế, bạn đi bao nhiêu người?',INTENTS.SEAT_AVAILABILITY,selected?[selected]:matching);
    const count=scope.party;
    const near=/\b(?:gan nhau|nearby)\b/.test(t);
    const candidates=(selected?[selected]:matching).map(pair=>({...pair,group:findSeatGroup(pair.slot,count,scope.tier||'STANDARD',scope.seatPreference,near,now)}));
    const best=candidates.find(pair=>pair.group);
    if(!best)return result('Suất trong phạm vi yêu cầu hiện chưa xác nhận được cụm ghế phù hợp. Bạn có thể xem sơ đồ 2D bên dưới.',INTENTS.SEAT_AVAILABILITY,candidates);
    return result(`${best.movie.title} lúc ${best.slot.time} (${best.slot.date}) · ${best.slot.roomName}: ${best.group.codes.join(', ')} ${best.group.near?'gần nhau, không phải cụm liền kề':'cùng hàng và không cắt lối đi'}${best.group.aisle?' · cạnh lối đi':''}. Xem sơ đồ 2D bên dưới hoặc dùng nút **Xem góc nhìn 3D**. Ghế chỉ được gợi ý.`,INTENTS.SEAT_AVAILABILITY,[best],best.group);
  }
  if(!matching.length)return result(noMatch+(scope.genres?.length?' Bạn có muốn nới thể loại hoặc đổi giờ không?':''));
  return result(matching.map(({movie,slot})=>`**${movie.title}** (${movie.verifiedAgeRating||'chưa rõ phân loại'}) · ${slot.time} ${slot.date} · ${slot.roomName} · ${slot.roomTypeLabel||slot.format} · ${movie.verifiedDuration ? movie.verifiedDuration+' phút · ' : ''}${slot.priceFormatted}`).join('\n'),INTENTS.SHOWTIME_SEARCH,matching);
}
