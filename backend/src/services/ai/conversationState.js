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
