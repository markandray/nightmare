import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { nextSlot } from '../src/timing.ts';
import { watch } from '../src/watch.ts';
import { seed } from '../src/lab.ts';

test('fixed cadence skips missed slots and excludes the deadline', () => {
  assert.deepEqual(nextSlot(100, 200, 10, 100, -1), { index: 0, due: 100 });
  assert.deepEqual(nextSlot(100, 200, 10, 102, 0), { index: 1, due: 110 });
  assert.deepEqual(nextSlot(100, 200, 10, 155, 0), { index: 5, due: 150 });
  assert.equal(nextSlot(100, 200, 10, 199, 9), null);
  assert.equal(nextSlot(100, 200, 10, 200, 1), null);
});

test(
  'Omega only requests a repair after a failed replay and a reservation',
  {
    skip: process.env.NIGHTMARE_DOCKER_TEST !== '1',
  },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'overnight-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    let calls = 0;
    let budget = 1;
    const model = async (_workspace: string, prompt: string) => {
      assert.match(prompt, /TypeScript/);
      assert.equal(budget, 0);
      calls++;
      return readFileSync('examples/payment-candidate.ts', 'utf8');
    };
    const run = (id: string, sample?: string) =>
      watch(
        join(dir, id),
        'duplicate',
        3,
        () => {
          if (!budget) return false;
          budget--;
          return true;
        },
        sample,
        model,
      );
    assert.equal((await run('healthy')).passed, true);
    assert.equal(calls, 0);
    assert.equal((await run('failed', seed())).passed, true);
    assert.equal((await run('failed', seed())).passed, true);
    assert.equal((await run('exhausted', seed())).passed, false);
    assert.equal(calls, 1);
  },
);
