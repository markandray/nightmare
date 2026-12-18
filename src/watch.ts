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
import { requestModel } from './tirion.ts';

export function save(file: string, text: string) {
  writeFileSync(file + '.tmp', text);
  renameSync(file + '.tmp', file);
}
const digest = (source: string) =>
  createHash('sha256').update(source).digest('hex');
const samples = { duplicate: 'payment', stock: 'stock', recovery: 'recovery' };

// Omega still checkpoints each stage. Routine decisions use local evidence.
export async function watch(
  dir: string,
  scenario: Scenario,
  count: number,
  reserve: () => boolean,
  cached?: string,
  model = requestModel,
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
  async function probe(code: string) {
    const checks = await verify(code, scenario);
    if (!checks.cases.length) throw Error('Docker verification unavailable');
    return checks;
  }
  async function repair() {
    const control = await stage('control', () => probe(source));
    if (control.passed)
      throw Error('Original no longer reproduces the failure');
    const example = new URL(
      '../examples/' + samples[scenario] + '-candidate.ts',
      import.meta.url,
    );
    if (!existsSync(path('attempt-1.ts')))
      save(path('attempt-1.ts'), cached ?? readFileSync(example, 'utf8'));
    let candidate = read('attempt-1.ts');
    let checks = await stage('checks-1', () => probe(candidate));
    event('candidate', { attempt: 1, passed: checks.passed });
    if (!checks.passed) {
      if (!existsSync(path('attempt-2.ts'))) {
        const workspace = path('empty');
        mkdirSync(workspace, { recursive: true });
        if (!reserve())
          return {
            passed: false,
            decision: 'Saved repair failed. No model call available.',
          };
        event('tirion', { role: 'Tirion repair' });
        const failure = checks.cases.find(
          (c: { passed: boolean }) => !c.passed,
        );
        const answer = await model(
          workspace,
          [
            'Return only corrected standalone TypeScript. Preserve exports and signatures. No imports or side effects.',
            inspect(scenario).invariant,
            source,
            JSON.stringify(failure).slice(0, 900),
          ].join('\n'),
        );
        save(
          path('attempt-2.ts'),
          answer
            .replace(/^\x60{3}[^\n]*\n/, '')
            .replace(/\x60{3}$/, '')
            .trim() + '\n',
        );
      }
      candidate = read('attempt-2.ts');
      checks = await stage('checks-2', () => probe(candidate));
      event('candidate', { attempt: 2, passed: checks.passed });
    }
    save(path('candidate.ts'), candidate);
    return {
      passed: checks.passed,
      sha256: digest(candidate),
      decision: 'Human review required',
    };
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
          const checks = await probe(code);
          return { ...result, passed: result.passed && checks.passed, checks };
        }),
      report: async (summary) => {
        save(
          path('morning.md'),
          '# Overnight · ' + scenario + '\n\n' + summary + '\n',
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
    sha256: result.sha256,
    decision: result.decision,
  };
}
