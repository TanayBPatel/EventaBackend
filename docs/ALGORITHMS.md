# Eventa Algorithms

This document is the mathematical reference for the four research pillars. Each
section states the problem, the formula, the implementation, and the evaluation
story. Code links point to the extractable package in `lib/`.

**Notation**

| Symbol | Meaning |
| :--- | :--- |
| `D` | reservations for one event in a 10-second window |
| `A` | process-wide concurrent booking attempts |
| `σ²` | variance of interaction timestamps (ms²) |
| `S_is` | Synchronized Intent Score |
| `q_b` | crowd share of a target cell in bin `b` |
| `ρ` | alternative co-targeting intensity |
| `E_uv` | pairwise e-value for accounts `u`, `v` |
| `E_u` | account-level martingale evidence |
| `α` | false-alarm budget |

---

## 1. Adaptive Locking

**Problem.** A fixed lock policy is either too expensive at low traffic or too
weak during a flash sale.

**Signals.** For event `e`:

- `D_e(t)` = number of reservation attempts in `[t−10s, t]` (Redis sorted set).
- `A(t)` = active booking connections (Redis counter).

**Blended contention score.**

```
C = 2·D + A
```

Localized demand is weighted twice because seat-level contention — not global
concurrency — is what causes double booking.

**Decision function.**

```
if C ≤ 4 and D ≤ 2:              strategy = NONE   (LOW)
else if C < 20 and D < 10:       strategy = SOFT   (MEDIUM)
else:                            strategy = HARD   (HIGH)
```

| Strategy | Mechanism | Guarantee |
| :--- | :--- | :--- |
| `NONE` | Optimistic DB status check | Correct if DB constraint/transaction is correct |
| `SOFT` | Redis `SET NX EX` lease + DB verify | Fast fail on contention, bounded lease |
| `HARD` | Postgres `SELECT … FOR UPDATE NOWAIT` | Serialized updates, immediate `409` on conflict |

**Complexity.** Signal update `O(log n)` (sorted set) and decision `O(1)`;
Redis memory is bounded by the 20s window TTL.

**Why it matters.** Low-traffic bookings avoid a distributed-lock round-trip,
while flash sales get the strictest correctness path. The chosen strategy and
measured signals are recorded per booking for offline analysis.

**Implementation.** [`lib/adaptive-locking/index.js`](../lib/adaptive-locking/index.js) ·
Redis adapter: [`src/modules/bookings/adaptiveController.js`](../src/modules/bookings/adaptiveController.js)

**Evaluation.** `recordLockingMetric` captures `strategy`, `contentionScore`,
`eventDemand`, `activeConnections`, `lockWaitTimeMs`, and `bookingLatencyMs`.
Compare latency percentiles and conflict rates across the three strategy bands.

---

## 2. Synchronized Intent Score

**Problem.** Per-account signals miss a ring that spreads requests across
accounts; raw graph density flags a legitimate popular-seat crowd.

**Graph.** Build a bipartite graph `G = (U ∪ V, E)` where `U` are accounts and
`V` are scarce targets (seats, or events when seat data is absent). An edge
`(u, v)` means account `u` interacted with target `v`.

**Density.**

```
density = |E_sub| / (|V_user| · |V_target|)
```

**Temporal cohesion.** With timestamp variance `σ²`:

```
cohesion = exp( −σ² / (5 × 10⁸) )
```

The constant corresponds to roughly a 22-second standard deviation. Dense but
human-paced traffic is discounted toward zero.

**Intent Score.**

```
S_is = density × cohesion,   clamped to [0, 1]
```

`S_is = 0` when there are fewer than two accounts, no targets, or no edges.

**Why this shape.**

- Scale-free: a 2-account/1-target pair and a 20-account/10-target ring can both
  score high.
- Explainable: two named factors, each with an operational meaning.
- Conservative for crowds: temporal cohesion is the guardrail.

**Risk blending.** `S_is` is one feature in an additive, capped risk model
(threshold default `0.80`):

| Signal | Weight | Trigger |
| :--- | ---: | :--- |
| High synchronized intent | 0.50 | `S_is ≥ 0.75` |
| Moderate synchronized intent | 0.30 | `0.50 ≤ S_is < 0.75` |
| Superhuman burst | 0.50 | min inter-arrival `< 40ms`, ≥ 8 requests |
| Rapid automation | 0.25 | min inter-arrival `< 100ms`, ≥ 10 requests |
| Extreme velocity | 0.35 | `≥ 8 req/s`, ≥ 8 requests |
| Shared-IP cluster | 0.25 | ≥ 3 accounts, ≥ 15 requests |
| Scarce-resource co-targeting | 0.35 | ≥ 3 accounts, `S_is ≥ 0.70` |
| Repeated-target flooding | 0.20 | ≥ 80% requests on one event, ≥ 8 requests |
| Blank telemetry | 0.10 | no recent history |

