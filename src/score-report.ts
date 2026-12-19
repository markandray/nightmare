import {readFileSync} from 'node:fs';
import type {emptyScore} from './scorecard.ts';

type Score = ReturnType<typeof emptyScore>;
const fmt = (n:number) => n.toLocaleString('en-US');
const percent = (n:number,total:number) => (100*n/total).toFixed(1);
const read = (path:string) => readFileSync(new URL(path,import.meta.url),'utf8');

function bar(label:string, passed:number, cases:number) {
  return `<div class="bar"><div><b>${label}</b><span>${fmt(passed)} / ${fmt(cases)}</span></div>
  <div class="track"><div style="width:${percent(passed,cases)}%"></div></div>
  <strong>${percent(passed,cases)}%</strong></div>`;
}

function metric(label:string,before:number,after:number) {
  return `<div><span>${label}</span><b>${fmt(before)} <i>→</i> ${fmt(after)}</b></div>`;
}

function panel(label:string, score:Score, note:string, open=false) {
  const {before,after,cases}=score;
  return `<details ${open?'open':''}><summary>${label}<span>${fmt(cases)} pairs</span></summary>
    <p>${note}</p><div class="metrics">
    ${metric('Failed cases',cases-before.passed,cases-after.passed)}
    ${metric('Extra orders',before.extraOrders,after.extraOrders)}
    ${metric('Excess units deducted',before.excessDebits,after.excessDebits)}
    </div></details>`;
}

export function scoreReport() {
  const {scores,trial}: {scores:Record<string,Score>;trial:Score} =
    JSON.parse(read('../docs/checkout-scores.json'));
  const total=Object.values(scores).reduce((sum,s)=>sum+s.cases,0);
  const gain = percent(trial.after.passed-trial.before.passed,trial.cases);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Checkout Reliability Scorecard · Nightmare</title>
  <style>${read('../public/scorecard.css')}</style></head><body><main>
  <header><b>NIGHTMARE &nbsp; / &nbsp; MOONCART</b><span>Local simulation</span></header>
  <h1>Checkout Reliability Scorecard</h1>
  <section class="trial">
    <div class="tag">Tirion repair trial &nbsp; · &nbsp; Seed 421</div>
    <h2>${fmt(trial.corrected)} failing cases now pass</h2>
    <p>After four orders, a retry could create a duplicate. Omega isolated the repeated payment. Tirion removed the four-order cutoff in one request.</p>
    ${bar('Before repair',trial.before.passed,trial.cases)}
    ${bar('After repair',trial.after.passed,trial.cases)}
    <p class="gain">+${gain} percentage points &nbsp; · &nbsp; ${fmt(trial.regressed)} regressions</p>
    <div class="metrics">${metric('Extra orders',trial.before.extraOrders,trial.after.extraOrders)}
    ${metric('Excess units deducted',trial.before.excessDebits,trial.after.excessDebits)}
    <div><span>Independent holdouts</span><b>16 / 16 passed</b></div></div>
    <small>Intentional defect · The same 48 generated inputs were tested twice. All 14 fixed checks passed even before the repair. Holdouts are counted separately.</small>
  </section>
  <section>
    <div class="tag">Omega overnight &nbsp; / &nbsp; night01</div>
    <h2>${fmt(total)} paired checkout simulations</h2>
    <p>Each row compares a deliberately faulty control with an existing candidate on the same targeted inputs. No repairs ran overnight. Select a scenario to see its counts.</p>
    ${panel('Interrupted checkout',scores.recovery,'Counting orders alone missed the bug. Retrying a reservation deducted stock twice.',true)}
    ${panel('Duplicate payment',scores.duplicate,'The faulty handler treated repeat deliveries as new purchases.')}
    ${panel('Stock oversell',scores.stock,'The faulty handler accepted orders after inventory ran out.')}
    <small>6,228 batches × 48 discovery inputs. Batch #4114 stopped before candidate verification. The 99,648 holdout inputs had no matched control and are excluded.</small>
  </section>
  <details class="method"><summary>How to read the numbers</summary>
    <p>A case passes when the observed cart matches the expected cart. Extra orders and excess deductions sum only positive differences per case. They can overlap and should never be added together.</p>
    <p>Counts describe simulated carts, not actual losses, production reliability or distinct defects. The repair trial is separate from the six-hour run.</p>
    <a href="https://github.com/markandray/nightmare/tree/d321dec/evidence/repair">Repair records ↗</a> &nbsp;
    <a href="https://github.com/markandray/nightmare/tree/d321dec/evidence/night01">Night ledger ↗</a>
  </details>
  </main></body></html>`;
}
