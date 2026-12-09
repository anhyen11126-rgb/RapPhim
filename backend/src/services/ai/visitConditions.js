import { INTENTS, normalizeGenZVietnamese, removeVietnameseTones } from './intentService.js';

const ageMinimums = { P: 0, T11: 11, T13: 13, T16: 16, T18: 18 };
export const allowedRatings = age => Number.isInteger(age)
  ? Object.keys(ageMinimums).filter(rating => age >= ageMinimums[rating]) : null;

export function moviePermittedForAge(movie, age) {
  if (!Number.isInteger(age)) return true;
  const rating = movie.verifiedAgeRating === undefined ? movie.ageRating : movie.verifiedAgeRating;
  return allowedRatings(age).includes(String(rating).toUpperCase());
}

export function readVisitChanges({ message, parsed, parse, semantic, visit, intent }) {
  const text = normalizeGenZVietnamese(message);
  const plan = semantic?.evidence || {};
  const active = Boolean(visit?.party || visit?.plan || visit?.movieId);
  const budgetTurn = intent === INTENTS.BUDGET_PLANNER;
  const hasExplicitEdit = semantic?.operation === 'revise' || budgetTurn;
  const changes = {};
  const ageText = removeVietnameseTones(plan.age || message);
  const ages = [...ageText.matchAll(/\b(\d{1,2})\s*(?:tuoi|years?[- ]old|year[- ]old)\b/g)]
    .map(match => Number(match[1])).filter(age => age <= 17);
  if (ages.length) changes.childAge = Math.min(...ages);
  const countClause = text.split(/[,;.!?]/).reverse().find(part =>
    /\b(?:con|chi con|chi|now|remaining|down to|only)\s+(?:la\s+)?\d+\s+(?:nguoi|khach|dua|ve|people|guests|of us)\b/.test(part));
  const counted = countClause ? parse(countClause).budgetPlan.headcount : null;
  const evidenceCount = plan.party ? parse(plan.party).budgetPlan.headcount : null;
  if (counted || evidenceCount || (!visit?.party && parsed.ticketQuantity)) {
    const relative = !counted && evidenceCount && visit?.party && ['add', 'remove'].includes(semantic?.partyChange);
    const count = relative ? visit.party + (semantic.partyChange === 'add' ? evidenceCount : -evidenceCount) :
      counted || evidenceCount || parsed.ticketQuantity;
    if (Number.isInteger(count) && count > 0 && count <= 8) changes.party = count;
  } else if (budgetTurn && parsed.budgetPlan.headcount) changes.party = parsed.budgetPlan.headcount;
  if (parsed.requireContiguousSeats || plan.seats ||
      /\b(?:cung (?:mot )?hang|same row|sit together|seats? together)\b/.test(text)) {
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
    if (field === 'age') changes.childAge = null;
    if (field === 'seats') changes.adjacent = null;
    if (field === 'tier') changes.tier = null;
    if (field === 'date') changes.date = null;
    if (field === 'time') changes.time = null;
    if (field === 'budget') changes.budget = null;
    if (field === 'room') changes.room = null;
  }
  if (!Object.hasOwn(changes, 'date') && parsed.dateFilter) changes.date = parsed.dateFilter;
  if (!Object.hasOwn(changes, 'time') && parsed.timeFilter) changes.time = parsed.timeFilter;
  if (parsed.budgetPlan.budget) changes.budget = parsed.budgetPlan.budget;
  if (parsed.budgetPlan.roomType && (budgetTurn || hasExplicitEdit)) changes.room = parsed.budgetPlan.roomType;
  return changes;
}
