import { readFileSync } from 'node:fs';
import { ledger } from '../public/timeline.js';
import { brief } from './brief.ts';

type Entry = {
  start: string; end: string; index: number; seed: number; scenario: string;
  activeMs: number; checks: number; localPass: boolean; ready: boolean;
  unique: number; failures: number; gate: string; verifiedRepairs: number;
  events: {step: string}[];
};

function replayNote() {
  const replay = JSON.parse(readFileSync('evidence/incident/replay4114.json','utf8'));
  const {candidate,holdout} = replay.results;
  if (!candidate.passed || !holdout.passed) return '';
  return `The stock candidate passed ${candidate.cases.length} discovery checks and ${holdout.cases.length} verification checks. The original Docker interruption remains unexplained.`;
}

export function recordedBrief() {
  const summary = readFileSync('evidence/night01/README.md','utf8');
  const {rows,start,end} = ledger(readFileSync('evidence/night01/batches.jsonl','utf8'),summary);
  return brief('night01', {
    start, finished:end, sha:summary.match(/[a-f0-9]{40}/)?.[0], reason:'Deadline reached',
    rows:rows.map((r: Entry)=>({
      index:r.index, scenario:r.scenario, seed:r.seed, checks:r.checks,
      started:Date.parse(r.start), ended:Date.parse(r.end), activeMs:r.activeMs,
      passed:r.localPass, ready:r.ready, unique:r.unique, failures:r.failures,
      gate:r.gate, verified:r.verifiedRepairs, calls:r.events.filter(e=>e.step==='tirion').length,
    })),
  }, {index:4114, note:replayNote()});
}
