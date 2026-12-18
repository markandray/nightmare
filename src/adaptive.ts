import { discover, type Trace } from './discovery.ts';
import type { Scenario } from './lab.ts';

const scenarios: Scenario[] = ['duplicate', 'stock', 'recovery'];

function bucket(n: number): string {
  return n < 4 ? String(n) : n < 7 ? '4-6' : n < 11 ? '7-10' : '11+';
}

function idClasses(ids: string[]): string[] {
  const unique = new Set(ids);
  const classes: string[] = [];
  if (new Set(ids.map((id) => id.toLowerCase())).size < unique.size)
    classes.push('case-conflict');
  if (new Set(ids.map((id) => id.normalize('NFC'))).size < unique.size)
    classes.push('normalization');
  if (ids.some((id) => /[^\x00-\x7f]/u.test(id))) classes.push('unicode');
  if (ids.some((id) => /[\p{P}\p{S}]/u.test(id))) classes.push('punctuation');
  if (ids.some((id) => /\s/u.test(id))) classes.push('whitespace');
  return classes.length ? classes : ['plain'];
}

export function features(s: Scenario, t: Trace): string[] {
  const { ids, interruptions, expected } = t;
  const last = new Map<string, number>();
  const distances = new Set<string>();
  const boundary = new Set<string>();
  let burst = 0,
    longest = 0;
  for (const [i, id] of ids.entries()) {
    const previous = last.get(id);
    const retry = previous !== undefined;
    if (retry) distances.add(bucket(i - previous));
    burst = retry ? burst + 1 : 0;
    longest = Math.max(longest, burst);
    if (s === 'stock') {
      const rank = last.has(id) ? [...last.keys()].indexOf(id) : last.size;
      const zone = rank < 3 ? `accepted-${rank + 1}` : 'rejected';
      boundary.add(`${zone}:${retry ? 'retry' : 'new'}@${bucket(i + 1)}`);
    }
    last.set(id, i);
  }
  const stops = interruptions.map((i) =>
    i <= 0 ? 'start' : i === ids.length - 1 ? 'end' : 'middle',
  );
  const resumes = interruptions.map((i) =>
    ids.slice(i + 1).includes(ids[i]) ? 'retry' : 'none',
  );
  const axes: Record<string, string[]> = {
    length: [bucket(ids.length)],
    distinct: [bucket(last.size)],
    retries: [bucket(ids.length - last.size)],
    burst: [bucket(longest)],
    distance: distances.size ? [...distances] : ['none'],
    stops: [bucket(interruptions.length)],
    stop: stops.length ? stops : ['none'],
    resume: resumes.length ? resumes : ['none'],
    pending: [bucket(expected.pending?.length ?? 0)],
    id: idClasses(ids),
  };
  if (s === 'stock') axes.stock = [...boundary];
  const groups = Object.entries(axes).map(([key, values]) =>
    [...new Set(values)].sort((a, b) => a.localeCompare(b, 'en')).map((value) => `${key}=${value}`),
  );
  const tokens: string[] = [];
  for (const [i, group] of groups.entries()) {
    for (const a of group) {
      tokens.push(`${s}:${a}`);
      for (const other of groups.slice(i + 1))
        for (const b of other) tokens.push(`${s}:${a}&${b}`);
    }
  }
  // Include the order of retry, interruption and boundary events without raw IDs.
  const order = [...last.keys()];
  const shape = ids.map((id, i) => {
    if (s === 'stock') return idClasses([id]).join('+');
    return String(order.indexOf(id)) + (interruptions.includes(i) ? '!' : '');
  });
  tokens.push(s + ':sequence:' + shape.join('/'));
  return tokens;
}

export function selectBatch(
  s: Scenario,
  seed: number,
  seen: Set<string>,
  covered: Set<string>,
  focus?: Trace,
): Trace[] {
  const pool = discover(s, seed, seen, 128);
  const holdouts = pool.slice(-16);
  const target = new Set(focus ? features(s, focus) : []);
  const candidates = pool.slice(0, -16).map((trace) => {
    const tokens = features(s, trace);
    const common = tokens.filter((token) => target.has(token)).length;
    const proximity =
      common / Math.max(1, target.size + tokens.length - common);
    return { trace, tokens, proximity };
  });
  const used = new Set<string>();
  const selected: Trace[] = [];
  while (selected.length < 48 && candidates.length) {
    let best = 0,
      bestScore = -Infinity;
    for (const [i, { tokens, proximity }] of candidates.entries()) {
      let score = 30 * proximity;
      for (const token of tokens) {
        if (!used.has(token)) score += covered.has(token) ? 0.15 : 1;
      }
      if (score > bestScore) {
        best = i;
        bestScore = score;
      }
    }
    const [winner] = candidates.splice(best, 1);
    selected.push(winner.trace);
    for (const token of winner.tokens) used.add(token);
  }
  return [...selected, ...holdouts];
}

export function choose(
  rows: {
    scenario: Scenario;
    passed: boolean;
    novel?: number;
    failures?: number;
  }[],
): Scenario {
  let best: Scenario = 'duplicate',
    bestScore = -Infinity;
  for (const scenario of scenarios) {
    const history = rows.filter((row) => row.scenario === scenario);
    const last = history.at(-1);
    const age =
      rows.length - 1 - rows.findLastIndex((row) => row.scenario === scenario);
    const failure = last?.failures && age === 0 ? 15 : 0;
    const novelty = Math.min(2, Math.log1p(Math.max(0, last?.novel ?? 0)));
    const score =
      age >= 6
        ? 1000 + age
        : (failure + novelty) / (1 + age) +
          4 / (1 + history.length) +
          age * 0.5;
    if (score > bestScore) {
      best = scenario;
      bestScore = score;
    }
  }
  return best;
}
