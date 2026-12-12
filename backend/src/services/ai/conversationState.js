import { reduceMoviePreferences } from './moviePreferences.js';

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
  return Object.freeze({ version: 1, state, history: structuredClone(history.slice(-4)) });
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
  const selected = visit.options.find(option => option.showtimeId === visit.activeOptionId);
  return {
    ...session,
    movieConversation: { ...session.movieConversation, ...visit.conversation },
    budgetPlan: visit.plan ? { ...visit.plan, selectedShowtimeId: selected?.showtimeId || null } : undefined,
    lastTicketQuantity: visit.conditions?.party ?? visit.party ?? null,
    activeMovieId: visit.movieId ?? null,
    activeDateFilter: Object.hasOwn(visit.conditions || {}, 'date') ? visit.conditions.date : visit.date || session.activeDateFilter,
    activeTimeFilter: Object.hasOwn(visit.conditions || {}, 'time') ? visit.conditions.time : visit.time || session.activeTimeFilter,
  };
}

export function mergeVisitConditions(visit, patch = {}) {
  const state = visit?.conditions || {
    party: visit?.party, childAge: visit?.childAge, date: visit?.date, time: visit?.time,
    adjacent: visit?.adjacent, budget: visit?.plan?.budget, comboQuantity: visit?.plan?.comboQuantity,
    room: visit?.plan?.roomType, tier: visit?.tier,
  };
  const result = { ...state };
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined) result[key] = value;
  }
  return result;
}

export function finishVisitTurn(previous, result, command = {}) {
  const before = command.reset ? {} : previous;
  const prior = before.visit || {};
  const next = result.sessionContext || {};
  const card = result.richCard;
  const trustedPlan = result.intent === 'BUDGET_PLANNER' ? next.budgetPlan : null;
  const conditions = mergeVisitConditions(prior, command.conditions);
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
  const party = trustedPlan?.headcount || conditions.party || command.party || prior.party || before.lastTicketQuantity || null;
  const plan = trustedPlan ? { ...trustedPlan } : (prior.plan || before.budgetPlan) ?
    { ...(prior.plan || before.budgetPlan), ...(command.party ? { headcount: command.party } : {}),
      ...(command.date ? { date: command.date } : {}), ...(command.time ? { timeSlot: command.time } : {}),
      ...(explicitMovie ? { movieId: explicitMovie } : {}) } : null;
  if (plan) delete plan.selectedShowtimeId;
  const pickedMovie = result.intent === 'MOVIE_RECOMMENDATION' ? (next.movieConversation?.recommendation?.movieId || (next.lastMovieIds?.length === 1 ? next.lastMovieIds[0] : null)) : null;
  const movieId = trustedPlan?.movieId || explicitMovie || offered?.movieId || pickedMovie || prior.movieId || before.activeMovieId || null;
  const priorOption = options.find(option => option.showtimeId === prior.activeOptionId);
  const revised = command.conditions && Object.keys(command.conditions).some(key =>
    key !== 'pendingScreening' && JSON.stringify(conditions[key]) !== JSON.stringify(mergeVisitConditions(prior)[key])) ||
    command.party && command.party !== prior.party ||
    command.date && JSON.stringify(command.date) !== JSON.stringify(prior.date) ||
    command.time && JSON.stringify(command.time) !== JSON.stringify(prior.time) ||
    trustedPlan && ['roomType', 'budget', 'perPerson', 'comboQuantity', 'comboId'].some(key => trustedPlan[key] !== prior.plan?.[key]);
  const activeOptionId = offered?.showtimeId || (!revised && priorOption?.movieId === movieId ? prior.activeOptionId : null);
  const visit = {
    conversation: next.movieConversation || prior.conversation || before.movieConversation || {},
    movieId, party, plan, options, activeOptionId,
    conditions: { ...conditions, party, budget: trustedPlan ? trustedPlan.budget : conditions.budget,
      comboQuantity: trustedPlan ? trustedPlan.comboQuantity : conditions.comboQuantity,
      room: trustedPlan ? trustedPlan.roomType : conditions.room },
    adjacent: Object.hasOwn(conditions, 'adjacent') ? conditions.adjacent : command.adjacent ?? prior.adjacent,
    date: Object.hasOwn(conditions, 'date') ? conditions.date : command.date || prior.date,
    time: Object.hasOwn(conditions, 'time') ? conditions.time : command.time || prior.time,
    confirmedOptionId: offered && command.confirm ? offered.showtimeId :
      activeOptionId === prior.confirmedOptionId ? prior.confirmedOptionId : null,
  };
  return { ...result, sessionContext: restoreVisitSession({ ...next, visit }) };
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
