import { revision, newInvestigation } from './revision.ts';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { watch, save } from './watch.ts';
import { inspectGate } from './quality.ts';

const [, , scenario, input, limit = '0', ...extra] = process.argv;
if (
  !['duplicate', 'stock', 'recovery'].includes(scenario) ||
  !/^\d{1,10}$/.test(input ?? '') ||
  Number(input) > 0xffffffff ||
  !['0', '1'].includes(limit) ||
  (extra.length > 0 && (extra.length !== 2 || extra[0] !== '--pr' ||
    !/^[1-9][0-9]{0,9}$/.test(extra[1])))
)
  throw Error(
    'Usage: npm run investigate -- duplicate|stock|recovery SEED [0|1] [--pr NUMBER]',
  );
const sha = revision();
const dir = newInvestigation();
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
  {
    seed: Number(input), seen: new Set(), sha,
    gate: (commit, file, hash) => inspectGate(commit, file, hash, extra[1]),
  },
);
console.log(dir, result);
if (!result.ready) process.exitCode = 1;
