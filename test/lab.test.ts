import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { experiment, inspect, seed } from '../src/lab.ts';

const source = readFileSync(
  new URL('../src/mooncart.ts', import.meta.url),
  'utf8',
);

test('inspection quotes the cart and faulty handler from Mooncart', () => {
  const info = inspect();
  assert.equal(info.path, 'src/mooncart.ts');
  assert.match(info.invariant, /distinct payment ID/);
  assert.ok(source.includes(info.createCart));
  assert.ok(source.includes(info.baseline));
  assert.match(info.createCart, /export function createCart/);
  assert.match(
    info.baseline,
    /cart.orders.push\(paymentId\);\s+cart.inventory--;/,
  );
});

test('seed preserves the standalone baseline but omits the reference fixture', () => {
  const text = seed();
  assert.ok(source.startsWith(text));
  assert.match(text, /export const initialInventory/);
  assert.match(text, /type Cart/);
  assert.ok(text.includes(inspect().createCart));
  assert.ok(text.includes(inspect().baseline));
  assert.doesNotMatch(text, /reference|\bimport\b/);
});

test('experiment compares the first requested repeat count with the invariant', () => {
  for (const count of [2, 5, 10]) {
    const result = experiment(`Replay ${count} times for 1 payment`);
    assert.equal(result.deliveries, count);
    assert.equal(result.invariant, inspect().invariant);
    assert.deepEqual(result.expected, { orders: 1, inventory: 9 });
    assert.deepEqual(result.baseline, {
      orders: count,
      inventory: 10 - count,
      passed: false,
    });
  }
});

test('missing or out-of-range first count defaults to three deliveries', () => {
  for (const plan of ['', 'retry', '-2', '0', '1 then 5', '11', '100']) {
    assert.equal(experiment(plan).deliveries, 3);
  }
});
