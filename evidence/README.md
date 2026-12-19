# Nightmare | Evidence guide

[Official run summary](night01/README.md) · [Repair video](repair/Nightmare-Tirion.mp4) · [Recovery video](recovery/Nightmare-recovery.mp4)

All times are UTC. The two videos are edited replays of recorded events from separate demonstrations. Only the **night01** directory represents the official six-hour run. The recordings, incident replay and trial do not contribute to its totals.

## Verify offline

From the directory containing this guide, run the following with Python 3.9 or later. The verifier reads local files and requires no accounts, containers or model calls.

```sh
python3 verify.py
```

The verifier checks the package manifest and the original export checksums, then recomputes batch and trial results. Checksums establish consistency with the supplied manifests. They cannot independently prove who operated the machine or whether it was unattended.

## Official run

[Timestamped Omega ledger](night01/batches.jsonl) · [Tested revision](https://github.com/markandray/nightmare/commit/1e3e62c3575ff96cfc3adda147c3055242d4eb9f)

From 17:21:57.024 to 23:21:59.829 on December 18, 2026, the scheduler recorded 21,383.439 active seconds, 219.321 seconds of idle time including bookkeeping, and 0.045 seconds unaccounted for. It stopped at the deadline. The command used a fresh ID and a two-request ceiling.

```sh
NIGHTMARE_GH=1 caffeinate -i npm run overnight -- night01 --duration 21600 --calls 2 --export
```

The ledger contains 6,229 sequential batches, 18,685 Docker launches and 193,068 verification checks. Across 6,228 locally passing batches, the candidates saw 398,592 unique generated inputs and no failing observations. Those batches recorded OK gate snapshots. Snapshots can be reused, so this count does not represent distinct SonarQube scans. No overnight repair was requested or verified.

## Batch 4114

Line 4,115 of the ledger records stock seed 487938896. The control began at 21:05:21.917. The local checkpoint reported “Docker verification unavailable” at 21:05:36.928. The 15.011-second interval suggests the verifier's 15-second timeout. The underlying Docker error was lost, so the cause remains uncertain. No candidate checks ran and the gate was unknown. Batch 4115 passed. The scheduler returned 1 after export because it retained this failure.

[Separate diagnostic replay](incident/replay4114.json) · The deliberately faulty control failed 56 of 62 checks as expected. The stock candidate passed 62/62 discovery and 30/30 verification checks. Both suites include the same 14 fixed checks plus 48 discovery or 16 holdout inputs.

## Tirion repair

[Omega events](repair/activity.jsonl) · [Reduced input](repair/reduction.json) · [Before](repair/attempt-1.ts.txt) · [After](repair/attempt-2.ts.txt)

On December 19 at 00:37 UTC, trial **repairfilm01** injected a duplicate-payment defect in memory using seed 421. The handler skipped duplicate detection after four orders. Omega observed [23 failures in 62 checks](repair/checks-1.json) and reduced the case to five deliveries. The second delivery and the fifth use the same ID.

```diff
- if (cart.orders.length < 4 && cart.orders.includes(paymentId)) return;
+ if (cart.orders.includes(paymentId)) return;
```

One live Tirion request produced the correction. The [repair suite](repair/checks-2.json) passed 63/63 including the reduced case. [Final verification](repair/verification.json) passed 30/30 including 16 holdouts. The [quality snapshot](repair/quality.json) covered different bytes. The local patch remains ineligible for review. No code was merged.

## Checkpoint recovery

[Recorded events](recovery/events.jsonl) show one baseline and one reference execution. The runner was interrupted after persisting the baseline, then restarted with the same ID. The handwritten reference created one order instead of three. This demonstrates recovery at a saved boundary.
