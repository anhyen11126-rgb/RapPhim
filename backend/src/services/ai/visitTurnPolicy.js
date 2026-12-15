import { normalizeGenZVietnamese } from './intentService.js';
import { canonicalGenres } from './moviePreferences.js';
import { readVisitTurnFacts } from './visitTurnFacts.js';

// Intent and write authority are distinct. A conditional can still ask a
// valid price or schedule question, but cannot authorize a state change.
export function readVisitTurnPolicy(message) {
  const text = normalizeGenZVietnamese(message);
  const clauses = text.split(/[,;.!?]+/).filter(clause => clause.trim());
  const hypothesis = /\b(?:gia su|thu (?:phuong an|tinh huong)|neu (?:(?:ca |moi )?(?:hai|ba|bon|nhom) )?(?:doi|chuyen|de|xem|ngoi|mua)|what if|what would\b[^.!?]*\bcost|suppose|hypothetically|if we (?:switch|move|sit|choose))\b/;
  const markedScenario = text.split(/[.;!?]+/).find(clause=>hypothesis.test(clause) ||
    /\b(?:kich ban (?:phu|thu)|chi tinh nham thu|just run the numbers|alternative scenario)\b/.test(clause));
  const turnFacts=readVisitTurnFacts(text);
  const mixedScenario = turnFacts.mixedTiers &&
    /\b(?:so|doi chieu|kich ban|tinh rieng|nhap|compare|scenario|estimate only)\b/.test(text);
  const wholePartyScenario=turnFacts.allTier && /\b(?:neu|if|gia su|suppose)\b/.test(text) &&
    /\b(?:so voi|so gia|giam|bot duoc|tiet kiem|compare|save)\b/.test(text);
  const scenario = markedScenario || (mixedScenario || wholePartyScenario ? text : null);
  const tentativeRoom = /\b(?:tinh thu|bao gia thu|price the alternative)\b/.test(text) &&
    /\b(?:doi|chuyen|sang|switch|move)\b[^.!?]*\b(?:imax|dolby|gold class|room|auditorium)\b/.test(text);
  const hasHypothesis = Boolean(scenario);
  const observationOnly = clauses.some(clause =>
    /\b(?:moi hoi|(?:chi|de) (?:hoi|so gia|de biet|xem gia|tinh nham)|phep thu gia|chi nhap|chua doi|giu nguyen ban|dung (?:doi|chinh|xoa) (?:lua chon|phuong an|mon)|just (?:checking|comparing|curious|price the alternative)|(?:leave|keep) the (?:saved |current )?plan (?:as it is|unchanged)|do not change (?:it|the plan))\b/.test(clause));
  const commitsScreening = !hasHypothesis && !observationOnly && clauses.some(clause =>
    /\b(?:toi|minh|chung toi|we|i)\s+(?:da |se |thuc su )?(?:chon|chot|choose|select)\b/.test(clause) ||
    /\b(?:doi|chuyen)\s+that\s+sang\b|\b(?:actually|officially)\s+(?:switch|change)\b/.test(clause));
  const recap = /\b(?:nhac lai|doc lai|remind me|recap)\b/.test(text) &&
    /\b(?:ke hoach|buoi chieu|phuong an|cinema plan|screening|movie|group size)\b/.test(text) &&
    /\b(?:quay lai|luc nay|vua hoi|earlier|again|we had|same plan)\b/.test(text) &&
    !/\b(?:(?:tinh|bao|doc|nhac) (?:lai )?(?:gia|tien|tong)|doi sang|them|bot|change to|upgrade|recalculate|total|price)\b/.test(
      text.replace(/\b(?:chua can|khong can|no need to)\s+(?:tinh (?:gia|tien)|price it)\b/g,''));
  return { hypothetical: tentativeRoom || hasHypothesis && (observationOnly || wholePartyScenario),
    scenario: tentativeRoom ? text : scenario, comparesVisitRoom:tentativeRoom, commitsScreening, recap };
}

