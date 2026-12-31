import { testCheckout } from './engine.ts';
import { formatReport } from './report.ts';
import type { CheckoutAdapter, Options } from './types.ts';

export { AdapterError, replayCheckout, testCheckout } from './engine.ts';
export { formatCase, formatReport } from './report.ts';
export type * from './types.ts';

/** For test runners: throws with the readable report when a retry goes wrong. */
export async function assertRetrySafe(adapter: CheckoutAdapter, options: Options = {}) {
  const report = await testCheckout(adapter, options);
  if (!report.passed) throw new Error(formatReport(report));
  return report;
}
