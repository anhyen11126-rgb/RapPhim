import { readViewerTaste, reduceMoviePreferences } from './moviePreferences.js';
import { redactAvenText } from './privacy.js';
import { removeVietnameseTones } from './intentService.js';

const historyLimit = 12;
const sensitiveText = /\b(?:otp|password|passcode|cvv|mat khau|ma xac thuc|cccd|cmnd|can cuoc|passport|so tai khoan)\b/i;
const privateSources = new Set(['MEMBERSHIP_LOOKUP','BOOKING_AUTH_LOOKUP','BOOKING_POLICY_CHECK','SECURITY_GUARD','SUPPORT_HANDOFF','CUSTOMER_SAFETY']);
const privateIntents = new Set(['PROMOTION_VOUCHER','BOOKING_LOOKUP','CUSTOMER_SUPPORT']);
const durableFields = new Set([
  'activeLanguage','preferredReplyLanguage','lastIntent','activeMovieId','activeShowtimeId','activeDateFilter','activeTimeFilter',
  'lastListDateFilter','lastListTimeFilter','lastMovieIds','lastDisplayedMovieIds','lastShowtimeIds','lastTicketQuantity',
  'budgetPlan','brief','activeCinema','roomPreference','lastSuggestedSeatType','lastTicketQuote','bundleSelection',
  'tasteOptIn','disableTasteProfile','movieConversation','visit','bookingFlow','visitExploration','visitInquiry',
  'concessionDraft','privateReference','tariffScope',
]);
const visitProjections = new Set(['budgetPlan','movieConversation','lastTicketQuantity']);
const draftFields = new Set(['active','step','language','ticketQuantity','dateKey','dateLabel','dateLabelEn',
  'timeFilter','movieId','movieTitle','showtimeId','selectedSeats']);

export function appendPublicConversation(history, message, result, identity) {
  const userText=redactAvenText(message,identity);
  const reply=redactAvenText(result.reply,identity);
  if (privateSources.has(result.source) || privateIntents.has(result.intent) ||
      [userText,reply].some(text=>sensitiveText.test(removeVietnameseTones(text)) || text.includes('[REDACTED]'))) return history.slice(-historyLimit);
  const cards=result.movieCards?.length ? result.movieCards : result.movieCard ? [result.movieCard] : [];
  const references=cards.slice(0,8).filter(card=>card.movieId).map(card=>({movieId:String(card.movieId),
    showtimeIds:(card.showtimes?.length ? card.showtimes.map(slot=>slot.showtimeId) : [card.showtimeId]).filter(Boolean).slice(0,12).map(String),
  }));
  return [...history,{sender:'user',text:userText.slice(0,500)},{sender:'bot',text:reply.slice(0,1000),
    intent:result.intent,...(references.length&&{references})}].slice(-historyLimit);
}

export function buildDurableContinuation(snapshot,history) {
  const state=Object.fromEntries(Object.entries(snapshot).filter(([key])=>
    durableFields.has(key) && !(snapshot.visit && visitProjections.has(key))));
  if (state.bookingFlow) state.bookingFlow=Object.fromEntries(Object.entries(state.bookingFlow).filter(([key])=>draftFields.has(key)));
  return snapshotConversation(state,history);
}

export function resolveMovieConversation(previous, plan, signals) {
  const established = ['choose_movie', 'lookup', 'plan_budget'].includes(previous?.goal) || Boolean(previous?.selectionGoal);
  const considering = previous?.goal === 'consider_visit';
  const explicitPreferences = signals.fallbackPreferences || [];
  const explicitKeys = new Set(explicitPreferences.map(preference => preference.key));
  const preferenceUpdates = [...(plan?.preferences || []).filter(preference => !explicitKeys.has(preference.key)), ...explicitPreferences];
  const validFilmNeed = signals.cinema || (signals.ruleRecommendation && signals.invitation) || ((established || considering) &&
    (signals.invitation || preferenceUpdates.length || plan?.referenceMovieId || signals.hasBudget));
  let goal = plan?.goal || previous?.goal || 'talk';
  if (signals.hasBudget) goal = 'plan_budget';
  else if (!validFilmNeed) goal = plan?.goal && ['talk', 'consider_visit'].includes(plan.goal) && signals.cinema ? plan.goal : 'talk';
  else if ((established || considering || signals.cinema) && preferenceUpdates.length && !signals.lookup) goal = 'choose_movie';
  else if (['choose_movie', 'talk'].includes(goal) && !established && !signals.invitation && !signals.lookup) goal = 'consider_visit';
  else if (!plan && signals.invitation && !signals.lookup) goal = 'choose_movie';
  const updates = validFilmNeed ? preferenceUpdates : [];
  return {
    goal,
    preferences: reduceMoviePreferences(previous?.preferences, updates),
    // The active selection survives brief social turns without forcing a lookup.
    selectionGoal: ['choose_movie', 'lookup', 'plan_budget'].includes(goal) ? goal : previous?.selectionGoal,
    recommendation: previous?.recommendation,
  };
}

