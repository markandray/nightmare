import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatTrace, generate, keyFor, labels, parseTrace, reductions } from '../src/sequence.ts';
import { allScenarios } from '../src/engine.ts';

test('sequences survive a round trip and reject unclear input', () => {
  for (const text of ['A', 'A A', 'A B A', '(A A) B', 'A!charge A', 'A!pay-1 B A B'])
    assert.equal(formatTrace(parseTrace(text)), text);
  for (const text of ['', 'a', 'AA', '(A A', 'A)', '()', '((A A))', 'A!', 'A ! A', 'A!charge', 'A A!charge', '(A!charge A) A'])
    assert.throws(() => parseTrace(text), RangeError, text);
});

test('a seed always generates the same valid cases, and another seed differs', () => {
  for (const scenario of allScenarios) {
    const make = (seed: number) => generate(scenario, seed, 40, 4, ['reserve', 'charge']).map(formatTrace);
    const cases = make(7);
    assert.deepEqual(cases, make(7));
    assert.notDeepEqual(cases, make(8));
    assert.equal(cases.length, 40);
    assert.equal(new Set(cases).size, 40);
    for (const text of cases) assert.ok(labels(parseTrace(text)).length <= 4);
  }
});

test('generation stops when a small shop allows few different cases', () => {
  const cases = generate('duplicate', 1, 500, 1, []);
  assert.ok(cases.length > 1 && cases.length < 500);
  assert.ok(cases.every((trace) => labels(trace).length === 1));
});

test('reductions are valid, different and never larger', () => {
  const trace = parseTrace('B!charge (A A C) B A');
  const size = trace.flat().length;
  const texts = reductions(trace).map((next) => {
    assert.ok(next.flat().length <= size);
    return formatTrace(parseTrace(formatTrace(next)));
  });
  assert.ok(texts.length > 5);
  assert.equal(new Set(texts).size, texts.length);
  assert.ok(!texts.includes(formatTrace(trace)));
});

test('checkout keys are stable, distinct UUIDs', () => {
  const uuid = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;
  assert.match(keyFor('A'), uuid);
  assert.equal(keyFor('A'), keyFor('A'));
  assert.notEqual(keyFor('A'), keyFor('B'));
});
