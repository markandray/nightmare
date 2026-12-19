import { createHash } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { cleanCheckpoint, cleanEvent } from './clean.ts';
import { snapshots } from './snapshots.ts';

const iso = (ms: number) => new Date(ms).toISOString();
const digest = (data: string) =>
  createHash('sha256').update(data).digest('hex');
function check(ok: unknown, error: string): asserts ok {
  if (!ok) throw Error(error);
}
function count(n: unknown): number {
  check(
    typeof n === 'number' && Number.isSafeInteger(n) && n >= 0,
    'Invalid evidence count',
  );
  return n;
}
function lines(file: string) {
  return readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean);
}
function directory(path: string) {
  check(lstatSync(path).isDirectory(), 'Expected a local directory');
}

type Batch = {
  scenario: string;
  index: number;
  run: string;
  started: number;
  ended: number;
  sha256?: string;
  seed: number;
  ready?: boolean;
  passed: boolean;
  checks: number;
  unique: number;
  failures: number;
  verified: number;
  activeMs: number;
  gate?: string;
};
function cleanBatch(id: string, row: Batch, first: number, end: number) {
  const index = count(row.index);
  const run = 'overnight-' + id + '-' + index;
  check(
    row.run === run &&
      ['duplicate', 'stock', 'recovery'].includes(row.scenario),
    'Unexpected batch',
  );
  const started = count(row.started),
    ended = count(row.ended);
  check(
    first <= started && started <= ended && ended <= end,
    'Invalid batch chronology',
  );
  const dir = join('runs', 'crew', run);
  directory(dir);
  const events = lines(join(dir, 'activity.jsonl'))
    .map(cleanEvent)
    .filter((e) => e !== null);
  const checkpoints = lines(join(dir, 'checkpoints.jsonl')).map(
    cleanCheckpoint,
  );
  check(
    events.length && checkpoints.length,
    'Missing activity or Omega checkpoints',
  );
  let previous = started;
  for (const event of events) {
    const time = Date.parse(event.time);
    check(time >= previous && time <= ended, 'Invalid activity chronology');
    previous = time;
  }
  const candidate = join(dir, 'candidate.ts');
  if (row.sha256 || row.passed) {
    check(
      row.sha256 === digest(readFileSync(candidate, 'utf8')),
      'Candidate hash mismatch',
    );
  }
  check(
    Number.isFinite(row.activeMs) && row.activeMs >= 0,
    'Missing active time',
  );
  return {
    index,
    scenario: row.scenario,
    seed: count(row.seed),
    start: iso(started),
    end: iso(ended),
    activeMs: row.activeMs,
    unique: count(row.unique),
    failures: count(row.failures),
    checks: count(row.checks),
    localPass: row.passed === true,
    ready: row.ready === true,
    verifiedRepairs: count(row.verified),
    candidateSHA256: row.sha256 || null,
    gate: ['OK', 'ERROR', 'WARN'].includes(row.gate ?? '')
      ? row.gate
      : 'UNKNOWN',
    events,
    checkpoints,
  };
}

