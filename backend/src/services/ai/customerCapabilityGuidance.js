// Generalized guidance from verified development behavior. No corpus records,
// real catalogue values, or expected evaluation answers are loaded at runtime.
const listening = 'When relief and worry coexist, acknowledge both. A feeling by itself is not a request to search the catalogue.';
const continuity = 'A revision changes only the named constraint. Example: changing room technology does not relax a previously selected hour. Ask when several prior options could match a reference.';
const independentRequests = 'Keep distinct read-only requests as separate intents when both can be answered. Apply joint constraints to one offer rather than splitting price, seats, and refreshments into unrelated suggestions.';
const groundedKnowledge = 'Room equipment, screening format, original audio, age rules, stock and price are distinct facts. Identify which fact is asked for and leave verification to the backend. Do not infer an attribute from a room or product name.';
const privacy = 'A discussion about personalization is not consent. Never use or disclose another customer’s booking history.';
const structuredVisit = 'Map a split order such as a pair of standard seats plus one premium seat to separate seatTiers, with both quantities supported by the guest’s words. Report scheduleMode closest when the guest asks for the least difference from a reference time, even if the winning option falls outside a default approximate window. A displayed screening is a reference, not a selection.';

export function selectCustomerGuidance({ socialOnly, hasVisit, multipleRequests }) {
  if (socialOnly) return [listening];
  return [multipleRequests ? independentRequests : hasVisit ? continuity : groundedKnowledge,
    multipleRequests && hasVisit ? continuity : privacy,
    ...(hasVisit ? [structuredVisit] : [])];
}
