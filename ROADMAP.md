# Eventa Roadmap

This roadmap separates **product hardening** from **research milestones** so
contributors can see what is shipped, what is next, and what is deliberately out
of scope for now. The detailed audit lives in
[`docs/RESEARCH_ROADMAP.md`](docs/RESEARCH_ROADMAP.md).

---

## Research pillars

| Pillar | Status | Evidence |
| :--- | :---: | :--- |
| Adaptive Locking | ✅ Shipped | Contention metrics, strategy selection, benchmark harness |
| Coordinated Bot Detection (graph) | ✅ Shipped | Intent Score, explainable risk model, ablation baselines |
| Coordination Detection (PCCD e-process) | ✅ Shipped | H0/H1 tests, martingale invariants, research API |
| Offline TOTP Tickets | ✅ Shipped | 15s rotation, ±1 window skew, offline verifier |
| Intent Ranking | ✅ Shipped | Recency decay, bounded boost, reranking tests |

### Next research work

- [ ] Public benchmark script that replays a fixed trace end-to-end and emits a
      single reproducible report.
- [ ] Calibrate adaptive-locking thresholds on a larger synthetic arrival model.
- [ ] Add a formal write-up of the PCCD false-alarm bound (Ville's inequality)
      with simulation plots.
- [ ] Evaluate intent ranking with a real A/B harness (CTR + booking lift).
- [ ] Publish the four `lib/*` packages to npm after external review.

---

## Product hardening

### Shipped

- [x] JWT + better-auth sessions with USER / ORGANIZER / ADMIN roles
- [x] Event, seat, booking, ticket, transfer, and marketplace flows
- [x] Polar checkout + signed webhooks with idempotent confirmation
- [x] MeiliSearch search with PostgreSQL fallback
- [x] BullMQ workers for email, notifications, and telemetry
- [x] Wallet ledger with row-level locking
- [x] Audit logs, scan logs, and research endpoints

### Next

- [ ] Real email provider (SendGrid / AWS SES) behind a provider interface
- [ ] File upload for event banners (S3-compatible storage)
- [ ] Refund and cancellation policy engine
- [ ] Waiting list for sold-out events
- [ ] Organizer analytics dashboard
- [ ] Rate limiting at the edge (Redis token bucket)
- [ ] OpenAPI specification generated from route schemas
- [ ] Container images + one-command local stack (`docker compose`)

### Later / exploratory

- [ ] Service extraction for search and notifications
- [ ] Multi-region read replicas
- [ ] WebSocket fan-out for live seat maps
- [ ] Social sharing and referral tracking

---

## How to propose a roadmap item

Open an issue with:

1. The problem and who it affects.
2. The smallest useful version.
3. How we would know it worked (metric or test).
4. Any research or security implications.

Items that come with a test plan and a docs update move fastest.