function build(id: string, dir: string) {
  const state = snapshots(join('runs', 'overnight', id)).read();
  check(
    state.batches && state.finished && !state.pending && state.rows?.length,
    'Expected a finished adaptive schedule',
  );
  check(
    typeof state.sha === 'string' && /^[a-f0-9]{40}$/.test(state.sha),
    'Missing Git revision',
  );
  const start = count(state.start),
    end = count(state.finished);
  let previous = start,
    prior = -1;
  const totals = {
    passes: 0,
    ready: 0,
    inputs: 0,
    failures: 0,
    repairs: 0,
    calls: 0,
    docker: 0,
    activeMs: 0,
    maxGapMs: 0,
  };
  const log = createHash('sha256');
  for (const row of state.rows) {
    const batch = cleanBatch(id, row, previous, end);
    check(batch.index === prior + 1, 'Missing or repeated adaptive batch');
    prior = batch.index;
    totals.maxGapMs = Math.max(totals.maxGapMs, row.started - previous);
    previous = row.ended;
    totals.passes += Number(batch.localPass);
    totals.ready += Number(batch.ready);
    totals.inputs += batch.unique;
    totals.failures += batch.failures;
    totals.repairs += batch.verifiedRepairs;
    totals.calls += batch.events.filter((e) => e.step === 'tirion').length;
    totals.docker += batch.events.filter((e) => e.step === 'docker').length;
    totals.activeMs += batch.activeMs;
    const line = JSON.stringify(batch) + '\n';
    appendFileSync(join(dir, 'batches.jsonl'), line);
    log.update(line);
  }
  const unknown = count(state.unknownMs ?? 0);
  const wall = end - start;
  const label = state.trial
    ? 'Intentional fault trial'
    : wall < 21600000
      ? 'Short run'
      : 'Extended run';
  const reason = [
    'Deadline reached',
    'Batch budget reached',
    'Repeated execution failures',
    'Low disk space',
    'No new inputs in six investigations',
  ].includes(state.reason)
    ? state.reason
    : 'Other';
  const seconds = (ms: number) => (ms / 1000).toFixed(3) + ' s';
  const summary = [
    '# Nightmare · ' + label,
    '',
    'Recorded Git HEAD `' + state.sha + '`',
    '',
    'UTC window from ' +
      iso(start) +
      ' to ' +
      iso(end) +
      '. Stop reason — ' +
      reason +
      '.',
    '',
    '| Measurement | Result |',
    '| --- | ---: |',
    '| Wall time | ' + seconds(wall) + ' |',
    '| Active investigation time | ' + seconds(totals.activeMs) + ' |',
    '| Unknown time | ' + seconds(unknown) + ' |',
    '| Largest gap between batch starts and prior finishes | ' +
      seconds(totals.maxGapMs) +
      ' |',
    '| Completed batches | ' + state.rows.length + ' |',
    '| Local passes | ' + totals.passes + ' |',
    '| Eligible for human review | ' + totals.ready + ' |',
    '| Unique generated inputs | ' + totals.inputs + ' |',
    '| Failing observations | ' + totals.failures + ' |',
    '| Verified repairs | ' + totals.repairs + ' |',
    '| Tirion dispatches | ' + totals.calls + ' |',
    '| Docker launches | ' + totals.docker + ' |',
    '',
    'See [the batch log](batches.jsonl) for UTC activity, Omega checkpoint order, seeds, candidate hashes and gate snapshots. A failing input can occur more than once. A local pass does not authorize a merge.',
    '',
    'Elapsed time alone cannot establish unattended operation. Checksums detect changes relative to this export. They do not authenticate the original run.',
    '',
  ].join('\n');
  writeFileSync(join(dir, 'README.md'), summary);
  writeFileSync(
    join(dir, 'SHA256SUMS'),
    digest(summary) + '  README.md\n' + log.digest('hex') + '  batches.jsonl\n',
  );
}

export function exportEvidence(requested: string) {
  check(
    typeof requested === 'string' && /^[\w-]{1,32}$/.test(requested),
    'Supply a valid schedule ID',
  );
  const root = join('runs', 'evidence');
  directory('runs');
  directory(join('runs', 'overnight'));
  const entry = readdirSync(join('runs', 'overnight'), { withFileTypes: true })
    .find(item => item.isDirectory() && item.name === requested);
  check(entry, 'Unknown schedule');
  const id = entry.name;
  directory(join('runs', 'overnight', id));
  directory(join('runs', 'crew'));
  mkdirSync(root, { recursive: true });
  directory(root);
  const target = join(root, id);
  check(
    !existsSync(target),
    'Evidence already exists. Preserve the original export.',
  );
  const temp = mkdtempSync(join(root, '.building-'));
  try {
    build(id, temp);
    renameSync(temp, target);
    return target;
  } finally {
    if (existsSync(temp)) rmSync(temp, { recursive: true, force: true });
  }
}
