import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { promisify } from 'node:util';
import * as lab from '../src/lab.ts';
import { runCrew } from '../src/crew.ts';
import { watch } from '../src/watch.ts';

const run = promisify(execFile);

test('a failed Docker launch keeps its exit code and stderr through the Omega run', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'diagnostics-'));
  const path = process.env.PATH;
  t.after(() => {
    process.env.PATH = path;
    rmSync(dir, { recursive: true, force: true });
  });
  // Stand in for a Docker CLI that cannot reach its daemon.
  writeFileSync(
    join(dir, 'docker'),
    '#!/bin/sh\ncat >/dev/null\necho "Cannot connect to the Docker daemon" >&2\nexit 125\n',
  );
  chmodSync(join(dir, 'docker'), 0o755);
  process.env.PATH = dir + delimiter + path;
  await assert.rejects(
    watch(join(dir, 'run'), 'stock', 4, () => false),
    (error: Error) => {
      assert.match(error.message, /code 125/);
      assert.match(error.message, /Cannot connect to the Docker daemon/);
      return true;
    },
  );
  const saved = readFileSync(join(dir, 'run', 'checkpoint.json'), 'utf8');
  assert.match(saved, /Cannot connect to the Docker daemon/);
  assert.equal(existsSync(join(dir, 'run', 'control.json')), false);
});

test('Omega reports why a step failed instead of a generic status', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'diagnostics-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  await assert.rejects(
    runCrew(dir, {
      inspect: async () => ({}),
      ask: async (role: string) => role,
      experiment: async () => ({}),
      repair: async () => {
        throw Error('container stalled');
      },
      verify: async () => ({}),
      report: async () => ({}),
    }),
    /Workflow failed at repair: container stalled/,
  );
});

test('timeouts and oversized output are reported separately with elapsed time', async () => {
  const describe = async (script: string, options: object) => {
    const error = await run(process.execPath, ['-e', script], options).catch((e) => e);
    return lab.dockerFailure(error, 15011);
  };
  const timeout = await describe(
    "process.stderr.write('pulling'); setTimeout(() => {}, 60000)",
    { timeout: 1500, killSignal: 'SIGKILL' },
  );
  assert.match(timeout, /exceeded the 15s timeout/);
  assert.match(timeout, /after 15\.0s/);
  assert.match(timeout, /signal SIGKILL/);
  assert.match(timeout, /pulling/);
  const output = await describe("process.stdout.write('x'.repeat(5000))", { maxBuffer: 1000 });
  assert.match(output, /exceeded the 64 KiB output limit/);
  assert.doesNotMatch(output, /timeout/);
});
