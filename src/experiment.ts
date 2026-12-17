import { baseline, createCart, initialInventory, reference } from './mooncart.ts';

export function replay(variant: 'baseline' | 'reference', deliveries: number) {
  if (!Number.isSafeInteger(deliveries) || deliveries < 0) {
    throw new RangeError('deliveries must be a non-negative safe integer');
  }

  const cart = createCart();
  const handle = variant === 'baseline' ? baseline : reference;
  for (let i = 0; i < deliveries; i++) handle(cart, 'payment-1');

  const expected = deliveries === 0 ? 0 : 1;
  const orders = cart.orders.length;
  const inventory = cart.inventory;
  return {
    orders,
    inventory,
    passed: orders === expected && inventory === initialInventory - expected,
  };
}
