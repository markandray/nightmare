import { brief } from './brief.ts';
import { exportEvidence } from './evidence.ts';
import {
  stopReason,
  defaultBatches,
  maxBatches,
  defaultSeconds,
} from './limits.ts';
import { snapshots } from './snapshots.ts';
import { choose } from './adaptive.ts';
import { History } from './history.ts';
import { morning, type Summary } from './morning.ts';
import { inspectGate } from './quality.ts';
const history = new History();
const gates = new Map<string, Awaited<ReturnType<typeof inspectGate>>>();
const cachedGate: typeof inspectGate = async (sha, file, hash) => {
  const key = sha + file + hash;
  const old = gates.get(key);
  if (old && Date.now() - Date.parse(old.checkedAt) < 600000) return old;
  const result = await inspectGate(sha, file, hash);
  if (result.gate !== 'UNKNOWN') gates.set(key, result);
  return result;
};
import { revision } from './revision.ts';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statfsSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { nextSlot, summarize } from './timing.ts';
import { watch, save } from './watch.ts';
import type { Scenario } from './lab.ts';

const {
  positionals: [id, ...extra],
  values,
} = parseArgs({
  allowPositionals: true,
  options: {
    duration: { type: 'string' },
    trial: { type: 'boolean' },
    export: { type: 'boolean' },
    batches: { type: 'string' },
    interval: { type: 'string' },
    calls: { type: 'string' },
    seed: { type: 'string' },
  },
});
if (!/^[\w-]{1,32}$/.test(id ?? '') || extra.length)
  throw Error(
    'Usage: npm run overnight -- ID [--duration seconds --interval seconds --calls N]',
  );
const root = join('runs', 'overnight', id);
const file = join(root, 'state.json');
const store = snapshots(root);
const scenarios: Scenario[] = ['duplicate', 'stock', 'recovery'];
const iso = (time: number) => new Date(time).toISOString();
type Slot = {
  index: number;
  due: number;
  run: string;
  scenario: Scenario;
  started: number;
  count: number;
};
type Row = Slot &
  Summary & {
    generated?: number;
    ready?: boolean;
    ended: number;
    passed: boolean;
    checks: number;
    decision: string;
    sha256?: string;
  };
type State = {
  batches?: number;
  trial?: boolean;
  export?: boolean;
  reason?: string;
  unknownMs?: number;
  seed?: number;
  sha?: string;
  reserved?: string[];
  start: number;
  end: number;
  interval: number;
  limit: number;
  used: number;
  rows: Row[];
  pending?: Slot;
  finished?: number;
};
const stop = new AbortController();
for (const signal of ['SIGTERM', 'SIGINT'])
  process.on(signal, () => stop.abort());

