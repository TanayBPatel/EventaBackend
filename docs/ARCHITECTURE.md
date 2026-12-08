# Eventa Architecture

This document shows how Eventa is assembled, how requests move through it, and —
most importantly — **how telemetry becomes a decision**. For formulas and
thresholds, see [`ALGORITHMS.md`](ALGORITHMS.md).

---

## 1. System context

```mermaid
flowchart LR
    subgraph Clients
        WEB["Web app"]
        MOB["Mobile app"]
        SCANNER["Organizer scanner"]
    end

    subgraph Eventa
        API["Express API"]
        WS["Socket.IO"]
        WORKERS["BullMQ workers"]
    end

    subgraph Data
        PG[("PostgreSQL")]
        RD[("Redis")]
        MS[("MeiliSearch")]
    end

    PAY["Polar checkout / webhooks"]
    MAIL["Email provider"]

    WEB -->|REST| API
    MOB -->|REST| API
    SCANNER -->|REST| API
    API <-->|notifications| WS
    API --> PG
    API --> RD
    API --> MS
    API -->|enqueue| WORKERS
    WORKERS --> PG
    WORKERS --> MAIL
    PAY -->|signed webhook| API
```

**Key idea.** Redis is not just a cache. It holds the short-lived signals
(contention windows, lock leases, PCCD evidence) that let the API make decisions
in `O(1)` without a database round-trip on the hot path.

---

## 2. Runtime components

```mermaid
flowchart TD
    subgraph HTTP["HTTP layer"]
        AUTH["auth + RBAC"]
        EVENTS["events"]
        BOOK["bookings"]
        TICKETS["tickets"]
        SCAN["scan"]
        SEARCH["search"]
        HOME["home / discovery"]
        RESEARCH["admin/research"]
    end

    subgraph Services
        ADAPTIVE["Adaptive lock controller"]
        GRAPH["Graph intent engine"]
        PCCD["PCCD e-process"]
        RANK["Intent re-ranker"]
        TOTP["Offline TOTP"]
    end

    subgraph Infra
        PG[("PostgreSQL")]
        RD[("Redis")]
        MS[("MeiliSearch")]
        Q[("BullMQ")]
    end

    BOOK --> ADAPTIVE
    BOOK --> PCCD
    BOOK --> GRAPH
    BOOK --> PG
    ADAPTIVE --> RD
    ADAPTIVE --> PG
    PCCD --> RD
    PCCD --> PG
    GRAPH --> PG
    SEARCH --> MS
    SEARCH --> RANK
    SEARCH -. fallback .-> PG
    RANK --> PG
    SCAN --> TOTP
    TICKETS --> TOTP
    APIQ["middleware"] --> Q
    Q --> WORKERS["workers"]
    WORKERS --> PG
    RESEARCH --> PCCD
    RESEARCH --> GRAPH
```

---

## 3. Telemetry pipeline

There are two related streams. Keep them separate in your head:

1. **Operational signals** → adaptive lock controller (Redis counters).
2. **Behavioral telemetry** → bot detection and ranking (append-only tables).

### 3.1 Behavioral telemetry

```mermaid
sequenceDiagram
    autonumber
    participant C as Client
    participant A as Express API
    participant M as telemetryLogger / interactionTracker
    participant Q as BullMQ (Redis)
    participant W as telemetryWorker
    participant DB as PostgreSQL
    participant D as Detectors / Ranker

    C->>A: GET /api/events/:id?action=CLICK
    A->>M: auth resolved (optionalAuth)
    M->>M: hash(ip), hash(user-agent), timestamp (ms)
    M->>Q: enqueue telemetry:event (non-blocking)
    M-->>A: next()
    A-->>C: HTTP response (never waits for persistence)
    Q->>W: job
    W->>DB: INSERT user_activity_telemetry
    D->>DB: read recent rows
    D->>D: build graph / score intent / compute boost
    D-->>A: risk decision or re-ranked results
```

Why queue it: telemetry must never add latency to a booking or search request.
The worker batches writes and retries on transient database failures.

### 3.2 Operational signals → adaptive controller

