'use strict';
const $ = selector => document.querySelector(selector);
const node = (tag, text = '', cls = '') => {
  const el = document.createElement(tag);
  el.textContent = text;
  el.className = cls;
  return el;
};
function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const use = document.createElementNS(ns, 'use');
  use.setAttribute('href', '#' + name);
  svg.setAttribute('aria-hidden', 'true');
  svg.append(use);
  return svg;
}
function emblem(name) {
  const el = node('span', '', 'icon');
  el.append(icon(name));
  return el;
}
function label(el, text, tone = '') {
  el.classList.remove('good', 'bad', 'active');
  if (tone) el.classList.add(tone);
  el.textContent = text;
}
const capitalize = text => text.charAt(0).toUpperCase() + text.slice(1);
const statusTone = status => ({ running: 'active', completed: 'good', failed: 'bad', interrupted: 'bad' })[status];
const stages = [['Inspect', 'inspect'], ['Experiment', 'flask'], ['Repair', 'code'], ['Verify', 'shield'], ['Report', 'file']];
let runs = [], selected, waiting, starting = false, connected = false, received = false;
let fresh, timer, request, step = 0, paused = false;
const current = () => runs.find(run => run.id === selected);
const target = () => Number($('#count').value);
const dialog = $('dialog');

function describe(event) {
  const { step, role, attempt, passed, result } = event;
  const saved = step.endsWith('.saved');
  const key = step.split('.')[0];
  const progress = (index, start, finish) => [index, saved ? finish : start, saved ? 'good' : 'active'];
  if (key === 'architecture') return progress(0, 'Inspecting MoonCart', 'Architecture mapped');
  if (key === 'experiment') return progress(1, 'Running checkout experiment', 'Experiment recorded');
  if (key === 'observed') {
    const baseline = result?.baseline;
    return [1, baseline ? `${baseline.orders} orders from ${result.deliveries} attempts` : 'Baseline observed', baseline?.passed === false ? 'bad' : 'active'];
  }
  if (key === 'repair') return progress(2, 'Preparing repair', 'Repair attempt recorded');
  if (key === 'control') return progress(2, 'Testing original handler', 'Control results recorded');
  if (key.startsWith('checks-')) return progress(2, `Checking candidate ${key.slice(7)}`, `Candidate ${key.slice(7)} checks saved`);
  if (key === 'candidate') return [2, `Candidate ${attempt} ${passed ? 'passed' : 'failed'} checks`, passed ? 'good' : 'bad'];
  if (key === 'verification') {
    const passed = current()?.verification?.passed;
    if (saved && typeof passed === 'boolean') return [3, passed ? 'Verification passed' : 'Verification failed', passed ? 'good' : 'bad'];
    return progress(3, 'Verifying repair', 'Verification recorded');
  }
  if (key === 'tirion') {
    if (role === 'planner') return [0, 'Planner · Choosing attempt count', 'active'];
    if (role === 'detective') return [1, 'Detective · Diagnosing failure', 'active'];
    if (role === 'reporter') return [4, 'Reporter · Drafting handoff', 'active'];
    return [2, role || 'Tirion working', 'active'];
  }
  if (key.startsWith('model-')) return null; // Cache bookkeeping around the role events.
  return [null, capitalize(step.replace(/[._-]/g, ' ')), ''];
}
function activity(run, changed) {
  const events = [];
  let stage = 0;
  for (const event of run?.events || []) {
    const info = describe(event);
    if (!info) continue;
    const [index, text, tone] = info;
    if (index !== null) stage = Math.max(index, stage);
    const item = node('li', '', tone);
    const date = new Date(event.time);
    const time = node('time', Number.isNaN(+date) ? '—' : date.toLocaleTimeString('en-GB', { hour12: false }));
    time.title = date.toString();
    item.append(emblem(tone === 'bad' ? 'alert' : tone === 'good' ? 'check' : stages[index]?.[1] || 'pulse'), node('span', text), time);
    events.push(item);
  }
  if (run?.status === 'completed' && run.report) {
    const done = node('li', '', 'good');
    done.append(emblem('check'), node('span', 'Morning report ready'));
    events.push(done);
  }
  const feed = $('#feed');
  $('#total').textContent = run ? `${events.length} events` : '';
  const offset = feed.scrollHeight - feed.scrollTop;
  const follow = changed || feed.scrollTop < 8;
  feed.replaceChildren(...events.reverse());
  if (!events.length) feed.append(node('li', run ? 'Waiting for activity…' : 'No activity to show', 'empty'));
  feed.scrollTop = follow ? 0 : feed.scrollHeight - offset;
  if (run?.experiment) stage = Math.max(stage, 1);
  if (run?.control || run?.diagnosis) stage = Math.max(stage, 2);
  if (run?.verification) stage = Math.max(stage, 3);
  if (run?.report || run?.status === 'completed') stage = 4;
  $('#workflow').replaceChildren(...stages.map(([name, glyph], i) => {
    let state = 'Pending', tone = '';
    if (i < stage || (i === 4 && run?.report)) {
      state = 'Complete'; tone = 'good';
    } else if (i === stage && run) {
      state = run.status === 'completed' ? 'Unavailable' : capitalize(run.status);
      tone = run.status === 'completed' ? '' : statusTone(run.status);
    }
    if (i === 3 && run?.verification?.passed === false) { state = 'Failed'; tone = 'bad'; }
    const item = node('li', '', tone);
    const title = node('div', name);
    title.append(node('span', state, 'phase'));
    item.append(emblem(glyph), title);
    return item;
  }));
}

