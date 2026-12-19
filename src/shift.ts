import { toolJournal } from './durability.ts';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  AgentWorkflowRunner, OmegaRuntime, ProviderRegistry, ToolRegistry,
  defineWorkflow, inputStep, outputStep, tool, toolStep,
} from '@future-agi/omega-core';
import { replay } from './experiment.ts';

const id = process.argv[2];
if (!id || !/^[A-Za-z0-9_-]+$/.test(id)) throw new Error('Usage: node src/shift.ts <run-id> (letters, digits, _ or -)');

const dir = join('runs', id);
const checkpointFile = join(dir, 'checkpoint.json');
const finalFile = join(dir, 'final.json');
mkdirSync(dir, { recursive: true });

function save(file: string, value: unknown) {
  writeFileSync(`${file}.tmp`, JSON.stringify(value), { flush: true });
  renameSync(`${file}.tmp`, file);
}

if (existsSync(finalFile)) {
  console.log(`Run ${id} already completed`);
} else {
  const tools = new ToolRegistry();
  for (const variant of ['baseline', 'reference'] as const) {
    tools.register(tool({
      name: variant,
      annotations: { idempotent: true },
      description: `Replay three deliveries against ${variant}`,
      inputSchema: { type: 'object', properties: {} },
      async execute() {
        if (variant === 'reference' && process.env.NIGHTMARE_PAUSE === '1') {
          console.error('Paused before reference');
          while (true) await sleep(60_000);
        }
        const result = replay(variant, 3);
        const line = JSON.stringify({ timestamp: new Date().toISOString(), variant, ...result });
        const log = join(dir, 'events.jsonl');
        const prior = existsSync(log) ? readFileSync(log, 'utf8') : '';
        if (!prior.trim().split('\n').some(row => row && JSON.parse(row).variant === variant)) {
          writeFileSync(log + '.tmp', prior + line + '\n', { flush: true });
          renameSync(log + '.tmp', log);
        }
        console.log(line);
        return result;
      },
    }));
  }

  const workflow = defineWorkflow({
    id: 'shift', name: 'Duplicate delivery replay',
    steps: [
      inputStep(),
      toolStep('baseline', 'baseline', { arguments: {} }),
      toolStep('reference', 'reference', { arguments: {} }),
      outputStep('final', { inputFrom: 'nodes.reference.content' }),
    ],
  }).workflow;
  const runner = new AgentWorkflowRunner({
    journal: toolJournal(dir),
    runtime: new OmegaRuntime({ tools, providers: new ProviderRegistry() }),
    agents: [],
    onEvent(event) {
      if (event.kind === 'workflow.checkpointed') {
        save(checkpointFile, { workflowRunId: event.workflowRunId, checkpoint: event.checkpoint });
      }
    },
  });

  const checkpoint = existsSync(checkpointFile) && JSON.parse(readFileSync(checkpointFile, 'utf8')).checkpoint;
  const run = checkpoint
    ? await runner.resume(workflow, { input: checkpoint.state.input }, { checkpoint })
    : await runner.run(workflow, { input: {} });
  if (run.status !== 'succeeded') throw new Error(run.error ?? `Workflow ${run.status}`);
  save(finalFile, { workflowRunId: run.id, status: run.status });
}
