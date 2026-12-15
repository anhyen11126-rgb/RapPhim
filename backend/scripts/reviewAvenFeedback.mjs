import { createInterface } from 'node:readline';
import { INTENTS } from '../src/services/ai/intentService.js';

// Accept a restricted export of existing ratings. Never include customer text or identifiers in review output.
const allowedIntents = new Set(Object.values(INTENTS));
const allowedPages = new Set(['movie-detail', 'seat-selection', 'my-bookings', 'other']);
const reviewChecks = {
  ROOM_INFO: 'Verify physical room, comparison scope and feature priority.',
  SHOWTIME_SEARCH: 'Verify the screening date, room, current availability and substitutions.',
  TICKET_PRICE: 'Recalculate the verified ticket quote including all requested items.',
  BUDGET_PLANNER: 'Check party size, ticket and concession subtotals and preserved constraints.',
  SEAT_AVAILABILITY: 'Check current inventory, contiguous seats and any selected screening.',
  BOOKING_LOOKUP: 'Verify the authenticated account boundary; use synthetic fixtures for the regression.',
  GENERAL_CHAT: 'Check social intent, language, tone and follow-up behavior.',
};
const totals = new Map();
for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  if (!line.trim()) continue;
  const { rating, intent, page } = JSON.parse(line);
  if (rating !== 'DOWN') continue;
  const safeIntent = allowedIntents.has(intent) ? intent : 'UNKNOWN';
  const safePage = allowedPages.has(page) ? page : 'other';
  const key = `${safeIntent}:${safePage}`;
  const current = totals.get(key) || { intent: safeIntent, page: safePage, negativeRatings: 0,
    review: reviewChecks[safeIntent] || 'Reproduce with a synthetic fixture and verify routing, data and wording.',
    status: 'REQUIRES_HUMAN_REVIEW' };
  current.negativeRatings++;
  totals.set(key, current);
}
console.log(JSON.stringify([...totals.values()].sort((a, b) => b.negativeRatings - a.negativeRatings), null, 2));
