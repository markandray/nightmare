export const initialInventory = 3;

export function createCart() {
  return { orders: new Array<string>(), inventory: initialInventory };
}

type Cart = ReturnType<typeof createCart>;

export function baseline(cart: Cart, checkoutId: string) {
  if (cart.inventory <= 0 || cart.orders.includes(checkoutId)) {
    return;
  }

  cart.orders.push(checkoutId);
  cart.inventory--;
}
