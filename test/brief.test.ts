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
