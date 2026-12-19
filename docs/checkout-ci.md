# Checkout reliability in CI

Use a standalone, trusted checkout handler to test serial checkout behavior in a disposable Docker container. Omega runs the fixed suite, 48 seeded discovery cases and 16 separate holdouts in three containers. The verifier needs Node.js 24, npm and a running Linux Docker engine. It uses no model, SonarQube account or payment service.

## Run locally

From the Nightmare checkout, with dependencies installed:

```sh
docker pull node:24-alpine
npm run checkout -- verify examples/payment-candidate.ts --scenario duplicate --seed 421
npm run --silent checkout -- verify examples/recovery-candidate.ts --scenario recovery --json > results.json
```

To use the CLI in another project, run `npm pack` in Nightmare and copy the resulting tarball to the consumer. No registry release is required.

```sh
npm install --save-dev ./nightmare-0.1.0.tgz
npx --no-install nightmare-checkout verify ./checkout.ts --scenario stock --seed 421
```

## Handler contract

Supply a self-contained TypeScript or JavaScript module with synchronous functions `createCart()` and `baseline(cart, id, interrupt = false)`. The handler mutates the cart in place. Use no external dependencies, logging, network calls or environment secrets. Use a relative .ts or .js path inside the current project, without symlinks. The file must be UTF-8 and at most 256 KiB. The verifier supplies string IDs. Preserve case, order and Unicode. See the bundled examples.

| Scenario | Fresh cart | Expected behavior |
| --- | --- | --- |
| duplicate | 10 units, empty orders | Charge one inventory unit per distinct ID. Ignore repeats. |
| stock | 3 units, empty orders | Accept the first three distinct IDs. Reject more at zero. |
| recovery | 10 units, empty orders and pending | Reserve once per ID. An interrupted delivery stays pending. A retry completes the order and clears only that ID. |

Cart fields are `inventory` (number), `orders` (string array), and for recovery `pending` (string array). Recovery serializes and restores the cart after each delivery. This is a simulation. Database concurrency, HTTP endpoints and production payment systems are outside its scope.

## GitHub Actions

After the action is available on GitHub, replace YOUR_VERIFIED_SHA with the reviewed 40-character Nightmare commit containing action.yml. Use a trusted runner with Docker and Node 24. The action installs the verifier from its lockfile in the action directory. It needs no write permissions.

```yaml
name: Checkout reliability
on: [push, pull_request]
permissions:
  contents: read
jobs:
  checkout-reliability:
    runs-on: ubuntu-latest
    timeout-minutes: 5
    steps:
      - uses: actions/checkout@v4
        with:
          persist-credentials: false
      - uses: actions/setup-node@v4
        with:
          node-version: 24
      - run: docker pull node:24-alpine
      - uses: markandray/nightmare@YOUR_VERIFIED_SHA
        id: check
        with:
          handler: ./checkout.ts
          scenario: stock
          seed: '421'
      - uses: actions/upload-artifact@v4
        if: always() && steps.check.outputs.report != ''
        with:
          name: checkout-results
          path: ${{ steps.check.outputs.report }}
          retention-days: 7
```

The action writes a job summary and exposes `score` and `report` outputs. Review the handler and report before publishing artifacts. Reports include observed cart values and diagnostic errors. Use synthetic data only.

## Read a result

- Exit 0 means every case passed. Exit 1 means at least one mismatch. Exit 2 means verification was unavailable, for example bad input, a Docker failure or invalid handler output.
- The score is the percentage of observed cases passed across all three suites. Each case has equal weight. Operational errors have no score. This is a test pass rate, not an estimate of production reliability.
- With `--json`, stdout contains one JSON document. Inspect `failures[0]` for the shortest observed failing sequence, expected and actual cart, and zero-based interruption positions. Rerun with the same scenario, seed (0 through 4294967295), verifier version and handler bytes. Compare `candidateSha256` before interpreting differences.
- Docker runs without networking or host mounts and with bounded CPU, memory and time. Use trusted handlers. These checks do not establish the integrity of arbitrary code or enforce the repository's SonarQube gate.
