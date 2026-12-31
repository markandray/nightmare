# Nightmare

**Catch checkout bugs overnight and replay the exact failure in the morning.**

[Explore Mission Control](https://markandray.github.io/nightmare/) · [Read the morning report](https://markandray.github.io/nightmare/morning.html) · [Watch the demo](https://youtu.be/bQActFBSXkw)

The public dashboard opens on batch #4114, the only incomplete investigation. Select **Next batch** to see how Omega continued. The dashboard is read-only and requires no installation or sign-in.

A customer retries a checkout after a restart. The order appears once, the confirmation looks right, and two units disappear from inventory. Nightmare makes that second debit visible by comparing the cart after each attempt with an independently computed result.

Built for [WeMakeDevs Night Shift](https://www.wemakedevs.org/hackathons/nightshift) using Tirion, Omega and SonarQube Cloud. MoonCart is a local checkout simulator. It processes no real payments.

[Quick start](#quick-start) · [Checkout CI](docs/checkout-ci.md) · [Architecture](#architecture) · [Operations](docs/operations.md) · [Evidence guide](docs/evidence.md) · [GitHub Actions](https://github.com/markandray/nightmare/actions) · [SonarQube Cloud](https://sonarcloud.io/dashboard?id=markandray_nightmare)

## Overnight results

**6 h 00 m 02.805 s · 6,228 of 6,229 batches passed locally · 398,592 unique inputs**

Omega ran MoonCart from December 18, 2026 at 17:21:57.024 UTC through 23:21:59.829 UTC on [revision 1e3e62c](https://github.com/markandray/nightmare/commit/1e3e62c). The scheduler reached its deadline. It spent 98.98% of wall time investigating and made zero live Tirion requests. It tested previously generated candidates throughout the run.

| Scenario | Batches | Local passes |
| --- | ---: | ---: |
| Duplicate payment | 2,076 | 2,076 |
| Stock oversell | 2,077 | 2,076 |
| Interrupted checkout | 2,076 | 2,076 |

**One incomplete batch.** Docker verification was unavailable during the control step of stock batch 4114. Omega continued with 4115. The scheduler returned exit code 1 after exporting evidence because one batch failed. The saved inputs passed a separate replay against the stock candidate. The original result stands.

[Evidence and verification](evidence/README.md) · [Overnight summary](evidence/night01/README.md) · [Batch 4114 investigation](evidence/README.md#batch-4114)

## Watch a repair

[Watch the 24-second Tirion repair](evidence/repair/Nightmare-Tirion.mp4) · [Compare the handlers](evidence/README.md#tirion-repair) · [Watch checkpoint recovery](evidence/recovery/Nightmare-recovery.mp4)

In a **separate intentional trial**, a payment retry created a fifth order after four distinct payments. Omega reduced nine deliveries to five and sent one request to Tirion. The patch removed the four-order limit on duplicate detection. Docker passed all 63 repair checks and 30 verification checks. Omega withheld review readiness because the SonarQube result covered different code.

## Explore the recorded shift

After installing dependencies, run `npm run dashboard` and open [Overnight results](http://127.0.0.1:4317/). The explorer reads the committed Omega ledger locally. No Docker, model calls or fresh overnight run are needed to inspect the recording.

- Start at **#4114**, open the Omega event log, then choose **Next batch** to see the independent pass at #4115.
- Filter by checkout scenario. Each bar counts batch starts in one of 72 equal time windows. Select a bar or use the left and right arrow keys. Enter a batch ID to jump across scenarios.
- Compare Tirion's before and after handlers in the separate trial. Switch to **Live workspace** for run history, local reports and interactive replays.

### Checkout Reliability Scorecard

Open [Reliability scorecard](http://127.0.0.1:4317/scorecard) in Mission Control. The intentionally faulty handler passed all 14 fixed checks but only 25 of 48 generated discovery cases. After Tirion's repair the same 48 cases passed, with 122 excess orders reduced to zero across the simulated carts. The 16 independent holdouts also passed.

The separate night01 comparison covers 298,944 generated discovery inputs. Each pairs a deliberately broken control with a previously saved candidate. Neither the repeated fixed suite nor the 99,648 unpaired holdouts enter this comparison. Batch 4114 returned no candidate checks. These are targeted simulations, not production failure rates or overnight fixes.

[Aggregate measurements](docs/checkout-scores.json) include the ledger digest. Run `node --test test/scorecard.test.ts` to recompute the repair comparison and check the overnight denominators. The public ledger omits raw carts. With the original local `runs/crew/overnight-night01-*` artifacts, `node src/score-night.ts` reproduces the full JSON on stdout. It checks seeds, candidate hashes, input identity, expected carts and verdicts before counting positive differences per cart.

### Morning report

Open the [night01 morning report](https://markandray.github.io/nightmare/morning.html) or [download the one-page PDF](https://markandray.github.io/nightmare/report.pdf). The report distinguishes an interrupted investigation from failed checkout observations and labels the later diagnostic replay separately.

Omega writes `morning.html` beside `morning.md` when a new adaptive schedule finishes. In Live workspace, select a finished adaptive schedule and choose **Open morning report**. Generation uses the saved rows with no additional model requests. The first action prioritizes failed batches, blocked reviews, failing inputs and verified repairs in that order. See the detailed Markdown report for the full action list. Existing run artifacts stay unchanged.

**Replay batch 4,114** after completing setup. Select the command in the report and run it from the repository root.

```sh
npm run investigate -- stock 487938896 0
```

Omega creates a new directory under `runs/crew/probe-*`. The final zero disables repair requests. The command uses the current checkout and live quality checks. A nonzero exit can mean review is blocked even when local checks pass. Inspect `quality.json` and `verification.json` in the new directory. The original control interruption remains unexplained.

## Quick start

Use Node.js 24 and npm on macOS or Linux. The first demo runs without Docker, network access after installation, or model credentials.

```sh
git clone https://github.com/markandray/nightmare.git
cd nightmare
npm ci
npm run shift -- first-demo
```

Open `runs/first-demo/events.jsonl`. Three deliveries of one payment create three orders in the broken cart and one in the reference cart. The reference is a handwritten fixture. A live crew can generate a new candidate independently.

### See the agents work

With Docker running, pull the test image and run a short adaptive schedule. This example allows **zero model requests**. It rechecks saved Tirion candidates and reads public GitHub and SonarQube evidence. Use a new schedule ID each time.

```sh
docker pull node:24-alpine
npm run overnight -- quick01 --duration 60 --batches 3 --calls 0 --export
npm run dashboard
```

Open [Mission Control](http://127.0.0.1:4317). Select a completed run and press **Replay** to run both handlers again. Reset to the first step, then watch where the inventory counts diverge. The animated replay uses the fixed cases. Generated workloads are recorded separately.

**Start shift** launches a live crew using your authenticated Tirion CLI and its model allowance. This is separate from the scheduler budget. For example, `npm run night -- live-checkout recovery` launches a planner, detective, repair attempt and reporter. [Setup, limits and recovery instructions](docs/operations.md)

## Three failures to reproduce

| Scenario | Trigger | Broken behavior | Expected outcome |
| --- | --- | --- | --- |
| Duplicate payment | Deliver one payment ten times | Ten orders consume ten units | One order, nine units left |
| Stock oversell | Four customers compete for three units in sequence | Four orders, stock reaches −1 | Three orders, zero units left |
| Checkout recovery | Interrupt after reservation and retry | One order consumes two units | One order consumes one unit |

Recovery restores a serialized cart at a known interruption point. This tests checkout logic in a serial simulation. The worker restart test below exercises a separate failure boundary.

## Checkout reliability in CI

With Node 24, Docker and dependencies installed, run a single deterministic check without a model account.

```sh
npm run checkout -- verify examples/payment-candidate.ts --scenario duplicate --seed 421
```

Use [the CLI or GitHub Action](docs/checkout-ci.md) to check your own standalone handler, save JSON failures and fail CI on a mismatch. Tirion wrote the scoring function. Omega coordinates the three Docker suites.

## Architecture

![Omega chooses checkout traces, Docker replays them, Tirion proposes a bounded repair, and Omega checks holdouts and SonarQube evidence before human review.](docs/architecture.svg)

1. **Select.** [Omega](src/crew.ts) checkpoints each workflow step. The [scheduler](src/overnight.ts) prioritizes fresh combinations and follows up on previous failures. Routine scheduled planning and reporting use local logic.
2. **Reproduce.** Each [seeded batch](src/discovery.ts) contains 48 discovery traces and 16 independent holdouts. The [Docker verifier](src/lab.ts) runs the faulty control and candidate with no network, no host mounts and bounded resources. The host computes expected results.
3. **Repair.** A failing candidate or matching SonarQube issue can trigger a [Tirion request](src/decision.ts). Omega can [reduce a trace](src/shrink.ts) and test neighboring inputs. The default scheduler reserves at most two requests across the whole window. Healthy runs may use none.
4. **Review.** Local verification and review readiness are separate. The [quality client](src/quality.ts) checks issue status, gate, GitHub main head, analyzed revision and candidate bytes. An unreviewed change stays blocked. The default gate uses the latest analysis ID on `main`. [Verify an open PR](docs/operations.md#verify-an-open-pull-request) with `--pr NUMBER`. GitHub requires an up-to-date PR, replay and SonarCloud Code Analysis before merging to main. Forks can run local checks. No workflow automatically merges a repair.
5. **Explain.** [Mission Control](public/app.js) streams events. The [morning report](src/morning.ts) separates observed failures, verified changes, outstanding risks and review actions. The [exporter](src/evidence.ts) prepares selected evidence for publication.

## Pull the plug

Use a fresh ID and run the following in a terminal.

```sh
NIGHTMARE_PAUSE=1 node src/shift.ts restart-demo
```

When the reference step pauses, press Ctrl+C. Restart using the same ID without the pause flag.

```sh
node src/shift.ts restart-demo
cat runs/restart-demo/events.jsonl
```

Expect one baseline and one reference result. Omega resumes from the saved checkpoint. Omega reuses journaled tool results. Interrupted local checks may run again. A saved Tirion response is reused, and an uncertain request stops for [manual review](docs/operations.md#recovering-a-tirion-request).

## Tests and evidence

- `npm test` runs the local suite. Docker-specific tests are opt-in.
- `NIGHTMARE_DOCKER_TEST=1 npm test` includes the isolated checkout replays.
- `npm run evidence -- quick01` exports a completed adaptive schedule if it was run without `--export`. [Inspect and verify the bundle](docs/evidence.md) before sharing it.
- Read the [operations guide](docs/operations.md) for the six-hour configuration, storage estimates, quotas, and resume behavior.

## Development credits

[Tirion development evidence](docs/tirion-development.md) includes session excerpts, source comparisons and an Omega replay.

Tirion was the primary coding agent for the seeded generator, quality integration, repair decisions and other components, including the evidence filters. Omega 1.4.1 orchestrates the workflows. Codex assisted with planning, implementation, integration, documentation and testing. After the hackathon, Claude wrote the fix that keeps Docker errors from failed batches and the [checkout retry package](packages/nightmare-checkout/README.md). SonarQube Cloud analyzes the repository. GitHub Actions runs the regression suite.

[MIT license](LICENSE)
