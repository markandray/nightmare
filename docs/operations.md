# Nightmare operations guide

[Overview](../README.md) · [Evidence export](evidence.md)

Nightmare replays failures in a disposable checkout simulation. The first experiment asks whether a payment notification delivered three times creates exactly one order and removes exactly one item from inventory.

## Run locally

Use Node.js 24 and npm. Run `npm ci` and `npm test`. The experiment needs no credentials and never contacts a payment service.

| Handler | Orders | Stock left from 10 | Result |
| --- | ---: | ---: | --- |
| Baseline | 3 | 7 | Duplicate fulfillment |
| Reference | 1 | 9 | Pass |

Both handlers are explicit test fixtures. The reference illustrates the expected behavior. The autonomous crew below generates a separate repair.

## Development

Built for WeMakeDevs Night Shift with Tirion as the primary coding agent. Tirion wrote the seeded generator, SonarQube client and repair decision helpers. Codex assisted with planning, setup, code changes, integration and verification. Omega packages are pinned to 1.4.1. The local Omega CLI compatibility patch is separate from these dependencies.

## Checkpoint recovery

Run `npm run shift -- demo` to compare both fixtures. Omega saves checkpoints and timestamped events under `runs/demo/`. Use a new ID for a fresh run.

To test recovery, run `NIGHTMARE_PAUSE=1 node src/shift.ts demo2`. When the reference step pauses, interrupt with Ctrl+C and restart with `node src/shift.ts demo2`. Check that `runs/demo2/events.jsonl` contains one baseline and one reference result. The automated test uses SIGKILL. Recovery covers completed steps. An interrupted tool may execute again before its checkpoint is saved.

### Recovering a Tirion request

Resume with the original run ID, scenario and code revision. Use one worker per run. Keep the entire run directory together, including the Omega file journal and its sidecars. A completed run returns immediately. If a checkpoint lags the tool journal, Omega reuses the completed tool output. Interrupted local checks can retry.

Each new model call gets an exclusive request file under the crew run before dispatch. The live crew separates roles and repair attempts. Each scheduled investigation has one repair slot. A complete response is saved with the prompt and response hashes. Restarting reuses it without spending another reservation. Deferred requests stay deferred.

If a request is still marked started, the worker cannot tell whether Tirion received it. It stops that investigation without resending. The scheduler may continue other batches. Inspect the original Tirion session and the affected run before deciding whether to start a new run. Preserve the receipt. A new ID creates a separate budget and may incur another charge. Corrupt receipts and changed prompts also block reuse.

This protection applies to new calls on local disk and process interruptions. It cannot resolve calls made before journaling was enabled, guarantee provider-side execution, or recover deleted files. Keep journals and model responses private. They add storage beyond the earlier endurance measurements.

Run `node --test test/durability.test.ts` to exercise process termination, response reuse, deferred budgets and journal replay using local model stand-ins.


## Run the autonomous crew

Install Node 24, Docker, and the authenticated Tirion CLI on your PATH. Pull `node:24-alpine`, then run:

```sh
npm ci
npm test
npm run night -- first
```

Omega coordinates three agents through a Tirion model adapter. A planner selects the delivery count, a detective reads the actual cart state, and a reporter summarizes independent checks. A separate headless Tirion call generates a standalone TypeScript candidate from the failing handler. A second attempt can use verification feedback. Model calls consume your configured allowance.

The host compares orders and stock across 14 cases for duplicate payments or stock overselling and 17 for interrupted checkout recovery. Candidate code runs in a resource-limited, read-only container without network access or host mounts. The verifier retests the accepted candidate. No run pushes or merges changes.

Read `runs/crew/first/morning.md`, `activity.jsonl`, `diagnosis.txt` and `verification.json`. Restart with the same ID and unchanged checkout to resume. Use one process per ID. Completed steps and saved model replies are reused. A call interrupted before persistence can run again. Use a fresh ID after changing source.

The reviewed sample in `examples/payment-candidate.ts` came from live01. To check a reviewed candidate, include its exact bytes at that path in a review branch, then run `npm run review -- live01 FULL_COMMIT_SHA` using the public GitHub API. This records the SonarCloud check for the matching commit in sonar.json. Missing or failed checks block review. A commit check does not prove production correctness. The sample only models serial, in-memory payments.

## Mission Control

With Docker running, Tirion authenticated and the Node 24 Alpine image pulled, use `npm run dashboard` and open http://127.0.0.1:4317. The server listens only on this computer. Stop it with Ctrl+C after active work completes.

