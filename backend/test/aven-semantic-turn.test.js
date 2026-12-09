import test from 'node:test';
import assert from 'node:assert/strict';
import { applyTurnEvidence, validateTurnPlan } from '../src/services/ai/semanticTurn.js';
import { restoreConversation, snapshotConversation } from '../src/services/ai/conversationState.js';
import { extractEntities } from '../src/services/ai/intentService.js';

const movies = [{ _id: '1', title: 'Mufasa' }, { _id: '2', title: 'Moana 2' }];
const read = text => extractEntities(text, movies);
const plan = evidence => ({ intents: ['MOVIE_RECOMMENDATION'], operation: 'ask', style: 'brief', evidence });

test('Semantic exclusions and running-time constraints must be evidenced by the current turn', () => {
  const question = 'Prioritize a movie under 100 minutes, but leave out Mufasa.';
  const candidate = validateTurnPlan(plan({ duration: 'under 100 minutes', exclude: 'leave out Mufasa' }), question);
  assert.ok(candidate);
  const entities = read(question);
  applyTurnEvidence(entities, candidate, read, movies);
  assert.equal(entities.matchedMovie, null);
  assert.deepEqual(entities.excludedMovieIds, ['1']);
  assert.equal(entities.maxDuration, 100);
  assert.equal(entities.budgetPlan.budget, null);
  assert.equal(validateTurnPlan(plan({ movie: 'Invented title' }), question), null);
  assert.equal(validateTurnPlan({ ...plan({}), intents: ['BOOKING_LOOKUP'] }, question), null);
});

test('Continuation snapshots isolate mutations and reject an unknown version', () => {
  const original = { continuation: 'old', budgetPlan: { headcount: 2, comboQuantity: 1 } };
  const snapshot = snapshotConversation(original);
  original.budgetPlan.headcount = 3;
  const first = restoreConversation(snapshot);
  assert.equal(first.continuation, undefined);
  assert.equal(first.budgetPlan.headcount, 2);
  first.budgetPlan.comboQuantity = 0;
  assert.equal(restoreConversation(snapshot).budgetPlan.comboQuantity, 1);
  assert.equal(restoreConversation({ version: 2, state: original }), null);
});
