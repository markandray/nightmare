import test from 'node:test';
import assert from 'node:assert/strict';
import {
  symlinkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  existsSync,
  rmSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cleanEvent, cleanCheckpoint } from '../src/clean.ts';

test('filter only emits known step names and checkpoint nodes', () => {
  assert.equal(cleanEvent('{"step":"private"}'), null);
  assert.throws(() => cleanEvent('{"step":"docker","time":"bad"}'));
  assert.throws(() => cleanCheckpoint('bad'));
  assert.deepEqual(
    cleanCheckpoint(
      '{"superstep":2,"next":["planner","private"],"secret":"private"}',
    ),
    { superstep: 2, next: ['planner'] },
  );
});

test('export is selective, checksummed and refuses broken or existing bundles', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'nightmare-export-'));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const schedule = join(cwd, 'runs/overnight/demo');
  const crew = join(cwd, 'runs/crew/overnight-demo-0');
  const target = join(cwd, 'runs/evidence/demo');
  for (const dir of [schedule, crew]) mkdirSync(dir, { recursive: true });
  const hash = (s: string) => createHash('sha256').update(s).digest('hex');
  const state = {
    start: 1000,
    finished: 3000,
    batches: 1,
    sha: 'a'.repeat(40),
    reason: 'private',
    rows: [
      {
        index: 0,
        scenario: 'stock',
        run: 'overnight-demo-0',
        seed: 4,
        started: 1001,
        ended: 2999,
        activeMs: 1998,
        unique: 64,
        failures: 0,
        checks: 30,
        verified: 0,
        passed: true,
        decision: 'private',
        sha256: hash('private'),
      },
    ],
  };
  const run = (id = 'demo') =>
    spawnSync(process.execPath, [resolve('src/export.ts'), id], {
      cwd,
      encoding: 'utf8',
    }).status;
  const set = (value: object) =>
    writeFileSync(join(schedule, 'state.json'), JSON.stringify(value));
  set({ ...state, pending: { index: 1 } });
  assert.equal(run(), 1);
  set(state);
  assert.equal(run('../demo'), 1);
  assert.equal(run(), 1);
  writeFileSync(
    join(crew, 'activity.jsonl'),
    JSON.stringify({
      time: new Date(2000).toISOString(),
      step: 'docker',
      prompt: 'private',
    }),
  );
  writeFileSync(
    join(crew, 'checkpoints.jsonl'),
    '{"superstep":2,"next":["report","private"]}',
  );
  writeFileSync(join(crew, 'candidate.ts'), 'changed');
  assert.equal(run(), 1);
  assert.equal(existsSync(target), false);
  writeFileSync(join(crew, 'candidate.ts'), 'private');
  symlinkSync(schedule, join(cwd, 'runs/overnight/alias'), 'dir');
  assert.equal(run('alias'), 1);
  assert.equal(run(), 0);
  const read = (name: string) => readFileSync(join(target, name), 'utf8');
  for (const file of ['README.md', 'batches.jsonl']) {
    assert.ok(!read(file).includes('private'));
    assert.ok(read('SHA256SUMS').includes(hash(read(file)) + '  ' + file));
  }
  assert.match(read('README.md'), /Short run/);
  assert.equal(JSON.parse(read('batches.jsonl')).events.length, 1);
  assert.equal(run(), 1);
});
