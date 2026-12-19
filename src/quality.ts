import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';

export type Issue = {
  key: string;
  component: string;
  line?: number;
  rule: string;
  severity: string;
  message: string;
  type: string;
};

type Inspection = {
  sha: string;
  pullRequest?: string;
  file: string;
  candidateHash: string;
  analyzed: string;
  gate: string;
  matched: boolean;
  issues: Issue[];
  ready: boolean;
  reason: string;
  checkedAt: string;
};

const SONAR = 'https://sonarcloud.io/api/';
const PROJECT = 'markandray_nightmare';
const BRANCH = 'main';
const PAGE_SIZE = 100;
const MAX_PAGES = 5;
const TIMEOUT_MS = 10_000;
const FILES = new Set([
  'payment-candidate.ts',
  'stock-candidate.ts',
  'recovery-candidate.ts',
]);
const SEVERITIES = ['BLOCKER', 'CRITICAL', 'MAJOR', 'MINOR', 'INFO'];

function rank(severity: string): number {
  const index = SEVERITIES.indexOf(severity);
  return index === -1 ? SEVERITIES.length : index;
}

function compare(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

export function prioritize(issues: Issue[]): Issue[] {
  const unique = new Map<string, Issue>();
  for (const issue of issues) {
    if (!unique.has(issue.key)) unique.set(issue.key, issue);
  }
  return [...unique.values()].sort(
    (a, b) =>
      rank(a.severity) - rank(b.severity) ||
      compare(a.type, b.type) ||
      compare(a.key, b.key),
  );
}

async function get(url: URL): Promise<unknown> {
  if (process.env.NIGHTMARE_GH === '1' && url.origin === 'https://api.github.com') {
    const cli = ['/usr/local/bin/gh', '/opt/homebrew/bin/gh', '/usr/bin/gh'].find(p => existsSync(p));
    if (!cli) throw Error('GitHub CLI unavailable');
    try {
      const { stdout } = await promisify(execFile)(
        cli, ['api', '--hostname', 'github.com', '--method', 'GET', url.pathname + url.search],
        { timeout: TIMEOUT_MS, maxBuffer: 1024 * 1024 },
      );
      return JSON.parse(stdout);
    } catch {
      throw Error('GitHub CLI read failed. Check gh auth status and quota.');
    }
  }
  const response = await fetch(url, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    redirect: 'error',
  });
  if (!response.ok) {
    throw new Error(`${url.hostname} returned HTTP ${response.status}`);
  }
  return response.json();
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Invalid API response');
  }
  return value as Record<string, unknown>;
}

function text(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error('Missing or invalid API field');
  }
  return value;
}

async function mainAnalysis() {
  const url = new URL('project_analyses/search', SONAR);
  url.search = new URLSearchParams({
    project: PROJECT, branch: BRANCH, ps: '1',
  }).toString();
  const { analyses } = record(await get(url));
  if (!Array.isArray(analyses) || !analyses.length)
    throw new Error('SonarCloud main analysis unavailable');
  const latest = record(analyses[0]);
  const analyzed = text(latest.revision).toLowerCase();
  if (!/^[a-f0-9]{40}$/.test(analyzed))
    throw new Error('Invalid SonarCloud analysis SHA');
  const id = text(latest.key);
  return { analyzed, id, gate: undefined };
}

async function gateFor(id: string): Promise<string> {
  const url = new URL('qualitygates/project_status', SONAR);
  url.searchParams.set('analysisId', id);
  return text(record(record(await get(url)).projectStatus).status);
}

