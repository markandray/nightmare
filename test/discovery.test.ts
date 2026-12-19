import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { discover } from '../src/discovery.ts';
import { prioritize, inspectGate } from '../src/quality.ts';
import { readiness, planRepair } from '../src/decision.ts';
import { watch } from '../src/watch.ts';
import { verify } from '../src/lab.ts';

const sha = '1'.repeat(40);
const file = 'payment-candidate.ts';
const sample = readFileSync('examples/' + file, 'utf8');
const issue = {
  key: 'fixture',
  severity: 'MAJOR',
  type: 'BUG',
  message: 'Test only',
  component: 'markandray_nightmare:examples/' + file,
  rule: 'test:fixture',
};
const blocked = {
  file,
  sha,
  candidateHash: 'hash',
  matched: true,
  analyzed: sha,
  gate: 'ERROR',
  issues: [issue],
  ready: false,
  checkedAt: 'test',
  reason: 'Test only',
};
const docker = { skip: process.env.NIGHTMARE_DOCKER_TEST !== '1' };

test('seeded workloads reproduce and exclude prior traces across all scenarios', () => {
  for (const scenario of ['duplicate', 'stock', 'recovery'] as const) {
    const batch = discover(scenario, 0, new Set());
    const seen = new Set(batch.map((t) => t.key));
    assert.equal(seen.size, 64);
    assert.deepEqual(discover(scenario, 0, new Set()), batch);
    assert.ok(discover(scenario, 0, seen).every((t) => !seen.has(t.key)));
    assert.equal(seen.size, 64);
    assert.notDeepEqual(discover(scenario, 1, new Set()), batch);
    assert.ok(new Set(batch.map((t) => t.ids.length)).size > 5);
    for (const t of batch) {
      assert.ok(t.ids.length <= 20);
      if (scenario === 'recovery')
        assert.ok(t.interruptions.includes(0) && t.expected.pending?.length);
      if (scenario === 'stock') assert.equal(new Set(t.ids).size, t.ids.length);
    }
  }
  assert.throws(() => discover('stock', -1, new Set()));
});

test('triage ranks and deduplicates findings, excludes stale and unrelated code', async () => {
  const high = { ...issue, key: 'top', severity: 'BLOCKER' };
  assert.deepEqual(prioritize([issue, high, issue]), [high, issue]);
  for (const gate of [
    { ...blocked, analyzed: 'old' },
    { ...blocked, matched: false },
    { ...blocked, issues: [{ ...issue, component: 'other' }] },
  ]) {
    assert.equal(
      planRepair(gate, undefined, 'duplicate', 'invariant', sample),
      null,
    );
    assert.equal(readiness(gate, 'hash', true).ready, false);
  }
  const clean = { ...blocked, ready: true, gate: 'OK', issues: [] };
  assert.ok(readiness(clean, 'hash', true).ready);
  assert.ok(!readiness(clean, 'changed', true).ready);
  assert.ok(!readiness(clean, 'hash', false).ready);
  assert.ok(!(await inspectGate(sha, '../other', '0'.repeat(64))).ready);
});

test(
  'generated combinations expose a test mutant that passes the original suite',
  docker,
  async () => {
    const mutant = sample.replace(
      'if (cart.orders.includes',
      'if (cart.orders.length < 4 && cart.orders.includes',
    );
    const checks = await verify(
      mutant,
      'duplicate',
      discover('duplicate', 421, new Set()),
    );
    assert.equal(checks.cases.length, 78);
    assert.ok(checks.cases.slice(0, 14).every((c) => c.passed));
    assert.ok(checks.cases.slice(14).some((c) => !c.passed));
  },
);

test(
  'Omega routes a fixture finding to a bounded model stub and blocks unreviewed bytes',
  docker,
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'quality-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    let calls = 0;
    const run = () =>
      watch(
        dir,
        'duplicate',
        3,
        () => calls === 0,
        sample,
        async (_, prompt) => {
          calls++;
          assert.match(prompt, /test:fixture/);
          return sample + '\n// test repair';
        },
        {
          sha,
          seed: 32,
          seen: new Set(),
          gate: async (_sha, _file, candidateHash) => ({
            ...blocked,
            candidateHash,
          }),
        },
      );
    const result = await run();
    assert.equal(result.passed, true);
    assert.equal(result.ready, false);
    assert.match(result.decision, /different candidate/);
    assert.deepEqual(await run(), result);
    assert.equal(calls, 1);
    const read = (name: string) =>
      JSON.parse(readFileSync(join(dir, name + '.json'), 'utf8'));
    assert.equal(read('checks-2').cases.length, 62);
    const discoveryKeys = new Set(
      read('checks-2').cases.map((c: { key?: string }) => c.key),
    );
    assert.ok(
      read('verification')
        .checks.cases.slice(14)
        .every((c: { key: string }) => !discoveryKeys.has(c.key)),
    );
  },
);

