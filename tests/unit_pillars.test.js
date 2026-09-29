import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  calculateTemporalVariance,
  calculateIntentScore,
  buildBipartiteGraph,
} from '../src/utils/botDetectionEngine.js';

import {
  generateSharedSecretSeed,
  generateTOTP,
  verifyTOTP,
} from '../src/utils/totpGenerator.js';

import {
  getInteractionStrength,
  calculateRecencyWeight,
  calculateSessionBoost,
  buildSessionBoostMap,
  rerankEvents,
} from '../src/utils/rankingEngine.js';

describe('Unit Tests: Bot Detection Mathematics (Pillar 2)', () => {
  test('calculateTemporalVariance calculates exact variance for timestamps', () => {
    const ts = [1000, 2000, 3000];
    const variance = calculateTemporalVariance(ts);
    // mean = 2000, diffs = [-1000, 0, 1000], diffs^2 = [1e6, 0, 1e6], sum = 2e6, var = 2e6 / 3
    assert.ok(Math.abs(variance - (2000000 / 3)) < 1);
  });

  test('calculateIntentScore flags high synchronized intent vs low casual intent', () => {
    const now = Date.now();
    // Synchronized bot cluster: 10 requests within 50ms for same event
    const botCluster = {
      userIds: new Set(['bot1', 'bot2', 'bot3']),
      eventIds: new Set(['eventA']),
      edges: ['bot1:eventA', 'bot2:eventA', 'bot3:eventA', 'bot1:eventA', 'bot2:eventA'],
      timestamps: [now, now + 10, now + 15, now + 20, now + 25],
    };
    const botScore = calculateIntentScore(botCluster);
    assert.ok(botScore > 0.8, `Expected bot score > 0.8, got ${botScore}`);

    // Casual human cluster: spread over 10 minutes
    const humanCluster = {
      userIds: new Set(['user1']),
      eventIds: new Set(['eventA']),
      edges: ['user1:eventA'],
      timestamps: [now - 600000, now - 300000, now],
    };
    const humanScore = calculateIntentScore(humanCluster);
    assert.ok(humanScore < 0.3, `Expected human score < 0.3, got ${humanScore}`);
  });

  test('buildBipartiteGraph groups interactions by IP hash correctly', () => {
    const telemetry = [
      { ip_hash: 'ipA', user_id: 'u1', event_id: 'e1', click_timestamp: 1000, action_type: 'CLICK' },
      { ip_hash: 'ipA', user_id: 'u2', event_id: 'e1', click_timestamp: 1020, action_type: 'CLICK' },
      { ip_hash: 'ipB', user_id: 'u3', event_id: 'e2', click_timestamp: 5000, action_type: 'VIEW' },
    ];
    const clusters = buildBipartiteGraph(telemetry);
    assert.equal(Object.keys(clusters).length, 2);
    assert.equal(clusters['ipA'].userIds.size, 2);
    assert.equal(clusters['ipA'].eventIds.size, 1);
    assert.equal(clusters['ipA'].edges.length, 2);
  });
});

describe('Unit Tests: Time-Sliced Dynamic QR (Pillar 3)', () => {
  test('generates valid 32-hex shared secret seed', () => {
    const seed = generateSharedSecretSeed();
    assert.equal(seed.length, 32);
    assert.match(seed, /^[0-9a-f]{32}$/);
  });

  test('generates and verifies 6-digit TOTP within current time window', () => {
    const seed = generateSharedSecretSeed();
    const now = Date.now();
    const { totp, nextRotationIn } = generateTOTP(seed, now);

    assert.equal(totp.length, 6);
    assert.ok(nextRotationIn >= 1 && nextRotationIn <= 15);

    const verification = verifyTOTP(seed, totp, now);
    assert.equal(verification.valid, true);
    assert.equal(verification.windowOffset, 0);
  });

  test('accepts previous 15s window (-1 offset clock skew)', () => {
    const seed = generateSharedSecretSeed();
    const t0 = 1000000000000;
    const { totp } = generateTOTP(seed, t0);

    // 16 seconds later
    const t1 = t0 + 16000;
    const verification = verifyTOTP(seed, totp, t1);
    assert.equal(verification.valid, true);
    assert.equal(verification.windowOffset, -1);
  });

  test('rejects expired TOTP beyond skew boundary', () => {
    const seed = generateSharedSecretSeed();
    const t0 = 1000000000000;
    const { totp } = generateTOTP(seed, t0);

    // 45 seconds later (3 windows past)
    const t2 = t0 + 45000;
    const verification = verifyTOTP(seed, totp, t2);
    assert.equal(verification.valid, false);
    assert.equal(verification.windowOffset, null);
  });

  test('rejects tampered or malformed TOTP code', () => {
    const seed = generateSharedSecretSeed();
    const verification = verifyTOTP(seed, '999999', Date.now());
    // Unless extraordinarily lucky with random seed matching 999999, it should fail
    assert.equal(verification.valid, false);
  });
});

describe('Unit Tests: Intent Ranking & Session Recency (Pillar 4)', () => {
  test('calculates correct interaction strength and recency decay', () => {
    assert.equal(getInteractionStrength('BOOK'), 1.0);
    assert.equal(getInteractionStrength('CLICK'), 0.5);
    assert.equal(getInteractionStrength('HOVER'), 0.15);

    const weightImmediate = calculateRecencyWeight(0);
    assert.equal(weightImmediate, 1.0);

    const weightOld = calculateRecencyWeight(300); // 300s decay constant -> 1/e
    assert.ok(Math.abs(weightOld - (1 / Math.E)) < 0.01);
  });

  test('reranks events higher when recent positive telemetry is recorded', () => {
    const events = [
      { id: 'ev1', title: 'Cold Event', popularity: 10 },
      { id: 'ev2', title: 'Hot Event', popularity: 10 },
    ];
    const telemetry = [
      { event_id: 'ev2', action_type: 'BOOK', click_timestamp: Date.now() },
      { event_id: 'ev2', action_type: 'CLICK', click_timestamp: Date.now() - 5000 },
    ];
    const boostMap = buildSessionBoostMap(telemetry);
    const reranked = rerankEvents(events, boostMap, 50);

    assert.equal(reranked[0].id, 'ev2');
    assert.ok(reranked[0].final_score > reranked[1].final_score);
    assert.ok(reranked[0].session_boost > 0);
  });
});