async function prAnalysis(pr: string) {
  const url = new URL('project_pull_requests/list', SONAR);
  url.searchParams.set('project', PROJECT);
  const { pullRequests } = record(await get(url));
  if (!Array.isArray(pullRequests)) throw new Error('Invalid Sonar pull requests');
  const entry = pullRequests.find(value => record(value).key === pr);
  if (!entry) throw new Error('SonarCloud PR analysis unavailable');
  const pull = record(entry);
  if (pull.base !== BRANCH) throw new Error('Unexpected Sonar PR base');
  if (!pull.commit || !pull.status || !pull.analysisDate)
    throw new Error('SonarCloud PR analysis pending. Retry after analysis completes.');
  const sha = text(record(pull.commit).sha);
  if (!/^[0-9a-f]{40}$/i.test(sha)) throw new Error('Invalid Sonar commit SHA');
  return {
    analyzed: sha.toLowerCase(),
    id: text(pull.analysisDate),
    gate: text(record(pull.status).qualityGateStatus),
  };
}

async function verifyPull(pr: string, revision: string) {
  const repo = 'markandray/nightmare';
  const url = new URL(`https://api.github.com/repos/${repo}/pulls/${encodeURIComponent(pr)}`);
  const pull = record(await get(url));
  const head = record(pull.head);
  const base = record(pull.base);
  if (pull.state !== 'open') throw new Error('PR is not open');
  if (record(head.repo).full_name !== repo || record(base.repo).full_name !== repo)
    throw new Error('Unexpected PR repository');
  if (base.ref !== BRANCH) throw new Error('Unexpected PR base');
  if (head.sha !== revision) throw new Error('PR head SHA mismatch');
}

async function verifyHead(revision: string, pr?: string) {
  if (pr) return verifyPull(pr, revision);
  const branch = record(await get(new URL(
    'https://api.github.com/repos/markandray/nightmare/branches/' + BRANCH,
  )));
  if (branch.name !== BRANCH || record(branch.commit).sha !== revision)
    throw new Error('GitHub main head changed');
}

async function checksPassed(revision: string) {
  const url = new URL(
    `https://api.github.com/repos/markandray/nightmare/commits/${revision}/check-runs?per_page=100`,
  );
  const data = record(await get(url));
  if (!Array.isArray(data.check_runs) || data.total_count !== data.check_runs.length)
    return false;
  const checks = data.check_runs.map(record);
  function passed(name: string, app: number) {
    const runs = checks.filter(run => run.name === name && record(run.app).id === app);
    return runs.length > 0 && runs.every(run =>
      run.head_sha === revision && run.status === 'completed' && run.conclusion === 'success');
  }
  return passed('replay', 15368) && passed('SonarCloud Code Analysis', 12526);
}

function parseIssue(value: unknown): Issue {
  const item = record(value);
  const issue: Issue = {
    key: text(item.key),
    component: text(item.component),
    rule: text(item.rule),
    severity: text(item.severity),
    message: text(item.message),
    type: text(item.type),
  };
  if (item.line !== undefined) {
    if (
      typeof item.line !== 'number' ||
      !Number.isSafeInteger(item.line) ||
      item.line < 1
    ) {
      throw new Error('Invalid SonarCloud issue line');
    }
    issue.line = item.line;
  }
  return issue;
}

async function openIssues(pr?: string): Promise<Issue[]> {
  const issues: Issue[] = [];
  let total: number | undefined;

  for (let page = 1; page <= MAX_PAGES; page++) {
    const url = new URL('issues/search', SONAR);
    url.search = new URLSearchParams({
      componentKeys: PROJECT,
      ...(pr ? { pullRequest: pr } : { branch: BRANCH }),
      resolved: 'false',
      ps: String(PAGE_SIZE),
      p: String(page),
    }).toString();

    const data = record(await get(url));
    const paging = record(data.paging);
    if (
      !Array.isArray(data.issues) ||
      paging.pageIndex !== page ||
      paging.pageSize !== PAGE_SIZE ||
      typeof paging.total !== 'number' ||
      !Number.isSafeInteger(paging.total) ||
      paging.total < 0
    ) {
      throw new Error('Invalid SonarCloud issue pagination');
    }
    if (total !== undefined && total !== paging.total) {
      throw new Error('SonarCloud issue count changed during inspection');
    }
    total = paging.total;
    if (total > PAGE_SIZE * MAX_PAGES) {
      throw new Error('SonarCloud issue results truncated');
    }
    if (data.issues.length !== Math.min(PAGE_SIZE, total - issues.length)) {
      throw new Error('Incomplete SonarCloud issue page');
    }

    issues.push(...data.issues.map(parseIssue));
    if (issues.length === total) {
      const sorted = prioritize(issues);
      if (sorted.length !== total) {
        throw new Error('Duplicate SonarCloud issues across pages');
      }
      return sorted;
    }
  }
  throw new Error('SonarCloud issue results truncated');
}

