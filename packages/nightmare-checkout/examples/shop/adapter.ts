import type { CheckoutAdapter } from '../../src/types.ts';
import { startShop } from './shop.ts';

type Shop = Awaited<ReturnType<typeof startShop>>;

export const shopAdapter = (checkout: Parameters<typeof startShop>[0]): CheckoutAdapter<Shop> => ({
  setup: ({ step }) => startShop(checkout, step),
  async checkout(shop, { key, signal }) {
    const response = await fetch(shop.url, { method: 'POST', headers: { 'idempotency-key': key }, signal });
    const body = await response.json();
    return { accepted: response.ok, orderId: body.orderId, detail: `HTTP ${response.status}` };
  },
  inspect({ db }) {
    const keys = (table: string) => db.prepare(`SELECT key FROM ${table}`).all().map((row) => String(row.key));
    return {
      orders: keys('orders'),
      charges: keys('charges'),
      stock: Number(db.prepare('SELECT stock FROM product').get()!.stock),
    };
  },
  teardown: (shop) => shop.close(),
});
