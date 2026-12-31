# Nightmare checkout retry test

**If a checkout request is repeated, does the customer get a second order, pay twice, or use up stock twice?**

Customers double-click. Networks drop responses. Payment webhooks arrive more than once. Nightmare repeats checkout requests against your own app in many different ways, checks what your app stored, and shows you the smallest sequence that goes wrong.

```text
FAILED  concurrent: copies of a request sent at the same moment
  Checkout A created 2 orders
  Stock should be 9 but is 8

      2 requests at the same moment:
   1. A  accepted, order 1, HTTP 201
   2. A  accepted, order 2, HTTP 201

            expected  actual
  orders    1         2
  stock     9         8

  Failed 5 of 5 times when run again.
  Run it again:
    npx --no nightmare-checkout replay checkout.nightmare.ts "(A A)"
```

It needs Node.js 22.18 or later and has no dependencies. It sends nothing anywhere: your adapter decides what is called. **Only point it at a test copy of your app, never at production or a live payment account.**

## Try the example

From this folder in the Nightmare repository:

```sh
node src/cli.ts test examples/shop/broken.nightmare.ts
node src/cli.ts test examples/shop/fixed.nightmare.ts
```

The [example shop](examples/shop/shop.ts) has an HTTP API and a SQL database. The broken version passes every test that sends the same request again later. It still creates two orders when copies arrive together, and loses stock when a payment fails.

## Test your own app

**1. Install it.** The package is not on npm yet. Build it from this folder, then install the file in your project:

```sh
npm pack
npm install --save-dev /path/to/nightmare-checkout-0.1.0.tgz
```

**2. Write an adapter.** Create `checkout.nightmare.ts` in your project. It has four small functions that tell Nightmare how to use your app:

```ts
import type { CheckoutAdapter } from 'nightmare-checkout';
import { startApp } from './app.ts';

const adapter: CheckoutAdapter = {
  // Runs before every case. Start with no orders.
  async setup({ step }) {
    return startApp({
      payments: {
        // Use a fake payment provider, and mark where a payment could fail.
        async charge() { step('charge'); },
      },
    });
  },

  // Send one checkout for one unit. Use key as the idempotency key.
  async checkout(app, { key, signal }) {
    const response = await fetch(`${app.url}/checkout`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': key },
      body: JSON.stringify({ product: 'mug', quantity: 1 }),
      signal,
    });
    const body = await response.json();
    return { accepted: response.ok, orderId: body.orderId, detail: `HTTP ${response.status}` };
  },

  // Read what was stored, straight from the database if you can.
  async inspect(app) {
    return {
      orders: await app.db.orderKeys(), // one checkout key per order
      stock: await app.db.stock('mug'), // optional
      // charges: [...]                 // optional, one checkout key per charge
    };
  },

  teardown: (app) => app.close(),
};

export default adapter;
```

**3. Run it.**

```sh
npx --no nightmare-checkout test checkout.nightmare.ts
```

If your app does not store the idempotency key, put `key` in any field you can read back later, such as an order reference. An app that does not use TypeScript can use a `.mjs` adapter.

To run it inside your existing test runner:

```ts
import { test } from 'node:test';
import { assertRetrySafe } from 'nightmare-checkout';
import adapter from './checkout.nightmare.ts';

test('retrying a checkout is safe', () => assertRetrySafe(adapter));
```

## What it tests

| Scenario | What happens | Sequence |
| --- | --- | --- |
| duplicate | The same request is sent again later, sometimes after other checkouts | `A A`, `A B A` |
| concurrent | Copies of a request are sent at the same moment | `(A A)` |
| interrupted | The app fails at one of your `step()` calls, then the request is retried | `A!charge A` |

After each case, every checkout must have:

- exactly one order, and one charge if you report charges
- no charge without an order
- at least one accepted response, and the same order ID each time
- one unit of stock used, if you report stock

Refusing a copy while the first request is still running is fine. Return `accepted: false` for it.

Some apps and idempotency libraries store a failed response and repeat it for the same key, so the customer has to start a new checkout. If yours does this on purpose, add `keepsFailures: true` to the adapter. A failed checkout must then leave no order, charge or missing stock behind.

## Replay a failure

The sequence in the report is all you need. It does not depend on the seed or the version of the generator. The same `--seed` also repeats a whole run.

Later duplicates and interruptions replay exactly, as long as your app behaves the same way each time. **Simultaneous requests depend on timing.** Nightmare repeats the order in which they are sent, but not how your app interleaves them. The report says how many of five reruns failed.

| Option | Default | |
| --- | --- | --- |
| `--seed` | 421 | Same seed, same cases |
| `--cases` | 60 | Shared between the scenarios |
| `--scenario` | all | `duplicate`, `concurrent` or `interrupted`. Repeat to pick several |
| `--timeout` | 5000 | Milliseconds allowed for one request |
| `--json` | | Print the result as JSON. The readable report goes to stderr |

Exit code 0 means passed, 1 means a retry went wrong, and 2 means the test could not run, for example because `setup()` failed.

## GitHub Actions

Replace `YOUR_REVIEWED_SHA` with the full commit you reviewed. The report also appears in the job summary.

```yaml
name: Checkout retries
on: [push, pull_request]
permissions:
  contents: read
jobs:
  retries:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@v4
        with:
          persist-credentials: false
      - uses: actions/setup-node@v4
        with:
          node-version: 24
      - run: npm ci
      - uses: markandray/nightmare/packages/nightmare-checkout@YOUR_REVIEWED_SHA
        with:
          adapter: checkout.nightmare.ts
```

## Limits

- A pass means these cases went well. It does not prove that every retry is safe.
- An interruption is an error thrown at your `step()` call. It does not kill the process or drop a database connection.
- Each checkout buys one unit of one product. Refunds, partial payments and changed requests with a reused key are not tested.
- Races between several server processes only show up if your adapter starts several.

## When to use something else

- [fast-check](https://fast-check.dev/) is a general property testing library with seeds, shrinking and race detection. Choose it if you want to write your own rules for more than checkouts.
- [Schemathesis](https://schemathesis.readthedocs.io/) generates API tests from an OpenAPI or GraphQL schema.
- [Toxiproxy](https://github.com/Shopify/toxiproxy) simulates bad network connections between services.

Nightmare covers one question, with the retry patterns and the rules for a correct checkout already written.

[MIT license](LICENSE)
