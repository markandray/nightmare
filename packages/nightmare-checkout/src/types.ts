/** One delivery of a checkout request. Every delivery of the same checkout has the same key. */
export type Attempt = {
  /** Stable UUID for this checkout. Send it as the idempotency key. */
  key: string;
  /** Aborted when the attempt exceeds the time limit. Pass it to fetch. */
  signal: AbortSignal;
};

export type CheckoutResult = {
  /** True when the app says the order went through. */
  accepted: boolean;
  /** The order ID the customer would see. Repeats must return the same one. */
  orderId?: string;
  /** Shown in failure reports, for example an HTTP status. */
  detail?: string;
};

export type Observation = {
  /** The checkout key of every stored order, one entry per order. */
  orders: string[];
  /** The checkout key of every payment taken, one entry per charge. */
  charges?: string[];
  /** Units left of one product. Each checkout must buy one unit. */
  stock?: number;
};

export type Faults = {
  /**
   * Marks a point where a real checkout could fail, such as a payment call.
   * Nightmare makes it throw during interrupted scenarios. Otherwise it does nothing.
   */
  step(name: string): void;
};

/** Connects Nightmare to your application. */
export type CheckoutAdapter<App = any> = {
  /** Start with no orders. Runs before every test case. */
  setup(faults: Faults): App | Promise<App>;
  /** Send one checkout request. A thrown error counts as a failed attempt. */
  checkout(app: App, attempt: Attempt): CheckoutResult | Promise<CheckoutResult>;
  /** Read what the app stored. */
  inspect(app: App): Observation | Promise<Observation>;
  /**
   * Set to true if your app deliberately repeats a stored failure for the same key, so customers
   * must start a new checkout after an error. A failed checkout must then leave nothing behind.
   */
  keepsFailures?: boolean;
  /** Close servers and connections. */
  teardown?(app: App): void | Promise<void>;
};

export type Scenario = 'duplicate' | 'concurrent' | 'interrupted';

export type Options = {
  /** Unsigned 32-bit integer. The same seed generates the same cases. Default 421. */
  seed?: number;
  /** Total cases, shared between the scenarios. Default 60. */
  cases?: number;
  scenarios?: Scenario[];
  /** Time limit for one attempt in milliseconds. Default 5000. */
  timeout?: number;
};

export type ProblemKind =
  | 'duplicate-order'
  | 'duplicate-charge'
  | 'missing-order'
  | 'missing-charge'
  | 'charge-without-order'
  | 'never-accepted'
  | 'different-order-id'
  | 'stock';

export type Problem = { kind: ProblemKind; message: string };

export type AttemptRecord = {
  label: string;
  accepted: boolean;
  orderId?: string;
  detail?: string;
  /** The step this attempt was told to fail at. */
  stopAt?: string;
  /** False when the app never reached that step. */
  interrupted?: boolean;
};

export type CaseResult = {
  sequence: string;
  passed: boolean;
  problems: Problem[];
  /** Attempts in order. Attempts in the same inner list were sent together. */
  attempts: AttemptRecord[][];
  expected: { orders: number; charges?: number; stock?: number };
  actual: { orders: number; charges?: number; stock?: number };
};

export type Failure = CaseResult & {
  scenario: Scenario;
  /** Other scenarios whose failures reduced to this same sequence. */
  alsoIn: Scenario[];
  /** The generated sequence before it was reduced. */
  original: string;
  /** How often the reduced sequence failed when run again. */
  reproduced: number;
  replays: number;
};

export type Report = {
  schemaVersion: 1;
  seed: number;
  passed: boolean;
  scenarios: { name: Scenario; passed: number; total: number; skipped?: string }[];
  /** The smallest failure found in each failing scenario, without repeats. */
  failures: Failure[];
};
