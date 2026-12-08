# Ecosystem Impact — Requirements Traceability

This checklist maps every requested "professional polish / ecosystem impact"
change to the files and commands that satisfy it. Use it as a review artifact.

## 1. Professional polish

| Requirement | Status | Evidence |
| :--- | :---: | :--- |
| Add `CONTRIBUTING.md` with research scripts + telemetry setup | ✅ | [`CONTRIBUTING.md`](../CONTRIBUTING.md) |
| Move roadmap out of README | ✅ | [`ROADMAP.md`](../ROADMAP.md) |
| Add "Why Eventa?" with the 4 pillars in plain English | ✅ | [`README.md`](../README.md#-why-eventa) |
| Add tech-stack badges (Node, PostgreSQL, Redis, MeiliSearch) | ✅ | [`README.md`](../README.md) header |
| Clean root directory | ✅ | Root now contains only project files; cookies/test output/Meili data removed; docs moved to `docs/`; socket demo moved to `examples/` |
| No committed `.env` files | ✅ | [`.gitignore`](../.gitignore) + [`.env.example`](../.env.example) |
| License is MIT/Apache/GPL | ✅ | Apache-2.0 in [`LICENSE`](../LICENSE), [`NOTICE`](../NOTICE), `package.json` |

## 2. Extractable components

| Requirement | Status | Evidence |
| :--- | :---: | :--- |
| `lib/adaptive-locking/` | ✅ | [`lib/adaptive-locking`](../lib/adaptive-locking) |
| `lib/bot-detection/` | ✅ | [`lib/bot-detection`](../lib/bot-detection) |
| `lib/totp-qr/` | ✅ | [`lib/totp-qr`](../lib/totp-qr) |
| `lib/intent-ranking/` | ✅ | [`lib/intent-ranking`](../lib/intent-ranking) |
| Standalone `package.json` per module | ✅ | Each package has name, version, exports, files, license |
| Publish-ready npm metadata | ✅ | `publishConfig.access: public`; verified with `npm run pack:libs` |
| App still works through thin facades | ✅ | `src/utils/*` and `src/modules/bookings/adaptiveController.js` re-export/consume `lib/*` |

## 3. Documentation & research angle

| Requirement | Status | Evidence |
| :--- | :---: | :--- |
| `docs/ALGORITHMS.md` with formulas | ✅ | [`docs/ALGORITHMS.md`](ALGORITHMS.md) |
| `docs/ARCHITECTURE.md` with Mermaid telemetry flow | ✅ | [`docs/ARCHITECTURE.md`](ARCHITECTURE.md) |
| JSDoc explaining *why* on key functions | ✅ | `calculateIntentScore`, `scoreRiskSignals`, `decideLockStrategyFromSignals`, `verifyTOTP`, `rerankEvents` |
| Documentation index | ✅ | [`docs/README.md`](README.md) |

## 4. Active maintenance

| Requirement | Status | Evidence |
| :--- | :---: | :--- |
| Recent commit | ✅ (local) | This change set; push with `git push origin main` |
| GitHub Actions CI | ✅ | [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) |
| CI runs tests | ✅ | `npm test` + `npm run test:pccd` + package pack dry-run |

## 5. Gap in the ecosystem

| Requirement | Status | Evidence |
| :--- | :---: | :--- |
| `COMPARISON.md` vs existing solutions | ✅ | [`COMPARISON.md`](../COMPARISON.md) |
| Adaptive locking vs standard Redis locks | ✅ | [`COMPARISON.md`](../COMPARISON.md#1-adaptive-locking-vs-standard-redis-locks) |
| Detection vs rate limiting/heuristics | ✅ | [`COMPARISON.md`](../COMPARISON.md#2-coordinated-bot-detection-vs-rate-limiting-and-graph-heuristics) |
| Honest limitations stated | ✅ | Each comparison section has a "Honest limitations" block |

## Reproduce locally

```bash
npm ci
npm test                 # 25 zero-dependency tests
npm run test:pillars     # 10 facade tests
npm run test:pccd        # 6 PCCD invariants
npm run pack:libs        # confirms all four packages are publishable
```

## Manual follow-ups (outside the repository)

1. `git push origin main` to satisfy the recent-activity check.
2. Optionally publish the four packages after maintainer review:
   ```bash
   npm publish --workspace @tanaybpatel/adaptive-locking
   npm publish --workspace @tanaybpatel/bot-detection
   npm publish --workspace @tanaybpatel/totp-qr
   npm publish --workspace @tanaybpatel/intent-ranking
   ```
3. Enable branch protection and require the CI workflow before merging.
