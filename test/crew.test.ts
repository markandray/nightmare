import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runCrew } from '../src/crew.ts';

test('real Omega steps route evidence between agents and skip finished runs', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'crew-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const roles: string[] = [];
  const ops = {
    inspect: async () => ({ component: 'mooncart' }),
    ask: async (role: string, prompt: string) => {
      roles.push(role);
      const facts = new Map([
        ['planner', 'mooncart'],
        ['detective', 'duplicate'],
        ['reporter', 'unverified'],
      ]);
      assert.ok(prompt.includes(facts.get(role)!), prompt);
      return role + ' answer';
    },
    experiment: async (text: string) => {
      assert.equal(text, 'planner answer');
      return { issue: 'duplicate' };
    },
    repair: async (text: string) => {
      assert.equal(text, 'detective answer');
      return { attempt: 1 };
    },
    verify: async () => ({ status: 'unverified' }),
    report: async (text: string) => {
      assert.equal(text, 'reporter answer');
      return { saved: true };
    },
  };
  await runCrew(dir, ops);
  await runCrew(dir, ops);
  assert.deepEqual(roles, ['planner', 'detective', 'reporter']);
});

import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';

test('killing the crew during repair preserves the planner and detective handoffs', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'crew-resume-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const script = `
    import {runCrew} from './src/crew.ts';
    import {appendFileSync} from 'node:fs';
    const dir = process.argv[1];
    await runCrew(dir,{
      inspect:async()=>({}), experiment:async()=>({}),
      ask:async role=>{appendFileSync(dir+'/roles',role+' ');return role;},
      repair:async()=>{
        if(process.argv[2]==='pause'){
          console.log('interrupt here');
          await new Promise(()=>setInterval(()=>{},1000));
        }
        return {done:true};
      },
      verify:async()=>({}),report:async()=>({})
    });
  `;
  const args = ['--input-type=module', '-e', script, dir];
  const child = spawn(process.execPath, [...args, 'pause'], { timeout: 30000 });
  child.stdout.on('data', (chunk) => {
    if (chunk.toString().includes('interrupt here')) child.kill('SIGKILL');
  });
  const [, signal] = await once(child, 'exit');
  assert.equal(signal, 'SIGKILL');
  execFileSync(process.execPath, args, { timeout: 30000 });
  assert.equal(
    readFileSync(join(dir, 'roles'), 'utf8'),
    'planner detective reporter ',
  );
});
