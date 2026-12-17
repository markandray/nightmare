import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

test('SIGKILL between replays preserves the baseline checkpoint', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'nightmare-'));
  t.after(() => rmSync(cwd, {recursive:true, force:true}));
  const args = [resolve('src/shift.ts'), 'recovery'];
  const child = spawn(process.execPath, args, {
    cwd, timeout: 20000, env: {...process.env, NIGHTMARE_PAUSE:'1'}
  });
  let log = '';
  child.stderr.on('data', chunk => {
    log += chunk;
    if (log.includes('Paused before reference')) child.kill('SIGKILL');
  });
  const [, signal] = await once(child, 'exit');
  assert.equal(signal, 'SIGKILL', log);
  const run = () => execFileSync(process.execPath, args, {cwd, encoding:'utf8', timeout:20000, env:{...process.env,NIGHTMARE_PAUSE:'0'}});
  run();
  assert.match(run(), /already completed/);
  const rows = readFileSync(join(cwd,'runs/recovery/events.jsonl'),'utf8').trim().split('\n');
  assert.deepEqual(rows.map(line => JSON.parse(line).variant), ['baseline','reference']);
});
