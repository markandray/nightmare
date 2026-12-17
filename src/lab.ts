import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual, promisify } from 'node:util';
import { replay } from './experiment.ts';
import { initialInventory } from './mooncart.ts';

const invariant =
  'Each distinct payment ID creates one order and removes one inventory item per cart. Retries change nothing.';

export function seed(): string {
  const source = readFileSync(
    new URL('./mooncart.ts', import.meta.url),
    'utf8',
  );
  return source.split('// Handwritten reference fixture:')[0].trimEnd() + '\n';
}

export function inspect() {
  const source = seed();
  return {
    path: 'src/mooncart.ts',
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

export function experiment(plan: string) {
  const count = Number(plan.match(/[+-]?\d+/)?.[0]);
  const deliveries = count >= 2 && count <= 10 ? count : 3;
  return {
    deliveries,
    invariant,
    expected: { orders: 1, inventory: initialInventory - 1 },
    baseline: replay('baseline', deliveries),
  };
}

const scenarios = [
  { name: 'duplicate', ids: ['a', 'a', 'a'] },
  { name: 'distinct', ids: ['a', 'b', 'c'] },
  { name: 'mixed', ids: ['b', 'a', 'b', 'c', 'a'] },
  { name: 'reset', ids: [] },
  ...Array.from({ length: 10 }, (_, i) => ({
    name: `repeat ${i + 1}`,
    ids: Array(i + 1).fill('payment-1'),
  })),
];

const docker = promisify(execFile);
const flags = ['--experimental-strip-types', '--input-type=module-typescript'];
const maxBuffer = 64 * 1024;

export async function verify(candidate: string) {
  const program = `${candidate}
;console.log(JSON.stringify(${JSON.stringify(scenarios.map((s) => s.ids))}.map(ids => {
  const cart = createCart();
  for (const id of ids) baseline(cart, id);
  return { orders: cart.orders, inventory: cart.inventory };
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
    const cases = scenarios.map(({ name, ids }, i) => {
      const orders = [...new Set(ids)];
      const expected = { orders, inventory: initialInventory - orders.length };
      const actual = observed[i];
      return {
        name,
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
