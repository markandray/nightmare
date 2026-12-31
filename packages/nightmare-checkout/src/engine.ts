import { formatTrace, generate, keyFor, labels, parseTrace, reductions, stepName, type Send, type Trace } from './sequence.ts';
import type {
  AttemptRecord, CaseResult, CheckoutAdapter, Failure, Observation, Options, Problem, Report, Scenario,
} from './types.ts';

/** The app or adapter could not be tested. This is not a verdict on the checkout. */
export class AdapterError extends Error {
  override name = 'AdapterError';
}

const text = (error: unknown) => (error instanceof Error ? error.message : String(error));
export const allScenarios: Scenario[] = ['duplicate', 'concurrent', 'interrupted'];

function checkAdapter(adapter: CheckoutAdapter) {
  for (const name of ['setup', 'checkout', 'inspect'] as const) {
    if (typeof adapter?.[name] !== 'function')
      throw new AdapterError(`The adapter has no ${name}() function. Export the adapter object as the default export`);
  }
}

async function observe(adapter: CheckoutAdapter, app: unknown): Promise<Observation> {
  let seen: Observation;
  try {
    seen = await adapter.inspect(app);
  } catch (error) {
    throw new AdapterError(`inspect() failed: ${text(error)}`);
  }
  const strings = (list: unknown) => Array.isArray(list) && list.every((item) => typeof item === 'string');
  if (!strings(seen?.orders))
    throw new AdapterError('inspect() must return orders: a list with the checkout key of every order');
  if (seen.charges !== undefined && !strings(seen.charges))
    throw new AdapterError('inspect() returned charges, but not as a list of checkout keys');
  if (seen.stock !== undefined && !Number.isFinite(seen.stock))
    throw new AdapterError('inspect() returned stock, but not as a number');
  return seen;
}

type Run = { result: CaseResult; steps: string[]; initial: Observation };

async function runTrace(adapter: CheckoutAdapter, trace: Trace, timeout: number): Promise<Run> {
  const names = new Map(labels(trace).map((label) => [keyFor(label), label]));
  const steps: string[] = [];
  let stopAt: string | undefined;
  let misuse = '';
  const faults = {
    step(name: string) {
      if (!stepName.test(name)) misuse = `step("${name}") must use only letters, numbers, _ and -`;
      if (!steps.includes(name)) steps.push(name);
      if (name !== stopAt) return;
      stopAt = undefined;
      throw new Error(`Interrupted by Nightmare at ${name}`);
    },
  };

  let app: unknown;
  try {
    app = await adapter.setup(faults);
  } catch (error) {
    throw new AdapterError(`setup() failed: ${text(error)}`);
  }
  try {
    const initial = await observe(adapter, app);
    if (initial.orders.length || initial.charges?.length)
      throw new AdapterError('setup() must start with no orders or charges. Clear the test database before each case');

    const attempts: AttemptRecord[][] = [];
    for (const group of trace) {
      stopAt = group[0].stopAt;
      const records = await Promise.all(group.map((send) => attempt(adapter, app, send, timeout)));
      if (group[0].stopAt) records[0].interrupted = stopAt === undefined;
      stopAt = undefined;
      attempts.push(records);
    }
    if (misuse) throw new AdapterError(misuse);

    const final = await observe(adapter, app);
    const unknown = [...final.orders, ...(final.charges ?? [])].find((key) => !names.has(key));
    if (unknown !== undefined)
      throw new AdapterError(`inspect() returned "${unknown.slice(0, 80)}", which is not a checkout key from this test. Store attempt.key with each order`);
    const result = judge({ trace, names, attempts, initial, final, keepsFailures: adapter.keepsFailures === true });
    return { result, steps, initial };
  } finally {
    await adapter.teardown?.(app);
  }
}

