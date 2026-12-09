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
