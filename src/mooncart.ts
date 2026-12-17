export const initialInventory = 10;

export function createCart() {
  return { orders: new Array<string>(), inventory: initialInventory };
}

type Cart = ReturnType<typeof createCart>;

// Intentionally faulty local webhook: every retry creates another order.
export function baseline(cart: Cart, paymentId: string) {
  cart.orders.push(paymentId);
  cart.inventory--;
}

// Handwritten reference fixture: fulfill each payment only once.
export function reference(cart: Cart, paymentId: string) {
  if (cart.orders.includes(paymentId)) return;
  baseline(cart, paymentId);
}
