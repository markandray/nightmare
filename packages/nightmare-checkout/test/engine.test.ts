import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AdapterError, assertRetrySafe, formatReport, replayCheckout, testCheckout } from '../src/index.ts';
import type { ProblemKind, Scenario } from '../src/index.ts';
import { shop, type Bug } from './shop.ts';

test('a correct shop passes every scenario', async () => {
  const report = await testCheckout(shop('none'), { cases: 150 });
  assert.equal(report.passed, true);
  assert.deepEqual(report.scenarios.map(({ passed, total }) => [passed, total]), [[50, 50], [50, 50], [50, 50]]);
});

const planted: [Bug, Scenario, ProblemKind, string][] = [
  ['no-key-check', 'duplicate', 'duplicate-order', 'A A'],
  ['check-then-act', 'concurrent', 'duplicate-order', '(A A)'],
  ['leaks-stock', 'interrupted', 'stock', 'A!charge A'],
  ['charges-again', 'interrupted', 'duplicate-charge', 'A!charged A'],
  ['new-id', 'duplicate', 'different-order-id', 'A A'],
  ['forgets-order', 'duplicate', 'missing-order', 'A B'],
  ['stuck', 'interrupted', 'never-accepted', 'A!charge A'],
  ['third-retry', 'duplicate', 'duplicate-order', 'A A A'],
];
for (const [bug, scenario, kind, smallest] of planted) {
  test(`finds "${bug}" and reduces it to "${smallest}"`, async () => {
    const report = await testCheckout(shop(bug));
    assert.equal(report.passed, false);
    const failure = report.failures.find((item) => item.scenario === scenario);
    assert.ok(failure, formatReport(report));
    assert.ok(failure.problems.some((problem) => problem.kind === kind), formatReport(report));
    assert.equal(failure.sequence, smallest);
    assert.equal(failure.reproduced, failure.replays);
    const again = await replayCheckout(shop(bug), failure.sequence);
    assert.deepEqual(again.problems, failure.problems);
  });
}

test('one bug behind several scenarios is reported once', async () => {
  const report = await testCheckout(shop('no-key-check'));
  assert.deepEqual(report.failures.map(({ sequence, alsoIn }) => [sequence, alsoIn]), [['A A', ['concurrent', 'interrupted']]]);
  assert.match(formatReport(report), /concurrent and interrupted failures reduce to this same sequence/);
});

test('stored failures can be allowed, but not when they leave something behind', async () => {
  const stuck = await testCheckout(shop('stuck'), { scenarios: ['interrupted'] });
  assert.deepEqual(stuck.failures[0].problems.map((problem) => problem.kind), ['never-accepted'], 'no stock was lost');
  assert.match(formatReport(stuck), /set keepsFailures: true/);
  // Failing after the payment leaves a customer who paid for nothing.
  const kept = await testCheckout({ ...shop('stuck'), keepsFailures: true }, { scenarios: ['interrupted'] });
  assert.deepEqual(kept.failures.map(({ sequence }) => sequence), ['A!charged A']);
  assert.deepEqual(kept.failures[0].problems.map((problem) => problem.kind), ['charge-without-order']);
});

test('the same seed gives the same report', async () => {
  const run = () => testCheckout(shop('third-retry'), { seed: 9, scenarios: ['duplicate', 'interrupted'] });
  assert.deepEqual(await run(), await run());
});

test('interrupted scenarios are reported as untested when the app has no steps', async () => {
  const report = await testCheckout(shop('leaks-stock', { steps: false }));
  assert.equal(report.passed, true);
  assert.match(formatReport(report), /interrupted\s+not tested: the adapter never calls step\(\)/);
  assert.match(formatReport(report), /Some scenarios were not tested/);
  const only = await testCheckout(shop('none', { steps: false }), { scenarios: ['interrupted'] });
  assert.equal(only.passed, false, 'testing nothing is not a pass');
});

test('never orders more than the shop has in stock', async () => {
  assert.equal((await testCheckout(shop('none', { stock: 1 }))).passed, true);
});

test('setup problems are explained instead of blamed on the checkout', async () => {
  const good = shop('none');
  const cases: [object, RegExp][] = [
    [{ ...good, inspect: undefined }, /has no inspect\(\) function/],
    [{ ...good, setup: () => { throw Error('no database'); } }, /setup\(\) failed: no database/],
    [{ ...good, inspect: () => ({ orders: ['old'] }) }, /must start with no orders/],
    [{ ...good, inspect: () => ({}) }, /must return orders/],
    [{ ...good, checkout: () => ({}) }, /must return an object with accepted/],
    [{ ...good, checkout: () => { throw Error('ECONNREFUSED'); } }, /single normal checkout did not work.*ECONNREFUSED/],
  ];
  for (const [adapter, message] of cases) {
    await assert.rejects(testCheckout(adapter as typeof good), (error: Error) => {
      assert.ok(error instanceof AdapterError);
      assert.match(error.message, message);
      return true;
    });
  }
  await assert.rejects(replayCheckout(good, 'A!refund A'), /never reached step\("refund"\)/);
});

test('a hanging checkout is cut off and its signal aborted', async () => {
  let aborted = false;
  const hanging = {
    ...shop('none'),
    checkout: (_: unknown, { signal }: { signal: AbortSignal }) =>
      new Promise<never>(() => signal.addEventListener('abort', () => { aborted = true; })),
  };
  await assert.rejects(testCheckout(hanging, { timeout: 30 }), /no response within 30 ms/);
  assert.equal(aborted, true);
});

test('teardown runs after every case, including failed ones', async () => {
  let open = 0;
  const counted = { ...shop('no-key-check'), teardown: () => { open--; } };
  const { setup } = counted;
  counted.setup = (faults) => { open++; return setup(faults); };
  await testCheckout(counted, { cases: 9 });
  assert.equal(open, 0);
});

test('assertRetrySafe throws the readable report', async () => {
  await assertRetrySafe(shop('none'), { cases: 9 });
  await assert.rejects(assertRetrySafe(shop('no-key-check')), /Checkout A created 2 orders[\s\S]*replay .* "A A"/);
});

test('bad options are refused', async () => {
  for (const options of [{ seed: -1 }, { cases: 0 }, { timeout: 0 }, { scenarios: ['refund' as Scenario] }, { scenarios: [] }])
    await assert.rejects(testCheckout(shop('none'), options), RangeError);
});
