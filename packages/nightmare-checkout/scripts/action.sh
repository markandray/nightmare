# Runs the CLI for action.yml and copies its report to the job summary.
set -euo pipefail
dir=$(mktemp -d "$RUNNER_TEMP/nightmare-XXXXXXXX")
status=0
node "$GITHUB_ACTION_PATH/src/cli.ts" test "$ADAPTER" --seed "$SEED" --cases "$CASES" --json > "$dir/report.json" 2> "$dir/output.txt" || status=$?
cat "$dir/output.txt"
{
  echo '## Checkout retry test'
  echo '````text'
  cat "$dir/output.txt"
  echo '````'
} >> "$GITHUB_STEP_SUMMARY"
if [[ -s "$dir/report.json" ]]; then echo "report=$dir/report.json" >> "$GITHUB_OUTPUT"; fi
exit "$status"
