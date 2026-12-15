import { readFileSync } from 'node:fs';
import { customerExampleEligibility, retrieveCustomerExamples } from '../src/services/ai/customerExamples.js';

const read = name => readFileSync(new URL(`../data/aven/${name}.jsonl`, import.meta.url), 'utf8')
  .trim().split('\n').map(JSON.parse);
const development = read('development');
const validation = read('validation');
const holdout = read('holdout');
const exclusions = {};
const byHandling = new Map();
const normalize = value => value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd')
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const owners = new Map();
const crossPartitionFamilies = new Set();
const partitions = {};
for (const [name, rows] of Object.entries({ development, validation, holdout })) {
  const families = new Set();
  const frames = new Set();
  for (const row of rows) {
    const owner = owners.get(row.family);
    if (owner && owner !== name) crossPartitionFamilies.add(row.family);
    owners.set(row.family, name);
    families.add(row.family);
    const frame = normalize(row.input).replace(normalize(row.entities.instruction), '').replace(normalize(row.entities.requestValue), '_').trim();
    frames.add(`${row.family}:${frame}`);
  }
  partitions[name] = { rows: rows.length, families: families.size, frames: frames.size };
}
for (const row of development) {
  const reason = customerExampleEligibility(row);
  if (reason) exclusions[reason] = (exclusions[reason] || 0) + 1;
  const key = row.rubric.slice(0, 120);
  byHandling.set(key, new Set([...(byHandling.get(key) || []), ...row.tool.split('+')]));
}

const configurations = ['none', 'one', 'three', 'five', 'adaptive'];
const scores = Object.fromEntries(configurations.map(key => [key, { rowsWithExamples: 0, toolCoverage: 0,
  relevantExamples: 0, examples: 0, bytes: 0, maximum: 0 }]));
for (const row of validation) {
  const previous = row.previousContext.map(turn => ({ speaker: turn.role, text: turn.text }));
  const expected = new Set(row.tool.split('+'));
  for (const [index, name] of configurations.entries()) {
    const score = scores[name];
    const examples = retrieveCustomerExamples(row.input, row.language, { previous, limit: [0, 1, 3, 5][index] });
    const covered = new Set();
    for (const example of examples) {
      const relevant = [...(byHandling.get(example.handling) || [])].filter(tool => expected.has(tool));
      if (relevant.length) score.relevantExamples++;
      for (const tool of relevant) covered.add(tool);
    }
    if (examples.length) score.rowsWithExamples++;
    if (covered.size === expected.size) score.toolCoverage++;
    score.examples += examples.length;
    score.bytes += examples.length ? Buffer.byteLength(JSON.stringify(examples)) : 0;
    score.maximum = Math.max(score.maximum, examples.length);
  }
}
console.log(JSON.stringify({ partitions, crossPartitionFamilies: [...crossPartitionFamilies], exclusions,
  retrievalValidation: { rows: validation.length, scores } }, null, 2));
