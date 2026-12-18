export const initialInventory = 3;

export function createCart() {
  return { orders: new Array<string>(), inventory: initialInventory };
}

type Cart = ReturnType<typeof createCart>;

// Intentionally faulty checkout: accepts orders even when stock is exhausted.
export function baseline(cart: Cart, checkoutId: string) {
  cart.orders.push(checkoutId);
  cart.inventory--;
}
