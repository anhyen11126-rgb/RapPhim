import test from 'node:test';
import assert from 'node:assert/strict';
import { applyTurnEvidence, validateTurnPlan } from '../src/services/ai/semanticTurn.js';
import { mergeBudgetConstraints, restoreConversation, snapshotConversation } from '../src/services/ai/conversationState.js';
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

test('A room revision retains party, price cap and combo until the customer removes them', () => {
  const previous = { headcount: 3, budget: 420000, comboQuantity: 2, comboId: 'verified', roomType: 'DOLBY' };
  const next = mergeBudgetConstraints({ roomType: 'IMAX', comboQuantity: 0 }, previous, {
    comboChanged: false, cleared: [],
  });
  assert.equal(next.headcount, 3);
  assert.equal(next.budget, 420000);
  assert.equal(next.roomType, 'IMAX');
  assert.equal(next.comboQuantity, 2);
  assert.equal(next.comboId, 'verified');
  assert.equal(mergeBudgetConstraints({}, next, { comboChanged: true, cleared: ['combo'] }).comboQuantity, 0);
});

test('A social response cannot attach links or numerical offers', () => {
  const question = 'Mình ghé nói chuyện một chút thôi.';
  const social = { ...plan({}), intents: ['GENERAL_CHAT'] };
  assert.equal(validateTurnPlan({ ...social, socialReply: 'Mình ở đây, bạn cứ chia sẻ nhé.' }, question).socialReply,
    'Mình ở đây, bạn cứ chia sẻ nhé.');
  assert.equal(validateTurnPlan({ ...social, socialReply: '[Vé 50k](/booking)' }, question).socialReply, null);
});
