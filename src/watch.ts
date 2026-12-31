import { guardedRequest } from './durability.ts';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
  appendFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { runCrew } from './crew.ts';
import { experiment, inspect, seed, verify, type Scenario } from './lab.ts';
import { discover, type Trace } from './discovery.ts';
import { inspectGate } from './quality.ts';
import { planRepair, readiness } from './decision.ts';
import { selectBatch } from './adaptive.ts';
import { minimize, neighbors } from './shrink.ts';
import { requestModel } from './tirion.ts';

export function save(file: string, text: string) {
  writeFileSync(file + '.tmp', text);
  renameSync(file + '.tmp', file);
}
const digest = (source: string) =>
  createHash('sha256').update(source).digest('hex');
const samples = { duplicate: 'payment', stock: 'stock', recovery: 'recovery' };

function requireCases<T extends { cases: unknown[]; error?: string }>(
  checks: T,
  fallback: string,
) {
  if (!checks.cases.length) throw Error(checks.error ?? fallback);
  return checks;
}

export type Investigation = {
  seed: number;
  seen: Set<string>;
  sha: string;
  gate?: typeof inspectGate;
  covered?: Set<string>;
  focus?: Trace;
  canReduce?: () => boolean;
  trial?: boolean;
};

// Omega still checkpoints each stage. Routine decisions use local evidence.
export async function watch(
  dir: string,
  scenario: Scenario,
  count: number,
  reserve: (key: string) => boolean,
  cached?: string,
  model = requestModel,
  investigation?: Investigation,
) {
  mkdirSync(dir, { recursive: true });
  const path = (name: string) => join(dir, name);
  const read = (name: string) => readFileSync(path(name), 'utf8');
  const json = (name: string) => JSON.parse(read(name + '.json'));
  const event = (step: string, data: object = {}) =>
    appendFileSync(
      path('activity.jsonl'),
      JSON.stringify({ time: new Date().toISOString(), step, ...data }) + '\n',
    );
  async function stage<T>(name: string, fn: () => Promise<T>) {
    if (existsSync(path(name + '.json'))) return json(name);
    event(name + '.started');
    const value = await fn();
    save(path(name + '.json'), JSON.stringify(value));
    event(name + '.saved');
    return value;
  }
  if (!existsSync(path('scenario.txt'))) save(path('scenario.txt'), scenario);
  if (read('scenario.txt').trim() !== scenario)
    throw Error('Scenario mismatch');
  const source = seed(scenario);
  if (!existsSync(path('original.ts'))) save(path('original.ts'), source);
  if (read('original.ts') !== source)
    throw Error('Fixture changed during resume');
  if (investigation && existsSync(path('workload.json'))) {
    const prior = json('workload');
    if (prior.seed !== investigation.seed || prior.sha !== investigation.sha)
      throw Error('Resume requires the same seed and revision');
  }
  const file = samples[scenario] + '-candidate.ts';
  function generate(config: Investigation) {
    const { seed, seen, covered, focus } = config;
    if (!covered) return discover(scenario, seed, seen);
    const batch = selectBatch(scenario, seed, seen, covered, focus);
    if (focus) {
      const keys = new Set(batch.map((t) => t.key));
      const related = neighbors(scenario, focus).filter(
        (t) => !seen.has(t.key) && !keys.has(t.key),
      );
      const additions = [focus, ...related].filter((t) => !keys.has(t.key));
      batch.splice(48 - additions.length, additions.length, ...additions);
    }
    return batch;
  }
  const suite = (holdout = false): Trace[] => {
    if (!investigation) return [];
    const batch = json('workload');
    return holdout ? batch.traces.slice(48) : batch.traces.slice(0, 48);
  };
  async function probe(code: string, holdout = false) {
    event('docker');
    return requireCases(
      await verify(code, scenario, suite(holdout)),
      'Docker verification unavailable',
    );
  }
  async function reduce(candidate: string, failure: Trace | undefined) {
    if (!failure?.key || !investigation?.covered) return failure;
    const input: Trace = json('workload').traces.find(
      (t: Trace) => t.key === failure.key,
    );
    if (!input) return failure;
    let round = 0;
    const result = await stage('reduction', async () => {
      const evidence: unknown[] = [];
      const reduced = await minimize(
        scenario,
        input,
        async (batch) => {
          const checks = await stage('shrink-' + ++round, async () => {
            event('docker');
            return requireCases(
              await verify(candidate, scenario, batch, false),
              'No reduction observations',
            );
          });
          const failed = checks.cases.filter(
            (c: { passed: boolean }) => !c.passed,
          );
          evidence.push(...failed);
          return new Set<string>(failed.map((c: Trace) => c.key));
        },
        investigation.canReduce ?? (() => true),
      );
      return {
        ...reduced,
        observed:
          evidence.find((item: any) => item.key === reduced.minimal.key) ??
          failure,
      };
    });
    return result.observed;
  }
  async function repair() {
    const control = await stage('control', () => probe(source));
    if (control.passed)
      throw Error('Original no longer reproduces the failure');
    const example = new URL('../examples/' + file, import.meta.url);
    if (!existsSync(path('attempt-1.ts')))
      save(path('attempt-1.ts'), cached ?? readFileSync(example, 'utf8'));
    let candidate = read('attempt-1.ts');
    let checks = await stage('checks-1', () => probe(candidate));
    event('candidate', { attempt: 1, passed: checks.passed });
    const gate =
      investigation &&
      (await stage('quality', () =>
        (investigation.gate ?? inspectGate)(
          investigation.sha,
          file,
          digest(candidate),
        ),
      ));
    const failure = checks.cases
      .filter((c: { passed: boolean }) => !c.passed)
      .sort((a: Trace, b: Trace) => a.ids.length - b.ids.length)[0];
    const plan = planRepair(
      gate,
      await reduce(candidate, failure),
      scenario,
      inspect(scenario).invariant,
      candidate,
    );
    if (plan) {
      event('triage', {
        issues: plan.issues,
        key: plan.key,
        failedCase: failure?.key ?? failure?.name,
      });
      if (!existsSync(path('attempt-2.ts'))) {
        const workspace = path('empty');
        mkdirSync(workspace, { recursive: true });
        const answer = await guardedRequest(dir, 'scheduled-repair', plan.prompt, async () => {
          event('tirion', { role: 'Tirion repair', key: plan.key });
          return model(workspace, plan.prompt);
        }, () => reserve(plan.key));
        if (answer === null) {
          event('deferred', { key: plan.key });
          return record(candidate, checks.passed);
        }
        save(
          path('attempt-2.ts'),
          answer
            .replace(/^\x60{3}[^\n]*\n/, '')
            .replace(/\x60{3}$/, '')
            .trim() + '\n',
        );
      }
      candidate = read('attempt-2.ts');
      checks = await stage('checks-2', async () => {
        const reduction =
          existsSync(path('reduction.json')) && json('reduction');
        if (!reduction || reduction.minimal.key === reduction.original.key)
          return probe(candidate);
        event('docker');
        const result = await verify(candidate, scenario, [
          ...suite(),
          reduction.minimal,
        ]);
        return requireCases(result, 'Repair check unavailable');
      });
      event('candidate', { attempt: 2, passed: checks.passed });
    }
    return record(candidate, checks.passed);
  }
  function record(candidate: string, passed: boolean) {
    save(path('candidate.ts'), candidate);
    return {
      passed,
      sha256: digest(candidate),
      decision: 'Human review required',
    };
  }
  function evidence() {
    if (!investigation) return '';
    const gate = json('quality');
    const failures = (name: string) =>
      json(name).cases.filter(
        (c: { key?: string; passed: boolean }) => c.key && !c.passed,
      ).length;
    return [
      'Seed ' +
        investigation.seed +
        ' · 48 discovery traces + 16 independent holdouts',
      'Generated failures · control ' +
        failures('control') +
        ' · initial candidate ' +
        failures('checks-1'),
      'SonarQube ' + gate.gate + ' · ' + gate.reason + ' · ' + gate.checkedAt,
      'Analyzed ' +
        (gate.analyzed || 'unavailable') +
        ' · open findings ' +
        gate.issues.length,
      ...gate.issues
        .slice(0, 5)
        .map(
          (i: { component: string; rule: string; severity: string }) =>
            '- ' + i.severity + ' ' + i.rule + ' ' + i.component,
        ),
      'Evidence: workload.json, control.json, checks-1.json, verification.json, quality.json',
    ].join('\n');
  }
  await runCrew(
    dir,
    {
      inspect: () => stage('architecture', async () => inspect(scenario)),
      ask: async (role) => {
        if (role === 'planner') return String(count);
        if (role === 'detective')
          return (
            'Observed ' +
            JSON.stringify(json('experiment').baseline) +
            ' against ' +
            inspect(scenario).invariant
          );
        const result = json('verification');
        return (
          'Local verification ' +
          (result.passed ? 'passed' : 'failed') +
          '. ' +
          result.decision
        );
      },
      experiment: (plan) =>
        stage('experiment', async () => {
          if (investigation) {
            await stage('workload', async () => ({
              seed: investigation.seed,
              sha: investigation.sha,
              scenario,
              focus: investigation.focus?.key,
              trial: investigation.trial,
              traces: generate(investigation),
            }));
          }
          const result = experiment(plan, scenario);
          event('observed', { result });
          return result;
        }),
      repair: (diagnosis) =>
        stage('repair', async () => {
          save(path('diagnosis.txt'), diagnosis);
          return repair();
        }),
      verify: () =>
        stage('verification', async () => {
          const result = json('repair');
          if (!result.sha256) return result;
          const code = read('candidate.ts');
          if (digest(code) !== result.sha256) throw Error('Candidate changed');
          const checks = await probe(code, true);
          const passed = result.passed && checks.passed;
          const gate = investigation && json('quality');
          const verdict = readiness(gate, result.sha256, passed);
          event('readiness', {
            ...verdict,
            gate: gate?.gate,
            issues: gate?.issues.length,
          });
          return { ...result, passed, checks, ...verdict };
        }),
      report: async (summary) => {
        save(
          path('morning.md'),
          ['# Overnight · ' + scenario, '', summary, evidence()].join('\n') +
            '\n',
        );
        return { passed: json('verification').passed };
      },
    },
    scenario,
  );
  const result = json('verification');
  if (result.passed && digest(read('candidate.ts')) !== result.sha256)
    throw Error('Candidate changed');
  return {
    passed: result.passed,
    checks: result.checks?.cases.length ?? 0,
    ready: result.ready ?? false,
    generated: investigation ? json('workload').traces.length : 0,
    sha256: result.sha256,
    decision: result.decision,
  };
}
