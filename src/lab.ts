import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual, promisify } from 'node:util';
import { replay } from './experiment.ts';
import { initialInventory } from './mooncart.ts';
import * as stock from './mooncart-stock.ts';

import { invariant, recoveryCases, recoveryExperiment } from './recovery.ts';

export type Scenario = 'duplicate' | 'stock' | 'recovery';

const fixtures = {
  recovery: { file: 'mooncart-recovery.ts', invariant },
  duplicate: {
    file: 'mooncart.ts',
    invariant:
      'Each distinct payment ID creates one order and removes one inventory item per cart. Retries change nothing.',
  },
  stock: {
    file: 'mooncart-stock.ts',
    invariant: `Start with ${stock.initialInventory} units. Accept distinct checkout IDs in order while stock lasts. At zero inventory reject further checkouts without changing the cart.`,
  },
};

export function seed(scenario: Scenario = 'duplicate'): string {
  const source = readFileSync(
    new URL(fixtures[scenario].file, import.meta.url),
    'utf8',
  );
  return source.split('// Handwritten reference fixture:')[0].trimEnd() + '\n';
}

export function inspect(scenario: Scenario = 'duplicate') {
  const source = seed(scenario);
  const { file, invariant } = fixtures[scenario];
  return {
    path: `src/${file}`,
    invariant,
    createCart: source
      .slice(
        source.indexOf('export function createCart'),
        source.indexOf('type Cart'),
      )
      .trim(),
    baseline: source.slice(source.indexOf('export function baseline')).trim(),
  };
}

function checkoutIds(count: number) {
  return Array.from({ length: count }, (_, i) => `checkout-${i + 1}`);
}

export function experiment(plan: string, scenario: Scenario = 'duplicate') {
  const count = Number(plan.match(/[+-]?\d+/)?.[0]);
  if (scenario === 'recovery') return recoveryExperiment(count);
  const { invariant } = fixtures[scenario];
  if (scenario === 'stock') {
    const deliveries = count >= 4 && count <= 10 ? count : 5;
    const cart = stock.createCart();
    for (const id of checkoutIds(deliveries)) stock.baseline(cart, id);
    const expected = { orders: stock.initialInventory, inventory: 0 };
    const orders = cart.orders.length;
    const inventory = cart.inventory;
    return {
      deliveries,
      invariant,
      expected,
      baseline: {
        orders,
        inventory,
        passed: orders === expected.orders && inventory === expected.inventory,
      },
    };
  }
  const deliveries = count >= 2 && count <= 10 ? count : 3;
  return {
    deliveries,
    invariant,
    expected: { orders: 1, inventory: initialInventory - 1 },
    baseline: replay('baseline', deliveries),
  };
}

const duplicateCases = [
  { name: 'duplicate', ids: ['a', 'a', 'a'] },
  { name: 'distinct', ids: ['a', 'b', 'c'] },
  { name: 'mixed', ids: ['b', 'a', 'b', 'c', 'a'] },
  { name: 'reset', ids: [] },
  ...Array.from({ length: 10 }, (_, i) => ({
    name: `repeat ${i + 1}`,
    ids: Array(i + 1).fill('payment-1'),
  })),
];

const stockCases = [
  { name: 'below capacity', ids: ['b', 'a'] },
  { name: 'at capacity', ids: ['c', 'b', 'a'] },
  { name: 'oversell', ids: ['d', 'a', 'c', 'b', 'e'] },
  { name: 'reset', ids: [] },
  ...Array.from({ length: 10 }, (_, i) => ({
    name: `repeat ${i + 1}`,
    ids: checkoutIds(i + 1),
  })),
];

import type { Trace } from './discovery.ts';

const docker = promisify(execFile);
const flags = ['--experimental-strip-types', '--input-type=module-typescript'];
const maxBuffer = 64 * 1024;

export async function verify(
  candidate: string,
  scenario: Scenario = 'duplicate',
  traces: Trace[] = [],
  includeFixed = true,
) {
  const scenarios = [
    ...(includeFixed
      ? scenario === 'recovery'
        ? recoveryCases
        : standardCases(scenario)
      : []),
    ...traces,
  ];
  const recovery = scenario === 'recovery';
  const program = `${candidate}
;console.log(JSON.stringify(${JSON.stringify(
    scenarios.map((s) => ({
      ids: s.ids,
      stops: 'interruptions' in s ? s.interruptions : [],
    })),
  )}.map(({ids, stops}) => {
  let cart = createCart();
  ids.forEach((id, i) => {
    if (${recovery}) {
      baseline(cart, id, stops.includes(i));
      cart = JSON.parse(JSON.stringify(cart));
    } else baseline(cart, id);
  });
  return { orders: cart.orders, inventory: cart.inventory, ...(${recovery} ? {pending: cart.pending} : {}) };
})));`;
  // Bound the process inside Docker too: killing the CLI alone can leave a container running.
  const input = `import { execFileSync } from 'node:child_process';
process.stdout.write(execFileSync(process.execPath, ${JSON.stringify(flags)}, {
  input: ${JSON.stringify(program)}, timeout: 5000, killSignal: 'SIGKILL', maxBuffer: ${maxBuffer}
}));`;
  const fail = (error: string) => ({ passed: false, cases: [], error });
  try {
    const run = docker(
      'docker',
      [
        'run',
        '--rm',
        '-i',
        '--network',
        'none',
        '--read-only',
        '--cap-drop',
        'ALL',
        '--security-opt=no-new-privileges',
        '--pids-limit',
        '32',
        '--memory',
        '256m',
        '--cpus',
        '1',
        '--entrypoint',
        'node',
        'node:24-alpine',
        ...flags,
      ],
      { timeout: 15000, killSignal: 'SIGKILL', maxBuffer },
    );
    run.child.stdin!.on('error', () => {}).end(input);
    const { stdout } = await run;
    if (!stdout.trim())
      return fail('No cart observations on stdout. Check for early exit.');
    const observed = JSON.parse(stdout);
    if (!Array.isArray(observed) || observed.length !== scenarios.length) {
      return fail(`Expected ${scenarios.length} cart observations on stdout.`);
    }
    const cases = scenarios.map((item, i) => {
      const { name, ids, expected } = item;
      const actual = observed[i];
      return {
        name,
        ...('key' in item
          ? { key: item.key }
          : {}),
        ...('interruptions' in item ? { interruptions: item.interruptions } : {}),
        ids,
        expected,
        actual,
        passed: isDeepStrictEqual(actual, expected),
      };
    });
    return { passed: cases.every((c) => c.passed), cases };
  } catch (error) {
    if (error instanceof SyntaxError)
      return fail(`Expected only cart JSON on stdout: ${error.message}`);
    if (error instanceof Error && 'killed' in error && error.killed) {
      return fail(
        'Docker verification exceeded the 15s timeout or 64 KiB output limit.',
      );
    }
    return fail(`Docker verification failed: ${String(error).slice(0, 2000)}`);
  }
}

function standardCases(scenario: Scenario) {
  const scenarios = scenario === 'stock' ? stockCases : duplicateCases;
  const units =
    scenario === 'stock' ? stock.initialInventory : initialInventory;
  return scenarios.map(({ name, ids }) => {
    const orders =
      scenario === 'stock' ? ids.slice(0, units) : [...new Set(ids)];
    return {
      name,
      ids,
      expected: { orders, inventory: units - orders.length },
    };
  });
}
