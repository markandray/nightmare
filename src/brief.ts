import { replayCommand, replayAdvice } from './replay-command.ts';
import { readFileSync } from 'node:fs';
import { priority, type Summary } from './morning.ts';

type Batch = Pick<Summary, 'started' | 'ended' | 'scenario' | 'seed' | 'activeMs' |
  'passed' | 'ready' | 'unique' | 'failures' | 'verified' | 'calls' | 'gate'> &
  { index: number; checks: number };
type Shift = {
  start: number; finished?: number; rows: Batch[]; trial?: boolean;
  sha?: string; reason?: string; pending?: unknown;
};

const css = readFileSync(new URL('../public/morning.css', import.meta.url), 'utf8');
const safe = (value: unknown) => String(value).replaceAll('&','&amp;')
  .replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const fmt = (n: number) => n.toLocaleString('en-US');
const time = (n: number) => new Date(n).toISOString().slice(11,19);
const scenarios = new Map([
  ['duplicate','Duplicate payments'], ['stock','Stock oversell'], ['recovery','Interrupted checkout'],
]);

function advice(row: Batch, replayed: boolean) {
  if (replayed)
    return 'Check the Docker logs around this time for a possible timeout. The control stopped before the candidate ran.';
  if (!row.passed && !row.checks)
    return 'Verification stopped before any candidate checks returned. Inspect the runner log and replay the seed.';
  if (!row.passed) return 'Local checks failed. Reproduce the case before accepting a change.';
  if (row.ready === false) return 'Local checks passed, but review is blocked. Compare the patch with the analyzed revision and check the quality gate.';
  if (row.verified) return 'A repair passed local checks. Inspect the patch and add a regression test before approval.';
  return 'Replay the failing inputs and check the reduced case before approving changes.';
}

function handoff(rows: Batch[], replay?: {index:number; note:string}) {
  const queue = rows.filter(r => priority(r) < 4).sort((a,b) => priority(a)-priority(b));
  if (!queue.length) return rows.length
    ? '<h2>No batch flagged for follow-up</h2>Review the evidence before approving changes.'
    : '<h2>No completed batches</h2>Check the runner before scheduling another shift.';
  const first = queue[0];
  const command = replayCommand(first.scenario, first.seed);
  const followUp = replay?.index === first.index ? replay.note : '';
  const next = rows[rows.indexOf(first)+1];
  const title = ['Investigate','Resolve review block for','Check failures in','Review repair for'][priority(first)];
  const continued = !first.passed && next?.passed
    ? ' Omega continued and batch #'+next.index+' passed independently.' : '';
  return `<div class="label">First action · ${fmt(queue.length)} flagged</div>
    <h2>${title} batch #${safe(first.index)} · ${safe(scenarios.get(first.scenario))}</h2>
    <div class="meta">${time(first.started)} UTC &nbsp; / &nbsp; ${((first.ended-first.started)/1000).toFixed(2)} s &nbsp; / &nbsp; Seed ${safe(first.seed ?? 'unknown')}</div>
    <p>${advice(first, Boolean(followUp))}${safe(continued)}</p>
    ${followUp ? '<p><b>Later replay</b> · '+safe(followUp)+'</p>' : ''}
    ${command ? '<code>'+safe(command)+'</code><small>'+safe(replayAdvice)+'</small>' : '<small>Replay unavailable. Check the recorded scenario and seed.</small>'}
    ${queue.length>1 ? '<p>Also flagged · '+queue.slice(1,5).map(r=>'#'+safe(r.index)).join(', ')+' · See the full ledger for all decisions.</p>':''}`;
}

function chart(rows: Batch[], start: number, end: number) {
  const bars = Array.from({length:72},()=>({count:0,flag:false}));
  for (const row of rows) {
    const i = Math.floor(72*(row.started-start)/Math.max(1,end-start));
    const bar = bars[Math.max(0,Math.min(71,i))];
    bar.count++;
    if (priority(row)<4) bar.flag=true;
  }
  const peak = Math.max(1,...bars.map(b=>b.count));
  return bars.map((bar,i)=>{
    const span = time(start+(end-start)*i/72);
    return `<i class="${bar.flag?'flag':''}" style="height:${(bar.count*100/peak).toFixed(2)}%" title="${span} UTC · ${bar.count} batches"></i>`;
  }).join('');
}

