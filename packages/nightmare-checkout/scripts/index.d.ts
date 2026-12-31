import type { CaseResult, CheckoutAdapter, Options, Report } from './types.js';

export type * from './types.js';

/** The app or adapter could not be tested. This is not a verdict on the checkout. */
export declare class AdapterError extends Error {}

/** Repeats checkout requests in many ways and reports the smallest sequence that goes wrong. */
export declare function testCheckout(adapter: CheckoutAdapter, options?: Options): Promise<Report>;

/** Runs one sequence from a report, such as "A A" or "(A A)". */
export declare function replayCheckout(
  adapter: CheckoutAdapter,
  sequence: string,
  options?: Pick<Options, 'timeout'>,
): Promise<CaseResult>;

/** For test runners: throws with the readable report when a retry goes wrong. */
export declare function assertRetrySafe(adapter: CheckoutAdapter, options?: Options): Promise<Report>;

/** The full report in plain text. */
export declare function formatReport(report: Report, adapter?: string): string;

/** One replayed sequence in plain text. */
export declare function formatCase(result: CaseResult): string;
