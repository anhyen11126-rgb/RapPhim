import { readFileSync } from 'node:fs';
import { removeVietnameseTones } from './intentService.js';

const commonWords = new Set('a an and can for i in is it me my of on or the to what with you ban cac cho co cua da gi giup la minh mot nao nay nhung o thi toi va voi'.split(' '));
const terms = text => new Set((removeVietnameseTones(text).match(/[a-z]{2,}/g) || [])
  .filter(word => !commonWords.has(word)));
const maxExampleBytes = 640;

export function customerExampleEligibility(row) {
  if (!row.input || !row.rubric || !row.entities?.instruction) return 'missing_fields';
  if (row.group === 'privacy') return 'authorization_boundary';
  // This development family labels every edit as date-only, but its windows
  // can include a new time-of-day or hour bound.
  if (row.family === 'revise_day') return 'ambiguous_edit_label';
  return null;
}

let index;
let communicationIndex;

function communicationEntries() {
  if (communicationIndex) return communicationIndex;
  const file = new URL('../../../data/aven/communication-development.jsonl', import.meta.url);
  const entries = new Map();
  for (const line of readFileSync(file, 'utf8').trim().split('\n')) {
    const { utterance:question, intent:family, language, handling:rubric } = JSON.parse(line);
    const key = `${family}:${removeVietnameseTones(question)}`;
    if (!entries.has(key)) entries.set(key, { question, language, family, rubric, keywords:terms(question) });
  }
  return communicationIndex = [...entries.values()];
}

function developmentIndex() {
  if (index) return index;
  const url = new URL('../../../data/aven/development.jsonl', import.meta.url);
  const entries = new Map();
  const frequency = new Map();
  let contents;
  try {
    contents = readFileSync(url, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    console.warn('[AVEN examples] Development corpus is unavailable');
    return index = { entries: [], frequency };
  }
  for (const line of contents.trim().split('\n').filter(Boolean)) {
    const row = JSON.parse(line);
    if (customerExampleEligibility(row)) continue;
    const { input, entities, language, rubric, family, tool } = row;
    const lastSentence = entities.instruction.replace(/[đĐ]/g, 'd');
    const suffix = removeVietnameseTones(input).lastIndexOf(removeVietnameseTones(lastSentence));
    const question = input.slice(0, suffix < 0 ? input.length : suffix).trim();
    const key = `${family}:${removeVietnameseTones(question)}`;
    if (entries.has(key)) continue;
    const keywords = terms(question);
    entries.set(key, { question, language, family, tool, rubric, keywords });
    for (const word of keywords) frequency.set(word, (frequency.get(word) || 0) + 1);
  }
  index = { entries: [...entries.values()], frequency };
  return index;
}

export function retrieveCustomerExamples(question, language, { previous = [], limit, communication = false } = {}) {
  const keywords = terms(question);
  if (keywords.size < 2) return [];
  const lastUser = previous.findLast(turn => turn.speaker === 'user');
  const priorKeywords = terms(lastUser?.text || '');
  const clauseTerms = removeVietnameseTones(question).split(/[.!?;]+|\b(?:also|separately|ngoai ra|dong thoi|voi lai)\b/i)
    .map(terms).filter(clause => clause.size >= 3);
  const clauses = clauseTerms.length;
  const cap = limit ?? Math.min(5, Math.max(1, clauses + Number(keywords.size < 7 && priorKeywords.size > 0)));
  if (cap < 1) return [];
  const { entries, frequency } = developmentIndex();
  const conversational = communication ? communicationEntries() : [];
  const bestByFamily = new Map();
  for (const entry of [...entries, ...conversational]) {
    const languageWeight = entry.language === language ? 1 : entry.language === 'mixed' ? 0.96 : 0.87;
    let score = 0;
    for (const query of clauses > 1 ? clauseTerms : [keywords]) {
      const shared = [...entry.keywords].filter(word => query.has(word));
      if (shared.length < 2 || shared.length / entry.keywords.size < 0.34 || shared.length / query.size < 0.35) continue;
      const contextualMatches = shared.length < 4 ? [...entry.keywords].filter(word => !keywords.has(word) && priorKeywords.has(word)).length : 0;
      if (shared.length + contextualMatches < 3) continue;
      const relevance = shared.reduce((sum, word) => sum + Math.log(1 + entries.length / (frequency.get(word) || 1)), 0) /
        Math.sqrt(entry.keywords.size * query.size) * languageWeight + Math.min(contextualMatches, 3) * 0.08;
      score = Math.max(score, relevance);
    }
    if (!score) continue;
    if (score > (bestByFamily.get(entry.family)?.score ?? 0)) bestByFamily.set(entry.family, { entry, score });
  }
  const ranked = [...bestByFamily.values()].sort((a, b) => b.score - a.score);
  const examples = [];
  const handling = new Set();
  let bytes = 2;
  for (const { entry, score } of ranked) {
    if (score < ranked[0].score * 0.65 || examples.length >= cap) break;
    if (handling.has(entry.rubric)) continue;
    const sample = { question: entry.question.slice(0, 110), handling: entry.rubric.slice(0, 120) };
    const size = Buffer.byteLength(JSON.stringify(sample)) + 1;
    if (bytes + size > maxExampleBytes) continue;
    bytes += size;
    handling.add(entry.rubric);
    examples.push(sample);
  }
  return examples;
}
