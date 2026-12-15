import { INTENTS, normalizeGenZVietnamese, pairedSeatCount, removeVietnameseTones } from './intentService.js';
import { getVNDateParts, parseVietnameseDateFromText } from './timezoneUtils.js';
import { namedChildAge, readVisitTurnFacts } from './visitTurnFacts.js';

const ageMinimums = { P: 0, T11: 11, T13: 13, T16: 16, T18: 18 };
export const allowedRatings = age => Number.isInteger(age)
  ? Object.keys(ageMinimums).filter(rating => age >= ageMinimums[rating]) : null;

export function moviePermittedForAge(movie, age) {
  if (!Number.isInteger(age)) return true;
  const rating = movie.verifiedAgeRating === undefined ? movie.ageRating : movie.verifiedAgeRating;
  return allowedRatings(age).includes(String(rating).toUpperCase());
}

// Public classifications in Circular 05/2023/TT-BVHTTDL, independent of the catalogue's labels.
export function publicFamilyRatingGuidance(message) {
  const rating=removeVietnameseTones(message).match(/\b(?:phan loai|nhan|xep loai)\s+([pk])\b/)?.[1];
  if (rating === 'k') return 'Với nhãn K, khán giả dưới 13 tuổi cần xem cùng cha, mẹ hoặc người giám hộ.';
  if (rating === 'p') return 'Phim phân loại P được phép phổ biến cho khán giả ở mọi độ tuổi.';
  return null;
}

const numbers = { mot: 1, hai: 2, ba: 3, bon: 4, tu: 4, nam: 5, sau: 6, bay: 7, tam: 8,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8 };
const quantity = '(?:[1-8]|' + Object.keys(numbers).join('|') + ')';
// Unaccented "tu ghe" usually introduces a seat reference, not a count.
const seatQuantity = '(?:[1-8]|' + Object.keys(numbers).filter(word=>word!=='tu').join('|') + ')';
const asCount = value => numbers[value] || Number(value);
const editQuantity = '(?:[1-9]\\d?|'+Object.keys(numbers).join('|')+')';
const partyUnit = '(?:nguoi|khach|dua|ban|ve|dong nghiep|people|person|friends?|guests?|tickets?|colleagues?)';
const partyAction = new RegExp('\\b(bot|bo|giam|them|add|remove|drop|subtract)\\s+'+
  '(?:(?:dung|just|exactly|another)\\s+)?('+editQuantity+')\\s+'+partyUnit+'\\b(?!\\s+(?:ngot|nuoc|bap|combo)\\b)');
const partyDeparture = new RegExp('\\b('+editQuantity+')\\s+'+partyUnit+
  '\\s+(?:(?:trong nhom|cua nhom|of us|in the group|vua|bao)\\s+)*(?:khong di duoc|khong den duoc|bao ban|ban roi|rut(?: lui)?|can(?:not|[’\']t) (?:come|make it)|dropped out|backed out)\\b');
const partyArrival = new RegExp('\\b('+editQuantity+')\\s+'+partyUnit+
  '\\s+(?:nhap hoi|tham gia|di cung|are joining|will join|joined)\\b');