async function attempt(adapter: CheckoutAdapter, app: unknown, send: Send, timeout: number): Promise<AttemptRecord> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`no response within ${timeout} ms`));
      controller.abort();
    }, timeout);
  });
  const record: AttemptRecord = { ...send, accepted: false };
  let result;
  try {
    const call = async () => adapter.checkout(app, { key: keyFor(send.label), signal: controller.signal });
    result = await Promise.race([call(), limit]);
  } catch (error) {
    return { ...record, detail: text(error) };
  } finally {
    clearTimeout(timer);
  }
  if (typeof result?.accepted !== 'boolean')
    throw new AdapterError('checkout() must return an object with accepted: true or false');
  const { accepted, orderId, detail } = result;
  return { ...record, accepted, ...(orderId != null && { orderId: String(orderId) }), ...(detail && { detail }) };
}

type Evidence = {
  trace: Trace;
  names: Map<string, string>;
  attempts: AttemptRecord[][];
  initial: Observation;
  final: Observation;
  keepsFailures: boolean;
};

function judge({ trace, names, attempts, initial, final, keepsFailures }: Evidence): CaseResult {
  const problems: Problem[] = [];
  const all = attempts.flat();
  let due = 0; // checkouts that should have an order
  let sold = 0; // checkouts that went through, so should use one unit of stock
  for (const [key, label] of names) {
    const mine = all.filter((item) => item.label === label);
    const orders = final.orders.filter((item) => item === key).length;
    const accepted = mine.some((item) => item.accepted);
    if (accepted || orders) sold++;
    if (accepted || orders || !keepsFailures) due++;
    if (orders > 1) problems.push({ kind: 'duplicate-order', message: `Checkout ${label} created ${orders} orders` });
    if (!accepted && (orders || !keepsFailures))
      problems.push({ kind: 'never-accepted', message: `Checkout ${label} was never accepted, even after a normal retry` });
    if (accepted && !orders)
      problems.push({ kind: 'missing-order', message: `Checkout ${label} was accepted but no order was stored` });
    if (final.charges) {
      const charges = final.charges.filter((item) => item === key).length;
      if (charges > 1) problems.push({ kind: 'duplicate-charge', message: `Checkout ${label} was charged ${charges} times` });
      if (charges && !orders) problems.push({ kind: 'charge-without-order', message: `Checkout ${label} was charged but has no order` });
      if (!charges && orders) problems.push({ kind: 'missing-charge', message: `Checkout ${label} has an order but no charge` });
    }
    const ids = [...new Set(mine.flatMap((item) => (item.accepted && item.orderId ? [item.orderId] : [])))];
    if (ids.length > 1)
      problems.push({ kind: 'different-order-id', message: `Checkout ${label} returned different order IDs: ${ids.join(', ')}` });
  }
  const expected: CaseResult['expected'] = { orders: due };
  const actual: CaseResult['actual'] = { orders: final.orders.length };
  if (final.charges) {
    expected.charges = due;
    actual.charges = final.charges.length;
  }
  if (initial.stock !== undefined && final.stock !== undefined) {
    expected.stock = initial.stock - due;
    actual.stock = final.stock;
    const right = initial.stock - sold;
    if (final.stock !== right)
      problems.push({ kind: 'stock', message: `Stock should be ${right} but is ${final.stock}` });
  }
  return { sequence: formatTrace(trace), passed: !problems.length, problems, attempts, expected, actual };
}

/** Timing decides whether a race appears, so give simultaneous requests more chances. */
const tries = (trace: Trace) => (trace.some((group) => group.length > 1) ? 3 : 1);

async function shrink(adapter: CheckoutAdapter, trace: Trace, failure: CaseResult, timeout: number) {
  const kinds = new Set(failure.problems.map((problem) => problem.kind));
  let best = { trace, result: failure };
  let budget = 200;
  search: while (budget > 0) {
    for (const candidate of reductions(best.trace)) {
      for (let i = tries(candidate); i > 0 && budget > 0; i--) {
        budget--;
        const { result } = await runTrace(adapter, candidate, timeout);
        if (result.problems.some((problem) => kinds.has(problem.kind))) {
          best = { trace: candidate, result };
          continue search;
        }
      }
    }
    break;
  }
  return best;
}

