import { INTENTS, normalizeGenZVietnamese, pairedSeatCount, removeVietnameseTones } from './intentService.js';
import { getVNDateParts, parseVietnameseDateFromText } from './timezoneUtils.js';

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

const kin = '(?:anh em|chi em|em be|dua em|dua tre|chau|con|em|ban|siblings?|children|kids?|friends?)';

export function readVisitLanguage(message, nowDate = new Date()) {
  const text = normalizeGenZVietnamese(message);
  const dateOnlyRevision = /(?<!\p{L})(?:đổi|dời|chuyển|lùi)\s+(?:lịch\s+)?sang\s+(?:ngày\s+)?mai\s*[.!?]*$/iu.test(message);
  const relationship = new RegExp('\\b(?:minh|toi|i)\\s+(?:dan|dua|di cung|di voi|am bringing|will bring|am taking|with)\\s+(' +
    quantity + ')\\s+(?:(?:of my|my)\\s+)?' + kin + '\\b').exec(text);
  const collective = new RegExp('(?:^|[,.;!?]\\s*|\\b(?:ca|chung minh|chung toi)\\s+)(' +
    quantity + ')\\s+(?:anh em|chi em|of us)\\b').exec(text);
  const seatCount = new RegExp('\\b(' + seatQuantity +
    ')\\s+(?:(?:adjacent|nearby|contiguous|standard|vip)\\s+)*(?:ghe|ve|seats?|tickets?)\\b').exec(text);
  const statedParty = new RegExp('(?:^\\s*(?:thoi\\s+)?|[,;!?]\\s*|\\.\\s+|\\b(?:nhom(?: minh)?(?: co)?|cho|di|tong cong|tong so|con|chi con|con lai)\\s+(?:la\\s+)?)(' +
    quantity + ')\\s+(?:nguoi|khach|dua)\\b').exec(text);
  const reducedGroup = new RegExp('\\bnhom(?: minh)? giam tu '+quantity+' xuong ('+quantity+')\\b').exec(text);
  const speakerAndFriends = new RegExp('\\b(?:minh|toi|tui) va ('+quantity+') (?:nguoi )?ban\\b').exec(text);
  const companions = relationship || speakerAndFriends;
  const total = companions ? asCount(companions[1]) + 1 : collective ? asCount(collective[1]) :
    reducedGroup ? asCount(reducedGroup[1]) : statedParty ? asCount(statedParty[1]) :
      seatCount ? asCount(seatCount[1]) : pairedSeatCount(text);
  const ages = [...text.matchAll(/\b(\d{1,2}(?:\s*(?:,|va|and|&)\s*\d{1,2})*)(?:\s+|-)(?:tuoi|years?[- ]old)\b/g)]
    .flatMap(match => match[1].match(/\d+/g).map(Number)).filter(age => age <= 17);
  const relativeTomorrow = /(?:^|[,.;!?]\s*)mai\s+(?:(?:tam|khoang|luc|vao|do)\s+)?(?:\d{1,2}(?::\d{2}|\s*(?:gio|h)\b)|(?:sang|trua|chieu|toi|(?:bo )?phim|rap|lich chieu|suat chieu)\b|(?:muon|dinh|tinh|se)\s+(?:di\s+)?xem\s+(?!suat\b)\S)/.test(text);
  const calendarReference = /\b(?:lich(?: chieu)?|suat(?: chieu)?)\s+(?:vao )?mai\b/.test(text) &&
    /\b\d{1,2}\s*(?:h|gio|:)\b/.test(text);
  const date = relativeTomorrow || dateOnlyRevision || calendarReference ? parseVietnameseDateFromText('ngày mai', nowDate) : null;
  const clock = /\b(?:(tam|khoang|around|about)\s+)?(\d{1,2})(?::(\d{2})|\s*(?:gio|h)\s*(\d{2})?)\s*(sang|trua|chieu|toi|dem|am|pm)?\b/.exec(text);
  let time = null;
  if (clock && (clock[3] || clock[5] || Number(clock[2]) > 12)) {
    const hour = Number(clock[2]);
    const minute = Number(clock[3] || clock[4] || 0);
    const period = clock[5];
    const pm = ['trua', 'chieu', 'toi', 'dem', 'pm'].includes(period);
    const localHour = hour <= 12 && period ? hour % 12 + (pm ? 12 : 0) : hour;
    if (hour <= 23 && minute <= 59) time = makeTime(localHour * 60 + minute, Boolean(clock[1]));
  }
  return { party: total > 0 && total <= 8 ? total : undefined, childAges: ages.length ? ages : undefined,
    date, time, relativeTomorrow, dateOnlyRevision };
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
  const hasExplicitEdit = semantic?.operation === 'revise' || budgetTurn;
  const changes = {};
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
  const relativeParty = new RegExp('\\b(bot|giam|them)\\s+(' + quantity + ')\\s+(?:nguoi|khach|dua|ban)\\b').exec(text);
  if (revisedTotal || language.party) {
    changes.party = revisedTotal ? asCount(revisedTotal[1]) : language.party;
  } else if (relativeParty && previousParty) {
    const count = previousParty + (relativeParty[1] === 'them' ? 1 : -1) * asCount(relativeParty[2]);
    if (count >= 1 && count <= 8) changes.party = count;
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
      /\b(?:ghe lien(?: nhau| ke)?|cung (?:mot )?hang|same row|sit together|seats? together)\b/.test(text)) {
    changes.adjacent = !/\b(?:khong can|khong nhat thiet|need not|no need|does not have to)\b/.test(text);
  }
  if (parsed.seatType && (hasExplicitEdit || plan.tier || (active && intent !== INTENTS.TICKET_PRICE))) {
    changes.tier = /\b(?:uu tien|prefer|preferably|ideally|if possible|neu co)\b/.test(text)
      ? { value: parsed.seatType, strength: 'preferred' } :
        { value: parsed.seatType, strength: semantic?.tierPriority || 'required' };
  }
  const comboContent = /\b(?:combo|bap nuoc|popcorn)\b/;
  if ((active || budgetTurn) && comboContent.test(text)) {
    const noCombo = text.split(/[,;.!?]/).some(clause => comboContent.test(clause) &&
      /\b(?:khong (?:lay|can|mua|tinh|them|kem)|bo|without|skip|remove|no)\b/.test(clause));
    if (noCombo || semantic?.clear?.includes('combo')) changes.comboQuantity = 0;
    else if (budgetTurn || plan.combo || hasExplicitEdit) changes.comboQuantity = parsed.budgetPlan.comboQuantity || 1;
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
  if (parsed.budgetPlan.roomType && (budgetTurn || hasExplicitEdit)) changes.room = parsed.budgetPlan.roomType;
  return changes;
}