const partyNegation = /\b(?:khong(?: muon| can| duoc| phai)?|dung|chua(?: can)?|do not|don[’']t|not|never|without)\s*(?:(?:tu|tu dong|really|actually)\s+)*$/;
const partyCondition = /\b(?:neu|mien la|chi khi|gia su|if|unless|provided(?: that)?|only if|as long as)\b/;

export function readVisitPartyRevision(message) {
  const text = normalizeGenZVietnamese(message);
  let condition = false;
  let revision;
  const clauses = text.split(/([,;!?]|\.\s+|\b(?:nhung|tuy nhien|but|instead)\b|\bma(?=\s+(?:hay |chi )?(?:them|bo|bot|giam)\b))/);
  for (let index=0; index<clauses.length; index+=2) {
    const clause = clauses[index];
    if (index>0 && clauses[index-1]!==',') condition=false;
    if (!clause.trim()) continue;
    const action = partyAction.exec(clause);
    const departure = partyDeparture.exec(clause);
    const arrival = partyArrival.exec(clause);
    const explicitKeep = /\b(?:giu nguyen (?:so (?:nguoi|khach|ve)|quan so|so luong ve)|keep (?:the )?(?:same party size|headcount|number of tickets)|same headcount|(?:khong|dung|chua) cat (?:ve|suat))\b/.test(clause);
    if (action || departure || arrival || explicitKeep) {
      if (explicitKeep || action && partyNegation.test(clause.slice(0,action.index))) {
        revision = {type:'keep'};
      } else if (condition || partyCondition.test(clause)) {
        revision = {type:'conditional'};
      } else if (action) {
        revision = {type:'delta',value:(['them','add'].includes(action[1]) ? 1 : -1)*asCount(action[2])};
      } else {
        revision = {type:'delta',value:arrival ? asCount(arrival[1]) : -asCount(departure[1])};
      }
    }
    condition = partyCondition.test(clause);
  }
  return revision;
}
const units = { ...numbers, chin: 9, lam: 5, nine: 9 };
const englishTens = { twenty:20, thirty:30, forty:40, fifty:50, sixty:60, seventy:70, eighty:80, ninety:90 };
const viUnit = 'mot|hai|ba|bon|tu|nam|lam|sau|bay|tam|chin';
const viTens = '(?:(?:'+viUnit+')\\s+)?muoi(?:\\s+(?:'+viUnit+'))?';
const viCount = '(?:(?:'+viUnit+')\\s+tram(?:\\s+(?:(?:le|linh)\\s+)?(?:'+viTens+'|'+viUnit+'))?|'+viTens+')';
const enCount = '(?:(?:one|two|three|four|five|six|seven|eight|nine)\\s+hundred(?:\\s+and)?(?:\\s+(?:'+Object.keys(englishTens).join('|')+')(?:[ -](?:one|two|three|four|five|six|seven|eight|nine))?)?|'+
  '(?:'+Object.keys(englishTens).join('|')+')(?:[ -](?:one|two|three|four|five|six|seven|eight|nine))?)';
const groupQuantity = new RegExp('\\b(\\d+|'+viCount+'|'+enCount+')\\s+(?:(?:adjacent|contiguous|standard|vip)\\s+)*(ghe|ve|cho ngoi|nguoi|khach|seats?|tickets?|people|guests?)\\b','g');

export function readLargeVisitGroup(message) {
  const text = normalizeGenZVietnamese(message);
  const matches = [...text.matchAll(groupQuantity)].filter(match =>
    !/\b(?:con|het|da ban)\s*$/.test(text.slice(0,match.index)) ||
    /\b(?:nhom|chung toi|we are|we have)\b/.test(text));
  const match = matches.at(-1);
  if (!match) return null;
  const words = match[1].split(/[ -]/);
  const hundred = words.indexOf(words.includes('tram') ? 'tram' : 'hundred');
  const tens = words.indexOf('muoi');
  const englishTen = words.find(word => englishTens[word]);
  const last = units[words.at(-1)] || 0;
  const count = /^\d+$/.test(match[1]) ? Number(match[1]) :
    (hundred>=0 ? (units[words[hundred-1]]||0)*100 : 0) +
    (tens>=0 ? (units[words[tens-1]]||1)*10+(tens<words.length-1 ? last : 0) :
      (englishTens[englishTen]||0)+(hundred>=0 && hundred===words.length-1 ? 0 : last));
  return Number.isSafeInteger(count) && count>8 ? count : null;
}

const kin = '(?:anh em|chi em|em be|dua em|dua tre|chau|con|em|ban|dong nghiep|nguoi nha|siblings?|children|kids?|friends?|colleagues?)';

export function readVisitLanguage(message, nowDate = new Date()) {
  const text = normalizeGenZVietnamese(message);
  const dateOnlyRevision = /(?<!\p{L})(?:đổi|dời|chuyển|lùi)\s+(?:lịch\s+)?sang\s+(?:ngày\s+)?mai\s*[.!?]*$/iu.test(message);
  const relationship = new RegExp('\\b(?:minh|toi|i)\\s+(?:dan|dua|ru|di cung|di voi|am bringing|will bring|am taking|with)\\s+(' +
    quantity + ')\\s+(?:(?:of my|my)\\s+)?' + kin + '\\b').exec(text);
  const collective = new RegExp('(?:^|[,.;!?]\\s*|\\b(?:ca|chung minh|chung toi)\\s+)(' +
    quantity + ')\\s+(?:anh em|chi em|of us)\\b').exec(text);
  const seatCount = new RegExp('\\b(' + seatQuantity +
    ')\\s+(?:(?:adjacent|nearby|contiguous|standard|vip|imax(?: laser)?|dolby(?: atmos)?|gold class)\\s+)*(?:ghe|ve|seats?|tickets?)\\b').exec(text);
  const statedParty = new RegExp('(?:^\\s*(?:thoi\\s+)?|[,;!?]\\s*|\\.\\s+|\\b(?:nhom(?: minh)?(?: co)?|cho|di|tong cong|tong so|con|chi con|con lai|for)\\s+(?:la\\s+)?)(' +
    quantity + ')\\s+(?:nguoi|khach|dua|people|guests)\\b').exec(text);
  const reducedGroup = new RegExp('\\bnhom(?: minh)? giam tu '+quantity+' xuong ('+quantity+')\\b').exec(text);
  const speakerAndFriends = new RegExp('\\b(?:minh|toi|tui|em|i|me) (?:va|voi|cung|and|plus) ('+
    quantity+') (?:nguoi )?'+kin+'\\b').exec(text);
  const companions = relationship || speakerAndFriends;
  const total = companions ? asCount(companions[1]) + 1 : collective ? asCount(collective[1]) :
    reducedGroup ? asCount(reducedGroup[1]) : statedParty ? asCount(statedParty[1]) :
      seatCount ? asCount(seatCount[1]) : pairedSeatCount(text);
  const ages = [...text.matchAll(/\b(\d{1,2}(?:\s*(?:,|va|and|&)\s*\d{1,2})*)(?:\s+|-)(?:tuoi|years?[- ]old)\b/g)]
    .flatMap(match => match[1].match(/\d+/g).map(Number)).filter(age => age <= 17);
  const namedAge=namedChildAge(text);
  if (namedAge!=null && !ages.includes(namedAge)) ages.push(namedAge);
  const relativeTomorrow = /(?:^|[,.;!?]\s*)mai\s+(?:(?:(?:minh|toi|tui|chung minh)\s+)?ranh\s+)?(?:(?:tam|khoang|quanh|luc|vao|do)\s+)?(?:\d{1,2}(?::\d{2}|\s*(?:gio|h)\b)|(?:sang|trua|chieu|toi|(?:bo )?phim|rap|lich chieu|suat chieu)\b|(?:muon|dinh|tinh|se)\s+(?:di\s+)?xem\s+(?!suat\b)\S)/.test(text);
  const tomorrowWithClock = /\bmai\s+(?:sau|truoc|tu|tam|khoang|luc|vao)\s+\d{1,2}(?::\d{2}|\s*(?:gio|h)\b)/.test(text) &&
    !/\b(?:phim|film|movie|ten)\s+(?:la\s+)?['"“]?mai\b/.test(text);
  const tomorrowInPlan = /^mai\b/.test(text) && /\b(?:suat|ghe|ve|rap|dolby|imax|gold class)\b/.test(text)
    && /\b(?:coi|xem|dat|dua|dan|ru|mua)\b/.test(text);
  const scheduleTomorrow = /\b(?:lich|suat)\s+(?:(?:vao|ngay)\s+)?mai\b|\b(?:lich|suat)\s+chieu\s+(?:vao|ngay)\s+mai\b/.test(text);
  const calendarReference = scheduleTomorrow ||
    /\b(?:lich|suat)\s+chieu\s+mai\b/.test(text) && /\b\d{1,2}\s*(?:h|gio|:)\b/.test(text);
  const asksTomorrow = /(?:^|[,.!?]\s*)mai\s+co\s+(?:(?:bo )?phim|bo nao|suat)\b/.test(text);
  const date = relativeTomorrow || tomorrowWithClock || tomorrowInPlan || dateOnlyRevision || calendarReference || asksTomorrow
    ? parseVietnameseDateFromText('ngày mai', nowDate) : null;
  const clock = /\b(?:(tam|khoang|quanh|around|about)\s+)?(\d{1,2})(?::(\d{2})|\s*(?:gio|h)\s*(\d{2})?|(?=\s*(?:am|pm)\b))\s*(sang|trua|chieu|toi|dem|am|pm)?\b/.exec(text);
  let time = null;
  let clockMinutes = null;
  if (clock && (clock[3] || clock[5] || Number(clock[2]) > 12)) {
    const hour = Number(clock[2]);
    const minute = Number(clock[3] || clock[4] || 0);
    const period = clock[5];
    const pm = ['trua', 'chieu', 'toi', 'dem', 'pm'].includes(period);
    const localHour = hour <= 12 && period ? hour % 12 + (pm ? 12 : 0) : hour;
    if (hour <= 23 && minute <= 59) {
      clockMinutes = localHour * 60 + minute;
      time = makeTime(clockMinutes, Boolean(clock[1]));
    }
  }
  return { party: total > 0 && total <= 8 ? total : undefined, childAges: ages.length ? ages : undefined,
    date, time, clockMinutes, relativeTomorrow: relativeTomorrow || tomorrowWithClock || calendarReference, dateOnlyRevision };
}

function makeTime(minutes, approximate) {
  const clock = [Math.floor(minutes / 60), minutes % 60].map(n => String(n).padStart(2, '0')).join(':');
  return approximate
    ? { type: 'PERIOD', minMinutes: Math.max(0, minutes - 30), maxMinutes: Math.min(1439, minutes + 30),
      label: `khoảng ${clock}`, labelEn: `around ${clock}` }
    : { type: 'EXACT', exactTime: clock, minMinutes: minutes, maxMinutes: minutes, label: clock, labelEn: clock };
}

function dateFromOffset(offset, nowDate) {
  const labels = ['hôm nay', 'ngày mai', 'ngày kia'];
  if (labels[offset]) return parseVietnameseDateFromText(labels[offset], nowDate);
  const date = getVNDateParts(new Date(nowDate.getTime() + offset * 86400000));
  return date ? parseVietnameseDateFromText(date.displayDate, nowDate) : null;
}

export function readVisitChanges({ message, parsed, parse, semantic, visit, intent, nowDate = new Date() }) {
  const text = normalizeGenZVietnamese(message);
  const plan = semantic?.evidence || {};
  const previousParty = visit?.conditions?.party ?? visit?.party;
  const active = Boolean(previousParty || visit?.plan || visit?.movieId);
  const budgetTurn = intent === INTENTS.BUDGET_PLANNER;
  const edit = active ? readVisitRevision(text) : null;
  const hasExplicitEdit = semantic?.operation === 'revise' || budgetTurn || Boolean(edit);
  const changes = {};
  const countedTurn = readVisitTurnFacts(message);
  const language = readVisitLanguage(message, nowDate);
  const facts = semantic?.visitFacts || {};
  const ageText = removeVietnameseTones(plan.age || message);
  const ages = [...ageText.matchAll(/\b(\d{1,2})(?:\s+|-)(?:tuoi|years?[- ]old)\b/g)]
    .map(match => Number(match[1])).filter(age => age <= 17);
  const childAges = [...new Set([...(language.childAges || []), ...(facts.childAges || []), ...ages])].sort((a, b) => a - b);
  if (childAges.length) {
    changes.childAges = childAges;
    changes.childAge = childAges[0];
  }
  const countClause = text.split(/[,;.!?]/).reverse().find(part =>
    /\b(?:con|chi con|chi|now|remaining|down to|only)\s+(?:la\s+)?\d+\s+(?:nguoi|khach|dua|ve|people|guests|of us)\b/.test(part));
  const counted = countClause ? parse(countClause).budgetPlan.headcount : null;
  const revisedTotal = previousParty && new RegExp('\\b(?:con(?: lai)?|xuong)\\s+(' + quantity +
    ')(?:\\s+(?:nguoi|khach|dua)\\b|\\s*(?:thoi\\b|[,.!?]|$))').exec(text);
  const evidenceCount = plan.party ? parse(plan.party).budgetPlan.headcount : null;
  const partyRevision = readVisitPartyRevision(message);
  if (!partyRevision && countedTurn.delta!=null && previousParty && previousParty+countedTurn.delta>0 && previousParty+countedTurn.delta<=8) {
    changes.party=previousParty+countedTurn.delta;
  } else if (!partyRevision && countedTurn.party) {
    changes.party=countedTurn.party;
  } else if (edit?.party !== undefined) {
    changes.party = edit.party;
  } else if (revisedTotal) {
    changes.party = asCount(revisedTotal[1]);
  } else if (partyRevision) {
    const count = partyRevision.type === 'delta' && previousParty && previousParty + partyRevision.value;
    if (Number.isSafeInteger(count) && count >= 1 && count <= 8) changes.party = count;
  } else if (countedTurn.statedTierCount && !countedTurn.tierDelta && (budgetTurn || intent===INTENTS.TICKET_PRICE)) {
    changes.party = countedTurn.statedTierCount;
  } else if (language.party) {
    changes.party = language.party;
  } else if (facts.partyTotal) {
    changes.party = facts.partyTotal;
  } else if (counted || evidenceCount || (!previousParty && parsed.ticketQuantity)) {
    const relative = !counted && evidenceCount && previousParty && ['add', 'remove'].includes(semantic?.partyChange);
    const count = relative ? previousParty + (semantic.partyChange === 'add' ? evidenceCount : -evidenceCount) :
      counted || evidenceCount || parsed.ticketQuantity;
    if (Number.isInteger(count) && count > 0 && count <= 8) changes.party = count;
  } else if (budgetTurn && parsed.ticketQuantity) changes.party = parsed.ticketQuantity;
  // Large requests use the pending seat inventory path, outside normal quote limits.
  // A smaller count inferred by the interpreter must not change the active quote.
  if (changes.party && readLargeVisitGroup(message)) delete changes.party;
  if (parsed.requireContiguousSeats || plan.seats ||
      /\b(?:ghe lien(?: nhau| ke)?|(?:cung|lien) (?:mot )?hang|same row|sit together|seats? together)\b/.test(text)) {
    changes.adjacent = !/\b(?:khong can|khong nhat thiet|need not|no need|does not have to)\b/.test(text);
  }
  if (parsed.seatType && (hasExplicitEdit || plan.tier || (active && intent !== INTENTS.TICKET_PRICE))) {
    changes.tier = /\b(?:uu tien|prefer|preferably|ideally|if possible|neu co)\b/.test(text)
      ? { value: parsed.seatType, strength: 'preferred' } :
        { value: parsed.seatType, strength: semantic?.tierPriority || 'required' };
  }
  const comboContent = /\b(?:combo|bap nuoc|popcorn)\b/;
  if ((active || budgetTurn) && (comboContent.test(text) || edit?.comboQuantity !== undefined)) {
    const noCombo = text.split(/[,;.!?]/).some(clause =>
      /\b(?:khong (?:lay|can|mua|tinh|kem)|bo|without|skip|remove|no)\s+(?:(?:bat ky|any|the|phan)\s+)?(?:combo|bap nuoc|popcorn)\b/.test(clause) &&
      !/\b(?:khong|dung|do not|don[’']t)\s+bo\b/.test(clause));
    const keepsCombo = /\b(?:giu (?:nguyen )?combo|combo (?:giu nguyen|van vay)|(?:khong|dung) (?:them|bot|bo) (?:\S+ )?combo|keep (?:the )?(?:same )?combo)\b/.test(text);
    if (noCombo || !keepsCombo && semantic?.clear?.includes('combo')) changes.comboQuantity = 0;
    else if (!keepsCombo) {
      if (edit?.comboQuantity !== undefined) changes.comboQuantity = edit.comboQuantity;
      else if (budgetTurn || plan.combo || hasExplicitEdit) changes.comboQuantity = parsed.budgetPlan.comboQuantity || 1;
    }
  }
  for (const field of semantic?.clear || []) {
    if (field === 'age') {
      changes.childAge = null;
      changes.childAges = null;
    }
    if (field === 'seats') changes.adjacent = null;
    if (field === 'tier') changes.tier = null;
    if (field === 'date') changes.date = null;
    if (field === 'time') changes.time = null;
    if (field === 'budget') changes.budget = null;
    if (field === 'room') changes.room = null;
  }
  if (!Object.hasOwn(changes, 'date')) {
    const date = language.date || parsed.dateFilter || (facts.dayOffset !== undefined ? dateFromOffset(facts.dayOffset, nowDate) : null);
    if (date) changes.date = date;
  }
  if (!Object.hasOwn(changes, 'time')) {
    if (language.time) changes.time = language.time;
    else if (facts.clockMinutes !== undefined) changes.time = makeTime(facts.clockMinutes, facts.approximateTime);
    else if (parsed.timeFilter && !language.dateOnlyRevision) changes.time = parsed.timeFilter;
  }
  const capClause = text.split(/[,;!?]/).find(clause =>
    /\b(?:ngan sach|toi da|khong qua|khong vuot|duoi|budget|at most|under)\s+\d/.test(clause));
  const explicitCap = capClause && parse(capClause).budgetPlan.budget;
  if (explicitCap || parsed.budgetPlan.budget) changes.budget = explicitCap || parsed.budgetPlan.budget;
  if (!changes.budget) {
    const money = new RegExp('\\b(' + quantity + ')\\s+tram(?:\\s+(' + quantity + ')\\s+muoi)?\\s*(?:nghin|ngan)\\b').exec(text);
    if (money && /\b(?:quy|ngan sach|gop|toi da|budget|cap)\b/.test(text)) {
      changes.budget = (asCount(money[1])*100 + (money[2] ? asCount(money[2])*10 : 0))*1000;
    }
  }
  const perGuestFunding = /\b(?:moi (?:nguoi|khach|ban|dua)|each (?:person|of us))\s+(?:gop(?: dung)?|chi(?: toi da)?|tra|spends?|pays?|contributes?)\s+\b/;
  if (changes.budget && (countedTurn.perGuest || text.split(/[,;.!?]/).some(clause => perGuestFunding.test(clause) &&
    /\b(?:\d[\d.]*\s*(?:k|vnd|nghin|ngan|dong)|tram|trieu)\b/.test(clause)))) changes.budgetPerGuest = changes.budget;
  if (parsed.budgetPlan.roomType && (budgetTurn || hasExplicitEdit)) changes.room = parsed.budgetPlan.roomType;
  return changes;
}

// A short explicit edit is meaningful only against an existing visit. These
// are grammatical evidence checks for fallback, not guesses at the topic.
export function readVisitRevision(text) {
  const clauses = normalizeGenZVietnamese(text).split(/[,;!?]|\.\s+/);
  const replace = '(?:doi|chuyen|doi lai|sua|chinh|dat lai|change|switch|make it|set)';
  const party = new RegExp('(?:\\b(?:con(?: lai)?|xuong|now|only|down to)\\s+(?:la\\s+)?(' + editQuantity +
    ')\\s+(?:nguoi|khach|dua|people|guests|of us)\\b|\\b(?:there are|we are)\\s+(' + editQuantity + ')\\s+of us\\s+now\\b)');
  const combo = new RegExp('^\\s*(?:(?:minh|toi|just)\\s+)?' + replace +
    '\\s+(?:(?:thanh|sang|to)\\s+)?(' + editQuantity +
    ')\\s+(?:combos?\\b|(?:phan\\s+)?bap nuoc\\b|snack(?:-and-drink| and drink) portions?\\b)');
  const fields = {};
  let changesTime = false;
  const clockEdit = new RegExp('^\\s*' + replace + '\\s+(?:(?:sang|to)\\s+)?(?:(?:dung|exactly)\\s+)?(?:suat\\s+)?\\d{1,2}:\\d{2}\\b');
  for (const clause of clauses) {
    const partyChange = party.exec(clause);
    const comboChange = combo.exec(clause);
    if (partyChange && !partyCondition.test(clause) && !partyNegation.test(clause.slice(0,partyChange.index))) {
      fields.party = asCount(partyChange[1] || partyChange[2]);
    }
    if (comboChange) fields.comboQuantity = asCount(comboChange[1]);
    changesTime ||= clockEdit.test(clause);
  }
  if (Object.keys(fields).length) return { ...fields, intent: INTENTS.BUDGET_PLANNER };
  return changesTime ? { intent: INTENTS.SHOWTIME_SEARCH } : null;
}
