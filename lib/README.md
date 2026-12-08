# Eventa Research Packages

These packages contain the pure, reusable core of Eventa's four research pillars.
They have no dependency on PostgreSQL, Redis, Express, or Meilisearch, so they can
be tested and consumed independently.

| Package | Purpose | Entry point |
| :--- | :--- | :--- |
| [`@tanaybpatel/adaptive-locking`](adaptive-locking) | Choose the lightest safe lock strategy from contention signals | [`adaptive-locking/index.js`](adaptive-locking/index.js) |
| [`@tanaybpatel/bot-detection`](bot-detection) | Bipartite-graph intent scoring + explainable risk model | [`bot-detection/index.js`](bot-detection/index.js) |
| [`@tanaybpatel/totp-qr`](totp-qr) | RFC 6238 time-sliced, offline-verifiable ticket codes | [`totp-qr/index.js`](totp-qr/index.js) |
| [`@tanaybpatel/intent-ranking`](intent-ranking) | Bounded session-intent re-ranking | [`intent-ranking/index.js`](intent-ranking/index.js) |

## Working on a package

```bash
npm test                                  # zero-dependency tests for all packages
npm pack --dry-run --workspace @tanaybpatel/totp-qr
```

## Design rules

1. Pure core: no I/O, no environment variables, no framework imports.
2. Injectable clocks (`now`, `timestampMs`) for deterministic tests.
3. JSDoc explains the **why** behind each formula or threshold.
4. Behavior changes require a version bump, a test, and a docs update.

The canonical math is documented in [`../docs/ALGORITHMS.md`](../docs/ALGORITHMS.md).
