import { normalizeGenZVietnamese } from './intentService.js';

const numberWords = {
  mot:1, hai:2, ba:3, bon:4, nam:5, sau:6, bay:7, tam:8, chin:9, muoi:10,
  one:1, two:2, three:3, four:4, five:5, six:6, seven:7, eight:8, nine:9, ten:10,
};
const count = '(\\d{1,2}|'+Object.keys(numberWords).join('|')+')';
const value = word => numberWords[word] ?? Number(word);
const valid = amount => Number.isInteger(amount) && amount>0 && amount<=8;
const personUnit = '(?:nguoi|khach|ve|guests?|people|tickets?)';
const tier = '(vip(?: prime)?|thuong|standard|regular)';
const tierKey = word => word.startsWith('vip')?'VIP':'STANDARD';

// Each count is scoped by its unit. The quantity attached to a tier in a
// scenario is never the number of people in the confirmed visit.
export function readVisitTurnFacts(message) {
  const text=normalizeGenZVietnamese(message);
  const explicitParty=new RegExp('\\b(?:la|tong cong|tat ca|we are|a total of)\\s+'+count+
    '\\s+(?:suat\\s+)?'+personUnit+'\\b').exec(text);
  const replacingPair=/\b(?:ca doi|ca hai|both) (?:rut|huy|khong di|cancelled|dropped out)\b|\b(?:rut|huy) ca doi\b/.test(text);
  const replacement=new RegExp('\\b(?:di thay|the|replace(?:s)?)\\s+'+count+'\\s+(?:cho|nguoi|ve|seat|person)\\b').exec(text);
  const total=explicitParty ? value(explicitParty[1]) : null;
  const delta=replacingPair && replacement ? value(replacement[1])-2 : null;
  const tiers={};
  const mentions=text.matchAll(new RegExp('\\b'+count+'\\s+(?:(?:ghe|ve|cho|seats?|tickets?)\\s+)?'+tier+'\\b','g'));
  for (const [,number,label] of mentions) {
    const key=tierKey(label), amount=value(number);
    tiers[key]=Object.hasOwn(tiers,key)?null:amount;
  }
  const reallocated=new RegExp('\\b(?:doi|chuyen|upgrade|move)\\s+'+count+
    '\\s+(?:trong|of)\\s+'+count+'\\s+(?:cho|ghe|ve|seats?)\\s+(?:sang|to)\\s+'+tier+'\\b').exec(text);
  if (reallocated) {
    const amount=value(reallocated[1]), total=value(reallocated[2]);
    const target=tierKey(reallocated[3]), other=target==='VIP'?'STANDARD':'VIP';
    if (valid(total) && valid(amount) && valid(total-amount) &&
        (!Object.hasOwn(tiers,other)||tiers[other]===total-amount)) {
      tiers[target]=amount;
      tiers[other]=total-amount;
    }
  }
  const mixedTiers=Object.keys(tiers).length===2 && Object.values(tiers).every(valid)?tiers:null;
  const tierEdit=new RegExp('\\b(them|bot|giam|add|remove)\\s+(?:(?:dung|exactly|just)\\s+)?'+count+
    '\\s+(?:(?:ghe|ve|cho|seats?|tickets?)\\s+)?'+tier+'\\b').exec(text);
  const editAllowed=tierEdit && !/\b(?:khong|chua|dung|do not|don.t)\s*$/.test(text.slice(0,tierEdit.index));
  const statedTierCount=!tierEdit && Object.keys(tiers).length===1 ? Object.values(tiers)[0] : null;
  const tierDelta=editAllowed && valid(value(tierEdit[2])) ? {
    tier:tierKey(tierEdit[3]),
    quantity:value(tierEdit[2])*(['them','add'].includes(tierEdit[1])?1:-1),
  } : null;
  const allTier=new RegExp('\\b(?:ca nhom|ca '+count+'|tat ca|all(?: '+count+')?)\\s+(?:(?:ngoi|lay|chon|(?:ghe|ve|seats?)|sit|choose|(?:doi|chuyen) sang|switch to)\\s+)*'+tier+'\\b').exec(text);
  const ticketsOnly=/\b(?:khong (?:lay |tinh |mua )?(?:bap nuoc|do an)|chi (?:danh |tinh )?tien ve|(?:no|without) (?:snacks|food|concessions)|tickets? only)\b/.test(text);
  const perGuest=/\b(?:moi (?:nguoi|khach|ban|dua)|each (?:person|guest))\s+(?:bo rieng|dong|gop|contributes?|pays?|spends?)\b/.test(text);
  return {party:valid(total)?total:null,statedTierCount:valid(statedTierCount)?statedTierCount:null,
    delta,mixedTiers,tierDelta,allTier:allTier ? tierKey(allTier.at(-1)) : null,ticketsOnly,perGuest};
}

