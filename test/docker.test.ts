import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { seed, verify } from '../src/lab.ts';

test('Docker detects duplicate fulfillment and validates the generated sample', {
  skip: process.env.NIGHTMARE_DOCKER_TEST !== '1',
}, async () => {
  const original = await verify(seed());
  assert.equal(original.cases.length, 14);
  assert.equal(original.passed, false);
  const source = readFileSync(new URL('../examples/payment-candidate.ts', import.meta.url), 'utf8');
  const candidate = await verify(source);
  assert.equal(candidate.cases.length, 14);
  assert.equal(candidate.passed, true);
  const empty = await verify('process.exit(0)');
  assert.equal(empty.passed, false);
});
