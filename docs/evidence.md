# Export an Omega run

[Project overview](../README.md) · [Scheduler settings](operations.md)

The exporter reads an adaptive schedule on local disk. It never starts a model, reruns a checkout, contacts GitHub, or publishes files.

## Choose one method

**Automatic.** Include `--export` when creating a new adaptive schedule. The scheduler remembers the setting after a restart. For example, this short check dispatches no model calls.

```sh
npm run overnight -- quick01 --duration 60 --batches 3 --calls 0 --export
```

**After completion.** For a finished adaptive schedule created without that flag, replace `quick01` with its ID and run:

```sh
npm run evidence -- quick01
```

Use public-safe schedule IDs. An existing export is never overwritten. A paused schedule, pending slot, missing checkpoint log, changed candidate or invalid chronology prevents a complete export. Preserve the original directory for inspection. The legacy fixed-interval scheduler and standalone live shifts have different evidence formats and are excluded.

## Review the output

| File in `runs/evidence/quick01/` | Contents |
| --- | --- |
| `README.md` | Recorded Git revision, UTC window, elapsed and active time, review counts and resource use |
| `batches.jsonl` | One JSON record per batch in order, with seed, scenario, candidate hash, local outcome, gate snapshot, timestamped steps and Omega checkpoint sequence |
| `SHA256SUMS` | SHA-256 hashes of the report and log |

```sh
(cd runs/evidence/quick01 && shasum -a 256 -c SHA256SUMS)
head -n 1 runs/evidence/quick01/batches.jsonl
```

On Linux use `sha256sum -c SHA256SUMS` inside the bundle. Hashes check consistency with the manifest. They cannot prove who produced the run, whether the checkout was clean or whether anyone intervened.

Inspect the stop reason, real elapsed time, gaps and unknown time. A six-hour configuration alone proves no duration. A short run or an intentionally injected defect must be described as such. A zero-call batch can still exercise the real Omega workflow, Docker, and quality checks. Checkpoint sequence numbers come from Omega. Only activity events carry timestamps.

## Share selectively

Raw `runs/` stays ignored by Git. Keep it for local reproduction. The export uses selected fields and excludes prompts, model replies, raw checkout IDs, candidate source, local paths, complete checkpoints, Sonar issue text and browser logs. Review the files yourself before publishing. Only after review, stage the individual files from the intended schedule.

```sh
git add -f -- runs/evidence/quick01/README.md runs/evidence/quick01/batches.jsonl runs/evidence/quick01/SHA256SUMS
git diff --cached --stat
```

Replace the example ID with the intended run. Never force-add the entire runs directory. The in-app morning report contains more diagnostic detail and remains private.
