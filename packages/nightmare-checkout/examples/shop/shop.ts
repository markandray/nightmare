// A small shop with a real HTTP API and a SQL database. One product, ten in stock.
import { createServer } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';

export type Payments = { charge(key: string): Promise<void> };
type Reply = { status: number; body: { orderId?: number; error?: string } };
type Checkout = (db: DatabaseSync, payments: Payments, key: string) => Promise<Reply>;

const findOrder = (db: DatabaseSync, key: string) =>
  db.prepare('SELECT id, status FROM orders WHERE key = ?').get(key) as { id: number; status: string } | undefined;

/** Looks careful, and passes a test that sends the same request twice. It has two bugs. */
export const brokenCheckout: Checkout = async (db, payments, key) => {
  const existing = findOrder(db, key);
  if (existing) return { status: 200, body: { orderId: existing.id } };
  db.prepare('UPDATE product SET stock = stock - 1').run();
  await payments.charge(key);
  const { lastInsertRowid } = db.prepare("INSERT INTO orders (key, status) VALUES (?, 'paid')").run(key);
  return { status: 201, body: { orderId: Number(lastInsertRowid) } };
};

/** Claims the key before doing any work, and undoes the claim when payment fails. */
export const fixedCheckout: Checkout = async (db, payments, key) => {
  const claim = db.prepare("INSERT INTO orders (key, status) SELECT ?, 'pending' WHERE NOT EXISTS (SELECT 1 FROM orders WHERE key = ?)").run(key, key);
  const order = findOrder(db, key)!;
  if (!claim.changes) {
    if (order.status === 'paid') return { status: 200, body: { orderId: order.id } };
    return { status: 409, body: { error: 'This checkout is still being processed' } };
  }
  db.prepare('UPDATE product SET stock = stock - 1').run();
  try {
    await payments.charge(key);
  } catch (error) {
    db.prepare('DELETE FROM orders WHERE id = ?').run(order.id);
    db.prepare('UPDATE product SET stock = stock + 1').run();
    throw error;
  }
  db.prepare("UPDATE orders SET status = 'paid' WHERE id = ?").run(order.id);
  return { status: 201, body: { orderId: order.id } };
};

/** Like most payment providers, repeats with the same key do not charge again. */
export function fakePayments(db: DatabaseSync, step: (name: string) => void): Payments {
  return {
    async charge(key) {
      await delay(2);
      step('charge');
      db.prepare('INSERT OR IGNORE INTO charges (key) VALUES (?)').run(key);
    },
  };
}

export async function startShop(checkout: Checkout, step: (name: string) => void) {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE product (stock INTEGER);
    INSERT INTO product VALUES (10);
    CREATE TABLE orders (id INTEGER PRIMARY KEY, key TEXT, status TEXT);
    CREATE TABLE charges (key TEXT PRIMARY KEY);`);
  const payments = fakePayments(db, step);
  const server = createServer(async (request, response) => {
    const key = request.headers['idempotency-key'];
    let reply: Reply;
    try {
      reply = typeof key === 'string' ? await checkout(db, payments, key) : { status: 400, body: { error: 'Missing Idempotency-Key' } };
    } catch {
      reply = { status: 502, body: { error: 'Payment failed' } };
    }
    response.writeHead(reply.status, { 'content-type': 'application/json' }).end(JSON.stringify(reply.body));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  return {
    db,
    url: `http://127.0.0.1:${port}/checkout`,
    async close() {
      server.closeAllConnections();
      server.close();
      await once(server, 'close');
      db.close();
    },
  };
}
