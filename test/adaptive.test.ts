import test from 'node:test';
import assert from 'node:assert/strict';
import { choose, features, selectBatch } from '../src/adaptive.ts';
import { trace, minimize, neighbors } from '../src/shrink.ts';
import { morning } from '../src/morning.ts';
test('fresh coverage with targeted follow-up and starvation protection', () => {
  const batch = selectBatch('duplicate', 42, new Set(), new Set());
  const prior = new Set(batch.map((t) => t.key));
  const covered = new Set(batch.flatMap((t) => features('duplicate', t)));
  const next = selectBatch('duplicate', 42, prior, covered, batch[0]);
  assert.equal(new Set(next.map((t) => t.key)).size, 64);
  assert.ok(next.every((t) => !prior.has(t.key)));
  const row = { scenario: 'duplicate' as const, passed: false, failures: 1 };
  assert.equal(choose([row]), 'duplicate');
  assert.notEqual(choose(Array(8).fill(row)), 'duplicate');
});
test('bounded reductions preserve a failing retry and generate nearby traces', async () => {
  const input = trace('duplicate', ['a', 'b', 'c', 'a', 'd'], []);
  const result = await minimize(
    'duplicate',
    input,
    async (batch) =>
      new Set(
        batch
          .filter((t) => new Set(t.ids).size < t.ids.length)
          .map((t) => t.key),
      ),
    () => true,
  );
  assert.deepEqual(result.minimal.ids, ['a', 'a']);
  assert.ok(result.rounds <= 4);
  assert.ok(neighbors('duplicate', result.minimal).length);
});
test('report separates elapsed, active, idle and unknown time', () => {
  const report = morning(
    'test',
    {
      start: 0,
      end: 5000,
      limit: 1,
      used: 0,
      unknownMs: 1000,
      rows: [
        {
          run: 'a',
          started: 0,
          ended: 3000,
          activeMs: 3000,
          scenario: 'stock',
          passed: true,
          decision: 'review',
        },
      ],
    },
    5000,
  );
  assert.match(report, /Active: 3.000s/);
  assert.match(report, /Idle: 1.000s/);
});

test(
  'local boundary cases distinguish controls from corrected MoonCart handlers',
  { skip: process.env.NIGHTMARE_DOCKER_TEST !== '1' },
  async () => {
    const { verify, seed } = await import('../src/lab.ts');
    const { readFileSync } = await import('node:fs');
    const cases = {
      duplicate: [trace('duplicate', ['A', 'a', '01', '1', 'A', 'a'], [])],
      stock: [2, 3, 4].map((n) =>
        trace('stock', ['A', 'a', '01', '1'].slice(0, n), []),
      ),
      recovery: [
        trace('recovery', ['x', 'y', 'x', 'y', 'x', 'x'], [0, 1, 2, 5]),
      ],
    };
    assert.deepEqual(cases.recovery[0].expected, {
      orders: ['y', 'x'],
      inventory: 8,
      pending: [],
    });
    assert.deepEqual(
      cases.stock.map((t) => t.expected.inventory),
      [1, 0, 0],
    );
    for (const s of ['stock', 'duplicate', 'recovery'] as const) {
      const file = s === 'duplicate' ? 'payment' : s;
      const control = await verify(seed(s), s, cases[s], false);
      assert.equal(control.cases.at(-1)?.passed, false);
      const result = await verify(
        readFileSync('examples/' + file + '-candidate.ts', 'utf8'),
        s,
        cases[s],
        false,
      );
      assert.equal(result.cases.length, cases[s].length);
      assert.ok(result.passed);
    }
  },
);

test('live replay keeps manual runs and limits scheduled history', async () => {
  const { recentRuns } = await import('../src/recent.ts');
  const runs = Array.from({ length: 100 }, (_, i) => ({
    name: 'overnight-demo-' + i,
    mtimeMs: i,
  }));
  runs.push({ name: 'manual', mtimeMs: 0 });
  assert.deepEqual(recentRuns(runs, 2), [
    'overnight-demo-99',
    'overnight-demo-98',
    'manual',
  ]);
});