const panels = ['Before', 'After'].map(name => {
  const panel = $('#panel').content.firstElementChild.cloneNode(true);
  panel.querySelector('h3').textContent = name;
  for (let i = 0; i < 10; i++) {
    panel.querySelector('.tiles').append(node('span'));
    panel.querySelector('.meter').append(node('span'));
  }
  $('.panels').append(panel);
  return panel;
});
function repeat(cases, n) {
  const entry = cases?.find(item => item.name === `repeat ${n}`);
  if (Array.isArray(entry?.actual?.orders) && Number.isFinite(entry.actual.inventory) && typeof entry.passed === 'boolean') return entry;
}
function showPanel(panel, entry) {
  const { orders, inventory } = entry?.actual || {};
  const badge = panel.querySelector('.badge');
  label(badge, entry ? entry.passed ? 'Passed' : 'Failed' : 'Pending', entry ? entry.passed ? 'good' : 'bad' : '');
  if (entry) badge.prepend(icon(entry.passed ? 'check' : 'alert'));
  panel.querySelector('b').textContent = orders?.length ?? '—';
  panel.querySelector('.metric span').textContent = orders?.length === 1 ? 'order created' : 'orders created';
  const capacity = current()?.scenario === 'stock' ? 3 : 10;
  panel.querySelector('.stock strong').textContent = `${inventory ?? '—'} / ${capacity}`;
  const pending = entry?.actual?.pending;
  panel.querySelector('.metric span').textContent += Array.isArray(pending) ? ' · ' + pending.length + ' pending' : '';
  const tiles = panel.querySelector('.tiles');
  const slots = Math.max(10, orders?.length || 0);
  while (tiles.childElementCount > slots) tiles.lastChild.remove();
  while (tiles.childElementCount < slots) tiles.append(node('span'));
  Array.from(tiles.children).forEach((tile, i) => {
    const filled = i < orders?.length;
    tile.classList.toggle('filled', filled);
    tile.title = filled ? `Order ${i + 1} · ${orders[i]}` : '';
    if (filled && !tile.firstChild) tile.append(icon('box'));
    if (!filled) tile.replaceChildren();
  });
  panel.querySelector('.meter').style.gridTemplateColumns = 'repeat(' + capacity + ', 1fr)';
  panel.querySelectorAll('.meter span').forEach((bar, i) => { bar.hidden = i >= capacity; });
  panel.querySelectorAll('.meter span').forEach((bar, i) => bar.classList.toggle('filled', i < inventory));
}