- Choose **Duplicate payment** to retry a single payment or **Stock oversell** to send distinct checkouts to a cart with three units. The fourth checkout exposes the stock bug. Select a saved run to inspect its scenario independently of the next shift picker.
- For the same stock experiment from a terminal, run `npm run night -- stock01 stock`. Use the same ID and scenario to resume. Older runs default to duplicate payments. Use `npm run review -- stock01 FULL_COMMIT_SHA` if the verified repair matches `examples/stock-candidate.ts` at that commit.
- **Start shift** launches a real Omega crew with a new run ID. It uses the configured Tirion model allowance. One dashboard-started shift runs at a time.
- **Live activity** reads timestamped events from `runs/crew` via server-sent events, including shifts started from the CLI.
- **Failure replay** starts from saved observations. Replay reruns the original and verified candidate in isolated containers and animates the measured outcomes. Each frame represents a fresh cart receiving that many attempts. Changing playback speed does not change the experiment.
- **Run history** and **Morning report** read local artifacts. A successful local replay does not imply that a commit has passed SonarQube.

Keep the dashboard local. It can run the configured model and Docker workloads. Raw run folders stay local. Inspect filtered bundles before sharing.

### Interrupted checkout recovery

Select **Checkout recovery** and start one shift, or run `npm run night -- recovery01 recovery`. Reuse the same ID and scenario to resume. The first attempt stops after reserving a unit. The simulator serializes the cart to JSON and restores it before retrying. This models a restart at a known boundary, without a database or an actual process crash.

In Mission Control, reset the replay to see one pending reservation. On step two both carts have one order, but the broken cart has eight units left. The repair reuses the reservation and leaves nine. Later retries should leave both counts unchanged. The 17 checks include repeated interruptions and interleaved checkouts.

The Tirion repair from recovery01 is saved in `examples/recovery-candidate.ts`. Run `NIGHTMARE_DOCKER_TEST=1 npm test` or replay a completed shift to verify without model calls. Use `npm run review -- recovery01 FULL_COMMIT_SHA` for the matching GitHub check.

### Investigate a seeded workload

From a Git checkout on macOS or Linux with Docker ready and Git at `/usr/bin/git`, run `npm run investigate -- recovery 421 0`. This starts one immediate Omega investigation with a generated ID. Supply a scenario (duplicate, stock or recovery), a 32-bit unsigned decimal seed and an optional Tirion budget (0 by default, 1 for one repair). Public GitHub and SonarQube Cloud reads are required for review readiness. A blocked review returns a nonzero exit code even if Docker passes.

1. Omega persists 64 reproducible traces per batch. The generator varies retry bursts, interleaving, inventory boundaries, interruption positions and case-sensitive or Unicode IDs. Each trace has a SHA-256 key covering the scenario, ordered IDs and interruptions. Different keys can still exercise equivalent behavior.
2. The host computes expected cart state independently. The faulty control and candidate face 48 discovery traces alongside the fixed regression suite. Docker observations include expected and actual states. The final candidate must pass the discovery checks and a separate Docker run with the regression suite and 16 unseen holdouts. A holdout failure blocks the candidate for follow-up.
3. Omega reads open findings from SonarQube Cloud for `markandray_nightmare` on `main`. It ranks severity, type and issue key, checks the analyzed revision against Git HEAD and the GitHub main head, and hashes the corresponding GitHub example. The integration targets this repository and its main branch. Forks can still run local checks.
4. An observed candidate failure or a matching candidate finding can trigger one bounded Tirion repair. The prompt contains up to three scoped findings and one short failing case. Unrelated findings block readiness and stay in the report for human review. Missing observations or an API outage alone never trigger a model request.
5. Local verification and review readiness are separate. Readiness requires a matching gate of OK, zero open issues and exact candidate bytes. A changed repair remains local and blocked until its exact bytes are reviewed on a new analyzed commit. Run a fresh investigation against that commit. This workflow has no push, merge or branch protection permissions built into it.

Inspect the printed `runs/crew/probe-<UUID>/` directory. The workload, control, checks-1, optional checks-2, verification and quality JSON files preserve the inputs, observations and point-in-time review. Replay a standalone batch by using the same seed, scenario, code and candidate. For a scheduled batch the saved workload is authoritative because earlier keys are excluded. Model replies and remote checks may change. The dashboard's animated replay covers the fixed suite.

### Verify an open pull request

Check out the head commit of a trusted branch in markandray/nightmare targeting main. With Docker running, replace 27 with the actual PR number and run:

```sh
npm run investigate -- duplicate 421 0 --pr 27
```

Repeat with stock and recovery for all three scenarios. The zero budget disables repair calls. Omit the PR flag for main. Each command starts a fresh Omega probe and writes its own quality.json. Use NIGHTMARE_GH=1 for authenticated GitHub reads.

Omega checks SonarQube's PR analysis twice around the candidate and issue reads. It checks the open PR head against local HEAD, the candidate hash against GitHub, and replay and SonarCloud Code Analysis against their GitHub app IDs. Pending analysis, changed code, findings or unavailable checks block readiness. Rerun with the latest commit after checks complete. A draft can be evaluated but cannot merge until marked ready.

The main branch ruleset requires an up-to-date PR and both app checks. It blocks deletion and force pushes. No approving review count is required for this solo project. GitHub controls merges. The local Omega decision is advisory and does not push or merge code.