export function readVisitGenreRevision(text) {
  const change = /\b(?:doi|chuyen|thay)\s+(?:gu|the loai)\b|\b(?:change|switch)\s+(?:the )?(?:genre|preference)\b/.exec(text);
  if (!change || /\b(?:khong|dung|chua|do not|don['’]t)\s*$/.test(text.slice(0,change.index))) return null;
  const clauses = text.slice(change.index+change[0].length).split(/[,;.!?]/);
  const selection=clauses.find(clause=>canonicalGenres(clause).length) || clauses[0];
  const positive = selection.split(/\b(?:khong|tranh|tru|ngoai tru|avoid|without|except)\b/,1)[0];
  const target = positive.split(/\b(?:sang|thanh|to|instead)\b/).at(-1);
  const genres = canonicalGenres(target);
  if (!genres.length) return null;
  const excluded = clauses.flatMap(clause=>[...clause.matchAll(/\b(?:khong (?:pha |co |xem |thich )?|tranh |ngoai tru |avoid |without |except )([^,.!?]+)/g)]
    .flatMap(match=>canonicalGenres(match[1])));
  return {genres,excludedGenres:[...new Set(excluded)]};
}

export function wantsCasualConversation(message) {
  const text = normalizeGenZVietnamese(message);
  const requestsTalk=/\b(?:noi chuyen|ke chuyen|tam su|tro chuyen|chat|talk|nghe thoi)\b/.test(text);
  const pauses=/\b(?:ngat|tam dung|chua tinh|chua can ban|khong hoi|not discussing|pause)\b[^,.!?]*\b(?:rap|phim|chuyen di|movies?|cinema)\b/.test(text);
  return pauses || requestsTalk && (
    /\b(?:khoan khuyen|nghe thoi)\b/.test(text) ||
    /\b(?:dung|khong muon|no|don['’]t)\b[^,.!?]*\b(?:ve|phim|booking|tickets?|movies?)\b/.test(text));
}

export function relativeVisitClock(text, anchor) {
  if (!Number.isInteger(anchor)) return null;
  const match = /\b(?:muon hon|som hon|later by|earlier by)\s+(\d+|mot|hai|ba|one|two|three)\s+(gio|tieng|phut|hours?|minutes?)\b/.exec(text);
  if (!match) return null;
  const counts = { mot:1, hai:2, ba:3, one:1, two:2, three:3 };
  const amount = (counts[match[1]] || Number(match[1])) * (/^(?:phut|minute)/.test(match[2]) ? 1 : 60);
  const target = anchor + (/^(?:som|earlier)/.test(match[0]) ? -amount : amount);
  return target >= 0 && target < 1440 ? target : null;
}

export function validateVisitAnswer(answer) {
  const { scope, seatSuggestion, quoteEvidence, confirmedScreening, screeningEvidence } = answer;
  if (confirmedScreening && (
    confirmedScreening.showtimeId!==scope?.showtimeId || confirmedScreening.movieId!==scope.movieId ||
    confirmedScreening.dateKey!==scope.date?.dateKey || confirmedScreening.time!==scope.time?.exactTime ||
    confirmedScreening.roomType!==scope.roomType
  )) return false;
  if (screeningEvidence) {
    const {entries,limit,time}=screeningEvidence;
    if (limit && entries.length>limit) return false;
    if (entries.some(({movieId,dateKey,roomType,dayMinutes,ageRating,genres})=>
      scope.movieId && movieId!==scope.movieId ||
      scope.date?.dateKey && dateKey!==scope.date.dateKey ||
      scope.roomType && roomType!==scope.roomType ||
      dayMinutes<(time?.minMinutes??0) || dayMinutes>(time?.maxMinutes??1439) ||
      scope.excludedMovieIds?.includes(movieId) || scope.excludedRatings?.includes(ageRating) ||
      scope.excludedGenres?.some(genre=>genres.includes(genre))
    )) return false;
  }
  if (quoteEvidence) {
    const {ticketPrice,foodPrice,total,charged,budget,balance,tickets,combo}=quoteEvidence;
    const currency = value=>Number.isSafeInteger(value) && value>=0;
    if (![ticketPrice,foodPrice,total,charged].every(currency) || total!==ticketPrice+foodPrice ||
        ![ticketPrice,foodPrice,total].includes(charged) ||
        (budget!=null && (!currency(budget) || balance!==budget-charged))) return false;
    if (quoteEvidence.ticketLines) {
      const lines=quoteEvidence.ticketLines;
      if (lines.some(line=>!line.hasValidPrice || line.quantity!==scope?.seatTiers?.[line.seatType] ||
          line.quantity*line.unitPrice!==line.totalPrice) ||
          lines.reduce((sum,line)=>sum+line.quantity,0)!==scope?.party ||
          lines.reduce((sum,line)=>sum+line.totalPrice,0)!==ticketPrice) return false;
    }
    if (tickets && (!Number.isSafeInteger(tickets.quantity) || tickets.quantity!==scope?.party ||
        !currency(tickets.unitPrice) || tickets.quantity*tickets.unitPrice!==ticketPrice ||
        scope.tier && tickets.tier!==scope.tier)) return false;
    if (combo && (!Number.isSafeInteger(combo.quantity) || combo.quantity<=0 || !currency(combo.unitPrice) ||
        combo.quantity*combo.unitPrice!==foodPrice ||
        scope.requiredCombo?.id && combo.id!==scope.requiredCombo.id ||
        scope.requiredCombo?.quantity && combo.quantity!==scope.requiredCombo.quantity)) return false;
  }
  if (!seatSuggestion) return true;
  const codes = seatSuggestion.codes;
  return Array.isArray(codes) && codes.length > 0 && new Set(codes).size === codes.length &&
    (!scope?.party || codes.length === scope.party) &&
    (!scope?.showtimeId || seatSuggestion.showtimeId === scope.showtimeId);
}
