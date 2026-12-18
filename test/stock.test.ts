import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { experiment, inspect, seed, verify } from '../src/lab.ts';

test('stock inspection and seed describe the same standalone faulty checkout', () => {
  const info = inspect('stock');
  const source = seed('stock');
  assert.ok(readFileSync(info.path, 'utf8').startsWith(source));
  assert.match(source, /initialInventory = 3/);
  assert.doesNotMatch(source, /reference|\bimport\b/);
  assert.match(info.invariant, /reject/i);
  assert.ok(source.includes(info.createCart));
  assert.ok(source.includes(info.baseline));
  assert.match(info.baseline, /cart.orders.push\(checkoutId\)/);
  assert.equal(seed('duplicate'), seed());
  assert.deepEqual(inspect('duplicate'), inspect());
  assert.deepEqual(experiment('4', 'duplicate'), experiment('4'));
});

test('stock exposes overselling beyond three units and bounds checkout attempts', () => {
  for (const deliveries of [4, 7, 10]) {
    assert.deepEqual(experiment(`${deliveries} attempts for 3 units`, 'stock'), {
      deliveries,
      invariant: inspect('stock').invariant,
      expected: { orders: 3, inventory: 0 },
      baseline: { orders: deliveries, inventory: 3 - deliveries, passed: false },
    });
  }
  for (const plan of ['', '-4', '3 then 9', '11']) {
    assert.equal(experiment(plan, 'stock').deliveries, 5);
  }
});

test('night binds the scenario before model calls and rejects mismatched resumes', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'night-stock-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const dir = join(cwd, 'runs', 'crew', 'trial');
  const night = (...args: string[]) => spawnSync(process.execPath,
    [resolve('src/night.ts'), 'trial', ...args],
    { cwd, encoding: 'utf8', env: { ...process.env, PATH: '' }, timeout: 20000 },
  );
  assert.match(night('unknown').stderr, /Usage/);
  assert.equal(existsSync(dir), false);
  // Tirion is intentionally absent from PATH to interrupt the first run.
  assert.notEqual(night('stock').status, 0);
  const marker = join(dir, 'scenario.txt');
  assert.equal(readFileSync(marker, 'utf8').trim(), 'stock');
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'architecture.json'), 'utf8')), inspect('stock'));
  writeFileSync(join(dir, 'final.json'), '{}');
  assert.match(night().stderr, /Scenario mismatch/);
  assert.equal(night('stock').status, 0);

  rmSync(dir, { recursive: true });
  mkdirSync(dir);
  writeFileSync(join(dir, 'final.json'), '{}');
  assert.match(night('stock').stderr, /Scenario mismatch/);
  assert.equal(existsSync(marker), false);
  assert.equal(night().status, 0);
  assert.equal(readFileSync(marker, 'utf8').trim(), 'duplicate');
  assert.match(night('stock').stderr, /Scenario mismatch/);
});

test('Docker checks distinct IDs, order and inventory at every stock boundary', {
  skip: process.env.NIGHTMARE_DOCKER_TEST !== '1',
}, async () => {
  const source = seed('stock');
  const control = await verify(source, 'stock');
  assert.equal(control.passed, false);
  for (let n = 1; n <= 10; n++) {
    const row = control.cases.find(c => c.name === `repeat ${n}`);
    assert.ok(row);
    assert.equal(row.ids.length, n);
    assert.equal(new Set(row.ids).size, n);
    assert.equal(row.passed, n <= 3);
    assert.deepEqual(row.expected, {
      orders: row.ids.slice(0, 3), inventory: Math.max(3 - n, 0),
    });
  }
  const fixed = source.replace('cart.orders.push', 'if (!cart.inventory) return;\n  cart.orders.push');
  assert.equal((await verify(fixed, 'stock')).passed, true);
});
