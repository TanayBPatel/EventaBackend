# Contributing to Eventa

Thanks for considering a contribution. Eventa is both a working ticketing
backend and a research platform, so we care about **correctness, reproducibility,
and explainability** as much as features.

This guide covers local setup, the research workflow, the telemetry environment,
testing, and what we look for in a pull request.

---

## 1. Project layout

| Path | Purpose |
| :--- | :--- |
| `src/` | Application (Express modules, jobs, queues, middleware) |
| `lib/` | Publish-ready research packages (pure, zero-dependency cores) |
| `tests/` | Unit tests, integration tests, research benchmarks |
| `scripts/` | Seeds, audits, demos, verification helpers |
| `docs/` | Architecture, algorithms, literature, viva notes |
| `data/` | Checked-in benchmark artifacts used by the research API |

A useful mental model: `lib/` holds the **ideas**, `src/` connects them to
Postgres, Redis, and HTTP, and `tests/` proves both layers.

---

## 2. Prerequisites

- Node.js **20+** (`.nvmrc` is provided — `nvm use`)
- PostgreSQL **14+** (local, Docker, or Supabase)
- Redis **6+**
- MeiliSearch **1.x** (optional; search falls back to PostgreSQL)

Quick local services with Docker:

```bash
docker run --name eventa-pg -e POSTGRES_PASSWORD=postgres -p 5432:5432 -d postgres:16
docker run --name eventa-redis -p 6379:6379 -d redis:7
docker run --name eventa-meili -p 7700:7700 -e MEILI_MASTER_KEY=devkey -d getmeili/meilisearch:v1.9
```

---

## 3. Local setup

```bash
git clone https://github.com/TanayBPatel/EventaBackend.git
cd EventaBackend
cp .env.example .env
npm install
npm run migrate
npm run seed
npm run dev
```

Verify the API:

```bash
curl http://localhost:5000/api/health
```

### Environment variables

See [`.env.example`](.env.example) for the full list. The important ones:

| Variable | Required | Notes |
| :--- | :---: | :--- |
| `DATABASE_URL` | ✅ | PostgreSQL connection string |
| `REDIS_URL` | ✅ | Adaptive locking, BullMQ, telemetry |
| `JWT_SECRET` | ✅ | Use a long random value outside local dev |
| `FRONTEND_URL` | recommended | Used in CORS and email links |
| `MEILI_URL` / `MEILI_MASTER_KEY` | optional | Falls back to PostgreSQL |
| `POLAR_*` | optional | Needed only for checkout/webhook flows |
| `MAIL_*` | optional | Email logs to the console when unset |
| `RESEARCH_DASHBOARD_PUBLIC` | optional | `true` opens `/api/admin/research/*` without login for a local demo; ADMIN-only otherwise |

Never commit `.env` files or real credentials.

---

## 4. The telemetry environment

Eventa's bot-detection and ranking pillars depend on an append-only interaction
stream. Here is the complete path from a request to a research decision.

### 4.1 Capture

- `src/middleware/telemetryLogger.js` records authenticated page/event activity.
- `src/middleware/interactionTracker.js` records fine-grained actions
  (`VIEW`, `CLICK`, `PAN`, `HOVER`, `CART`).
- Both enqueue jobs onto the BullMQ `notifications` queue. They never block the
  HTTP request.

### 4.2 Persist

- `src/jobs/telemetryWorker.js` consumes the queue and writes to
  `user_activity_telemetry` (`telemetry:event`) and `user_activities`
  (`interaction:event`).
- The worker is started by `src/app.js`; in production, run it alongside the API.

### 4.3 Consume

| Consumer | Reads | Produces |
| :--- | :--- | :--- |
| `src/utils/botDetectionEngine.js` | telemetry + users + events | intent scores, flags, activity tables |
| `src/modules/botDetection/PccdEngine.js` | streaming scarce actions | per-pair evidence, alarms, enforcement levels |
| `src/utils/rankingEngine.js` (`lib/intent-ranking`) | recent telemetry | session boost maps for search |
| `src/modules/bookings/adaptiveController.js` | Redis counters | lock strategy metrics |

### 4.4 Verify locally

