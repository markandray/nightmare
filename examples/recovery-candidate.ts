export const initialInventory = 10;

export function createCart() {
  return {
    orders: [] as string[],
    inventory: initialInventory,
    pending: [] as string[],
  };
}

type Cart = ReturnType<typeof createCart>;

export function baseline(cart: Cart, id: string, interrupt = false) {
  if (cart.orders.includes(id)) return;

  if (!cart.pending.includes(id)) {
    cart.inventory--;
    cart.pending.push(id);
  }

  if (interrupt) return;

  cart.orders.push(id);
  cart.pending = cart.pending.filter((pendingId) => pendingId !== id);
}
