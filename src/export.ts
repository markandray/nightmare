import { exportEvidence } from './evidence.ts';

try {
  console.log(exportEvidence(process.argv[2]));
} catch (error) {
  console.error(
    error instanceof Error ? error.message : 'Evidence export failed',
  );
  process.exitCode = 1;
}
