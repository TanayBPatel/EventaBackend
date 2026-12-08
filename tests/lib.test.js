/**
 * Zero-dependency unit tests for Eventa's extractable research modules.
 *
 * These tests exercise only `lib/*`, so they run in CI (and locally) without a
 * database, Redis, Meilisearch, or even `npm install`.
 *
 * Run with: npm test
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  computeContentionScore,
  classifyContention,
  decideLockStrategyFromSignals,
} from '../lib/adaptive-locking/index.js';

import {
  buildBipartiteGraph,
  calculateTemporalVariance,
  calculateIntentScore,
  scoreRiskSignals,
} from '../lib/bot-detection/index.js';

import {
  TOTP_STEP_SECONDS,
  generateSharedSecretSeed,
  generateTOTP,
  verifyTOTP,
} from '../lib/totp-qr/index.js';

import {
  getInteractionStrength,
  calculateRecencyWeight,
  calculateSessionBoost,
  buildSessionBoostMap,
  rerankEvents,
} from '../lib/intent-ranking/index.js';

describe('Pillar 1 — Adaptive Locking', () => {
  test('blends event demand (x2) with global concurrency', () => {
    assert.equal(computeContentionScore({ eventDemand: 3, activeConnections: 2 }), 8);
    assert.equal(computeContentionScore({ eventDemand: 0, activeConnections: 0 }), 0);
  });

  test('LOW: quiet event selects the optimistic NONE strategy', () => {
    const decision = decideLockStrategyFromSignals({ eventDemand: 1, activeConnections: 2 });
    assert.equal(decision.strategy, 'NONE');
    assert.equal(decision.contentionLevel, 'LOW');
    assert.equal(decision.contentionScore, 4);
  });

  test('MEDIUM: moderate contention selects the Redis SOFT lease', () => {
    const decision = decideLockStrategyFromSignals({ eventDemand: 4, activeConnections: 3 });
    assert.equal(decision.strategy, 'SOFT');
    assert.equal(decision.contentionLevel, 'MEDIUM');
  });

  test('HIGH: flash-sale demand selects the Postgres HARD row lock', () => {
    const decision = decideLockStrategyFromSignals({ eventDemand: 12, activeConnections: 3 });
    assert.equal(decision.strategy, 'HARD');
    assert.equal(decision.contentionLevel, 'HIGH');
    assert.equal(decision.contentionScore, 27);
  });

  test('classifyContention requires both LOW conditions', () => {
    // Score is low but event demand alone is high → not LOW.
    assert.equal(classifyContention(4, 3).strategy, 'SOFT');
  });

  test('is deterministic and injectable for reproducible experiments', () => {
    const a = decideLockStrategyFromSignals({ eventDemand: 5, activeConnections: 5, now: 123 });
    const b = decideLockStrategyFromSignals({ eventDemand: 5, activeConnections: 5, now: 123 });
    assert.deepEqual(a, b);
    assert.equal(a.timestamp, 123);
  });
});

describe('Pillar 2 — Bot Detection Mathematics', () => {
  test('computeTemporalVariance returns exact variance', () => {
    const variance = calculateTemporalVariance([1000, 2000, 3000]);
    assert.ok(Math.abs(variance - (2_000_000 / 3)) < 1);
  });

  test('synchronized cluster scores far above a human-paced cluster', () => {
    const now = Date.now();
    const bot = {
      userIds: new Set(['bot1', 'bot2', 'bot3']),
      eventIds: new Set(['eventA']),
      edges: ['bot1:eventA', 'bot2:eventA', 'bot3:eventA'],
      timestamps: [now, now + 10, now + 20],
    };
    const human = {
      userIds: new Set(['user1', 'user2', 'user3']),
      eventIds: new Set(['eventA']),
      edges: ['user1:eventA', 'user2:eventA', 'user3:eventA'],
      timestamps: [now - 600_000, now - 300_000, now],
    };

    const botScore = calculateIntentScore(bot);
    const humanScore = calculateIntentScore(human);
    assert.ok(botScore > 0.8, `bot score ${botScore}`);
    assert.ok(humanScore < 0.3, `human score ${humanScore}`);
  });

  test('single-user clusters cannot be classified as coordinated', () => {
    const score = calculateIntentScore({
      userIds: new Set(['solo']),
      eventIds: new Set(['e1']),
      edges: ['solo:e1'],
      timestamps: [1, 2, 3],
    });
    assert.equal(score, 0);
  });

  test('buildBipartiteGraph groups telemetry by IP hash', () => {
    const clusters = buildBipartiteGraph([
      { ip_hash: 'ipA', user_id: 'u1', event_id: 'e1', click_timestamp: 1000, action_type: 'CLICK' },
      { ip_hash: 'ipA', user_id: 'u2', event_id: 'e1', click_timestamp: 1020, action_type: 'CLICK' },
      { ip_hash: 'ipB', user_id: 'u3', event_id: 'e2', click_timestamp: 5000, action_type: 'VIEW' },
    ]);

    assert.equal(Object.keys(clusters).length, 2);
    assert.equal(clusters.ipA.userIds.size, 2);
    assert.equal(clusters.ipA.edges.length, 2);
  });

  test('historically flagged accounts are blocked immediately', () => {
    const decision = scoreRiskSignals({ isHistoricallyFlagged: true });
    assert.equal(decision.isBot, true);
    assert.equal(decision.allowed, false);
    assert.equal(decision.riskScore, 1);
    assert.deepEqual(decision.reasons, ['HISTORICALLY_FLAGGED_BOT_ACCOUNT']);
  });

  test('superhuman bursts plus coordination produce a critical score', () => {
    const decision = scoreRiskSignals({
      isHistoricallyFlagged: false,
      clusterIntentScore: 0.9,
      burstRequestCount: 20,
      minInterArrivalMs: 12,
      requestVelocityPerSec: 15,
      repeatedTargetRatio: 0.95,
      sharedIpAccountCount: 4,
      coTargetingGroupSize: 4,
    });

    assert.equal(decision.isBot, true);
    assert.equal(decision.riskLevel, 'CRITICAL');
    assert.ok(decision.reasons.length >= 3);
  });

  test('quiet human telemetry stays allowed', () => {
    const decision = scoreRiskSignals({
      isHistoricallyFlagged: false,
      clusterIntentScore: 0,
      burstRequestCount: 3,
      minInterArrivalMs: 4_000,
      requestVelocityPerSec: 0.4,
      repeatedTargetRatio: 0.2,
      sharedIpAccountCount: 1,
      coTargetingGroupSize: 1,
    });

    assert.equal(decision.isBot, false);
    assert.equal(decision.allowed, true);
    assert.equal(decision.riskLevel, 'LOW');
  });

  test('decision threshold is configurable', () => {
    const signals = {
      isHistoricallyFlagged: false,
      clusterIntentScore: 0.6,
      burstRequestCount: 0,
      minInterArrivalMs: 999_999,
      requestVelocityPerSec: 0,
      repeatedTargetRatio: 0,
      sharedIpAccountCount: 1,
      coTargetingGroupSize: 0,
    };
    assert.equal(scoreRiskSignals(signals, { decisionThreshold: 0.9 }).isBot, false);
    assert.equal(scoreRiskSignals(signals, { decisionThreshold: 0.1 }).isBot, true);
  });
});

describe('Pillar 3 — Time-Sliced Offline TOTP', () => {
  test('generates a 32-hex (128-bit) shared secret', () => {
    const seed = generateSharedSecretSeed();
    assert.equal(seed.length, 32);
    assert.match(seed, /^[0-9a-f]{32}$/);
  });

  test('generates and verifies a 6-digit code in the current window', () => {
    const seed = generateSharedSecretSeed();
    const now = Date.UTC(2026, 0, 1, 12, 0, 0);
    const { totp, nextRotationIn } = generateTOTP(seed, now);

    assert.match(totp, /^\d{6}$/);
    assert.ok(nextRotationIn >= 1 && nextRotationIn <= TOTP_STEP_SECONDS);

    const verdict = verifyTOTP(seed, totp, now);
    assert.deepEqual(verdict, { valid: true, windowOffset: 0 });
  });

  test('accepts the previous window for scanner clock skew', () => {
    const seed = generateSharedSecretSeed();
    const t0 = 1_000_000_000_000;
    const { totp } = generateTOTP(seed, t0);
    const verdict = verifyTOTP(seed, totp, t0 + 16_000);
    assert.deepEqual(verdict, { valid: true, windowOffset: -1 });
  });

  test('rejects codes older than the skew allowance', () => {
    const seed = generateSharedSecretSeed();
    const t0 = 1_000_000_000_000;
    const { totp } = generateTOTP(seed, t0);
    assert.deepEqual(verifyTOTP(seed, totp, t0 + 45_000), {
      valid: false,
      windowOffset: null,
    });
  });

  test('rejects a code generated from a different seed', () => {
    const seed = generateSharedSecretSeed();
    const alien = generateSharedSecretSeed();
    const now = 1_000_000_000_000;
    const { totp } = generateTOTP(alien, now);
    assert.equal(verifyTOTP(seed, totp, now).valid, false);
  });

  test('rotates every 15 seconds', () => {
    const seed = generateSharedSecretSeed();
    const t0 = 1_000_000_000_000;
    const a = generateTOTP(seed, t0).timeCounter;
    const b = generateTOTP(seed, t0 + TOTP_STEP_SECONDS * 1000).timeCounter;
    assert.equal(b - a, 1);
  });
});

describe('Pillar 4 — Session Intent Ranking', () => {
  test('maps interaction strengths with a safe default', () => {
    assert.equal(getInteractionStrength('BOOK'), 1.0);
    assert.equal(getInteractionStrength('CART'), 0.8);
    assert.equal(getInteractionStrength('CLICK'), 0.5);
    assert.equal(getInteractionStrength('HOVER'), 0.15);
    assert.equal(getInteractionStrength('UNKNOWN'), 0.1);
  });

  test('recency decays exponentially with a 300s constant', () => {
    assert.equal(calculateRecencyWeight(0), 1);
    assert.ok(Math.abs(calculateRecencyWeight(300) - 1 / Math.E) < 0.01);
    assert.ok(calculateRecencyWeight(600) < 0.14);
  });

  test('aggregates strength × recency into a raw boost', () => {
    const now = 1_700_000_000_000;
    const boost = calculateSessionBoost(
      [
        { action_type: 'BOOK', click_timestamp: now },
        { action_type: 'CLICK', click_timestamp: now - 300_000 },
      ],
      now
    );
    assert.ok(Math.abs(boost - (1 + 0.5 / Math.E)) < 0.01);
  });

  test('recent intent lifts a result above a colder candidate', () => {
    const events = [
      { id: 'cold', popularity: 10 },
      { id: 'hot', popularity: 10 },
    ];
    const now = Date.now();
    const boosts = buildSessionBoostMap([
      { event_id: 'hot', action_type: 'BOOK', click_timestamp: now },
      { event_id: 'hot', action_type: 'CLICK', click_timestamp: now - 5_000 },
    ], now);

    const ranked = rerankEvents(events, boosts, 0.25);
    assert.equal(ranked[0].id, 'hot');
    assert.ok(ranked[0].final_score > ranked[1].final_score);
    assert.ok(ranked[0].normalized_boost > 0 && ranked[0].normalized_boost < 1);
  });

  test('boost is bounded so relevance still dominates', () => {
    const events = [{ id: 'e1', popularity: 10 }];
    const now = Date.now();
    const boosts = buildSessionBoostMap(
      Array.from({ length: 1000 }, () => ({
        event_id: 'e1',
        action_type: 'BOOK',
        click_timestamp: now,
      })),
      now
    );

    const [ranked] = rerankEvents(events, boosts, 0.25);
    assert.ok(ranked.normalized_boost <= 1);
    assert.equal(ranked.final_score, Number((ranked.base_score + 0.25).toFixed(6)));
  });
});
