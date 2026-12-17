import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const [, , id, sha] = process.argv;
if (!/^[\w-]{1,64}$/.test(id ?? '') || !/^[a-f0-9]{40}$/.test(sha ?? '')) {
  throw Error('Usage: npm run review -- <run-id> <full-commit-sha>');
}
const dir = join('runs', 'crew', id);
const verified = JSON.parse(readFileSync(join(dir, 'verification.json'), 'utf8'));
function github(route: string) {
  return JSON.parse(execFileSync('gh', ['api', 'repos/markandray/nightmare/' + route], {
    encoding: 'utf8', timeout: 30000,
  }));
}
const file = github('contents/examples/payment-candidate.ts?ref=' + sha);
const digest = createHash('sha256').update(Buffer.from(file.content, 'base64')).digest('hex');
if (!verified.passed || digest !== verified.sha256) throw Error('No matching verified candidate');
const checks = github('commits/' + sha + '/check-runs').check_runs;
const sonar = checks.find((check: {name:string,app:{slug:string}}) =>
  check.app.slug === 'sonarqubecloud' && check.name === 'SonarCloud Code Analysis');
const evidence = { sha, digest, status: sonar?.conclusion ?? 'pending', url: sonar?.html_url };
writeFileSync(join(dir, 'sonar.json'), JSON.stringify(evidence, null, 2));
console.log(evidence);
if (evidence.status !== 'success') process.exitCode = 1;
