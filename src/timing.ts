export function nextSlot(
  start: number,
  end: number,
  interval: number,
  now: number,
  last: number,
): { index: number; due: number } | null {
  if (now >= end) return null;

  const index = Math.max(last + 1, Math.floor((now - start) / interval));
  const due = start + index * interval;

  return due >= end ? null : { index, due };
}

export function summarize(
  s: {
    batches?: number;
    start: number;
    end: number;
    interval: number;
    used: number;
    limit: number;
    finished?: number;
    pending?: { index: number; run: string };
    rows: {
      index: number;
      passed?: boolean;
      started: number;
      ended: number;
      activeMs?: number;
    }[];
  },
  now: number,
) {
  const total =
    s.batches ?? Math.max(0, Math.ceil((s.end - s.start) / s.interval));
  const completed = s.rows.length;
  const closed = s.finished !== undefined || now >= s.end;
  const elapsed = Math.max(0, Math.floor((now - s.start) / s.interval));
  const next = Math.min(
    total,
    closed
      ? total
      : Math.max(
          elapsed,
          (s.rows.at(-1)?.index ?? -1) + 1,
          (s.pending?.index ?? -1) + 1,
        ),
  );

  return {
    total,
    completed,
    passed: s.rows.filter((r) => r.passed).length,
    skipped: s.batches
      ? 0
      : Math.max(0, next - completed - Number(!!s.pending)),
    nextDue:
      s.batches || s.pending || closed || next >= total
        ? null
        : s.start + next * s.interval,
    remainingMs: closed ? 0 : Math.max(0, s.end - now),
    activeMs: s.rows.reduce(
      (sum, r) => sum + (r.activeMs ?? r.ended - r.started),
      0,
    ),
  };
}