async function remoteHash(sha: string, file: string): Promise<string> {
  const url = new URL(
    `https://api.github.com/repos/markandray/nightmare/contents/examples/${file}`,
  );
  url.searchParams.set('ref', sha);
  const data = record(await get(url));
  if (
    data.type !== 'file' ||
    data.encoding !== 'base64' ||
    typeof data.content !== 'string'
  ) {
    throw new Error('GitHub candidate content unavailable');
  }

  const encoded = data.content.replace(/\s/g, '');
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.toString('base64') !== encoded || bytes.length !== data.size) {
    throw new Error('Invalid GitHub candidate content');
  }
  return createHash('sha256').update(bytes).digest('hex');
}

export async function inspectGate(
  sha: string,
  file: string,
  candidateHash: string,
  pr?: string,
): Promise<Inspection> {
  const result: Inspection = {
    sha,
    pullRequest: pr,
    file,
    candidateHash,
    analyzed: '',
    gate: 'UNKNOWN',
    matched: false,
    issues: [],
    ready: false,
    reason: '',
    checkedAt: '',
  };

  function finish(reason: string, ready = false): Inspection {
    return { ...result, ready, reason, checkedAt: new Date().toISOString() };
  }

  if (!FILES.has(file)) return finish('Invalid candidate file');
  if (!/^[a-f0-9]{40}$/i.test(sha)) return finish('Invalid commit SHA');
  if (!/^[a-f0-9]{64}$/i.test(candidateHash)) {
    return finish('Invalid candidate SHA-256');
  }

  try {
    const revision = sha.toLowerCase();
    if (pr !== undefined && !/^[1-9][0-9]{0,9}$/.test(pr))
      return finish('Invalid pull request number');
    const analysis = pr ? () => prAnalysis(pr) : mainAnalysis;
    const first = await analysis();
    result.analyzed = first.analyzed;
    if (result.analyzed !== revision) {
      return finish('SonarCloud analysis does not match the requested commit');
    }

    result.matched =
      (await remoteHash(revision, file)) === candidateHash.toLowerCase();

    const issues = await openIssues(pr);
    const latest = await analysis();
    if (latest.analyzed !== revision || latest.id !== first.id || latest.gate !== first.gate)
      return finish('SonarCloud analysis changed during inspection');

    result.gate = latest.gate ?? await gateFor(latest.id);
    const requiredPassed = !pr || await checksPassed(revision);
    await verifyHead(revision, pr);
    result.issues = issues;
    if (!result.matched) {
      return finish('GitHub candidate bytes do not match the candidate hash');
    }
    if (result.gate !== 'OK') {
      return finish(
        issues.length
          ? `SonarCloud quality gate: ${result.gate}`
          : `SonarCloud quality gate: ${result.gate}. No indexed findings returned. Check gate conditions and recheck after indexing.`,
      );
    }
    if (issues.length > 0) {
      return finish(`${issues.length} open SonarCloud issue(s)`);
    }
    if (!requiredPassed)
      return finish('Required GitHub checks are missing, pending or failed');
    return finish('Quality gate passed with no open issues', true);
  } catch (error) {
    return finish(
      error instanceof Error ? error.message : 'Quality gate inspection failed',
    );
  }
}