test('Sonar response parser binds issues, live main head and exact bytes, failing closed on outage', async (t) => {
  const { createHash } = await import('node:crypto');
  const hash = createHash('sha256').update(sample).digest('hex');
  let revision = sha;
  let changed = false;
  let sequence = 0;
  let gate = 'ERROR';
  let head = sha;
  let findings = [issue];
  const request = t.mock.method(globalThis, 'fetch', async (url: URL) => {
    if (url.hostname === 'sonarcloud.io' && url.pathname.endsWith('/search'))
      assert.equal(url.searchParams.get('branch'), 'main');
    if (url.pathname.endsWith('/project_analyses/search'))
      return Response.json({ analyses: [{ key: changed ? String(sequence++) : '0', revision }] });
    if (url.pathname.endsWith('/project_status')) {
      assert.equal(url.searchParams.get('analysisId'), '0');
      return Response.json({ projectStatus: { status: gate } });
    }
    if (url.pathname.endsWith('/search'))
      return Response.json({
        paging: { pageIndex: 1, pageSize: 100, total: findings.length },
        issues: findings,
      });
    if (url.pathname.endsWith('/branches/main'))
      return Response.json({ name: 'main', commit: { sha: head } });
    return Response.json({
      type: 'file',
      encoding: 'base64',
      content: Buffer.from(sample).toString('base64'),
      size: Buffer.byteLength(sample),
    });
  });
  const result = await inspectGate(sha, file, hash);
  assert.equal(result.ready, false);
  assert.deepEqual(result.issues, [issue]);
  findings = [];
  assert.match((await inspectGate(sha, file, hash)).reason, /gate: ERROR/);
  gate = 'OK';
  revision = '3'.repeat(40);
  assert.match((await inspectGate(sha, file, hash)).reason, /does not match/);
  revision = sha;
  changed = true;
  assert.match((await inspectGate(sha, file, hash)).reason, /analysis changed/);
  changed = false;
  assert.ok((await inspectGate(sha, file, hash)).ready);
  assert.ok(!(await inspectGate(sha, file, '0'.repeat(64))).ready);
  head = '2'.repeat(40);
  assert.ok(!(await inspectGate(sha, file, hash)).ready);
  request.mock.mockImplementation(
    async () => new Response(null, { status: 503 }),
  );
  assert.ok(!(await inspectGate(sha, file, hash)).ready);
});

test(
  'stock and recovery holdouts survive real Docker replay with exact expected state',
  docker,
  async () => {
    for (const scenario of ['stock', 'recovery'] as const) {
      const traces = discover(scenario, 0xffffffff, new Set());
      const code = readFileSync(
        'examples/' + scenario + '-candidate.ts',
        'utf8',
      );
      const result = await verify(code, scenario, traces);
      assert.equal(result.passed, true);
      assert.equal(result.cases.filter((c) => 'key' in c).length, 64);
    }
  },
);

test('investigation CLI rejects the old caller-supplied path before creating a run', async () => {
  const { spawnSync } = await import('node:child_process');
  const cli = spawnSync(
    process.execPath,
    ['src/investigate.ts', '../probe', 'stock', '1', '0'],
    { encoding: 'utf8' },
  );
  assert.match(cli.stderr, /Usage: npm run investigate/);
  assert.notEqual(cli.status, 0);
});

test('PR inspection binds Sonar findings, candidate, GitHub head and required app checks', async t => {
  const { createHash } = await import('node:crypto');
  const hash = createHash('sha256').update(sample).digest('hex');
  const repo = { full_name: 'markandray/nightmare' };
  const pull = { state: 'open', head: { sha, repo }, base: { ref: 'main', repo } };
  const analysis = {
    key: '27', base: 'main', commit: { sha }, analysisDate: '2026-12-20T00:00:00Z',
    status: { qualityGateStatus: 'OK' },
  };
  const runs = [
    { name: 'replay', app: { id: 15368 } },
    { name: 'SonarCloud Code Analysis', app: { id: 12526 } },
  ].map(run => ({ ...run, head_sha: sha, status: 'completed', conclusion: 'success' }));
  const issues = [issue];
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    const route = url.pathname;
    if (route.endsWith('/list')) return Response.json({ pullRequests: [analysis] });
    if (route.endsWith('/issues/search')) {
      assert.equal(url.searchParams.get('pullRequest'), '27');
      assert.equal(url.searchParams.has('branch'), false);
      return Response.json({ issues, paging: { pageIndex: 1, pageSize: 100, total: issues.length } });
    }
    if (route.endsWith('/pulls/27')) return Response.json(pull);
    if (route.endsWith('/commits/' + sha + '/check-runs'))
      return Response.json({ total_count: runs.length, check_runs: runs });
    assert.equal(url.searchParams.get('ref'), sha);
    return Response.json({
      type: 'file', encoding: 'base64', content: Buffer.from(sample).toString('base64'),
      size: Buffer.byteLength(sample),
    });
  });
  const inspect = () => inspectGate(sha, file, hash, '27');
  const date = analysis.analysisDate;
  analysis.analysisDate = '';
  assert.match((await inspect()).reason, /analysis pending/);
  analysis.analysisDate = date;
  const finding = await inspect();
  assert.equal(finding.ready, false);
  assert.deepEqual(finding.issues, issues);
  issues.pop();
  assert.equal((await inspect()).ready, true);
  runs[0].status = 'queued';
  assert.equal((await inspect()).ready, false);
  runs[0].status = 'completed';
  runs[1].app.id = 1;
  assert.equal((await inspect()).ready, false);
  runs[1].app.id = 12526;
  pull.head.sha = '2'.repeat(40);
  assert.match((await inspect()).reason, /SHA mismatch/);
  pull.head.sha = sha;
  pull.state = 'closed';
  assert.match((await inspect()).reason, /not open/);
  analysis.commit.sha = '3'.repeat(40);
  assert.match((await inspect()).reason, /does not match/);
});