### Overnight scheduler

Run `npm run overnight -- night01` with Docker ready and the computer awake. On macOS, `caffeinate -i npm run overnight -- night01` prevents idle sleep while the command runs. Keep the lid open. The default starts the next batch immediately after the previous one. It stops at the six-hour deadline, the batch budget (default 43,200, maximum 86,400), three consecutive execution errors, less than 2 GiB free on the evidence volume, or six successful batches with no fresh inputs, coverage gains or failures. An in-flight batch can finish after the deadline. One Omega workflow runs at a time with serial one-CPU Docker checks and two Tirion requests by default. Gate snapshots are reused for up to ten minutes per commit, file and candidate hash. Check the live gate before approving a repair.

Omega favors new feature combinations, retry sequences and recently failing scenarios while revisiting neglected scenarios. It shrinks a generated failure in up to four batched Docker rounds, rechecks the reduced input on a repair and explores neighboring sequences next time. The report counts unique generated input keys separately from feature gains and distinguishes failing inputs from distinct defects. Active time measures investigation wall time including external calls. Idle time includes bookkeeping. Interrupted work and restart gaps are unknown.

For a short zero-call check use `npm run overnight -- quick01 --duration 60 --batches 3 --calls 0`. To exercise the real repair path use a fresh ID with `npm run overnight -- demo01 --trial --duration 150 --batches 2 --calls 1 --seed 421`. This explicitly labeled trial injects a four-order deduplication defect in memory only and permits one real Tirion request. The optional `--interval` selects legacy fixed scheduling. Duration and interval are seconds. Allowed ranges are 1–86400, 5–86400 and 0–20 calls respectively. The limit covers scheduler requests, not exact tokens or separate manual shifts.

Omega uses local planning, diagnosis and reporting for scheduled runs. Each slot replays the faulty control and the last passing repair (initially the example from Tirion) in Docker. New schedules use the same discovery and gate checks as a single investigation. Use `--seed 421` to set the base seed or let the schedule ID choose it. Each slot adds its index modulo 2³² and excludes previously generated trace keys in that schedule. Resume on the same revision. Omega caches completed stages and the scheduler reserves each repair request key at most once. A local candidate failure or a matching SonarQube finding can trigger a repair. The scheduler exit status tracks local work, so read each review decision separately. Request reservations persist before dispatch, including failed attempts. Infrastructure failures are logged and the next slot can proceed. Repairs remain local.

Ctrl+C pauses after the current slot. Resume with the same ID alone within the original window. The process does not restart itself after a reboot. Port 4318 on loopback prevents concurrent schedulers. Use a fresh ID for a new window. Mission Control shows saved schedules below the replay, including skipped slots, time spent in completed slots, request reservations and the consolidated report. Due times are projections from disk, not a scheduler heartbeat. A six-hour window includes idle intervals and does not establish six hours of continuous computation. Mission Control lists each run under `overnight-ID-index`. Its Start shift button runs a separate live crew outside this budget.

Read `runs/overnight/ID/morning.md` for the consolidated report and `state.json` for timestamps, hashes, request reservations and any pending slot. During an adaptive run keep both `state.json` and `tail.json`. Mission Control and resume combine the base snapshot with recent rows. Full snapshots are written every 128 batches and on a graceful pause or finish. Existing schedules retain their original limits. Each run links to its event log. A short trial does not establish six hours of autonomous operation.

Mission Control keeps manual runs and the latest 30 scheduled runs in the replay picker to limit live updates. Older evidence stays on disk. The batch limit is a ceiling. Check the recorded stop reason and elapsed time before claiming a full six-hour window. Passing local checks and qualifying for human review are tracked separately.

For sustained runs, anonymous GitHub API quota can run out. With GitHub CLI signed in, prefix the investigation or scheduler command with `NIGHTMARE_GH=1` to use authenticated read-only GitHub requests for the example and GitHub main head. The same hash and revision checks apply. A failed read blocks readiness. No token belongs in the run folder.


### Six-hour capacity planning

The 381-batch endurance trial took 901.14 seconds and used 72,232 KiB for crew artifacts plus 276 KiB for scheduler evidence. At that rate, plan for approximately 9,133 batches and 1.66 GiB of evidence over six hours. At 43,200 batches the same average would require about 7.84 GiB. These are estimates. Leave at least 12 GiB free for the default budget, plus room for Docker Desktop. The adaptive scheduler checks host free space before each adaptive batch and never deletes evidence. It does not monitor free space inside the Docker VM.

For an approved long run use a fresh ID, signed-in GitHub CLI, Docker Desktop, AC power and an awake Mac. Use `NIGHTMARE_GH=1` to avoid anonymous API quotas. The two-request default is a hard scheduler reservation limit. Use `--calls 0` to prohibit model requests. A simulated deadline or workload-generation benchmark does not replace a real unattended run.
