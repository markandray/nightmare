import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { experiment, inspect, seed, verify } from '../src/lab.ts';
import { baseline, createCart } from '../examples/recovery-candidate.ts';

test('a completed order can hide a second inventory debit', () => {
  assert.equal(inspect('recovery').path, 'src/mooncart-recovery.ts');
  for (const count of [2, 3, 10]) {
    const result = experiment(String(count), 'recovery');
    assert.equal(result.deliveries, count);
    assert.equal(result.baseline.orders, 1);
    assert.equal(result.baseline.inventory, 8);
    assert.equal(result.baseline.passed, false);
    assert.equal(result.expected.inventory, 9);
  }
});

test('restored checkouts own independent reservations', () => {
  let cart = createCart();
  for (const id of ['a', 'a', 'b']) {
    baseline(cart, id, true);
    cart = JSON.parse(JSON.stringify(cart));
  }
  assert.deepEqual(cart, { orders: [], inventory: 8, pending: ['a', 'b'] });
  baseline(cart, 'b');
  assert.deepEqual(cart, { orders: ['b'], inventory: 8, pending: ['a'] });
  baseline(cart, 'a');
  baseline(cart, 'a');
  assert.deepEqual(cart, { orders: ['b', 'a'], inventory: 8, pending: [] });
});

test('Docker replays interrupted and restored checkout snapshots', {
  skip: process.env.NIGHTMARE_DOCKER_TEST !== '1',
}, async () => {
  const broken = await verify(seed('recovery'), 'recovery');
  assert.equal(broken.cases.find(c => c.name === 'repeat 1')?.passed, true);
  assert.equal(broken.cases.find(c => c.name === 'repeat 2')?.passed, false);
  const source = readFileSync('examples/recovery-candidate.ts', 'utf8');
  const result = await verify(source, 'recovery');
  assert.equal(result.cases.length, 17);
  assert.equal(result.passed, true);
});
