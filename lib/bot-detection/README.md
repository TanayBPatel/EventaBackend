# @tanaybpatel/bot-detection

Graph-based coordination detection and explainable intent scoring.

Per-IP rate limits miss distributed scalper rings. Naive graph density flags a
legitimate front-row crowd as bots. This package models **users × scarce
targets** as a bipartite graph and combines structural density with temporal
cohesion into a single **Synchronized Intent Score**, then blends it with
physical request signals into an explainable risk decision.

## Install

```bash
npm install @tanaybpatel/bot-detection
```

> Published to GitHub Packages. Configure the @tanaybpatel scope and a token first — see the [repo README](../../README.md).

## Usage

```js
import {
  buildBipartiteGraph,
  calculateIntentScore,
  scoreRiskSignals,
} from '@tanaybpatel/bot-detection';

const clusters = buildBipartiteGraph(telemetryRows);
const score = calculateIntentScore(clusters['ip-hash-a']);
// 0.0 (independent humans) … 1.0 (synchronized ring)

const decision = scoreRiskSignals({
  clusterIntentScore: score,
  burstRequestCount: 24,
  minInterArrivalMs: 18,
  requestVelocityPerSec: 14,
  repeatedTargetRatio: 0.92,
  sharedIpAccountCount: 4,
  coTargetingGroupSize: 4,
  isHistoricallyFlagged: false,
});
// { allowed: false, isBot: true, riskScore: 1, riskLevel: 'CRITICAL', reasons: [...] }
```

## Intent Score

```
S_is = ( |E_sub| / (|V_user| × |V_target|) ) × exp( −σ² / 5·10^8 )
```

- **Density** rewards complete saturation of a small target set.
- **Temporal cohesion** discounts dense-but-human-paced traffic.

It is scale-free and explainable. See
[`docs/ALGORITHMS.md`](../../docs/ALGORITHMS.md#2-synchronized-intent-score)
for the full derivation, and the streaming PCCD e-process in
[`docs/ALGORITHMS.md`](../../docs/ALGORITHMS.md#3-popularity-calibrated-coordination-detection-pccd).

## License

Apache-2.0
