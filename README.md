# Nightmare

**Catch checkout bugs overnight and replay the exact failure in the morning.**

A customer retries a checkout after a restart. The order appears once, the confirmation looks right, and two units disappear from inventory. Nightmare makes that second debit visible by comparing the cart after each attempt with an independently computed result.

Built for [WeMakeDevs Night Shift](https://www.wemakedevs.org/hackathons/nightshift) using Tirion, Omega and SonarQube Cloud. MoonCart is a local checkout simulator. It processes no real payments.

[Quick start](#quick-start) · [Architecture](#architecture) · [Operations](docs/operations.md) · [Evidence guide](docs/evidence.md) · [GitHub Actions](https://github.com/markandray/nightmare/actions) · [SonarQube Cloud](https://sonarcloud.io/dashboard?id=markandray_nightmare)

## Quick start

Use Node.js 24 and npm on macOS or Linux. The first demo runs without Docker, network access after installation, or model credentials.

```sh
git clone https://github.com/markandray/nightmare.git
cd nightmare
# While development is in draft PR 1
git switch feature/autonomous-shift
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

## Architecture

![Omega chooses checkout traces, Docker replays them, Tirion proposes a bounded repair, and Omega checks holdouts and SonarQube evidence before human review.](docs/architecture.svg)

1. **Select.** [Omega](src/crew.ts) checkpoints each workflow step. The [scheduler](src/overnight.ts) prioritizes fresh combinations and follows up on previous failures. Routine scheduled planning and reporting use local logic.
2. **Reproduce.** Each [seeded batch](src/discovery.ts) contains 48 discovery traces and 16 independent holdouts. The [Docker verifier](src/lab.ts) runs the faulty control and candidate with no network, no host mounts and bounded resources. The host computes expected results.
3. **Repair.** A failing candidate or matching SonarQube issue can trigger a [Tirion request](src/decision.ts). Omega can [reduce a trace](src/shrink.ts) and test neighboring inputs. The default scheduler reserves at most two requests across the whole window. Healthy runs may use none.
4. **Review.** Local verification and review readiness are separate. The [quality client](src/quality.ts) checks issue status, gate, PR head, analyzed revision and candidate bytes. An unreviewed change stays blocked. The integration currently targets [PR 1](https://github.com/markandray/nightmare/pull/1). Forks can run local checks. No workflow automatically merges a repair.
5. **Explain.** [Mission Control](public/app.js) streams events. The [morning report](src/morning.ts) separates observed failures, verified changes, outstanding risks and review actions. The [exporter](src/evidence.ts) prepares selected evidence for publication.

## Measured results

The development endurance trial at [864573c](https://github.com/markandray/nightmare/commit/864573c) ran for **15 minutes and 1 second**. All 381 batches passed locally, with 127 batches per scenario, 24,384 unique generated inputs, 1,143 Docker launches and zero Tirion dispatches. The trial exercised the scheduler and existing repairs. It did not establish six hours of unattended operation.

In a separate intentional trial, the checkout stopped recognizing retries after four orders. Omega reduced a nine-step failure to five. The generated correction passed local checks, and the review decision stayed blocked because the analyzed bytes differed.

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

Expect one baseline and one reference result. Omega resumes from the saved checkpoint. A tool interrupted before its result is persisted may run again.

## Tests and evidence

- `npm test` runs the local suite. Docker-specific tests are opt-in.
- `NIGHTMARE_DOCKER_TEST=1 npm test` includes the isolated checkout replays.
- `npm run evidence -- quick01` exports a completed adaptive schedule if it was run without `--export`. [Inspect and verify the bundle](docs/evidence.md) before sharing it.
- Read the [operations guide](docs/operations.md) for the six-hour configuration, storage estimates, quotas, and resume behavior.

## Development credits

Tirion was the primary coding agent for the seeded generator, quality integration, repair decisions and other components, including the evidence filters. Omega 1.4.1 orchestrates the workflows. Codex assisted with planning, implementation, integration, documentation and testing. SonarQube Cloud analyzes the repository. GitHub Actions runs the regression suite.

[MIT license](LICENSE)