Historical flags short-circuit to `riskScore = 1.0`.

**Implementation.** [`lib/bot-detection/index.js`](../lib/bot-detection/index.js) ·
DB-backed enrichment: [`src/utils/botDetectionEngine.js`](../src/utils/botDetectionEngine.js)

**Evaluation.** The ablation harness compares graph-only, temporal-only,
behavioral-only, and combined modes. Checked-in results show the graph method
improving recall from `0.647` to `1.000` at `FPR = 0` on the included trace.

---

## 3. Popularity-Calibrated Coordination Detection (PCCD)

**Problem.** Static graph scoring is not sequentially valid: repeatedly testing
the same accounts inflates false alarms. PCCD is a streaming, anytime-valid test.

### 3.1 Discretization

Actions are binned across:

- scales `Δ ∈ {2s, 10s, 60s, 300s}`
- resolutions `ℓ ∈ {seat, section}`

A cell is `(bin b, resolution ℓ, target)`.

### 3.2 Crowd-conditioned null

For a candidate pair `(u, v)` co-active in bin `b`, estimate the crowd's share of
the target cell using a **leave-two-out** window `[b−H, b]`, `H = 5`:

```
q_b = ( cellActive + a ) / ( totalActive + a·|C_e| )
q_b = min(1, φ · q_b),   clamped to [0.001, 0.999]
```

with pseudocount `a = 0.5`, herding inflation `φ = 1.5`, and `|C_e|` the number
of cells. Leave-two-out prevents the tested pair from inflating its own null;
`φ` makes the null conservative.

### 3.3 Pairwise likelihood ratio

For a hit (both accounts choose the same cell):

```
Λ_hit = ln( 1 + ρ · (1 − q_b) / q_b )
```

For a miss:

```
Λ_miss = ln( 1 − ρ )
```

`ρ ∈ {0.1, 0.3, 0.5, 0.8}` models unknown co-targeting intensity. The mixture
e-value over a stream of trials is:

```
E_mix = (1/|R|) Σ_{ρ∈R} exp( Σ_hits Λ_hit(ρ) + n_miss · ln(1−ρ) )
```

The pair evidence averages over all `(ℓ, Δ)` combinations:

```
E_uv = (1 / (|scales|·|resolutions|)) Σ_{ℓ,Δ} E_mix(ℓ, Δ)
```

with neutral `E = 1` when no co-active bins exist.

### 3.4 Account-level martingale

With a fixed pre-sale population `N_pop`:

```
E_u(t) = 1 + (1 / (N_pop − 1)) · Σ_{v ∈ Tracked(u)} ( E_uv(t) − 1 )
```

Unobserved partners contribute `E_uv = 1` (zero excess), so the denominator stays
fixed and the process starts at `E_u(0) = 1`. This is a convex martingale
mixture under the null.

### 3.5 Alarm thresholds

By Ville's inequality, `P(sup_t E_u(t) ≥ 1/α) ≤ α` under H0.

| Threshold | Value | Nats |
| :--- | ---: | ---: |
| Coordination alarm `α_c` | 0.007 | `ln(1/0.007) ≈ 4.96` |
| Hard block `α_hard` | 1e-4 | `ln(1/1e-4) ≈ 9.21` |

### 3.6 Graduated enforcement

| Level | Condition | Action |
| :--- | :--- | :--- |
| `L0_ALLOW` | below `α_c` | normal |
| `L1_FRICTION` | `E_u ≥ 1/α_c`, < 3 partners | challenge / step-up |
| `L2_RESTRICT` | `E_u ≥ 1/α_c`, ≥ 3 partners | restrict checkout |
| `L3_BLOCK` | `E_u ≥ 1/α_hard` | block |

This avoids hard-blocking a pair of friends while still stopping a ring.

### 3.7 Label isolation

The detection path reads **only** action streams. Ground-truth labels (`p2_labels`)
are joined exclusively in the research/evaluation API, never fed back into the
detector.

**Implementation.** [`src/modules/botDetection/PccdEngine.js`](../src/modules/botDetection/PccdEngine.js)

**Evaluation.** `tests/test_pccd_engine.js` verifies:

1. LLR arithmetic (rare cells yield more evidence than popular cells).
2. Leave-two-out excludes the tested pair.
3. H0 simulations produce zero alarms.
4. H1 scalper rings cross the threshold.
5. Long null horizons show no runaway submartingale drift.
6. Fixed-`N_pop` weighting is invariant to later account ingestion.

