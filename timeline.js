export function buckets(rows, start, end) {
  const bins = Array.from({ length: 72 }, () => ({ count: 0, failed: null }));
  for (const row of rows) {
    const t = Date.parse(row.start);
    if (!Number.isFinite(t)) continue;
    const i = Math.max(0, Math.min(71, Math.floor((t - start) * 72 / (end - start || 1))));
    const bin = bins[i];
    bin.count++;
    if (!row.localPass && bin.failed === null) bin.failed = row;
  }
  return bins;
}

export function ledger(text, summary) {
  const window = /UTC window from (\S+) to (\S+)\. Stop/.exec(summary);
  const start = Date.parse(window?.[1]);
  const end = Date.parse(window?.[2]);
  const rows = text.trim().split('\n').map(line => JSON.parse(line));
  if (!(end > start) || rows.length !== 6229 ||
      rows.some((row, i) => row.index !== i || !Number.isFinite(Date.parse(row.start)))) {
    throw new Error('Incomplete night01 export');
  }
  return { rows, start, end };
}
