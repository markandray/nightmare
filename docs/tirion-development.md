# How Tirion contributed to Nightmare

Tirion generated TypeScript drafts in separate coding sessions. Codex assisted with integration, revisions and testing. The excerpts below come from saved drafts. The discovery and quality excerpts appear verbatim in their linked commits. The decision and morning report excerpts show the drafts before integration and formatting. Session completion lines omit private session identifiers. The digests identify the full local drafts, not the edited files. These records document specific contributions and do not measure share of authorship.

## From morning report to Omega replay

For the new handoff, Codex used [the project's Tirion wrapper](../src/tirion.ts) once in manual mode. The wrapper adds a no-tools instruction. Here is the task passed to it.

> Write only TypeScript source without fences. Implement export function replayCommand(scenario: unknown, seed: unknown): string | undefined for Nightmare morning reports. Return exactly npm run investigate -- SCENARIO SEED 0 only for strict string duplicate, stock or recovery and a numeric unsigned 32 bit integer, otherwise undefined. Add concise English export const replayAdvice explaining fresh Omega run on current checkout, zero repair requests, historical outcome unchanged and inspect runner logs if control fails again. No imports. Under 165 tokens.

The [complete response](../src/replay-command.ts) was used byte for byte. Codex wired it into [HTML](../src/brief.ts) and [Markdown](../src/morning.ts), shared the prioritization logic and added [regression tests](../test/brief.test.ts).

Response SHA-256 `84fa39357436e775653adc001af3add76517c7f4018d8758ce08b0186777d5a7`

### Fresh verification on 20 December 2026

From the repository root after setup, run

```sh
npm run investigate -- stock 487938896 0
```

Omega ran this seed on revision [8299ec5](https://github.com/markandray/nightmare/commit/8299ec5) at 00:59 UTC. The existing stock candidate passed 62 discovery checks and 30 verification checks. The SonarQube gate was OK and the analyzed revision and bytes matched. No repair request was made. The candidate was eligible for human review. [Original batch 4,114](../evidence/incident) remains incomplete. A new investigation cannot reproduce the original machine timing or explain why the control stopped.

[Read the recorded quality decision](omega-replay-quality.json) for this separate probe.

## Earlier coding sessions

### Seeded workload generation

[Compare with src/discovery.ts at 73facd9](https://github.com/markandray/nightmare/blob/73facd9/src/discovery.ts) · Draft lines 26–35

```ts
  let state = seed;
  const random = (n: number) => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 0x100000000) * n);
  };
  const batch: Trace[] = [];
  const keys = new Set<string>();

```

> tirion: completed in 29s, no tool calls, gpt-6.3-astra, 13,933 input and 1,128 output tokens, $0.07

Draft SHA-256 `0cb8ae605912bdb6f52cf7fcc8951f72afc2718958f2ec3d9369469b9788ad2a`

### Choosing whether to request a repair

[Compare with src/decision.ts at 73facd9](https://github.com/markandray/nightmare/blob/73facd9/src/decision.ts) · Draft lines 13–21

```ts
  const findings = gate?.matched && gate.sha === gate.analyzed &&
    (gate.gate === 'OK' || gate.gate === 'ERROR')
    ? gate.issues
      .filter(issue => issue.component === `markandray_nightmare:examples/${gate.file}`)
      .slice(0, 3)
    : [];

  const hasFailure = failed !== undefined;
  if (!findings.length && !hasFailure) return null;
```

> tirion: completed in 22s, no tool calls, gpt-6.3-astra, 13,426 input and 557 output tokens, $0.09

Draft SHA-256 `713f2dd63e3a1b07d16af957ff45d18adbdcd6c18793aba4f6111e7ea4db4ca9`

### Representing SonarQube findings

[Compare with src/quality.ts at 73facd9](https://github.com/markandray/nightmare/blob/73facd9/src/quality.ts) · Draft lines 3–12

```ts
export type Issue = {
  key: string;
  component: string;
  line?: number;
  rule: string;
  severity: string;
  message: string;
  type: string;
};

```

> tirion: completed in 42s, no tool calls, gpt-6.3-astra, 14,869 input and 1,936 output tokens, $0.10

Draft SHA-256 `8d2f4ded23065a3fa0a1564950710ae543bcdc123bf68347d0877eddb617ce04`

### Summarizing the shift

[Compare with src/morning.ts at 9147a64](https://github.com/markandray/nightmare/blob/9147a64/src/morning.ts) · Draft lines 1–7

```ts
export type Summary = {
  run: string; scenario: string; started: number; ended: number; activeMs?: number;
  passed: boolean; ready?: boolean; decision: string; unique?: number; novel?: number;
  failures?: number; newFailures?: number; cause?: string; reduction?: string;
  calls?: number; replies?: number; verified?: number; gate?: string; issues?: string[];
  docker?: number; seed?: number; focus?: boolean;
};
```

> tirion: completed in 48s, no tool calls, gpt-6.3-astra, 14,903 input and 1,931 output tokens, $0.10

Draft SHA-256 `c0aadf828e48b646c3fa4420693ceec054c01463c0e7bd731b1d6d8e632e0896`

## Verify locally

Run `node --test test/discovery.test.ts test/adaptive.test.ts test/brief.test.ts` to check workload generation, quality decisions and reports. Set `NIGHTMARE_DOCKER_TEST=1` with Docker running to include container checks. Run `shasum -a 256 src/replay-command.ts` to compare the current helper with the archived response. Later edits may change this digest.
