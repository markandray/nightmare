import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  defaultBatches,
  defaultSeconds,
  maxBatches,
  stopReason,
} from '../src/limits.ts';
import { snapshots } from '../src/snapshots.ts';

const space = 4 * 1024 ** 3;
const pass = { passed: true, decision: 'verified', unique: 64, novel: 0 };

test('simulated six hours allow measured cadence and four times that throughput', () => {
  assert.equal(defaultSeconds, 21600);
  assert.ok(maxBatches >= defaultBatches);
  for (const rate of [1, 4]) {
    const rows: (typeof pass)[] = [];
    const step = 901140 / 381 / rate;
    for (let now = 0; now < defaultSeconds * 1000; now += step) {
      assert.equal(stopReason(rows, defaultBatches, space), undefined);
      rows.push(pass);
    }
    assert.ok(rows.length > 9000 * rate);
  }
});
test('retains explicit trial limits and resource stops', () => {
  assert.equal(stopReason([pass], 1, space), 'Batch budget reached');
  assert.equal(stopReason([], defaultBatches, space / 2 - 1), 'Low disk space');
  assert.equal(
    stopReason(Array(6).fill({ ...pass, unique: 0 }), defaultBatches, space),
    'No new inputs in six investigations',
  );
  assert.equal(
    stopReason(
      Array(3).fill({ ...pass, decision: 'Execution failed' }),
      defaultBatches,
      space,
    ),
    'Repeated execution failures',
  );
});
test('restart retains pending work and model reservations across snapshot rotations', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'nightmare-snapshot-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'state.json');
  writeFileSync(file, JSON.stringify({ rows: [], used: 0 }));
  const store = snapshots(dir);
  const state = store.read();
  store.write(state);
  for (let i = 0; i < 260; i++) {
    state.pending = { index: i };
    state.used = 1;
    store.write(state);
    const live = snapshots(dir).read();
    assert.equal(live.pending.index, i);
    assert.equal(live.used, 1);
    assert.equal(live.rows.length, i);
    delete state.pending;
    state.rows.push({ index: i });
    store.write(state);
    assert.equal(snapshots(dir).read().pending, undefined);
  }
  const restart = snapshots(dir);
  const resumed = restart.read();
  assert.deepEqual(resumed.rows, state.rows);
  resumed.finished = 123;
  restart.write(resumed);
  assert.equal(snapshots(dir).read().finished, 123);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).rows, state.rows);
});