function recoveryCaption(n) {
  if (n === 1) return 'Interrupted after reserving one unit. The saved cart should have one pending checkout and no order.';
  if (n === 2) return 'Retry after restart. The order should use the saved reservation, leaving 9 of 10 units.';
  return 'After recovery, further retries should leave one order and 9 units. The original cart lost an extra unit.';
}

function draw() {
  const run = current();
  const stock = run?.scenario === 'stock';
  $('.replay .tag').textContent = stock ? 'Stock oversell' : 'Duplicate payment';
  $('.intro').textContent = stock
    ? 'MoonCart has three units. Each checkout uses a different payment. The fourth and later orders should be rejected.'
    : 'Replay the same payment across multiple deliveries. Only one order should be created.';
  $('#unit').textContent = stock ? 'Checkouts' : 'Deliveries';
  const before = fresh?.before ?? run?.control?.cases;
  const after = fresh?.after ?? run?.verification?.checks?.cases;
  const n = step || target();
  if (run?.scenario === 'recovery') {
    $('.replay .tag').textContent = 'Checkout recovery';
    $('#unit').textContent = 'Attempts';
    $('.intro').textContent = recoveryCaption(n);
  }
  const entries = [repeat(before, n), repeat(after, n)];
  panels.forEach((panel, i) => showPanel(panel, entries[i]));
  $('#amount').value = target();
  $('#count').style.setProperty('--fill', `${(target() - 2) * 12.5}%`);
  $('#step').textContent = `Step ${entries.some(Boolean) ? n : '—'} / ${target()}`;
  $('#replay').disabled = !!request || !!timer || !run || run.status !== 'completed';
  $('#replay span').textContent = request ? 'Computing…' : 'Replay';
  $('#toggle').disabled = !timer && !paused;
  $('#toggle use').setAttribute('href', paused ? '#play' : '#pause');
  $('#toggle').title = paused ? 'Resume' : 'Pause';
  $('#toggle').setAttribute('aria-label', $('#toggle').title);
  $('#restart').disabled = !request && !entries.some(Boolean);
  let hint = '';
  if (request) hint = 'Computing fresh results. The previous comparison stays visible until they arrive.';
  else if (!run) hint = waiting ? `Waiting for run ${waiting}…` : !received ? 'Waiting for run data…' : 'Start a shift to collect replay results.';
  else if (!entries.every(Boolean)) hint = run.status === 'running' ? 'Waiting for control and verification results…' : 'This run has no complete comparison for this step.';
  label($('#message'), hint);
}
function stop() {
  clearTimeout(timer);
  timer = null;
  paused = false;
  request?.abort();
  request = null;
}
function schedule() {
  timer = step < target() ? setTimeout(() => {
    step++;
    schedule();
    draw();
  }, 850 / Number($('#speed').value)) : null;
}
$('#count').oninput = () => { stop(); step = 0; draw(); };
$('#speed').onchange = () => { if (timer) { clearTimeout(timer); schedule(); } };
$('#restart').onclick = () => { stop(); step = 1; draw(); };
$('#toggle').onclick = () => {
  if (paused) { paused = false; schedule(); }
  else { stop(); paused = true; }
  draw();
};
async function post(path, data, signal) {
  const headers = { 'X-Nightmare': '1' };
  if (path === '/start') headers['X-Scenario'] = $('#scenario').value;
  if (data) headers['Content-Type'] = 'application/json';
  const response = await fetch(path, { method: 'POST', headers, body: JSON.stringify(data), signal });
  const result = await response.json().catch(() => null);
  if (!response.ok || result?.error) throw Error(result?.error || `HTTP ${response.status}`);
  if (!result) throw Error('Invalid server response');
  return result;
}
$('#replay').onclick = async () => {
  stop();
  const controller = new AbortController();
  request = controller;
  draw();
  try {
    const data = await post('/replay', { id: selected }, controller.signal);
    if (request !== controller) return;
    for (let i = 1; i <= target(); i++) {
      if (!repeat(data.before, i) || !repeat(data.after, i)) throw Error(`Missing results for attempt ${i}`);
    }
    request = null;
    fresh = data;
    step = 1;
    schedule();
    draw();
  } catch (error) {
    if (request !== controller) return;
    request = null;
    draw();
    label($('#message'), `Replay failed: ${error.message}`, 'bad');
  }
};

