export function stopReason(
  rows: readonly {
    passed: boolean;
    decision: string;
    unique?: number;
    novel?: number;
    failures?: number;
  }[],
  batches: number,
  freeBytes: number,
): string | undefined {
  if (rows.length >= batches) return 'Batch budget reached';

  const recent = rows.slice(-6);

  if (
    recent.length >= 3 &&
    recent.slice(-3).every((row) => row.decision === 'Execution failed')
  ) {
    return 'Repeated execution failures';
  }

  if (
    recent.length === 6 &&
    recent.every(
      (row) =>
        row.passed &&
        row.unique === 0 &&
        (row.novel ?? 0) === 0 &&
        (row.failures ?? 0) === 0,
    )
  ) {
    return 'No new inputs in six investigations';
  }

  if (freeBytes < 2 * 1024 ** 3) return 'Low disk space';

  return undefined;
}

export const defaultBatches = 43_200;
export const maxBatches = 86_400;
export const defaultSeconds = 6 * 60 * 60;
