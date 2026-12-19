import { createHash } from 'node:crypto';
import type { Trace } from './discovery.ts';
import type { Scenario } from './lab.ts';

export function trace(
  s: Scenario,
  ids: string[],
  interruptions: number[],
): Trace {
  const key = createHash('sha256')
    .update(JSON.stringify([s, ids, interruptions]))
    .digest('hex');
  const distinct = [...new Set(ids)];
  let expected: Trace['expected'];

  if (s === 'stock') {
    const orders = ids.slice(0, 3);
    expected = { orders, inventory: 3 - orders.length };
  } else if (s === 'recovery') {
    const stops = new Set(interruptions);
    const completed = new Set(ids.filter((_, i) => !stops.has(i)));
    expected = {
      orders: [...completed],
      pending: distinct.filter((id) => !completed.has(id)),
      inventory: 10 - distinct.length,
    };
  } else {
    expected = { orders: distinct, inventory: 10 - distinct.length };
  }

  return {
    key,
    name: s,
    ids: [...ids],
    interruptions: [...interruptions],
    expected,
  };
}

function reductions(s: Scenario, t: Trace): Trace[] {
  const candidates = new Map<string, Trace>();
  const { ids, interruptions } = t;

  function add(next: Trace) {
    candidates.set(next.key, next);
  }

  for (let size = 1; size < ids.length; size *= 2) {
    for (let start = 0; start + size <= ids.length; start++) {
      const end = start + size;
      const remaining = [...ids.slice(0, start), ...ids.slice(end)];
      const stops = interruptions
        .filter((i) => i < start || i >= end)
        .map((i) => (i < start ? i : i - size));
      add(trace(s, remaining, stops));
    }
  }

  for (const stop of interruptions) {
    add(
      trace(
        s,
        ids,
        interruptions.filter((i) => i !== stop),
      ),
    );
  }

  return [...candidates.values()];
}

export async function minimize(
  s: Scenario,
  input: Trace,
  probe: (batch: Trace[]) => Promise<Set<string>>,
  allowed: () => boolean,
) {
  let minimal = input;
  let rounds = 0;
  let probed = 0;
  let complete = false;
  const passed = new Set<string>();

  while (rounds < 4) {
    const candidates = reductions(s, minimal).filter((t) => !passed.has(t.key));
    if (!candidates.length) {
      complete = true;
      break;
    }
    if (!allowed()) break;

    const batch = candidates.slice(0, 64);
    const failing = await probe(batch);
    rounds++;
    probed += batch.length;

    for (const candidate of batch) {
      if (!failing.has(candidate.key)) passed.add(candidate.key);
    }

    const best = batch
      .filter((t) => failing.has(t.key))
      .sort(
        (a, b) =>
          a.ids.length - b.ids.length ||
          a.interruptions.length - b.interruptions.length,
      )[0];

    if (!best) {
      complete = batch.length === candidates.length;
      break;
    }
    minimal = best;
  }

  return { original: input, minimal, rounds, probed, complete };
}

export function neighbors(s: Scenario, t: Trace): Trace[] {
  const result = new Map<string, Trace>();
  const { ids, interruptions } = t;

  function add(nextIds: string[], stops = interruptions) {
    if (result.size >= 8 || !nextIds.length || nextIds.length > 20) return;
    if (s === 'stock' && new Set(nextIds).size !== nextIds.length) return;
    const next = trace(s, nextIds, stops);
    if (next.key !== t.key) result.set(next.key, next);
  }

  if (s === 'stock') {
    add([...ids].reverse());
    add([...ids.slice(1), ...ids.slice(0, 1)]);
    for (let i = 1; i < ids.length && result.size < 8; i++) {
      const reordered = [...ids];
      [reordered[i - 1], reordered[i]] = [reordered[i], reordered[i - 1]];
      add(reordered);
    }
    return [...result.values()];
  }

  for (let i = 0; i < ids.length && result.size < 8; i++) {
    if (s === 'recovery') {
      const stops = new Set(interruptions);
      if (stops.has(i)) stops.delete(i);
      else stops.add(i);
      add(
        ids,
        [...stops].sort((a, b) => a - b),
      );
    }

    if (ids.length < 20) {
      for (const position of [i + 1, ids.length, 0]) {
        const retry = [...ids];
        retry.splice(position, 0, ids[i]);
        add(
          retry,
          interruptions.map((j) => (j >= position ? j + 1 : j)),
        );
      }
    }

    if (i > 0) {
      const reordered = [...ids];
      [reordered[i - 1], reordered[i]] = [reordered[i], reordered[i - 1]];
      add(reordered);
    }
  }

  return [...result.values()];
}
