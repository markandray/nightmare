import { verifiedLedger } from './verify.js';
async function readLedger() {
  const res = await fetch('ledger.bin');
  if (!res.ok) throw Error('Missing ledger');
  const stream = res.body.pipeThrough(new DecompressionStream('gzip'));
  return verifiedLedger(await new Response(stream).arrayBuffer(), '82db677ce3913dd1813f4491a0e69468cdb0fa83754f1fe01285ae22c76a4faa');
}
import { buckets, ledger } from './timeline.js';

const el = id => document.getElementById(id);
const fmt = n => n.toLocaleString('en-US');
const time = t => new Date(t).toISOString().slice(11,19);
const names = {duplicate:'Duplicate payment',stock:'Stock oversell',recovery:'Checkout recovery'};
const duration = row => ((Date.parse(row.end)-Date.parse(row.start))/1000).toFixed(2)+'s';
const page = 6;

function part(tag, value) {
  const item = document.createElement(tag);
  item.textContent = value;
  return item;
}
async function read(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(path);
  return response.text();
}

function metrics({rows,start,end}) {
  const sum = key => rows.reduce((n,r) => n+r[key],0);
  const wall = end-start;
  const stats = [
    ['Shift duration',time(wall), (100*sum('activeMs')/wall).toFixed(2)+'% active'],
    ['Investigations',fmt(rows.length),fmt(rows.filter(r=>r.localPass).length)+' local passes'],
    ['Unique inputs',fmt(sum('unique')),fmt(sum('checks'))+' verification checks'],
    ['Tirion requests',rows.reduce((n,r)=>n+r.events.filter(e=>e.step==='tirion').length,0),'Existing candidates tested']
  ];
  for (const [title,value,note] of stats) {
    const cell = part('div',title);
    cell.append(part('strong',value),part('small',note));
    el('stats').append(cell);
  }
}

function inspect(row) {
  const failed = !row.localPass;
  el('batch').textContent = 'Batch #'+row.index;
  el('verdict').textContent = failed ? 'Incomplete' : 'Passed';
  el('verdict').classList.toggle('incomplete',failed);
  el('facts').replaceChildren();
  for (const [name,value] of [['Scenario',names[row.scenario]],['Started UTC',time(row.start)],
    ['Seed',row.seed],['Duration',duration(row)],['Gate',row.gate],['Checks',row.checks]]) {
    const field = part('span',name);
    field.append(part('b',value));
    el('facts').append(field);
  }
  el('explain').textContent = failed
    ? 'Docker control stopped before candidate checks. Timing suggests a timeout. Cause unconfirmed.'
    : row.index===4115 ? 'Omega continued after #4114. This new batch passed independently.'
    : row.ready ? 'Eligible for human review. No automatic merge.' : 'Local checks passed. Review blocked.';
  el('trace').textContent = ['#'+row.index+' · '+row.start+' · '+row.unique+' unique inputs',
    ...row.events.map(e=>e.time.slice(11,23)+'  '+e.step),
    'Candidate SHA-256  '+(row.candidateSHA256 ?? 'unavailable')].join('\n');
}

function table(rows,at,select) {
  const offset = Math.floor(at/page)*page;
  const end = Math.min(offset+page,rows.length);
  const header = part('div','');
  for (const title of ['Batch','UTC','Scenario','Duration','Inputs','Gate','Outcome']) header.append(part('span',title));
  el('rows').replaceChildren(header);
  rows.slice(offset,end).forEach((r,n)=>{
    const btn = part('button','');
    for (const val of ['#'+r.index,time(r.start),names[r.scenario],duration(r),r.unique,r.gate,
      r.localPass?'Passed':'Incomplete']) btn.append(part('span',val));
    btn.classList.toggle('miss',!r.localPass);
    btn.setAttribute('aria-pressed',String(offset+n===at));
    btn.onclick = ()=>select(offset+n);
    el('rows').append(btn);
  });
  el('range').textContent = fmt(offset+1)+'–'+fmt(end)+' of '+fmt(rows.length);
  for (const [id,pos] of [['prev',at-1],['next',at+1],['earlier',offset-page],['later',end]]) {
    el(id).disabled = pos<0 || pos>=rows.length;
    el(id).onclick = ()=>select(pos);
  }
}

function timeline({rows,start,end}) {
  let visible, bins;
  const stamp = i=>time(start+(end-start)*i/72).slice(0,5);
  for (let i=0;i<=72;i+=12) el('axis').append(part('span',stamp(i)));
  function select(at) {
    const row = visible[at];
    inspect(row);
    table(visible,at,select);
    const bin = bins.findLastIndex(b=>b.count && b.offset<=at);
    Array.from(el('bars').children).forEach((button,i)=>{
      button.setAttribute('aria-pressed',String(i===bin));
      button.tabIndex = i===bin ? 0 : -1;
    });
    el('scope').textContent = fmt(visible.length)+' batches  ·  '+stamp(bin)+'–'+stamp(bin+1)+' UTC  /  '+bins[bin].count+' starts';
  }
  function filter(index) {
    const scenario = el('filter').value;
    visible = rows.filter(r=>!scenario || r.scenario===scenario);
    bins = buckets(visible,start,end);
    const scale = Math.max(...bins.map(b=>b.count));
    let offset = 0;
    el('bars').replaceChildren();
    bins.forEach((b,i)=>{
      b.offset = offset;
      offset += b.count;
      const button = part('button','');
      button.title = stamp(i)+' UTC · '+b.count+' starts'+(b.failed?' · incomplete #'+b.failed.index:'');
      button.setAttribute('aria-label',button.title);
      button.classList.toggle('miss',Boolean(b.failed));
      button.disabled = !b.count;
      button.style.setProperty('--level',100*b.count/scale+'%');
      button.onclick = ()=>select(b.failed ? visible.indexOf(b.failed) : b.offset);
      el('bars').append(button);
    });
    select(Math.max(0,visible.findIndex(r=>r.index===index)));
  }
  el('bars').onkeydown = event=>{
    if (!['ArrowLeft','ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    const dir = event.key==='ArrowLeft' ? -1 : 1;
    const buttons = Array.from(el('bars').children).filter(b=>!b.disabled);
    const target = buttons[buttons.indexOf(event.target)+dir];
    target?.focus();
    target?.click();
  };
  function jump(index) {
    el('filter').value='';
    filter(index);
  }
  el('filter').onchange=()=>filter(4114);
  el('incident').onclick=()=>jump(4114);
  el('lookup').max=rows.length-1;
  el('jump').onsubmit=event=>{
    event.preventDefault();
    jump(el('lookup').valueAsNumber);
    el('batch').scrollIntoView({block:'center'});
  };
  jump(4114);
}

async function load() {
  try {
    const [text,summary] = await Promise.all([readLedger(),read('summary.txt')]);
    const data = ledger(text,summary);
    metrics(data);
    timeline(data);
    el('loading').hidden=true; el('connection').textContent='Read-only · Verified log';
    el('data').hidden=false;
  } catch {
    el('loading').textContent='Cannot load night01. Check the evidence files and refresh. Use a current browser or download the evidence ZIP.';
  }
}
void load();
for (const id of ['before','after']) {
  read(id+'.txt').then(text=>{
    el(id).textContent=text.split('\n').find(line=>line.includes('cart.orders.includes'))?.trim() ?? 'Guard unavailable';
  }).catch(()=>{el(id).textContent='Trial source unavailable';});
}
