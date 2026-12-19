import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { guardedRequest } from '../src/durability.ts';

function temporaryRun(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'omega-repair-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('one exclusive request claim, no duplicate spend or reuse after prompt change or corruption', async t => {
  const dir = temporaryRun(t);
  let spent = 0;
  const request = (prompt = 'fix') => guardedRequest(dir, 'repair', prompt,
    async () => 'corrected', () => ++spent === 1);
  const first = request();
  await assert.rejects(request(), /outcome unknown/);
  assert.equal(await first, 'corrected');
  assert.equal(await request(), 'corrected');
  await assert.rejects(request('different'), /changed/);
  const file = join(dir, readdirSync(dir)[0]);
  const receipt = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify({ ...receipt, answer: 'modified' }));
  await assert.rejects(request(), /outcome unknown/);
  assert.equal(spent, 1);
});

test('deferred repairs stay within budget across resumes', async t => {
  const dir = temporaryRun(t);
  let reservations = 0;
  const run = () => guardedRequest(dir, 'repair', 'fix', async () => assert.fail(), () => {
    reservations++;
    return false;
  });
  assert.equal(await run(), null);
  assert.equal(await run(), null);
  assert.equal(reservations, 1);
});

// Real Omega runner and process death, with a local stand-in for the paid CLI.
const worker = `
  import { runCrew } from './src/crew.ts';
  import { guardedRequest } from './src/durability.ts';
  import { appendFileSync } from 'node:fs';
  const [dir, phase] = process.argv.slice(1);
  const record = value => appendFileSync(dir + '/calls', value + ' ');
  const stop = point => { if (phase === point) process.kill(process.pid, 'SIGKILL'); };
  await runCrew(dir, {
    ask: async role => role,
    inspect: async () => ({}),
    experiment: async () => ({}),
    repair: async () => {
      const answer = await guardedRequest(dir, 'repair', 'prompt', async () => {
        record('dispatch');
        stop('during');
        return 'fixed';
      }, () => { record('reserve'); return true; });
      stop('after');
      if (answer !== 'fixed') throw Error('missing answer');
      return { passed: true };
    },
    verify: async () => { record('verify'); return {}; },
    report: async () => ({})
  });
`;

for (const phase of ['during', 'after']) {
  test('Omega SIGKILL ' + phase + ' repair response never repeats dispatch', t => {
    const dir = temporaryRun(t);
    const run = (point: string) => spawnSync(process.execPath,
      ['--input-type=module', '-e', worker, dir, point], { encoding: 'utf8', timeout: 30000 });
    const interrupted = run(phase);
    assert.equal(interrupted.signal, 'SIGKILL', interrupted.stderr);
    const resumed = run('resume');
    assert.doesNotMatch(interrupted.stderr + resumed.stderr, /TOOL_JOURNAL_ABSENT/);
    if (phase === 'during') {
      assert.notEqual(resumed.status, 0);
      assert.match(resumed.stderr, /outcome unknown/);
      assert.ok(!readdirSync(dir).includes('final.json'));
    } else {
      assert.equal(resumed.status, 0, resumed.stderr);
      assert.equal(JSON.parse(readFileSync(join(dir, 'final.json'), 'utf8')).status, 'succeeded');
    }
    const calls = readFileSync(join(dir, 'calls'), 'utf8').trim();
    assert.equal(calls, phase === 'during' ? 'reserve dispatch' : 'reserve dispatch verify');
  });
}

test('Omega replays a completed tool when its checkpoint lags the journal', async t => {
  const { runCrew } = await import('../src/crew.ts');
  const dir = temporaryRun(t);
  const checkpoint = join(dir, 'checkpoint.json');
  let beforeRepair = '';
  let repairs = 0;
  const ops = {
    ask: async (role: string) => role,
    inspect: async () => ({}),
    experiment: async () => ({}),
    repair: async () => {
      beforeRepair = readFileSync(checkpoint, 'utf8');
      repairs++;
      return { passed: true };
    },
    verify: async () => ({}),
    report: async () => ({}),
  };
  await runCrew(dir, ops);
  assert.deepEqual(JSON.parse(beforeRepair).checkpoint.nextNodeIds, ['repair']);
  // Restore only the test checkpoint to simulate interruption after journal commit.
  rmSync(join(dir, 'final.json'));
  writeFileSync(checkpoint, beforeRepair);
  await runCrew(dir, ops);
  assert.equal(repairs, 1);
});