function checkOptions({ seed = 421, cases = 60, timeout = 5000, scenarios = allScenarios }: Options) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)
    throw new RangeError('seed must be a whole number from 0 to 4294967295');
  if (!Number.isInteger(cases) || cases < 1 || cases > 10000) throw new RangeError('cases must be from 1 to 10000');
  if (!Number.isInteger(timeout) || timeout < 1 || timeout > 600000)
    throw new RangeError('timeout must be from 1 to 600000 milliseconds');
  const unknown = scenarios.find((name) => !allScenarios.includes(name));
  if (unknown || !scenarios.length) throw new RangeError(`scenario must be one of ${allScenarios.join(', ')}`);
  return { seed, cases, timeout, scenarios: allScenarios.filter((name) => scenarios.includes(name)) };
}

/** Repeats checkout requests in many ways and reports the smallest sequence that goes wrong. */
export async function testCheckout(adapter: CheckoutAdapter, options: Options = {}): Promise<Report> {
  const { seed, cases, timeout, scenarios } = checkOptions(options);
  checkAdapter(adapter);
  // One normal checkout must work before its retries mean anything.
  const { result: single, steps, initial } = await runTrace(adapter, parseTrace('A'), timeout);
  if (!single.passed) {
    const [{ detail }] = single.attempts[0];
    const reason = single.problems.map((problem) => problem.message).join('. ');
    throw new AdapterError(`A single normal checkout did not work, so retries were not tested. ${reason}${detail ? ` (${detail})` : ''}`);
  }
  const maxKeys = Math.max(1, Math.min(26, initial.stock ?? 26));
  const report: Report = { schemaVersion: 1, seed, passed: true, scenarios: [], failures: [] };
  const active = scenarios.filter((name) => name !== 'interrupted' || steps.length);
  for (const name of scenarios) {
    if (!active.includes(name)) {
      report.scenarios.push({ name, passed: 0, total: 0, skipped: 'the adapter never calls step()' });
      continue;
    }
    const share = Math.floor(cases / active.length) + (active.indexOf(name) < cases % active.length ? 1 : 0);
    const traces = generate(name, seed, share, maxKeys, steps);
    const failed: { trace: Trace; result: CaseResult }[] = [];
    for (const trace of traces) {
      const { result } = await runTrace(adapter, trace, timeout);
      if (!result.passed) failed.push({ trace, result });
    }
    report.scenarios.push({ name, passed: traces.length - failed.length, total: traces.length });
    if (!failed.length) continue;
    const first = failed.reduce((a, b) => (b.trace.flat().length < a.trace.flat().length ? b : a), failed[0]);
    const smallest = await shrink(adapter, first.trace, first.result, timeout);
    const known = report.failures.find((failure) => failure.sequence === smallest.result.sequence);
    if (known) {
      known.alsoIn.push(name);
      continue;
    }
    const replays = 5;
    let reproduced = 0;
    for (let i = 0; i < replays; i++)
      if (!(await runTrace(adapter, smallest.trace, timeout)).result.passed) reproduced++;
    const failure: Failure = { scenario: name, alsoIn: [], original: first.result.sequence, ...smallest.result, reproduced, replays };
    report.failures.push(failure);
  }
  report.passed = !report.failures.length && report.scenarios.some((scenario) => scenario.total > 0);
  return report;
}

/** Runs one sequence from a report, such as "A A" or "(A A)". */
export async function replayCheckout(adapter: CheckoutAdapter, sequence: string, options: Pick<Options, 'timeout'> = {}): Promise<CaseResult> {
  const { timeout } = checkOptions(options);
  checkAdapter(adapter);
  const trace = parseTrace(sequence);
  const { result, steps } = await runTrace(adapter, trace, timeout);
  const missing = trace.flat().find((send) => send.stopAt && !steps.includes(send.stopAt));
  if (missing) throw new AdapterError(`The app never reached step("${missing.stopAt}"). Check the name in the sequence`);
  return result;
}
