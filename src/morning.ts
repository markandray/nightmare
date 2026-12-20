import { replayCommand, replayAdvice } from './replay-command.ts';
export type Summary = {
  run: string;
  scenario: string;
  started: number;
  ended: number;
  activeMs?: number;
  passed: boolean;
  ready?: boolean;
  decision: string;
  unique?: number;
  novel?: number;
  failures?: number;
  newFailures?: number;
  cause?: string;
  reduction?: string;
  calls?: number;
  replies?: number;
  verified?: number;
  gate?: string;
  issues?: string[];
  docker?: number;
  seed?: number;
  focus?: boolean;
};

type Shift = {
  start: number;
  end: number;
  finished?: number;
  reason?: string;
  trial?: boolean;
  sha?: string;
  limit: number;
  used: number;
  rows: Summary[];
  pending?: { run: string };
  unknownMs?: number;
};

type Metric =
  | 'unique'
  | 'novel'
  | 'failures'
  | 'newFailures'
  | 'calls'
  | 'replies'
  | 'verified'
  | 'docker';

const utc = (ms: number) => new Date(ms).toISOString();
const duration = (ms: number) => `${(ms / 1000).toFixed(3)}s`;
const text = (value: string) =>
  value.replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim();
const link = (run: string, file: string, label: string) =>
  `[${label}](../../crew/${encodeURIComponent(run)}/${file})`;

function total(rows: Summary[], key: Metric): string {
  const values = rows.flatMap((row) =>
    row[key] === undefined ? [] : [row[key]],
  );
  if (!values.length) return 'not reported';
  return `${values.reduce((a, b) => a + b, 0)}${values.length < rows.length ? ' (partial)' : ''}`;
}

function result(row: Summary): string {
  if (row.ready === false) return 'not ready';
  return row.passed ? 'pass' : 'fail';
}

function timing(s: Shift, stop: number): string {
  const active = s.rows.reduce((sum, row) => sum + (row.activeMs ?? 0), 0);
  const unknown = s.unknownMs ?? 0;
  const elapsed = Math.max(0, stop - s.start);
  const incomplete = s.rows.some((row) => row.activeMs === undefined);
  const residual = elapsed - active - unknown;
  const idle =
    s.pending || incomplete || residual < 0
      ? 'not measurable'
      : duration(residual);
  return (
    `Wall: ${duration(elapsed)} · Active: ${duration(active)}${incomplete ? ' (partial)' : ''} · ` +
    `Downtime/unknown (including interrupted attempts): ${duration(unknown)} · Idle: ${idle} (includes scheduler overhead)`
  );
}

function evidence(row: Summary): string {
  const artifact = (file: string, label: string) => link(row.run, file, label);
  const links = [
    artifact('workload.json', 'workload'),
    artifact('checks-1.json', 'checks'),
  ];
  if (row.reduction) links.push(artifact('reduction.json', 'reduction'));
  if (row.gate || row.issues) links.push(artifact('quality.json', 'quality'));
  if (row.verified !== undefined)
    links.push(artifact('verification.json', 'verification'));
  return links.join(' · ');
}

function failure(row: Summary): string {
  const cause = row.cause ? `Hypothesis: ${text(row.cause)}` : 'Cause unknown';
  const reduction = row.reduction ? ` · Reduction: ${text(row.reduction)}` : '';
  return `- **${text(row.run)}** (${text(row.scenario)}, ${result(row)}): ${cause}${reduction} · ${evidence(row)}`;
}

function ledger(row: Summary): string {
  const activity = link(row.run, 'activity.jsonl', text(row.run));
  return (
    `| ${activity} | ${text(row.scenario)}${row.focus ? ' (focus)' : ''} | ${row.seed ?? '—'} | ` +
    `${result(row)} | ${text(row.gate ?? '—')} | ${text(row.decision)} |`
  );
}

function gates(rows: Summary[]): string {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const gate = row.gate || 'not reported';
    counts.set(gate, (counts.get(gate) ?? 0) + 1);
  }
  return (
    [...counts].map(([gate, count]) => `${text(gate)}: ${count}`).join(' · ') ||
    'no runs'
  );
}

// Tirion's priority order. Preserve chronological order among equal priorities.
export function priority(row: Pick<Summary, 'passed' | 'ready' | 'failures' | 'verified'>) {
  if (!row.passed) return 0;
  if (row.ready === false) return 1;
  if (row.failures) return 2;
  if (row.verified) return 3;
  return 4;
}