function showDialog(type) {
  const history = type === 'history';
  dialog.dataset.type = type;
  $('#title').textContent = history ? 'Run history' : 'Morning report';
  const content = $('#content');
  const run = current();
  if (history) {
    content.replaceChildren();
    if (!runs.length) content.textContent = received ? 'No runs yet.' : 'Waiting for run history…';
    for (const item of runs) {
      const row = node('button', item.id);
      row.append(node('span', capitalize(item.status), 'badge ' + statusTone(item.status)));
      row.onclick = () => { dialog.close(); selectRun(item.id); };
      content.append(row);
    }
  } else {
    const clean = text => text.replaceAll('**', '').replaceAll(String.fromCharCode(96), '').replace(/^#+ /gm,'');
    content.textContent = clean(run?.report || (run ? 'Waiting for the report from ' + run.id : 'Select a run to view its report.'));
    if (run?.sonar?.status) content.append(node('p','Latest SonarQube check · '+run.sonar.status));
    if (run?.diagnosis) {
      const details = node('details');
      details.append(node('summary','Root cause analysis'), node('p', clean(run.diagnosis)));
      content.append(details);
    }
  }
  if (!dialog.open) dialog.showModal();
}
$('#openHistory').onclick = () => showDialog('history');
$('#openReport').onclick = () => showDialog('report');
$('#run').onchange = event => selectRun(event.target.value);
function selectRun(id) {
  waiting = null;
  const changed = selected !== id;
  selected = id;
  if (changed) {
    stop();
    fresh = null;
    step = 0;
    const deliveries = current()?.experiment?.deliveries;
    if (Number.isInteger(deliveries) && deliveries >= 2 && deliveries <= 10) $('#count').value = deliveries;
  }
  render(changed);
}
function updateStart() {
  $('#start').disabled = starting || !!waiting || !connected || !received || runs.some(item => item.status === 'running');
  $('#start span').textContent = starting || waiting ? 'Starting…' : 'Start shift';
}
function render(changed = false) {
  const run = current();
  const picker = $('#run');
  picker.replaceChildren(...runs.map(item => new Option(`${item.id} · ${item.status}`, item.id)));
  if (!run) picker.prepend(new Option(waiting || (received ? 'No runs yet' : 'Loading runs…'), ''));
  picker.value = run?.id || '';
  picker.disabled = !runs.length;
  $('#status').hidden = !run;
  if (run) label($('#status'), capitalize(run.status), statusTone(run.status));
  label($('#notice'), run?.error || '', 'bad');
  updateStart();
  activity(run, changed);
  draw();
  if (dialog.open) showDialog(dialog.dataset.type);
}
$('#start').onclick = async () => {
  starting = true;
  updateStart();
  try {
    const { id } = await post('/start');
    if (!id) throw Error('Missing run ID');
    selectRun(id);
    if (!current()) { waiting = id; render(); }
  } catch (error) {
    label($('#notice'), `Could not start shift: ${error.message}`, 'bad');
  } finally {
    starting = false;
    updateStart();
  }
};
render();
function connectLive() {
  const stream = new EventSource('/events');
  stream.onopen = () => {
    connected = true;
    label($('#connection'), 'Connected', 'good');
    updateStart();
  };
  stream.onerror = () => {
    connected = false;
    label($('#connection'), stream.readyState === EventSource.CLOSED ? 'Disconnected' : 'Reconnecting', 'bad');
    updateStart();
  };
  stream.onmessage = event => {
    try {
      const snapshot = JSON.parse(event.data);
      if (!Array.isArray(snapshot.runs)) throw Error('Missing runs');
      runs = snapshot.runs;
      received = true;
      if (waiting && !current()) return render();
      selectRun(current()?.id ?? runs.find(item => item.status === 'completed')?.id ?? runs[0]?.id);
    } catch (error) {
      label($('#notice'), `Could not display run data: ${error.message}`, 'bad');
    }
  };
  return stream;
}

const schedulePicker = $('#schedule');
let historyRows = [];
function showSchedule() {
  const row = historyRows.find(item => item.id === schedulePicker.value);
  if (!row) return;
  const reportLink = $('#savedBrief');
  reportLink.hidden = !row.finished || !row.adaptive || !!row.pending;
  reportLink.href = '/morning/' + encodeURIComponent(row.id);
  const bar = $('#overnight progress');
  bar.max = row.total;
  bar.value = row.completed;
  $('#counts').textContent = [
    row.adaptive ? row.completed + ' batches · limit ' + row.total : row.completed + ' of ' + row.total + ' slots completed',
    row.passed + ' passed', (row.completed - row.passed) + ' failed',
    row.adaptive ? row.blocked + ' not ready for review' : row.skipped + ' skipped', row.used + ' / ' + row.limit + ' Tirion requests reserved',
  ].join(' · ');
  const timing = [row.finished ? 'Closed' : row.remainingMs ? Math.ceil(row.remainingMs / 1000) + 's left in window' : 'Window expired'];
  if (row.reason) timing.push(row.reason);
  if (row.pending) timing.push('Pending ' + row.pending);
  if (row.nextDue != null) timing.push('Next due ' + new Date(row.nextDue).toLocaleString());
  timing.push((row.activeMs / 1000).toFixed(1) + 's in completed slots');
  $('#clock').textContent = timing.join(' · ');
  $('#overnight pre').textContent = row.report || 'Awaiting first report';
}
schedulePicker.onchange = showSchedule;
async function loadSchedules(signal) {
  try {
    const response = await fetch('/schedules', { cache: 'no-store', signal });
    if (!response.ok) throw Error();
    historyRows = await response.json();
    $('#overnight').hidden = !historyRows.length;
    if (historyRows.map(r => r.id).join() !== Array.from(schedulePicker.options, o => o.value).join()) {
      const selected = schedulePicker.value;
      schedulePicker.replaceChildren(...historyRows.map(r => new Option(r.id, r.id)));
      if (historyRows.some(r => r.id === selected)) schedulePicker.value = selected;
    }
    showSchedule();
  } catch {
    $('#clock').textContent = 'Schedule unavailable. Showing last saved data.';
  } finally {
    if (!signal.aborted) setTimeout(pollSchedules, 5000, signal);
  }
}
function pollSchedules(signal) {
  if (!signal.aborted) loadSchedules(signal).catch(error => console.error('Schedule polling stopped', error));
}

let liveStream, polling;
function syncWorkspace() {
  liveStream?.close();
  polling?.abort();
  connected = received = false;
  updateStart();
  const live = location.hash === '#live';
  $('#openHistory').hidden = !live;
  $('#openReport').hidden = !live;
  if (live) {
    label($('#connection'), 'Connecting');
    liveStream = connectLive();
    polling = new AbortController();
    pollSchedules(polling.signal);
  } else {
    label($('#connection'), 'Recorded run', 'active');
  }
}
window.addEventListener('hashchange', syncWorkspace);
syncWorkspace();
