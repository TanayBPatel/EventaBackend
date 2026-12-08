# @tanaybpatel/adaptive-locking

Contention-aware lock strategy selection for high-concurrency reservation systems.

A single locking policy is always wrong somewhere. Taking a distributed lock on
every request adds a network round-trip; never taking one allows double-booking
during a flash sale. This package picks the **lightest safe strategy** from two
cheap signals.

## Install

```bash
npm install @tanaybpatel/adaptive-locking
```

> Published to GitHub Packages. Configure the @tanaybpatel scope and a token first — see the [repo README](../../README.md).

## Usage

```js
import { decideLockStrategyFromSignals } from '@tanaybpatel/adaptive-locking';

const decision = decideLockStrategyFromSignals({
  eventDemand: 12,        // requests for this event in the last 10s
  activeConnections: 3,   // concurrent reservation attempts
});

// {
//   strategy: 'HARD',
//   contentionLevel: 'HIGH',
//   contentionScore: 27,
//   eventDemand: 12,
//   activeConnections: 3,
//   timestamp: 1760000000000
// }
```

## Policy

| Contention | Strategy | Mechanism |
| --- | --- | --- |
| LOW (`C ≤ 4` and `D ≤ 2`) | `NONE` | Optimistic DB check, no distributed lock |
| MEDIUM (`C < 20` and `D < 10`) | `SOFT` | Redis `SET NX EX` lease + optimistic verify |
| HIGH | `HARD` | Postgres `FOR UPDATE NOWAIT` fast-fail row lock |

Where `C = 2 · D + A` (`D` = event demand, `A` = active connections). Localized
demand is weighted twice because seat-level contention, not global concurrency,
is what causes double booking.

## Why publish this?

The policy is a pure function with no I/O. Any queue, inventory, or booking
system can map its own signals into `eventDemand` / `activeConnections` and reuse
the decision table.

See [`docs/ALGORITHMS.md`](../../docs/ALGORITHMS.md#1-adaptive-locking) for the
full derivation and evaluation methodology.

## License

Apache-2.0
