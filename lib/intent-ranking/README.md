# @tanaybpatel/intent-ranking

Session-aware intent re-ranking for search and discovery feeds.

Classic relevance is session-blind: two users with the same query get the same
ordering even if one just spent 40 seconds inspecting a specific event. This
package adds a **bounded** session-intent boost so recent, high-intent actions
(CART > CLICK > VIEW) lift a result without letting personalization overwhelm
textual relevance.

## Install

```bash
npm install @tanaybpatel/intent-ranking
```

> Published to GitHub Packages. Configure the @tanaybpatel scope and a token first — see the [repo README](../../README.md).

## Usage

```js
import { buildSessionBoostMap, rerankEvents } from '@tanaybpatel/intent-ranking';

const boosts = buildSessionBoostMap(telemetryRows);
const ranked = rerankEvents(events, boosts, 0.25);

// each result gains:
// { session_boost, normalized_boost, base_score, final_score }
```

## Formula

```
strength(action)  ∈ { VIEW 0.2, CLICK 0.5, PAN 0.3, HOVER 0.15, CART 0.8, BOOK 1.0 }
recency(age)      = exp(−age / 300)
rawBoost(event)   = Σ strength × recency
final             = base + α · tanh(rawBoost)      α = 0.25 (capped at 0.35)
```

`tanh` saturates smoothly at 1, so a user who keeps clicking cannot let one event
take over the feed. The base relevance always remains the dominant term.

See [`docs/ALGORITHMS.md`](../../docs/ALGORITHMS.md#5-session-intent-ranking) for
the A/B evaluation design.

## License

Apache-2.0
