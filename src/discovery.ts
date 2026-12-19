import { createHash } from 'node:crypto';
import type { Scenario } from './lab.ts';

const pool = [
  'A',
  'a',
  'B',
  'b',
  '01',
  '1',
  '0',
  '00',
  'a-b',
  'a_b',
  'a.b',
  'a:b',
  'a/b',
  '#1',
  'x y',
  'é',
  'e\u0301',
  '東京',
  '订单',
  '🛒',
  'Ω',
  'ß',
  'SS',
  'A-1',
  'a-1',
  '42',
];

export type Trace = {
  key: string;
  name: string;
  ids: string[];
  interruptions: number[];
  expected: { orders: string[]; inventory: number; pending?: string[] };
};

export function discover(
  scenario: Scenario,
  seed: number,
  seen: Set<string>,
  size = 64,
): Trace[] {
  if (!['duplicate', 'stock', 'recovery'].includes(scenario))
    throw new RangeError('Unknown scenario');
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)
    throw new RangeError('Seed must be a uint32');
  if (!Number.isSafeInteger(size) || size < 1 || size > 128)
    throw new RangeError('Size must be between 1 and 128');

  let state = seed;
  const random = (n: number) => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 0x100000000) * n);
  };
  const batch: Trace[] = [];
  const keys = new Set<string>();

  for (
    let attempt = 0;
    attempt < size * 100 && batch.length < size;
    attempt++
  ) {
    const { ids, interruptions } = generate(scenario, random);
    const key = createHash('sha256')
      .update(JSON.stringify([scenario, ids, interruptions]))
      .digest('hex');
    if (seen.has(key) || keys.has(key)) continue;
    keys.add(key);

    const unique = [...new Set(ids)];
    const expected = oracle(scenario, ids, interruptions, unique);
    const name = `${scenario}: ${unique.length} checkouts, ${ids.length - unique.length} retries, ${interruptions.length} interruptions`;
    batch.push({ key, name, ids, interruptions, expected });
  }
  if (batch.length !== size)
    throw new Error(`Discovered only ${batch.length} of ${size} fresh traces`);
  return batch;
}

function generate(scenario: Scenario, random: (n: number) => number) {
  const shuffled = [...pool];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = random(i + 1);
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  const count = scenario === 'stock' ? 4 + random(17) : 2 + random(7);
  const distinct = shuffled.slice(0, count);
  const [first, second] = distinct;
  const ids: string[] = [];
  const interruptions: number[] = [];

  if (scenario === 'stock') {
    ids.push(...distinct);
  } else if (scenario === 'duplicate') {
    ids.push(first, first, second, first, ...distinct.slice(2));
    const length = ids.length + random(21 - ids.length);
    while (ids.length < length) {
      const at = random(ids.length + 1);
      ids.splice(
        at,
        0,
        random(2) && at ? ids[at - 1] : distinct[random(count)],
      );
    }
  } else {
    const pendingId = distinct[count - 1];
    ids.push(first, second, first, ...distinct.slice(2));
    const length = ids.length + 1 + random(20 - ids.length);
    while (ids.length < length - 1) ids.push(distinct[random(count)]);
    ids.push(first);
    ids.forEach((id, i) => {
      if (
        i === 0 ||
        i === 2 ||
        id === pendingId ||
        (i < ids.length - 1 && random(3) === 0)
      )
        interruptions.push(i);
    });
  }

  return { ids, interruptions };
}

function oracle(
  scenario: Scenario,
  ids: string[],
  interruptions: number[],
  unique: string[],
) {
  if (scenario === 'stock') return { orders: ids.slice(0, 3), inventory: 0 };
  const inventory = 10 - unique.length;
  if (scenario === 'duplicate') return { orders: unique, inventory };
  const completed = new Set(ids.filter((_, i) => !interruptions.includes(i)));
  return {
    orders: [...completed],
    inventory,
    pending: unique.filter((id) => !completed.has(id)),
  };
}
