import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { features } from './adaptive.ts';
import type { Trace } from './discovery.ts';
import type { Scenario } from './lab.ts';

export class History {
  seen = new Set<string>();
  covered = new Set<string>();
  failed = new Set<string>();
  focus = new Map<Scenario, Trace>();
  observe(run: string, s: Scenario) {
    const path = (name: string) => join('runs', 'crew', run, name);
    const raw = (name: string) =>
      existsSync(path(name)) ? readFileSync(path(name), 'utf8') : '';
    const read = (name: string) => JSON.parse(raw(name + '.json') || '{}');
    const batch = read('workload');
    const checks = read('checks-1');
    const final = read('verification');
    const reduction = read('reduction');
    const gate = read('quality');
    const events = raw('activity.jsonl')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line));
    const count = (name: string) =>
      events.filter((e) => e.step === name).length;
    const before = [this.seen.size, this.covered.size, this.failed.size];
    const observations = [
      ...(checks.cases ?? []),
      ...(final.checks?.cases ?? []),
    ].filter((c) => c.key);
    const failures = observations.filter((c) => !c.passed);
    const traces: Trace[] = batch.traces ?? [];
    for (const t of traces) {
      if (!observations.some((c) => c.key === t.key)) continue;
      this.seen.add(t.key);
      for (const token of features(s, t)) this.covered.add(token);
    }
    for (const c of failures) this.failed.add(c.key);
    const target =
      reduction.minimal ??
      traces.find((t) => failures.some((c) => c.key === t.key));
    const focus = this.focus.has(s);
    if (target) this.focus.set(s, target);
    else if (final.passed) this.focus.delete(s);
    const replies = Number(existsSync(path('attempt-2.ts')));
    const symptom =
      batch.trial && s === 'duplicate' && failures.length
        ? 'Injected retry guard stops deduplicating after four orders'
        : failures.length
          ? {
              duplicate: 'Retry changed orders or stock',
              stock:
                'Checkout violated the three-unit capacity or acceptance order',
              recovery:
                'Restored cart deviated from reservation or completion state',
            }[s]
          : undefined;
    return {
      seed: batch.seed,
      focus,
      unique: this.seen.size - before[0],
      novel: this.covered.size - before[1],
      newFailures: this.failed.size - before[2],
      failures: failures.length,
      cause:
        symptom && failures.length
          ? symptom +
            '. Expected ' +
            JSON.stringify(failures[0].expected) +
            ', observed ' +
            JSON.stringify(failures[0].actual).slice(0, 400)
          : undefined,
      reduction: reduction.minimal
        ? reduction.original.ids.length +
          ' to ' +
          reduction.minimal.ids.length +
          ' steps, ' +
          reduction.rounds +
          ' rounds'
        : undefined,
      gate: gate.gate,
      issues: gate.issues?.map(
        (i: any) => i.rule + ' ' + i.component + ' ' + i.message,
      ),
      docker: count('docker'),
      calls: count('tirion'),
      replies,
      verified: Number(replies && final.passed === true),
    };
  }
}