```bash
# 1. Run the API + worker
npm run dev

# 2. Generate realistic telemetry (research fixture)
npm run seed:research

# 3. Inspect the analysis endpoints
curl http://localhost:5000/api/admin/research/bot-analysis
curl http://localhost:5000/api/admin/research/locking-metrics
```

Research tables (`p2_*`) are created by the migration/seed scripts. The PCCD
engine deliberately reads **only** the action stream and never `p2_labels`
during detection; labels are used only for evaluation.

### 4.5 Reproducibility rules

- Seed data must be deterministic or explicitly seeded.
- Experiments write artifacts to `data/` (JSON + CSV) so reviewers can diff runs.
- Any change to a threshold, formula, or weight must update
  [`docs/ALGORITHMS.md`](docs/ALGORITHMS.md) and the matching unit test.

---

## 5. Research workflow

```bash
npm run seed:research        # telemetry + events for analysis
npm run verify:bot-detection # graph detector sanity check
npm run benchmark:pccd       # PCCD vs baselines, writes data/
npm run demo:pccd            # reproducible PCCD demo run
npm run demo:final           # intent score + TOTP + ranking walkthrough
```

When adding or changing a pillar:

1. Add a pure function to the relevant `lib/*` package.
2. Add a unit test to `tests/lib.test.js` (zero external services).
3. Wire it into `src/` through a thin facade.
4. Update `docs/ALGORITHMS.md` with the formula and rationale.
5. If it changes behavior, add a row to `COMPARISON.md`.

---

## 6. Testing

| Command | Requires services? | What it covers |
| :--- | :---: | :--- |
| `npm test` | ❌ | Pure logic for all four pillars |
| `npm run test:pccd` | ❌ | PCCD H0/H1 + martingale invariants |
| `npm run test:pillars` | ❌ | Legacy unit tests through `src/` facades |
| `npm run test:regression` | DB | Search + lifecycle regression |
| `node tests/integration_concurrency.js` | DB + Redis | Race-condition behavior |
| `node tests/integration_qr_validation.js` | DB | Online + offline QR flows |
| `node tests/integration_bot_detection.js` | DB | End-to-end detection |

Integration scripts print explicit pass/fail lines and are intended to be run
against a seeded local database. Do not point them at production.

CI runs `npm ci`, `npm test`, and `npm run test:pccd` on every push and PR.

---

## 7. Developing the `lib/*` packages

- Keep the core **pure**: no `pg`, `redis`, `express`, or network calls.
- Add JSDoc that explains **why**, not just what.
- Add a test before wiring it into `src/`.
- Bump the package's own `version` when behavior changes.
- Check publishability with:

```bash
npm pack --dry-run --workspace @tanaybpatel/adaptive-locking
```

Each package is independently publishable (`publishConfig.access: public`).
Coordinate with a maintainer before actually publishing.

---

## 8. Code style

- ES modules, named exports, async/await.
- Keep functions small and single-purpose; prefer pure helpers.
- Parameterized SQL only — never string-interpolate user input.
- Never log secrets, raw IPs, or tokens; hash sensitive identifiers.
- Match the existing comment density and naming.
- Security-sensitive changes (auth, payments, lock acquisition, QR validation)
  need a second reviewer.

---

## 9. Commit & PR conventions

Use clear, scoped commit messages:

```text
feat(lib/adaptive-locking): add hysteresis to strategy flapping
fix(bookings): release Redis lease when DB transaction fails
docs(algorithms): clarify PCCD leave-two-out estimator
test(pccd): assert Ville threshold boundary
```

A pull request should:

- Explain the problem and the chosen approach.
- Link related issues.
- Include tests (or explain why none are possible).
- Update docs when behavior changes.
- Pass CI without warnings.

Small, focused PRs are reviewed faster than large mixed changes.

---

## 10. Reporting bugs & security issues

- Functional bugs: open a GitHub issue with reproduction steps, expected vs
  actual behavior, and relevant logs (redact secrets).
- Security issues: **do not open a public issue**. Follow
  [`SECURITY.md`](SECURITY.md).

---

## 11. Code of conduct

Be respectful, assume good intent, and critique ideas rather than people.
Harassment or discrimination is not tolerated. Maintainers may remove comments,
commits, or contributions that violate these expectations.

---

Thank you for helping make Eventa better — and for keeping the research honest.