function breakdown(rows: Batch[]) {
  return Array.from(scenarios, ([key,label])=>{
    const subset = rows.filter(r=>r.scenario===key);
    const pass = subset.filter(r=>r.passed).length;
    return `<tr><th scope="row">${label}</th><td>${fmt(subset.length)}</td><td>${fmt(pass)}</td>
      <td>${fmt(subset.filter(r=>r.ready).length)}</td></tr>`;
  }).join('');
}

function narrative(rows: Batch[]) {
  if (!rows.length) return 'No results to assess.';
  const passes = rows.filter(r=>r.passed).length;
  const gaps = rows.filter(r=>!r.passed && !r.checks).length;
  const statement = `${fmt(passes)} of ${fmt(rows.length)} batches passed locally.`;
  if (!gaps) return statement;
  if (gaps === 1) return statement+' One batch stopped before verification.';
  return statement+' '+fmt(gaps)+' batches returned no candidate checks.';
}

export function brief(id: string, s: Shift, replay?: {index:number; note:string}) {
  const {rows,start,finished} = s;
  if (!Number.isFinite(start) || !finished || s.pending || finished < start) throw Error('A finished shift is required');
  const wall = finished-start;
  const sum = (key: 'calls'|'verified'|'unique'|'activeMs'|'checks'|'failures') =>
    rows.reduce((n,r)=>n+(r[key]??0),0);
  const active = wall && rows.length && rows.every(r=>r.activeMs !== undefined)
    ? (100*sum('activeMs')/wall).toFixed(2)+'% active' : 'Activity unavailable';
  const total = (key: 'calls'|'verified'|'unique'|'failures') =>
    rows.length && rows.every(r=>r[key]!==undefined) ? fmt(sum(key)) : '—';
  const date = new Date(start).toLocaleDateString('en-GB',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'});
  const duration = Math.floor(wall/3600000)+'h '+Math.floor(wall/60000%60)+'m '+Math.floor(wall/1000%60)+'s';
  const metrics = [
    [total('unique'),'Unique inputs'],[fmt(sum('checks')),'Verification checks'],
    [total('failures'),'Failed input checks'],[total('verified'),'Verified repairs'],
  ];
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Nightmare · Morning report · ${safe(id)}</title><style>${css}</style></head>
  <body><main><header>
    <div class="label">NIGHTMARE &nbsp; / &nbsp; MORNING REPORT ${s.trial?' · INTENTIONAL TRIAL':''}</div>
    <h1>Good morning.</h1><p>${narrative(rows)}</p>
    <div class="stamp">${date} &nbsp; · &nbsp; ${safe(id)} &nbsp; · &nbsp; ${safe(s.reason ?? 'Closed')}</div>
    <div class="sun"></div><div class="ridge"></div></header>
    <div class="metrics">${metrics.map(([n,label])=>'<div><strong>'+n+'</strong>'+label+'</div>').join('')}</div>
    <section><div class="line"><h2>Omega activity</h2><b>${duration} · ${active}</b></div>
    <div class="chart" role="img" aria-label="Batch starts in 72 equal intervals. Orange marks batches for review.">${chart(rows,start,finished)}</div>
    <div class="line meta"><span>${time(start)} UTC</span><span>Batch starts · Orange marks follow-up</span><span>${time(finished)} UTC</span></div></section>
    <aside>${handoff(rows,replay)}</aside>
    <section><h2>Checkout results</h2>
    <table><thead><tr><th scope="col">Scenario</th><th scope="col">Batches</th><th scope="col">Passed</th><th scope="col">Review ready</th></tr></thead>
    <tbody>${breakdown(rows)}</tbody></table>
    <p><b>SonarQube</b> · ${fmt(rows.filter(r=>r.gate==='OK').length)} batches with an OK gate snapshot.
    <b>Tirion</b> · ${total('calls')} repair requests.</p>
    <small>Gate snapshots may be reused. A developer must approve any merge.</small></section>
    <footer class="line"><b>MoonCart &nbsp; / &nbsp; Local checkout simulation</b><span>Revision ${safe(s.sha?.slice(0,8) ?? 'unknown')}</span></footer>
    </main></body></html>`;
}
