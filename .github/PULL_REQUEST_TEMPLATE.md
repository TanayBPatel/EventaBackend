## Summary

<!-- What does this PR change, and why? Explain the problem and the approach you chose. -->

## Linked issue

<!-- e.g. "Closes #123". If there is no issue, say why the change is needed. -->

Closes #

## Type of change

- [ ] Bug fix (non-breaking change that fixes an issue)
- [ ] New feature (non-breaking change that adds functionality)
- [ ] Breaking change (API, schema, or `lib/*` package behavior changes for existing users)
- [ ] Research change (threshold, formula, weight, or benchmark in a pillar)
- [ ] Refactor / performance (no behavior change)
- [ ] Documentation only
- [ ] CI / tooling / dependencies

## Area

<!-- Delete the ones that do not apply. -->

Bookings & adaptive locking · Bot detection / PCCD · Tickets & TOTP QR · Search & ranking · Auth · Payments / webhooks · Queues / notifications · Research API · `lib/*` packages · Docs · Other

## How was this tested?

<!-- Commands you ran and anything you checked by hand (e.g. integration scripts against a seeded local DB). -->

## Checklist

- [ ] `npm test` passes
- [ ] `npm run test:pccd` passes
- [ ] `npm run lint` passes
- [ ] New or changed behavior is covered by tests (or I explained above why that is not possible)
- [ ] No secrets committed: no `.env` files, tokens, cookies, or connection strings, and nothing sensitive is logged
- [ ] If I added or changed configuration, `.env.example` and the docs (`CONTRIBUTING.md` / `README.md`) are updated
- [ ] If I changed a threshold, formula, or weight, `docs/ALGORITHMS.md` and the matching unit test are updated
- [ ] If I changed a `lib/*` package's behavior, I bumped its `version` and checked `npm run pack:libs`
- [ ] Security-sensitive change (auth, payments, lock acquisition, QR validation)? I have requested a second reviewer

## Research results

<!--
Does this PR change any checked-in results in `data/`
(e.g. `research_experiment_results.csv`, `pccd_research_experiment_results.json`)?
If yes: say which command produced them (e.g. `npm run benchmark:pccd`), the seed used,
and summarize how the numbers moved. Update README.md / docs if the published tables change.
-->

- [ ] This PR does not change any results in `data/`
- [ ] This PR changes results in `data/` and I described the command, seed, and differences above