// The continuation owns this snapshot. The browser only supplies the opaque key.
export function snapshotConversation(context = {}, history = []) {
  const state = structuredClone(context || {});
  delete state.continuation;
  return Object.freeze({ version: 1, state, history: structuredClone(history.slice(-historyLimit)) });
}

export function restoreConversation(snapshot) {
  if (snapshot?.version !== 1) return null;
  return structuredClone(snapshot.state);
}

// The visit is authoritative. Legacy fields are projections for the existing
// lookup, pricing and booking handlers while they share the same continuation.
export function restoreVisitSession(session = {}) {
  const visit = session.visit;
  if (!visit) return session;
  const selected = visit.options?.find(option => option.showtimeId === visit.activeOptionId);
  const conditions = mergeVisitConditions(visit);
  return {
    ...session,
    movieConversation: { ...session.movieConversation, ...visit.conversation },
    budgetPlan: visit.plan ? { ...visit.plan, selectedShowtimeId: selected?.showtimeId || null } : undefined,
    lastTicketQuantity: conditions.party ?? null,
    activeMovieId: visit.movieId ?? null,
    activeDateFilter: conditions.date === undefined ? session.activeDateFilter : conditions.date,
    activeTimeFilter: conditions.time === undefined ? session.activeTimeFilter : conditions.time,
  };
}

export function mergeVisitConditions(visit, patch = {}) {
  const result = {
    party: visit?.party, childAge: visit?.childAge, date: visit?.date, time: visit?.time,
    adjacent: visit?.adjacent, budget: visit?.plan?.budget, comboQuantity: visit?.plan?.comboQuantity,
    room: visit?.plan?.roomType, tier: visit?.tier,
  };
  for (const [key,value] of Object.entries(visit?.conditions || {})) {
    if (value !== undefined) result[key] = value;
  }
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined) result[key] = value;
  }
  return result;
}