function replaySection(rows: Summary[]): string[] {
  const first = rows.reduce<Summary | undefined>((best, row) =>
    priority(row) < (best ? priority(best) : 4) ? row : best, undefined);
  if (!first) return [];
  const cmd = replayCommand(first.scenario, first.seed);
  return [
    '## Replay first flagged run',
    '',
    text(first.run),
    '',
    ...(cmd ? ['```sh', cmd, '```', '', replayAdvice]
      : ['Replay unavailable. Check the recorded scenario and seed.']),
    '',
  ];
}

function actions(s: Shift, failures: Summary[], issues: string[]): string[] {
  const out: string[] = [];
  if (!s.rows.length)
    out.push(
      'No completed evidence. Check the runner and schedule a complete shift.',
    );
  if (s.pending)
    out.push(
      `Inspect ${link(s.pending.run, 'activity.jsonl', 'pending activity')} before retrying; pending time is unmeasured.`,
    );
  if (s.rows.some((r) => r.ready === false))
    out.push(
      'Check each blocked decision. Match repaired bytes to the analyzed revision and rerun affected seeds.',
    );
  if (failures.some((r) => r.failures))
    out.push(
      'Replay failing inputs in restricted Docker, check reductions, and turn confirmed failures into regression tests.',
    );
  if (
    issues.length ||
    s.rows.some((r) => r.gate && !/^(ok|pass|passed)$/i.test(r.gate))
  )
    out.push(
      'Review Sonar findings and resolve non-passing gates before merging.',
    );
  if (s.rows.some((r) => (r.calls ?? 0) > (r.verified ?? 0)))
    out.push(
      'Inspect repair replies and verification evidence; do not accept unverified changes.',
    );
  if (s.trial)
    out.push('Run a full non-trial shift before drawing release conclusions.');
  return (
    out.length
      ? out
      : [
          'Review the ledger and verification artifacts before approving changes; observed passes do not prove correctness.',
        ]
  ).map((a) => `- ${a}`);
}

export function morning(id: string, s: Shift, now: number): string {
  const rows = s.rows;
  const stop = s.finished ?? now;
  const metric = (key: Metric) => total(rows, key);
  const failures = rows.filter(
    (r) => !r.passed || r.ready === false || (r.failures ?? 0) > 0,
  );
  const issues = [
    ...new Set(
      rows
        .flatMap((r) => r.issues ?? [])
        .map(text)
        .filter(Boolean),
    ),
  ];
  return [
    `# Morning report — ${text(id)}${s.trial ? ' — INTENTIONAL TRIAL' : ''}`,
    '',
    `UTC start: ${utc(s.start)} · ${s.finished === undefined ? 'As of' : 'Finished'}: ${utc(stop)} · Planned end: ${utc(s.end)}`,
    `Reason: ${text(s.reason ?? (s.finished === undefined ? 'in progress' : 'not reported'))} · Revision: ${s.sha ?? 'not reported'}`,
    timing(s, stop),
    '',
    '## Observations',
    '',
    `- Completed runs: ${rows.length} · Local passes: ${rows.filter((r) => r.passed).length} · Not ready: ${rows.filter((r) => r.ready === false).length}`,
    `- Unique generated inputs observed by candidate (excluding controls and reduction probes, deduplicated across runs): ${metric('unique')} · Semantic coverage gains: ${metric('novel')}`,
    `- New failing input keys: ${metric('newFailures')} · Total failing observations: ${metric('failures')} (not separate defects)`,
    `- Repairs dispatched: ${metric('calls')} · Replies: ${metric('replies')} · Verified: ${metric('verified')}`,
    `- Tirion reservations: ${s.used}/${s.limit} (not tokens) · Docker launches: ${metric('docker')}`,
    `- Sonar gates: ${gates(rows)}`,
    ...issues.map((issue) => `  - ${issue}`),
    '',
    ...replaySection(rows),
    '## Failures and readiness',
    '',
    ...(failures.length
      ? failures.map(failure)
      : [
          rows.length
            ? 'No failures reported.'
            : 'No completed runs; no verdict.',
        ]),
    '',
    '## Unresolved risks and human actions',
    '',
    ...actions(s, failures, issues),
    '',
    '## Latest 25 runs',
    '',
    '| Run / activity | Scenario | Seed | Result | Gate | Decision |',
    '|---|---|---:|---|---|---|',
    ...rows.slice(-25).reverse().map(ledger),
    '',
    '[Full log](state.json)',
    '',
  ].join('\n');
}
