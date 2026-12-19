import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

test(
  'local dashboard streams real updates and rejects unauthorized or mismatched replays',
  { timeout: 20000 },
  async (t) => {
    const cwd = mkdtempSync(join(tmpdir(), 'nightmare-ui-'));
    const port = String(20000 + (process.pid % 20000));
    const server = spawn(process.execPath, [resolve('src/dashboard.ts')], {
      cwd,
      env: { ...process.env, PORT: port },
    });
    t.after(() => {
      server.kill();
      rmSync(cwd, { recursive: true, force: true });
    });
    await once(server.stdout, 'data');
    const base = 'http://127.0.0.1:' + port;
    const schedule = join(cwd, 'runs/overnight/trial');
    mkdirSync(schedule, { recursive: true });
    writeFileSync(join(schedule, 'state.json'), JSON.stringify({
      start: 100, end: 130, interval: 10, used: 0, limit: 0, rows: [], finished: 130,
    }));
    writeFileSync(join(schedule, 'morning.md'), 'Test report');
    const [summary] = await (await fetch(base + '/schedules')).json();
    assert.equal(summary.skipped, 3);
    assert.equal(summary.report, 'Test report');
    const stream = await fetch(base + '/events', {
      signal: AbortSignal.timeout(8000),
    });
    const reader = stream.body!.getReader();
    const data = async () =>
      JSON.parse(
        new TextDecoder().decode((await reader.read()).value).slice(6),
      );
    assert.deepEqual((await data()).runs, []);
    const run = join(cwd, 'runs/crew/fixture');
    mkdirSync(run);
    writeFileSync(join(run, 'scenario.txt'), 'stock');
    writeFileSync(
      join(run, 'activity.jsonl'),
      JSON.stringify({
        step: 'tirion',
        role: 'planner',
        time: new Date().toISOString(),
      }) + '\n',
    );
    const [snapshot] = (await data()).runs;
    assert.equal(snapshot.events[0].role, 'planner');
    assert.equal(snapshot.scenario, 'stock');
    await reader.cancel();
    const post = { method: 'POST', body: JSON.stringify({ id: 'fixture' }) };
    assert.equal((await fetch(base + '/start', post)).status, 403);
    const headers = { 'X-Nightmare': '1' };
    assert.equal(
      (
        await fetch(base + '/start', {
          ...post,
          headers: { ...headers, origin: 'https://example.com' },
        })
      ).status,
      403,
    );
    const invalid = await fetch(base + '/start', {
      ...post,
      headers: { ...headers, 'X-Scenario': 'unknown' },
    });
    assert.equal(invalid.status, 400);
    writeFileSync(
      join(run, 'verification.json'),
      '{"passed":true,"sha256":"wrong"}',
    );
    for (const file of ['candidate.ts', 'original.ts'])
      writeFileSync(join(run, file), 'unexpected');
    assert.equal(
      (await fetch(base + '/replay', { ...post, headers })).status,
      400,
    );
  },
);
