import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { watch, save } from './watch.ts';

const [, , id, scenario, input, limit = '0', ...extra] = process.argv;
if (
  !/^[\w-]{1,48}$/.test(id ?? '') ||
  !['duplicate', 'stock', 'recovery'].includes(scenario) ||
  !/^\d{1,10}$/.test(input ?? '') ||
  Number(input) > 0xffffffff ||
  !['0', '1'].includes(limit) ||
  extra.length
)
  throw Error(
    'Usage: npm run investigate -- ID duplicate|stock|recovery SEED [0|1]',
  );
const dir = join('runs', 'crew', id);
mkdirSync('runs/crew', { recursive: true });
mkdirSync(dir);
const sha = execFileSync('git', ['rev-parse', 'HEAD'], {
  encoding: 'utf8',
}).trim();
const result = await watch(
  dir,
  scenario,
  5,
  (key) => {
    const file = join(dir, 'reservation.json');
    if (limit === '0' || existsSync(file)) return false;
    save(file, JSON.stringify({ key, time: new Date().toISOString() }));
    return true;
  },
  undefined,
  undefined,
  { seed: Number(input), seen: new Set(), sha },
);
console.log(dir, result);
if (!result.ready) process.exitCode = 1;
