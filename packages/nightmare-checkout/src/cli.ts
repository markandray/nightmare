#!/usr/bin/env node
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { AdapterError, allScenarios, replayCheckout, testCheckout } from './engine.ts';
import { formatCase, formatReport } from './report.ts';
import type { CheckoutAdapter, Scenario } from './types.ts';

const usage = `Usage
  nightmare-checkout test <adapter>                 Repeat checkouts and look for damage
  nightmare-checkout replay <adapter> "<sequence>"  Run one sequence from a report

Options
  --seed <number>      Same seed, same cases (default 421)
  --cases <number>     How many cases to run (default 60)
  --scenario <name>    ${allScenarios.join(', ')}. Repeat to pick several
  --timeout <ms>       Time limit for one request (default 5000)
  --json               Print the result as JSON, and the readable report to stderr

Sequences
  "A A"          send checkout A, then send it again
  "(A A)"        send it twice at the same moment
  "A!charge A"   make it fail at step("charge"), then retry

Exit codes
  0 passed   1 a retry went wrong   2 the test could not run`;

function whole(name: string, value?: string) {
  if (value === undefined) return undefined;
  if (!/^\d{1,10}$/.test(value)) throw new RangeError(`--${name} must be a whole number`);
  return Number(value);
}

async function load(file: string): Promise<CheckoutAdapter> {
  try {
    const module = await import(pathToFileURL(resolve(file)).href);
    return module.default;
  } catch (error) {
    throw new AdapterError(`Could not load ${file}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      seed: { type: 'string' },
      cases: { type: 'string' },
      scenario: { type: 'string', multiple: true },
      timeout: { type: 'string' },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) return { code: 0, text: usage, json: undefined };
  const [command, file, sequence, ...extra] = positionals;
  const valid = file && !extra.length && (command === 'test' ? !sequence : command === 'replay' && sequence);
  if (!valid) throw new RangeError(usage);

  const timeout = whole('timeout', values.timeout);
  // The app runs in this process, so its own logging must not end up in the JSON.
  if (values.json) process.stdout.write = process.stderr.write.bind(process.stderr);
  const json = (result: object) => (values.json ? JSON.stringify(result, null, 2) : undefined);
  if (command === 'replay') {
    const result = await replayCheckout(await load(file), sequence, { timeout });
    return { code: result.passed ? 0 : 1, text: formatCase(result), json: json(result) };
  }
  const report = await testCheckout(await load(file), {
    timeout,
    seed: whole('seed', values.seed),
    cases: whole('cases', values.cases),
    scenarios: values.scenario as Scenario[] | undefined,
  });
  return { code: report.passed ? 0 : 1, text: formatReport(report, file), json: json(report) };
}

const print = process.stdout.write.bind(process.stdout);

// Open servers or timers in the app must not keep the command running.
const finish = (stream: NodeJS.WriteStream, text: string, code: number) =>
  stream.write(text + '\n', () => process.exit(code));

process.on('uncaughtException', (error) => {
  finish(process.stderr, `The app crashed outside a request, so the test stopped: ${error.stack ?? error}`, 2);
});

try {
  const { code, text, json } = await main();
  if (json) await new Promise<void>((done) => { print(json + '\n', () => done()); });
  finish(json ? process.stderr : process.stdout, text, code);
} catch (error) {
  const known = error instanceof AdapterError || error instanceof RangeError || (error as { code?: string }).code?.startsWith('ERR_PARSE_ARGS');
  const message = error instanceof Error ? error.message : String(error);
  finish(process.stderr, known ? message : `Could not run the test: ${error instanceof Error ? error.stack : message}`, 2);
}
