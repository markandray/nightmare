#!/usr/bin/env node
import { closeSync, constants, fstatSync, openSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { isAbsolute, join, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { checkCheckout } from './checkout-ci.ts';

const usage = 'nightmare-checkout verify <handler.ts> --scenario duplicate|stock|recovery [--seed 421] [--json]';
const { argv } = process;

// Only select existing entries below the caller's project. Never follow symlinks.
function readHandler(file: string) {
  if (isAbsolute(file) || !/\.[jt]s$/.test(file))
    throw Error('Use a relative .ts or .js handler path');
  const root = realpathSync(process.cwd());
  let path = root;
  for (const part of file.split(/[\\/]/)) {
    if (part === '.') continue;
    const entry = readdirSync(path, { withFileTypes: true }).find(item => item.name === part);
    if (!entry || entry.isSymbolicLink()) throw Error('Handler must be inside the project without symlinks');
    path = join(path, entry.name);
  }
  if (!realpathSync(path).startsWith(root + sep))
    throw Error('Handler outside project');
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || !info.size || info.size > 256 * 1024)
      throw Error('Expected a nonempty handler file up to 256 KiB');
    return readFileSync(fd, 'utf8');
  } finally {
    closeSync(fd);
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    args: argv.slice(2), allowPositionals: true,
    options: {
      scenario: { type: 'string' }, seed: { type: 'string', default: '421' },
      json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) return console.log(usage);
  const [command, file] = positionals;
  const { scenario, seed } = values;
  if (command !== 'verify' || positionals.length !== 2 ||
      (scenario !== 'duplicate' && scenario !== 'stock' && scenario !== 'recovery'))
    throw Error(usage);
  if (!/^\d{1,10}$/.test(seed) || Number(seed) > 0xffffffff)
    throw Error('Seed must be an integer from 0 to 4294967295');
  const result = await checkCheckout(readHandler(file), scenario, Number(seed));
  process.exitCode = result.passed ? 0 : 1;
  if (values.json) return console.log(JSON.stringify(result));
  console.log(`${scenario} · seed ${seed} · ${result.passedCount}/${result.total} passed · ${result.score}%`);
  for (const suite of result.suites) console.log(`${suite.name}: ${suite.passedCount}/${suite.total}`);
  if (!result.passed) console.log('Shortest failure:', JSON.stringify(result.failures[0]));
}

try {
  await main();
} catch (error) {
  process.exitCode = 2;
  const message = error instanceof Error ? error.message : 'Verification unavailable';
  if (argv.includes('--json')) console.log(JSON.stringify({ schemaVersion: 1, passed: false, error: message }));
  else console.error('Checkout verification unavailable:', JSON.stringify(message));
}