```mermaid
sequenceDiagram
    autonumber
    participant C as Client
    participant B as Booking service
    participant R as Redis
    participant L as Adaptive controller
    participant P as PostgreSQL
    participant M as Metrics list

    C->>B: POST /api/bookings/reserve
    B->>R: INCR booking:active_connections
    B->>L: decideAdaptiveLockStrategy(eventId)
    L->>R: ZREMRANGEBYSCORE + ZADD + ZCARD (10s window)
    L->>R: GET active_connections
    L-->>B: {strategy, contentionLevel, score, D, A}

    alt NONE
        B->>P: optimistic status check + transaction
    else SOFT
        B->>R: SET seat:lock:<id> NX EX 30
        B->>P: verify + transaction
    else HARD
        B->>P: SELECT ... FOR UPDATE NOWAIT
    end

    B->>M: recordLockingMetric({strategy, latency, outcome})
    B-->>C: 201 or 409
```

The controller is a thin adapter: the policy itself is pure and lives in
[`lib/adaptive-locking`](../lib/adaptive-locking).

---

## 4. Adaptive locking states

```mermaid
stateDiagram-v2
    [*] --> Measuring
    Measuring --> Low: C <= 4 and D <= 2
    Measuring --> Medium: C < 20 and D < 10
    Measuring --> High: otherwise

    state "NONE — optimistic DB check" as Low
    state "SOFT — Redis lease + verify" as Medium
    state "HARD — Postgres FOR UPDATE NOWAIT" as High

    Low --> Success: commit
    Medium --> Success: commit
    High --> Success: commit

    Low --> Conflict: status changed
    Medium --> Conflict: lease held / verify failed
    High --> Conflict: NOWAIT raises

    Conflict --> [*]
    Success --> [*]
```

---

## 5. PCCD streaming path

```mermaid
sequenceDiagram
    autonumber
    participant A as Client action
    participant E as PccdEngine
    participant R as Redis
    participant DB as PostgreSQL

    A->>E: ingestAction(seat_view / hold / checkout)
    E->>E: bin across Δ={2,10,60,300}s × {seat, section}
    E->>E: find co-active candidate pairs
    E->>E: leave-two-out q_b with herding φ
    E->>E: update pair evidence E_uv (mixture over ρ)
    E->>E: aggregate E_u = 1 + Σ(E_uv−1)/(N_pop−1)
    E->>R: SET E:<event>:<account> (TTL 1h)
    E-->>A: enforcement level (L0–L3) + reasons

    Note over E,DB: On run completion
    E->>DB: persist pairs, alarms, outcomes (p2_*)
```

The gate check on the booking hot path reads Redis first and falls back to
in-memory state, so detection does not add a database query to checkout.

---

## 6. Offline ticket verification

```mermaid
sequenceDiagram
    autonumber
    participant T as Ticket holder
    participant S as Scanner (offline)
    participant API as Eventa API

    T->>S: show rotating 6-digit code
    S->>S: verifyTOTP(seed, code, clock)
    alt valid (current or -1 window)
        S-->>T: admit + record consumed window
    else invalid / expired
        S-->>T: reject
    end
    Note over S,API: When connectivity returns
    S->>API: reconcile consumed windows (single-use state)
```

Online validation still exists and adds the database checks (event match,
ticket status, already-used). The offline path is the resilience layer, not a
replacement for reconciliation.

---

## 7. Data model (core)

```mermaid
erDiagram
    USERS ||--o{ EVENTS : organizes
    USERS ||--o{ BOOKINGS : places
    USERS ||--o{ TICKETS : owns
    USERS ||--o{ WALLETS : has
    EVENTS ||--o{ SEAT_CATEGORIES : contains
    EVENTS ||--o{ SEATS : contains
    EVENTS ||--o{ BOOKINGS : receives
    BOOKINGS ||--o{ BOOKING_SEATS : includes
    BOOKINGS ||--o{ TICKETS : generates
    SEATS ||--o{ BOOKING_SEATS : reserved_as
    SEATS ||--o{ TICKETS : issued_for
    TICKETS ||--o{ TICKET_TRANSFERS : transferred
    TICKETS ||--o{ MARKETPLACE_LISTINGS : resold
    USERS ||--o{ USER_ACTIVITY_TELEMETRY : produces
    EVENTS ||--o{ USER_ACTIVITY_TELEMETRY : receives

    USERS {
        uuid id PK
        text email
        text role
        boolean is_flagged_bot
        numeric intent_score
    }
    EVENTS {
        uuid id PK
        text title
        text status
        int popularity
    }
    BOOKINGS {
        uuid id PK
        text status
        text lock_strategy
        numeric intent_score_at_booking
    }
    TICKETS {
        uuid id PK
        text status
        varchar shared_secret_seed
        boolean is_locked
    }
    USER_ACTIVITY_TELEMETRY {
        uuid id PK
        uuid user_id
        uuid event_id
        text action_type
        bigint click_timestamp
        varchar ip_hash
    }
```

