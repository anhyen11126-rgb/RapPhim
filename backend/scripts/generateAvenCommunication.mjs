import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { communicationRows } from '../data/aven/communicationScenarios.mjs';

const rows = communicationRows();
assert.equal(rows.length, 2150);
assert.equal(new Set(rows.map(row => row.id)).size, rows.length);
const languages = Object.groupBy(rows, row => row.language);
assert.deepEqual(['vi','en','mixed'].map(language => languages[language].length), [1290,645,215]);
writeFileSync(new URL('../data/aven/communication-development.jsonl', import.meta.url),
  rows.map(row => JSON.stringify(row)).join('\n') + '\n');
console.log(JSON.stringify({
  rows:rows.length, distinctInputs:new Set(rows.map(row=>row.input)).size,
  withContext:rows.filter(row=>row.context.length).length,
  counts:Object.fromEntries(Object.entries(Object.groupBy(rows,row=>row.intent)).map(([intent, items])=>[intent,items.length])),
}));