export function finishVisitTurn(previous, result, command = {}) {
  if (command.hypothetical) {
    return { ...result, sessionContext: {
      ...previous,
      visitExploration: command.exploration || null,
    } };
  }
  const before = command.reset ? {} : previous;
  const prior = before.visit || {};
  const next = result.sessionContext || {};
  const conversation = next.movieConversation || prior.conversation || before.movieConversation || {};
  const taste = command.reset ? null : readViewerTaste(command.viewerMessage || '',
    prior.conversation?.viewerTaste || before.movieConversation?.viewerTaste,command.viewerChildAge);
  const displayed = result.movieCards?.length ? result.movieCards : result.movieCard ? [result.movieCard] : [];
  const displayedIds = [...new Set((displayed.length ? displayed.map(card=>card.movieId) : command.displayedMovieIds || [])
    .filter(Boolean).map(String))];
  const card = result.richCard;
  // Scoped replies can carry the previous budget projection unchanged. Only a new
  // calculation can supply a replacement plan.
  const trustedPlan = result.intent === 'BUDGET_PLANNER' && next.budgetPlan !== previous.budgetPlan
    ? next.budgetPlan : null;
  const patch = { ...command.conditions };
  const projection = [['party','headcount'], ['date','date'], ['time','timeSlot'],
    ['budget','budget'], ['comboQuantity','comboQuantity'], ['room','roomType']];
  const priorConditions = mergeVisitConditions(prior);
  for (const [key, planKey] of projection) {
    if (patch[key] !== undefined) continue;
    if (command[key] != null) patch[key] = command[key];
    else if ((priorConditions[key] === undefined || command.confirm) && trustedPlan?.[planKey] != null) {
      patch[key] = trustedPlan[planKey];
    }
  }
  const conditions = mergeVisitConditions(prior, patch);
  const oldOptions = prior.options || [];
  const offered = card?.withinBudget && !card?.relaxedNotes?.length && card?.bookingLink && card?.showtime?.showtimeId ? {
    showtimeId: card.showtime.showtimeId,
    movieId: card.movie.movieId,
    movieTitle: card.movie.title,
    time: card.showtime.time,
    dateKey: card.showtime.dateKey,
    room: card.showtime.roomName,
    roomType: trustedPlan?.roomType || null,
    comboId: card.combo?._id ? String(card.combo._id) : null,
  } : null;
  const options = offered ? oldOptions.some(option => option.showtimeId === offered.showtimeId)
    ? oldOptions.map(option => option.showtimeId === offered.showtimeId ? offered : option)
    : [...oldOptions, offered].slice(-8) : oldOptions;
  const explicitMovie = command.movieId || null;
  const party = conditions.party ?? prior.party ?? before.lastTicketQuantity ?? null;
  const previousPlan = prior.plan || before.budgetPlan;
  const plan = !command.clearMovie && (trustedPlan || previousPlan) ? { ...(trustedPlan || previousPlan) } : null;
  if (plan) {
    for (const [key, planKey] of projection) {
      if (conditions[key] !== undefined) plan[planKey] = conditions[key];
    }
    if (explicitMovie) plan.movieId = explicitMovie;
    delete plan.selectedShowtimeId;
  }
  const pickedMovie = result.intent === 'MOVIE_RECOMMENDATION' && !next.movieConversation?.recommendation?.personalized
    ? (next.movieConversation?.recommendation?.movieId || (next.lastMovieIds?.length === 1 ? next.lastMovieIds[0] : null)) : null;
  const movieId = command.clearMovie ? null :
    explicitMovie || trustedPlan?.movieId || offered?.movieId || pickedMovie || prior.movieId || before.activeMovieId || null;
  const priorOption = options.find(option => option.showtimeId === prior.activeOptionId);
  const revised = command.conditions && Object.keys(command.conditions).some(key =>
    key !== 'pendingScreening' && JSON.stringify(conditions[key]) !== JSON.stringify(priorConditions[key])) ||
    command.party && command.party !== prior.party ||
    command.date && JSON.stringify(command.date) !== JSON.stringify(prior.date) ||
    command.time && JSON.stringify(command.time) !== JSON.stringify(prior.time) ||
    trustedPlan && ['roomType', 'budget', 'perPerson', 'comboQuantity', 'comboId'].some(key => trustedPlan[key] !== prior.plan?.[key]);
  const priorConfirmation = options.find(option => option.showtimeId === prior.confirmedOptionId);
  const selectedScreening = command.confirmedScreening;
  const confirmedOptionId = offered && command.confirm ? offered.showtimeId :
    priorConfirmation?.movieId === movieId ? priorConfirmation.showtimeId : null;
  // A fresh quote is the active proposal. Prior confirmation remains separate
  // when the customer changes the request and has yet to accept a new option.
  const activeOptionId = offered?.showtimeId ||
    (!revised && priorOption?.movieId === movieId ? prior.activeOptionId : null);
  const visit = {
    conversation: { ...conversation, ...(taste && Object.keys(taste).length && {viewerTaste:taste}) },
    movieId, party, plan, options:command.clearMovie ? [] : options, activeOptionId:command.clearMovie ? null : activeOptionId,
    conditions: { ...conditions, party },
    adjacent: Object.hasOwn(conditions, 'adjacent') ? conditions.adjacent : command.adjacent ?? prior.adjacent,
    date: Object.hasOwn(conditions, 'date') ? conditions.date : command.date || prior.date,
    time: Object.hasOwn(conditions, 'time') ? conditions.time : command.time || prior.time,
    confirmedOptionId:command.clearMovie ? null : confirmedOptionId,
    confirmedScreening: !command.clearMovie && (selectedScreening || (prior.confirmedScreening?.showtimeId === conditions.consultation?.showtimeId
      ? prior.confirmedScreening : null)) || null,
  };
  const changedMovie = command.clearMovie || command.movieSelection && movieId !== prior.movieId;
  const exploration = command.reset || selectedScreening || changedMovie ? null : command.exploration ?? before.visitExploration;
  return { ...result, sessionContext: restoreVisitSession({ ...next, visit, visitExploration:exploration,
    ...(command.clearMovie && {activeShowtimeId:null,seatSnapshot:null,lastShowtimeIds:[]}),
    lastDisplayedMovieIds:command.movieSelection ? [movieId] : displayedIds.length ? displayedIds : before.lastDisplayedMovieIds,
    visitInquiry:command.reset || selectedScreening || changedMovie ? null : command.inquiry || before.visitInquiry }) };
}

// A revision starts with the previous constraints. A new value is applied only
// when the current turn supplies it. Explicit removals are applied afterwards.
export function mergeBudgetConstraints(plan, previous, { comboChanged, cleared }) {
  const merged = {
    ...plan,
    headcount: plan.headcount || previous.headcount,
    budget: plan.budget || previous.budget,
    budgetScope: plan.budgetScope || previous.budgetScope,
    perPerson: plan.budget ? plan.perPerson : previous.perPerson,
    budgetExclusive: plan.budget ? plan.budgetExclusive : previous.budgetExclusive,
    date: plan.date || previous.date,
    timeSlot: plan.timeSlot || previous.timeSlot,
    roomType: plan.roomType || previous.roomType,
    comboQuantity: comboChanged ? plan.comboQuantity : previous.comboQuantity,
    comboId: comboChanged ? null : previous.comboId,
  };
  if (cleared.includes('room')) merged.roomType = null;
  if (cleared.includes('combo')) {
    merged.comboId = null;
    merged.comboQuantity = 0;
  }
  return merged;
}
