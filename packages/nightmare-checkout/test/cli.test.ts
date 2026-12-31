import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const run = (...args: string[]) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, ['src/cli.ts', ...args], { cwd: root, encoding: 'utf8', timeout: 60000 });
  return { status, stdout, stderr };
};
const example = (name: string) => `examples/shop/${name}.nightmare.ts`;

test('the example shop: broken fails with a working replay, fixed passes', () => {
  const broken = run('test', example('broken'), '--cases', '30', '--json');
  assert.equal(broken.status, 1, broken.stderr);
  assert.match(broken.stderr, /duplicate\s+10\/10 passed/);
  const report = JSON.parse(broken.stdout);
  assert.deepEqual(report.failures.map((failure: { sequence: string }) => failure.sequence), ['(A A)', 'A!charge A']);
  for (const { sequence } of report.failures) {
    assert.ok(broken.stderr.includes(`replay ${example('broken')} "${sequence}"`));
    assert.equal(run('replay', example('broken'), sequence).status, 1);
    assert.equal(run('replay', example('fixed'), sequence).status, 0);
  }
  const fixed = run('test', example('fixed'), '--cases', '30');
  assert.equal(fixed.status, 0, fixed.stdout);
  assert.match(fixed.stdout, /PASSED/);
});

test('--json stays valid when the app logs, and is empty when the test could not run', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'nightmare-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const chatty = join(dir, 'chatty.mjs');
  writeFileSync(chatty, `console.log('app loading');
  export default {
    setup: () => ({ orders: [] }),
    checkout(app, { key }) { console.log('POST /checkout'); app.orders.push(key); return { accepted: true } },
    inspect: (app) => app,
  }`);
  for (const args of [['test', chatty, '--cases', '6'], ['replay', chatty, 'A A']]) {
    const { status, stdout, stderr } = run(...args, '--json');
    assert.equal(status, 1, stderr);
    assert.equal(JSON.parse(stdout).passed, false);
    assert.match(stderr, /app loading[\s\S]*POST \/checkout[\s\S]*Checkout A created 2 orders/);
  }
  assert.deepEqual([run('test', 'missing.ts', '--json')].map(({ status, stdout }) => [status, stdout]), [[2, '']]);
});

test('exit code 2 means the test could not run', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'nightmare-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const crash = join(dir, 'crash.mjs');
  writeFileSync(crash, `export default {
    setup() { setTimeout(() => { throw Error('background crash') }, 5); return {} },
    checkout: () => new Promise(() => {}),
    inspect: () => ({ orders: [] }),
  }`);
  const cases: [string[], RegExp][] = [
    [[], /Usage/],
    [['test'], /Usage/],
    [['replay', example('fixed')], /Usage/],
    [['test', 'missing.ts'], /Could not load missing\.ts/],
    [['test', example('fixed'), '--seed', 'abc'], /--seed must be a whole number/],
    [['test', example('fixed'), '--wrong'], /--wrong/],
    [['test', example('fixed'), '--scenario', 'refund'], /scenario must be one of/],
    [['replay', example('fixed'), 'A!charge'], /must be a normal retry/],
    [['test', crash], /crashed outside a request[\s\S]*background crash/],
  ];
  for (const [args, message] of cases) {
    const { status, stderr } = run(...args);
    assert.equal(status, 2, `${args.join(' ')}: ${stderr}`);
    assert.match(stderr, message);
  }
  assert.equal(run('--help').status, 0);
});
