<div align="center">

# 🎟️ Eventa

**Research-grade event ticketing infrastructure — built to survive flash sales, scalper rings, flaky venue networks, and session-blind search.**

[![CI](https://github.com/TanayBPatel/EventaBackend/actions/workflows/ci.yml/badge.svg)](https://github.com/TanayBPatel/EventaBackend/actions/workflows/ci.yml)
[![License: Apache 2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A520-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white)](https://www.postgresql.org)
[![Redis](https://img.shields.io/badge/Redis-7-DC382D?logo=redis&logoColor=white)](https://redis.io)
[![MeiliSearch](https://img.shields.io/badge/MeiliSearch-1.x-FF5CAA?logo=meilisearch&logoColor=white)](https://www.meilisearch.com)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)

[Why Eventa?](#-why-eventa) · [Quick start](#-quick-start) · [Research](#-research--reproducibility) · [Modules](#-extractable-modules) · [Docs](#-documentation) · [Contributing](CONTRIBUTING.md)

</div>

---

## 🚀 Why Eventa?

Eventa began as a full-stack ticketing backend and grew into a testbed for four problems that every high-load marketplace eventually hits. Each pillar is **implemented, instrumented, and backed by reproducible experiments** — not a slide deck.

| Pillar | The plain-English question | Eventa's answer |
| :--- | :--- | :--- |
| **1. Adaptive Locking** | *Why pay for a distributed lock when nobody else is booking — and why risk a double-booking when everyone is?* | Measure per-event demand + global concurrency, then pick the lightest safe strategy: optimistic DB check → Redis lease → Postgres `FOR UPDATE NOWAIT`. |
| **2. Coordinated Bot Detection** | *How do you catch a scalper ring that looks like ten independent users — without banning a genuine front-row crowd?* | Model users × scarce seats as a bipartite graph, combine density with temporal cohesion, and stream a sequential e-process (PCCD) for calibrated, explainable alarms. |
| **3. Offline TOTP Tickets** | *What happens when 20,000 people arrive and the venue Wi-Fi dies?* | Rotate a 6-digit code every 15 seconds; scanners verify it offline with a shared secret, so screenshots expire and entry never blocks on the network. |
| **4. Intent Ranking** | *Can recent behavior improve search without letting one click-fest hijack the feed?* | Blend recency-decayed interaction strength into relevance through a saturating `tanh` boost — personalized, bounded, and relevance-safe. |

The four modules are deliberately **extractable**. They live in `lib/` as publish-ready npm packages with zero-dependency pure cores, so the ideas are useful beyond Eventa.

---

## ✨ What's inside

- **Ticketing lifecycle** — events, seat categories, seat maps, reservations, bookings, tickets, transfers, and resale marketplace.
- **Payments** — Polar checkout + signed webhooks with idempotent confirmation (mock-friendly for local development).
- **Search** — MeiliSearch with automatic PostgreSQL fallback and typo tolerance.
- **Async backbone** — BullMQ + Redis workers for email, notifications, telemetry, and scheduled jobs.
- **Wallet & resale** — double-entry ledger, row-level locking, ticket invalidation/re-issue on resale.
- **Observability** — structured audit logs, scan logs, contention metrics, and research endpoints.
- **Security** — better-auth sessions, bcrypt, Helmet, CORS allow-list, parameterized SQL, signed QR payloads.
- **Research tooling** — seeds, benchmarks, ablations, and dashboards under `tests/`, `scripts/`, and `/api/admin/research/*`.

---

## 🏗️ Architecture at a glance

```mermaid
flowchart LR
    C[Client] -->|REST / Socket.IO| API[Express API]
    API --> AUTH[Auth & RBAC]
    API --> BOOK[Bookings]
    API --> SEARCH[Search]
    API --> SCAN[Scan / Entry]

    BOOK --> LOCK{{Adaptive Lock Controller}}
    LOCK -->|LOW| DB[(PostgreSQL)]
    LOCK -->|MEDIUM / HIGH| REDIS[(Redis)]
    BOOK --> PCCD{{PCCD / Graph Detection}}

    API -->|enqueue| QUEUE[(BullMQ)]
    QUEUE --> WORKERS[Workers · telemetry · email · notifications]
    WORKERS --> DB

    SEARCH --> MEILI[(MeiliSearch)]
    SEARCH -. fallback .-> DB
    SCAN --> TOTP[Offline TOTP verifier]
```

The full data-flow, telemetry pipeline, and deployment views are in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

---

## ⚡ Quick start

### Prerequisites

- **Node.js 20+** (see `.nvmrc`)
- **PostgreSQL 14+** and **Redis 6+**, or just **Docker**: `npm run db:up`
  starts both from [`docker-compose.yml`](docker-compose.yml)
- **MeiliSearch** (optional — search falls back to PostgreSQL)

### 1. Install

```bash
git clone https://github.com/TanayBPatel/EventaBackend.git
cd EventaBackend
cp .env.example .env      # defaults match docker-compose; set BETTER_AUTH_SECRET
npm install
```

### 2. Prepare the database

```bash
npm run db:up             # Postgres 16 + Redis 7 (loads src/database/schema.sql)
npm run migrate           # additive, non-destructive schema patches
npm run seed              # cities, categories, demo users, sample events
```

Using your own Postgres (e.g. Supabase)? Run `npm run db:schema` before
`npm run migrate` to create the base tables.

### 3. Run

```bash
npm run dev               # http://localhost:5000
curl http://localhost:5000/api/health
```

Production-style start (no watcher): `npm start`.

### Demo accounts (after `npm run seed`)

| Role | Email |
| :--- | :--- |
| User | `demo.user@eventa.test` |
| Organizer | `demo.organizer@eventa.test` |
| Admin | `demo.admin@eventa.test` |

All demo accounts share one password, taken from `SEED_USER_PASSWORD` when you run
the seed (minimum 8 characters). If it is unset, the seed uses the default
`eventa-demo-password` and prints it at the end of the run.

```bash
SEED_USER_PASSWORD='choose-your-own-password' npm run seed
```

> These are local demo credentials. Change them before exposing any deployment.

### Background workers

Run these in separate terminals (or under a process manager):

```bash
npm run jobs:seats          # release expired seat locks
npm run jobs:tickets        # lock tickets + issue QR secrets 24h before events
npm run jobs:notifications  # send queued reminders / emails
```

---

## 🔬 Research & reproducibility

All pure research logic is tested without external services:

```bash
npm test                    # 25 zero-dependency tests across all 4 pillars
npm run test:pccd           # PCCD engine: H0 false-positive, H1 detection, martingale invariants
npm run benchmark:pccd      # head-to-head PCCD vs rate / graph baselines
npm run demo:pccd           # seed a reproducible PCCD research run
npm run verify:bot-detection
npm run demo:final          # end-to-end demo of intent score, TOTP, ranking
```

Checked-in results live in [`data/`](data/) and are served by
`GET /api/admin/research/benchmark-results` and
`GET /api/admin/research/locking-metrics`.

The `/api/admin/research/*` endpoints and the Bull Board UI at `/admin/queues`
require a signed-in `ADMIN` user. To browse the research dashboard locally
without an admin account, set `RESEARCH_DASHBOARD_PUBLIC=true` in `.env`
(never in production: the responses include account names and emails).

**Graph detector benchmark** (`data/research_experiment_results.csv`):

| Method | Precision | Recall | F1 | FPR | Latency |
| :--- | ---: | ---: | ---: | ---: | ---: |
| Rate baseline | 1.000 | 0.647 | 0.786 | 0.000 | 0.11 ms |
| Non-graph multi-signal | 1.000 | 0.647 | 0.786 | 0.000 | 0.24 ms |
| **Proposed graph method** | **1.000** | **1.000** | **1.000** | **0.000** | **0.21 ms** |

The mathematical definitions, thresholds, and proofs live in
[`docs/ALGORITHMS.md`](docs/ALGORITHMS.md). The comparison against standard
approaches lives in [`COMPARISON.md`](COMPARISON.md).

---

## 📦 Extractable modules

Each package has its own `package.json`, README, and zero-dependency core. They
are wired into the app through thin facades in `src/`, and are published to
GitHub Packages under the `@tanaybpatel/*` scope.

| Package | What it solves | Source |
| :--- | :--- | :--- |
| `@tanaybpatel/adaptive-locking` | Contention-aware lock strategy selection | [`lib/adaptive-locking`](lib/adaptive-locking) |
| `@tanaybpatel/bot-detection` | Bipartite graph + explainable intent scoring | [`lib/bot-detection`](lib/bot-detection) |
| `@tanaybpatel/totp-qr` | Time-sliced, offline-verifiable ticket codes | [`lib/totp-qr`](lib/totp-qr) |
| `@tanaybpatel/intent-ranking` | Session-aware, bounded re-ranking | [`lib/intent-ranking`](lib/intent-ranking) |

```bash
# GitHub Packages requires an authenticated token, even for public packages.
npm config set @tanaybpatel:registry https://npm.pkg.github.com
npm config set //npm.pkg.github.com/:_authToken "$GITHUB_TOKEN"

# Example: reuse the lock policy in another service
npm install @tanaybpatel/adaptive-locking
```

```js
import { decideLockStrategyFromSignals } from '@tanaybpatel/adaptive-locking';

const { strategy } = decideLockStrategyFromSignals({
  eventDemand: 12,
  activeConnections: 3,
}); // 'HARD'
```

---

## 🧰 Tech stack

| Layer | Technology | Role |
| :--- | :--- | :--- |
| Runtime | **Node.js 20+** (ESM) | Application runtime |
| API | **Express 4** | REST + middleware pipeline |
| Database | **PostgreSQL** | Source of truth, transactions, row locks |
| Cache / locks | **Redis** | Adaptive leases, sliding windows, BullMQ |
| Search | **MeiliSearch** | Typo-tolerant full-text search |
| Queues | **BullMQ** | Email, notifications, telemetry workers |
| Realtime | **Socket.IO** | Live notifications / scan updates |
| Auth | **better-auth + bcrypt** | Sessions and RBAC |
| Payments | **Polar** | Checkout + signed webhooks |
| Docs | **Markdown + Mermaid** | Architecture and algorithms |

---

## 🗂️ Project structure

```text
.
├── .github/workflows/     # CI (tests on every push / PR)
├── data/                  # Checked-in research artifacts (benchmarks)
├── docs/                  # Architecture, algorithms, roadmap, literature
├── examples/              # Small runnable examples (socket test page)
├── lib/                   # Publish-ready research packages
│   ├── adaptive-locking/
│   ├── bot-detection/
│   ├── intent-ranking/
│   └── totp-qr/
├── scripts/               # Seeds, audits, demos, verification
├── src/
│   ├── config/            # env, db, redis, meili, auth, polar
│   ├── jobs/              # seat releaser, ticket locker, telemetry
│   ├── middleware/        # auth, telemetry, interaction tracking
│   ├── modules/           # auth, events, bookings, tickets, scan, ...
│   ├── queue/             # BullMQ producers / workers
│   └── utils/             # facades over lib/* + QR/email helpers
├── tests/                 # Unit + integration + research benchmarks
├── CONTRIBUTING.md
├── COMPARISON.md
├── ROADMAP.md
└── SECURITY.md
```

---

## 📚 Documentation

| Document | What you'll find |
| :--- | :--- |
| [`docs/ALGORITHMS.md`](docs/ALGORITHMS.md) | Intent Score, PCCD e-process, adaptive thresholds, TOTP, ranking formulas |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Mermaid diagrams for telemetry, locking, detection, and deployment |
| [`COMPARISON.md`](COMPARISON.md) | How Eventa differs from standard Redis locks and rate limiters |
| [`ROADMAP.md`](ROADMAP.md) | Product and research roadmap |
| [`docs/VERIFICATION.md`](docs/VERIFICATION.md) | Requirements traceability checklist for reviewers |
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | Setup, research scripts, telemetry environment, PR process |
| [`SECURITY.md`](SECURITY.md) | Threat model and vulnerability reporting |
| [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md) | Community standards and how to report conduct issues |
| [`docs/VIVA_HIGHLIGHTS.md`](docs/VIVA_HIGHLIGHTS.md) | Concise technical talking points |
| [`docs/LITERATURE_REVIEW.md`](docs/LITERATURE_REVIEW.md) | Research gap analysis |

---

## 🧪 CI

Every push and pull request runs [`.github/workflows/ci.yml`](.github/workflows/ci.yml):

1. Lint with ESLint (`npm run lint`)
2. Run the unit, access-control and config tests (`npm test`) and the PCCD
   invariants (`npm run test:pccd`) on Node 20 and 22
3. Run the integration suite (`npm run test:integration`) and the seed scripts
   against Postgres 16 + Redis 7 service containers

---

## 🤝 Contributing

We welcome issues and pull requests. Start with
[`CONTRIBUTING.md`](CONTRIBUTING.md) — it covers local setup, the research
scripts, the telemetry environment, and our review conventions.

Please also read [`SECURITY.md`](SECURITY.md) before reporting a vulnerability.
By participating, you agree to follow our [Code of Conduct](CODE_OF_CONDUCT.md).

---

## 📄 License

Licensed under the **Apache License 2.0**. See [`LICENSE`](LICENSE).

---

<div align="center">

Built with care for scalable, fair, and resilient event experiences.

</div>
