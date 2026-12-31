import type { AttemptRecord, CaseResult, Failure, Report, Scenario } from './types.ts';

const meaning: Record<Scenario, string> = {
  duplicate: 'the same request sent again later',
  concurrent: 'copies of a request sent at the same moment',
  interrupted: 'a failure partway through, then a retry',
};

function describe({ label, accepted, orderId, detail, stopAt, interrupted }: AttemptRecord) {
  const parts = [accepted ? 'accepted' : 'not accepted'];
  if (orderId) parts.push(`order ${orderId}`);
  if (stopAt) parts.push(interrupted ? `made to fail at ${stopAt}` : `finished before reaching ${stopAt}`);
  // The injected message would only repeat what the line already says.
  if (detail && !detail.startsWith('Interrupted by Nightmare')) parts.push(detail.replaceAll(/\s+/g, ' ').slice(0, 160));
  return `${label}  ${parts.join(', ')}`;
}

function attempts(result: CaseResult) {
  let number = 0;
  return result.attempts.flatMap((group) => {
    const lines = group.map((item) => `${String(++number).padStart(4)}. ${describe(item)}`);
    if (group.length === 1) return lines;
    return [`      ${group.length} requests at the same moment:`, ...lines];
  });
}

function totals({ expected, actual }: CaseResult) {
  const rows = (['orders', 'charges', 'stock'] as const).filter((name) => expected[name] !== undefined);
  return [
    `  ${''.padEnd(10)}${'expected'.padEnd(10)}actual`,
    ...rows.map((name) => `  ${name.padEnd(10)}${String(expected[name]).padEnd(10)}${actual[name]}`),
  ];
}

/** One replayed sequence in plain text. */
export function formatCase(result: CaseResult) {
  const verdict = result.passed ? 'PASSED' : 'FAILED';
  const reasons = result.problems.map((problem) => `  ${problem.message}`);
  return [`${verdict}  ${result.sequence}`, ...reasons, '', ...attempts(result), '', ...totals(result)].join('\n');
}

function formatFailure(failure: Failure, adapter: string) {
  const reduced = failure.original === failure.sequence ? '' : `Reduced from "${failure.original}". `;
  const often = `Failed ${failure.reproduced} of ${failure.replays} times when run again.`;
  const timing = failure.reproduced < failure.replays ? ' It depends on timing, so replay it a few times.' : '';
  const stuck = failure.problems.some((problem) => problem.kind === 'never-accepted') && !failure.actual.orders;
  return [
    `FAILED  ${failure.scenario}: ${meaning[failure.scenario]}`,
    ...failure.problems.map((problem) => `  ${problem.message}`),
    ...(stuck ? ['  If your app repeats stored failures on purpose, set keepsFailures: true in the adapter'] : []),
    '',
    ...attempts(failure),
    '',
    ...totals(failure),
    '',
    `  ${reduced}${often}${timing}`,
    ...(failure.alsoIn.length ? [`  The ${failure.alsoIn.join(' and ')} failures reduce to this same sequence.`] : []),
    '  Run it again:',
    `    npx --no nightmare-checkout replay ${adapter} "${failure.sequence}"`,
  ].join('\n');
}

/** The full report in plain text. */
export function formatReport(report: Report, adapter = 'checkout.nightmare.ts') {
  const rows = report.scenarios.map(({ name, passed, total, skipped }) =>
    skipped
      ? `  ${name.padEnd(13)}not tested: ${skipped}`
      : `  ${name.padEnd(13)}${`${passed}/${total} passed`.padEnd(16)}${meaning[name]}`,
  );
  const skipped = report.scenarios.some((scenario) => scenario.skipped);
  let verdict = 'FAILED  Retrying a checkout can go wrong. The smallest cases are above.';
  if (report.passed) verdict = `PASSED  No repeated checkout went wrong in these cases${skipped ? '. Some scenarios were not tested' : ''}.`;
  return [
    `Checkout retry test · seed ${report.seed}`,
    '',
    ...rows,
    '',
    ...report.failures.flatMap((failure) => [formatFailure(failure, adapter), '']),
    verdict,
  ].join('\n');
}
