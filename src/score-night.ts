import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {compare,emptyScore} from './scorecard.ts';
import {ledger} from '../public/timeline.js';

const text = (path:string) => readFileSync(path,'utf8');
const json = (path:string) => JSON.parse(text(path+'.json'));
const digest = (data:string) => createHash('sha256').update(data).digest('hex');
const raw = text('evidence/night01/batches.jsonl');
const {rows} = ledger(raw,text('evidence/night01/README.md'));
const scores = new Map(['stock','duplicate','recovery'].map(name=>[name,emptyScore()]));
const seen = new Set<string>();
const excluded:number[] = [];
for (const row of rows) {
  if (!row.checks) {
    excluded.push(row.index);
    continue;
  }
  const dir = 'runs/crew/overnight-night01-'+row.index+'/';
  const score = scores.get(row.scenario);
  if (!score || text(dir+'scenario.txt').trim()!==row.scenario ||
      json(dir+'workload').seed!==row.seed ||
      digest(text(dir+'attempt-1.ts'))!==row.candidateSHA256)
    throw Error('Batch mismatch at '+row.index);
  const old = score.cases;
  compare(score,json(dir+'control').cases,json(dir+'checks-1').cases,seen);
  if (score.cases-old!==48) throw Error('Missing discovery cases at '+row.index);
}
const trial = emptyScore();
compare(trial,json('evidence/repair/checks-1').cases,json('evidence/repair/checks-2').cases,new Set());
console.log(JSON.stringify({ledgerSHA256:digest(raw),excluded,scores:Object.fromEntries(scores),trial},null,2));
