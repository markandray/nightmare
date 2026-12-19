import { scoreReport } from './score-report.ts';
import { recordedBrief } from './recorded-brief.ts';
import { brief } from './brief.ts';
import { createServer, type ServerResponse } from 'node:http';
import { recentRuns } from "./recent.ts";
import { statSync, readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { verify, type Scenario } from './lab.ts';

import { snapshots } from './snapshots.ts';
import { summarize } from './timing.ts';

function schedules() {
  const dir = 'runs/overnight';
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const now = Date.now();
  return entries.filter(d => d.isDirectory() && valid(d.name)).flatMap(({ name: id }) => {
    const path = join(dir, id);
    try {
      const s = snapshots(path).read();
      const summary = summarize(s, now);
      let report = '';
      try {
        report = readFileSync(join(path, 'morning.md'), 'utf8');
      } catch {
        // The first report may still be pending.
      }
      return [{ id, start: s.start, finished: s.finished, pending: s.pending?.run,
        adaptive: Boolean(s.batches), reason: s.reason, blocked: s.rows.filter((r: {ready?: boolean}) => r.ready === false).length, used: s.used, limit: s.limit, report, ...summary }];
    } catch {
      return [];
    }
  }).sort((a,b) => b.start - a.start);
}

const root = 'runs/crew';
mkdirSync(root, { recursive: true });
const valid = (id: string) =>
  typeof id === 'string' && /^[\w-]{1,64}$/.test(id);
function read(id: string, file: string) {
  try {
    return readFileSync(join(root, id, file), 'utf8');
  } catch {
    return '';
  }
}
function parse(text: string) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
let active = '';
let replaying = false;
function scenarioFor(id: string): Scenario {
  const scenario = read(id, 'scenario.txt').trim();
  if (scenario === 'recovery' || scenario === 'stock') return scenario;
  return 'duplicate';
}
function snapshot() {
  const entries = readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && valid(d.name))
    .map(({name}) => ({name, mtimeMs: statSync(join(root,name), {throwIfNoEntry:false})?.mtimeMs ?? 0}));
  return recentRuns(entries).map((id) => {
      const get = (file: string) => parse(read(id, file + '.json'));
      const events = read(id, 'activity.jsonl')
        .split('\n')
        .map(parse)
        .filter(Boolean);
      const error = read(id, 'failure.txt');
      const verification = get('verification');
      const control = get('control');
      for (const result of [control, verification?.checks]) {
        if (Array.isArray(result?.cases))
          result.cases = result.cases.filter((c: {name:string}) => c.name?.startsWith('repeat '));
      }
      const status = get('final')
        ? 'completed'
        : error
          ? 'failed'
          : active === id ||
              Date.now() - Date.parse(events.at(-1)?.time) < 200000
            ? 'running'
            : 'interrupted';
      return {
        id,
        scenario: scenarioFor(id),
        status,
        events,
        experiment: get('experiment'),
        verification,
        control,
        report: read(id, 'morning.md'),
        diagnosis: read(id, 'diagnosis.txt'),
        sonar: get('sonar'),
        error,
      };
    })
    .sort((a, b) =>
      (b.events[0]?.time ?? '').localeCompare(a.events[0]?.time ?? ''),
    );
}
const clients = new Set<ServerResponse>();
let last = '';
function update() {
  if (!clients.size) return;
  const data = JSON.stringify({ runs: snapshot() });
  if (last === data) return;
  last = data;
  for (const client of clients) client.write('data: ' + data + '\n\n');
}
setInterval(update, 750);
setInterval(() => {
  for (const c of clients) c.write(': alive\n\n');
}, 15000);
function start(scenario: Scenario) {
  const id = 'shift-' + randomUUID().slice(0, 8);
  mkdirSync(join(root, id));
  active = id;
  const args = ['src/night.ts', id];
  if (scenario === 'stock') args.push('stock');
  if (scenario === 'recovery') args.push('recovery');
  const child = spawn(process.execPath, args, {
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  child.on('close', (code) => {
    if (code !== 0)
      writeFileSync(
        join(root, id, 'failure.txt'),
        'Shift stopped. Check the server terminal for details.',
      );
    active = '';
    update();
  });
  return id;
}
async function replay(id: string) {
  if (!valid(id)) throw Error('Invalid run');
  const source = read(id, 'candidate.ts');
  const original = read(id, 'original.ts');
  const result = parse(read(id, 'verification.json'));
  if (
    !original ||
    !source ||
    !result?.passed ||
    createHash('sha256').update(source).digest('hex') !== result.sha256
  )
    throw Error('No matching verified repair for this shift.');
  const scenario = scenarioFor(id);
  const [before, after] = await Promise.all([
    verify(original, scenario),
    verify(source, scenario),
  ]);
  if (!before.cases.length || !after.cases.length)
    throw Error('Replay failed. Check Docker and the node:24-alpine image.');
  return { before: before.cases, after: after.cases };
}
const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/explorer.js', ['explorer.js', 'text/javascript']],
  ['/timeline.js', ['timeline.js', 'text/javascript']],
  ['/explorer.css', ['explorer.css', 'text/css']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']],
]);
// Only the curated, committed package is accessible here. Never resolve request paths.
const recordings = new Map([
  ['/night01', ['night01/batches.jsonl', 'application/x-ndjson']],
  ['/night-summary', ['night01/README.md', 'text/plain']],
  ['/before', ['repair/attempt-1.ts.txt', 'text/plain']],
  ['/after', ['repair/attempt-2.ts.txt', 'text/plain']],
  ['/repair.mp4', ['repair/Nightmare-Tirion.mp4', 'video/mp4']],
  ['/recovery.mp4', ['recovery/Nightmare-recovery.mp4', 'video/mp4']],
]);
const port = Number(process.env.PORT || 4317);
function sameOrigin(origin: string | undefined, host: string | undefined) {
  if (!origin) return true;
  if (!URL.canParse(origin)) return false;
  const url = new URL(origin);
  return url.protocol === 'http:' && url.host === host && url.origin === origin;
}
const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'",
  );
  const json = (status: number, value: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(value));
  };
  const url = req.url ?? '';
  if (
    !['localhost:' + port, '127.0.0.1:' + port].includes(req.headers.host ?? '')
  )
    return json(403, { error: 'Local access only' });
  try {
    if (req.method === 'GET' && url === '/schedules') return json(200, schedules());
    if (req.method === 'GET' && url.startsWith('/morning/')) {
      const id = url.slice('/morning/'.length);
      if (!valid(id)) return json(404, { error: 'Unknown schedule' });
      const html = id === 'recorded-night01'
        ? recordedBrief()
        : brief(id, snapshots(join('runs/overnight', id)).read());
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(html);
    }
    if (req.method === 'GET' && url === '/scorecard') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(scoreReport());
    }
    const recording = recordings.get(url);
    if (req.method === 'GET' && recording) {
      const data = readFileSync(join('evidence', recording[0]));
      res.writeHead(200, { 'Content-Type': recording[1], 'Content-Length': data.length });
      return res.end(data);
    }
    const asset = assets.get(url);
    if (req.method === 'GET' && asset) {
      res.setHeader('Content-Type', asset[1] + '; charset=utf-8');
      return res.end(readFileSync(join('public', asset[0])));
    }
    if (req.method === 'GET' && url === '/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      clients.add(res);
      res.on('close', () => clients.delete(res));
      res.write('data: ' + JSON.stringify({ runs: snapshot() }) + '\n\n');
      return;
    }
    if (
      req.method !== 'POST' ||
      req.headers['x-nightmare'] !== '1' ||
      !sameOrigin(req.headers.origin, req.headers.host)
    )
      return json(403, { error: 'Unsupported request' });
    if (url === '/start') {
      if (active) return json(409, { error: 'A shift is already running.' });
      const scenario = req.headers['x-scenario'] ?? 'duplicate';
      if (
        scenario !== 'stock' &&
        scenario !== 'duplicate' &&
        scenario !== 'recovery'
      )
        return json(400, { error: 'Unknown scenario' });
      return json(202, { id: start(scenario) });
    }
    if (url === '/replay') {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 512) return json(413, { error: 'Request too large' });
      }
      if (replaying) return json(409, { error: 'Replay already running.' });
      replaying = true;
      try {
        return json(200, await replay(parse(body)?.id));
      } finally {
        replaying = false;
      }
    }
    json(404, { error: 'Unknown endpoint' });
  } catch (error) {
    json(400, {
      error: error instanceof Error ? error.message : 'Request failed',
    });
  }
});
server.listen(port, '127.0.0.1', () =>
  console.log('Nightmare http://127.0.0.1:' + port),
);
