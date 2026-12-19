import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buckets, ledger } from '../public/timeline.js';

test('night01 timeline preserves all starts and the one incomplete control', () => {
  const read = (name: string) => readFileSync('evidence/night01/' + name, 'utf8');
  const {rows, start, end} = ledger(read('batches.jsonl'), read('README.md'));
  const bins = buckets(rows, start, end);
  assert.equal(bins.length, 72);
  assert.equal(bins.reduce((n, bin) => n + bin.count, 0), 6229);
  assert.deepEqual(bins.flatMap(bin => bin.failed ? [bin.failed.index] : []), [4114]);
  assert.equal(rows[4115].localPass, true);
  const stock = rows.filter(row => row.scenario === 'stock');
  assert.equal(stock.length, 2077);
  assert.equal(buckets(stock,start,end).find(bin => bin.failed)?.failed.index,4114);
});

test('timeline clamps window boundaries and ignores invalid timestamps', () => {
  const rows = [0, 100, 101].map(t => ({start:new Date(t).toISOString(),localPass:true}));
  const bins = buckets([...rows,{start:'invalid',localPass:false}],0,100);
  assert.equal(bins[0].count,1);
  assert.equal(bins[71].count,2);
  assert.throws(()=>ledger('{}',''), /Incomplete/);
});
