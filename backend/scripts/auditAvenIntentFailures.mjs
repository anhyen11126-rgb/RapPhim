import { readFileSync } from 'node:fs';

const inputs = process.argv.slice(2);
const baselineAt = inputs.indexOf('--baseline');
const files = baselineAt < 0 ? inputs : inputs.slice(0, baselineAt);
if (!files.length) throw new Error('Pass the validation and holdout evaluator reports');
const readReport = path => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
const intentFailures = report => report.failures.filter(row => row.actualIntent !== row.expectedIntent);
const baseline = new Map((baselineAt < 0 ? [] : inputs.slice(baselineAt + 1)).map(file => {
  const report = readReport(file);
  return [report.split, new Map(intentFailures(report).map(row => [row.id, row]))];
}));
const summaries = [];
const cases = [];
for (const file of files) {
  const report = readReport(file);
  const families = new Map();
  const reasons = {};
  const prior = baseline.get(report.split);
  const current = intentFailures(report);
  const failingIds = new Set(current.map(row => row.id));
  for (const row of current) {
    let reason = 'route_mismatch_cause_unverified';
    if (row.source === 'SECURITY_GUARD') reason = 'safety_route_label_differs';
    else if (row.actualIntent === 'OUT_OF_SCOPE') reason = 'public_request_routed_out_of_scope';
    else if (row.notObserved?.length) reason = 'secondary_route_not_seen_in_trace';
    else if (row.actualIntent === 'GENERAL_CHAT' || row.actualIntent === 'UNKNOWN') reason = 'business_request_routed_to_generic_reply';
    reasons[reason] = (reasons[reason] || 0) + 1;
    const key = `${row.family}: ${row.expectedIntent} -> ${row.actualIntent}`;
    families.set(key, (families.get(key) || 0) + 1);
    cases.push({ split: report.split, ...row, reason,
      ...(prior && { before: prior.get(row.id)?.actualIntent || 'PASS' }) });
  }
  const resolved = prior ? [...prior.values()].filter(row => !failingIds.has(row.id)) : [];
  for (const row of resolved) cases.push({ split: report.split, ...row, before: row.actualIntent,
    actualIntent: row.expectedIntent, reason: 'resolved_in_replay' });
  summaries.push({ split: report.split, mode: report.mode, reasons,
    ...(prior && { resolved: resolved.length, regressed: current.filter(row => !prior.has(row.id)).length }),
    clusters: [...families].sort((a, b) => b[1] - a[1]).map(([routes, count]) => ({ routes, count })) });
}
console.log(JSON.stringify({ summaries, cases }, null, 2));
