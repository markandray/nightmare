export function recentRuns(
  entries: { name: string; mtimeMs: number }[],
  limit = 30,
): string[] {
  let overnightCount = 0;

  return [...entries]
    .sort((a, b) => b.mtimeMs - a.mtimeMs || a.name.localeCompare(b.name))
    .filter(
      ({ name }) => !name.startsWith('overnight-') || ++overnightCount <= limit,
    )
    .map(({ name }) => name);
}
