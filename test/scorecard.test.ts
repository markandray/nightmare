import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {compare,emptyScore} from '../src/scorecard.ts';
import {scoreReport} from '../src/score-report.ts';

const read=(name:string)=>JSON.parse(readFileSync(name+'.json','utf8'));
const data=read('docs/checkout-scores');
test('repair compares paired generated cases only',()=>{
  const result=emptyScore();
  const seen=new Set<string>();
  compare(result,read('evidence/repair/checks-1').cases,read('evidence/repair/checks-2').cases,seen);
  assert.deepEqual(result,data.trial);
  const holdouts=read('evidence/repair/verification').checks.cases.filter(c=>c.key);
  assert.equal(holdouts.length,16);
  assert.ok(holdouts.every(c=>c.passed && !seen.has(c.key)));
  assert.match(scoreReport(),/47.9 percentage points/);
});
test('scorecard records agree with the published run and scenario counts',()=>{
  const raw=readFileSync('evidence/night01/batches.jsonl','utf8');
  assert.equal(createHash('sha256').update(raw).digest('hex'),data.ledgerSHA256);
  const rows=raw.trim().split('\n').map(r=>JSON.parse(r));
  assert.deepEqual(rows.filter(r=>!r.checks).map(r=>r.index),data.excluded);
  for(const name of Object.keys(data.scores)){
    const matched=rows.filter(r=>r.scenario===name && r.checks);
    assert.equal(data.scores[name].cases,matched.length*48);
    assert.equal(data.scores[name].after.passed,matched.filter(r=>r.localPass).length*48);
  }
});
test('reject mismatched inputs, duplicate keys and inconsistent results',()=>{
  const cart={inventory:3,orders:[]};
  const item={key:'one',ids:[],expected:cart,actual:cart,passed:true};
  for(const invalid of [[],[item,item],[{...item,ids:['x']}],[{...item,passed:false}]]){
    assert.throws(()=>compare(emptyScore(),[item],invalid,new Set()));
  }
});