export const requestsTicketQuote = text => /\b(?:tinh|bao|du tinh|bao gia|tinh chi phi|estimate|quote|price)\b[^.!?]*\b(?:ve|tickets?)\b/.test(text) &&
  !/\b(?:doi ve|huy ve|refund|cancel|exchange)\b/.test(text);

// The catalogue normalizes accents, so "hai suất" otherwise supplies the
// same token as the comedy alias. Strip only the count with its schedule unit.
export function withoutScheduleCounts(text) {
  return text.replace(new RegExp('\\b'+count+'\\s+(?:suat|gio chieu|showtimes?|screenings?)\\b','g'),' ');
}

export function requestedScreeningLimit(text) {
  const explicit = new RegExp('\\b'+count+'\\s+(?:suat|showtimes?|screenings?)\\s+(?:toi da|max(?:imum)?)\\b|\\b(?:toi da|at most|up to)\\s+'+
    count+'\\s+(?:suat|showtimes?|screenings?)\\b').exec(text);
  const amount=explicit && value(explicit[1]||explicit[2]);
  if (valid(amount)) return amount;
  return /\b(?:mot phuong an|mot lua chon|one option)\b/.test(text)?1:null;
}

export function requestedFilmLimit(text) {
  const match = new RegExp('\\b(?:dung|chi(?: chon)?|duy nhat|toi da|exactly|only|at most)\\s+'+count+
    '\\s+(?:bo phim|phim|films?|movies?)\\b').exec(text);
  return match && valid(value(match[1])) ? value(match[1]) : null;
}

export function asksAboutGuardians(text) {
  return /\b(?:gioi han tuoi|du tuoi|(?:di|ngoi|xem) cung (?:cha me|bo me|ba me|me|ba|bo|phu huynh)|age limit|with (?:a |their )?parents?)\b/.test(text);
}

export function asksAvailableSeatCount(text) {
  const count = /\b(?:bao nhieu|so luong|how many|number of)\s+(?:ghe|cho ngoi|seats?)\b/;
  return count.test(text) && !/\b(?:can|nen|phai) (?:(?:mua|dat|chon) )?bao nhieu\b|\bhow many seats (?:should (?:i|we) (?:buy|book)|do (?:i|we) need)\b/.test(text);
}

// Start windows are different from exact times and from end-time constraints.
export function readVisitStartWindow(text, previous) {
  const clock = '(\\d{1,2}|'+Object.keys(numberWords).join('|')+')(?::(\\d{2}))?\\s*(?:gio|h|o.clock)?\\s*(sang|trua|chieu|toi|dem|am|pm)?';
  const match=new RegExp('\\b(bat dau tu|tu|from|sau|after|noi rong (?:den|toi)|noi them (?:den|toi))\\s+'+clock+'\\b').exec(text);
  if (!match) return null;
  const [,operator,hourText,minuteText,period]=match;
  let hour=value(hourText);
  const minute=Number(minuteText||0);
  if (hour>23 || minute>59) return null;
  if (!period && !minuteText && hour<=12) {
    if (!Number.isInteger(previous?.minMinutes)) return null;
    hour=hour%12+(previous.minMinutes>=720?12:0);
  }
  if (period && hour<=12) hour=hour%12+(['sang','am'].includes(period)?0:12);
  const edge=hour*60+minute+(['sau','after'].includes(operator)?1:0);
  const maxMinutes=operator.startsWith('noi') ? previous?.maxMinutes??1439 : 1439;
  return edge<=maxMinutes?{type:'PERIOD',minMinutes:edge,maxMinutes}:null;
}

export function ambiguousVisitStart(text) {
  const match=new RegExp('\\b(?:sau|after|bat dau tu|from)\\s+'+count+
    '\\s*(?:gio|h|o.clock)\\b(?!\\s*(?:\\d|sang|trua|chieu|toi|dem|am|pm)\\b)').exec(text);
  return Boolean(match && value(match[1])<=12 && !readVisitStartWindow(text));
}

export function namedChildAge(text) {
  const age=new RegExp('\\b(?:em be|be|tre|chau|child|kid)\\s+(?:moi\\s+)?'+count+'\\s+(?:tuoi|years? old)\\b').exec(text);
  const years=age && value(age[1]);
  return years>0 && years<18?years:null;
}

export function readDrinkExclusion(text) {
  const match=new RegExp('\\b'+count+'\\s+(?:nguoi|khach|guests?|people|person)\\s+(?:khong|do not|does not|don.t)\\s+(?:uong|drink)\\s+(?:nuoc ngot|soda|soft drinks?)\\b').exec(text);
  const amount=match && value(match[1]);
  return valid(amount)?amount:null;
}
