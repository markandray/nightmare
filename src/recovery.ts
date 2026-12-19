import { baseline, createCart, initialInventory } from './mooncart-recovery.ts';

export const invariant =
  'Interrupt after reserving one unit before recording the order. Restore the JSON cart on every attempt. Retries must reuse the reservation and complete exactly once, clearing only that pending ID.';

export function recoveryExperiment(count: number) {
  const deliveries = count >= 2 && count <= 10 ? count : 3;
  let cart = createCart();
  for (let i = 0; i < deliveries; i++) {
    baseline(cart, 'a', i === 0);
    cart = JSON.parse(JSON.stringify(cart));
  }
  const expected = { orders: 1, inventory: initialInventory - 1, pending: [] };
  const { orders, inventory, pending } = cart;
  return {
    deliveries,
    invariant,
    expected,
    baseline: {
      orders: orders.length,
      inventory,
      pending,
      passed:
        orders.length === 1 &&
        orders[0] === 'a' &&
        inventory === expected.inventory &&
        pending.length === 0,
    },
  };
}

function trace(name: string, ids: string[], interruptions: number[]) {
  const orders = [...new Set(ids.filter((_, i) => !interruptions.includes(i)))];
  const reserved = [...new Set(ids)];
  const pending = reserved.filter((id) => !orders.includes(id));
  return {
    name,
    ids,
    interruptions,
    expected: {
      orders,
      inventory: initialInventory - reserved.length,
      pending,
    },
  };
}

export const recoveryCases = [
  trace('empty', [], []),
  trace('normal', ['a', 'b'], []),
  trace('two interruptions', ['a', 'a'], [0, 1]),
  trace('resume twice', ['a', 'a', 'a'], [0, 1]),
  trace('unrelated reservation', ['a', 'b', 'b'], [0, 1]),
  trace('reverse recovery', ['a', 'b', 'b', 'a'], [0, 1]),
  trace('completed retry', ['a', 'a'], [1]),
  ...Array.from({ length: 10 }, (_, i) =>
    trace('repeat ' + (i + 1), Array(i + 1).fill('checkout-1'), [0]),
  ),
];
