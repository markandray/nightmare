set -euo pipefail
report=$(mktemp "$RUNNER_TEMP/nightmare-XXXXXXXX")
echo "report=$report" >> "$GITHUB_OUTPUT"
status=0
node "$GITHUB_ACTION_PATH/src/checkout.ts" verify "$HANDLER" --scenario "$SCENARIO" --seed "$SEED" --json > "$report" || status=$?
node --input-type=module - "$report" <<'JS'
import { readFileSync, appendFileSync } from 'node:fs';
const data = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const lines = ['## Checkout reliability', ''];
if (data.error) {
  lines.push('Verification unavailable. Inspect the JSON report and Docker configuration.');
} else {
  appendFileSync(process.env.GITHUB_OUTPUT, 'score=' + data.score + '\n');
  lines.push(`**${data.scenario} · ${data.score}%** · ${data.passedCount}/${data.total} passed · seed ${data.seed}`, '',
    '| Suite | Passed |', '| --- | ---: |',
    ...data.suites.map(s => `| ${s.name} | ${s.passedCount}/${s.total} |`));
  if (!data.passed) lines.push('', 'See the first failure in the JSON report for the shortest failing sequence.');
}
appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
JS
exit "$status"