---

## 4. Time-Sliced Offline Ticket Verification (TOTP)

**Problem.** Static QR payloads are replayable; online-only validation fails when
venue connectivity does.

**Construction.**

```
T = floor(unixSeconds / 15)
H = HMAC-SHA1(seed, T as 64-bit big-endian)
offset = H[19] & 0x0f
code = ( H[offset..offset+3] big-endian, masked to 31 bits ) mod 10^6
```

`seed` is 128 bits (32 hex chars), generated per ticket with a CSPRNG.

**Verification.** Accept the current window `T` and one previous window `T−1`:

```
verify(seed, code, t) ∈ { (valid, 0), (valid, −1), (invalid, null) }
```

The previous window absorbs scanner clock skew. Anything older is rejected.

**Security properties.**

- Guessing probability per attempt ≈ `10⁻⁶` per window.
- A screenshot is useful for at most 15–30 seconds.
- The code is a function of `(seed, clock)`, so no network call is required.
- The server records consumed windows to prevent reuse after reconnection.

**Why 15 seconds.** Short enough to make replay impractical, long enough for
manual entry and typical device drift. It is a configurable trade-off, not a
claim of universal optimality.

**Implementation.** [`lib/totp-qr/index.js`](../lib/totp-qr/index.js) ·
Server integration: [`src/modules/tickets/service.js`](../src/modules/tickets/service.js),
[`src/modules/scan/service.js`](../src/modules/scan/service.js)

**Evaluation.** `tests/integration_qr_validation.js` and
`tests/verify_offline_qr.js` cover current-window success, previous-window skew,
expired rejection, tampered/alien-seed rejection, and offline scanner flow.

---

## 5. Session Intent Ranking

**Problem.** Session-blind relevance ignores strong recent intent; unbounded
click boosts let one event hijack the feed.

**Interaction strength.**

| Action | Weight |
| :--- | ---: |
| `BOOK` | 1.00 |
| `CART` | 0.80 |
| `CLICK` | 0.50 |
| `PAN` | 0.30 |
| `VIEW` | 0.20 |
| `HOVER` | 0.15 |
| other | 0.10 |

**Recency decay.** With `τ = 300s`:

```
recency(age) = exp(−age / τ)
```

**Raw session boost.**

```
rawBoost(event) = Σ_{interactions} strength(action) · recency(age)
```

**Bounded re-ranking.**

```
normalized = tanh(rawBoost)
final      = base + α · normalized
```

`α` defaults to `0.25` and is capped at `0.35` for legacy inputs.

**Why `tanh`.** It saturates smoothly at 1, so repeated clicks cannot dominate.
The base relevance remains the primary term, and the boost is interpretable as a
single bounded personalization delta.

**Base score selection.** In order: engine `_rankingScore`, explicit
`base_score`, log-scaled `popularity`, then position-based fallback.

**Implementation.** [`lib/intent-ranking/index.js`](../lib/intent-ranking/index.js) ·
Search integration: [`src/modules/search/service.js`](../src/modules/search/service.js)

**Evaluation.** The A/B design compares CTR and booking lift with `α = 0` versus
`α = 0.25`, holding the underlying search engine constant. The checked-in unit
tests verify monotonic lift, boundedness, and decay.

---

## 6. Complexity and reproducibility

| Component | Time per event/action | Space |
| :--- | :--- | :--- |
| Adaptive decision | `O(1)` after `O(log n)` window update | `O(window)` |
| Intent score | `O(edges)` per cluster | `O(users + targets + edges)` |
| PCCD ingestion | `O(|scales|·|resolutions| + trackedPairs)` | `O(accounts + pairs)` |
| TOTP | `O(1)` | `O(1)` |
| Ranking | `O(interactions + events log events)` | `O(events)` |

**Reproducibility checklist**

- Pure functions accept an injectable clock (`now`, `timestampMs`).
- PCCD unit tests are deterministic given the same bin walk.
- Benchmark artifacts are checked into `data/` and served by the research API.
- Every threshold change must update this document and a test.

---

## 7. References

1. RFC 4226 — HOTP: An HMAC-Based One-Time Password Algorithm.
2. RFC 6238 — TOTP: Time-Based One-Time Password Algorithm.
3. Ville, J. (1939). *Étude critique de la notion de collectif.* — Ville's inequality.
4. Ramdas, A. et al. (2023). *Game-theoretic statistics and safe anytime-valid inference.*
5. Grinold, R. & Kahn, R. — *Active Portfolio Management* (mixture / e-value intuition).
6. Eventa literature review: [`LITERATURE_REVIEW.md`](LITERATURE_REVIEW.md).