Research-only tables (`p2_runs`, `p2_actions`, `p2_pair_evidence`, `p2_alarms`,
`p2_outcomes`, `p2_labels`, `p2_evidence_trace`) are intentionally omitted here;
they are documented in [`PILLAR2_RESEARCH_DESIGN.md`](PILLAR2_RESEARCH_DESIGN.md).

---

## 8. API request pipeline

```mermaid
flowchart LR
    REQ["Request"] --> CORS["CORS allow-list"]
    CORS --> HELMET["Helmet"]
    HELMET --> BODY["Body parser"]
    BODY --> AUTH["optionalAuth / requireAuth"]
    AUTH --> VALID["Validation"]
    VALID --> CTRL["Controller"]
    CTRL --> SVC["Service"]
    SVC --> LOCKS["Locks / detection"]
    LOCKS --> DB[("DB")]
    SVC --> RES["Response"]
    RES --> ERR["errorHandler"]
```

Rules of thumb:

- Controllers translate HTTP; services own business logic.
- Locks and detection never trust client-supplied identity.
- Errors flow through a single handler with a stable JSON shape.

---

## 9. Deployment topology

```mermaid
flowchart TD
    LB["Load balancer / reverse proxy"]
    API1["API instance 1"]
    API2["API instance 2"]
    W1["Worker instance"]
    PG[("PostgreSQL primary")]
    PGR[("Read replica (optional)")]
    RD[("Redis")]
    MS[("MeiliSearch")]

    LB --> API1
    LB --> API2
    API1 --> PG
    API2 --> PG
    API1 --> PGR
    API2 --> PGR
    API1 --> RD
    API2 --> RD
    API1 --> MS
    API2 --> MS
    RD --> W1
    W1 --> PG
```

Notes:

- Redis must be shared by all API instances, otherwise contention signals and
  leases are per-instance.
- Workers can scale independently; BullMQ provides at-least-once delivery.
- MeiliSearch is optional. Search degrades to PostgreSQL, with a latency cost.

---

## 10. Failure modes and fallbacks

| Failure | Behavior | Recovery |
| :--- | :--- | :--- |
| Redis unavailable | Adaptive controller returns `0` signals → conservative `SOFT` path; seat locks fall back to DB constraints | Reconnect; leases expire |
| MeiliSearch down | Search service catches and uses SQL `ILIKE` fallback | Reindex via sync script |
| Postgres primary down | Mutating endpoints return `503`; health reports degraded | Failover / restart |
| Worker crash | Jobs remain in BullMQ; telemetry delayed, not lost | Worker restart |
| Payment webhook replay | Idempotent confirmation keyed by booking state | No duplicate tickets |
| Venue network down | Scanner verifies TOTP offline | Reconcile windows on reconnect |
| Detection false positive | Explainable reasons allow manual review | Adjust threshold / allow-list |

---

## 11. Research endpoints

| Endpoint | Purpose |
| :--- | :--- |
| `GET /api/admin/research/bot-analysis` | Graph clusters, intent scores, flagged users |
| `GET /api/admin/research/pccd-analysis` | Pair evidence, alarms, outcomes for a run |
| `GET /api/admin/research/locking-metrics` | Contention decisions and booking latency |
| `GET /api/admin/research/benchmark-results` | Checked-in benchmark artifact |

These endpoints are for evaluation and demos. Put them behind admin auth or a
private network before exposing a deployment.
