import test from 'node:test';
import assert from 'node:assert/strict';
import { brief } from '../src/brief.ts';
import { recordedBrief } from '../src/recorded-brief.ts';

const base = {start:100,finished:3000};
const row = {index:1,scenario:'duplicate',started:110,ended:150,passed:true,checks:30,ready:true};

test('night01 separates incomplete execution from its later replay', () => {
  const html = recordedBrief();
  for (const phrase of ['6,228 of 6,229','398,592','193,068','98.98% active',
    '#4114','#4115','487938896','Later replay','62 discovery','30 verification','0 repair requests'])
    assert.ok(html.includes(phrase),phrase);
  assert.doesNotMatch(html,/INTENTIONAL TRIAL|<script|\/Users\//);
});

test('priority, labels, escaping and blocked repairs', () => {
  const blocked = {...row,index:2,ready:false,verified:1};
  const trial = brief('<script>',{...base,trial:true,rows:[row,blocked]});
  assert.match(trial,/INTENTIONAL TRIAL/);
  assert.match(trial,/Resolve review block for batch #2/);
  assert.match(trial,/&lt;script&gt;/);
  const incident = brief('mixed',{...base,rows:[blocked,{...row,index:3,passed:false,checks:0}]});
  assert.match(incident,/Investigate batch #3/);
  assert.doesNotMatch(incident,/Later replay/);
});

test('reject unfinished shifts and avoid a green verdict for missing evidence', () => {
  assert.throws(()=>brief('pending',{...base,pending:{},rows:[row]}));
  assert.throws(()=>brief('running',{start:1,rows:[]}));
  assert.match(brief('empty',{...base,rows:[]}),/No completed batches/);
  assert.match(brief('clean',{...base,rows:[row]}),/No batch flagged/);
});

import { morning } from '../src/morning.ts';
import { replayCommand } from '../src/replay-command.ts';

test('replay accepts only supported scenarios and unsigned integer seeds', () => {
  for (const scenario of ['duplicate','stock','recovery'])
    for (const seed of [0,4294967295])
      assert.equal(replayCommand(scenario,seed),`npm run investigate -- ${scenario} ${seed} 0`);
  for (const seed of [undefined,null,NaN,Infinity,-1,1.1,4294967296,'0','1; true'])
    assert.equal(replayCommand('stock',seed),undefined);
  assert.equal(replayCommand('stock && true',1),undefined);
});

test('HTML and Markdown prioritize the same failed batch without enabling repairs', () => {
  const rows = [
    {...row,seed:12,run:'blocked',decision:'blocked',ready:false},
    {...row,index:2,seed:0,run:'failed',decision:'failed',passed:false}
  ];
  const state = {...base,end:3000,limit:1,used:0,rows};
  const reports = () => [brief('demo',state),morning('demo',state,3000)];
  for (const report of reports())
    assert.deepEqual(report.match(/npm run investigate[^\n<]*/g),['npm run investigate -- duplicate 0 0']);
  rows[1].seed = -1;
  for (const report of reports()) assert.match(report,/Replay unavailable/);
  assert.match(recordedBrief(),/npm run investigate -- stock 487938896 0/);
  assert.doesNotMatch(brief('ok',{...base,rows:[row]}),/npm run investigate/);
});
