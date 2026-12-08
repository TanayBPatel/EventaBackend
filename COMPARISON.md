# How Eventa Compares

Reviewers often ask: *“Redis already has locks, rate limiters already exist, and
QR codes already work — what is the gap?”* This document answers that directly,
with the trade-offs stated honestly.

---

## 1. Adaptive Locking vs. standard Redis locks

### The common approach

```js
// Every reservation, every time
await redis.set(`seat:${id}`, userId, 'NX', 'EX', 30);
await db.query('SELECT ... FOR UPDATE');
```

It is simple and safe, but it makes two assumptions: **traffic is always high**
and **a network round-trip is always affordable**. Under a quiet catalog that is
wasted latency; under a flash sale it can still produce retry storms when the
lease expires mid-payment.

### Eventa's approach

Eventa measures two signals before touching a lock:

- `D` — reservations for **this event** in a 10-second sliding window.
- `A` — process-wide concurrent booking attempts.

It blends them into `C = 2·D + A` and selects the lightest safe strategy:

| Strategy | When | Mechanism | Why |
| :--- | :--- | :--- | :--- |
| `NONE` | `C ≤ 4` and `D ≤ 2` | Optimistic DB check | No distributed-lock cost when contention is negligible |
| `SOFT` | `C < 20` and `D < 10` | Redis `SET NX EX` + DB verify | Fast fail for moderate bursts |
| `HARD` | otherwise | Postgres `FOR UPDATE NOWAIT` | Correctness first; fail fast instead of queueing |

### What actually differs

| Dimension | Standard Redis lock | Eventa adaptive lock |
| :--- | :--- | :--- |
| Lock cost at low traffic | Always pays a round-trip | Zero (optimistic path) |
| Behavior at spike | Same policy as quiet traffic | Escalates to row-level lock |
| Failure mode | Lease expiry / retry storm | Fast-fail `409` with a measured strategy |
| Observability | “Lock acquired/failed” | Strategy, contention score, demand, latency recorded per booking |
| Research artifact | None | Reproducible metrics via `recordLockingMetric` |

### Honest limitations

- The thresholds are calibrated for Eventa's arrival model; another domain should
  re-tune them.
- `NONE` relies on a correct optimistic DB check — it is not a replacement for
  database constraints.
- Cross-region deployments would need a shared measurement source or per-region
  calibration.

