const steps = new Set([
  'docker',
  'tirion',
  'observed',
  'candidate',
  'readiness',
]);
for (const stage of [
  'architecture',
  'experiment',
  'repair',
  'verification',
  'workload',
  'control',
  'checks-1',
  'checks-2',
  'quality',
  'reduction',
]) {
  steps.add(stage + '.started');
  steps.add(stage + '.saved');
}

function parseLine(line: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(line);
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
  } catch {
    throw new Error('Malformed evidence line');
  }
  throw new Error('Invalid data');
}

export function cleanEvent(
  line: string,
): { time: string; step: string } | null {
  const { time, step } = parseLine(line);
  if (typeof step !== 'string') throw new Error('Invalid data');
  if (!steps.has(step)) return null;
  if (typeof time !== 'string' || !Number.isFinite(Date.parse(time))) {
    throw new Error('Invalid data');
  }
  return { time: new Date(time).toISOString(), step };
}

const allowedNext = new Set([
  'inspect',
  'planner',
  'experiment',
  'detective',
  'repair',
  'verify',
  'reporter',
  'report',
  'final',
]);

export function cleanCheckpoint(line: string): {
  superstep: number;
  next: string[];
} {
  const { superstep, next } = parseLine(line);
  if (
    typeof superstep !== 'number' ||
    !Number.isSafeInteger(superstep) ||
    superstep < 0 ||
    !Array.isArray(next)
  ) {
    throw new Error('Invalid data');
  }
  return {
    superstep,
    next: next.filter(
      (item): item is string =>
        typeof item === 'string' && allowedNext.has(item),
    ),
  };
}
