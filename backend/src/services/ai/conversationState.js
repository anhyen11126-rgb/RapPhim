import { reduceMoviePreferences } from './moviePreferences.js';

export function resolveMovieConversation(previous, plan, signals) {
  const established = ['choose_movie', 'lookup', 'plan_budget'].includes(previous?.goal) || Boolean(previous?.selectionGoal);
  const considering = previous?.goal === 'consider_visit';
  const validFilmNeed = signals.cinema || (signals.ruleRecommendation && signals.invitation) || ((established || considering) &&
    (signals.invitation || plan?.preferences?.length || plan?.referenceMovieId || signals.hasBudget));
  let goal = plan?.goal || previous?.goal || 'talk';
  if (signals.hasBudget) goal = 'plan_budget';
  else if (!validFilmNeed) goal = plan?.goal && ['talk', 'consider_visit'].includes(plan.goal) && signals.cinema ? plan.goal : 'talk';
  else if (established && plan?.preferences?.length && !signals.lookup) goal = 'choose_movie';
  else if (['choose_movie', 'talk'].includes(goal) && !established && !signals.invitation && !signals.lookup) goal = 'consider_visit';
  else if (!plan && signals.invitation && !signals.lookup) goal = 'choose_movie';
  const updates = validFilmNeed ? plan?.preferences || signals.fallbackPreferences || [] : [];
  return {
    goal,
    preferences: reduceMoviePreferences(previous?.preferences, updates),
    // The active selection survives brief social turns without forcing a lookup.
    selectionGoal: ['choose_movie', 'lookup', 'plan_budget'].includes(goal) ? goal : previous?.selectionGoal,
    recommendation: previous?.recommendation,
  };
}

// The continuation owns this snapshot. The browser only supplies the opaque key.
export function snapshotConversation(context = {}) {
  const state = structuredClone(context || {});
  delete state.continuation;
  return Object.freeze({ version: 1, state });
}

export function restoreConversation(snapshot) {
  if (snapshot?.version !== 1) return null;
  return structuredClone(snapshot.state);
}

// A revision starts with the previous constraints. A new value is applied only
// when the current turn supplies it. Explicit removals are applied afterwards.
export function mergeBudgetConstraints(plan, previous, { comboChanged, cleared }) {
  const merged = {
    ...plan,
    headcount: plan.headcount || previous.headcount,
    budget: plan.budget || previous.budget,
    perPerson: plan.budget ? plan.perPerson : previous.perPerson,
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