Source: [`lib/adaptive-locking`](lib/adaptive-locking) · [Algorithm](docs/ALGORITHMS.md#1-adaptive-locking)

---

## 2. Coordinated bot detection vs. rate limiting and graph heuristics

### The common approaches

| Approach | Catches | Misses | False positives |
| :--- | :--- | :--- | :--- |
| IP / token-bucket rate limit | Fast single-source bots | Slow bots, distributed rings | Shared NAT / campus Wi-Fi |
| Per-user velocity | Obvious automation | Human-paced scalpers | Power users |
| Static graph density | Dense rings | Sparse/distributed rings | Legitimate popular-seat crowds |

### Eventa's two layers

1. **Graph intent score** — `S_is = density × temporal cohesion`. Density finds
   coordinated targeting; temporal cohesion discounts genuine crowds that browse
   over minutes.
2. **PCCD e-process** — a sequential likelihood-ratio test over multi-scale bins
   (2s / 10s / 60s / 300s) with a popularity-calibrated null. Evidence is
   aggregated per account as a martingale, so alarms have a calibrated
   false-positive budget (`α_c = 0.007`) and a stricter hard threshold
   (`α = 1e-4`).

### What actually differs

| Dimension | Rate limiter | Static graph | Eventa (graph + PCCD) |
| :--- | :--- | :--- | :--- |
| Slow human-paced bots | Misses | Sometimes | Detects via repeated co-targeting |
| Legitimate synchronized crowd | Unaffected | Often flagged | Calibrated null + herding inflation |
| Distributed IP ring | Misses | Partially | Bipartite co-targeting signal |
| Explainability | Threshold hit | Cluster score | Named signals + per-pair nats of evidence |
| Statistical guarantee | None | None | Ville's inequality bound on H0 alarms |

Checked-in benchmark (`data/research_experiment_results.csv`):

| Method | Precision | Recall | F1 | FPR |
| :--- | ---: | ---: | ---: | ---: |
| Rate baseline | 1.000 | 0.647 | 0.786 | 0.000 |
| Non-graph multi-signal | 1.000 | 0.647 | 0.786 | 0.000 |
| **Proposed graph method** | **1.000** | **1.000** | **1.000** | **0.000** |

The PCCD artifact (`data/pccd_research_experiment_results.json`) additionally
reports false-positive behavior on a legitimate synchronized crowd, where an
uncalibrated baseline flags the whole crowd.

### Honest limitations

- Labels are required for evaluation, never for detection (strict isolation).
- PCCD needs a fixed pre-sale population estimate `N_pop`.
- Adversaries who deliberately decorrelate across time and seats remain hard —
  as with any coordination detector.

Source: [`lib/bot-detection`](lib/bot-detection) · [`PccdEngine`](src/modules/botDetection/PccdEngine.js) ·
[Algorithms](docs/ALGORITHMS.md#3-popularity-calibrated-coordination-detection-pccd)

---

## 3. Offline TOTP tickets vs. static QR and NFC

| Property | Static signed QR | Online-only rotating QR | Eventa offline TOTP |
| :--- | :--- | :--- | :--- |
| Screenshot replay | ❌ Works forever | ✅ Expires | ✅ Expires in 15s |
| Works without network | ✅ | ❌ | ✅ |
| Server round-trip per scan | Optional | Required | Not required |
| Clock-skew tolerance | N/A | N/A | ±1 window |
| Entry throughput | High | Network-bound | High |
| Revocation | DB check | DB check | DB check when reconnected |

Eventa still keeps the signed static payload as a fallback and reconciles
consumed windows when the scanner reconnects, so offline entry does not become a
double-entry loophole.

### Honest limitations

- A shared secret on the device is a trade-off: device compromise matters.
- Offline mode cannot perform real-time revocation; reconciliation is eventual.
- 6 digits is appropriate for short windows, not for long-lived secrets.

Source: [`lib/totp-qr`](lib/totp-qr) · [Algorithm](docs/ALGORITHMS.md#4-time-sliced-offline-ticket-verification-totp)

---

## 4. Intent ranking vs. static relevance and heavy personalization

| Approach | Uses session intent | Relevance-safe | Cold-start friendly | Explainable |
| :--- | :---: | :---: | :---: | :---: |
| Static BM25 / MeiliSearch score | ❌ | ✅ | ✅ | ✅ |
| Unbounded click boost | ✅ | ❌ (runaway) | ✅ | Partial |
| Full collaborative filtering | Partial | Varies | ❌ | ❌ |
| **Eventa `base + α·tanh(boost)`** | ✅ | ✅ (bounded) | ✅ | ✅ |

`tanh` saturates at 1 and `α` is capped, so a user who clicks repeatedly cannot
let one event take over the feed. Base relevance remains dominant by design.

### Honest limitations

- This is a lightweight re-ranker, not a learned ranking model.
- The CTR lift must be validated with the A/B harness before making claims.
- Recency τ = 300s is a product choice, not a universal constant.

Source: [`lib/intent-ranking`](lib/intent-ranking) · [Algorithm](docs/ALGORITHMS.md#5-session-intent-ranking)

---

## 5. Why this is ecosystem-relevant

The four modules are not ticketing-specific:

- **Locking policy** applies to inventory, ride-hailing, and flash sales.
- **Coordination detection** applies to marketplaces, polls, and review fraud.
- **Offline TOTP** applies to transit, access control, and field check-in.
- **Intent ranking** applies to any search feed with session telemetry.

Each is a standalone `@tanaybpatel/*` package with a pure, tested core. Eventa is the
reference integration, not the only possible consumer.

---

## 6. What Eventa does not claim

- It is not a drop-in replacement for a managed fraud vendor.
- It does not claim production-scale benchmarks beyond the checked-in traces.
- It does not claim the thresholds are universal.
- It does not use ground-truth labels during detection.

We would rather state the boundaries clearly than overstate the results.
