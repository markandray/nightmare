import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FileOmegaDurableTaskJournalStore } from '@future-agi/omega-core';

export function toolJournal(dir: string) {
  return {
    store: new FileOmegaDurableTaskJournalStore(join(dir, 'omega-tools.json')),
    runId: 'nightmare',
  };
}

function digest(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

function readReceipt(file: string) {
  const prior = JSON.parse(readFileSync(file, 'utf8'));
  if (prior.status === 'deferred') return prior;
  if (prior.status !== 'complete' || typeof prior.answer !== 'string' ||
      digest(prior.answer) !== prior.answerHash)
    throw Error('Tirion outcome unknown. Inspect the original session before retrying. No request resent.');
  return prior;
}

// Stop before Omega advances a checkpoint or masks an uncertain call as a tool failure.
export function checkReceipts(dir: string) {
  for (const name of readdirSync(dir)) {
    if (/^request-[a-f0-9]{64}\.json$/.test(name)) readReceipt(join(dir, name));
  }
}

// One slot per logical call, independent of the workflow ID assigned on resume.
// Only the process that creates the claim may reserve budget and dispatch.
export async function guardedRequest(
  dir: string,
  slot: string,
  prompt: string,
  dispatch: () => Promise<string>,
  reserve: () => boolean = () => true,
): Promise<string | null> {
  const file = join(dir, 'request-' + digest(slot) + '.json');
  const request = { slot, promptHash: digest(prompt), started: new Date().toISOString() };
  if (existsSync(file)) {
    const prior = readReceipt(file);
    if (prior.slot !== slot || prior.promptHash !== request.promptHash)
      throw Error('Tirion request changed during recovery');
    if (prior.status === 'deferred') return null;
    return prior.answer as string;
  }
  writeFileSync(file, JSON.stringify({ ...request, status: 'started' }),
    { flag: 'wx', mode: 0o600, flush: true });
  const answer = reserve() ? await dispatch() : null;
  const result = answer === null ? { status: 'deferred' } :
    { status: 'complete', answer, answerHash: digest(answer) };
  writeFileSync(file + '.tmp', JSON.stringify({
    ...request, ...result, finished: new Date().toISOString(),
  }), { mode: 0o600, flush: true });
  renameSync(file + '.tmp', file);
  return answer;
}
