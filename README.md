# Nightmare

Nightmare replays failures in a disposable checkout simulation. The first experiment asks whether a payment notification delivered three times creates exactly one order and removes exactly one item from inventory.

## Run locally

Use Node.js 24 and npm. Run `npm ci` and `npm test`. The experiment needs no credentials and never contacts a payment service.

| Handler | Orders | Stock left from 10 | Result |
| --- | ---: | ---: | --- |
| Baseline | 3 | 7 | Duplicate fulfillment |
| Reference | 1 | 9 | Pass |

Both handlers are explicit test fixtures. The reference illustrates the expected behavior. Automated repair and SonarQube verification are still pending.

## Development

Built for WeMakeDevs Night Shift with Tirion as the primary coding agent. Codex assisted with planning, environment setup, integration and verification. Omega packages are pinned to 1.4.1. The local Omega CLI compatibility patch is separate from these dependencies.
