import { createHash } from 'node:crypto';
import type { Scenario } from './types.ts';

/** `stopAt` names the step where this delivery is made to fail. */
export type Send = { label: string; stopAt?: string };
/** Groups run one after another. Sends inside a group start together. */
export type Trace = Send[][];

export const stepName = /^[\w-]+$/;
const sendPattern = /^([A-Z])(?:!([\w-]+))?$/;

export function formatTrace(trace: Trace) {
  const send = ({ label, stopAt }: Send) => label + (stopAt ? '!' + stopAt : '');
  return trace
    .map((group) => (group.length > 1 ? `(${group.map(send).join(' ')})` : send(group[0])))
    .join(' ');
}

/** Reads the notation used in reports: "A A", "(A A)" or "A!charge A". */
export function parseTrace(text: string): Trace {
  const trace: Trace = [];
  const rest = text.replaceAll(/\(([^()]*)\)|([^\s()]+)/g, (_, group?: string, single?: string) => {
    const words = (group ?? single ?? '').trim().split(/\s+/);
    trace.push(
      words.map((word) => {
        const match = sendPattern.exec(word);
        if (!match) throw new RangeError(`Cannot read "${word}". Use letters A to Z, such as "A A" or "A!charge A"`);
        return match[2] ? { label: match[1], stopAt: match[2] } : { label: match[1] };
      }),
    );
    return '';
  });
  if (rest.trim() || !trace.length)
    throw new RangeError(`Cannot read the sequence "${text}"`);
  const problem = invalid(trace);
  if (problem) throw new RangeError(problem);
  return trace;
}

// An interrupted checkout may still hold a reservation, so only judge finished ones.
function invalid(trace: Trace) {
  if (trace.some((group) => group.length > 1 && group.some((send) => send.stopAt)))
    return 'An interrupted request cannot be part of a simultaneous group';
  const last = new Map(trace.flat().map((send) => [send.label, send]));
  const open = [...last.values()].find((send) => send.stopAt);
  if (open) return `The last request for ${open.label} must be a normal retry. Add " ${open.label}" to the end`;
  return '';
}

export const labels = (trace: Trace) => [...new Set(trace.flat().map((send) => send.label))];

/** A stable UUID, so apps that validate their idempotency keys accept it. */
export function keyFor(label: string) {
  const hex = createHash('sha256').update('nightmare:' + label).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function randomFrom(seed: number) {
  let state = seed >>> 0;
  return (limit: number) => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 0x100000000) * limit);
  };
}

const letter = (index: number) => String.fromCodePoint(65 + index);
type Random = ReturnType<typeof randomFrom>;

function duplicates(random: Random, maxKeys: number): Trace {
  const keys = 1 + random(Math.min(4, maxKeys));
  const sends = Array.from({ length: keys }, (_, i) => letter(i));
  const repeats = 1 + random(5);
  for (let i = 0; i < repeats; i++)
    sends.splice(1 + random(sends.length), 0, letter(random(keys)));
  return sends.map((label) => [{ label }]);
}

function simultaneous(random: Random, maxKeys: number): Trace {
  const keys = 1 + random(Math.min(3, maxKeys));
  const trace: Trace = [];
  for (let i = 0; i < keys; i++) {
    const group = Array.from({ length: 2 + random(4) }, () => ({ label: letter(i) }));
    if (keys > 1 && random(2)) group.splice(random(group.length + 1), 0, { label: letter(random(keys)) });
    trace.push(group);
  }
  if (random(2)) trace.splice(random(trace.length + 1), 0, [{ label: letter(random(keys)) }]);
  return trace;
}

function interruptions(random: Random, maxKeys: number, steps: string[]): Trace {
  const keys = 1 + random(Math.min(3, maxKeys));
  const sends: Send[] = [];
  for (let i = 0; i < keys; i++) {
    const stops = 1 + random(3);
    for (let j = 0; j < stops; j++)
      sends.splice(random(sends.length + 1), 0, { label: letter(i), stopAt: steps[random(steps.length)] });
  }
  for (let i = 0; i < keys; i++) sends.push({ label: letter(i) });
  if (random(2)) sends.push({ label: letter(random(keys)) });
  return sends.map((send) => [send]);
}

/** Starts with the textbook cases, then adds unique seeded variations. */
export function generate(scenario: Scenario, seed: number, count: number, maxKeys: number, steps: string[]): Trace[] {
  const starters: Record<Scenario, string[]> = {
    duplicate: ['A A', ...(maxKeys > 1 ? ['A B A'] : [])],
    concurrent: ['(A A)', '(A A A A A)'],
    interrupted: steps.map((step) => `A!${step} A`),
  };
  const make = {
    duplicate: (random: Random) => duplicates(random, maxKeys),
    concurrent: (random: Random) => simultaneous(random, maxKeys),
    interrupted: (random: Random) => interruptions(random, maxKeys, steps),
  }[scenario];
  const found = new Set(starters[scenario].slice(0, count));
  const random = randomFrom(seed);
  for (let tries = 0; found.size < count && tries < count * 50; tries++)
    found.add(formatTrace(make(random)));
  return [...found].map(parseTrace);
}

/** Smaller or simpler versions of a trace, most aggressive first. */
export function reductions(trace: Trace): Trace[] {
  const results: Trace[] = [];
  for (const label of labels(trace))
    results.push(trace.map((group) => group.filter((send) => send.label !== label)));
  trace.forEach((group, g) => {
    group.forEach((send, s) => {
      results.push(trace.map((other, i) => (i === g ? group.filter((_, j) => j !== s) : other)));
      if (send.stopAt) results.push(trace.map((other, i) => (i === g ? [{ label: send.label }] : other)));
    });
    if (group.length > 1)
      results.push([...trace.slice(0, g), ...group.map((send) => [send]), ...trace.slice(g + 1)]);
  });
  const current = formatTrace(trace);
  const unique = new Map<string, Trace>();
  for (const result of results) {
    const next = relabel(result.filter((group) => group.length));
    if (!next.length || invalid(next)) continue;
    const text = formatTrace(next);
    if (text !== current) unique.set(text, next);
  }
  return [...unique.values()];
}

function relabel(trace: Trace): Trace {
  const names = new Map(labels(trace).map((label, i) => [label, letter(i)]));
  return trace.map((group) => group.map((send) => ({ ...send, label: names.get(send.label)! })));
}
