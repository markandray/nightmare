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
const PR = '1';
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

async function analysis(): Promise<{ analyzed: string; gate: string }> {
  const url = new URL('project_pull_requests/list', SONAR);
  url.searchParams.set('project', PROJECT);
  const { pullRequests } = record(await get(url));
  if (!Array.isArray(pullRequests)) {
    throw new Error('SonarCloud pull requests unavailable');
  }

  const pr = pullRequests.map(record).find((item) => item.key === PR);
  if (!pr) throw new Error('SonarCloud PR 1 not found');

  const analyzed = text(record(pr.commit).sha).toLowerCase();
  if (!/^[a-f0-9]{40}$/.test(analyzed)) {
    throw new Error('Invalid SonarCloud analysis SHA');
  }
  return {
    analyzed,
    gate: text(record(pr.status).qualityGateStatus),
  };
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

async function openIssues(): Promise<Issue[]> {
  const issues: Issue[] = [];
  let total: number | undefined;

  for (let page = 1; page <= MAX_PAGES; page++) {
    const url = new URL('issues/search', SONAR);
    url.search = new URLSearchParams({
      componentKeys: PROJECT,
      pullRequest: PR,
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
): Promise<Inspection> {
  const result: Inspection = {
    sha,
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
    Object.assign(result, await analysis());
    if (result.analyzed !== revision) {
      return finish('SonarCloud analysis does not match the requested commit');
    }

    result.matched =
      (await remoteHash(revision, file)) === candidateHash.toLowerCase();

    const issues = await openIssues();
    Object.assign(result, await analysis());
    if (result.analyzed !== revision) {
      return finish('SonarCloud analysis changed during inspection');
    }

    const pull = record(
      await get(
        new URL('https://api.github.com/repos/markandray/nightmare/pulls/1'),
      ),
    );
    if (pull.state !== 'open' || record(pull.head).sha !== revision)
      return finish('Draft PR head changed or is closed');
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
    return finish('Quality gate passed with no open issues', true);
  } catch (error) {
    return finish(
      error instanceof Error ? error.message : 'Quality gate inspection failed',
    );
  }
}
