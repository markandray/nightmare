import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

export function revision(): string {
  const sha = execFileSync('/usr/bin/git', ['rev-parse', 'HEAD'], {
    encoding: 'utf8',
    env: { PATH: '/usr/bin:/bin' },
    shell: false,
  }).trim();
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(sha)) {
    throw new Error('Invalid Git revision');
  }
  return sha;
}

export function newInvestigation(): string {
  const root = join('runs', 'crew');
  mkdirSync(root, { recursive: true });
  const directory = join(root, `probe-${randomUUID()}`);
  mkdirSync(directory, { recursive: false, mode: 0o700 });
  return directory;
}
