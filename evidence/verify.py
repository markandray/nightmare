"""Read-only checks for the Night Shift submission. Standard library only."""
import hashlib
import json
from collections import Counter
from datetime import datetime, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def check(condition, message):
    if not condition:
        raise SystemExit("Mismatch: " + message)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read(name):
    return json.loads((ROOT / name).read_bytes())


def lines(name):
    with (ROOT / name).open(encoding="utf-8") as stream:
        for line in stream:
            yield json.loads(line)


def utc(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def cases(result, total, failed):
    records = result["cases"]
    check(len(records) == total and sum(not c["passed"] for c in records) == failed
          and result["passed"] == (failed == 0), f"{total} checks, {failed} failures")


for directory in [ROOT, ROOT / "night01"]:
    for entry in (directory / "SHA256SUMS").read_text().splitlines():
        sha, name = entry.split(maxsplit=1)
        check(digest(directory / name) == sha, name)
print("Package and original export checksums passed.")

counts, steps, gates = Counter(), Counter(), Counter()
failed = []
active = inputs = checks = failures = repairs = 0
previous = None
for index, row in enumerate(lines("night01/batches.jsonl")):
    start, end = utc(row["start"]), utc(row["end"])
    check(index == row["index"] and (previous is None or previous <= start)
          and start <= end, f"sequence at {index}")
    previous = end
    counts[row["scenario"]] += 1
    gates[row["gate"]] += 1
    steps.update(event["step"] for event in row["events"])
    active += row["activeMs"]
    inputs += row["unique"]
    checks += row["checks"]
    failures += row["failures"]
    repairs += row["verifiedRepairs"]
    if not row["localPass"]:
        failed.append(index)
        check(row["seed"] == 487938896 and row["gate"] == "UNKNOWN"
              and row["checks"] == 0, "incomplete batch")
check(counts == dict(stock=2077, duplicate=2076, recovery=2076), "scenario totals")
check(failed == [4114] and gates == dict(OK=6228, UNKNOWN=1), "outcomes")
check((steps["docker"], steps["tirion"], inputs, checks, failures, repairs) ==
      (18685, 0, 398592, 193068, 0, 0), "ledger totals")
summary = (ROOT / "night01/README.md").read_text().split("UTC window from ")[1].split()
elapsed = utc(summary[2].removesuffix(".")) - utc(summary[0])
wall = elapsed.total_seconds()
check(elapsed == timedelta(milliseconds=21602805) and round(active) == 21383439, "duration")
print(f"night01: {wall}s, {active / 10 / wall:.2f}% active, {inputs:,} inputs, {checks:,} checks.")
print(f"Local passes: {sum(counts.values()) - len(failed):,}. Incomplete: {failed}.")

replay = read("incident/replay4114.json")
check(replay["seed"] == 487938896, "replay seed")
for label, total, misses in [("control", 62, 56), ("candidate", 62, 0), ("holdout", 30, 0)]:
    cases(replay["results"][label], total, misses)
cases(read("repair/checks-1.json"), 62, 23)
cases(read("repair/checks-2.json"), 63, 0)
final = read("repair/verification.json")
cases(final["checks"], 30, 0)
check(final["sha256"] == digest(ROOT / "repair/attempt-2.ts.txt")
      and final["passed"] and not final["ready"], "repair hash or readiness")
check(sum(e["step"] == "tirion" for e in lines("repair/activity.jsonl")) == 1, "dispatch")
check([e["variant"] for e in lines("recovery/events.jsonl")] ==
      ["baseline", "reference"], "recovery order")
print("Separate replay, one-call repair and checkpoint events verified.")