function number(
  value: string | undefined,
  fallback: number,
  min: number,
  max: number,
) {
  const n = value === undefined ? fallback : Number(value);
  if (!Number.isSafeInteger(n) || n < min || n > max)
    throw Error('Expected an integer between ' + min + ' and ' + max);
  return n;
}
function load(): State {
  if (existsSync(file)) {
    if (Object.keys(values).length)
      throw Error(
        'Resume with the ID alone to preserve the schedule and budget',
      );
    return store.read();
  }
  const start = Date.now();
  if (
    values.trial &&
    (values.interval ||
      values.calls !== '1' ||
      !values.duration ||
      Number(values.duration) > 180)
  )
    throw Error('Trial requires --duration 1..180 --calls 1 without interval');
  return {
    seed: number(
      values.seed,
      createHash('sha256').update(id).digest().readUInt32BE(),
      0,
      0xffffffff,
    ),
    sha: revision(),
    reserved: [],
    batches:
      values.interval === undefined
        ? number(
            values.batches,
            values.trial ? 2 : defaultBatches,
            1,
            values.trial ? 3 : maxBatches,
          )
        : undefined,
    trial: values.trial,
    export: values.export,
    start,
    end: start + 1000 * number(values.duration, defaultSeconds, 1, 86400),
    interval: 1000 * number(values.interval, 900, 5, 86400),
    limit: number(values.calls, 2, 0, 20),
    used: 0,
    rows: [],
  };
}
function checkpoint(state: State) {
  store.write(state, stop.signal.aborted || !state.batches);
  if (state.batches)
    return save(join(root, 'morning.md'), morning(id, state, Date.now()));
  const { passed, total, skipped, activeMs } = summarize(state, Date.now());
  const report = [
    '# Nightmare · ' + id,
    '',
    'Window ' + iso(state.start) + ' — ' + iso(state.end),
    state.finished
      ? 'Closed ' + iso(state.finished)
      : 'Incomplete · resume with the same ID',
    '',
    passed +
      ' passed · ' +
      (state.rows.length - passed) +
      ' failed · ' +
      state.rows.length +
      ' of ' +
      total +
      ' scheduled runs recorded',
    skipped +
      ' skipped · ' +
      (activeMs / 1000).toFixed(1) +
      ' seconds in completed slots (excludes waits between slots)',
    'Tirion requests reserved ' + state.used + ' / ' + state.limit,
    '',
    'Generated traces completed ' +
      state.rows.reduce((n, r) => n + (r.generated ?? 0), 0),
    'Base seed ' +
      (state.seed ?? 'legacy') +
      ' · revision ' +
      (state.sha ?? 'unknown'),
    '',
    '| Started UTC | Run | Scenario | Attempts | Checks | Result |',
    '|---|---|---|---:|---:|---|',
    ...state.rows.map(
      (r) =>
        '| ' +
        iso(r.started) +
        ' | [' +
        r.run +
        '](../../crew/' +
        r.run +
        '/activity.jsonl) | ' +
        r.scenario +
        ' | ' +
        r.count +
        ' | ' +
        r.checks +
        ' | ' +
        ((r.passed ? 'Local pass · ' : 'Failed · ') + r.decision) +
        ' |',
    ),
    '',
    'Local simulations only. Review repairs before merging.',
  ];
  if (state.pending) report.push('Unfinished slot ' + state.pending.run);
  save(join(root, 'morning.md'), report.join('\n') + '\n');
}
function reserve(state: State, key: string) {
  if (
    stop.signal.aborted ||
    Date.now() >= state.end ||
    state.reserved?.includes(key) ||
    state.used >= state.limit
  )
    return false;
  state.used++;
  state.reserved?.push(key);
  checkpoint(state);
  return true;
}
function slot(
  index: number,
  due: number,
  sequence: number,
  scenario = scenarios[sequence % 3],
): Slot {
  const min = scenario === 'stock' ? 4 : 2;
  return {
    index,
    due,
    scenario,
    run: 'overnight-' + id + '-' + index,
    started: Date.now(),
    count: min + (Math.floor(sequence / 3) % (11 - min)),
  };
}
const seen = new Set<string>();
function remember(run: string) {
  const path = join('runs', 'crew', run, 'workload.json');
  if (existsSync(path)) {
    for (const trace of JSON.parse(readFileSync(path, 'utf8')).traces)
      seen.add(trace.key);
  }
}
async function execute(state: State, item: Slot) {
  const dir = join('runs', 'crew', item.run);
  const previous = state.rows.findLast(
    (r) => r.scenario === item.scenario && r.passed,
  );
  try {
    const cached = previous
      ? readFileSync(join('runs', 'crew', previous.run, 'candidate.ts'), 'utf8')
      : undefined;
    if (
      cached !== undefined &&
      createHash('sha256').update(cached).digest('hex') !== previous?.sha256
    )
      throw Error('Prior candidate changed');
    const trial =
      state.trial && item.index === 0
        ? readFileSync('examples/payment-candidate.ts', 'utf8').replace(
            'if (cart.orders.includes',
            'if (cart.orders.length < 4 && cart.orders.includes',
          )
        : undefined;
    const result = await watch(
      dir,
      item.scenario,
      item.count,
      (key) => reserve(state, key),
      trial ?? cached,
      undefined,
      state.seed === undefined || !state.sha
        ? undefined
        : {
            seed: (state.seed + item.index) >>> 0,
            seen: state.batches ? history.seen : seen,
            covered: state.batches ? history.covered : undefined,
            focus: history.focus.get(item.scenario),
            gate: cachedGate,
            trial: Boolean(trial),
            canReduce: () => Date.now() < state.end && !stop.signal.aborted,
            sha: state.sha,
          },
    );
    return { ...item, ...result, ended: Date.now() };
  } catch (error) {
    console.error(item.run, error);
    mkdirSync(dir, { recursive: true });
    save(
      join(dir, 'failure.txt'),
      `Overnight run failed. ${error instanceof Error ? error.message : String(error)}`,
    );
    return {
      ...item,
      ended: Date.now(),
      passed: false,
      checks: 0,
      decision: 'Execution failed',
    };
  }
}
async function schedule() {
  mkdirSync(root, { recursive: true });
  const state = load();
  if (state.finished) {
    setOutcome(state);
    return;
  }
  if (state.sha && state.sha !== revision())
    throw Error('Resume on the same Git revision');
  for (const row of state.rows) {
    if (state.batches) history.observe(row.run, row.scenario);
    else remember(row.run);
  }
  if (state.batches)
    state.unknownMs =
      (state.unknownMs ?? 0) +
      Math.max(0, Date.now() - (state.rows.at(-1)?.ended ?? state.start));
  checkpoint(state);
  while (!stop.signal.aborted && Date.now() < state.end) {
    const disk = statfsSync(root);
    const reason =
      state.batches &&
      stopReason(state.rows, state.batches, disk.bavail * disk.bsize);
    if (reason) {
      state.reason = reason;
      state.finished = Date.now();
      break;
    }
    const next =
      state.pending ??
      (state.batches
        ? { index: state.rows.length, due: Date.now() }
        : nextSlot(
            state.start,
            state.end,
            state.interval,
            Date.now(),
            state.rows.at(-1)?.index ?? -1,
          ));
    const wait = (next?.due ?? state.end) - Date.now();
    if (wait > 0) {
      await delay(wait, undefined, { signal: stop.signal }).catch((error) => {
        if (!stop.signal.aborted) throw error;
      });
      continue;
    }
    if (!next) break;
    if (!state.pending) {
      const item = slot(
        next.index,
        next.due,
        state.rows.length,
        state.batches ? choose(state.rows) : undefined,
      );
      if (existsSync(join('runs', 'crew', item.run)))
        throw Error('Run ID already in use');
      state.pending = item;
      checkpoint(state);
    }
    const tick = performance.now();
    const row = await execute(state, state.pending);
    if (state.batches)
      Object.assign(row, history.observe(row.run, row.scenario), {
        activeMs: performance.now() - tick,
        ended: Date.now(),
      });
    else remember(row.run);
    state.rows.push(row);
    delete state.pending;
    checkpoint(state);
    console.log(
      iso(row.ended),
      row.run,
      row.scenario,
      row.passed ? 'passed' : 'failed',
      row.checks,
    );
  }
  if (Date.now() >= state.end) {
    state.finished = Date.now();
    state.reason = 'Deadline reached';
  }
  checkpoint(state);
  if (state.batches && state.finished && !state.pending)
    save(join(root, 'morning.html'), brief(id, state));
  if (state.export && state.finished && state.rows.length && !state.pending)
    console.log(exportEvidence(id));
  setOutcome(state);
}
function setOutcome(state: State) {
  if (
    state.reason === 'Low disk space' ||
    state.rows.some((r) => !r.passed) ||
    state.pending ||
    !state.rows.length
  )
    process.exitCode = 1;
}
// A loopback lease disappears on crash and prevents two schedulers spending the same budget.
const lease = createServer((socket) => socket.destroy());
lease.listen(4318, '127.0.0.1');
await once(lease, 'listening');
try {
  await schedule();
  console.log(join(root, 'morning.md'));
} finally {
  lease.close();
}
