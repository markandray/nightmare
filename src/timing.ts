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
