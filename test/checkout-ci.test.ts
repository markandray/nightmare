import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { summarize } from '../src/checkout-ci.ts';

test('empty checkout results cannot pass', () => {
  for (const suites of [[], [{ name: 'empty', cases: [] }]]) {
    const result = summarize('duplicate', 0, 'hash', suites);
    assert.equal(result.passed, false);
    assert.equal(result.score, 0);
  }
});

function run(file: string, scenario: string, seed = '421') {
  const proc = spawnSync(process.execPath, ['src/checkout.ts', 'verify', file,
    '--scenario', scenario, '--seed', seed, '--json'], { encoding: 'utf8', timeout: 60000 });
  assert.equal(proc.signal, null, proc.stderr);
  return { status: proc.status, data: JSON.parse(proc.stdout) };
}

test('invalid checkout input returns a machine-readable operational error', () => {
  const { status, data } = run('missing.ts', 'duplicate', '4294967296');
  assert.equal(status, 2);
  assert.equal(data.passed, false);
  assert.match(data.error, /Seed/);
});

test('checkout rejects paths outside the project before running Docker', () => {
  const result = run('../outside.ts', 'stock');
  assert.equal(result.status, 2);
  assert.match(result.data.error, /inside the project/);
});

test('Omega checkout CLI distinguishes passing and broken handlers', {
  skip: process.env.NIGHTMARE_DOCKER_TEST !== '1',
}, () => {
  const good = run('examples/stock-candidate.ts', 'stock');
  assert.equal(good.status, 0, good.data.error);
  assert.equal(good.data.score, 100);
  assert.equal(good.data.total, 78);
  assert.deepEqual(good.data.suites.map((s: { total: number }) => s.total), [14, 48, 16]);
  const bad = run('src/mooncart-recovery.ts', 'recovery');
  assert.equal(bad.status, 1, bad.data.error);
  assert.equal(bad.data.total, 81);
  assert.equal(bad.data.failures.length, 81 - bad.data.passedCount);
  const failure = bad.data.failures[0];
  assert.ok(failure.interruptions.length > 0);
  assert.notDeepEqual(failure.actual, failure.expected);
  assert.ok(bad.data.failures.every((f: { ids: string[] }) => f.ids.length >= failure.ids.length));
});
