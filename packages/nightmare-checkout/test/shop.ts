import { setTimeout as delay } from 'node:timers/promises';
import type { CheckoutAdapter } from '../src/types.ts';

export type Bug = 'none' | 'no-key-check' | 'check-then-act' | 'leaks-stock' | 'charges-again' | 'new-id' | 'forgets-order' | 'stuck' | 'third-retry';

type Shop = {
  orders: { id: number; key: string }[];
  charges: string[];
  stock: number;
  busy: Set<string>;
  seen: Map<string, number>;
  step: (name: string) => void;
};

/** An in-memory shop with one planted bug, so each test knows what must be found. */
export const shop = (bug: Bug, { steps = true, stock = 10 } = {}): CheckoutAdapter<Shop> => ({
  setup: ({ step }) => ({ orders: [], charges: [], stock, busy: new Set(), seen: new Map(), step: steps ? step : () => {} }),
  async checkout(app, { key }) {
    const seen = (app.seen.get(key) ?? 0) + 1;
    app.seen.set(key, seen);
    const existing = app.orders.find((order) => order.key === key);
    if (existing && bug === 'new-id') return { accepted: true, orderId: `${existing.id}-${seen}` };
    if (existing && bug !== 'no-key-check' && !(bug === 'third-retry' && seen === 3)) return { accepted: true, orderId: String(existing.id) };
    if (bug === 'stuck' && seen > 1) return { accepted: false, detail: 'already failed' };
    if (bug !== 'check-then-act') {
      if (app.busy.has(key)) return { accepted: false, detail: 'busy' };
      app.busy.add(key);
    }
    app.stock--;
    try {
      await delay(1);
      app.step('charge');
      if (bug === 'charges-again' || !app.charges.includes(key) || bug === 'no-key-check') app.charges.push(key);
      app.step('charged');
    } catch (error) {
      if (bug !== 'leaks-stock') app.stock++;
      throw error;
    } finally {
      app.busy.delete(key);
    }
    const order = { id: app.orders.length + 1, key };
    if (bug !== 'forgets-order' || app.orders.length === 0) app.orders.push(order);
    return { accepted: true, orderId: String(order.id) };
  },
  inspect: ({ orders, charges, stock: left }) => ({ orders: orders.map((order) => order.key), charges, stock: left }),
});
