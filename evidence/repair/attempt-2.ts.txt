export const initialInventory = 10;

export function createCart() {
  return { orders: new Array<string>(), inventory: initialInventory };
}

type Cart = ReturnType<typeof createCart>;

export function baseline(cart: Cart, paymentId: string) {
  if (cart.orders.includes(paymentId)) return;

  cart.orders.push(paymentId);
  cart.inventory--;
}
