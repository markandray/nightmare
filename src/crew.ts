import { checkReceipts, toolJournal } from './durability.ts';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import {
  AgentWorkflowRunner,
  OmegaRuntime,
  ProviderRegistry,
  ToolRegistry,
  agentStep,
  defineWorkflow,
  inputStep,
  messageToText,
  outputStep,
  tool,
  toolStep,
  type AgentSpec,
  type JsonObject,
  type ModelProvider,
} from '@future-agi/omega-core';

import type { Scenario } from './lab.ts';

type CrewOps = {
  inspect(): Promise<JsonObject>;
  experiment(plan: string): Promise<JsonObject>;
  repair(diagnosis: string): Promise<JsonObject>;
  verify(): Promise<JsonObject>;
  report(summary: string): Promise<JsonObject>;
  ask(role: string, prompt: string): Promise<string>;
};

function save(file: string, value: unknown) {
  writeFileSync(`${file}.tmp`, JSON.stringify(value), { flush: true });
  renameSync(`${file}.tmp`, file);
}

export async function runCrew(
  dir: string,
  ops: CrewOps,
  scenario: Scenario = 'duplicate',
) {
  mkdirSync(dir, { recursive: true });
  const checkpointFile = join(dir, 'checkpoint.json');
  const finalFile = join(dir, 'final.json');
  if (existsSync(finalFile)) return;
  checkReceipts(dir);

  const model: ModelProvider = {
    id: 'nightmare-crew',
    supports: ['text'],
    async generate({ agent, messages }) {
      const input = messageToText(
        messages.findLast((message) => message.role === 'user'),
      );
      return {
        content: await ops.ask(agent.id, `${agent.instructions}\n\n${input}`),
      };
    },
  };
  const agent = (id: string, instructions: string): AgentSpec => ({
    id,
    name: id,
    instructions,
    model: model.id,
    tools: [],
  });
  const planner = agent(
    'planner',
    {
      recovery:
        'Choose 2 to 10 attempts for one checkout interrupted on the first attempt then restored and retried. Start with the integer count.',
      stock:
        'Plan a stock oversell test with distinct checkout IDs against 3 units. Start with the integer number of checkout attempts (4 to 10 inclusive), then briefly explain why.',
      duplicate:
        'Use the architecture to plan a duplicate delivery stress test. Start your answer with the chosen integer delivery count (2 to 10 inclusive), then briefly explain why.',
    }[scenario],
  );
  const detective = agent(
    'detective',
    {
      recovery:
        'Explain why resuming an interrupted checkout loses inventory. Use the evidence and propose a repair.',
      stock:
        'Diagnose the stock oversell from the experiment evidence. Explain excess orders and negative inventory and recommend a repair.',
      duplicate:
        'Diagnose the idempotency issue from the experiment evidence. Explain the observed effects and recommend a repair.',
    }[scenario],
  );
  const reporter = agent(
    'reporter',
    'Write a short, honest morning handoff based on verification evidence. State what passed, what failed and what remains unverified.',
  );

  const tools = new ToolRegistry();
  function operation(name: Exclude<keyof CrewOps, 'ask'>, from?: AgentSpec) {
    tools.register(
      tool({
        name,
        annotations: { idempotent: true },
        description: `Run the ${name} operation`,
        inputSchema: from
          ? {
              type: 'object',
              properties: { text: { type: 'string' } },
              required: ['text'],
            }
          : { type: 'object', properties: {} },
        async execute({ text }: JsonObject) {
          if (name === 'inspect' || name === 'verify')
            return JSON.stringify(await ops[name]());
          if (typeof text !== 'string')
            throw new Error(`Missing agent text for ${name}`);
          return JSON.stringify(await ops[name](text));
        },
      }),
    );
    return toolStep(name, name, {
      arguments: from ? { text: `{{nodes.${from.id}.content}}` } : {},
    });
  }

  const workflow = defineWorkflow({
    id: 'crew',
    name: {
      recovery: 'Nightmare checkout recovery',
      stock: 'Nightmare stock oversell investigation',
      duplicate: 'Nightmare duplicate delivery investigation',
    }[scenario],
    steps: [
      inputStep(),
      operation('inspect'),
      agentStep('planner', planner, {
        input: 'Architecture: {{nodes.inspect.content}}',
      }),
      operation('experiment', planner),
      agentStep('detective', detective, {
        input: 'Experiment evidence: {{nodes.experiment.content}}',
      }),
      operation('repair', detective),
      operation('verify'),
      agentStep('reporter', reporter, {
        input: 'Verification evidence: {{nodes.verify.content}}',
      }),
      operation('report', reporter),
      outputStep('final', { inputFrom: 'nodes.report.content' }),
    ],
  }).workflow;
  const runner = new AgentWorkflowRunner({
    journal: toolJournal(dir),
    runtime: new OmegaRuntime({
      tools,
      providers: new ProviderRegistry().register(model),
    }),
    agents: [planner, detective, reporter],
    onEvent(event) {
      if (event.kind !== 'workflow.checkpointed') return;
      const { workflowRunId, checkpoint } = event;
      save(checkpointFile, { workflowRunId, checkpoint });
      const row = {
        phase: checkpoint.phase,
        superstep: checkpoint.superstep,
        next: checkpoint.nextNodeIds,
      };
      appendFileSync(
        join(dir, 'checkpoints.jsonl'),
        `${JSON.stringify(row)}\n`,
      );
    },
  });

  const checkpoint =
    existsSync(checkpointFile) &&
    JSON.parse(readFileSync(checkpointFile, 'utf8')).checkpoint;
  const run = checkpoint
    ? await runner.resume(
        workflow,
        { input: checkpoint.state.input },
        { checkpoint },
      )
    : await runner.run(workflow, { input: {} });
  if (run.status !== 'succeeded') {
    const failed = run.steps.findLast((step) => step.status === 'failed');
    throw new Error(
      failed?.error
        ? `Workflow ${run.status} at ${failed.nodeId}: ${failed.error}`
        : `Workflow ${run.status}`,
    );
  }
  save(finalFile, { workflowRunId: run.id, status: run.status });
}
