import assert from 'node:assert/strict';
import test from 'node:test';
import { replay } from '../src/experiment.ts';
import { baseline, createCart, reference } from '../src/mooncart.ts';

for (const variant of ['baseline', 'reference'] as const) {
  test(`${variant}: single delivery`, () => {
    assert.deepEqual(replay(variant, 1), { orders: 1, inventory: 9, passed: true });
  });

  test(`${variant}: distinct payment IDs create separate orders`, () => {
    const cart = createCart();
    const handle = { baseline, reference }[variant];
    handle(cart, 'a');
    handle(cart, 'b');
    assert.deepEqual(cart, { orders: ['a', 'b'], inventory: 8 });
  });
}

test('duplicate deliveries expose the baseline bug only', () => {
  assert.deepEqual(replay('baseline', 3), { orders: 3, inventory: 7, passed: false });
  assert.deepEqual(replay('reference', 3), { orders: 1, inventory: 9, passed: true });
});

test('each replay resets orders and inventory', () => {
  replay('baseline', 4);
  assert.deepEqual(replay('baseline', 0), { orders: 0, inventory: 10, passed: true });
  assert.deepEqual(replay('baseline', 1), { orders: 1, inventory: 9, passed: true });
});

test('rejects invalid delivery counts', () => {
  for (const count of [-1, 1.5, Infinity, NaN]) {
    assert.throws(() => replay('reference', count), RangeError);
  }
});
