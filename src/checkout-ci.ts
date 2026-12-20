import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  AgentWorkflowRunner, OmegaRuntime, ProviderRegistry, ToolRegistry,
  defineWorkflow, inputStep, outputStep, tool, toolStep,
} from '@future-agi/omega-core';
import { discover } from './discovery.ts';
import { verify, type Scenario } from './lab.ts';
import { toolJournal } from './durability.ts';

type Suite = { name: string; cases: Awaited<ReturnType<typeof verify>>['cases'] };

export function summarize(scenario: string, seed: number, candidateSha256: string, suites: Suite[]) {
  const summaries = suites.map(({ name, cases }) => ({
    name,
    total: cases.length,
    passedCount: cases.filter(c => c.passed === true).length,
  }));
  const total = summaries.reduce((sum, s) => sum + s.total, 0);
  const passedCount = summaries.reduce((sum, s) => sum + s.passedCount, 0);
  const failures = suites.flatMap(({ name, cases }) =>
    cases.filter(c => c.passed !== true).map(c => ({ ...c, suite: name }))
  ).sort((a, b) => a.ids.length - b.ids.length);
  return {
    schemaVersion: 1 as const,
    scenario,
    seed,
    candidateSha256,
    passed: total > 0 && summaries.every(s => s.total > 0 && s.passedCount === s.total),
    score: total > 0 ? Math.round((passedCount * 10000) / total) / 100 : 0,
    total,
    passedCount,
    suites: summaries,
    failures,
  };
}

export async function checkCheckout(source: string, scenario: Scenario, seed: number) {
  const traces = discover(scenario, seed, new Set());
  const tasks = [
    { name: 'fixed', inputs: [], fixed: true },
    { name: 'discovery', inputs: traces.slice(0, 48), fixed: false },
    { name: 'holdout', inputs: traces.slice(48), fixed: false },
  ];
  const tools = new ToolRegistry();
  const suites: Suite[] = [];
  let problem = '';
  for (const { name, inputs, fixed } of tasks) {
    tools.register(tool({
      name, description: 'Verify ' + name + ' checkout cases in Docker',
      annotations: { idempotent: true },
      inputSchema: { type: 'object', properties: {} },
      async execute() {
        const result = await verify(source, scenario, inputs, fixed);
        if (!result.cases.length) {
          problem = name + ': ' + ('error' in result ? result.error : 'No observations');
          throw Error(problem);
        }
        suites.push({ name, cases: result.cases });
        return { count: result.cases.length, passed: result.passed };
      },
    }));
  }
  const workflow = defineWorkflow({
    id: 'checkout-ci', name: 'Checkout reliability',
    steps: [inputStep(), ...tasks.map(({ name }) => toolStep(name, name, { arguments: {} })),
      outputStep('final', { inputFrom: 'nodes.holdout.content' })],
  }).workflow;
  const dir = mkdtempSync(join(tmpdir(), 'nightmare-ci-'));
  try {
    const runner = new AgentWorkflowRunner({
      runtime: new OmegaRuntime({ tools, providers: new ProviderRegistry() }),
      journal: toolJournal(dir), agents: [],
    });
    const run = await runner.run(workflow, { input: {} });
    if (run.status !== 'succeeded' || suites.length !== tasks.length)
      throw Error(problem || 'Omega did not finish all checkout suites');
    return summarize(scenario, seed, createHash('sha256').update(source).digest('hex'), suites);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
