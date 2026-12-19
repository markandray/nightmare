import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const [, , id, sha] = process.argv;
if (!/^[\w-]{1,64}$/.test(id ?? '') || !/^[a-f0-9]{40}$/.test(sha ?? '')) {
  throw Error('Usage: npm run review -- <run-id> <full-commit-sha>');
}
const dir = join('runs', 'crew', id);
const verified = JSON.parse(readFileSync(join(dir, 'verification.json'), 'utf8'));
async function github(route: string) {
  const response = await fetch('https://api.github.com/repos/markandray/nightmare/' + route, {
    headers: { Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw Error(`GitHub API returned HTTP ${response.status}`);
  return response.json();
}
const marker = join(dir, 'scenario.txt');
const scenario = existsSync(marker) ? readFileSync(marker, 'utf8').trim() : 'duplicate';
const sample = new Map([
  ['duplicate', 'payment-candidate.ts'],
  ['stock', 'stock-candidate.ts'],
  ['recovery', 'recovery-candidate.ts'],
]).get(scenario);
if (!sample) throw Error('No reviewed example for this scenario');
const file = await github('contents/examples/' + sample + '?ref=' + sha);
const digest = createHash('sha256').update(Buffer.from(file.content, 'base64')).digest('hex');
if (!verified.passed || digest !== verified.sha256) throw Error('No matching verified candidate');
const { check_runs: checks } = await github('commits/' + sha + '/check-runs');
const sonar = checks.find((check: {name:string,app:{slug:string}}) =>
  check.app.slug === 'sonarqubecloud' && check.name === 'SonarCloud Code Analysis');
const evidence = { sha, digest, status: sonar?.conclusion ?? 'pending', url: sonar?.html_url };
writeFileSync(join(dir, 'sonar.json'), JSON.stringify(evidence, null, 2));
console.log(evidence);
if (evidence.status !== 'success') process.exitCode = 1;
